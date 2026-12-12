/* Two-stage crash detector for two-wheeler riders, using phone sensors.
 * Stage 1 (candidate): an acceleration spike while the rider was moving.
 * Stage 2 (confirm): within the next few seconds the phone has changed orientation
 * (bike or rider on the ground) and the speed has collapsed to almost zero.
 * A phone dropped while parked fails the speed gate; a pothole hit fails stage 2.
 * Hard braking is reported separately as a near-miss for the blackspot map.
 * Thresholds are a rule-based v0, to be re-tuned on recorded ride data. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GHDetector = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const G = 9.81;
  const DEFAULTS = {
    impactG: 4.0,          // stage 1: peak |a| in g
    minSpeedBefore: 4.2,   // m/s (~15 km/h) the rider must have been moving at
    confirmWindowMs: 6000, // stage 2 must complete within this time
    stillMs: 2500,         // speed must stay low for this long
    stillSpeed: 1.5,       // m/s
    tiltDeg: 50,           // gravity vector rotation vs. before impact
    hardBrakeG: 0.55,      // deceleration from GPS speed, in g
  };

  const mag = s => Math.hypot(s.ax, s.ay, s.az);
  const angleDeg = (a, b) => {
    const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
    return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
  };

  class CrashDetector {
    constructor(opts = {}) {
      this.o = { ...DEFAULTS, ...opts };
      this.buf = [];          // last ~10 s of samples
      this.candidate = null;
      this.lastBrakeAt = -Infinity;
    }

    gravityBefore(t) {
      const w = this.buf.filter(s => s.t < t - 300 && s.t > t - 2300);
      if (!w.length) return null;
      const n = w.length;
      return [w.reduce((a, s) => a + s.ax, 0) / n, w.reduce((a, s) => a + s.ay, 0) / n, w.reduce((a, s) => a + s.az, 0) / n];
    }

    speedBefore(t) {
      const w = this.buf.filter(s => s.t < t - 200 && s.t > t - 3000 && s.speed != null);
      return w.length ? Math.max(...w.map(s => s.speed)) : 0;
    }

    /** Feed one sample {t ms, ax, ay, az m/s² incl. gravity, speed m/s|null}. Returns an event or null. */
    push(s) {
      const o = this.o;
      this.buf.push(s);
      while (this.buf.length && this.buf[0].t < s.t - 10000) this.buf.shift();

      // Near-miss: hard braking measured from GPS speed over ~1 s.
      const prev = this.buf.find(p => p.t >= s.t - 1200 && p.speed != null);
      if (s.speed != null && prev && s.t - prev.t >= 500 && s.t - this.lastBrakeAt > 5000) {
        const decelG = (prev.speed - s.speed) / ((s.t - prev.t) / 1000) / G;
        if (decelG >= o.hardBrakeG && prev.speed > o.minSpeedBefore) {
          this.lastBrakeAt = s.t;
          if (!this.candidate) return { type: "hard_brake", t: s.t, decelG: +decelG.toFixed(2), fromSpeed: prev.speed };
        }
      }

      const g = mag(s) / G;
      if (!this.candidate) {
        if (g >= o.impactG) {
          const v0 = this.speedBefore(s.t);
          if (v0 < o.minSpeedBefore) return { type: "rejected", t: s.t, reason: "not moving before impact (likely a dropped phone)", peakG: +g.toFixed(1) };
          this.candidate = { t: s.t, peakG: g, speedBefore: v0, gravity: this.gravityBefore(s.t), stillSince: null };
          return { type: "candidate", t: s.t, peakG: +g.toFixed(1), speedBefore: +v0.toFixed(1) };
        }
        return null;
      }

      const c = this.candidate;
      c.peakG = Math.max(c.peakG, g);
      const slow = s.speed != null ? s.speed <= o.stillSpeed : Math.abs(g - 1) < 0.15;
      c.stillSince = slow ? (c.stillSince ?? s.t) : null;
      const tilt = c.gravity ? angleDeg(c.gravity, [s.ax, s.ay, s.az]) : 90;

      if (c.stillSince != null && s.t - c.stillSince >= o.stillMs && s.t - c.t > 800) {
        this.candidate = null;
        if (tilt < o.tiltDeg) return { type: "rejected", t: s.t, reason: "stopped upright after the impact (pothole or hard stop)", peakG: +c.peakG.toFixed(1) };
        const score = Math.min(1, 0.35 + 0.08 * (c.peakG - o.impactG) + 0.25 * Math.min(1, c.speedBefore / 15) + 0.25 * Math.min(1, tilt / 90));
        return {
          type: "crash", t: c.t, confirmedAt: s.t, peakG: +c.peakG.toFixed(1), speedBeforeKmh: Math.round(c.speedBefore * 3.6),
          tiltDeg: Math.round(tilt), score: +score.toFixed(2),
          severity: c.peakG >= 8 || c.speedBefore >= 16.7 ? "critical" : "serious",
        };
      }
      if (s.t - c.t > o.confirmWindowMs) {
        this.candidate = null;
        return { type: "rejected", t: s.t, reason: "rider kept moving after the impact", peakG: +c.peakG.toFixed(1) };
      }
      return null;
    }
  }

  /** Bench test (no real ride): the speed to feed the detector instead of GPS. A pretend riding speed until an
   *  impact opens a candidate, then "unknown" (null), so the stillness check uses the accelerometer alone, like
   *  the crash unit when the phone's speed goes stale. Lets an indoor shake-then-lay-still test run the real path.
   *  Never use it on a real ride: everything it produces is a bench test, not riding data. */
  function benchSpeed(detector, kmh = 40) { return detector.candidate ? null : kmh / 3.6; }

  /** Synthetic sensor traces for demos and tests (50 Hz). */
  function syntheticTrace(kind, { speedKmh = 45, hz = 50, noise = 1.5 } = {}) {
    const out = [], dt = 1000 / hz, v = speedKmh / 3.6;
    let t = 0;
    const upright = () => [0.3, G, 0.5];
    const push = (a, speed) => { out.push({ t: Math.round(t), ax: a[0], ay: a[1], az: a[2], speed }); t += dt; };
    for (let i = 0; i < 4 * hz; i++) push(upright().map(x => x + (Math.random() - 0.5) * noise), kind === "drop" ? 0 : v);
    if (kind === "brake") { for (let i = 0; i < 2 * hz; i++) push(upright(), Math.max(0, v - (i / hz) * 7)); for (let i = 0; i < 4 * hz; i++) push(upright(), 0); return out; }
    for (let i = 0; i < 0.15 * hz; i++) push([42, 38, 25], kind === "drop" ? 0 : v * 0.6);      // impact spike (~6.3 g)
    if (kind === "pothole") { for (let i = 0; i < 6 * hz; i++) push(upright(), i < hz ? v * 0.8 : Math.max(0, v * 0.8 - i / hz * 5)); return out; }
    if (kind === "drop") { for (let i = 0; i < 5 * hz; i++) push([0.2, 0.3, G], 0); return out; }
    for (let i = 0; i < 0.5 * hz; i++) push([5 + i % 7, 4, 6], v * 0.3);                          // tumbling
    for (let i = 0; i < 5 * hz; i++) push([G * 0.98, 0.5, 1.2], 0);                               // lying on its side, still
    return out;
  }

  return { CrashDetector, syntheticTrace, benchSpeed, DEFAULTS };
});
