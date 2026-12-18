// The two extra routes in lib/detector.js ("lean, then still" -> crash; "sideways jolt, then stopped" -> check-in)
// and their guards (free fall, phone shift). Hand-made 50 Hz traces, so each test shows one behaviour; plus a few
// fixed seeds of the SYNTHETIC hard cases in lib/stress-traces.js. None of this is recorded data.
const test = require("node:test"), assert = require("node:assert");
const D = require("../lib/detector.js"), ST = require("../lib/stress-traces.js");
const G = 9.81, D2R = Math.PI / 180;
const OFF = { leanRoute: false, checkinRoute: false };

/** Build a trace step by step. up(deg) = the phone's gravity direction turned deg away from upright (y) towards x. */
function trace() {
  const out = []; let t = 0, k = 0;
  const up = deg => [Math.sin(deg * D2R) * G, Math.cos(deg * D2R) * G, 0];
  const wob = () => { k++; return [0.25 * Math.sin(k * 1.7), 0.25 * Math.sin(k * 2.3), 0.25 * Math.sin(k * 3.1)]; };   // small, repeatable noise
  const T = {
    out,
    /** ms of samples: a(f) gives the reading (m/s², without noise) and v(f) the speed (m/s) at fraction f of the step. */
    seg(ms, a, v, noise = true) {
      const n = Math.round(ms / 20);
      for (let i = 0; i < n; i++) { const f = n > 1 ? i / (n - 1) : 1, r = a(f), w = noise ? wob() : [0, 0, 0]; out.push({ t, ax: r[0] + w[0], ay: r[1] + w[1], az: r[2] + w[2], speed: v(f) }); t += 20; }
      return T;
    },
    ride(ms, v = 11, deg = 0) { return T.seg(ms, () => up(deg), () => v); },
    /** lean over from deg0 to deg1 in ms while slowing from v0 to v1 */
    lean(ms, deg0, deg1, v0, v1) { return T.seg(ms, f => up(deg0 + (deg1 - deg0) * f), f => v0 + (v1 - v0) * f); },
    still(ms, deg, v = 0) { return T.seg(ms, () => up(deg), () => v, false); },
    freeFall(ms, v) { return T.seg(ms, () => [0.2, 0.3, 0.1], () => v, false); },
    hit(ms, vec, v) { return T.seg(ms, () => vec, () => v, false); },
    up,
  };
  return T;
}
const feed = (tr, opts) => { const d = new D.CrashDetector(opts); return tr.out.map(s => d.push(s)).filter(Boolean); };
const crashes = ev => ev.filter(e => e.type === "crash"), checkins = ev => ev.filter(e => e.type === "checkin");

// A low-side slide with no 4 g reading: the bike leans over to 80 degrees and slides to a stop on its side.
const slide = T => T.lean(600, 0, 80, 11, 7).lean(2400, 80, 80, 7, 0).still(15000, 80);

test("lean route: a slide with no 4 g hit is a crash; the original two stages miss it", () => {
  const T = trace(); T.ride(8000); slide(T);
  assert.ok(Math.max(...T.out.map(s => Math.hypot(s.ax, s.ay, s.az) / G)) < 1.5, "no hit in this trace");
  assert.equal(crashes(feed(T, OFF)).length, 0, "original detector");
  const c = crashes(feed(T));
  assert.equal(c.length, 1, "exactly one crash");
  assert.equal(c[0].route, "lean"); assert.ok(c[0].tiltDeg >= 50);
  assert.ok(c[0].confirmedAt - c[0].t >= 2500 && c[0].confirmedAt - c[0].t <= 15000, `confirmed ${c[0].confirmedAt - c[0].t} ms after the lean`);
  assert.equal(c[0].speedBeforeKmh, 40); assert.ok(c[0].score > 0 && c[0].score <= 1);
});

test("lean route: leaning hard and riding on, or getting back upright, is not a crash", () => {
  const T = trace(); T.ride(8000).lean(600, 0, 65, 11, 11).ride(3000, 11, 65).lean(600, 65, 0, 11, 11).ride(10000);
  assert.equal(crashes(feed(T)).length, 0, "never still");
  const U = trace(); U.ride(8000).lean(600, 0, 70, 11, 3).lean(2000, 70, 10, 3, 0).still(12000, 10);   // dropped it, picked it up
  assert.equal(crashes(feed(U)).length, 0, "still, but upright again");
});

test("lean route needs the bike to have been moving: a phone turned over while parked is not a crash", () => {
  const T = trace(); T.ride(6000, 0).lean(600, 0, 90, 0, 0).still(15000, 90);
  assert.equal(crashes(feed(T)).length, 0);
});

