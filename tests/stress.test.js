// Hard cases for the phone crash detector (lib/stress-traces.js, tools/stress-test.js). SYNTHETIC traces only.
// These check that the generators make well-formed, reproducible traces and that the tool returns numbers.
// They do not assert pass rates: results/STRESS.md reports those, misses and false alarms included.
const test = require("node:test"), assert = require("node:assert");
const ST = require("../lib/stress-traces.js"), D = require("../lib/detector.js");
const T = require("../tools/stress-test.js");

test("every hard case makes a well-formed 50 Hz trace in the detector's format", () => {
  assert.ok(ST.NAMES.length >= 10);
  for (const name of ST.NAMES) for (const v of [20, 60]) {
    const { samples, meta } = ST.generate(name, { speedKmh: v, seed: ST.seedFor(name, v, 0) });
    assert.ok(samples.length > 50 * 10, `${name}: at least 10 s`);
    let prev = -1;
    for (const s of samples) {
      for (const k of ["t", "ax", "ay", "az", "speed"]) assert.ok(Number.isFinite(s[k]), `${name}: ${k} is a number`);
      assert.ok(s.t > prev && Number.isInteger(s.t)); prev = s.t;
      assert.ok(s.speed >= 0);
      assert.ok(Math.hypot(s.ax, s.ay, s.az) < 60 * 9.81, `${name}: no absurd readings`);
    }
    assert.equal(samples[1].t - samples[0].t, 20);
    assert.equal(meta.case, name); assert.equal(meta.simulated, true); assert.ok(["all", "none"].includes(meta.expect));
    if (meta.expect === "all") assert.ok(meta.impactT > 0 && meta.impactT < samples[samples.length - 1].t);
    // At rest at the start the phone reads about 1 g, as on a real bike.
    const g0 = Math.hypot(samples[5].ax, samples[5].ay, samples[5].az) / 9.81;
    assert.ok(g0 > 0.5 && g0 < 1.6, `${name}: ${g0.toFixed(2)} g at the start`);
  }
});

test("the same seed gives the same trace; another seed gives another", () => {
  const a = ST.generate("high_side", { speedKmh: 40, seed: 11 }), b = ST.generate("high_side", { speedKmh: 40, seed: 11 }), c = ST.generate("high_side", { speedKmh: 40, seed: 12 });
  assert.deepStrictEqual(a.samples, b.samples);
  assert.notDeepStrictEqual(a.samples.slice(0, 50), c.samples.slice(0, 50));
  assert.throws(() => ST.generate("no_such_case"));
});

test("the GPS speed is held between fixes, once a second, as the app feeds it", () => {
  const { samples } = ST.generate("speed_breaker", { speedKmh: 40, seed: 3 });
  let changes = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i].speed !== samples[i - 1].speed) changes++;
  assert.ok(changes <= samples[samples.length - 1].t / 1000 + 2, `${changes} speed changes`);
});

test("a free fall reads near 0 g and a crash ends tilted (physics sanity)", () => {
  const drop = ST.generate("drop_on_road", { speedKmh: 40, seed: 5 });
  assert.ok(drop.samples.some(s => Math.hypot(s.ax, s.ay, s.az) < 0.3 * 9.81), "free fall seen");
  const hs = ST.generate("high_side", { speedKmh: 40, seed: 5 }).samples;
  const before = hs.find(s => s.t === 2000), last = hs[hs.length - 1];
  const ang = Math.acos(((before.ax * last.ax + before.ay * last.ay + before.az * last.az) / (Math.hypot(before.ax, before.ay, before.az) * Math.hypot(last.ax, last.ay, last.az)))) * 180 / Math.PI;
  assert.ok(ang > 40, `rest tilt ${ang.toFixed(0)}°`);
});

test("the stress tool runs the original detector (before) and the one with the extra routes (after) and returns counts", () => {
  assert.deepStrictEqual(D.DEFAULTS, { impactG: 4.0, minSpeedBefore: 4.2, confirmWindowMs: 6000, stillMs: 2500, stillSpeed: 1.5, tiltDeg: 50, hardBrakeG: 0.55 });
  assert.equal(D.ROUTE_DEFAULTS.leanDeg, 60); assert.equal(D.ROUTE_DEFAULTS.checkinJoltG, 2.5); assert.equal(D.ROUTE_DEFAULTS.checkinHoldMs, 10000);
  const res = T.run({ runs: 2, speeds: [20, 60] });
  assert.equal(res.cases.length, ST.NAMES.length);
  for (const c of res.cases) {
    assert.equal(c.runs, 4);
    assert.ok(c.flagged >= 0 && c.flagged <= c.runs);
    assert.ok(c.rate >= 0 && c.rate <= 1);
    assert.equal(Object.values(c.decided).reduce((a, b) => a + b, 0) >= c.runs, true);
    assert.ok(Number.isFinite(c.peakGMedian));
    assert.ok(c.after.alert + c.after.checkin <= c.runs && c.after.alert >= 0 && c.after.checkin >= 0);
    assert.equal(Object.values(c.after.byRoute).reduce((a, b) => a + b, 0), c.after.alert + c.after.checkin);
  }
  const md = T.toMarkdown(res);
  assert.match(md, /Synthetic hard cases\. Not real data\./);
  assert.match(md, /node tools\/stress-test\.js/);
  assert.match(md, /What this means/);
  assert.match(md, /Before and after the two extra routes/);
  assert.match(md, /designed while looking at these same synthetic traces/);
  assert.match(md, /not\*\* a measure of real-world accuracy/);
  assert.match(md, /Boubezoul/); assert.match(md, /Bike&Safe/);
  assert.match(md, /More false alarms from a phone loose in a bag/);
});
