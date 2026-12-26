/*
 * Fall Guard crash unit: JavaScript port of hardware/crash-unit/crash_logic.h.
 *
 * Used for two things:
 *  - the "simulated crash unit" in the rider app, so the whole Bluetooth integration can be
 *    shown and tested before the ESP32 is bought (it speaks exactly the same messages);
 *  - tests/unit.test.js, which runs the same scenarios through this file and through the
 *    compiled C++ and checks that both print the same thing.
 * The road-bump logic (hardware/crash-unit/bump_logic.h) is ported in lib/bump.js (BumpCore); the
 * VirtualUnit below runs it alongside, like the firmware, and sends its "P,..." messages.
 * Keep it line-for-line with crash_logic.h. Floats are rounded to 32 bits like on the ESP32.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./detector.js"), require("./bump.js"));
  else root.RRUnit = factory(root.GHDetector, root.RRBump);
})(typeof self !== "undefined" ? self : this, function (GHDetector, RRBump) {
  const f = Math.fround;
  const DEFAULTS = { impactG: 4, minSpeedKmh: 15, tiltDeg: 50, stillDevG: 0.15, vibrationStdG: 0.06,
    confirmMs: 6000, stillMs: 2500, phoneAckMs: 15000, phoneFreshMs: 3000, rearmMs: 60000, heartbeatMs: 5000,
    downCos: 0.5, uprightCos: 0.866, downTiltCos: 0.643,   // cosines of 60, 30 and 50 deg
    downHoldMs: 500, downWindowMs: 15000, movingWithinMs: 3000, learnMs: 3000, relearnMs: 10000, vibRideMs: 1000, rideOnMs: 5000, downRoute: true,
    askJoltG: 2.5, askStopMs: 3000, askHoldMs: 10000, askAckMs: 45000, askRoute: true };   // ask-first route
  const VIB_N = 200;
  const IDLE = 0, CANDIDATE = 1, ALARM = 2;

  class CrashUnit {
    constructor(emit, cfg = {}) {
      this.emit = emit; this.c = { ...DEFAULTS, ...cfg };
      this.state = IDLE; this.peakG = 0; this.tilt = 0; this.candKmh = 0; this.phoneKmh = 0;
      this.lat = 0; this.lon = 0; this.phoneAck = false; this.phoneCancel = false; this.fallback = false; this.havePhone = false;
      this.grav = [0, 0, 1]; this.mag = new Array(VIB_N).fill(1); this.magIdx = 0; this.eventAt = 0; this.candGrav = [0, 0, 1];
      this.lastBeat = 0; this.candAt = 0; this.stillSince = 0; this.alarmAt = 0; this.phoneAt = 0; this.phoneEpoch = 0; this.phoneEpochAt = 0; this.quietUntil = 0; this.prevKmh = 0;
      this.wantSos = false;
      this.lp = [0, 0, 1]; this.up = [0, 0, 1]; this.downPeak = 0; this.downKmh = 0; this.lastKmh = 0;   // bike-down route
      this.learnSince = 0; this.rideAt = 0; this.rideMs = 0; this.movedAt = 0; this.downSince = 0; this.downAt = 0; this.downStill = 0; this.haveUp = false; this.moved = false; this.learnN = 0; this.learnSum = [0, 0, 0];
      this.asking = false; this.joltPeak = 0; this.joltKmh = 0; this.joltAt = 0; this.stopAt = 0;   // ask-first route
    }

    onPhoneMessage(now, m) {
      if (m.startsWith("S,")) {
        const p = m.slice(2).split(","), k = parseFloat(p[0]), la = parseFloat(p[1]), lo = parseFloat(p[2]), ep = parseInt(p[3], 10);
        let n = 0; if (!isNaN(k)) { n = 1; if (!isNaN(la)) { n = 2; if (!isNaN(lo)) { n = 3; if (!isNaN(ep)) n = 4; } } }
        if (n >= 1) { this.prevKmh = this.phoneFresh(now) ? this.phoneKmh : 0; this.phoneKmh = f(k); this.phoneAt = now; this.havePhone = true; }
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

      if (c.downRoute && this.state !== ALARM && this.bikeDown(now, a, g)) {
        this.state = ALARM; this.alarmAt = now; this.phoneAck = this.phoneCancel = false; this.fallback = false; this.wantSos = false;
        this.peakG = this.downPeak; this.candKmh = this.downKmh; this.asking = false; this.joltAt = 0;
        this.out(`C,${Math.trunc(f(this.peakG * 10))},${Math.trunc(this.tilt)},${Math.trunc(this.candKmh)}`);
        return false;
      }
      if (c.askRoute && this.state !== ALARM && this.hitUpright(now, a, g)) {
        this.state = ALARM; this.alarmAt = now; this.phoneAck = this.phoneCancel = false; this.fallback = false; this.wantSos = false;
        this.peakG = this.joltPeak; this.candKmh = this.joltKmh; this.asking = true; this.tilt = 0;
        this.endDown();
        this.out(`Q,${Math.trunc(f(this.peakG * 10))},${Math.trunc(this.candKmh)}`);
        return false;
      }

      switch (this.state) {
        case IDLE:
          if (g < 1.6) for (let i = 0; i < 3; i++) this.grav[i] = f(this.grav[i] + f(0.02 * f(a[i] - this.grav[i])));
          if (g >= c.impactG && now >= this.quietUntil) {
            if (!this.wasMoving(now)) { this.quietUntil = now + 1000; this.out("X,not_moving"); break; }
            this.state = CANDIDATE; this.candAt = now; this.peakG = g; this.stillSince = 0;
            this.candKmh = this.phoneFresh(now) ? this.recentKmh() : 0; this.eventAt = now;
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
            this.endDown(); this.asking = false; this.joltAt = 0;
            this.out(`C,${Math.trunc(f(this.peakG * 10))},${Math.trunc(this.tilt)},${Math.trunc(this.candKmh)}`);
          } else if (now - this.candAt > c.confirmMs) { this.state = IDLE; this.out("X,kept_moving"); }
          break;
        }

        case ALARM:
          if (button || this.phoneCancel) { this.state = IDLE; this.out("X,cancelled"); return false; }
          if (now - this.alarmAt > c.rearmMs) { this.state = IDLE; this.out("X,rearmed"); return false; }
          if (this.asking && this.phoneFresh(now) && this.phoneKmh >= c.minSpeedKmh) { this.state = IDLE; this.out("X,rode_on"); return false; }
          if (this.phoneAck) return Math.floor(now / 500) % 2 === 1 && now - this.alarmAt < 20000;
          if (now - this.alarmAt < (this.asking ? c.askAckMs : c.phoneAckMs)) return Math.floor(now / 250) % 2 === 1;
          if (!this.fallback) { this.fallback = true; this.wantSos = true; this.out(`F,${this.lat.toFixed(5)},${this.lon.toFixed(5)}`); }
          return true;
      }
      return false;
    }

    // One sample of the ask-first route. True when the bike took a hard sideways hit while riding, stopped, and stayed stopped.
    hitUpright(now, a, g) {
      const c = this.c, up = this.up;
      if (!this.haveUp) { this.joltAt = 0; return false; }
      if (!this.joltAt || now - this.joltAt < 300) {
        const n = f(Math.sqrt(f(f(f(up[0] * up[0]) + f(up[1] * up[1])) + f(up[2] * up[2]))));
        let along = 0, side = 0;
        for (let i = 0; i < 3; i++) along = f(along + f(f(f(a[i] - up[i]) * up[i]) / n));
        for (let i = 0; i < 3; i++) { const d = f(f(a[i] - up[i]) - f(f(along * up[i]) / n)); side = f(side + f(d * d)); }
        if (!this.joltAt) {
          if (f(Math.sqrt(side)) < c.askJoltG || !this.moved || now - this.movedAt > c.movingWithinMs) return false;
          this.joltAt = now ? now : 1; this.stopAt = 0; this.joltPeak = g; this.joltKmh = this.lastKmh;
        }
        if (g > this.joltPeak) this.joltPeak = g;
      }
      let dev = 0;
      for (let i = 0; i < 3; i++) { const d = f(a[i] - this.lp[i]); dev = f(dev + f(d * d)); }
      const slow = this.phoneFresh(now) ? this.phoneKmh < 5 : f(Math.sqrt(dev)) < f(c.stillDevG);
      if (!slow) { this.stopAt = 0; if (now - this.joltAt > c.askStopMs) this.joltAt = 0; return false; }   // rode on, or rode off again
      if (!this.stopAt) this.stopAt = now ? now : 1;
      if (now - this.stopAt < c.askHoldMs) return false;
      const began = this.joltAt;
      this.joltAt = 0;
      if (!this.phoneFresh(now) && this.vibrationStd() >= f(c.vibrationStdG)) return false;   // alone: a very smooth road is still a road
      this.eventAt = began;
      return true;
    }

    endDown() { this.downSince = this.downAt = this.downStill = 0; this.moved = false; }   // the bike has to ride again before this route can fire again
    // One sample of the bike-down route. True when the bike went down while riding and now lies still.
    bikeDown(now, a, g) {
      const c = this.c, lp = this.lp, up = this.up;
      let dev = 0;
      for (let i = 0; i < 3; i++) { lp[i] = f(lp[i] + f(f(0.04) * f(a[i] - lp[i]))); const d = f(a[i] - lp[i]); dev = f(dev + f(d * d)); }
      dev = f(Math.sqrt(dev));
      const moving = !this.downAt && this.wasMoving(now);
      if (!this.haveUp) {                         // the unit can be mounted any way round: learn "up" as the average of 3 s that comes to about 1 g
        if (!this.learnSince) { this.learnSince = now ? now : 1; this.learnN = 0; this.learnSum = [0, 0, 0]; }
        for (let i = 0; i < 3; i++) this.learnSum[i] = f(this.learnSum[i] + a[i]);
        this.learnN++;
        if (now - this.learnSince < c.learnMs) return false;
        const mean = this.learnSum.map(x => f(x / this.learnN));
        let mm = 0; for (let i = 0; i < 3; i++) mm = f(mm + f(mean[i] * mean[i]));
        this.learnSince = 0;
        if (Math.abs(f(f(Math.sqrt(mm)) - 1)) > f(0.15)) return false;   // tumbling or a hard corner: try the next 3 s
        for (let i = 0; i < 3; i++) up[i] = mean[i];
        this.haveUp = true;
      }
      const n = f(Math.sqrt(f(f(f(up[0] * up[0]) + f(up[1] * up[1])) + f(up[2] * up[2]))));
      if (n < 0.5) { this.haveUp = false; this.learnSince = 0; return false; }
      const cu = f(f(f(f(lp[0] * up[0]) + f(lp[1] * up[1])) + f(lp[2] * up[2])) / n);   // gravity left along "up", in g: 1 upright, 0 on its side
      if (moving && cu >= f(c.uprightCos)) {
        if (now - this.rideAt > c.relearnMs) this.rideMs = 0;
        this.rideMs += now - this.rideAt > 20 ? 0 : now - this.rideAt; this.rideAt = now;
        if (this.phoneFresh(now) || this.rideMs >= c.vibRideMs) { this.moved = true; this.movedAt = now; }   // alone, a knock that tips a parked bike over also shakes it: ask for 1 s of road vibration in all, with no 10 s gap
        this.lastKmh = this.phoneFresh(now) ? this.recentKmh() : 0;
        if (Math.abs(f(g - 1)) < f(0.3)) for (let i = 0; i < 3; i++) up[i] = f(up[i] + f(f(0.005) * f(lp[i] - up[i])));
      }
      if (moving && !this.downSince && cu < f(c.uprightCos)) {   // riding for 10 s in another attitude: it was learned lying down, or the unit was moved
        if (!this.learnSince) this.learnSince = now ? now : 1;
        if (now - this.learnSince >= c.relearnMs) { this.haveUp = false; this.learnSince = 0; this.moved = false; return false; }
      } else this.learnSince = 0;
      if (!this.downAt) {
        if (cu > c.downCos) { this.downSince = 0; return false; }
        if (!this.downSince) {
          if (!this.moved || now - this.movedAt > c.movingWithinMs) return false;
          this.downSince = now ? now : 1; this.downPeak = g; this.downKmh = this.lastKmh;
        }
        if (g > this.downPeak) this.downPeak = g;
        if (now - this.downSince < c.downHoldMs) return false;
        this.downAt = this.downSince; this.downStill = 0;
      }
      if (g > this.downPeak) this.downPeak = g;
      let over = f(this.downKmh * 0.75); if (over < c.minSpeedKmh) over = c.minSpeedKmh;
      if ((this.phoneFresh(now) && now - this.downAt >= c.rideOnMs && this.phoneKmh >= over) || now - this.downAt > c.downWindowMs) {   // rode on (the unit came loose), or never lay still
        this.endDown(); return false;
      }
      if (dev >= f(c.stillDevG) || (this.phoneFresh(now) && this.phoneKmh >= 5)) { this.downStill = 0; return false; }
      if (!this.downStill) this.downStill = now ? now : 1;
      if (now - this.downStill < c.stillMs) return false;
      const began = this.downAt;
      this.endDown();
      if (cu > f(c.downTiltCos)) return false;     // picked up again
      const d = cu > 1 ? 1 : cu < -1 ? -1 : cu;
      this.tilt = f(f(Math.acos(d)) * f(57.2958)); this.eventAt = began;
      return true;
    }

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
    const { speedKmh = 55, phone = true, phoneUntil = Infinity, lat = 20.2997, lon = 85.8626, epoch = 1765000000, after = 20000, noise, reply = {}, buttonAt = null, rideOn = false } = opts;   // rideOn: the rider keeps the speed up instead of stopping after the event
    const tr = GHDetector.syntheticTrace(kind, { speedKmh, noise });
    const G = 9.81, out = [];
    for (const [p, r] of Object.entries(reply)) out.push(`r ${p} ${r}`);
    let nextS = 0;
    const sample = (t, s, button) => {
      if (phone && t < phoneUntil && t >= nextS) { out.push(`p ${t} S,${Math.round(s.speed * 3.6)},${lat},${lon},${epoch + Math.floor(t / 1000)}`); nextS = t + 1000; }
      out.push(`a ${t} ${(s.ax / G).toFixed(4)} ${(s.ay / G).toFixed(4)} ${(s.az / G).toFixed(4)} ${button ? 1 : 0}`);
    };
    // the unit starts 1 s before the trace so the riding attitude is learned the same way
    for (const s of tr) sample(s.t + 1000, rideOn ? { ...s, speed: tr[0].speed } : s, false);
    const last = tr[tr.length - 1], end = last.t + 1000;
    for (let t = end + 20; t <= end + after; t += 20) sample(t, { ...last, speed: rideOn ? tr[0].speed : 0 }, buttonAt != null && t >= end + buttonAt && t < end + buttonAt + 200);
    return out.join("\n") + "\n";
  }

  // Virtual unit for the browser: plays riding vibration at 50 Hz, lets you inject a trace.
  // It runs the crash logic and, like the firmware, the road-bump logic (lib/bump.js BumpCore = bump_logic.h).
  class VirtualUnit {
    constructor(onMessage) {
      this.onMessage = onMessage; this.unit = new CrashUnit(m => this.onMessage(m)); this.t0 = Date.now(); this.queue = []; this.buzz = false;
      if (RRBump) { this.bump = new RRBump.BumpCore(ev => { const m = RRBump.unitMessage(ev); if (m) this.onMessage(m); }); this.speed = new RRBump.PhoneSpeed(); }
      this.timer = setInterval(() => this.tick(), 20);
    }
    now() { return Date.now() - this.t0; }
    write(msg) { this.unit.onPhoneMessage(this.now(), msg); if (this.speed) this.speed.onPhoneMessage(this.now(), msg); }
    // Road bumps (SIMULATED ride from lib/bump.js): "pothole", "breaker" or "rough", felt by the frame at speedKmh.
    injectRoad(kind, speedKmh = 45, seed = Math.floor(Math.random() * 1e6)) {
      const ev = { pothole: { type: "pothole", x: 25, depthCm: 8, lengthCm: 60 }, breaker: { type: "breaker", x: 25, heightCm: 10, widthM: 0.9 },
        rough: { type: "rough", x: 15, lengthM: 60, level: 2 } }[kind];
      const ride = RRBump.syntheticRide({ seed, speedKmh, lengthM: kind === "rough" ? 110 : 55, mount: "unit", hz: 50,
        rotation: [[1, 0, 0], [0, 0, 1], [0, -1, 0]], events: [ev] });   // frame mounted with gravity on its y axis, like the idle trace
      this.queue = ride.samples.slice(25).map(s => [s.ax / 9.80665, s.ay / 9.80665, s.az / 9.80665]);
      this.hold = null;
    }
    inject(kind, speedKmh = 55, seed) {
      if (RRBump && (kind === "pothole" || kind === "breaker" || kind === "rough")) return this.injectRoad(kind, speedKmh, seed);
      const tr = GHDetector.syntheticTrace(kind, { speedKmh, noise: 3 });
      const i = tr.findIndex(s => Math.hypot(s.ax, s.ay, s.az) > 30);
      this.queue = tr.slice(Math.max(0, i - 10)).map(s => [s.ax / 9.81, s.ay / 9.81, s.az / 9.81]);
      this.hold = this.queue[this.queue.length - 1];
    }
    pressButton() { this.button = 6; }
    tick() {
      const n = Math.random, s = this.queue.length ? this.queue.shift() : this.hold || [0.03 + (n() - 0.5) * 0.3, 1 + (n() - 0.5) * 0.3, 0.05 + (n() - 0.5) * 0.3];
      if (!this.queue.length && this.hold && this.unit.state === 0) this.hold = null;   // back to riding once it is over
      const on = this.unit.step(this.now(), s[0], s[1], s[2], (this.button = Math.max(0, (this.button || 0) - 1)) > 0);
      if (this.bump) this.bump.step(this.now(), s[0], s[1], s[2], this.speed.kmh(this.now()));
      if (on !== this.buzz) { this.buzz = on; this.onBuzz && this.onBuzz(on); }
      if (this.unit.takeSos()) this.onSos && this.onSos(this.unit);
    }
    close() { clearInterval(this.timer); }
  }

  return { CrashUnit, runScenario, scenario, VirtualUnit, DEFAULTS };
});
