// Tuning round 4 (19 Dec 2026): guards against a phone loose in a pocket or bag (lib/detector.js, ROUTE_DEFAULTS:
// looseGuard, rideOnGuard, onsetBrakeGuard). Hand-made 50 Hz traces (each shows one behaviour) plus a few seeds of
// the SYNTHETIC hard cases in lib/stress-traces.js. None of this is recorded data.
const test = require("node:test"), assert = require("node:assert");
const D = require("../lib/detector.js"), ST = require("../lib/stress-traces.js");
const G = 9.81, D2R = Math.PI / 180;

function trace() {
  const out = []; let t = 0, k = 0;
  const up = deg => [Math.sin(deg * D2R) * G, Math.cos(deg * D2R) * G, 0];
  const wob = () => { k++; return [0.25 * Math.sin(k * 1.7), 0.25 * Math.sin(k * 2.3), 0.25 * Math.sin(k * 3.1)]; };
  const T = {
    out,
    seg(ms, a, v, noise = true) {
      const n = Math.round(ms / 20);
      for (let i = 0; i < n; i++) { const f = n > 1 ? i / (n - 1) : 1, r = a(f), w = noise ? wob() : [0, 0, 0]; out.push({ t, ax: r[0] + w[0], ay: r[1] + w[1], az: r[2] + w[2], speed: v(f) }); t += 20; }
      return T;
    },
    ride(ms, v = 11, deg = 0) { return T.seg(ms, () => up(deg), () => v); },
    turn(ms, deg0, deg1, v0, v1) { return T.seg(ms, f => up(deg0 + (deg1 - deg0) * f), f => v0 + (v1 - v0) * f); },
    still(ms, deg, v = 0) { return T.seg(ms, () => up(deg), () => v, false); },
    hit(ms, vec, v) { return T.seg(ms, () => vec, () => v, false); },
  };
  return T;
}
const events = (T, opts) => { const d = new D.CrashDetector(opts); return T.out.map(s => d.push(s)).filter(e => e && (e.type === "crash" || e.type === "checkin")); };
const firstCrash = ev => ev.find(e => e.type === "crash") || null;

test("loose guard: a 5 g knock after the phone was seen shifting about while riding is a check-in, not a crash", () => {
  // Riding, the phone slides 40 degrees and sits there (a loose pocket), 10 s later a knock turns it over as the rider stops.
  const T = trace(); T.ride(8000).turn(300, 0, 40, 11, 11).ride(10000, 11, 40).hit(60, [30, 40, 10], 11).turn(400, 40, 140, 9, 3).still(6000, 140);
  const ev = events(T);
  assert.equal(firstCrash(ev), null, JSON.stringify(ev));
  assert.equal(ev[0].type, "checkin"); assert.equal(ev[0].route, "loose");
  assert.equal(firstCrash(events(T, { looseGuard: false })).route, "impact", "without the guard it was a crash");
});

test("loose guard: a phone put back in its holder at a stop does not count as shifting about", () => {
  // Stopped, the phone lies flat (picked up, then put back); the rider rides off and later crashes.
  const T = trace(); T.ride(6000, 11).still(5000, 90, 0).ride(20000, 11).hit(60, [30, 40, 10], 11).turn(400, 0, 100, 9, 3).still(6000, 100);
  const c = firstCrash(events(T));
  assert.ok(c, "still a crash"); assert.equal(c.route, "impact");
});

test("ride-on guard: the phone turning over while the rider rides on at speed is dropped from the lean route", () => {
  // The phone flips to 75 degrees in a bag; the rider keeps riding for 6 s, then stops, and it lies there tilted.
  const T = trace(); T.ride(8000).turn(300, 0, 75, 11, 11).ride(6000, 11, 75).turn(2000, 75, 75, 11, 0).still(8000, 75);
  assert.equal(firstCrash(events(T)), null);
  assert.equal(firstCrash(events(T, { rideOnGuard: false })).route, "lean", "without the guard it was a crash");
});

test("onset braking guard: a phone that turns over while the rider is already braking hard gets a check-in", () => {
  // Braking from 40 km/h at about 0.4 g; 1 s in, the bag lurches and the phone turns over, then lies still.
  const T = trace(); T.ride(8000).turn(1000, 0, 0, 11, 7).turn(300, 0, 120, 7, 6).turn(1500, 120, 120, 6, 0).still(6000, 120);
  const ev = events(T);
  assert.equal(firstCrash(ev), null, JSON.stringify(ev));
  assert.equal(ev[0].type, "checkin"); assert.equal(ev[0].route, "stop");
  assert.equal(firstCrash(events(T, { onsetBrakeGuard: false })).route, "lean", "without the guard it was a crash");
});

test("a slide that slows the bike as it goes down is still a crash (the slowdown starts with the lean, not before it)", () => {
  const T = trace(); T.ride(8000).turn(600, 0, 80, 11, 7).turn(2400, 80, 80, 7, 0).still(15000, 80);
  const c = firstCrash(events(T));
  assert.ok(c); assert.equal(c.route, "lean");
});

function run(name, v, i) {
  const { samples } = ST.generate(name, { speedKmh: v, seed: ST.seedFor(name, v, 20000 + i) });
  const d = new D.CrashDetector(); let crash = null, checkin = null;
  for (const s of samples) { const e = d.push(s); if (e && e.type === "crash" && !crash) crash = e; if (e && e.type === "checkin" && !checkin) checkin = e; }
  return { crash, checkin };
}

test("synthetic crash cases are still crash alerts, never a check-in first, with the round 4 guards on", () => {
  for (const c of ["low_side_slide", "crash_gets_up", "high_side"]) for (const v of [20, 40, 60]) for (let i = 0; i < 4; i++) {
    const r = run(c, v, i);
    assert.ok(r.crash, `${c} ${v} km/h run ${i}: no crash`);
    assert.ok(!r.checkin || r.checkin.t >= r.crash.t, `${c} ${v} km/h run ${i}: check-in before the crash`);
  }
});
