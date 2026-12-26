/* Two-stage crash detector for two-wheeler riders, using phone sensors.
 * Stage 1 (candidate): an acceleration spike while the rider was moving.
 * Stage 2 (confirm): within the next few seconds the phone has changed orientation
 * (bike or rider on the ground) and the speed has collapsed to almost zero.
 * A phone dropped while parked fails the speed gate; a pothole hit fails stage 2.
 * Hard braking is reported separately as a near-miss for the blackspot map.
 *
 * Two extra routes (on by default; turn off with { leanRoute: false, checkinRoute: false } for the original detector),
 * for crashes the two-stage check misses on our synthetic hard cases (results/STRESS.md). Both follow Gelmini et al.
 * 2019 (a motorcycle detector with a "lean above a normal ride" trigger and a separate "crash with no fall" route):
 *  - "lean" route -> a crash event { route: "lean" }: the phone turns leanDeg or more away from how it sat while
 *    riding, for leanHoldMs, while the bike was moving in the last 3 s (no 4 g hit needed), then within
 *    leanWindowMs it is still for stillMs and still tilted tiltDeg or more. For low-side slides (no 4 g reading)
 *    and long tumbles that run out stage 2's 6 s window.
 *    Guards: no lean trigger for shiftQuietMs after the phone was seen settling in a new position while riding
 *    (a loose phone sliding in a pocket or bag), and no confirmation if the phone was in free fall just before or
 *    during the lean (a bike does not free-fall; a phone dropping out of its holder does).
 *  - "checkin" route -> a check-in event { type: "checkin" }, NOT a crash: a sideways jolt of checkinJoltG or more
 *    (perpendicular to riding gravity; braking cannot produce it) while moving, then the speed collapses and does
 *    not restart for checkinHoldMs. For a rider thrown off a bike that stays upright, which the tilt rule cannot see.
 *    The app answers it with an "Are you OK?" prompt and a longer countdown; the SOS goes only if nobody answers.
 * The extra routes were designed on the same synthetic traces they are scored on: that shows the logic works, not
 * real-world accuracy. A held-out test on public data is still to do (results/STRESS.md).
 * Tuning round 3 (19 Dec 2026, options at the end of ROUTE_DEFAULTS): a drop guard on the impact route (a 4 g reading that
 * is the landing of a free fall gives a check-in, not a crash), a stationary route (a hit at a standstill soon after
 * riding gives a check-in), and a braking guard (an event that starts after the GPS shows the rider already braking to
 * a stop gives a check-in). Measured on held-out synthetic traces in results/STRESS-HELDOUT.md.
 * Tuning round 4 (19 Dec 2026, a phone loose in a bag or pocket; the last options in ROUTE_DEFAULTS): a loose guard (an
 * impact-route crash after the phone was seen moving from one resting place to another while riding gives a check-in),
 * a ride-on guard (a lean is dropped if the rider is still riding at speed 5 s later), and an onset braking guard (a
 * lean that began while the GPS already showed hard braking gives a check-in). Synthetic: 17% to 8% false alarms on
 * tuning traces, 14% to 6% on held-out ones, no crash case changed (results/STRESS-HELDOUT.md).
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
  // The two extra routes (see the top of this file). Kept apart from DEFAULTS so the original thresholds stay as they were.
  const ROUTE_DEFAULTS = {
    leanRoute: true,       // "lean, then still" -> crash
    checkinRoute: true,    // "sideways jolt, then stopped" -> check-in prompt
    leanDeg: 60,           // phone turned this far from its riding attitude (riders on public roads mostly stay under 20-40 deg of lean)
    leanHoldMs: 500,
    leanWindowMs: 15000,   // still and tilted within this time of the lean
    movingWithinMs: 3000,  // the bike must have been at minSpeedBefore or more within this time
    checkinJoltG: 2.5,     // sideways jolt in g, gravity removed
    checkinStopWithinMs: 3000, // the speed must be down to stillSpeed within this time of the jolt...
    checkinHoldMs: 10000,  // ...and stay there this long (no restart)
    shiftQuietMs: 60000,   // no lean or check-in trigger this long after the phone shifted position while riding
    freeFallG: 0.35, minFallMs: 200, maxFallMs: 1500, landingG: 2.0, landingMs: 500,
    upTilt: true, stillDevG: 0.10,   // added 26 Dec 2026: the lean route also accepts "still" as steady against its own average (as the crash unit does), and tilt as gravity missing along "up"
    routeQuietMs: 30000,   // after any crash or check-in, the extra routes wait this long
    // Added 19 Dec 2026 (tuning round 3, results/STRESS.md):
    dropGuard: true,       // an impact-route crash whose impact was the landing of a free fall becomes a check-in, not a crash
    dropWindowMs: 1500,    // ...when a free fall landed within this time before or after the impact
    stationaryRoute: true, // a 4 g hit while standing still within 2 min of riding (rear-ended at a signal), then still and tilted, with no free fall -> check-in
    stationaryImpactG: 4.0,
    stationaryRecentMs: 120000, // ...and only if the bike was ridden (15 km/h or more) within this time: stopped at a signal, not parked
    stopGuard: true,       // an impact or lean crash that began after the rider had already slowed to a stop becomes a check-in
    stopGuardSpeed: 2.0,
    shiftCancel: false,
    brakeGuard: true, brakeGuardDrop: 1.5,   // m/s already shed before the event (see stoppedAt)   // m/s (~7 km/h): the GPS speed at the start of the event, at or under this, counts as already stopped
    // Added 19 Dec 2026 (tuning round 4, phone loose in a bag or pocket):
    looseGuard: true,      // an impact-route crash after the phone was seen shifting position while riding (within shiftQuietMs before the hit) becomes a check-in
    rideOnGuard: true,     // a pending lean is dropped if the rider is still riding at speed rideOnMs after it began (a bike that went down slows at once)
    rideOnMs: 5000, rideOnFrac: 0.75,   // ...still at rideOnFrac of the speed before the lean, and at minSpeedBefore or more
    onsetBrakeGuard: true, onsetDeg: 30, onsetBrakeDrop: 2.5,   // a lean crash becomes a check-in if the GPS speed was already falling, and 2.5 m/s (9 km/h) or more down, when the phone first turned onsetDeg away from its riding attitude
  };

  const mag = s => Math.hypot(s.ax, s.ay, s.az);
  const angleDeg = (a, b) => {
    const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
    return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
  };

  const vlen = v => Math.hypot(v[0], v[1], v[2]);
  const toward = (v, w, a) => [v[0] + a * (w[0] - v[0]), v[1] + a * (w[1] - v[1]), v[2] + a * (w[2] - v[2])];

  class CrashDetector {
    constructor(opts = {}) {
      this.o = { ...DEFAULTS, ...ROUTE_DEFAULTS, ...opts };
      this.buf = [];          // last ~10 s of samples
      this.candidate = null;
      this.lastBrakeAt = -Infinity;
      // extra routes
      this.lp = null; this.lpT = null;   // fast low-pass of the reading (~0.25 s): the phone's gravity direction
      this.g0 = null;                    // slow riding baseline of that direction, learned while moving smoothly
      this.lastMoving = -Infinity; this.lastShift = -Infinity; this.lastRideShift = -Infinity; this.offSince = null; this.speeds = [];
      this.settle = { lp: null, hist: [], ref: null };   // phone-shift guard (the same idea as SecureMonitor in lib/ridemode.js)
      this.fall = { state: "idle" }; this.falls = [];      // free-fall guard (the same idea as DropGuard in lib/ridemode.js)
      this.leanSince = null; this.lean = null; this.jolt = null; this.routeQuietUntil = -Infinity;
    }

    /** Has the phone been in free fall (and landed) since time t? A bike does not free-fall; a dropped phone does. */
    fellSince(t) { return this.falls.some(f => f.landedAt >= t); }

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
      const e = this.basePush(s);
      if (!o.leanRoute && !o.checkinRoute) return e;
      const r = this.routesPush(s, e && e.type === "crash");
      if (e && e.type === "crash") {
        this.endRoutes(s.t);
        if (o.dropGuard && this.falls.some(f => Math.abs(f.landedAt - e.t) <= o.dropWindowMs))   // the "impact" was a dropped phone landing
          return { type: "checkin", route: "drop", t: e.t, confirmedAt: e.confirmedAt, joltG: e.peakG, speedBeforeKmh: e.speedBeforeKmh, reason: "phone fell, then lay still: asking first" };
        if (o.stopGuard && this.stoppedAt(e.t)) return { type: "checkin", route: "stop", t: e.t, confirmedAt: e.confirmedAt, joltG: e.peakG, speedBeforeKmh: e.speedBeforeKmh, reason: "already stopped when the phone tipped: asking first" };
        if (o.looseGuard && this.lastRideShift < e.t && e.t - this.lastRideShift < o.shiftQuietMs)   // the phone had been sliding about before the hit
          return { type: "checkin", route: "loose", t: e.t, confirmedAt: e.confirmedAt, joltG: e.peakG, speedBeforeKmh: e.speedBeforeKmh, reason: "phone was moving about before the knock: asking first" };
        return { ...e, route: "impact" };
      }
      if (r && r.type === "crash" && r.route === "lean" && o.stopGuard && (this.stoppedAt(r.t) || (o.onsetBrakeGuard && r.brakingAtOnset)))
        return { type: "checkin", route: "stop", t: r.t, confirmedAt: r.confirmedAt, joltG: r.peakG, speedBeforeKmh: r.speedBeforeKmh, reason: "already stopped when the phone tipped: asking first" };
      if (o.stationaryRoute) { const st = this.stationaryPush(s, e); if (st) return st; }
      return e || r;
    }

    /** Stationary route: a hard hit while the bike stands (rear-ended at a signal). The original stage 1 rejects any
     *  impact below 15 km/h as a dropped phone; here it is kept if no free fall came before it, and confirmed like
     *  stage 2 (still for stillMs and tilted tiltDeg or more within confirmWindowMs). */
    /** Had the rider already slowed to a stop (GPS) when the event at time t began? A crash at speed has not. */
    stoppedAt(t) {
      const w = this.buf.filter(p => p.t <= t && p.t > t - 3500 && p.speed != null);
      if (!w.length) return false;
      const cur = w[w.length - 1].speed;
      if (cur <= this.o.stopGuardSpeed) return true;
      // Or the rider was already braking to a stop: the GPS speed one second before the event was already well under
      // the highest speed of the 3 s before, and still falling (a planned stop; a crash starts the slowdown itself).
      const top = Math.max(...w.map(p => p.speed)), before = w.filter(p => p.t <= t - 1000);
      const b = before.length ? before[before.length - 1].speed : top;
      return this.o.brakeGuard && b <= top - this.o.brakeGuardDrop && cur <= b;
    }

    /** Was the rider already braking when the phone first started to turn (time t)? The GPS speed is 0.5-1.5 s late,
     *  so the speed it shows at t is from before the phone moved: a drop there was a planned stop, not the crash. */
    brakingAt(t) {
      const w = this.buf.filter(p => p.t <= t && p.t > t - 3500 && p.speed != null);
      const fixes = w.map(p => p.speed).filter((v, i, a) => i === 0 || v !== a[i - 1]);   // the GPS repeats each fix until the next
      if (fixes.length < 2) return false;
      const cur = fixes[fixes.length - 1];
      return cur < fixes[fixes.length - 2] && cur <= Math.max(...fixes) - this.o.onsetBrakeDrop;   // still falling, and well down
    }

    stationaryPush(s, e) {
      const o = this.o;
      if (!this.stat) {
        if (e && e.type === "rejected" && /not moving/.test(e.reason) && e.peakG >= o.stationaryImpactG && s.t >= this.routeQuietUntil && s.t - this.lastMoving <= o.stationaryRecentMs)
          this.stat = { t: e.t, peakG: e.peakG, gravity: this.gravityBefore(e.t), stillSince: null };
        return null;
      }
      const S = this.stat, g = mag(s) / G; S.peakG = Math.max(S.peakG, g);
      const slow = (s.speed != null ? s.speed <= o.stillSpeed : true) && Math.abs(g - 1) < 0.15;
      S.stillSince = slow ? (S.stillSince ?? s.t) : null;
      if (S.stillSince != null && s.t - S.stillSince >= o.stillMs && s.t - S.t > 800) {
        this.stat = null;
        const tilt = S.gravity ? angleDeg(S.gravity, [s.ax, s.ay, s.az]) : 0;
        if (tilt < o.tiltDeg || this.falls.some(f => f.landedAt >= S.t - o.dropWindowMs && f.t <= S.t + 300)) return null;
        this.endRoutes(s.t); this.candidate = null;
        // A check-in, not the crash countdown: without speed, a hit at a standstill cannot be told apart from a phone
        // knocked out of its holder at a stop (no free fall is seen if it drops only a few cm). The SOS still goes if
        // nobody answers the "Are you OK?" prompt.
        return { type: "checkin", route: "stationary", t: S.t, confirmedAt: s.t, joltG: +S.peakG.toFixed(1), speedBeforeKmh: 0, tiltDeg: Math.round(tilt) };
      }
      if (s.t - S.t > o.confirmWindowMs) this.stat = null;
      return null;
    }

    endRoutes(t) { this.leanSince = null; this.lean = null; this.jolt = null; this.routeQuietUntil = t + this.o.routeQuietMs; }

    /** The two extra routes. Runs alongside the original two stages on every sample. */
    routesPush(s, baseFired) {
      const o = this.o, a = [s.ax, s.ay, s.az], g = vlen(a) / G;
      const dt = this.lpT == null ? 0 : Math.max(0, Math.min(500, s.t - this.lpT)); this.lpT = s.t;
      this.lp = this.lp ? toward(this.lp, a, dt / (230 + dt)) : a.slice();
      const moving = s.speed != null && s.speed >= o.minSpeedBefore;
      if (moving) this.lastMoving = s.t;
      if (s.speed != null) { this.speeds.push([s.t, s.speed]); while (this.speeds[0][0] < s.t - 3000) this.speeds.shift(); }

      // Free-fall guard: under freeFallG for minFallMs-maxFallMs, then a landing of landingG or more within landingMs.
      const F = this.fall;
      if (F.state === "idle") { if (g < o.freeFallG) { F.state = "falling"; F.start = s.t; } }
      else if (F.state === "falling") {
        if (g >= o.freeFallG) { const ms = s.t - F.start; if (ms >= o.minFallMs && ms <= o.maxFallMs) { F.state = "landing"; F.end = s.t; } else F.state = "idle"; }
        else if (s.t - F.start > o.maxFallMs) F.state = "idle";
      }
      if (F.state === "landing") {
        if (g >= o.landingG) { this.falls.push({ t: F.start, landedAt: s.t }); F.state = "idle"; }
        else if (s.t - F.end > o.landingMs) F.state = "idle";
      }
      while (this.falls.length && this.falls[0].landedAt < s.t - 60000) this.falls.shift();

      // Phone-shift guard 1: the slow-filtered direction settles in a new position, 35 deg or more from the last one,
      // while moving (a phone sliding about in a pocket, bag or loose holder).
      const S = this.settle, sa = dt / (800 + dt);
      S.lp = S.lp ? toward(S.lp, a, sa) : a.slice();
      S.hist.push([s.t, S.lp]); while (S.hist.length > 2 && S.hist[1][0] <= s.t - 1000) S.hist.shift();
      if (s.t - S.hist[0][0] >= 900 && S.hist.every(([, h]) => angleDeg(h, S.lp) < 8)) {
        const riding = (s.speed ?? 0) >= 2.8;
        if (!S.ref) { S.ref = S.lp.slice(); S.refRiding = riding; }
        else if (angleDeg(S.ref, S.lp) >= 35) {
          if (riding) { this.lastShift = s.t; if (S.refRiding) this.lastRideShift = s.t; }   // lastRideShift: it had also sat still in the old place while riding
          S.ref = S.lp.slice(); S.refRiding = riding;
        }
      }

      // Riding baseline: follows the phone's gravity direction slowly while moving, near 1 g and close to the baseline.
      const tilt0 = this.g0 ? angleDeg(this.g0, this.lp) : 0;
      // When did the phone leave its riding attitude? The end of the last spell of 1 s or more within onsetDeg of it
      // (a phone rolling over in a crash passes upright again only briefly, which does not count).
      if (this.g0 && angleDeg(this.g0, a) < o.onsetDeg) { this.calmSince ??= s.t; this.lastCalm = s.t; }   // the raw reading: no filter delay
      else if (this.calmSince != null) { if (this.lastCalm - this.calmSince >= 1000) this.leftAt = this.lastCalm; this.calmSince = null; }
      if (moving && Math.abs(g - 1) < 0.3 && tilt0 < 20) this.g0 = this.g0 ? toward(this.g0, this.lp, dt / (2000 + dt)) : this.lp.slice();
      // Phone-shift guard 2: tilted 20 deg or more from the baseline for over 3 s while riding on without slowing:
      // the phone moved in its pocket or holder. Re-learn the baseline and count it as a shift.
      const notSlowing = this.speeds.length && s.speed != null && s.speed >= this.speeds[0][1] - 1.5;
      if (!this.lean && moving && notSlowing && tilt0 >= 20) { this.offSince ??= s.t; if (s.t - this.offSince > 3000) { this.g0 = this.lp.slice(); this.lastShift = s.t; this.offSince = null; } }
      else this.offSince = null;

      if (baseFired || !this.g0 || s.t < this.routeQuietUntil) return null;
      const recentlyMoving = s.t - this.lastMoving <= o.movingWithinMs, quiet = s.t - this.lastShift < o.shiftQuietMs;

      // Check-in route: a sideways jolt (the part of (reading - riding gravity) perpendicular to riding gravity).
      if (o.checkinRoute) {
        if (!this.jolt && recentlyMoving && !quiet) {
          const n = vlen(this.g0), u = this.g0.map(x => x / n), lin = [a[0] - this.g0[0], a[1] - this.g0[1], a[2] - this.g0[2]];
          const along = lin[0] * u[0] + lin[1] * u[1] + lin[2] * u[2], side = vlen(lin.map((x, i) => x - along * u[i])) / G;
          if (side >= o.checkinJoltG) this.jolt = { t: s.t, joltG: side, stopAt: null, speedBefore: Math.max(0, ...this.speeds.filter(p => p[0] < s.t - 200).map(p => p[1])) };
        } else if (this.jolt && this.jolt.stopAt == null && s.t - this.jolt.t < 300) {
          const n = vlen(this.g0), u = this.g0.map(x => x / n), lin = [a[0] - this.g0[0], a[1] - this.g0[1], a[2] - this.g0[2]];
          const along = lin[0] * u[0] + lin[1] * u[1] + lin[2] * u[2]; this.jolt.joltG = Math.max(this.jolt.joltG, vlen(lin.map((x, i) => x - along * u[i])) / G);
        }
        if (this.jolt) {
          const J = this.jolt, slow = s.speed != null ? s.speed <= o.stillSpeed : Math.abs(g - 1) < 0.15;
          if (!slow && s.t - J.t > o.checkinStopWithinMs) this.jolt = null;       // kept riding, or rode off again
          else if (!slow) J.stopAt = null;
          else {
            J.stopAt ??= s.t;
            if (s.t - J.stopAt >= o.checkinHoldMs) {
              this.endRoutes(s.t); this.candidate = null;
              return { type: "checkin", route: "checkin", t: J.t, confirmedAt: s.t, joltG: +J.joltG.toFixed(1), speedBeforeKmh: Math.round(J.speedBefore * 3.6), stoppedS: Math.round((s.t - J.stopAt) / 1000) };
            }
          }
        }
      }

      // Lean route.
      if (o.leanRoute) {
        // Tilt: how much of gravity is left along the riding "up", against 1 g; the angle between the readings if that is
        // smaller. For a sensor whose sideways axis reads nothing (seen in real data, results/PUBLIC-DATA.md) they differ.
        const along = (this.lp[0] * this.g0[0] + this.lp[1] * this.g0[1] + this.lp[2] * this.g0[2]) / vlen(this.g0) / G;
        const tilt = o.upTilt ? Math.max(angleDeg(this.g0, this.lp), vlen(this.lp) < 0.85 * G ? Math.acos(Math.max(-1, Math.min(1, along))) * 180 / Math.PI : 0) : angleDeg(this.g0, this.lp);
        if (!this.lean) {
          if (tilt >= o.leanDeg && recentlyMoving && !quiet) {
            this.leanSince ??= s.t;
            if (s.t - this.leanSince >= o.leanHoldMs) {
              const t0 = this.leanSince;
              this.lean = { t: t0, brakingAtOnset: this.brakingAt(this.leftAt != null && this.leftAt <= t0 && this.leftAt > t0 - o.leanWindowMs ? this.leftAt : t0), stillSince: null, peakG: g, speedBefore: Math.max(0, ...this.buf.filter(p => p.t > t0 - o.movingWithinMs && p.t <= t0 && p.speed != null).map(p => p.speed)) };
            }
          } else this.leanSince = null;
        } else {
          const L = this.lean; L.peakG = Math.max(L.peakG, g);
          if (o.shiftCancel && this.lastShift > L.t) { this.lean = null; this.leanSince = null; return null; }   // the phone settled anew while still riding: it moved in a bag or pocket
          if (o.rideOnGuard && s.t - L.t >= o.rideOnMs && s.speed != null && s.speed >= Math.max(o.minSpeedBefore, o.rideOnFrac * L.speedBefore)) { this.lean = null; this.leanSince = null; return null; }   // rode on: the phone turned over, the bike did not go down
          const slow = (s.speed != null ? s.speed <= o.stillSpeed : true) && (Math.abs(g - 1) < 0.15 || (o.upTilt && s.t - L.t > 1000 && vlen([a[0] - this.lp[0], a[1] - this.lp[1], a[2] - this.lp[2]]) < o.stillDevG * G));
          L.stillSince = slow ? (L.stillSince ?? s.t) : null;
          if (L.stillSince != null && s.t - L.stillSince >= o.stillMs) {
            if (tilt >= o.tiltDeg && !this.fellSince(L.t - 3000)) {
              this.endRoutes(s.t); this.candidate = null;
              const peakG = Math.max(L.peakG, ...this.buf.filter(p => p.t >= L.t - 2000 && p.t <= s.t).map(p => mag(p) / G));
              const score = Math.min(1, 0.35 + 0.08 * Math.max(0, peakG - o.impactG) + 0.25 * Math.min(1, L.speedBefore / 15) + 0.25 * Math.min(1, tilt / 90));
              return {
                type: "crash", route: "lean", t: L.t, confirmedAt: s.t, peakG: +peakG.toFixed(1), speedBeforeKmh: Math.round(L.speedBefore * 3.6),
                tiltDeg: Math.round(tilt), score: +score.toFixed(2), severity: peakG >= 8 || L.speedBefore >= 16.7 ? "critical" : "serious", brakingAtOnset: L.brakingAtOnset,
              };
            }
            this.lean = null; this.leanSince = null;   // upright again, or the phone fell: not this route's crash
          } else if (s.t - L.t > o.leanWindowMs) { this.lean = null; this.leanSince = null; }
        }
      }
      return null;
    }

    /** The original two stages (unchanged). */
    basePush(s) {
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

  return { CrashDetector, syntheticTrace, benchSpeed, DEFAULTS, ROUTE_DEFAULTS };
});
