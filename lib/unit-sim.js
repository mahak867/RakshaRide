/*
 * RakshaRide crash unit: JavaScript port of hardware/crash-unit/crash_logic.h.
 *
 * Used for two things:
 *  - the "simulated crash unit" in the rider app, so the whole Bluetooth integration can be
 *    shown and tested before the ESP32 is bought (it speaks exactly the same messages);
 *  - tests/unit.test.js, which runs the same scenarios through this file and through the
 *    compiled C++ and checks that both print the same thing.
 * Keep it line-for-line with crash_logic.h. Floats are rounded to 32 bits like on the ESP32.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./detector.js"), require("./bump.js"));
  else root.RRUnit = factory(root.GHDetector, root.RRBump);
})(typeof self !== "undefined" ? self : this, function (GHDetector, RRBump) {
  const f = Math.fround;
  const DEFAULTS = { impactG: 4, minSpeedKmh: 15, tiltDeg: 50, stillDevG: 0.15, vibrationStdG: 0.06,
    confirmMs: 6000, stillMs: 2500, phoneAckMs: 15000, phoneFreshMs: 3000, rearmMs: 60000, heartbeatMs: 5000,
    bumpMinKmh: 10, bumpTrigG: 0.4, bumpPotholeG: 0.9, bumpPerKmhG: 0.014, bumpSusG: 0.2, bumpBreakerMaxKmh: 40, bumpSusMs: 80, bumpGapMs: 700 };
  const VIB_N = 200;
  const IDLE = 0, CANDIDATE = 1, ALARM = 2;

  class CrashUnit {
    constructor(emit, cfg = {}) {
      this.emit = emit; this.c = { ...DEFAULTS, ...cfg };
      this.state = IDLE; this.peakG = 0; this.tilt = 0; this.candKmh = 0; this.phoneKmh = 0;
      this.lat = 0; this.lon = 0; this.phoneAck = false; this.phoneCancel = false; this.fallback = false; this.havePhone = false;
      this.grav = [0, 0, 1]; this.mag = new Array(VIB_N).fill(1); this.magIdx = 0; this.candGrav = [0, 0, 1];
      this.lastBeat = 0; this.candAt = 0; this.stillSince = 0; this.alarmAt = 0; this.phoneAt = 0; this.phoneEpoch = 0; this.phoneEpochAt = 0; this.quietUntil = 0; this.prevKmh = 0;
      this.wantSos = false;
      // road bumps (CrashLogic::bump)
      this.bSm = [0, 0, 0]; this.bUp = [0, 0, 1]; this.bH = [0, 0, 0]; this.bKmh = new Array(10).fill(0);
      this.bV = 0; this.bZs = 0; this.bFloor = f(0.05); this.bFloorS = f(0.03); this.bGFloor = 0; this.bMaxKmh = 0;
      this.bPeak = 0; this.bPos = 0; this.bDip = 0; this.bZsMax = 0; this.bHPeak = 0; this.bPendG = 0; this.bPendKmh = 0;
      this.bT = 0; this.bCalm = 0; this.bOff = 0; this.bReady = 0; this.bFirst = 0; this.bLast = 0; this.bSEdge = 0; this.bSusAt = 0; this.bSus = 0;
      this.bKmhI = 0; this.bStrong = 0; this.bPend = "";
      this.bOn = false; this.bUpOk = false; this.bHp = false; this.bGrp = false; this.bSAbove = false; this.bInDip = false;
    }

    onPhoneMessage(now, m) {
      if (m.startsWith("S,")) {
        const p = m.slice(2).split(","), k = parseFloat(p[0]), la = parseFloat(p[1]), lo = parseFloat(p[2]), ep = parseInt(p[3], 10);
        let n = 0; if (!isNaN(k)) { n = 1; if (!isNaN(la)) { n = 2; if (!isNaN(lo)) { n = 3; if (!isNaN(ep)) n = 4; } } }
        if (n >= 1) { this.prevKmh = this.phoneFresh(now) ? this.phoneKmh : 0; this.phoneKmh = f(k); this.phoneAt = now; this.havePhone = true; this.bKmh[this.bKmhI] = f(k); this.bKmhI = (this.bKmhI + 1) % 10; }
        if (n >= 3) { this.lat = la; this.lon = lo; }
        if (n >= 4 && ep) { this.phoneEpoch = ep; this.phoneEpochAt = now; }
      } else if (m === "A") this.phoneAck = true;
      else if (m === "X") this.phoneCancel = true;
    }

    step(now, ax, ay, az, button) {
      const c = this.c, a = [f(ax), f(ay), f(az)];
      const g = f(Math.sqrt(f(f(a[0] * a[0]) + f(a[1] * a[1]) + f(a[2] * a[2]))));
      this.mag[this.magIdx] = g; this.magIdx = (this.magIdx + 1) % VIB_N;
      if (now - this.lastBeat >= c.heartbeatMs) { this.lastBeat = now; this.out(`H,${Math.floor(now / 1000)}`); }
      this.bump(now, a);   // road bumps: reads the crash state, never changes it

      switch (this.state) {
        case IDLE:
          if (g < 1.6) for (let i = 0; i < 3; i++) this.grav[i] = f(this.grav[i] + f(0.02 * f(a[i] - this.grav[i])));
          if (g >= c.impactG && now >= this.quietUntil) {
            if (!this.wasMoving(now)) { this.quietUntil = now + 1000; this.out("X,not_moving"); break; }
            this.state = CANDIDATE; this.candAt = now; this.peakG = g; this.stillSince = 0;
            this.candKmh = this.phoneFresh(now) ? this.recentKmh() : 0;
            this.candGrav = this.grav.slice();
            this.out(`K,${Math.trunc(f(g * 10))}`);
          }
          break;

        case CANDIDATE: {
          if (g > this.peakG) this.peakG = g;
          const still = Math.abs(f(g - 1)) < f(c.stillDevG) && (!this.phoneFresh(now) || this.phoneKmh < 5);
          if (!still) this.stillSince = 0; else if (!this.stillSince) this.stillSince = now ? now : 1;
          if (this.stillSince && now - this.stillSince >= c.stillMs && now - this.candAt > 800) {
            this.tilt = angleDeg(this.candGrav, a);
            if (this.tilt < c.tiltDeg) { this.state = IDLE; this.out("X,upright"); break; }
            this.state = ALARM; this.alarmAt = now; this.phoneAck = this.phoneCancel = false; this.fallback = false; this.wantSos = false;
            this.out(`C,${Math.trunc(f(this.peakG * 10))},${Math.trunc(this.tilt)},${Math.trunc(this.candKmh)}`);
          } else if (now - this.candAt > c.confirmMs) { this.state = IDLE; this.out("X,kept_moving"); }
          break;
        }

        case ALARM:
          if (button || this.phoneCancel) { this.state = IDLE; this.out("X,cancelled"); return false; }
          if (now - this.alarmAt > c.rearmMs) { this.state = IDLE; this.out("X,rearmed"); return false; }
          if (this.phoneAck) return Math.floor(now / 500) % 2 === 1 && now - this.alarmAt < 20000;
          if (now - this.alarmAt < c.phoneAckMs) return Math.floor(now / 250) % 2 === 1;
          if (!this.fallback) { this.fallback = true; this.wantSos = true; this.out(`F,${this.lat.toFixed(5)},${this.lon.toFixed(5)}`); }
          return true;
      }
      return false;
    }

    // ---- road bumps: line-for-line CrashLogic::bump() / bumpEnd() (see crash_logic.h and lib/bump.js) ----
    bump(now, a) {
      const c = this.c;
      let dms = now - this.bT;
      if (!this.bOn || dms < 0 || dms > 200) {   // first sample, or a gap in the samples: start again
        this.bOn = true; dms = 10; this.bUpOk = false; this.bCalm = 0; this.bOff = 0; this.bHp = false; this.bGrp = false;
        for (let i = 0; i < 3; i++) this.bSm[i] = a[i];
      }
      this.bT = now;
      if (this.state === ALARM) this.bPend = "";                                    // it was a crash, not a road bump
      if (this.state === IDLE && this.bPend) { this.sendBump(this.bPend, this.bPendG, this.bPendKmh); this.bPend = ""; }
      const dt = dms;
      let k = f(dt / 300);
      if (k > 1) k = 1;
      for (let i = 0; i < 3; i++) this.bSm[i] = f(this.bSm[i] + f(k * f(a[i] - this.bSm[i])));
      const sn = f(Math.sqrt(dot3(this.bSm, this.bSm)));
      const calm = Math.abs(f(sn - 1)) < f(0.1);
      if (!this.bUpOk) {
        this.bCalm = calm ? this.bCalm + dms : 0;
        if (this.bCalm >= 1000) { for (let i = 0; i < 3; i++) this.bUp[i] = f(this.bSm[i] / sn); this.bUpOk = true; this.bReady = now + 1500; this.bHp = false; }
        return;
      }
      this.bOff = calm && f(dot3(this.bSm, this.bUp) / sn) < f(0.866) ? this.bOff + dms : 0;
      if (this.bOff >= 500) { this.bUpOk = false; this.bCalm = 0; this.bOff = 0; this.bGrp = false; return; }
      if (calm && !this.bGrp) {
        k = f(dt / 5000);
        for (let i = 0; i < 3; i++) this.bUp[i] = f(this.bUp[i] + f(k * f(f(this.bSm[i] / sn) - this.bUp[i])));
        const un = f(Math.sqrt(dot3(this.bUp, this.bUp)));
        for (let i = 0; i < 3; i++) this.bUp[i] = f(this.bUp[i] / un);
      }
      const p = dot3(a, this.bUp), h = [0, 0, 0];
      for (let i = 0; i < 3; i++) h[i] = f(a[i] - f(p * this.bUp[i]));
      if (!this.bHp) { this.bHp = true; this.bV = p; for (let i = 0; i < 3; i++) this.bH[i] = h[i]; this.bZs = 0; }
      k = f(dt / 1000);
      this.bV = f(this.bV + f(k * f(p - this.bV)));
      let hd2 = 0;
      for (let i = 0; i < 3; i++) { this.bH[i] = f(this.bH[i] + f(k * f(h[i] - this.bH[i]))); const d = f(h[i] - this.bH[i]); hd2 = f(hd2 + f(d * d)); }
      const z = f(p - this.bV), az = Math.abs(z), hd = f(Math.sqrt(hd2));
      k = f(dt / 40);
      if (k > 1) k = 1;
      this.bZs = f(this.bZs + f(k * f(z - this.bZs)));
      if (now < this.bReady) return;

      const hit = az >= Math.max(f(c.bumpTrigG), f(6 * this.bFloor)), dip = this.bZs <= -Math.max(f(c.bumpSusG), f(4 * this.bFloorS));
      if (!this.bGrp && (hit || dip)) {
        this.bGrp = true; this.bFirst = this.bLast = now; this.bPeak = this.bPos = this.bDip = this.bZsMax = this.bHPeak = 0; this.bStrong = 0; this.bSus = 0;
        this.bSAbove = this.bInDip = false; this.bGFloor = this.bFloor; this.bMaxKmh = 0;
        for (let i = 0; i < 10; i++) if (this.bKmh[i] > this.bMaxKmh) this.bMaxKmh = this.bKmh[i];
      }
      k = f(dt / (this.bGrp ? 12000 : 4000));
      this.bFloor = f(this.bFloor + f(k * f(Math.min(az, f(f(3 * this.bFloor) + f(0.02))) - this.bFloor)));
      this.bFloorS = f(this.bFloorS + f(k * f(Math.min(Math.abs(this.bZs), f(f(3 * this.bFloorS) + f(0.01))) - this.bFloorS)));
      if (!this.bGrp) return;
      if (hit || dip) this.bLast = now;
      const kmh = this.phoneFresh(now) ? this.phoneKmh : 0;
      const strong = az >= Math.max(Math.max(f(c.bumpPotholeG), f(f(c.bumpPerKmhG) * kmh)), f(10 * this.bGFloor));
      if (strong && !this.bSAbove && (!this.bStrong || now - this.bSEdge >= 150)) { this.bStrong++; this.bSEdge = now; }
      this.bSAbove = strong;
      if (az > this.bPeak) this.bPeak = az;
      if (z > this.bPos) this.bPos = z;
      if (-this.bZs > this.bDip) this.bDip = -this.bZs;
      if (this.bZs > this.bZsMax) this.bZsMax = this.bZs;
      if (hd > this.bHPeak) this.bHPeak = hd;
      if (dip) {
        if (!this.bInDip) { this.bInDip = true; this.bSusAt = now; }
        if (now - this.bSusAt + dms > this.bSus) this.bSus = now - this.bSusAt + dms;
      } else this.bInDip = false;
      if (now - this.bLast >= c.bumpGapMs || now - this.bFirst >= 8000) { this.bGrp = false; this.bumpEnd(now, sn); }
    }

    bumpEnd(now, sn) {
      const c = this.c;
      if (!this.phoneFresh(now) || this.phoneKmh < f(c.bumpMinKmh)) return;
      const kmh = this.phoneKmh;
      if (f(dot3(this.bSm, this.bUp) / sn) < f(0.766)) return;
      const sharp = f(this.bPeak / Math.max(Math.max(this.bZsMax, this.bDip), f(0.01))), sym = f(this.bPos / Math.max(this.bDip, f(0.01)));
      const slowed = f(this.bMaxKmh - kmh) >= 6;
      let kind = "";
      if (this.bStrong >= 5 && f(f(this.bLast - this.bFirst) * kmh) >= 54000) kind = "r";
      else if (kmh <= f(c.bumpBreakerMaxKmh) && this.bSus >= c.bumpSusMs && sharp <= f(slowed ? 2.05 : 1.45) && sym <= f(2.2)) kind = "s";
      else if (this.bPeak >= Math.max(Math.max(f(c.bumpPotholeG), f(f(c.bumpPerKmhG) * kmh)), f(10 * this.bGFloor))) kind = "p";
      if (!kind || this.bHPeak > f(f(1.8) * this.bPeak)) return;
      if (this.state === IDLE) this.sendBump(kind, this.bPeak, kmh);
      else if (this.state === CANDIDATE && (!this.bPend || this.bPeak > this.bPendG)) { this.bPend = kind; this.bPendG = this.bPeak; this.bPendKmh = kmh; }
    }
    sendBump(kind, g, kmh) { this.out(`P,${kind},${Math.trunc(f(g * 10))},${Math.trunc(kmh)}`); }

    takeSos() { const w = this.wantSos; this.wantSos = false; return w; }
    crashEpoch(now) { return this.phoneEpoch ? this.phoneEpoch + Math.floor((now - this.phoneEpochAt) / 1000) : 0; }
    severity() { return this.peakG >= 8 || this.candKmh >= 60 ? "critical" : "serious"; }
    recentKmh() { return this.phoneKmh > this.prevKmh ? this.phoneKmh : this.prevKmh; }   // GPS lags: the higher of the last two reports
    phoneFresh(now) { return this.havePhone && now - this.phoneAt < this.c.phoneFreshMs; }
    wasMoving(now) { return this.phoneFresh(now) ? this.recentKmh() >= this.c.minSpeedKmh : this.vibrationStd() >= f(this.c.vibrationStdG); }
    vibrationStd() {                         // last ~2 s, leaving out the newest sample (the impact itself)
      const skip = (this.magIdx + VIB_N - 1) % VIB_N, n = VIB_N - 1;
      let m = 0, s = 0;
      for (let i = 0; i < VIB_N; i++) if (i !== skip) m = f(m + this.mag[i]);
      m = f(m / n);
      for (let i = 0; i < VIB_N; i++) if (i !== skip) s = f(s + f(f(this.mag[i] - m) * f(this.mag[i] - m)));
      return f(Math.sqrt(f(s / n)));
    }
    out(msg) { this.emit && this.emit(msg); }
  }

  function dot3(u, v) { return f(f(f(u[0] * v[0]) + f(u[1] * v[1])) + f(u[2] * v[2])); }
  function angleDeg(u, v) {
    let d = f(f(f(u[0] * v[0]) + f(u[1] * v[1])) + f(u[2] * v[2]));
    const n = f(f(Math.sqrt(f(f(f(u[0] * u[0]) + f(u[1] * u[1])) + f(u[2] * u[2])))) * f(Math.sqrt(f(f(f(v[0] * v[0]) + f(v[1] * v[1])) + f(v[2] * v[2])))));
    if (n < 1e-6) return 0;
    d = f(d / n); d = d > 1 ? 1 : d < -1 ? -1 : d;
    return f(f(Math.acos(d)) * f(57.2958));
  }

  // Same scenario format and output as hardware/test/replay.cpp.
  function runScenario(text) {
    const lines = [], rules = []; let pending = [], now = 0, buzz = false;
    const unit = new CrashUnit(msg => { lines.push(`${now} ${msg}`); for (const [p, r] of rules) if (msg.startsWith(p)) pending.push(r); });
    for (const raw of text.split("\n")) {
      const t = raw.trim().split(/\s+/); if (!t[0]) continue;
      if (t[0] === "r") rules.push([t[1], t[2]]);
      else if (t[0] === "p") { now = +t[1]; unit.onPhoneMessage(now, t[2]); }
      else if (t[0] === "a") {
        now = +t[1];
        const on = unit.step(now, +t[2], +t[3], +t[4], t[5] !== "0");
        if (on !== buzz) { buzz = on; lines.push(`${now} BUZZ ${on ? "on" : "off"}`); }
        for (const m of pending) unit.onPhoneMessage(now, m);
        pending = [];
        if (unit.takeSos()) lines.push(`${now} SOS ${unit.lat.toFixed(5)},${unit.lon.toFixed(5)} ${unit.severity()}`);
      }
    }
    return lines;
  }

  // Build a scenario from lib/detector.js synthetic traces (m/s^2 -> g).
  // opts: speedKmh, phone (send S every second), lat, lon, epoch, after (ms of extra still samples),
  //       phoneUntil (ms into the trace when the phone goes silent, e.g. broken in the crash),
  //       noise (riding vibration, m/s^2), reply ({ C: "A" }), buttonAt (ms after the trace ends)
  function scenario(kind, opts = {}) {
    const { speedKmh = 55, phone = true, phoneUntil = Infinity, lat = 20.2997, lon = 85.8626, epoch = 1765000000, after = 20000, noise, reply = {}, buttonAt = null } = opts;
    const tr = GHDetector.syntheticTrace(kind, { speedKmh, noise });
    const G = 9.81, out = [];
    for (const [p, r] of Object.entries(reply)) out.push(`r ${p} ${r}`);
    let nextS = 0;
    const sample = (t, s, button) => {
      if (phone && t < phoneUntil && t >= nextS) { out.push(`p ${t} S,${Math.round(s.speed * 3.6)},${lat},${lon},${epoch + Math.floor(t / 1000)}`); nextS = t + 1000; }
      out.push(`a ${t} ${(s.ax / G).toFixed(4)} ${(s.ay / G).toFixed(4)} ${(s.az / G).toFixed(4)} ${button ? 1 : 0}`);
    };
    // the unit starts 1 s before the trace so the riding attitude is learned the same way
    for (const s of tr) sample(s.t + 1000, s, false);
    const last = tr[tr.length - 1], end = last.t + 1000;
    for (let t = end + 20; t <= end + after; t += 20) sample(t, { ...last, speed: 0 }, buttonAt != null && t >= end + buttonAt && t < end + buttonAt + 200);
    return out.join("\n") + "\n";
  }

  // Build a scenario from a SYNTHETIC ride with the unit bolted to the frame (lib/bump.js): 100 Hz samples like the
  // firmware, and the phone's GPS speed once a second. kind: smooth | pothole | speed_breaker | rough_patch | joint |
  // brake | swerve | drop. opts: speedKmh, seed, phone, lat, lon, epoch, and any RRBump.syntheticTrace option.
  function roadScenario(kind, opts = {}) {
    const { phone = true, lat = 20.2997, lon = 85.8626, epoch = 1765000000, ...rest } = opts;
    const tr = RRBump.syntheticTrace(kind, { mount: "frame", hz: 100, speedKmh: 40, ...rest }), G = RRBump.G, out = [];
    let nextS = null;
    for (const s of tr.samples) {
      if (phone && s.speed != null && (nextS == null || s.t >= nextS)) { out.push(`p ${s.t} S,${Math.round(s.speed * 3.6)},${lat},${lon},${epoch + Math.floor(s.t / 1000)}`); nextS = s.t + 1000; }
      out.push(`a ${s.t} ${(s.ax / G).toFixed(4)} ${(s.ay / G).toFixed(4)} ${(s.az / G).toFixed(4)} 0`);
    }
    return out.join("\n") + "\n";
  }

  // Virtual unit for the browser: plays riding vibration at 50 Hz, lets you inject a trace.
  class VirtualUnit {
    constructor(onMessage) {
      this.onMessage = onMessage; this.unit = new CrashUnit(m => this.onMessage(m)); this.t0 = Date.now(); this.queue = []; this.buzz = false;
      this.timer = setInterval(() => this.tick(), 20);
    }
    now() { return Date.now() - this.t0; }
    write(msg) { this.unit.onPhoneMessage(this.now(), msg); }
    inject(kind, speedKmh = 55) {
      const tr = GHDetector.syntheticTrace(kind, { speedKmh, noise: 3 });
      const i = tr.findIndex(s => Math.hypot(s.ax, s.ay, s.az) > 30);
      this.queue = tr.slice(Math.max(0, i - 10)).map(s => [s.ax / 9.81, s.ay / 9.81, s.az / 9.81]);
      this.hold = this.queue[this.queue.length - 1];
    }
    // A SYNTHETIC road bump (lib/bump.js, frame mount, unit upright like the idle vibration): pothole | speed_breaker |
    // rough_patch. Returns the event and the ride's GPS speed once a second from now ({ ms, kmh }), which the phone
    // should report to the unit so that the speed filter and the speed-breaker rule see the same ride.
    injectRoad(kind, speedKmh = 40, opts = {}) {
      const tr = RRBump.syntheticTrace(kind, { mount: "frame", hz: 50, speedKmh, seed: 1 + Math.floor(Math.random() * 1e6), rotation: [[1, 0, 0], [0, 0, 1], [0, -1, 0]], afterS: 2, ...opts });
      const ev = tr.truth[0] || null, G = RRBump.G;
      const lead = ev && ev.kmh < speedKmh - 5 ? 8000 : 3000;   // a rider slowing for a speed breaker: show the slow-down
      const t0 = ev ? Math.max(0, ev.t - lead) : 0, rows = tr.samples.filter(s => s.t >= t0);
      this.queue = rows.map(s => [s.ax / G, s.ay / G, s.az / G]);
      this.hold = null;
      const speeds = [];
      for (let ms = 0; ms <= rows.length * 20; ms += 1000) { const s = rows[Math.min(rows.length - 1, Math.round(ms / 20))]; if (s.speed != null) speeds.push({ ms, kmh: Math.round(s.speed * 3.6) }); }
      return { event: ev, speeds };
    }
    pressButton() { this.button = 6; }
    tick() {
      const n = Math.random, s = this.queue.length ? this.queue.shift() : this.hold || [0.03 + (n() - 0.5) * 0.3, 1 + (n() - 0.5) * 0.3, 0.05 + (n() - 0.5) * 0.3];
      if (!this.queue.length && this.hold && this.unit.state === 0) this.hold = null;   // back to riding once it is over
      const on = this.unit.step(this.now(), s[0], s[1], s[2], (this.button = Math.max(0, (this.button || 0) - 1)) > 0);
      if (on !== this.buzz) { this.buzz = on; this.onBuzz && this.onBuzz(on); }
      if (this.unit.takeSos()) this.onSos && this.onSos(this.unit);
    }
    close() { clearInterval(this.timer); }
  }

  return { CrashUnit, runScenario, scenario, roadScenario, VirtualUnit, DEFAULTS };
});
