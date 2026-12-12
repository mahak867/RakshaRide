/*
 * RakshaRide road-bump detector: potholes, speed breakers and rough patches from motion sensors.
 *
 * Works on a phone carried anywhere (pocket, handlebar holder, bag, tank bag) and is mirrored in a simpler form
 * on the ESP32 crash unit (hardware/crash-unit/crash_logic.h, lib/unit-sim.js). It is independent of the crash
 * detector (lib/detector.js) and reads the same samples as the ride logs (lib/ride-log.js):
 *   { t: ms, ax, ay, az: m/s^2 including gravity (DeviceMotionEvent.accelerationIncludingGravity), speed: m/s | null }
 *
 * Built on two published methods:
 *  [PP] J. Eriksson, L. Girod, B. Hull, R. Newton, S. Madden, H. Balakrishnan. "The Pothole Patrol: Using a Mobile
 *       Sensor Network for Road Surface Monitoring". ACM MobiSys 2008.
 *       A chain of simple filters on the accelerometer, each rejecting one kind of false event: speed (ignore slow
 *       driving), high-pass (remove turning and braking), z-peak (the vertical peak must be large), xz-ratio (compare
 *       the other axes with the vertical peak) and speed-vs-z (at higher speed the vertical threshold rises). Single
 *       detections are then clustered by location, and a pothole is reported only when several drives agree.
 *  [NC] P. Mohan, V. N. Padmanabhan, R. Ramjee. "Nericell: Rich Monitoring of Road and Traffic Conditions using
 *       Mobile Smartphones". ACM SenSys 2008 (Bangalore).
 *       Virtual reorientation: a phone lies at any angle, so the gravity vector (measured when the vehicle is not
 *       accelerating) gives the vertical axis, and a braking period (GPS speed falling) gives the forward axis.
 *       Two bump detectors: z-peak (a spike, used at higher speed) and z-sus (a sustained dip in vertical
 *       acceleration, which is what a bump or pothole looks like at low speed).
 *
 * What we do with them (streaming, 50-100 Hz, any sample spacing):
 *  1. Virtual reorientation [NC]: a slow gravity estimate in the phone's own frame, updated only while the bike is
 *     not accelerating (|a| within 0.12 g of 1 g). The vertical is the projection on it; the rest is horizontal. A
 *     braking or speeding-up period (GPS) gives the forward axis [NC], which splits the horizontal into forward and
 *     lateral. If the phone is moved (gravity direction jumps), the estimate restarts and detection pauses briefly.
 *  2. High-pass [PP]: the vertical has its own 1 s mean removed, so braking, turning and slopes do not count.
 *  3. Speed filter [PP]: nothing is reported below 10 km/h or without a GPS speed, so a phone dropped while
 *     parked, or a door slam, never counts. GPS speed lags by about 1 s, so the speed reported 1 s later is used.
 *  4. Hits are grouped: everything until 0.7 s of quiet is one event, so the front and rear wheel make one pothole.
 *  5. z-peak + speed-vs-z [PP][NC]: a pothole needs a vertical peak above max(0.9 g, 0.014 g per km/h, 10 x the
 *     background vibration of the last few seconds), so engine buzz and ordinary road texture do not count.
 *     z-sus [NC]: a smoothed (~4 Hz) vertical dip below -0.2 g held for 80 ms or more, at up to 40 km/h, is a speed
 *     breaker when the event is also smooth and roughly symmetric (the bike goes up, over and down) rather than a
 *     short sharp hit. A rider slowing down just before it counts as extra evidence.
 *  6. xz-ratio [PP], adapted: a two-wheeler is single-track, so (unlike a car) a pothole does not rock the vehicle
 *     sideways. An event whose lateral peak (or, before the forward axis is known, whole horizontal peak) is much
 *     larger than its vertical peak is a swerve, a knock on the phone or a phone being handled, and is rejected.
 *  7. Orientation check: if the phone's attitude changed by more than 40 degrees during the event (dropped, crash,
 *     taken out of a pocket) it is not a road bump.
 *  8. Rough patch: 5 or more pothole-sized hits spread over 15 m or more of road are one "rough_patch" event.
 *  9. Severity: the peak vertical acceleration scaled to a 30 km/h reference speed, then low / medium / high.
 * 10. Location clustering [PP] (cluster()): a hazard is "confirmed" only after several detections from different
 *     rides land within 15 m of each other.
 *
 * Thresholds are a v0 tuned on SYNTHETIC rides (syntheticRide() below; tuning seeds are separate from the
 * evaluation seeds in tools/evaluate.js). They must be re-tuned on labelled real rides (TESTING.md).
 * results/RESULTS.md reports where this fails.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRBump = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const G = 9.80665;
  const KINDS = ["pothole", "speed_breaker", "rough_patch"];

  // ---------------------------------------------------------------- vectors
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = a => Math.sqrt(dot(a, a));
  const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const n = len(a); return n > 1e-9 ? scale(a, 1 / n) : [0, 0, 1]; };
  const angleDeg = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * 180 / Math.PI;
  const matVec = (R, v) => [dot(R[0], v), dot(R[1], v), dot(R[2], v)];
  const matMul = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const transpose = R => [0, 1, 2].map(i => [R[0][i], R[1][i], R[2][i]]);
  function rotAxisAngle(axis, ang) {   // Rodrigues: rotation by ang (rad) about axis
    const [x, y, z] = unit(axis), c = Math.cos(ang), s = Math.sin(ang), C = 1 - c;
    return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s],
            [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
            [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
  }

  // Rows of R are the vehicle axes (x forward, y left, z up) written in the phone's frame, so R * a_phone = a_vehicle.
  function frameFromGravity(gravity, forward) {
    const z = unit(gravity);
    let x = forward ? sub(forward, scale(z, dot(forward, z))) : null;
    if (!x || len(x) < 0.2) {   // no usable forward direction: any horizontal axis (the phone axis least along z)
      const e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].sort((p, q) => Math.abs(dot(p, z)) - Math.abs(dot(q, z)))[0];
      x = sub(e, scale(z, dot(e, z)));
    }
    x = unit(x);
    return [x, cross(z, x), z];
  }

  /**
   * Virtual reorientation of a batch of samples [NC]. Assumes the phone did not move inside the batch.
   *  - gravity: mean of the samples whose magnitude is within 15% of 1 g (no strong acceleration), refined once by
   *    dropping samples more than 25 degrees away from that mean.
   *  - forward (optional): least-squares fit of the horizontal acceleration against the GPS speed change dv/dt
   *    (braking gives the strongest signal, as in Nericell; speeding up is used too). Needs speed in the samples.
   * opts: gpsLagMs (GPS speed lags the motion, default 1000), minEvidence (sum of (dv/dt)^2 dt, default 2).
   * Returns { R, gravity, tiltDeg, forward, forwardKnown, samples: [{t, x, y, z, speed}] } (z up, x forward if known).
   */
  function reorient(samples, { gpsLagMs = 1000, minEvidence = 2 } = {}) {
    const vec = s => [s.ax, s.ay, s.az];
    const mean = list => { const m = [0, 0, 0]; for (const s of list) { m[0] += s.ax; m[1] += s.ay; m[2] += s.az; } return scale(m, 1 / (list.length || 1)); };
    let calm = samples.filter(s => Math.abs(len(vec(s)) - G) < 0.15 * G);
    if (calm.length < 10) calm = samples;
    let g = mean(calm);
    const refined = calm.filter(s => angleDeg(vec(s), g) < 25);
    if (refined.length >= 10) g = mean(refined);
    const zU = unit(g);

    // forward axis from speed changes: horizontal acceleration ~ (dv/dt) * forward
    let forward = null, evidence = 0;
    const fix = [];   // GPS speed updates (value changes) with their time
    for (const s of samples) if (s.speed != null && (!fix.length || s.speed !== fix[fix.length - 1].v)) fix.push({ t: s.t, v: s.speed });
    for (let k = 1; k < fix.length - 1; k++) {   // central difference over about 2 s
      const span = (fix[k + 1].t - fix[k - 1].t) / 1000;
      fix[k].dvdt = span > 0.5 && span < 4 ? (fix[k + 1].v - fix[k - 1].v) / span : 0;
    }
    if (fix.length > 3) {
      const acc = [0, 0, 0];
      let j = 1, prevT = null;
      for (const s of samples) {
        const dt = prevT == null ? 0 : Math.max(0.005, Math.min(0.1, (s.t - prevT) / 1000)); prevT = s.t;
        const tg = s.t + gpsLagMs;                     // the GPS reports this motion about gpsLagMs later
        while (j < fix.length - 2 && fix[j + 1].t <= tg) j++;
        const dvdt = fix[j].dvdt || 0;
        if (Math.abs(dvdt) < 0.6 || Math.abs(fix[j].t - tg) > 1500) continue;   // only clear braking / speeding up
        const v = vec(s), h = sub(v, scale(zU, dot(v, zU)));
        acc[0] += dvdt * h[0] * dt; acc[1] += dvdt * h[1] * dt; acc[2] += dvdt * h[2] * dt; evidence += dvdt * dvdt * dt;
      }
      if (evidence >= minEvidence && len(acc) > 1e-6) forward = unit(acc);
    }
    const R = frameFromGravity(g, forward);
    return {
      R, gravity: g.map(x => +x.toFixed(4)), tiltDeg: +angleDeg(g, [0, 0, 1]).toFixed(1), forward, forwardKnown: !!forward,
      samples: samples.map(s => { const r = matVec(R, vec(s)); return { t: s.t, x: r[0], y: r[1], z: r[2], speed: s.speed }; }),
    };
  }

  // ---------------------------------------------------------------- streaming detector
  const DEFAULTS = {
    minKmh: 10,          // [PP] speed filter: below this (or with no GPS speed) nothing is reported
    trigG: 0.4,          // activity: |high-passed vertical| above this (g) ...
    trigFloorK: 6,       // ... and above trigFloorK x the background level (mean |vertical| of the last few seconds)
    zPeakG: 0.9,         // [PP][NC] z-peak: a pothole's peak vertical acceleration must reach this (g) ...
    zPerKmh: 0.014,      // [PP] speed-vs-z: ... and zPerKmh x speed in km/h (faster riding shakes more) ...
    peakFloorK: 10,      // ... and peakFloorK x the background level (rough road, handlebar buzz)
    susG: 0.2,           // [NC] z-sus: the smoothed (~4 Hz) vertical stays below -susG ...
    susFloorK: 4,        // ... (and below -susFloorK x its background level) ...
    susMs: 80,           // ... for at least this long: a sustained dip, the bike rolling over a hump
    sbMaxKmh: 40,        // speed breakers are crossed slowly
    sbSharp: 1.45,       // and are smooth: peak / peak of the smoothed signal <= sbSharp (a pothole hit is sharp) ...
    sbSlowBonus: 0.6,    // ... or <= sbSharp + sbSlowBonus if the rider slowed down before it
    sbSym: 2.2,          // and roughly symmetric: highest push <= sbSym x deepest smoothed dip
    slowedKmh: 6,        // "slowed down": the speed fell by this much in the 10 s before
    xzMax: 1.8,          // [PP] xz-ratio (adapted): horizontal peak must be <= xzMax x vertical peak ...
    latMax: 1.2,         // ... or, once the forward axis is known, lateral peak <= latMax x vertical peak
    gapMs: 700,          // a group of hits ends after this much quiet (front + rear wheel = one event)
    hitGapMs: 150,       // two hits closer than this are one hit
    roughHits: 5,        // a rough patch: at least this many strong hits (each one pothole-sized) ...
    roughM: 15,          // ... spread over at least this many metres of road (duration x speed)
    maxGroupMs: 8000,    // a long rough stretch is reported every 8 s at most
    gravityTauMs: 2000,  // [NC] gravity estimate time constant (updated only while |a| is close to 1 g)
    meanTauMs: 1000,     // [PP] high-pass: time constant of the removed mean
    calmG: 0.12,         // "not accelerating": | |a| - 1 g | below this (g), on a 0.3 s average
    reorientDeg: 30,     // phone moved: gravity direction off by more than this for 0.4 s
    settleMs: 1500,      // no detection for this long after (re)starting the gravity estimate
    gpsLagMs: 1000,      // GPS speed lags the motion by about this much
    maxTiltDeg: 40,      // orientation check: rejected if the phone turned more than this during the event
    refKmh: 30,          // severity: peak g scaled to this speed ...
    sevMed: 0.8,         // ... medium from this scaled peak (g) ...
    sevHigh: 1.6,        // ... high from this one
  };

  const sevRank = { low: 0, medium: 1, high: 2 };
  /** Severity from the peak vertical acceleration normalised by speed: peakG x (refKmh / speed), then thresholds. */
  function severityOf(peakG, speedKmh, o = DEFAULTS) {
    const idx = peakG * (o.refKmh / Math.max(15, Math.min(80, speedKmh || 0)));
    return { severity: idx >= o.sevHigh ? "high" : idx >= o.sevMed ? "medium" : "low", index: +idx.toFixed(2) };
  }

  class BumpDetector {
    constructor(opts = {}) {
      this.o = { ...DEFAULTS, ...opts };
      this.stats = { samples: 0, groups: 0, events: 0, rejected: { slow: 0, weak: 0, xz: 0, moved: 0 } };
      this.reset();
    }

    reset() {
      this.prevT = null; this.sm = null; this.grav = null; this.calmMs = 0; this.offMs = 0; this.readyAt = Infinity;
      this.vMean = null; this.hMean = [0, 0, 0]; this.zs = 0; this.floor = 0.05; this.floorS = 0.03;
      this.fwd = null; this.fwdAcc = [0, 0, 0]; this.fwdEv = 0; this.speeds = []; this.grp = null;
    }

    /** True once the vertical is known and settled: from then on a bump would be noticed (used for "clean passes"). */
    get ready() { return !!this.grav && this.prevT != null && this.prevT >= this.readyAt; }

    /** Current vehicle frame (rows: forward, left, up in phone coordinates), or null before the gravity is known. */
    frame() { return this.grav ? frameFromGravity(this.grav, this.fwd) : null; }

    /** Feed one sample {t ms, ax, ay, az m/s^2 incl. gravity, speed m/s|null}. Returns an event or null. */
    push(s) {
      const o = this.o, a = [s.ax / G, s.ay / G, s.az / G];
      if (!(isFinite(a[0]) && isFinite(a[1]) && isFinite(a[2]) && isFinite(s.t))) return null;
      this.stats.samples++;
      let dt = this.prevT == null ? 20 : s.t - this.prevT;
      if (dt <= 0 || dt > 500) { const keep = this.speeds; this.reset(); this.speeds = keep; dt = 20; }   // stream gap: start again
      this.prevT = s.t;
      const k = tau => 1 - Math.exp(-dt / tau);
      const kmh = s.speed == null || !isFinite(s.speed) ? null : s.speed * 3.6;
      if (kmh != null && (!this.speeds.length || this.speeds[this.speeds.length - 1].t <= s.t - 500)) {
        this.speeds.push({ t: s.t, kmh }); while (this.speeds[0].t < s.t - 10000) this.speeds.shift();
      }

      // ---- 1. virtual reorientation [NC]: gravity in the phone frame ----
      if (!this.sm) this.sm = a.slice();
      const ks = k(300);
      for (let i = 0; i < 3; i++) this.sm[i] += ks * (a[i] - this.sm[i]);
      const calm = Math.abs(len(this.sm) - 1) < o.calmG;
      if (!this.grav) {
        this.calmMs = calm ? this.calmMs + dt : 0;
        if (this.calmMs >= 500) { this.grav = this.sm.slice(); this.readyAt = s.t + o.settleMs; this.vMean = null; }
        return null;
      }
      const moved = calm && angleDeg(this.sm, this.grav) > o.reorientDeg;
      this.offMs = moved ? this.offMs + dt : 0;
      if (this.offMs >= 400) {   // the phone was turned (put in another pocket, picked up): learn it again
        if (this.grp) { this.grp = null; this.stats.rejected.moved++; }
        this.grav = this.sm.slice(); this.readyAt = s.t + o.settleMs; this.vMean = null; this.fwd = null; this.fwdAcc = [0, 0, 0]; this.fwdEv = 0; this.offMs = 0;
        return null;
      }
      if (calm && !this.grp) { const kg = k(o.gravityTauMs); for (let i = 0; i < 3; i++) this.grav[i] += kg * (this.sm[i] - this.grav[i]); }
      const u = unit(this.grav), p = dot(a, u), h = sub(a, scale(u, p));

      // ---- 2. high-pass [PP] ----
      if (this.vMean == null) { this.vMean = p; this.hMean = h.slice(); this.zs = 0; }
      const km = k(o.meanTauMs);
      this.vMean += km * (p - this.vMean);
      for (let i = 0; i < 3; i++) this.hMean[i] += km * (h[i] - this.hMean[i]);
      const z = p - this.vMean, hd = sub(h, this.hMean);
      this.zs += k(40) * (z - this.zs);                              // ~4 Hz smoothing for z-sus

      // forward axis [NC]: horizontal acceleration lines up with GPS speed changes (dv/dt)
      this.learnForward(s.t, hd, h, dt);
      let lateral = len(hd);
      if (this.fwd) { const y = cross(u, this.fwd); lateral = Math.abs(dot(hd, unit(y))); }

      if (s.t < this.readyAt) return null;
      const trig = Math.max(o.trigG, o.trigFloorK * this.floor), susTrig = Math.max(o.susG, o.susFloorK * this.floorS);
      const hit = Math.abs(z) >= trig, dip = this.zs <= -susTrig;

      // ---- 4. group the hits of one bump ----
      let g = this.grp;
      if (!g && (hit || dip)) {
        g = this.grp = { first: s.t, last: s.t, tPeak: s.t, peak: 0, pos: 0, dip: 0, zsMax: 0, hPeak: 0, latPeak: 0, hits: 0, above: false, lastEdge: -Infinity,
          strong: 0, sAbove: false, sEdge: -Infinity, susStart: null, sus: 0, u, floor: this.floor };
        this.stats.groups++;
      }
      // background level (mean |vertical|), clipped so that one bump barely moves it; slower while inside an event
      const kf = k(g ? 12000 : 4000);
      this.floor += kf * (Math.min(Math.abs(z), 3 * this.floor + 0.02) - this.floor);
      this.floorS += kf * (Math.min(Math.abs(this.zs), 3 * this.floorS + 0.01) - this.floorS);
      if (!g) return null;
      if (hit || dip) g.last = s.t;
      if (hit && !g.above && s.t - g.lastEdge >= o.hitGapMs) { g.hits++; g.lastEdge = s.t; }   // a new rising edge = a new hit
      g.above = hit;
      const strong = Math.abs(z) >= Math.max(o.zPeakG, o.zPerKmh * (kmh || 0), o.peakFloorK * g.floor);   // a hit that alone would be a pothole
      if (strong && !g.sAbove && s.t - g.sEdge >= o.hitGapMs) { g.strong++; g.sEdge = s.t; }
      g.sAbove = strong;
      if (Math.abs(z) > g.peak) { g.peak = Math.abs(z); g.tPeak = s.t; }
      g.pos = Math.max(g.pos, z); g.dip = Math.max(g.dip, -this.zs); g.zsMax = Math.max(g.zsMax, this.zs);
      g.hPeak = Math.max(g.hPeak, len(hd)); g.latPeak = Math.max(g.latPeak, lateral);
      if (dip) { if (g.susStart == null) g.susStart = s.t; g.sus = Math.max(g.sus, s.t - g.susStart + dt); } else g.susStart = null;
      if (s.t - g.last >= o.gapMs || s.t - g.first >= o.maxGroupMs) { this.grp = null; return this.close(g, s.t); }
      return null;
    }

    // GPS speed lags the motion by about a second: the speed during the bump is the one reported ~1 s after it.
    speedAt(t) {
      const after = this.speeds.find(x => x.t >= t + this.o.gpsLagMs);
      if (after) return after.kmh;
      return this.speeds.length ? this.speeds[this.speeds.length - 1].kmh : null;
    }

    learnForward(t, hd, h, dt) {
      const sp = this.speeds;
      if (sp.length < 4 || dt <= 0) return;
      const a = sp.find(x => x.t >= t - 2600), b = sp[sp.length - 1];
      if (!a || b.t - a.t < 1500) return;
      const dvdt = (b.kmh - a.kmh) / 3.6 / ((b.t - a.t) / 1000);   // m/s^2, from GPS (lags ~1 s)
      if (Math.abs(dvdt) < 0.8) return;
      const w = dvdt * dt / 1000;
      for (let i = 0; i < 3; i++) this.fwdAcc[i] += w * h[i];
      this.fwdEv += dvdt * dvdt * dt / 1000;
      if (this.fwdEv >= 3) this.fwd = unit(this.fwdAcc);
    }

    close(g, now) {
      const o = this.o, r = this.stats.rejected;
      const kmh = this.speedAt(g.tPeak), dur = g.last - g.first;
      const prevMax = this.speeds.filter(x => x.t >= g.first - 10000 && x.t <= g.first).reduce((m, x) => Math.max(m, x.kmh), 0);
      const f = { t: g.tPeak, kmh, dur, peak: g.peak, pos: g.pos, dip: g.dip, zsMax: g.zsMax, sus: g.sus, hits: g.hits, strong: g.strong,
        hPeak: g.hPeak, latPeak: g.latPeak, fwd: !!this.fwd, floor: g.floor, slowedBy: kmh == null ? 0 : prevMax - kmh,
        tilt: this.sm ? angleDeg(this.sm, g.u) : 0 };
      const verdict = this.classify(f);
      if (o.onGroup) o.onGroup(f, verdict);
      if (verdict.reject) { r[verdict.reject] = (r[verdict.reject] || 0) + 1; return null; }
      this.stats.events++;
      const sev = severityOf(g.peak, kmh, o);
      return {
        t: g.tPeak, kind: verdict.kind, severity: sev.severity, peakG: +g.peak.toFixed(2), zSus: Math.round(g.sus), speedKmh: Math.round(kmh),
        index: sev.index, durMs: Math.round(dur), hits: g.hits, dipG: +g.dip.toFixed(2), detectedAt: now,
      };
    }

    classify(f) {
      const o = this.o;
      if (f.kmh == null || f.kmh < o.minKmh) return { reject: "slow" };                       // 3. speed filter [PP]
      if (f.tilt > o.maxTiltDeg) return { reject: "moved" };                                  // 7. phone moved
      const zThr = Math.max(o.zPeakG, o.zPerKmh * f.kmh, o.peakFloorK * f.floor);
      const sharp = f.peak / Math.max(f.zsMax, f.dip, 0.01), sym = f.pos / Math.max(f.dip, 0.01), slowed = f.slowedBy >= o.slowedKmh;
      let kind = null;
      if (f.strong >= o.roughHits && f.dur / 1000 * f.kmh / 3.6 >= o.roughM) kind = "rough_patch";                                // 8.
      else if (f.kmh <= o.sbMaxKmh && f.sus >= o.susMs && sharp <= o.sbSharp + (slowed ? o.sbSlowBonus : 0) && sym <= o.sbSym) kind = "speed_breaker";   // 5. z-sus [NC]
      else if (f.peak >= zThr) kind = "pothole";                                                                              // 5. z-peak + speed-vs-z [PP]
      if (!kind) return { reject: "weak" };
      if (f.fwd ? f.latPeak > o.latMax * f.peak : f.hPeak > o.xzMax * f.peak) return { reject: "xz" };                         // 6. xz-ratio [PP]
      return { kind };
    }
  }

  // ---------------------------------------------------------------- location clustering [PP]
  function distM(a, b) {
    const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(q));
  }
  /**
   * Group detections by place. reports: [{lat, lon, kind, severity?, peakG?, ride?, t?}] (ride: any id of the ride or
   * device that made it; without one each report counts as its own ride). A cluster is confirmed when it has at least
   * minReports detections from at least minRides different rides [PP]. Returns clusters, largest first.
   */
  function cluster(reports, { radiusM = 15, roughRadiusM = 40, minReports = 3, minRides = 2 } = {}) {
    const out = [];
    const sorted = reports.filter(p => isFinite(p.lat) && isFinite(p.lon)).slice().sort((a, b) => (a.t || 0) - (b.t || 0));
    for (const [i, p] of sorted.entries()) {
      let best = null, bestD = Infinity;
      for (const c of out) {
        const d = distM(c, p), lim = p.kind === "rough_patch" || c.kinds.rough_patch ? roughRadiusM : radiusM;
        if (d <= lim && d < bestD) { best = c; bestD = d; }
      }
      if (!best) { best = { lat: p.lat, lon: p.lon, n: 0, kinds: {}, rides: new Set(), sev: [], peakG: 0, firstT: p.t ?? null, lastT: p.t ?? null }; out.push(best); }
      best.n++; best.lat += (p.lat - best.lat) / best.n; best.lon += (p.lon - best.lon) / best.n;
      best.kinds[p.kind] = (best.kinds[p.kind] || 0) + 1; best.rides.add(p.ride != null ? String(p.ride) : "#" + i);
      if (p.severity in sevRank) best.sev.push(sevRank[p.severity]);
      best.peakG = Math.max(best.peakG, p.peakG || 0); if (p.t != null) best.lastT = p.t;
    }
    return out.map(c => {
      const kind = Object.entries(c.kinds).sort((a, b) => b[1] - a[1])[0][0], s = c.sev.sort((a, b) => a - b);
      return { lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6), kind, kinds: c.kinds, n: c.n, rides: c.rides.size,
        confirmed: c.n >= minReports && c.rides.size >= minRides, severity: s.length ? ["low", "medium", "high"][s[s.length >> 1]] : null,
        peakG: +c.peakG.toFixed(2), firstT: c.firstT, lastT: c.lastT };
    }).sort((a, b) => b.n - a.n);
  }

  // ---------------------------------------------------------------- SYNTHETIC road and ride generator
  // Everything below makes SYNTHETIC data for tests, demos and results/RESULTS.md. It is a physics model, not a recording.
  function rng(seed) {   // mulberry32 + Box-Muller: same seed, same numbers, on every machine
    let s = (seed >>> 0) || 1;
    const r = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.n = () => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
    r.in = (lo, hi) => lo + (hi - lo) * r();
    r.pick = arr => arr[Math.floor(r() * arr.length)];
    return r;
  }
  function randomRotation(r) {   // uniform over all orientations (Shoemake)
    const u1 = r(), u2 = r(), u3 = r();
    const q = [Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3)];
    const [x, y, z, w] = q;
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
  }
  // Phone axes written in the bike frame (x forward, y left, z up); R has them as rows, so R * f_bike = f_phone.
  function mountRotation(mount, r) {
    const deg = Math.PI / 180;
    if (mount === "holder") {      // portrait on the handlebar, screen towards the rider, top leaning forward
      const b = r.in(15, 50) * deg, yaw = r.in(-8, 8) * deg;
      let R = [[0, -1, 0], [Math.sin(b), 0, Math.cos(b)], [-Math.cos(b), 0, Math.sin(b)]];
      if (r() < 0.25) R = matMul(rotAxisAngle([0, 0, 1], (r() < 0.5 ? 1 : -1) * Math.PI / 2), R);   // landscape
      return matMul(R, rotAxisAngle([0, 0, 1], yaw));
    }
    if (mount === "tank") {        // flat in a tank bag, screen up
      const R = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
      return matMul(matMul(R, rotAxisAngle([0, 0, 1], r.in(-15, 15) * deg + (r() < 0.3 ? Math.PI : 0))), rotAxisAngle([1, 0, 0], r.in(-10, 10) * deg));
    }
    if (mount === "pocket") {      // along the thigh (rising 5-35 deg towards the knee), any roll, top to knee or hip
      const el = r.in(5, 35) * deg, yaw = r.in(-12, 12) * deg;
      const d = [Math.cos(el) * Math.cos(yaw), Math.cos(el) * Math.sin(yaw), Math.sin(el)];
      const yAx = r() < 0.5 ? d : scale(d, -1);
      const n0 = unit(cross(yAx, [0, 0, 1]));           // a direction across the thigh
      const roll = r() * 2 * Math.PI;
      const xAx = matVec(rotAxisAngle(yAx, roll), n0), zAx = cross(xAx, yAx);
      return [xAx, yAx, zAx];
    }
    return randomRotation(r);      // bag, frame (any fixed orientation)
  }
  const MOUNTS = {   // where the sensor sits: chassis point p (0 front axle .. 1 rear axle), body filters [Hz, damping],
                     // engine vibration reaching the sensor (g), height above the roll axis (m), slow sway (deg)
    holder: { p: 0.0, body: [], eng: [0.15, 0.45], h: 1.0, sway: 0 },
    tank:   { p: 0.3, body: [[14, 0.25]], eng: [0.06, 0.2], h: 0.8, sway: 0 },
    pocket: { p: 0.6, body: [[7, 0.3]], eng: [0.01, 0.03], h: 0.75, sway: 2.5 },
    bag:    { p: 0.65, body: [[4.5, 0.4], [8, 0.3]], eng: [0.004, 0.012], h: 1.2, sway: 3.5 },
    frame:  { p: 0.55, body: [], eng: [0.06, 0.18], h: 0.6, sway: 0 },
  };

  const DX = 0.02;   // road profile grid, m
  function buildRoad(lengthM, roadClass, events, r) {
    const n = Math.ceil((lengthM + 10) / DX) + 1, z = new Float64Array(n);
    // ISO 8608 roughness (Gd(n0) at n0 = 0.1 cycles/m, m^3): a leaky random walk has the standard 1/n^2 spectrum
    const G0 = { A: 16e-6, B: 64e-6, C: 256e-6, D: 1024e-6, E: 4096e-6 }[roadClass] || 64e-6;
    const sig = Math.PI * 0.1 * Math.sqrt(2 * G0 * DX), leak = 2 * Math.PI * 0.02 * DX;
    for (let i = 1; i < n; i++) z[i] = z[i - 1] * (1 - leak) + sig * r.n();
    const at = x => Math.max(0, Math.min(n - 1, Math.round(x / DX)));
    const hole = (x0, L, d, edge) => { for (let i = at(x0); i <= at(x0 + L); i++) { const x = i * DX - x0; z[i] -= d * Math.min(1, x / edge, (L - x) / edge); } };
    for (const e of events) {
      if (e.type === "pothole") hole(e.x, e.lengthM, e.depthCm / 100, e.edgeM || 0.04);
      else if (e.type === "speed_breaker") { const L = e.lengthM, hh = e.heightCm / 100; for (let i = at(e.x); i <= at(e.x + L); i++) { const u = (i * DX - e.x) / L * 2 - 1; z[i] += hh * Math.max(0, 1 - u * u); } }
      else if (e.type === "joint") { for (let i = at(e.x); i <= at(e.x + e.lengthM); i++) z[i] += e.heightCm / 100; }
      else if (e.type === "rumble") for (let b = 0; b < e.bars; b++) for (let i = at(e.x + b * e.spacingM); i <= at(e.x + b * e.spacingM + 0.12); i++) z[i] += e.heightCm / 100;
      else if (e.type === "rough_patch") {   // broken surface: extra roughness plus small potholes every 1-4 m
        let w = 0; const s2 = Math.PI * 0.1 * Math.sqrt(2 * 4096e-6 * DX);
        for (let i = at(e.x); i <= at(e.x + e.lengthM); i++) { w = w * (1 - 0.02) + s2 * r.n(); z[i] += w; }
        for (let x = e.x + r.in(0, 2); x < e.x + e.lengthM - 0.5; x += r.in(1, 4)) hole(x, r.in(0.2, 0.6), r.in(0.015, e.depthCm / 100), 0.03);
      }
    }
    // the tyre (radius 0.3 m) cannot follow short dips: the wheel centre rides on the envelope of the profile
    const Rt = 0.3, w = Math.round(Rt / DX), circ = new Float64Array(2 * w + 1);
    for (let j = -w; j <= w; j++) circ[j + w] = Math.sqrt(Math.max(0, Rt * Rt - (j * DX) ** 2)) - Rt;
    const env = new Float64Array(n);
    for (let i = 0; i < n; i++) { let m = -Infinity; for (let j = Math.max(0, i - w), e2 = Math.min(n - 1, i + w); j <= e2; j++) { const v = z[j] + circ[j - i + w]; if (v > m) m = v; } env[i] = m; }
    return { env, n };
  }

  /**
   * One SYNTHETIC ride along a straight road. Physics: ISO 8608 road roughness, tyre envelope, front and rear
   * quarter-car models (unilateral tyre, digressive damper, bump stops), speed control (riders slow down for speed
   * breakers and stops), engine vibration from engine speed (aliased by the sampling, as on a real phone), the body
   * between seat and phone (pocket, bag), turns and swerves (lean), random phone orientation per mount, sensor noise,
   * bias and scale error, sample-time jitter, and a GPS speed that updates once a second with lag and noise.
   * spec: { seed, mount: holder|tank|pocket|bag|frame, hz, cruiseKmh, road: A..E, lengthM, events: [...] }
   * events (x in m along the road):
   *   pothole {x, depthCm, lengthM, crossKmh?}, speed_breaker {x, heightCm, lengthM, crossKmh?}, rough_patch {x, lengthM, depthCm},
   *   (crossKmh: the rider slows down to this speed before it; leave it out and the rider does not slow down)
   *   joint {x, heightCm, lengthM}, rumble {x, bars, spacingM, heightCm}, brake {x, toKmh, decel}, stop {x, dwellS, drop},
   *   turn {x, leanDeg, durS}, swerve {x, leanDeg, durS}, leg {x} (gear-shift leg lift), reorient {x} (phone moved).
   * Returns { samples: [{t, ax, ay, az, speed}], truth: [{type, t, tEnd, kmh, ...}], meta } — all SYNTHETIC.
   */
  function syntheticRide(spec = {}) {
    const r = rng(spec.seed ?? 1), mount = spec.mount || "pocket", M = MOUNTS[mount] || MOUNTS.pocket;
    const hz = spec.hz || 50, cruise = (spec.cruiseKmh ?? 40) / 3.6, lengthM = spec.lengthM ?? 600, roadClass = spec.road || "B";
    const events = (spec.events || []).map(e => ({ ...e })).sort((a, b) => a.x - b.x);
    const road = buildRoad(lengthM + 5, roadClass, events, r);
    const WB = r.in(1.2, 1.35), dtS = 0.001;
    const envAt = x => { const i = x / DX, i0 = Math.max(0, Math.min(road.n - 2, Math.floor(i))), f = Math.max(0, Math.min(1, i - i0)); return road.env[i0] * (1 - f) + road.env[i0 + 1] * f; };
    const slopeAt = x => (envAt(x + DX) - envAt(x - DX)) / (2 * DX);
    const var_ = (v, p = 0.15) => v * r.in(1 - p, 1 + p);
    const qc = (ms, mu, ks, cs, kt, travel) => ({ zs: 0, vs: 0, zu: 0, vu: 0, ms, mu, ks, cs, kt, Fst: (ms + mu) * G, travel, as: 0, Ft: 0 });
    const front = qc(var_(55), var_(12), var_(12000), var_(650), var_(140000), 0.07), rear = qc(var_(95), var_(14), var_(22000), var_(1150), var_(160000), 0.06);
    const Mtot = front.ms + front.mu + rear.ms + rear.mu;
    function qcStep(q, w) {
      const rel = q.zu - q.zs, relv = q.vu - q.vs, knee = 0.25, arv = Math.abs(relv);
      let Fs = q.ks * rel + (arv < knee ? q.cs * relv : Math.sign(relv) * q.cs * (knee + 0.35 * (arv - knee)));
      if (rel > q.travel) Fs += 15 * q.ks * (rel - q.travel); else if (rel < -0.04) Fs += 15 * q.ks * (rel + 0.04);
      let Ft = q.kt * (w - q.zu); if (Ft < -q.Fst) Ft = -q.Fst;   // a tyre cannot pull the wheel down
      q.as = Fs / q.ms; q.Ft = Ft;
      q.vs += q.as * dtS; q.zs += q.vs * dtS; q.vu += (Ft - Fs) / q.mu * dtS; q.zu += q.vu * dtS;
    }
    const body = M.body.map(([fn, zeta]) => ({ w: 2 * Math.PI * fn * r.in(0.85, 1.15), zeta, st: [[0, 0], [0, 0], [0, 0]] }));
    const bodyStep = (b, i, ain) => { const s = b.st[i], rdd = -ain - 2 * b.zeta * b.w * s[1] - b.w * b.w * s[0]; s[1] += rdd * dtS; s[0] += s[1] * dtS; return ain + rdd; };
    const fc = mount === "frame" ? 44 : 0.45 * hz, kLp = 1 - Math.exp(-dtS * 2 * Math.PI * fc), lp = [0, 0, 0];
    const engA = r.in(M.eng[0], M.eng[1]), engPh = [r() * 6.3, r() * 6.3, r() * 6.3], latCouple = r.in(-0.15, 0.15);
    const bias = [r.n() * 0.015, r.n() * 0.015, r.n() * 0.015], gain = [1 + r.n() * 0.015, 1 + r.n() * 0.015, 1 + r.n() * 0.015];
    const noise = mount === "frame" ? 0.008 : 0.012;
    let R = spec.rotation || mountRotation(mount, r);
    const sway = [0, 0, 0], swayK = M.sway * Math.PI / 180;
    const gpsLag = spec.gpsLagMs ?? r.in(600, 1300), gpsNoise = spec.gpsNoiseKmh ?? r.in(0.3, 1.2), gpsPhase = r.in(0, 1000);

    // state
    let t = 0, x = 0, v = spec.startKmh != null ? spec.startKmh / 3.6 : cruise, aLong = 0, cruiseNow = cruise, engPhase = 0, lean = 0, leanA = 0;
    let gear = 1, nextSample = 0, gpsNext = gpsPhase, gpsVal = null, dropT = null, dropR = null, rot = null;
    const vHist = [], samples = [], truth = [];
    const pending = events.slice();
    const active = { brake: null, lean: [], legs: [] };
    const slowFor = events.filter(e => e.crossKmh != null), stops = events.filter(e => e.type === "stop");   // riders slow down for these
    const truthOf = new Map();
    const startTruth = (e, kmh) => { const tr = { type: e.type, t, tEnd: t, kmh: Math.round(kmh), x: e.x, ...("depthCm" in e ? { depthCm: e.depthCm } : {}), ...("heightCm" in e ? { heightCm: e.heightCm } : {}), ...("lengthM" in e ? { lengthM: e.lengthM } : {}) }; truth.push(tr); truthOf.set(e, tr); return tr; };
    const maxT = spec.maxS ? spec.maxS * 1000 : 3600e3;

    while (x < lengthM && t < maxT) {
      // ---- rider: speed control ----
      cruiseNow += (cruise - cruiseNow) * 0.0002 + r.n() * 0.0035;   // slow wander around the cruise speed
      let vDes = cruiseNow;
      const xf = x + WB;
      for (const e of slowFor) if (xf < e.x + (e.lengthM || 0) + WB + 2) { const vc = e.crossKmh / 3.6, dd = e.decel || 1.8; vDes = Math.min(vDes, Math.sqrt(vc * vc + 2 * dd * Math.max(0, e.x - 4 - xf))); }
      for (const e of stops) if (!e.done) vDes = Math.min(vDes, Math.sqrt(2 * 2.0 * Math.max(0, e.x - xf)));
      let a = Math.max(-3.5, Math.min(2.2 - 0.02 * v * 3.6 * 0.5, 1.2 * (vDes - v)));
      const st = stops.find(e => !e.done && e.x - xf < 3 && v < 1.0);
      if (st) {   // stopped at a signal: dwell, maybe drop the phone
        if (st.t0 == null) { st.t0 = t; startTruth(st, 0); }
        v = 0; a = 0;
        if (st.drop && dropT == null && t - st.t0 > 1500) { dropT = t; dropR = randomRotation(r); }
        if (t - st.t0 > (st.dwellS || 6) * 1000) { st.done = true; truthOf.get(st).tEnd = t; if (dropT != null) { rot = { from: R, to: mountRotation(mount, r), t0: t, dur: 1000 }; dropT = null; } }
      }
      if (active.brake) {
        const b = active.brake;
        if (v * 3.6 > b.toKmh && !b.held) a = -b.decel; else { b.held = b.held || t; a = Math.min(a, 0); if (t - b.held > 1500) { truthOf.get(b).tEnd = t; active.brake = null; } }
      }
      aLong = a; v = Math.max(0, v + a * dtS); x += v * dtS;

      // ---- events that start here ----
      while (pending.length && pending[0].x <= x + WB) {
        const e = pending.shift(), kmh = v * 3.6;
        if (e.type === "brake") { active.brake = e; startTruth(e, kmh); }
        else if (e.type === "turn" || e.type === "swerve") { active.lean.push({ e, t0: t, A: (e.leanDeg || 20) * Math.PI / 180 * (r() < 0.5 ? 1 : -1), T: (e.durS || 3) * 1000 }); startTruth(e, kmh).tEnd = t + (e.durS || 3) * 1000; }
        else if (e.type === "leg") { active.legs.push({ t0: t, T: r.in(250, 500), A: r.in(0.05, 0.2) * (r() < 0.5 ? 1 : -1) * G, ax: unit([r.n(), r.n(), r.n()]), rotA: r.in(3, 10) * Math.PI / 180 }); startTruth(e, kmh).tEnd = t + 500; }
        else if (e.type === "reorient") { rot = { from: R, to: mountRotation(mount, r), t0: t, dur: r.in(600, 1200) }; startTruth(e, kmh).tEnd = t + rot.dur; }
        else if (e.type !== "stop") startTruth(e, kmh);
      }
      for (const tr of truth) if (tr.open !== false && tr.lengthM != null && x >= tr.x + tr.lengthM + 0.2) { tr.tEnd = t; tr.open = false; }   // rear wheel past it

      // ---- suspension ----
      qcStep(front, envAt(x + WB)); qcStep(rear, envAt(x));
      const pitch = (rear.zs - front.zs) / WB - 0.04 * aLong / G;                 // nose down under braking
      let av = (1 - M.p) * front.as + M.p * rear.as;
      const fx = -0.6 * (slopeAt(x + WB) * (front.Ft + front.Fst) + slopeAt(x) * (rear.Ft + rear.Fst)) / Mtot;   // edge impacts push back
      // lean (turns, swerves): roll acceleration at the sensor height gives a lateral push
      leanA = 0; let leanNow = 0;
      for (const L of active.lean) { const u = (t - L.t0) / L.T; if (u >= 0 && u <= 1) { const k2 = 2 * Math.PI * Math.PI / (L.T / 1000) ** 2; leanNow += L.A * Math.sin(Math.PI * u) ** 2; leanA += L.A * k2 * Math.cos(2 * Math.PI * u); } }
      active.lean = active.lean.filter(L => t - L.t0 <= L.T);
      lean = leanNow;
      let ay = M.h * leanA + latCouple * av;
      let ax = aLong + fx;
      for (const Lg of active.legs) { const u = (t - Lg.t0) / Lg.T; if (u >= 0 && u <= 1) { const s = Math.sin(2 * Math.PI * u) * Lg.A; ax += s * Lg.ax[0] * 0.5; ay += s * Lg.ax[1] * 0.5; av += s * (0.6 + 0.4 * Math.abs(Lg.ax[2])); } }
      active.legs = active.legs.filter(Lg => t - Lg.t0 <= Lg.T);
      let dyn = [ax, ay, av];
      for (const b of body) dyn = dyn.map((d, i) => bodyStep(b, i, d));
      // sensor low-pass (the chip's own filter); engine vibration is added analytically at the sample time
      for (let i = 0; i < 3; i++) lp[i] += kLp * (dyn[i] - lp[i]);
      // engine: single cylinder, primary imbalance at rpm/60; gear chosen to keep 3000-7000 rpm
      const gears = [18, 32, 48, 65, 90];
      if (v * 3.6 > gears[gear - 1] * 0.95 && gear < 5) gear++; else if (gear > 1 && v * 3.6 < gears[gear - 2] * 0.5) gear--;
      const rpm = v < 0.5 ? 1400 : 2600 + 4800 * Math.min(1, v * 3.6 / gears[gear - 1]);
      const fe = rpm / 60;
      engPhase += 2 * Math.PI * fe * dtS;
      for (let i = 0; i < 3; i++) sway[i] += -sway[i] * dtS / 1.2 + swayK * Math.sqrt(2 * dtS / 1.2) * r.n();
      vHist.push(v);
      t += 1;   // ms

      // ---- GPS: once a second, lagging, noisy ----
      if (t >= gpsNext) {
        const lagI = Math.max(0, vHist.length - 1 - Math.round(gpsLag)), vt = vHist[lagI];
        gpsVal = Math.max(0, vt < 0.3 ? Math.abs(r.n() * 0.25) : vt + r.n() * gpsNoise / 3.6);
        if (spec.gpsGap && t >= spec.gpsGap[0] && t < spec.gpsGap[1]) gpsVal = null;
        gpsNext += 1000;
      }

      // ---- phone sample ----
      if (t >= nextSample) {
        const att = f => 1 / Math.sqrt(1 + (f / fc) ** 2);   // the sensor's own low-pass; MOUNTS.eng is what reaches it
        const eA = engA * G * att(fe), e2 = 0.35 * engA * G * att(2 * fe);
        const eng = [0.6 * eA * Math.sin(engPhase + engPh[0]) + 0.3 * e2 * Math.sin(2 * engPhase), 0.3 * eA * Math.sin(engPhase + engPh[1]), eA * Math.sin(engPhase + engPh[2]) + e2 * Math.sin(2 * engPhase + 1)];
        const fb = [lp[0] + eng[0] - G * Math.sin(pitch), lp[1] + eng[1], lp[2] + eng[2] + G * Math.cos(pitch) / Math.cos(lean)];
        let Rn = R;
        if (rot) { const u = Math.min(1, (t - rot.t0) / rot.dur); const Q = matMul(rot.to, transpose(rot.from)); const ang = Math.acos(Math.max(-1, Math.min(1, (Q[0][0] + Q[1][1] + Q[2][2] - 1) / 2))); const axis = [Q[2][1] - Q[1][2], Q[0][2] - Q[2][0], Q[1][0] - Q[0][1]]; Rn = len(axis) > 1e-9 ? matMul(rotAxisAngle(axis, ang * (0.5 - 0.5 * Math.cos(Math.PI * u))), rot.from) : rot.to; if (u >= 1) { R = rot.to; rot = null; Rn = R; } }
        if (swayK) Rn = matMul(Rn, rotAxisAngle(len(sway) > 1e-12 ? sway : [1, 0, 0], len(sway)));
        let f = matVec(Rn, fb);
        for (const Lg of active.legs) { const u = (t - Lg.t0) / Lg.T; if (mount === "pocket" && u >= 0 && u <= 1) f = matVec(rotAxisAngle(Lg.ax, Lg.rotA * Math.sin(Math.PI * u)), f); }
        if (dropT != null) {   // phone falling and lying on the ground (bike stopped)
          const u = t - dropT;
          if (u < 400) f = [0, 0, 0];
          else if (u < 425) { const d = unit([r.n(), r.n(), r.n()]); f = scale(d, r.in(4, 12) * G); }
          else if (u < 650) f = [r.n() * 3, r.n() * 3, r.n() * 3];
          else f = matVec(dropR, [0, 0, G]);
        }
        const out = f.map((c, i) => c * gain[i] + bias[i] * G + r.n() * noise * G);
        samples.push({ t: Math.round(t), ax: +out[0].toFixed(3), ay: +out[1].toFixed(3), az: +out[2].toFixed(3), speed: gpsVal == null ? null : +gpsVal.toFixed(2) });
        nextSample += (1000 / hz) * Math.max(0.5, Math.min(1.5, 1 + 0.08 * r.n()));
      }
    }
    for (const tr of truth) delete tr.open;
    return { samples, truth, meta: { synthetic: true, seed: spec.seed ?? 1, mount, hz, cruiseKmh: Math.round(cruise * 3.6), road: roadClass, lengthM, rotation: R } };
  }

  /**
   * A random SYNTHETIC road for evaluation: potholes (3-15 cm deep, 0.3-1.5 m long; riders slow down for a quarter of
   * them), speed breakers (6-12 cm high, 1.2-3.7 m long; most crossed at 8-25 km/h, 15% unmarked and barely slowed
   * for, 30% with rumble strips before them), rough patches, and nuisances that must NOT be reported: expansion
   * joints / manhole lips, hard braking, swerves, turns, gear-shift leg lifts, stops with the phone dropped, and the
   * phone being moved in the pocket. `only` limits the mix to some types (e.g. the nuisances for a "smooth road").
   */
  function randomEvents(r, { kmh = 40, lengthM = 700, only = null } = {}) {
    const ev = []; let x = 60;
    const ok = t => !only || only.includes(t);
    while (x < lengthM - 60) {
      const k = r(); let e = null;
      if (k < 0.3) { if (ok("pothole")) { e = { type: "pothole", x, depthCm: r.in(3, 15), lengthM: r.in(0.3, 1.5) }; if (r() < 0.25 && kmh > 25) e.crossKmh = r.in(15, 25); } }
      else if (k < 0.45) {
        if (ok("speed_breaker")) {
          e = { type: "speed_breaker", x, heightCm: r.in(6, 12), lengthM: r.in(1.2, 3.7) };
          e.crossKmh = Math.min(kmh, r() < 0.85 ? r.in(8, 25) : r.in(25, 40));
          if (r() < 0.3) ev.push({ type: "rumble", x: x - 25, bars: 5, spacingM: r.in(0.4, 0.8), heightCm: r.in(0.8, 1.5) });
        }
      }
      else if (k < 0.55) { if (ok("rough_patch")) e = { type: "rough_patch", x, lengthM: r.in(15, 50), depthCm: r.in(3, 6) }; }
      else if (k < 0.62) { if (ok("joint")) e = { type: "joint", x, heightCm: r.in(0.8, 2), lengthM: r.in(0.05, 0.6) }; }
      else if (k < 0.68) { if (ok("brake")) e = { type: "brake", x, toKmh: r.in(0, 15), decel: r.in(5, 7.5) }; }
      else if (k < 0.74) { if (ok("swerve")) e = { type: "swerve", x, leanDeg: r.in(8, 20), durS: r.in(0.7, 1.4) }; }
      else if (k < 0.80) { if (ok("turn")) e = { type: "turn", x, leanDeg: r.in(10, 30), durS: r.in(2, 5) }; }
      else if (k < 0.88) { if (ok("leg")) e = { type: "leg", x }; }
      else if (k < 0.93) { if (ok("stop")) e = { type: "stop", x, dwellS: r.in(4, 10), drop: r() < 0.5 }; }
      else if (ok("reorient")) e = { type: "reorient", x };
      if (e) ev.push(e);
      x += (e && e.lengthM || 0) + r.in(25, 60) * Math.max(1, kmh / 30);
    }
    return ev.sort((a, b) => a.x - b.x);
  }

  /**
   * A short SYNTHETIC trace with one event about 8 s in, like GHDetector.syntheticTrace (tests, demos, unit scenarios).
   * kind: smooth | pothole | speed_breaker | rough_patch | joint | brake | swerve | drop (stop, phone dropped) | reorient
   * opts: { seed, mount, hz, speedKmh, road, depthCm, lengthM, heightCm, crossKmh, rotation, afterS }
   */
  function syntheticTrace(kind, opts = {}) {
    const kmh = opts.speedKmh ?? 40, v = kmh / 3.6, at = Math.max(40, v * 8);
    const E = {
      pothole: { type: "pothole", depthCm: opts.depthCm ?? 8, lengthM: opts.lengthM ?? 0.8, crossKmh: opts.crossKmh },
      speed_breaker: { type: "speed_breaker", heightCm: opts.heightCm ?? 10, lengthM: opts.lengthM ?? 3, crossKmh: opts.crossKmh ?? Math.min(kmh, 15) },
      rough_patch: { type: "rough_patch", lengthM: opts.lengthM ?? 30, depthCm: opts.depthCm ?? 5 },
      joint: { type: "joint", heightCm: opts.heightCm ?? 1.5, lengthM: opts.lengthM ?? 0.3 },
      brake: { type: "brake", toKmh: opts.toKmh ?? 5, decel: opts.decel ?? 6.5 },
      swerve: { type: "swerve", leanDeg: 18, durS: 1 },
      drop: { type: "stop", dwellS: 8, drop: true },
      reorient: { type: "reorient" },
    }[kind];
    if (E && E.crossKmh == null) delete E.crossKmh;
    const lengthM = at + ((E && E.lengthM) || 0) + Math.max(25, v * (opts.afterS ?? 6));
    return syntheticRide({ seed: opts.seed ?? 1, mount: opts.mount || "pocket", hz: opts.hz || 50, cruiseKmh: kmh, road: opts.road || "B",
      lengthM, rotation: opts.rotation, events: E ? [{ ...E, x: at }] : [] });
  }

  /**
   * Score detections against the truth of a SYNTHETIC ride (or labelled real ride). A detection matches a target
   * (pothole, speed_breaker, rough_patch) when its time falls between 0.3 s before the front wheel reaches it and
   * 1.5 s after the rear wheel leaves it. Unmatched detections are false events; if they fall on a nuisance
   * (joint, brake, swerve, phone drop, ...) that is named as the cause.
   */
  function matchEvents(events, truth, { before = 300, after = 1500 } = {}) {
    const targets = truth.filter(x => KINDS.includes(x.type)).map(x => ({ ...x, hits: [] }));
    const nuisance = truth.filter(x => !KINDS.includes(x.type));
    const dets = events.map(e => {
      const near = targets.filter(x => e.t >= x.t - before && e.t <= x.tEnd + after)
        .sort((a, b) => Math.abs(e.t - (a.t + a.tEnd) / 2) - Math.abs(e.t - (b.t + b.tEnd) / 2))[0];
      if (near) { near.hits.push(e); return { ...e, truth: near.type, ok: near.type === e.kind }; }
      const nu = nuisance.find(x => e.t >= x.t - before && e.t <= x.tEnd + after);
      return { ...e, truth: null, cause: nu ? nu.type : "background", ok: false };
    });
    return { targets: targets.map(x => ({ ...x, detected: x.hits.length > 0, kindOk: x.hits.some(e => e.kind === x.type), kinds: x.hits.map(e => e.kind) })), detections: dets };
  }

  return { BumpDetector, reorient, severityOf, cluster, syntheticRide, syntheticTrace, randomEvents, matchEvents, rng, randomRotation, rotAxisAngle, matVec, matMul, transpose, frameFromGravity, DEFAULTS, KINDS, MOUNTS, G };
});