test("free-fall guard: a phone that drops out of its holder (free fall, landing) and lies tilted does not fire the lean route", () => {
  const T = trace(); T.ride(8000).freeFall(400, 11).hit(40, [0, 3 * G, 0], 11); slide(T);
  assert.equal(crashes(feed(T)).length, 0, "lean route refused after a free fall");
  const det = new D.CrashDetector(); for (const s of T.out) det.push(s);
  assert.ok(det.falls.length === 1, "the fall was seen");
  // The same trace without the free fall is a crash, so it is the guard that stopped it.
  const U = trace(); U.ride(8000).ride(440); slide(U);
  assert.equal(crashes(feed(U)).length, 1);
});

test("free-fall guard: a short dip over a bump (under 200 ms) does not count as a fall", () => {
  const T = trace(); T.ride(8000).freeFall(100, 11).hit(40, [0, 2.5 * G, 0], 11); slide(T);
  assert.equal(crashes(feed(T)).length, 1);
});

test("phone-shift guard: a phone that slid to a new position while riding does not fire either route for 60 s", () => {
  // The phone settles 40 degrees off while the rider rides on at a steady speed (a loose pocket), then 10 s later
  // it turns over and the rider stops.
  const T = trace(); T.ride(8000).lean(300, 0, 40, 11, 11).ride(10000, 11, 40).lean(600, 40, 130, 11, 5).lean(2400, 130, 130, 5, 0).still(15000, 130);
  const det = new D.CrashDetector(); const ev = T.out.map(s => det.push(s)).filter(Boolean);
  assert.ok(det.lastShift > 8000 && det.lastShift < 19000, `shift seen at ${det.lastShift} ms`);
  assert.equal(crashes(ev).length, 0);
  // The same, with the turn-over 70 s after the shift: the guard has expired and the lean route fires.
  const U = trace(); U.ride(8000).lean(300, 0, 40, 11, 11).ride(70000, 11, 40).lean(600, 40, 130, 11, 5).lean(2400, 130, 130, 5, 0).still(15000, 130);
  assert.equal(crashes(feed(U)).map(e => e.route).join(), "lean");
});

test("routes off: the detector is the original two-stage one", () => {
  const T = trace(); T.ride(8000); slide(T);
  assert.equal(feed(T, OFF).length, 0);
  assert.deepStrictEqual(D.DEFAULTS, { impactG: 4.0, minSpeedBefore: 4.2, confirmWindowMs: 6000, stillMs: 2500, stillSpeed: 1.5, tiltDeg: 50, hardBrakeG: 0.55 });
  assert.equal(D.ROUTE_DEFAULTS.leanRoute, true); assert.equal(D.ROUTE_DEFAULTS.checkinRoute, true);
  // On the textbook traces both give the same events; the routes only add a route name and never a second crash.
  for (const kind of ["crash", "pothole", "drop", "brake"]) {
    const tr = D.syntheticTrace(kind, { speedKmh: 45, noise: 0 });
    const a = feed({ out: tr }, OFF).map(e => e.type), b = feed({ out: tr }).map(e => e.type);
    assert.deepStrictEqual(b, a, kind);
  }
  assert.equal(crashes(feed({ out: D.syntheticTrace("crash", { speedKmh: 45, noise: 0 }) }))[0].route, "impact");
});

// ---------------------------------------------------------------- check-in route
// Rear-ended: a sideways shove (3 g across riding gravity), the rider is thrown, the bike stops upright.
const shove = (T, g = 3) => T.hit(100, [0, G, g * G], 11).seg(1500, () => T.up(0), f => 11 * (1 - f));

test("check-in route: a sideways jolt, then stopped upright for 10 s, raises a check-in, not a crash", () => {
  const T = trace(); T.ride(8000); shove(T).still(15000, 0);
  assert.deepStrictEqual(feed(T, OFF).map(e => e.type), ["hard_brake"], "the original detector sees only a hard stop (under 4 g, upright)");
  const ev = feed(T);
  assert.equal(crashes(ev).length, 0);
  const c = checkins(ev); assert.equal(c.length, 1);
  assert.equal(c[0].route, "checkin"); assert.ok(c[0].joltG >= 2.5 && c[0].joltG < 3.5, String(c[0].joltG));
  assert.ok(c[0].confirmedAt - c[0].t >= 10000 && c[0].confirmedAt - c[0].t < 13000, `${c[0].confirmedAt - c[0].t} ms`);
  assert.equal(c[0].speedBeforeKmh, 40);
});

