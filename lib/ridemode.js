/* Ride mode: the pure logic behind the rider app's pocket screen (public/index.html).
 *
 *  - Calibrator     learns the resting gravity vector of the phone in its pocket or mount (3 s, held still).
 *  - SecureMonitor  warns "phone not secured" when the phone keeps sliding to new resting orientations while moving.
 *  - DropGuard      spots a free fall followed by a landing (phone slipping out of a pocket or mount) and says
 *                   whether the phone was still travelling with the bike afterwards (GPS speed).
 *  - PauseTracker   measures the gaps when the page was hidden (screen off, app switched), when a browser stops
 *                   delivering motion events, so the rider can be told how long detection was off.
 *  - countdownCue   what the crash countdown plays each second: spoken prompt, siren, vibration.
 *  - gpsCheck       says when the crash detector has no riding speed to work with (GPS refused, missing or lost).
 *  - riderOkMessage the text of the "I'm OK" message to family after a cancelled countdown or a sent alert.
 *
 * Samples are {t ms, ax, ay, az m/s^2 including gravity, speed m/s|null}, the same as lib/detector.js.
 * Nothing here decides whether an SOS is sent: the two-stage crash detector does. The drop guard only adds a
 * prompt when the phone kept moving (the detector already rejects that case) and a note on the countdown.
 * All thresholds are a v0 tuned on simulated traces only; they need recorded rides (TESTING.md). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRRideMode = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const G = 9.81;
  const mag = v => Math.hypot(v[0], v[1], v[2]);
  const angleDeg = (a, b) => {
    const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (mag(a) * mag(b) || 1);
    return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
  };
  const vec = s => [s.ax, s.ay, s.az];

  // ---------------------------------------------------------------- calibration
  const CAL = {
    durationMs: 3000,   // how long the phone must rest
    minSamples: 30,     // at least ~10 Hz over 3 s
    maxStdMs2: 0.6,     // per-axis standard deviation (about 0.06 g): a hand or a walking rider moves more
    minG: 0.8, maxG: 1.2,
  };

  /** Learn the resting gravity vector. push() returns null while collecting, then one result:
   *  { ok: true, gravity: [x,y,z], g, std } or { ok: false, reason }. Call reset() to try again. */
  class Calibrator {
    constructor(opts = {}) { this.o = { ...CAL, ...opts }; this.reset(); }
    reset() { this.samples = []; this.t0 = null; this.done = null; }
    push(s) {
      if (this.done) return null;
      if (s.ax == null || !isFinite(s.ax)) return null;
      if (this.t0 == null) this.t0 = s.t;
      this.samples.push(vec(s));
      if (s.t - this.t0 < this.o.durationMs) return null;
      return (this.done = this.result());
    }
    result() {
      const S = this.samples, n = S.length, o = this.o;
      if (n < o.minSamples) return { ok: false, reason: "too few motion readings (is the motion sensor allowed?)", samples: n };
      const mean = [0, 1, 2].map(k => S.reduce((a, v) => a + v[k], 0) / n);
      const std = Math.max(...[0, 1, 2].map(k => Math.sqrt(S.reduce((a, v) => a + (v[k] - mean[k]) ** 2, 0) / n)));
      const g = mag(mean) / G;
      if (std > o.maxStdMs2) return { ok: false, reason: "the phone moved; keep it still in the pocket or mount for 3 seconds", std: +std.toFixed(2) };
      if (g < o.minG || g > o.maxG) return { ok: false, reason: "the readings do not look like gravity (sensor problem?)", g: +g.toFixed(2) };
      return { ok: true, gravity: mean.map(x => +x.toFixed(3)), g: +g.toFixed(3), std: +std.toFixed(3) };
    }
  }

  // ---------------------------------------------------------------- securedness
  const SEC = {
    tauMs: 800,          // low-pass time constant: removes road vibration and jolts, keeps the slow gravity direction
    settleMs: 1000,      // the low-passed direction must have held for this long before it counts as a new rest
    settleDeg: 8,
    shiftDeg: 35,        // a new rest this far from the reference is one "shift"
    movingSpeed: 2.8,    // m/s (~10 km/h): shifts while parked or walking are re-baselined silently
    windowMs: 120000, shiftsToWarn: 3, cooldownMs: 120000,
  };

  /** Is the phone staying put? In a steady, coordinated turn the measured "gravity" stays along the bike's own
   *  vertical axis, so leaning into corners does not move it; a phone sliding around in a pocket or a loose
   *  mount does. Returns { type: "shift", angleDeg } each time the phone settles in a new orientation while moving,
   *  and { type: "unsecured", shifts } when that happens shiftsToWarn times within windowMs. */
  class SecureMonitor {
    constructor(opts = {}) { this.o = { ...SEC, ...opts }; this.ref = opts.reference || null; this.lp = null; this.lastT = null; this.hist = []; this.shifts = []; this.warnedAt = -Infinity; this.speed = null; }
    setReference(g) { this.ref = g ? g.slice() : null; }
    push(s) {
      if (s.ax == null || !isFinite(s.ax)) return null;
      const o = this.o, v = vec(s);
      if (s.speed != null && isFinite(s.speed)) this.speed = s.speed;
      if (!this.lp) { this.lp = v; this.lastT = s.t; this.hist = [[s.t, v]]; return null; }
      const dt = Math.max(0, Math.min(500, s.t - this.lastT)); this.lastT = s.t;
      const a = dt / (o.tauMs + dt);
      this.lp = this.lp.map((x, k) => x + a * (v[k] - x));
      this.hist.push([s.t, this.lp]);
      while (this.hist.length > 2 && this.hist[1][0] <= s.t - o.settleMs) this.hist.shift();
      const settled = s.t - this.hist[0][0] >= o.settleMs * 0.9 && this.hist.every(([, h]) => angleDeg(h, this.lp) < o.settleDeg);
      if (!settled) return null;
      if (!this.ref) { this.ref = this.lp.slice(); return null; }   // no calibration: the first rest is the reference
      const ang = angleDeg(this.ref, this.lp);
      if (ang < o.shiftDeg) return null;
      this.ref = this.lp.slice();
      if ((this.speed ?? 0) < o.movingSpeed) return null;            // picked up, parked, walking: not a warning
      this.shifts = this.shifts.filter(t => t > s.t - o.windowMs); this.shifts.push(s.t);
      if (this.shifts.length >= o.shiftsToWarn && s.t - this.warnedAt >= o.cooldownMs) {
        this.warnedAt = s.t; const n = this.shifts.length; this.shifts = [];
        return { type: "unsecured", t: s.t, shifts: n, angleDeg: Math.round(ang) };
      }
      return { type: "shift", t: s.t, angleDeg: Math.round(ang) };
    }
  }

  // ---------------------------------------------------------------- drop guard
  const DROP = {
    freeFallG: 0.35,     // |a| below this is free fall (a phone at rest or riding reads ~1 g)
    minFallMs: 200,      // ~20 cm of fall; shorter dips happen over bumps
    maxFallMs: 1500,
    landingG: 2.0,       // the landing jolt must come within landingMs of the end of the fall
    landingMs: 500,
    watchMs: 6000,       // then watch GPS speed for this long (GPS lags ~1 s, so skip the first settleMs)
    settleMs: 1500,
    movingSpeed: 4.2,    // m/s (~15 km/h), the same speed gate as the crash detector
    movingShare: 0.6,
  };

  /** Phone dropped? Emits, once per fall:
   *   { type: "drop", verdict: "moving" }  fell and landed, but GPS says it is still travelling at bike speed: it fell
   *                                        inside the vehicle (footwell, bag) or hangs from a lanyard. Prompt only.
   *   { type: "drop", verdict: "stopped" } fell and the phone stopped: it may be lying on the road, or this is a crash.
   *                                        The crash detector decides; the app only adds a note to the countdown.
   *   { type: "drop", verdict: "parked" }  fell while not moving: nothing to do.
   * A rider thrown in a real crash also falls freely, so a fall is never a reason to suppress an SOS. */
  class DropGuard {
    constructor(opts = {}) { this.o = { ...DROP, ...opts }; this.state = "idle"; this.speeds = []; this.recent = []; this.lastFall = null; }
    /** The fall that landed within withinMs before time t (a crash confirmed then gets a "your phone fell" note). */
    fallBefore(t, withinMs = 8000) { const f = this.lastFall; return f && t >= f.t && t - f.landedAt <= withinMs ? f : null; }
    push(s) {
      const o = this.o, g = Math.hypot(s.ax, s.ay, s.az) / G;
      if (s.speed != null && isFinite(s.speed)) this.recent.push([s.t, s.speed]);
      while (this.recent.length && this.recent[0][0] < s.t - 3000) this.recent.shift();
      if (this.state === "idle") {
        if (g < o.freeFallG) { this.state = "falling"; this.fallStart = s.t; this.speedBefore = this.recent.length ? Math.max(...this.recent.map(r => r[1])) : 0; }
        return null;
      }
      if (this.state === "falling") {
        if (g < o.freeFallG) { if (s.t - this.fallStart > o.maxFallMs) this.state = "idle"; return null; }
        const fallMs = s.t - this.fallStart;
        if (fallMs < o.minFallMs) { this.state = "idle"; return this.push(s); }
        this.state = "landing"; this.fallMs = fallMs; this.fallEnd = s.t;
      }
      if (this.state === "landing") {
        if (g >= o.landingG) {
          this.state = "watching"; this.landedAt = s.t; this.peakG = g; this.speeds = [];
          this.lastFall = { t: this.fallStart, fallMs: this.fallMs, landedAt: s.t, speedBefore: this.speedBefore };   // for the countdown note
          return null;
        }
        if (s.t - this.fallEnd > o.landingMs) this.state = "idle";
        return null;
      }
      if (this.state === "watching") {
        this.peakG = Math.max(this.peakG, g);
        if (s.speed != null && isFinite(s.speed) && s.t - this.landedAt >= o.settleMs) this.speeds.push(s.speed);
        if (s.t - this.landedAt < o.watchMs) return null;
        this.state = "idle";
        const fallMs = this.fallMs, heightM = +(G * (fallMs / 1000) ** 2 / 2).toFixed(2), base = { type: "drop", t: this.fallStart, fallMs, heightM, peakG: +this.peakG.toFixed(1), speedBefore: +this.speedBefore.toFixed(1) };
        if (this.speedBefore < o.movingSpeed) return { ...base, verdict: "parked" };
        const n = this.speeds.length, moving = this.speeds.filter(v => v >= o.movingSpeed).length;
        return { ...base, verdict: n >= 2 && moving / n >= o.movingShare ? "moving" : "stopped" };
      }
      return null;
    }
  }

  // ---------------------------------------------------------------- page hidden = detection paused
  /** Track when the page was hidden during a ride. hidden(t) / visible(t) return the gap that just ended. */
  class PauseTracker {
    constructor() { this.since = null; this.gaps = []; }
    hidden(t) { if (this.since == null) this.since = t; return null; }
    visible(t) {
      if (this.since == null) return null;
      const gap = { from: this.since, to: t, ms: Math.max(0, t - this.since) }; this.since = null; this.gaps.push(gap); return gap;
    }
    get paused() { return this.since != null; }
    totalMs(now) { return this.gaps.reduce((a, g) => a + g.ms, 0) + (this.since != null && now != null ? Math.max(0, now - this.since) : 0); }
  }
  const fmtDuration = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`; };

  // ---------------------------------------------------------------- countdown cues
  const VIB_LONG = [600, 250, 600, 250, 600], VIB_FAST = [200, 100, 200, 100, 200, 100, 200];
  /** What to play at each whole second of the countdown (left = seconds remaining, total = start value):
   *  speak the prompt at the start and again at 10 s left (siren muted for ~2 s so it can be heard),
   *  siren otherwise, faster beeps and vibration in the last 5 s. */
  function countdownCue(left, total) {
    if (left <= 0) return { speak: false, tone: "none", vibrate: null };
    const speakNow = left === total || (left === 10 && total > 12);
    const quietForSpeech = speakNow || left === total - 1 || (left === 9 && total > 12);
    return {
      speak: speakNow,
      tone: quietForSpeech ? "none" : left <= 5 ? "fast" : "siren",
      vibrate: left <= 5 ? VIB_FAST : left % 2 === 0 || left === total ? VIB_LONG : null,
    };
  }

  // ---------------------------------------------------------------- "I'm OK" message to family
  /** A short reassuring text: what happened, that the rider is OK, where. No medical data. */
  function riderOkMessage({ name, kind = "cancelled", at = Date.now(), lat, lon, hospitalName, hospitalTold = false } = {}) {
    const who = name ? `${String(name).slice(0, 40)} here` : "It's me";
    const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const what = kind === "sent"
      ? `my phone sent a crash alert at ${time}${hospitalName ? ` (to ${hospitalName})` : ""}, but I am OK. ${hospitalTold ? "I have told the hospital." : "If the hospital calls you, please tell them."}`
      : `my phone thought I had crashed at ${time}. I cancelled it: I am OK.`;
    const where = lat != null && lon != null ? ` I am at https://maps.google.com/?q=${(+lat).toFixed(5)},${(+lon).toFixed(5)}` : "";
    return `${who}: ${what}${where} (Fall Guard)`;
  }

  // ---------------------------------------------------------------- GPS speed
  /** The crash detector ignores a hard hit unless the phone was moving at 15 km/h or more just before it, so a ride
   *  with no GPS speed is a ride with no crash detection. now, startedAt, speedAt (last fix that carried a speed) in ms,
   *  speed the last one in m/s, error a GeolocationPositionError code or null. A phone that goes quiet while standing
   *  still is normal; one that goes quiet while moving is not. */
  const GPS = { waitMs: 15000, lostMs: 15000, movingMs: 1.5 };
  function gpsCheck({ now, startedAt, speedAt = null, speed = null, error = null, supported = true, ios = false }) {
    const off = "Crash detection on this phone is NOT working. ", sos = " The SOS button still works.";
    const iphone = "On an iPhone, open Settings, then Privacy & Security, then Location Services, pick this browser and choose While Using the App. Then reload this page.";
    if (!supported) return { ok: false, state: "none", text: off + "This browser gives no location. Open this page in Chrome or Safari." + sos };
    if (error === 1) return { ok: false, state: "denied", text: off + "Location is blocked. " + (ios ? iphone + sos : "Allow it for this page, or open the page in Chrome or Safari instead of inside another app, then start the ride again." + sos) };
    if (speedAt == null) return now - startedAt < GPS.waitMs ? { ok: true, state: "wait", text: "" }
      : { ok: false, state: "none", text: off + "The phone gives no GPS speed yet. " + (ios ? iphone : "Check that location is on, go into the open, or open this page in Chrome or Safari.") + sos };
    if (now - speedAt > GPS.lostMs && speed >= GPS.movingMs) return { ok: false, state: "lost", text: off + "The GPS speed was lost while riding. It comes back by itself when the signal does." + sos };
    return { ok: true, state: "ok", text: "" };
  }

  return { gpsCheck, GPS, Calibrator, SecureMonitor, DropGuard, PauseTracker, countdownCue, riderOkMessage, fmtDuration, angleDeg, CAL, SEC, DROP };
});
