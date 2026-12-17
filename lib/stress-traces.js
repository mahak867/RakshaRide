/* Hard cases for the phone crash detector (lib/detector.js): SYNTHETIC traces of tricky situations.
 *
 * syntheticTrace() in lib/detector.js makes clean, textbook traces; every case there is passed. This file makes
 * the awkward ones: speed breakers taken fast, broken road, a phone loose in a bag, a phone dropped on the road,
 * a kerb strike, low-side slides, a rider who gets up, high-side tumbles, and two rear-end hits. Each run draws
 * its own parameters from a seeded random generator (mulberry32), so a run is reproducible from its seed.
 *
 *   const ST = require("./stress-traces.js");
 *   const { samples, meta } = ST.generate("low_side_slide", { speedKmh: 40, seed: 7 });
 *   // samples: [{ t ms, ax, ay, az m/s^2 incl. gravity (phone frame), speed m/s }], the same shape as syntheticTrace
 *
 * How a trace is made (the same for every case):
 *  - The motion is described in the bike's frame (x right, y up, z forward): which way is up (the bike's lean and
 *    pitch), linear acceleration, and true speed. Impacts are half-sine pulses whose peak is given as the TOTAL
 *    reading in g, gravity included, so "a 3 g hit" means the accelerometer magnitude reaches about 3 g.
 *  - A mount rotation turns that into the phone's frame: a handlebar holder tilted back 0-45 degrees plus up to 15
 *    degrees of random skew, or a fully random orientation for a phone in a bag.
 *  - The sensor: each 50 Hz sample is the average of the motion over the sample interval (a phone accelerometer
 *    low-pass filters before it samples, so a 15 ms hit is partly smeared out), plus Gaussian noise of
 *    0.15 m/s^2 and road or engine vibration while the engine runs.
 *  - GPS speed: one fix a second at a random phase, describing the speed 0.5-1.5 s earlier, with 0.3 m/s noise,
 *    held between fixes. That is how the app feeds the detector (the last GPS speed, repeated on every sample).
 * None of this is recorded data. The physics is simple on purpose; real falls are messier.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRStressTraces = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const G = 9.81, D2R = Math.PI / 180;

  // ------------------------------------------------------------------ random numbers (mulberry32)
  function rng(seed) {
    let s = seed >>> 0;
    const r = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.u = (lo, hi) => lo + (hi - lo) * r();
    r.normal = () => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
    r.chance = p => r() < p;
    r.sign = () => (r() < 0.5 ? -1 : 1);
    r.unit = () => { const v = [r.normal(), r.normal(), r.normal()], n = Math.hypot(...v) || 1; return v.map(x => x / n); };
    return r;
  }
  /** One seed per (case, speed, run), so every run can be regenerated on its own. */
  const seedFor = (caseName, speedKmh, run) => {
    let h = 2166136261;
    for (const ch of `${caseName}|${speedKmh}|${run}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h >>> 0;
  };

  // ------------------------------------------------------------------ small vector / rotation helpers
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  function rotAA(axis, deg) {   // rotation matrix, axis-angle (Rodrigues)
    const [x, y, z] = norm(axis), c = Math.cos(deg * D2R), s = Math.sin(deg * D2R), C = 1 - c;
    return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
  }
  const mv = (M, v) => [dot(M[0], v), dot(M[1], v), dot(M[2], v)];
  const mm = (A, B) => A.map(row => [0, 1, 2].map(j => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
  const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  function randomRotation(r) {   // uniform (random unit quaternion)
    const u1 = r(), u2 = r(), u3 = r();
    const x = Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), y = Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), z = Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), w = Math.sqrt(u1) * Math.cos(2 * Math.PI * u3);
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
  }
  /** Which way is up, in the bike's frame, for a lean (roll about the forward axis) and a pitch (nose down > 0). */
  const upAt = (leanDeg, pitchDeg = 0) => {
    const l = leanDeg * D2R, p = pitchDeg * D2R;
    return [Math.sin(l), Math.cos(l) * Math.cos(p), Math.cos(l) * Math.sin(p)];
  };
  /** Turn vector a towards b by a fraction f (great-circle), for a phone being picked up or flopping flat. */
  function slerp(a, b, f) {
    a = norm(a); b = norm(b);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (ang < 1e-6) return a;
    let ax = cross(a, b);
    if (Math.hypot(...ax) < 1e-9) ax = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    return mv(rotAA(ax, ang * f / D2R), a);
  }
  const halfSine = (t, t0, dur) => (t >= t0 && t <= t0 + dur ? Math.sin(Math.PI * (t - t0) / dur) : 0);
  const clamp01 = x => Math.max(0, Math.min(1, x));

  // ------------------------------------------------------------------ trace builder
  // A case is a list of phases. A phase function gets (tau ms since the phase began, frac 0..1) and returns either
  //   { up, lin, speed, vib, R }  up = unit "up" in the bike frame, lin = linear acceleration in the bike frame
  //                                (m/s^2), R = bike -> phone rotation (default: the mount), or
  //   { u, lp, speed, vib }        u = unit "up" directly in the phone frame, lp = linear acceleration in the phone
  //                                frame (for a phone that has left the bike).
  // speed is the PHONE's true speed (m/s), vib the extra noise (m/s^2) from engine and road.
  // Shocks are half-sine pulses added on top: { t0, dur, P (total peak in g), dir (unit, same frame as the phase) }.
  function builder() {
    const phases = [], shocks = [];
    let T = 0;
    return {
      phases, shocks,
      get t() { return T; },
      phase(dur, fn) { dur = Math.max(1, Math.round(dur)); phases.push({ t0: T, t1: T + dur, fn }); T += dur; return T - dur; },
      shock(t0, dur, P, dir) { shocks.push({ t0, dur, P, dir: norm(dir) }); },
    };
  }

  function render(b, r, { hz = 50, noise = 1, R = I3, gpsLagMs = 1000, sub = 4 } = {}) {
    const ph = b.phases, end = b.t, dt = 1000 / hz;
    const at = t => {   // the state at time t (clamped to the trace)
      t = Math.max(0, Math.min(end - 1e-6, t));
      let k = 0; while (k < ph.length - 1 && t >= ph[k].t1) k++;
      const p = ph[k], st = p.fn(t - p.t0, clamp01((t - p.t0) / (p.t1 - p.t0)));
      return st;
    };
    const reading = t => {
      const st = at(t);
      const phoneFrame = !!st.u, up = phoneFrame ? norm(st.u) : norm(st.up);
      let lin = (phoneFrame ? st.lp : st.lin) || [0, 0, 0];
      for (const s of b.shocks) {
        const h = halfSine(t, s.t0, s.dur);
        if (!h) continue;
        let d = s.dir, c = dot(up, d);
        if (c < 0) { d = scale(d, -1); c = -c; }
        const Tg = 1 + (s.P - 1) * h;                       // target total magnitude, in g
        lin = add(lin, scale(d, G * (-c + Math.sqrt(Math.max(0, c * c - 1 + Tg * Tg)))));
      }
      const v = add(scale(up, G), lin);
      return { a: phoneFrame ? v : mv(st.R || R, v), vib: st.vib || 0 };
    };
    // GPS: a fix each second at a random phase, describing the speed gpsLagMs earlier, noisy, held between fixes.
    const phase = r.u(0, 1000), fixes = [];
    for (let tf = phase; tf <= end + 1000; tf += 1000) fixes.push(Math.max(0, at(tf - gpsLagMs).speed + r.normal() * 0.3 * noise));
    const first = Math.max(0, at(0).speed);
    const samples = [];
    for (let i = 0; ; i++) {
      const t = i * dt;
      if (t > end) break;
      let ax = 0, ay = 0, az = 0, vib = 0;
      for (let k = 1; k <= sub; k++) {                       // the sensor's own low-pass: mean over the interval
        const x = reading(t - dt + k * dt / sub);
        ax += x.a[0]; ay += x.a[1]; az += x.a[2]; vib = Math.max(vib, x.vib);
      }
      const sd = noise * (0.15 + vib);
      const fi = Math.floor((t - phase) / 1000);
      samples.push({ t: Math.round(t), ax: ax / sub + r.normal() * sd, ay: ay / sub + r.normal() * sd, az: az / sub + r.normal() * sd, speed: fi < 0 ? first : fixes[fi] });
    }
    return samples;
  }

  // ------------------------------------------------------------------ shared pieces
  const holderMount = r => mm(rotAA(r.unit(), r.u(0, 15)), rotAA([1, 0, 0], -r.u(0, 45)));   // handlebar holder
  /** Riding along: small lean wobble, road vibration. */
  const riding = (r, speed, { vib = r.u(0.4, 1.0), wobble = r.u(1, 4) } = {}) => {
    const f = r.u(0.2, 0.6), ph = r.u(0, 6.28);
    return tau => ({ up: upAt(wobble * Math.sin(ph + 2 * Math.PI * f * tau / 1000)), speed: typeof speed === "function" ? speed(tau) : speed, vib });
  };
  /** Braking to a stop at a steady deceleration a (m/s^2). */
  const braking = (v0, a, extra = {}) => (tau => ({ up: upAt(extra.lean || 0, -2), lin: [0, 0, -a], speed: Math.max(0, v0 - a * tau / 1000), vib: extra.vib ?? 0.5 }));
  const still = (up, extra = {}) => (() => ({ up, speed: 0, vib: extra.vib || 0, ...(extra.R ? { R: extra.R } : {}) }));
  /** Sliding on the ground from v0 at friction mu (in g), with scraping vibration. */
  const sliding = (r, up, v0, mu, scrape) => (tau => ({ up: typeof up === "function" ? up(tau) : up, lin: [0, 0, -mu * G], speed: Math.max(0, v0 - mu * G * tau / 1000), vib: scrape }));
  const slideMs = (v0, mu) => (1000 * v0) / (mu * G);
  const round = (x, d = 2) => +x.toFixed(d);

  // ------------------------------------------------------------------ the cases
  // Each returns { b, R, meta }. v is the case's speed in m/s; p collects the parameters drawn for this run.
  const CASES = {
    // ============================== should NOT alert ==============================
    speed_breaker: {
      expect: "none", title: "Speed breaker taken fast",
      describe: "Rider goes over a speed breaker without slowing much (85-100% of the speed). Front wheel then rear wheel strike it, 1.2-1.4 m apart; each strike is a 60-120 ms jolt whose peak grows with speed (about 1.2-3.2 g at 20 km/h, up to 2-4.8 g at 60 km/h), the phone pitches 4-10 degrees, and the rider rides on.",
      build(r, v) {
        const b = builder(), vh = v * r.u(0.85, 1.0), wb = r.u(1.2, 1.4), gap = (1000 * wb) / vh;
        const Pf = r.u(2, 4) * (0.6 + 0.6 * vh / 16.7), Pr = 1 + (Pf - 1) * r.u(0.6, 1.0), pitch = r.u(4, 10);
        b.phase(r.u(6000, 9000), riding(r, vh));
        const tHit = b.t, ride = riding(r, vh, { vib: 1.2 });
        b.phase(gap + 600, tau => ({ ...ride(tau), up: upAt(0, pitch * (halfSine(tau, 0, 300) - 0.6 * halfSine(tau, gap, 300))) }));
        b.shock(tHit, r.u(60, 120), Pf, [r.u(-0.2, 0.2), 1, -r.u(0, 0.4)]);
        b.shock(tHit + gap, r.u(60, 120), Pr, [r.u(-0.2, 0.2), 1, -r.u(0, 0.4)]);
        const vAfter = vh * r.u(0.9, 1.05);
        b.phase(10000, riding(r, vAfter));
        return { b, meta: { frontPeakG: round(Pf), rearPeakG: round(Pr), wheelbaseM: round(wb), speedAtBreakerKmh: Math.round(vh * 3.6) } };
      },
    },
    rough_road: {
      expect: "none", title: "Long stretch of broken road",
      describe: "20-30 s of broken road at 70-100% of the speed: a jolt every 0.25-1.2 s, mostly 2-4 g, one in ten 4-5 g (a deeper hole), the bike swaying 5-15 degrees. In half the runs the rider then brakes to a stop at a junction while the jolts continue, and waits 8 s; otherwise rides on.",
      build(r, v) {
        const b = builder(), vr = v * r.u(0.7, 1.0), sway = r.u(5, 15), f = r.u(0.3, 0.8), stops = r.chance(0.5);
        b.phase(r.u(6000, 8000), riding(r, vr));
        const t0 = b.t, stretch = r.u(20000, 30000), a = r.u(0.2, 0.4) * G;
        const roughUp = tau => upAt(sway * Math.sin(2 * Math.PI * f * tau / 1000), 3 * Math.sin(2 * Math.PI * 2.1 * tau / 1000));
        b.phase(stretch, tau => ({ up: roughUp(tau), speed: vr, vib: 1.5 }));
        let tEnd = b.t;
        if (stops) {
          const bd = (1000 * vr) / a, base = b.t;
          b.phase(bd, tau => ({ up: roughUp(base - t0 + tau), lin: [0, 0, -a], speed: Math.max(0, vr - a * tau / 1000), vib: 1.2 }));
          tEnd = b.t;
          b.phase(8000, still(upAt(r.u(-5, 5)), { vib: 0.3 }));
        } else b.phase(8000, riding(r, vr));
        let n = 0, big = 0;
        for (let t = t0 + r.u(250, 1200); t < tEnd; t += r.u(250, 1200)) {
          const deep = r.chance(0.1), P = deep ? r.u(4, 5) : r.u(2, 4);
          b.shock(t, r.u(40, 100), P, [r.u(-0.3, 0.3), 1, r.u(-0.4, 0.1)]); n++; if (P >= 4) big++;
        }
        return { b, meta: { jolts: n, joltsOver4g: big, stopsAtEnd: stops, swayDeg: round(sway, 1) } };
      },
    },
    loose_bag: {
      expect: "none", title: "Phone loose in a pocket or bag",
      describe: "Phone in a loose jacket pocket or bag, at a random orientation. 30 s of riding: it bounces (0.3-1.0 g at 1.5-3 Hz), gets knocked every 4-12 s (2.5-6 g), and 40% of knocks flip it 30-150 degrees. Then the rider brakes for a signal (0.25-0.45 g); in half the runs the bag lurches forward in the last 2 s of braking (a 2.5-6 g knock that turns the phone 30-150 degrees). The rider waits 12 s at the signal.",
      build(r, v) {
        const b = builder(), R0 = randomRotation(r), amp = r.u(0.3, 1.0) * G, fb = r.u(1.5, 3);
        const turns = [];   // { t, dur, M: rotation applied } in time order
        const Rat = t => { let M = R0; for (const q of turns) { if (t < q.t) break; M = mm(rotAA(q.axis, q.deg * clamp01((t - q.t) / q.dur)), M); } return M; };
        const knock = (t, P) => { b.shock(t, r.u(30, 60), P, r.unit()); };
        const ride = riding(r, v, { vib: r.u(0.5, 1.2) });
        const rideMs = 30000;
        b.phase(rideMs, tau => { const s = ride(tau); return { ...s, lin: [0, amp * Math.sin(2 * Math.PI * fb * tau / 1000), 0], R: Rat(tau) }; });
        let knocks = 0, flips = 0;
        for (let t = r.u(4000, 12000); t < rideMs; t += r.u(4000, 12000)) {
          knock(t, r.u(2.5, 6)); knocks++;
          if (r.chance(0.4)) { turns.push({ t, dur: 200, axis: r.unit(), deg: r.u(30, 150) }); flips++; }
        }
        const a = r.u(0.25, 0.45) * G, bd = (1000 * v) / a, tb = b.t;
        b.phase(bd, tau => ({ up: upAt(0, -2), lin: [0, 0.4 * amp * Math.sin(2 * Math.PI * fb * tau / 1000), -a], speed: Math.max(0, v - a * tau / 1000), vib: 0.6, R: Rat(tb + tau) }));
        const lurch = r.chance(0.5);
        let lurchG = null, lurchDeg = null;
        if (lurch) {
          const t = Math.max(tb, b.t - r.u(0, 2000)); lurchG = r.u(2.5, 6); lurchDeg = r.u(30, 150);
          knock(t, lurchG); turns.push({ t, dur: 200, axis: r.unit(), deg: lurchDeg });
        }
        const ts = b.t;
        b.phase(12000, tau => ({ up: [0, 1, 0], speed: 0, vib: 0.3, R: Rat(ts + tau) }));
        return { b, meta: { knocks, flipsWhileRiding: flips, brakeG: round(a / G), lurchAtSignal: lurch, lurchG: lurchG && round(lurchG), lurchTurnDeg: lurchDeg && Math.round(lurchDeg) } };
      },
    },
    side_stand: {
      expect: "none", title: "Bike on side stand, phone laid flat",
      describe: "Rider brakes to a stop (0.2-0.35 g), waits 1-3 s, puts the bike on its side stand (the holder leans 8-15 degrees), switches off, then takes the phone out of the holder, handles it for 1.5-3 s and puts it down flat on the seat or a wall with a tap of 1.2-4.5 g. It lies there 12 s.",
      build(r, v) {
        const b = builder(), R = holderMount(r);
        b.phase(r.u(6000, 8000), riding(r, v));
        const a = r.u(0.2, 0.35) * G;
        b.phase((1000 * v) / a, braking(v, a));
        const l0 = r.u(-4, 4); b.phase(r.u(1000, 3000), still(upAt(l0), { vib: 0.3 }));
        const lean = -r.u(8, 15);
        b.phase(1000, (tau, f) => ({ up: upAt(l0 + (lean - l0) * f), speed: 0, vib: 0.3 }));
        b.phase(r.u(2000, 5000), still(upAt(lean)));
        const uMount = mv(R, upAt(lean)), face = r.sign(), tilt = r.u(0, 8);
        const uFlat = norm(mv(rotAA([1, 0, 0], tilt), [0, 0, face])), hand = r.u(0.2, 0.4) * G, hf = r.u(1, 2.5);
        b.phase(r.u(1500, 3000), (tau, f) => ({ u: slerp(uMount, uFlat, f), lp: [hand * Math.sin(2 * Math.PI * hf * tau / 1000), hand * Math.cos(2 * Math.PI * 1.3 * hf * tau / 1000), 0], speed: 0, vib: 0 }));
        const tap = r.u(1.2, 4.5); b.shock(b.t, r.u(20, 40), tap, uFlat);
        b.phase(12000, () => ({ u: uFlat, speed: 0, vib: 0 }));
        return { b, R, meta: { brakeG: round(a / G), standLeanDeg: Math.round(-lean), putDownTapG: round(tap) } };
      },
    },
    drop_on_road: {
      expect: "none", title: "Phone falls out of the holder while riding; rider stops and walks back for it",
      describe: "Over a small bump (1.5-2.5 g) the phone pops out of the holder at 90-110% of the speed, falls 0.8-1.2 m spinning (free fall), hits the road (8-30 g, 15-40 ms), then bounces and slides on its own from 60-90% of the bike's speed at 0.4-0.7 g of friction, and flops flat. The rider stops and walks back; the phone lies still, flat, until it is picked up 8-25 s after the drop. The phone is the GPS, so its speed is the phone's own.",
      build(r, v) {
        const b = builder(), R = holderMount(r), vd = v * r.u(0.9, 1.1);
        b.phase(r.u(6000, 8000), riding(r, vd));
        const tPop = b.t; b.shock(tPop, 80, r.u(1.5, 2.5), [0, 1, 0]);
        b.phase(100, riding(r, vd));
        const u0 = mv(R, upAt(0)), spinAx = r.unit(), w = r.u(200, 600), h = r.u(0.8, 1.2), fallMs = 1000 * Math.sqrt((2 * h) / G);
        const spin = (tau, wd) => mv(rotAA(spinAx, (wd * tau) / 1000), u0);
        b.phase(fallMs, tau => { const u = spin(tau, w); return { u, lp: scale(u, -G), speed: vd, vib: 0 }; });   // free fall reads ~0 g
        const tLand = b.t, P = r.u(8, 30); b.shock(tLand, r.u(15, 40), P, r.unit());
        const s0 = vd * r.u(0.6, 0.9), mu = r.u(0.4, 0.7), sm = slideMs(s0, mu), uL = spin(fallMs, w);
        for (let k = 0, nb = 1 + Math.floor(r.u(0, 3)); k < nb; k++) b.shock(tLand + r.u(100, sm / 2 + 100), r.u(15, 40), r.u(2, 5), r.unit());
        const fwd = norm(cross(uL, r.unit())), scrape = r.u(2, 5);
        b.phase(sm, tau => { const u = mv(rotAA(spinAx, (w * 0.5 * tau * (1 - tau / (2 * sm))) / 1000), uL); return { u, lp: scale(fwd, -mu * G), speed: Math.max(0, s0 - mu * G * tau / 1000), vib: scrape }; });
        const uS = mv(rotAA(spinAx, (w * 0.25 * sm) / 1000), uL), face = r.sign(), uFlat = norm([r.u(-0.1, 0.1), r.u(-0.1, 0.1), face]);
        b.phase(150, (tau, f) => ({ u: slerp(uS, uFlat, f), speed: 0, vib: 0 }));
        const pick = r.u(8000, 25000), lie = Math.max(500, pick - (b.t - tPop));
        b.phase(lie, () => ({ u: uFlat, speed: 0, vib: 0 }));
        const uHeld = norm([r.u(-0.2, 0.2), 0.7, 0.7]), hand = r.u(0.2, 0.4) * G, walk = r.u(0.6, 1.2);
        b.phase(2000, (tau, f) => ({ u: slerp(uFlat, uHeld, f), lp: [hand * Math.sin(tau / 120), hand * Math.cos(tau / 170), 0], speed: walk * f, vib: 0.3 }));
        b.phase(10000, tau => ({ u: uHeld, lp: [0, 0.15 * G * Math.sin(tau / 160), 0], speed: walk, vib: 0.3 }));
        return { b, R, impactT: tLand, meta: { speedAtDropKmh: Math.round(vd * 3.6), fallM: round(h), landingG: round(P, 1), slideM: round((s0 * s0) / (2 * mu * G), 1), pickedUpAfterS: round(pick / 1000, 1) } };
      },
    },
    kerb_hit: {
      expect: "none", title: "Front wheel hits a kerb; rider stays on",
      describe: "At 70-100% of the speed the front wheel strikes a kerb or divider edge: a 3-9 g, 40-80 ms jolt backwards and up, the bike stops within 0.3-0.8 s, the nose dips 5-15 degrees, and the rider puts a foot down, holding the bike at 5-30 degrees of lean. Engine keeps idling; the rider stays put for 10 s.",
      build(r, v) {
        const b = builder(), vk = v * r.u(0.7, 1.0);
        b.phase(r.u(6000, 8000), riding(r, vk));
        const tHit = b.t, P = r.u(3, 9), stopMs = r.u(300, 800), lean = r.sign() * r.u(5, 30), dip = r.u(5, 15);
        b.shock(tHit, r.u(40, 80), P, [r.u(-0.2, 0.2), r.u(0.3, 0.8), -1]);
        b.phase(stopMs, (tau, f) => ({ up: upAt(lean * f * 0.5, dip * halfSine(tau, 0, stopMs)), lin: [0, 0, -(vk / stopMs) * 1000], speed: vk * (1 - f), vib: 0.8 }));
        b.phase(500, (tau, f) => ({ up: upAt(lean * (0.5 + 0.5 * f)), speed: 0, vib: 0.5 }));
        b.phase(10000, still(upAt(lean), { vib: 0.3 }));
        return { b, impactT: tHit, meta: { approachKmh: Math.round(vk * 3.6), peakG: round(P), stopS: round(stopMs / 1000), leanDeg: Math.round(Math.abs(lean)) } };
      },
    },

    // ============================== SHOULD alert ==============================
    low_side_slide: {
      expect: "all", title: "Low-side slide (skid, bike slides down on its side)",
      describe: "Front wheel washes out on gravel, sand or a wet patch at 80-100% of the speed. The bike leans over to 70-95 degrees in 0.4-0.9 s and lands on its side with a soft, spread-out hit of 2.5-4.0 g total (60-150 ms), then slides at 0.4-0.7 g of friction with scraping vibration until it stops, and lies on its side for 15 s.",
      build(r, v) {
        const b = builder(), vs = v * r.u(0.8, 1.0), lf = r.sign() * r.u(70, 95), tl = r.u(400, 900);
        b.phase(r.u(6000, 8000), riding(r, vs));
        b.phase(tl, (tau, f) => ({ up: upAt(lf * f * f), lin: [-Math.sign(lf) * 0.3 * G * f, 0, -0.1 * G], speed: vs, vib: 0.6 }));
        const tc = b.t, P = r.u(2.5, 4.0); b.shock(tc, r.u(60, 150), P, upAt(lf));
        const mu = r.u(0.4, 0.7), sm = slideMs(vs * 0.95, mu);
        b.phase(sm, sliding(r, tau => upAt(lf + 4 * Math.sin(tau / 90)), vs * 0.95, mu, r.u(3, 8)));
        b.phase(15000, still(upAt(lf)));
        return { b, impactT: tc, meta: { leanDeg: Math.round(Math.abs(lf)), groundHitG: round(P), slideS: round(sm / 1000, 1) } };
      },
    },
    crash_gets_up: {
      expect: "all", title: "Fall, then the rider gets up and moves after about 10 s",
      describe: "A fall at 90-105% of the speed: a 5-12 g hit, 0.3-1.0 s of tumbling with 1-3 smaller knocks (2-6 g) as the bike goes over to 70-100 degrees, a slide from 30-60% of the speed at 0.5-0.9 g, then the bike lies still. 9-11 s after the hit the rider gets up, lifts the bike (and the phone on it) upright over 2 s and walks it to the roadside at 0.5-1.2 m/s.",
      build(r, v) {
        const b = builder(), vc = v * r.u(0.9, 1.05), lf = r.sign() * r.u(70, 100);
        b.phase(r.u(6000, 8000), riding(r, vc));
        const ti = b.t, P = r.u(5, 12); b.shock(ti, r.u(40, 100), P, [r.u(-0.5, 0.5), 1, r.u(-1, 1)]);
        const tumble = r.u(300, 1000), v1 = vc * r.u(0.3, 0.6), pa = r.u(5, 20);
        b.phase(tumble, (tau, f) => ({ up: upAt(lf * f, pa * Math.sin(tau / 70)), speed: vc - (vc - v1) * f, vib: 2 }));
        for (let k = 0, n = 1 + Math.floor(r.u(0, 3)); k < n; k++) b.shock(ti + r.u(100, tumble), r.u(20, 60), r.u(2, 6), r.unit());
        const mu = r.u(0.5, 0.9), sm = slideMs(v1, mu);
        b.phase(sm, sliding(r, upAt(lf), v1, mu, r.u(2, 6)));
        const getUp = r.u(9000, 11000), rest = Math.max(500, ti + getUp - b.t);
        b.phase(rest, still(upAt(lf)));
        const back = r.u(0, 10) * r.sign(), walk = r.u(0.5, 1.2);
        b.phase(2000, (tau, f) => ({ up: upAt(lf + (back - lf) * f), lin: [0.3 * G * Math.sin(tau / 130), 0.2 * G * Math.sin(tau / 90), 0], speed: walk * f, vib: 0.4 }));
        b.phase(15000, tau => ({ up: upAt(back + 3 * Math.sin(tau / 400)), lin: [0, 0.15 * G * Math.sin(tau / 150), 0], speed: walk, vib: 0.4 }));
        return { b, impactT: ti, meta: { hitG: round(P), tumbleS: round(tumble / 1000, 1), slideS: round(sm / 1000, 1), getsUpAfterS: round(getUp / 1000, 1) } };
      },
    },
    high_side: {
      expect: "all", title: "High-side crash: thrown, tumbling, then still",
      describe: "The rear slides and grips again at 90-105% of the speed: the bike snaps from 15-25 degrees one way to 30-45 degrees the other in 0.3 s (1-2 g sideways), is thrown with an 8-20 g hit, tumbles for 0.8-2 s (rolling over up to once more, pitching 20-60 degrees, 2-4 more hits of 6-20 g) while slowing to 30-50% of the speed, slides at 0.7-1.0 g, and comes to rest on its side (70-110 degrees) or, one time in five, upside down. Still for 15 s.",
      build(r, v) {
        const b = builder(), vh = v * r.u(0.9, 1.05);
        b.phase(r.u(6000, 8000), riding(r, vh));
        const l1 = -r.u(15, 25), l2 = r.u(30, 45), lat = r.u(1, 2) * G;
        b.phase(300, (tau, f) => ({ up: upAt(l1 + (l2 - l1) * f), lin: [lat * Math.sin(Math.PI * 2 * f), 0, 0], speed: vh, vib: 1 }));
        const ti = b.t, P = r.u(8, 20); b.shock(ti, r.u(30, 80), P, r.unit());
        const upside = r.chance(0.2), lf = upside ? 180 + r.u(-20, 20) : r.sign() * r.u(70, 110), rolls = Math.floor(r.u(0, 2));
        const tumble = r.u(800, 2000), pa = r.u(20, 60), v1 = vh * r.u(0.3, 0.5), lTarget = lf + 360 * rolls * Math.sign(lf || 1);
        b.phase(tumble, (tau, f) => ({ up: upAt(l2 + (lTarget - l2) * f, pa * Math.sin(Math.PI * f) * Math.sin(tau / 60)), speed: vh - (vh - v1) * f, vib: 3 }));
        let hits = 0;
        for (let k = 0, n = 2 + Math.floor(r.u(0, 3)); k < n; k++, hits++) b.shock(ti + r.u(150, tumble), r.u(20, 60), r.u(6, 20), r.unit());
        const mu = r.u(0.7, 1.0), sm = slideMs(v1, mu);
        b.phase(sm, sliding(r, upAt(lf), v1, mu, r.u(3, 8)));
        b.phase(15000, still(upAt(lf)));
        return { b, impactT: ti, meta: { hitG: round(P), tumbleS: round(tumble / 1000, 1), extraHits: hits, restDeg: Math.round(Math.abs(((lf + 540) % 360) - 180)), upsideDown: upside } };
      },
    },
    upright_hit: {
      expect: "all", title: "Rear-ended; rider thrown, bike stays upright (phone in the holder)",
      describe: "Struck from behind while riding at 90-100% of the speed: a 4-10 g, 60-120 ms shove forward and up. The rider is thrown off; the bike is pushed 1-3 m/s faster, then stops within 0.5-1.5 s pinned upright against the car's bumper or a divider, leaning 0-25 degrees, nose 0-10 degrees off. Engine stalls; nothing moves for 15 s. The phone stays in the holder on the upright bike.",
      build(r, v) {
        const b = builder(), vu = v * r.u(0.9, 1.0);
        b.phase(r.u(6000, 8000), riding(r, vu));
        const ti = b.t, P = r.u(4, 10); b.shock(ti, r.u(60, 120), P, [r.u(-0.2, 0.2), r.u(0.2, 0.5), 1]);
        const vmax = vu + r.u(1, 3), stopMs = r.u(500, 1500), lean = r.sign() * r.u(0, 25), pitch = r.u(-10, 10);
        b.phase(stopMs, (tau, f) => ({ up: upAt(lean * f, pitch * f), lin: [0, 0, -(vmax / stopMs) * 1000], speed: vmax * (1 - f), vib: 1 }));
        b.phase(15000, still(upAt(lean, pitch)));
        return { b, impactT: ti, meta: { hitG: round(P), leanDeg: Math.round(Math.abs(lean)), stopS: round(stopMs / 1000, 1) } };
      },
    },
    hit_at_signal: {
      expect: "all", title: "Rear-ended while waiting at a signal (speed here = the car's speed)",
      describe: "The rider has stopped at a signal for 5-20 s, engine idling, feet down. A car arriving at the case speed hits from behind: a hit of 3-6 g plus up to 6 g more with the car's speed (capped at 15 g), the bike is knocked over to 70-95 degrees within 0.5 s, shoved along at 20-40% of the car's speed, slides at 0.6-0.9 g, and lies still for 15 s.",
      build(r, v) {
        const b = builder(), vr = r.u(25, 45) / 3.6;
        b.phase(r.u(5000, 7000), riding(r, vr));
        const a = r.u(0.25, 0.4) * G; b.phase((1000 * vr) / a, braking(vr, a));
        const l0 = r.u(-4, 4), wait = r.u(5000, 20000); b.phase(wait, still(upAt(l0), { vib: 0.3 }));
        const ti = b.t, P = Math.min(15, r.u(3, 6) + 6 * (v / 16.7) * r.u(0.5, 1)); b.shock(ti, r.u(60, 120), P, [r.u(-0.3, 0.3), r.u(0.2, 0.5), 1]);
        const lf = r.sign() * r.u(70, 95), vs = v * r.u(0.2, 0.4);
        b.phase(500, (tau, f) => ({ up: upAt(l0 + (lf - l0) * f), lin: [0, 0, 0.3 * G], speed: vs * f, vib: 1.5 }));
        const mu = r.u(0.6, 0.9), sm = slideMs(vs, mu);
        b.phase(sm, sliding(r, upAt(lf), vs, mu, r.u(2, 5)));
        b.phase(15000, still(upAt(lf)));
        return { b, impactT: ti, meta: { waitedS: round(wait / 1000, 1), hitG: round(P), leanDeg: Math.round(Math.abs(lf)), carKmh: Math.round(v * 3.6) } };
      },
    },
  };

  /** generate(name, { speedKmh, seed, hz = 50, noise = 1 }) -> { samples, meta }. noise scales every noise term. */
  function generate(name, { speedKmh = 40, seed = 1, hz = 50, noise = 1 } = {}) {
    const c = CASES[name];
    if (!c) throw new Error(`unknown stress case: ${name}`);
    const r = rng(seed), v = speedKmh / 3.6;
    const R = holderMount(r), gpsLagMs = r.u(500, 1500);
    const out = c.build(r, v);
    const samples = render(out.b, r, { hz, noise, R: out.R || R, gpsLagMs });
    return {
      samples,
      meta: { case: name, expect: c.expect, speedKmh, seed, hz, noise, gpsLagS: round(gpsLagMs / 1000), impactT: out.impactT ?? null, durationS: round(out.b.t / 1000, 1), simulated: true, ...out.meta },
    };
  }

  const NAMES = Object.keys(CASES);
  const info = name => ({ name, expect: CASES[name].expect, title: CASES[name].title, describe: CASES[name].describe });
  return { generate, NAMES, CASES: Object.fromEntries(NAMES.map(n => [n, info(n)])), rng, seedFor };
});