test("check-in route: a jolt over 4 g that the impact stage rejects as upright still gets the check-in", () => {
  const T = trace(); T.ride(8000); shove(T, 5).still(15000, 0);
  const ev = feed(T);
  assert.ok(ev.some(e => e.type === "rejected" && /upright/.test(e.reason)));
  assert.equal(checkins(ev).length, 1); assert.equal(crashes(ev).length, 0);
});

test("check-in route: no prompt if the rider restarts, keeps riding, or stops for under 10 s", () => {
  const restart = trace(); restart.ride(8000); shove(restart).still(6000, 0).seg(2000, () => restart.up(0), f => 8 * f).ride(15000, 8);
  assert.equal(checkins(feed(restart)).length, 0, "restarted after 6 s");
  const ridesOn = trace(); ridesOn.ride(8000).hit(100, [0, G, 3 * G], 11).ride(20000, 10);
  assert.equal(checkins(feed(ridesOn)).length, 0, "kept riding");
  const short = trace(); short.ride(8000); shove(short).still(8000, 0).seg(1000, () => short.up(0), f => 6 * f).ride(10000, 6);
  assert.equal(checkins(feed(short)).length, 0, "stopped 8 s");
});

test("check-in route: hard braking and vertical jolts (potholes, breakers) do not trigger it, even with a stop after", () => {
  const brake = trace(); brake.ride(8000).seg(1800, () => [0, G, -0.65 * G], f => 11 * (1 - f)).still(15000, 0);
  const evB = feed(brake);
  assert.ok(evB.some(e => e.type === "hard_brake")); assert.equal(checkins(evB).length, 0);
  const pot = trace(); pot.ride(8000).hit(80, [0, 3.5 * G, 0.4 * G], 11).seg(2000, () => pot.up(0), f => 11 * (1 - f)).still(15000, 0);
  assert.equal(checkins(feed(pot)).length, 0);
});

test("check-in route: off for 60 s after the phone shifted position (a loose phone being knocked about)", () => {
  const T = trace(); T.ride(8000).lean(300, 0, 40, 11, 11).ride(10000, 11, 40).hit(100, [3 * G, G, 0], 11).seg(1500, () => T.up(40), f => 11 * (1 - f)).still(15000, 40);
  assert.equal(checkins(feed(T)).length, 0);
  // The same knock and stop with the phone sitting still in its holder all along does prompt, so it is the guard.
  const U = trace(); U.ride(18300).hit(100, [3 * G, G, 0], 11).seg(1500, () => U.up(0), f => 11 * (1 - f)).still(15000, 0);
  assert.equal(checkins(feed(U)).length, 1);
});

test("after a crash or a check-in the extra routes wait, so one event never raises two prompts", () => {
  const T = trace(); T.ride(8000); shove(T).still(15000, 0).lean(600, 0, 80, 0, 0).still(10000, 80);
  const ev = feed(T);
  assert.equal(checkins(ev).length, 1); assert.equal(crashes(ev).length, 0);
});

// ---------------------------------------------------------------- the synthetic hard cases (lib/stress-traces.js)
const first = (name, v, i, opts) => {
  const { samples } = ST.generate(name, { speedKmh: v, seed: ST.seedFor(name, v, i) });
  const d = new D.CrashDetector(opts);
  for (const s of samples) { const e = d.push(s); if (e && (e.type === "crash" || e.type === "checkin")) return e; }
  return null;
};

test("hard cases (synthetic): the routes catch slides, long high-sides and the upright rear-end that the original misses", () => {
  let base = 0, lean = 0, ck = 0, ckBase = 0;
  for (const v of [20, 40, 60]) for (let i = 0; i < 5; i++) {
    if (first("low_side_slide", v, i, OFF)) base++;
    const e = first("low_side_slide", v, i); if (e && e.type === "crash") lean++;
    const u = first("upright_hit", v, i); if (u && u.type === "checkin") ck++;
    if (first("upright_hit", v, i, OFF)) ckBase++;
  }
  assert.ok(lean > base, `low-side slides: ${base} -> ${lean} of 15`);
  assert.ok(lean >= 13, `low-side slides caught: ${lean} of 15`);
  assert.equal(ckBase, 0); assert.ok(ck >= 9, `upright rear-ends prompted: ${ck} of 15`);
});

test("hard cases (synthetic): no crash or check-in from speed breakers, broken road or the side stand", () => {
  for (const name of ["speed_breaker", "rough_road", "side_stand"]) for (const v of [20, 60]) for (let i = 0; i < 3; i++)
    assert.equal(first(name, v, i), null, `${name} ${v} km/h run ${i}`);
});
