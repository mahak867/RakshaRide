/*
 * Fall Guard: motion-based pothole, speed-breaker and rough-road detection (phone and crash unit).
 *
 * Rule-based v0. The thresholds below were set on SIMULATED rides (syntheticRide at the end of this file,
 * a quarter-car model) and must be re-tuned on real recorded rides (lib/ride-log.js, tools/replay-rides.js)
 * before anyone trusts the numbers. See results/RESULTS.md ("Road bumps") for what has and has not been measured.
 *
 * Methods it builds on (see research/prior-art.md, section 2.7):
 *  - Pothole Patrol (Eriksson et al., MobiSys 2008): a chain of filters on the accelerometer (speed filter,
 *    high-pass, z-peak, x-z ratio, speed-vs-z), then clustering of several detections on the server.
 *    Here: speed gate, high-pass via a slow gravity estimate, a z threshold that grows with speed, and a
 *    horizontal-vs-vertical ratio adapted to a single-track vehicle (see "horizontal" below). Clustering of
 *    reports from several riders happens on the server (lib/core.js).
 *  - Nericell (Mohan et al., SenSys 2008): "virtual reorientation" of an arbitrarily placed phone using the
 *    gravity vector, and two bump detectors split by speed (z-sus, a sustained dip, below 25 km/h; z-peak above).
 *    Here: the vertical axis is the slowly tracked gravity direction, so any mount works without calibration.
 *    We do not need Nericell's braking step (which finds the forward axis) because only "vertical" and
 *    "horizontal" are used. The sustained-dip idea survives as the "dip first" feature of a pothole.
 *  - Mednis et al. (DCOSS 2011) compared Z-THRESH (0.4 g), Z-DIFF, STDEV(Z) and G-ZERO. Z-THRESH is the
 *    baseline in tools/eval-bump.js; G-ZERO (a moment of near free fall) is the physical reason a pothole
 *    shows a dip before the hit on the far edge.
 *  - Wolverine (Bhoraskar et al., COMSNETS 2012) and the IIIT-Delhi speed-breaker early-warning work
 *    (Jain et al., NSDR 2012) detect bumps and speed breakers on Indian roads; Mukherjee and Majhi
 *    (Eur. Transp. Res. Rev. 2016) show that a speed bump's signature is low-frequency (below 4 Hz) and that
 *    two-wheelers cross single bumps at about 15 km/h.
 *
 * What is specific to a two-wheeler here:
 *  - Single track: the rear wheel follows the front wheel over the same spot, so a real road defect gives two
 *    pulses one wheelbase apart (about 1.3 m, i.e. wheelbase / speed seconds). A knock on the phone or a body
 *    movement gives one. The pair is merged into ONE report (one hump = one report).
 *  - Shape: a pothole unloads the wheel first (a dip, towards free fall) and then hits the far edge; a speed
 *    breaker lifts the bike first and its signature is long and smooth (hump length / speed).
 *  - Rough road is reported once per stretch (start, end, length), not once per jolt.
 *  - Joints (expansion and slab joints) are short, small and often periodic; they are rejected.
 *  - Severity is normalised by speed, so a slow rider and a fast rider hitting the same pothole agree.
 *  - GPS lag: phone fixes describe where the rider was about a second ago. The event is placed by
 *    interpolating the track at the sensor time of the event, with fix times shifted back by the latency.
 *
 * BumpCore (below) is a line-by-line port of hardware/crash-unit/bump_logic.h, which runs on the ESP32 unit:
 * all its arithmetic is rounded to 32-bit floats like on the ESP32, so tests/bump.test.js can check that the
 * compiled C++ and this file give identical events. Keep the two in step.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRBump = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const f = Math.fround;
  const G = 9.80665;

  // ======================================================================================================
  // BumpCore: the signal pipeline and classifier. Input: one accelerometer sample in g (any orientation,
  // gravity included) and the latest speed in km/h (< 0 if unknown). Output: events through a callback.
  // ======================================================================================================
  const CORE_DEFAULTS = {
    wheelbaseM: 1.3,       // Indian commuter motorcycles and scooters: about 1.23-1.36 m
    minKmh: 12,            // speed gate (Pothole Patrol drops slow windows; joints and knocks dominate when slow)
    tauGravS: 1.0,         // slow gravity estimate = the vertical axis (Nericell's reorientation, done continuously)
    tauFastS: 0.25,        // fast gravity estimate, to notice the phone being moved
    tauSmoothS: 0.008,     // light smoothing so 50, 60 and 100 Hz sensors look alike
    jumpG: 0.35,           // the slow gravity estimate is frozen while |a| is this far from 1 g
    reorientCos: 0.9,      // fast and slow gravity more than ~26 deg apart: phone moved, hold off
    holdMs: 2000, warmupMs: 1500,
    onG0: 0.25, onGk: 0.002,   // trigger: |z| >= onG0 + onGk * km/h (speed-normalised z-peak) ...
    kNoise: 4.5,           // ... and >= 4.5 x the road's recent RMS (adapts to the phone's noise and the road)
    susG0: 0.15, kNoiseS: 5.0,  // or the spatially smoothed signal >= max(0.15 g, 5 x its RMS): a slow, long hump (Nericell's z-sus)
    lowFrac: 0.45,         // an excursion counts while |z| >= lowFrac * trigger
    lookbackMs: 300,       // look back this far before the trigger for the dip and the onset
    maxEventMs: 2500,      // longer than this is not one defect (left to the rough-road tracker)
    dipG: 0.25,            // a dip at least this deep before the main hit = "dip first" (pothole)
    horizRatio: 1.6,       // horizontal peak > 1.6 x vertical peak: braking, accelerating or handling, not the road
    smoothLenM: 0.35,      // spatial low-pass length: long humps pass, sharp edges do not
    humpSmooth: 0.55,      // breaker: the spatially smoothed peak keeps >= 55% of the raw peak
    jointMaxM: 0.35,       // an excursion shorter than this (metres travelled) ...
    jointSym: 0.6,         // ... with min and max of similar size (ratio >= 0.6) ...
    jointMaxT: 1.8,        // ... and a peak below 1.8 x the trigger is a joint; three such at an even spacing are joints too
    steepT: 2.5,           // a short steep hump: up first, at least a wheelbase long, peak >= 2.5 x the trigger
    knockMs: 80, knockH: 0.6,   // shorter than 80 ms with a strong sideways part: a knock on the phone, not a wheel (it never went through the suspension)
    symMin: 0.15,               // one-sided jolt (no opposite lobe): a wheel in a pothole drops then hits, over a hump it rises then lands;
                                // a pulse in one direction only is a knock or a tap (simulated knocks are clean pulses: unverified on real knocks)
    minDurMs: 15,          // a pothole lasts at least this long above the low threshold (a one-sample spike is noise)
    closeGapMs: 150,       // an event ends after wheelbase / speed + this much quiet
    cooldownMs: 800,       // same kind again this soon after the last one: the same defect
    roughBlockMs: 250, roughG0: 0.10, roughGk: 0.0016, kRough: 2.2,   // a block is "rough" when its RMS z >= max(roughG0 + roughGk * km/h, 2.2 x road RMS)
    roughOn: 6, roughOff: 2, roughSuspect: 3,           // of the last 8 blocks
    roughMinM: 20, roughMinMs: 2000,
    roughMed: 2.1, roughHigh: 2.9,   // rough severity: mean RMS of the rough blocks / threshold
    reportDelayMs: 2500,   // pothole / breaker reports go out this long after the event (time to see if it is rough road)
    sevMed: 2.0, sevHigh: 3.6,   // severity: peak / (onG0 + onGk * km/h): below 2 low, below 3.6 medium, else high
  };
  const RB_N = 64, ROUGH_N = 8, PEND_N = 4, EV_N = 384;
  // Event kinds. Accepted: p pothole, s speed breaker, r rough patch. Rejected: v too slow or speed unknown,
  // b horizontal (braking / acceleration), j joint, k single knock (no wheel pair), l too long for one defect.
  const KIND = { p: "pothole", s: "speed_breaker", r: "rough_patch" };

  class BumpCore {
    constructor(emit, cfg = {}) {
      this.emit = emit; this.c = { ...CORE_DEFAULTS, ...cfg };
      for (const k in this.c) this.c[k] = f(this.c[k]);   // every setting is a 32-bit float, as in bump_logic.h
      this.started = false; this.nRms = f(0.06); this.nRmsS = f(0.03); this.bsSum = f(0); this.last = 0; this.t0 = 0; this.holdUntil = 0;
      this.gs = [0, 0, 1]; this.gf = [0, 0, 1]; this.z = f(0); this.zs = f(0); this.dist = f(0); this.kmh = f(-1);
      this.rbT = new Array(RB_N).fill(0); this.rbZ = new Array(RB_N).fill(0); this.rbS = new Array(RB_N).fill(0); this.rbH = new Array(RB_N).fill(0);
      this.evT = new Array(EV_N).fill(0); this.evZ = new Array(EV_N).fill(0); this.evS = new Array(EV_N).fill(0); this.evH = new Array(EV_N).fill(0); this.rbN = 0; this.rbI = 0;
      this.ev = null;   // the open event
      this.blkStart = 0; this.blkSum = f(0); this.blkT = f(0); this.blkPeak = f(0);
      this.rMask = 0; this.rStartT = new Array(ROUGH_N).fill(0); this.rStartD = new Array(ROUGH_N).fill(0); this.rRms = new Array(ROUGH_N).fill(0); this.rI = 0;
      this.patch = null; this.pend = []; this.jD1 = f(0); this.jD2 = f(0); this.jN = 0; this.lastAcc = { p: 0, s: 0 }; this.lastAccSet = { p: false, s: false };
    }

    base(kmh) { const c = this.c; return f(c.onG0 + f(c.onGk * kmh)); }
    trig(kmh) { const b = this.base(kmh), n = f(this.c.kNoise * this.nRms); return n > b ? n : b; }
    trigS() { const c = this.c, n = f(c.kNoiseS * this.nRmsS); return n > f(c.susG0) ? n : f(c.susG0); }
    roughThr(kmh) { const c = this.c, b = f(c.roughG0 + f(c.roughGk * kmh)), n = f(c.kRough * this.nRms); return n > b ? n : b; }
    // Severity: peak over a fixed speed-dependent reference (not the noise-adapted trigger), so it means the same on every phone.
    sev(peak, kmh) { const c = this.c, r = f(peak / this.base(kmh)); return r >= f(c.sevHigh) ? 3 : r >= f(c.sevMed) ? 2 : 1; }

    // one sample: now in ms, a in g, kmh < 0 if unknown
    step(now, ax, ay, az, kmh) {
      const c = this.c, a = [f(ax), f(ay), f(az)];
      kmh = f(kmh);
      if (!this.started) {
        this.started = true; this.last = now; this.t0 = now; this.blkStart = now;
        for (let i = 0; i < 3; i++) { this.gs[i] = a[i]; this.gf[i] = a[i]; }
        return;
      }
      let dt = f(f(now - this.last) / f(1000)); this.last = now;
      if (dt < f(0.001)) dt = f(0.001); if (dt > f(0.1)) dt = f(0.1);
      const mag = f(Math.sqrt(f(f(f(a[0] * a[0]) + f(a[1] * a[1])) + f(a[2] * a[2]))));

      // 1. gravity: fast estimate always; slow estimate (the vertical axis) only while there is no jolt
      const af = f(dt / f(f(c.tauFastS) + dt));
      for (let i = 0; i < 3; i++) this.gf[i] = f(this.gf[i] + f(af * f(a[i] - this.gf[i])));
      if (Math.abs(f(mag - f(1))) < f(c.jumpG)) {
        const as = f(dt / f(f(c.tauGravS) + dt));
        for (let i = 0; i < 3; i++) this.gs[i] = f(this.gs[i] + f(as * f(a[i] - this.gs[i])));
      }
      const gn = f(Math.sqrt(f(f(f(this.gs[0] * this.gs[0]) + f(this.gs[1] * this.gs[1])) + f(this.gs[2] * this.gs[2]))));
      const fn = f(Math.sqrt(f(f(f(this.gf[0] * this.gf[0]) + f(this.gf[1] * this.gf[1])) + f(this.gf[2] * this.gf[2]))));
      if (gn < f(0.2) || fn < f(0.2)) return;
      const cosA = f(f(f(f(f(this.gf[0] * this.gs[0]) + f(this.gf[1] * this.gs[1])) + f(this.gf[2] * this.gs[2])) / gn) / fn);
      if (cosA < f(c.reorientCos)) {   // the phone was picked up or re-mounted: re-learn the vertical, ignore everything for a while
        for (let i = 0; i < 3; i++) this.gs[i] = this.gf[i];
        this.holdUntil = now + c.holdMs; this.ev = null;
        return;
      }

      // 2. vertical (z) and horizontal (h) dynamic acceleration, in g
      const u = [f(this.gs[0] / gn), f(this.gs[1] / gn), f(this.gs[2] / gn)];
      const av = f(f(f(a[0] * u[0]) + f(a[1] * u[1])) + f(a[2] * u[2]));
      const hx = f(a[0] - f(av * u[0])), hy = f(a[1] - f(av * u[1])), hz = f(a[2] - f(av * u[2]));
      const h = f(Math.sqrt(f(f(f(hx * hx) + f(hy * hy)) + f(hz * hz))));
      this.z = f(this.z + f(f(dt / f(f(c.tauSmoothS) + dt)) * f(f(av - gn) - this.z)));
      const z = this.z;
      // spatial low-pass (cut-off length smoothLenM): what a long hump looks like, independent of speed
      const v = kmh > f(0) ? f(kmh / f(3.6)) : f(0), d = f(v * dt);
      this.dist = f(this.dist + d);
      if (d > f(0)) this.zs = f(this.zs + f(f(d / f(f(c.smoothLenM) + d)) * f(z - this.zs)));
      this.kmh = kmh;
      this.rbT[this.rbI] = now; this.rbZ[this.rbI] = z; this.rbS[this.rbI] = this.zs; this.rbH[this.rbI] = h; this.rbI = (this.rbI + 1) % RB_N; if (this.rbN < RB_N) this.rbN++;

      if (now - this.t0 < c.warmupMs || now < this.holdUntil) return;

      // 3. rough road: RMS of z in 250 ms blocks, 6 of the last 8 rough = a rough stretch
      this.blkSum = f(this.blkSum + f(f(z * z) * dt)); this.bsSum = f(this.bsSum + f(f(this.zs * this.zs) * dt)); this.blkT = f(this.blkT + dt);
      const az_ = Math.abs(z); if (az_ > this.blkPeak) this.blkPeak = az_;
      if (now - this.blkStart >= c.roughBlockMs) this.closeBlock(now, kmh);

      // 4. discrete events
      const T = this.trig(kmh > f(0) ? kmh : f(0)), Tl = f(T * f(c.lowFrac));
      if (!this.ev) { if (Math.abs(z) >= T || Math.abs(this.zs) >= this.trigS()) this.openEvent(now, kmh, T, Tl); }
      else this.updateEvent(now, z, this.zs, h, Tl);

      this.flushPending(now);
    }

    openEvent(now, kmh, T, Tl) {
      const c = this.c, e = { kmh: kmh, T: T, Tl: Tl, Ts: this.trigS(), n: 0, trig: 0, quietSince: 0, tLast: now, d: this.dist };
      // copy the look-back samples (oldest first), then this sample
      let k0 = 0;
      for (let k = 1; k <= this.rbN; k++) { const i = (this.rbI - k + RB_N) % RB_N; if (now - this.rbT[i] > c.lookbackMs) break; k0 = k; }
      for (let k = k0; k >= 1; k--) { const i = (this.rbI - k + RB_N) % RB_N; this.push(e, this.rbT[i], this.rbZ[i], this.rbS[i], this.rbH[i]); }
      e.trig = e.n - 1;   // the newest ring sample is this one
      this.ev = e;
    }
    push(e, t, z, zs, h) { if (e.n < EV_N) { this.evT[e.n] = t; this.evZ[e.n] = z; this.evS[e.n] = zs; this.evH[e.n] = h; e.n++; } }

    updateEvent(now, z, zs, h, Tl) {
      const c = this.c, e = this.ev;
      this.push(e, now, z, zs, h);
      if (Math.abs(z) >= Tl) { e.quietSince = 0; e.tLast = now; } else if (!e.quietSince) e.quietSince = now;
      // close when quiet for longer than the wheel gap (both wheels are one event), when too long, or when the buffer is full
      const v = e.kmh > f(1) ? f(e.kmh / f(3.6)) : f(1);
      const closeGap = Math.trunc(f(f(f(c.wheelbaseM / v) * f(1000)) + f(c.closeGapMs)));
      if ((e.quietSince && now - e.quietSince >= closeGap) || now - this.evT[0] > c.maxEventMs || e.n >= EV_N) this.closeEvent(now);
    }

    // Features of the buffered event, then the rules.
    closeEvent(now) {
      const c = this.c, e = this.ev; this.ev = null;
      const T = e.T, Tl = e.Tl, n = e.n, tg = e.trig, kmh = e.kmh, v = kmh > f(0) ? f(kmh / f(3.6)) : f(0);
      const tT = this.evT[tg];
      // onset: walk back from the trigger over the excursion above the low threshold (gaps of up to 2 samples)
      let i0 = tg, miss = 0;
      for (let i = tg - 1; i >= 0; i--) { if (Math.abs(this.evZ[i]) >= Tl) { i0 = i; miss = 0; } else if (++miss > 2) break; }
      let i1 = tg; for (let i = n - 1; i > tg; i--) if (Math.abs(this.evZ[i]) >= Tl) { i1 = i; break; }
      const sgn = this.evZ[i0] < f(0) ? -1 : 1;
      let zMax = f(0), zMin = f(0), tMax = tT, sMax = f(0), hMax = f(0), dip = f(0), e2 = f(0), ec = f(0);
      for (let i = 0; i < n; i++) {
        const z = this.evZ[i];
        if (this.evT[i] <= tT && z < dip) dip = z;                     // deepest dip up to the trigger
        if (i < i0 || i > i1) continue;
        if (z > zMax) { zMax = z; tMax = this.evT[i]; } if (z < zMin) zMin = z;
        const as_ = Math.abs(this.evS[i]); if (as_ > sMax) sMax = as_;
        if (this.evH[i] > hMax) hMax = this.evH[i];
      }
      // wheel echo: correlation of z with itself one wheelbase later (the rear wheel follows the front)
      const wbMs = v > f(0) ? Math.trunc(f(f(c.wheelbaseM / v) * f(1000))) : 0;
      let j = i0;
      for (let i = i0; i <= i1 && wbMs > 0; i++) {
        const tt = this.evT[i] + wbMs;
        while (j < n - 1 && this.evT[j] < tt) j++;
        if (this.evT[j] < tt) break;
        const z = this.evZ[i]; e2 = f(e2 + f(z * z)); ec = f(ec + f(z * this.evZ[j]));
      }
      const echo = e2 > f(0) ? f(ec / e2) : f(0);
      const peak = zMax > f(-zMin) ? zMax : f(-zMin);
      const durMs = this.evT[i1] - this.evT[i0], spanM = f(f(v * f(durMs)) / f(1000));
      const smooth = peak > f(0) ? f(sMax / peak) : f(0);
      const sym = zMax > f(0) && zMin < f(0) ? (zMax < f(-zMin) ? f(zMax / f(-zMin)) : f(f(-zMin) / zMax)) : f(0);
      const dipFirst = sgn < 0 || (dip <= f(-c.dipG) && tMax > tT);
      const small = peak < f(T * f(c.jointMaxT));
      // joints repeat: a third small sharp event at the same spacing as the last two (2-15 m) is a joint series
      let periodic = false;
      if (small && smooth < f(c.humpSmooth)) {
        const gap = f(e.d - this.jD1), prev = f(this.jD1 - this.jD2);
        periodic = this.jN >= 2 && gap >= f(2) && gap <= f(15) && Math.abs(f(gap - prev)) <= f(prev * f(0.2));
        this.jD2 = this.jD1; this.jD1 = e.d; if (this.jN < 2) this.jN++;
      }
      let k;
      if (kmh < f(c.minKmh)) k = "v";
      else if (now - this.evT[0] > c.maxEventMs || n >= EV_N) k = "l";
      else if (hMax > f(peak * f(c.horizRatio)) || (durMs < c.knockMs && hMax > f(peak * f(c.knockH))) || sym < f(c.symMin)) k = "b";
      else if (!dipFirst && ((smooth >= f(c.humpSmooth) && sMax >= e.Ts) || (spanM >= f(c.wheelbaseM) && peak >= f(T * f(c.steepT))))) k = "s";
      else if (periodic || (spanM < f(c.jointMaxM) && sym >= f(c.jointSym) && small)) k = "j";
      else if (peak >= T && durMs >= c.minDurMs) k = "p";
      else k = "k";
      if (periodic) for (const q of this.pend) if (q.kind === "p" && q.f.small) q.kind = "j";   // the earlier joints of the series were not potholes
      const out = { kind: k, sev: k === "p" || k === "s" ? this.sev(peak, kmh) : 0, peakG: peak, kmh: kmh, t0: this.evT[i0], t1: this.evT[i1],
        tRef: this.evT[i0] + Math.trunc((tMax - this.evT[i0]) / 2), lenM: spanM, at: now,
        f: { small: small, zMax: zMax, zMin: zMin, dip: dip, sgn: sgn, hMax: hMax, smooth: smooth, sym: sym, echo: echo, spanM: spanM, durMs: durMs, T: T } };
      this.decide(out);
    }

    decide(out) {
      const c = this.c, k = out.kind;
      if (k !== "p" && k !== "s") { if (!this.patch) this.out(out); return; }
      // cooldown / de-duplication: the same kind again within cooldownMs is the same defect
      if (this.lastAccSet[k] && out.t0 - this.lastAcc[k] < c.cooldownMs) {
        for (const q of this.pend) if (q.kind === k && out.peakG > q.peakG) { q.peakG = out.peakG; q.sev = out.sev; }
        this.lastAcc[k] = out.t1; return;
      }
      this.lastAcc[k] = out.t1; this.lastAccSet[k] = true;
      if (this.patch) { this.absorb(out); return; }
      if (this.pend.length >= PEND_N) this.pend.shift();
      out.readyAt = out.tRef + c.reportDelayMs;
      this.pend.push(out);
    }

    absorb(ev) { const p = this.patch; p.jolts++; if (ev.peakG > p.peakG) p.peakG = ev.peakG; }

    flushPending(now) {
      const c = this.c;
      while (this.pend.length) {
        const q = this.pend[0];
        if (this.patch) { this.absorb(q); this.pend.shift(); continue; }
        const suspect = popcount(this.rMask) >= c.roughSuspect;
        if (now < q.readyAt || (suspect && now < q.readyAt + 4000)) break;
        this.pend.shift(); if (q.kind === "p" || q.kind === "s") this.out(q);
      }
    }

    closeBlock(now, kmh) {
      const c = this.c;
      const rms = this.blkT > f(0) ? f(Math.sqrt(f(this.blkSum / this.blkT))) : f(0);
      const loud = kmh >= f(c.minKmh) && rms >= this.roughThr(kmh);
      const rmsS = this.blkT > f(0) ? f(Math.sqrt(f(this.bsSum / this.blkT))) : f(0);
      if (!loud && !this.ev && !this.patch && kmh >= f(c.minKmh)) {   // road noise level, from ordinary blocks (time constant ~5 s)
        this.nRms = f(this.nRms + f(f(0.05) * f(rms - this.nRms))); this.nRmsS = f(this.nRmsS + f(f(0.05) * f(rmsS - this.nRmsS)));
      }
      this.rMask = ((this.rMask << 1) | (loud ? 1 : 0)) & 0xff;
      this.rStartT[this.rI] = this.blkStart; this.rStartD[this.rI] = this.dist; this.rRms[this.rI] = loud ? f(rms / this.roughThr(kmh)) : f(0);
      this.rI = (this.rI + 1) % ROUGH_N;
      const n = popcount(this.rMask);
      if (!this.patch && n >= c.roughOn) {
        // the stretch starts at the oldest rough block of the window
        let s = 0, sd = this.dist;
        for (let k = ROUGH_N; k >= 1; k--) {
          if ((this.rMask >> (k - 1)) & 1) { const i = (this.rI - k + ROUGH_N) % ROUGH_N; s = this.rStartT[i]; sd = this.rStartD[i]; break; }
        }
        this.patch = { t0: s, d0: sd, t1: now, d1: this.dist, peakG: f(0), jolts: 0, sumR: f(0), nR: 0, sumK: f(0), nK: 0 };
        for (const q of this.pend) if (q.t0 + 1000 >= s) { this.absorb(q); q.absorbed = true; }
        this.pend = this.pend.filter(q => !q.absorbed);
      }
      if (this.patch) {
        const p = this.patch;
        if (loud) { p.t1 = now; p.d1 = this.dist; p.sumR = f(p.sumR + this.rRms[(this.rI - 1 + ROUGH_N) % ROUGH_N]); p.nR++; if (this.blkPeak > p.peakG) p.peakG = this.blkPeak; }
        p.sumK = f(p.sumK + kmh); p.nK++;
        if (n <= c.roughOff) {
          this.patch = null;
          const lenM = f(p.d1 - p.d0), durMs = p.t1 - p.t0;
          if (lenM >= f(c.roughMinM) && durMs >= c.roughMinMs && p.nR > 0) {
            const r = f(p.sumR / f(p.nR)), kAvg = f(p.sumK / f(p.nK)), sv = r >= f(c.roughHigh) ? 3 : r >= f(c.roughMed) ? 2 : 1;
            this.out({ kind: "r", sev: sv, peakG: p.peakG, kmh: kAvg, t0: p.t0, t1: p.t1, tRef: p.t0 + Math.trunc((p.t1 - p.t0) / 2), lenM: lenM, at: now,
              f: { rmsRatio: r, jolts: p.jolts, blocks: p.nR } });
          }
        }
      }
      this.blkStart = now; this.blkSum = f(0); this.bsSum = f(0); this.blkT = f(0); this.blkPeak = f(0);
    }

    out(ev) { if (this.emit) this.emit(ev); }
  }
  function popcount(m) { let n = 0; for (let i = 0; i < 8; i++) n += (m >> i) & 1; return n; }

  // The crash unit's BLE message for an accepted event (each message must fit one 20-byte BLE packet):
  //   P,<k>,<sev>,<g*10>,<kmh>           k = p (pothole) or s (speed breaker), sev 1..3
  //   P,r,<sev>,<g*10>,<kmh>,<metres>   rough stretch, with its length
  function unitMessage(ev) {
    if (!KIND[ev.kind]) return null;
    const cl = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
    const g10 = cl(Math.trunc(f(f(ev.peakG) * f(10))), 0, 999), kmh = cl(Math.trunc(ev.kmh), 0, 300), sv = cl(ev.sev, 1, 3);
    return `P,${ev.kind},${sv},${g10},${kmh}` + (ev.kind === "r" ? `,${cl(Math.trunc(ev.lenM), 0, 9999)}` : "");
  }

  // The phone's speed as the unit knows it: from "S,<kmh>,..." messages, unknown (-1) when older than 3 s.
  class PhoneSpeed {
    constructor() { this.kmhV = 0; this.at = 0; this.have = false; }
    onPhoneMessage(now, m) { if (m.startsWith("S,")) { const k = parseFloat(m.slice(2)); if (!isNaN(k)) { this.kmhV = f(k); this.at = now; this.have = true; } } }
    kmh(now) { return this.have && now - this.at < 3000 ? this.kmhV : f(-1); }
  }
  // Same scenario format and output as hardware/test/bump_replay.cpp.
  function formatEvent(o) {
    const tr = x => Math.trunc(f(f(x || 0) * f(1000))), F = o.f || {};
    const line = [o.at, "E", o.kind, o.sev, tr(o.peakG), Math.trunc(f(f(o.kmh) * f(10))), o.t0, o.t1, o.tRef, Math.trunc(f(f(o.lenM) * f(100))),
      tr(F.zMax), tr(F.zMin), tr(F.dip), F.sgn || 0, tr(F.hMax), tr(F.smooth), tr(F.sym), tr(F.echo), F.durMs || 0, tr(F.rmsRatio), F.jolts || 0, F.blocks || 0].join(" ");
    const m = unitMessage(o);
    return m ? [line, `${o.at} ${m}`] : [line];
  }
  function runUnitScenario(text) {
    const lines = [], core = new BumpCore(o => lines.push(...formatEvent(o))), sp = new PhoneSpeed();
    for (const raw of text.split("\n")) {
      const t = raw.trim().split(/\s+/); if (!t[0]) continue;
      if (t[0] === "p") sp.onPhoneMessage(+t[1], t[2]);
      else if (t[0] === "a") core.step(+t[1], +t[2], +t[3], +t[4], sp.kmh(+t[1]));
    }
    return lines;
  }
  // A simulated ride as a unit scenario (g, 4 decimals; the phone sends S,<kmh> once a second like the app does).
  function unitScenario(ride) {
    const out = []; let nextS = -1;
    for (const s of ride.samples) {
      if (s.t >= nextS && s.speed != null) { out.push(`p ${s.t} S,${Math.round(s.speed * 3.6)},20.29970,85.86260,${1765000000 + Math.floor(s.t / 1000)}`); nextS = s.t + 1000; }
      out.push(`a ${s.t} ${(s.ax / G).toFixed(4)} ${(s.ay / G).toFixed(4)} ${(s.az / G).toFixed(4)} 0`);
    }
    return out.join("\n") + "\n";
  }

  function parseUnitMessage(msg) {
    const p = String(msg).split(",");
    if (p[0] !== "P" || !KIND[p[1]]) return null;
    const sev = +p[2];
    return { kind: KIND[p[1]], severity: ["low", "medium", "high"][Math.max(1, Math.min(3, sev)) - 1], peakG: +p[3] / 10, speedKmh: +p[4], lengthM: p[5] != null ? +p[5] : null };
  }



  // ======================================================================================================
  // BumpDetector: the phone side. Runs BumpCore on the phone's own sensor, keeps the GPS track, and places
  // each event on the map.
  //
  // GPS lag: a phone's location fix describes where the rider was some time before the fix is delivered
  // (the receiver's filtering plus delivery; we assume gpsLatencyMs = 1000 ms by default, configurable and to
  // be measured on real rides by riding over a surveyed marker). At 40 km/h one second is 11 m, so placing an
  // event at "the latest fix" puts it about a fix-interval plus the latency behind where it happened. Here every
  // fix is re-timed to (arrival - latency), the event is placed by interpolating that track at the event's own
  // sensor time, and if no fix yet covers that time, by projecting the newest fix forward with its speed and
  // heading. The event is held up to holdMaxMs for a covering fix.
  // ======================================================================================================
  const DET_DEFAULTS = { gpsLatencyMs: 1000, holdMaxMs: 3000, compensate: true, keepRejects: false, unitRoughDelayMs: 1500, minStepMs: 14.5 };
  const SEV = ["low", "medium", "high"], REJECT = { v: "below the minimum speed or speed unknown", b: "horizontal or one-sided jolt (braking, accelerating or a knock)", j: "road joint", k: "no wheel signature", l: "too long for one defect" };
  const KX = lat => 111320 * Math.cos(lat * Math.PI / 180), KY = 110574;
  const metres = (a, b) => Math.hypot((b.lon - a.lon) * KX(a.lat), (b.lat - a.lat) * KY);
  const bearing = (a, b) => (Math.atan2((b.lon - a.lon) * KX(a.lat), (b.lat - a.lat) * KY) * 180 / Math.PI + 360) % 360;
  const move = (p, m, h) => ({ lat: p.lat + m * Math.cos(h * Math.PI / 180) / KY, lon: p.lon + m * Math.sin(h * Math.PI / 180) / KX(p.lat) });

  class BumpDetector {
    constructor(opts = {}) {
      this.o = { ...DET_DEFAULTS, ...opts };
      this.core = new BumpCore(ev => this.onCore(ev), opts.core || {});
      this.track = []; this.held = []; this.ready = []; this.now = 0;
      this.avg = { t: 0, x: 0, y: 0, z: 0, n: 0, last: null };
    }
    /** A GPS fix delivered at sensor time t (ms). speed m/s, heading degrees (either may be null). */
    fix(t, lat, lon, speed, heading) {
      const p = { ta: t, tf: t - this.o.gpsLatencyMs, lat, lon, v: speed != null && isFinite(speed) ? speed : null, h: heading != null && isFinite(heading) ? heading : null };
      const last = this.track[this.track.length - 1];
      if (p.h == null && last && metres(last, p) > 3) p.h = bearing(last, p);
      this.track.push(p);
      while (this.track.length > 2 && this.track[0].ta < t - 120e3) this.track.shift();
    }
    /** One sample {t ms, ax, ay, az m/s^2 incl. gravity, speed m/s|null, lat, lon, heading}. lat/lon only when a new fix arrived.
     *  Returns the events that are now complete (usually none). */
    push(s) {
      this.now = s.t;
      if (s.lat != null && s.lon != null) this.fix(s.t, s.lat, s.lon, s.speed, s.heading);
      this.speed = s.speed;
      // Fast sensors (100-500 Hz) are averaged down to about 60 Hz first. The core's buffers are sized for 50-100 Hz: at
      // 500 Hz one bump overran them and was thrown away, so the same ride gave 3 potholes at 500 Hz and 14 at 50 Hz.
      const n = this.avg; n.t += s.t; n.x += s.ax; n.y += s.ay; n.z += s.az; n.n++;
      if (n.last == null || s.t - n.last >= this.o.minStepMs) {
        this.core.step(Math.round(n.t / n.n), n.x / n.n / G, n.y / n.n / G, n.z / n.n / G, s.speed != null && isFinite(s.speed) ? s.speed * 3.6 : -1);
        this.avg = { t: 0, x: 0, y: 0, z: 0, n: 0, last: s.t };
      }
      return this.drain(s.t, false);
    }
    onCore(ev) {
      if (!KIND[ev.kind]) { if (this.o.keepRejects) this.ready.push({ kind: "rejected", reason: REJECT[ev.kind] || ev.kind, code: ev.kind, t: ev.t0, peakG: +ev.peakG.toFixed(2), speedKmh: Math.round(ev.kmh), features: ev.f }); return; }
      this.held.push({ ev, naive: this.track.length ? this.track[this.track.length - 1] : null });
    }
    drain(now, all) {
      const newest = this.track.length ? this.track[this.track.length - 1].tf : -Infinity;
      for (let i = 0; i < this.held.length; i++) {
        const h = this.held[i], need = h.ev.kind === "r" ? h.ev.t1 : h.ev.tRef;
        if (all || newest >= need || now - h.ev.at >= this.o.holdMaxMs) { this.ready.push(this.finish(h)); this.held.splice(i--, 1); }
      }
      const out = this.ready; this.ready = []; return out;
    }
    /** End of the ride: place whatever is still waiting. */
    flush() { return this.drain(this.now, true); }

    /** Where the rider was at sensor time t: {lat, lon, heading, speed} or null. */
    locate(t) {
      const T = this.track, comp = this.o.compensate;
      if (!T.length) return null;
      const key = p => (comp ? p.tf : p.ta);
      if (!comp) {   // uncompensated: the latest fix delivered by time t (what a naive app does)
        let best = null; for (const p of T) if (p.ta <= t) best = p;
        best = best || T[0];
        return { lat: best.lat, lon: best.lon, heading: best.h, speed: best.v };
      }
      let i = T.findIndex(p => key(p) >= t);
      if (i > 0) {
        const a = T[i - 1], b = T[i], u = (t - key(a)) / Math.max(1, key(b) - key(a));
        const h = metres(a, b) > 2 ? bearing(a, b) : (b.h ?? a.h);
        return { lat: a.lat + (b.lat - a.lat) * u, lon: a.lon + (b.lon - a.lon) * u, heading: h, speed: a.v != null && b.v != null ? a.v + (b.v - a.v) * u : (b.v ?? a.v) };
      }
      // outside the track: project from the nearest fix with its speed and heading
      const p = i === 0 ? T[0] : T[T.length - 1], dtS = (t - key(p)) / 1000;
      let h = p.h; if (h == null && T.length >= 2) { const q = T[T.length - 2]; if (metres(q, p) > 2) h = bearing(q, p); }
      if (h == null || p.v == null) return { lat: p.lat, lon: p.lon, heading: h, speed: p.v };
      return { ...move(p, p.v * dtS, h), heading: h, speed: p.v };
    }

    finish({ ev, naive }) {
      const out = { kind: KIND[ev.kind], severity: SEV[ev.sev - 1] || "low", peakG: Math.round(ev.peakG * 10) / 10, speedKmh: Math.round(ev.kmh),
        lat: null, lon: null, heading: null, t: ev.tRef, tStart: ev.t0, tEnd: ev.t1, features: { ...ev.f } };
      for (const k in out.features) if (typeof out.features[k] === "number") out.features[k] = Math.round(out.features[k] * 1000) / 1000;
      const at = this.locate(ev.kind === "r" ? ev.t0 + (ev.t1 - ev.t0) / 2 : ev.tRef);
      if (at) { out.lat = round6(at.lat); out.lon = round6(at.lon); out.heading = at.heading != null ? Math.round(at.heading) : null; }
      if (ev.kind === "r") {
        const a = this.locate(ev.t0), b = this.locate(ev.t1);
        out.lengthM = Math.round(ev.lenM);
        if (a && b) Object.assign(out, { startLat: round6(a.lat), startLon: round6(a.lon), endLat: round6(b.lat), endLon: round6(b.lon) });
        out.jolts = ev.f.jolts;
      }
      if (naive) out.uncompensated = { lat: round6(naive.lat), lon: round6(naive.lon) };
      return out;
    }

    /** A "P,..." message from the crash unit, received at sensor time t: placed on this phone's track.
     *  The unit sends a pothole / breaker reportDelayMs after it, and a rough stretch ~1.5 s after its end. */
    unitEvent(msg, t) {
      const m = parseUnitMessage(msg); if (!m) return null;
      const rough = m.kind === "rough_patch", tEnd = t - (rough ? this.o.unitRoughDelayMs : this.core.c.reportDelayMs);
      const v = m.speedKmh / 3.6, tStart = rough && v > 0 && m.lengthM ? tEnd - m.lengthM / v * 1000 : tEnd;
      const at = this.locate(rough ? (tStart + tEnd) / 2 : tEnd);
      const out = { kind: m.kind, severity: m.severity, peakG: m.peakG, speedKmh: m.speedKmh, lat: at ? round6(at.lat) : null, lon: at ? round6(at.lon) : null,
        heading: at && at.heading != null ? Math.round(at.heading) : null, t: tEnd, source: "unit" };
      if (rough) {
        out.lengthM = m.lengthM;
        const a = this.locate(tStart), b = this.locate(tEnd);
        if (a && b) Object.assign(out, { startLat: round6(a.lat), startLon: round6(a.lon), endLat: round6(b.lat), endLon: round6(b.lon) });
      }
      return out;
    }
  }
  const round6 = x => Math.round(x * 1e6) / 1e6;

  /** Body for POST api/hazards (lib/core.js). epochOffsetMs converts the sensor clock to ms since 1970. */
  function toReport(ev, { source = "phone", deviceId = null, epochOffsetMs = 0, demo = false } = {}) {
    const b = { mode: "motion", source: ev.source || source, kind: ev.kind, severity: ev.severity, peakG: ev.peakG, speedKmh: ev.speedKmh,
      heading: ev.heading, lat: ev.lat, lon: ev.lon, t: Math.round(ev.t + epochOffsetMs) };
    if (ev.kind === "rough_patch" && ev.startLat != null && ev.endLat != null)   // where the rough stretch started and ended
      Object.assign(b, { startLat: ev.startLat, startLon: ev.startLon, endLat: ev.endLat, endLon: ev.endLon, lengthM: ev.lengthM });
    if (deviceId) b.deviceId = deviceId;
    if (demo) b.demo = true;   // marks it synthetic on the server
    return b;
  }

  // ======================================================================================================
  // SIMULATED rides, for tests, the evaluation and the demo buttons. NOT real data.
  // A two-wheeler is modelled as two quarter-cars (front and rear wheel, each a sprung and an unsprung mass
  // with a suspension spring and damper and a tyre spring that can lose contact), driven along a road profile
  // with potholes, speed breakers, joints and rough stretches. The tyre is a rigid disc over sharp features
  // (it cannot follow a narrow gap to the bottom). The sensor sees a mix of the front and rear body motion
  // (depending on where it is mounted), longitudinal acceleration (speed changes and the push of a slope on
  // the tyre), engine vibration, noise, and an arbitrary mounting orientation. GPS fixes arrive once a second,
  // late (they describe where the bike was gpsLagS ago) and noisy.
  // ======================================================================================================
  function rng(seed) {   // mulberry32: small, seeded, reproducible
    let s = seed >>> 0;
    const r = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.normal = () => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
    r.range = (lo, hi) => lo + (hi - lo) * r();
    return r;
  }
  function randomRotation(r) {   // uniform random rotation (random unit quaternion)
    const u1 = r(), u2 = r(), u3 = r();
    const x = Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), y = Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), z = Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), w = Math.sqrt(u1) * Math.cos(2 * Math.PI * u3);
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
  }
  const MOUNTS = {   // where the sensor sits: share of the rear wheel's body motion, extra filtering by the rider's body
    holder: { beta: 0.1, body: 0, hz: 50 }, tank: { beta: 0.4, body: 0, hz: 50 }, pocket: { beta: 0.5, body: 0.015, hz: 50 }, unit: { beta: 0.6, body: 0, hz: 100 },
  };
  const SEV_NAMES = ["low", "medium", "high"];
  // Ground-truth severity of a simulated defect (for the evaluation): pothole by depth, breaker by height x steepness.
  const truthSeverity = e => e.type === "pothole" ? (e.depthCm >= 8 ? "high" : e.depthCm >= 4.5 ? "medium" : "low")
    : e.type === "breaker" ? (e.heightCm / Math.max(0.3, e.widthM) >= 15 ? "high" : e.heightCm / Math.max(0.3, e.widthM) >= 5 ? "medium" : "low")
    : e.type === "rough" ? SEV_NAMES[Math.max(1, Math.min(3, e.level || 2)) - 1] : null;

  /**
   * syntheticRide(opts) -> { samples, truth, meta }   SIMULATED.
   * opts: seed, speedKmh, lengthM, mount (holder|tank|pocket|unit), hz, rotation (3x3, "random" or "upright"),
   *       events: [{ type: "pothole", x, depthCm, lengthCm } | { type: "breaker", x, heightCm, widthM, crossKmh }
   *                | { type: "joint", x, n, spacingM, depthCm, stepCm } | { type: "rough", x, lengthM, level (1..3) }
   *                | { type: "knock", x, g } | { type: "brake", x, decelG } | { type: "stop", x, holdS, knock }],
   *       gpsLagS, gpsNoiseM, noiseG, engineG, roughMm, startLat, startLon, headingDeg, wheelbaseM
   * samples: { t ms, ax, ay, az m/s^2 incl. gravity (sensor frame), speed m/s|null, lat, lon (only on rows where a
   *            GPS fix arrived), heading }; this is the same shape as a ride-log row.
   */
  function syntheticRide(opts = {}) {
    const o = { seed: 1, speedKmh: 40, lengthM: 400, mount: "holder", rotation: "random", events: [], gpsLagS: 1.0, gpsNoiseM: 2.5,
      noiseG: 0.02, engineG: 0.03, roughMm: 1.5, startLat: 20.2961, startLon: 85.8245, headingDeg: null, wheelbaseM: 1.3, ...opts };
    const r = rng(o.seed), M = MOUNTS[o.mount] || MOUNTS.holder, hz = o.hz || M.hz, wb = o.wheelbaseM;
    const heading = o.headingDeg != null ? o.headingDeg : r.range(0, 360);
    const rot = o.rotation === "upright" ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : Array.isArray(o.rotation) ? o.rotation : randomRotation(r);
    const DX = 0.01, NX = Math.ceil((o.lengthM + 10) / DX), R = 0.28;   // 1 cm road grid; tyre radius 0.28 m
    // ---- road: background roughness (two AR(1) processes), rough stretches, then sharp features with tyre envelope
    const rough = new Float64Array(NX), feat = new Float64Array(NX), sharp = new Uint8Array(NX);
    const amp = new Float64Array(NX).fill(1);
    for (const e of o.events) if (e.type === "rough") {
      const lv = e.level || 2, a = 3 + 3 * lv;
      for (let i = Math.max(0, Math.floor((e.x - 2) / DX)); i < Math.min(NX, Math.ceil((e.x + e.lengthM + 2) / DX)); i++) {
        const xx = i * DX, w = Math.min(1, Math.max(0, Math.min(xx - e.x + 2, e.x + e.lengthM + 2 - xx) / 2));
        amp[i] = Math.max(amp[i], 1 + (a - 1) * w);
      }
      for (let x = e.x + r.range(0.5, 2); x < e.x + e.lengthM; x += r.range(0.8, 3.5 - 0.6 * lv)) {   // broken surface: small holes and lumps
        const L = r.range(0.08, 0.35), D = r.range(0.008, 0.012 + 0.008 * lv) * (r() < 0.75 ? 1 : -0.6);
        for (let i = Math.floor(x / DX); i < Math.min(NX, Math.floor((x + L) / DX)); i++) { feat[i] -= D; sharp[i] = 1; }
      }
    }
    let a1 = 0, a2 = 0; const k1 = Math.exp(-DX / 3), k2 = Math.exp(-DX / 0.15);
    for (let i = 0; i < NX; i++) {
      a1 = k1 * a1 + Math.sqrt(1 - k1 * k1) * r.normal(); a2 = k2 * a2 + Math.sqrt(1 - k2 * k2) * r.normal();
      rough[i] = amp[i] * o.roughMm / 1000 * (1.6 * a1 + 0.6 * a2);
    }
    const put = (x, L, fn) => { for (let i = Math.max(0, Math.floor(x / DX)); i < Math.min(NX, Math.ceil((x + L) / DX)); i++) { feat[i] += fn((i * DX - x) / L); sharp[i] = 1; } };
    const truth = [];
    for (const e of o.events) {
      if (e.type === "pothole") {
        const L = (e.lengthCm || 50) / 100, D = (e.depthCm || 6) / 100, edge = Math.min(0.04, L / 4);
        put(e.x - L / 2, L, u => { const s = u * L; return -D * Math.min(1, s / edge, (L - s) / edge); });
        truth.push({ kind: "pothole", x: e.x, severity: truthSeverity(e), spec: e });
      } else if (e.type === "breaker") {
        const W = e.widthM || 3.5, H = (e.heightCm || 10) / 100;
        put(e.x - W / 2, W, u => H * Math.sin(Math.PI * u) ** 2);
        truth.push({ kind: "speed_breaker", x: e.x, severity: truthSeverity(e), spec: e });
      } else if (e.type === "joint") {
        const n = e.n || 1, sp = e.spacingM || 4.5, gw = (e.gapCm || 3) / 100, D = (e.depthCm || 1.5) / 100, st = (e.stepCm || 0) / 100;
        for (let j = 0; j < n; j++) {
          const x = e.x + j * sp;
          put(x, gw, () => -D);
          if (st) for (let i = Math.floor((x + gw) / DX); i < Math.min(NX, Math.floor((x + gw + 0.2) / DX)); i++) { feat[i] += st; sharp[i] = 1; }   // a raised steel nosing
          truth.push({ kind: "joint", x, negative: true, spec: e });
        }
      } else if (e.type === "rough") truth.push({ kind: "rough_patch", x: e.x, x1: e.x + e.lengthM, severity: truthSeverity(e), spec: e });
      else if (e.type === "knock" || e.type === "brake" || e.type === "stop") truth.push({ kind: e.type, x: e.x, negative: true, spec: e });
    }
    // tyre envelope over sharp features: the wheel centre rides on the highest point the disc touches
    const road = new Float64Array(NX), K = Math.round(R / DX), arc = new Float64Array(2 * K + 1);
    for (let k = -K; k <= K; k++) arc[k + K] = Math.sqrt(Math.max(0, R * R - (k * DX) ** 2)) - R;
    const near = new Uint8Array(NX);
    for (let i = 0; i < NX; i++) if (sharp[i]) for (let k = Math.max(0, i - K); k <= Math.min(NX - 1, i + K); k++) near[k] = 1;
    let cs = 0; const cum = new Float64Array(NX + 1); for (let i = 0; i < NX; i++) { cs += rough[i]; cum[i + 1] = cs; }
    for (let i = 0; i < NX; i++) {
      const lo = Math.max(0, i - 5), hi = Math.min(NX, i + 5);
      let y = (cum[hi] - cum[lo]) / (hi - lo);   // ~10 cm contact patch smooths fine roughness
      if (near[i]) { let m = -Infinity; for (let k = -K; k <= K; k++) { const j = i + k; if (j >= 0 && j < NX) m = Math.max(m, feat[j] + arc[k + K]); } y += Math.max(m, feat[i]); }
      else y += feat[i];
      road[i] = y;
    }
    const roadAt = x => { const p = x / DX, i = Math.max(0, Math.min(NX - 2, Math.floor(p))), w = Math.max(0, Math.min(1, p - i)); return road[i] * (1 - w) + road[i + 1] * w; };
    const slopeAt = x => (roadAt(x + 0.02) - roadAt(x - 0.02)) / 0.04;

    // ---- speed plan: slow down for marked breakers, brake events, stops
    const v0 = o.speedKmh / 3.6, aDec = 2.0, aAcc = 1.2;
    const caps = o.events.filter(e => e.type === "breaker" && e.crossKmh != null && e.crossKmh < o.speedKmh)
      .map(e => ({ x0: e.x - (e.widthM || 3.5) / 2 - 2, x1: e.x + (e.widthM || 3.5) / 2 + 3, v: e.crossKmh / 3.6 }));
    const stops = o.events.filter(e => e.type === "stop").map(e => ({ ...e, done: false }));
    const vCap = x => {
      let v = v0;
      for (const c of caps) { if (x >= c.x0 && x <= c.x1) v = Math.min(v, c.v); else if (x < c.x0) v = Math.min(v, Math.sqrt(c.v * c.v + 2 * aDec * (c.x0 - x))); }
      for (const s of stops) if (!s.done && x < s.x) v = Math.min(v, Math.sqrt(2 * aDec * (s.x - x)) + 0.05);
      return v;
    };
    // ---- vehicle: two quarter-cars
    const Q = [{ ms: 75, mu: 12, ks: 18000, cs: 1300, kt: 150000 }, { ms: 105, mu: 14, ks: 25000, cs: 1700, kt: 160000 }]
      .map(q => ({ ...q, ys: 0, vs: 0, yu: 0, vu: 0, as: 0, ft: (q.ms + q.mu) * G, d0: (q.ms + q.mu) * G / q.kt, s0: q.ms * G / q.ks }));
    const Mtot = Q[0].ms + Q[0].mu + Q[1].ms + Q[1].mu;
    // ---- sensor extras
    const eng = (() => { const u = [r.normal(), r.normal(), r.normal()], n = Math.hypot(...u); return u.map(x => x / n); })();
    const engPh = r.range(0, 2 * Math.PI);
    const knocks = o.events.filter(e => e.type === "knock" || (e.type === "stop" && e.knock !== false)).map(e => ({ ...e, t: null }));
    const brakes = o.events.filter(e => e.type === "brake").map(e => ({ ...e, t: null }));
    // ---- integrate at 1 kHz
    const dt = 0.001, out = [], fixes = [], xs = [];
    let t = 0, x = 0, v = vCap(0), vPrev = v, along = 0, stopUntil = null, brakeUntil = null, brakeA = 0, bodyZ = 0, bodyX = 0, bodyN = 0, lpZ = 0, lpX = 0;
    let nextSample = 0, acc = [0, 0, 0], accN = 0, engT = 0;
    const dtS = 1 / hz, jitter = o.mount === "unit" ? 0 : 0.15;
    let nextFix = r.range(0.2, 1.0), gnx = 0, gny = 0, lastFix = null, fixIdx = 0;
    const maxT = (o.lengthM / Math.max(1, v0)) * 3 + 30;
    while (x < o.lengthM && t < maxT) {
      // speed
      for (const s of stops) if (!s.done && x >= s.x - 0.02 && stopUntil == null) { stopUntil = t + (s.holdS || 4); s.done = true; v = 0; s.t = t; }
      for (const b of brakes) if (b.t == null && x >= b.x) { b.t = t; brakeUntil = t + 1.6; brakeA = (b.decelG || 0.5) * G; }
      if (stopUntil != null) { v = 0; if (t >= stopUntil) stopUntil = null; }
      else if (brakeUntil != null) { v = Math.max(v0 * 0.35, v - brakeA * dt); if (t >= brakeUntil || v <= v0 * 0.35) brakeUntil = null; }
      else { const cap = vCap(x); v = v < cap ? Math.min(cap, v + aAcc * dt) : Math.max(cap, v - 4 * dt); }
      along += ((v - vPrev) / dt - along) * (dt / 0.05); vPrev = v;
      x += v * dt; xs.push(x);
      // suspension
      let fh = 0;
      for (let w = 0; w < 2; w++) {
        const q = Q[w], xw = x - w * wb, yr = xw >= 0 ? roadAt(xw) : 0;
        const ft = Math.max(0, q.kt * (yr - q.yu + q.d0));
        const fs = q.ks * (q.yu - q.ys + q.s0) + q.cs * (q.vu - q.vs);
        const au = (ft - fs) / q.mu - G, as = fs / q.ms - G;
        q.vu += au * dt; q.yu += q.vu * dt; q.vs += as * dt; q.ys += q.vs * dt; q.as = as; q.ft = ft;
        if (xw >= 0) fh -= ft * slopeAt(xw);
      }
      let zv = (1 - M.beta) * Q[0].as + M.beta * Q[1].as, xl = along + fh / Mtot;
      if (M.body) { lpZ += (zv - lpZ) * (dt / 0.012); lpX += (xl - lpX) * (dt / 0.012); zv = lpZ; xl = lpX; bodyN += (r.normal() - bodyN) * 0.02; zv += M.body * G * bodyN * 4; }
      // specific force in the bike frame (x forward, y left, z up), then the sensor's orientation
      let fb = [xl, 0.05 * bodyX, zv + G];
      bodyX += (r.normal() - bodyX) * 0.01;
      for (const k of knocks) {
        if (k.t == null && ((k.type === "knock" && x >= k.x) || (k.type === "stop" && k.s && k.s.t != null && t >= k.s.t + 1.5))) { k.t = t; k.dir = randomRotation(r)[0]; k.g = k.g || r.range(1.5, 4); }
        if (k.t != null && t - k.t < 0.03) { const s = Math.sin(Math.PI * (t - k.t) / 0.03) * k.g * G; fb = fb.map((c, i) => c + s * k.dir[i]); }
      }
      for (const k of knocks) if (k.type === "stop" && !k.s) k.s = stops.find(s => s.x === k.x);
      const fs_ = [0, 1, 2].map(i => rot[i][0] * fb[0] + rot[i][1] * fb[1] + rot[i][2] * fb[2]);
      for (let i = 0; i < 3; i++) acc[i] += fs_[i]; accN++;
      t += dt;
      // GPS fix (late and noisy)
      if (t >= nextFix) {
        nextFix += 1;
        const ti = Math.max(0, Math.round((t - o.gpsLagS) / dt) - 1), xp = ti < xs.length ? xs[ti] : 0;
        const vp = ti >= 0 && ti < xs.length - 1 ? (xs[Math.min(xs.length - 1, ti + 1)] - xs[Math.max(0, ti - 1)]) / (2 * dt) : v;
        gnx = 0.85 * gnx + Math.sqrt(1 - 0.85 * 0.85) * r.normal() * o.gpsNoiseM; gny = 0.85 * gny + Math.sqrt(1 - 0.85 * 0.85) * r.normal() * o.gpsNoiseM;
        const hr = heading * Math.PI / 180, e_ = xp * Math.sin(hr) + gnx, n_ = xp * Math.cos(hr) + gny;
        lastFix = { lat: o.startLat + n_ / 110574, lon: o.startLon + e_ / (111320 * Math.cos(o.startLat * Math.PI / 180)),
          speed: Math.max(0, vp + 0.15 * r.normal()), heading: vp > 1 ? (heading + 3 * r.normal() + 360) % 360 : null, fresh: true };
        fixes.push({ t: Math.round(t * 1000), ...lastFix });
      }
      // sensor sample
      if (t >= nextSample) {
        nextSample += dtS * (1 + jitter * (r() - 0.5));
        engT = t;
        const fe = 20 + 0.6 * v * 3.6;   // single-cylinder firing frequency, roughly rising with speed
        const ev = o.engineG * G * Math.sin(2 * Math.PI * fe * engT + engPh);
        const s = { t: Math.round(t * 1000) };
        const vals = [0, 1, 2].map(i => acc[i] / accN + ev * eng[i] + o.noiseG * G * r.normal());
        s.ax = +vals[0].toFixed(4); s.ay = +vals[1].toFixed(4); s.az = +vals[2].toFixed(4);
        acc = [0, 0, 0]; accN = 0;
        s.speed = lastFix ? +lastFix.speed.toFixed(3) : null; s.heading = lastFix ? lastFix.heading : null;
        if (lastFix && lastFix.fresh) { s.lat = +lastFix.lat.toFixed(7); s.lon = +lastFix.lon.toFixed(7); lastFix.fresh = false; } else { s.lat = null; s.lon = null; }
        out.push(s);
      }
    }
    // truth: time the front wheel reached each feature, and its true position
    const tAt = xx => { let lo = 0, hi = xs.length - 1; if (xx > xs[hi]) return null; while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m] < xx) lo = m + 1; else hi = m; } return Math.round((lo + 1) * dt * 1000); };
    const geo = xx => { const hr = heading * Math.PI / 180; return { lat: o.startLat + xx * Math.cos(hr) / 110574, lon: o.startLon + xx * Math.sin(hr) / (111320 * Math.cos(o.startLat * Math.PI / 180)) }; };
    for (const e of truth) {
      Object.assign(e, { t: tAt(e.x), ...geo(e.x) });
      if (e.x1 != null) { const g1 = geo(e.x1); Object.assign(e, { t1: tAt(e.x1), endLat: g1.lat, endLon: g1.lon, startLat: e.lat, startLon: e.lon }); }
      const ti = e.t != null ? Math.min(xs.length - 1, Math.round(e.t)) : null;
      e.speedKmh = ti != null && ti > 0 ? Math.round((xs[ti] - xs[ti - 1]) / dt * 3.6) : null;
    }
    return { samples: out, truth: truth.filter(e => e.t != null), fixes,
      meta: { simulated: true, seed: o.seed, speedKmh: o.speedKmh, mount: o.mount, hz, headingDeg: heading, gpsLagS: o.gpsLagS, gpsNoiseM: o.gpsNoiseM, lengthM: o.lengthM } };
  }

  return { PhoneSpeed, formatEvent, runUnitScenario, unitScenario, BumpDetector, DET_DEFAULTS, toReport, syntheticRide, rng, truthSeverity, BumpCore, CORE_DEFAULTS, KIND, unitMessage, parseUnitMessage, G, f };
});
