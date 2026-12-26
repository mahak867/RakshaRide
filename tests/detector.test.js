const test = require("node:test"), assert = require("node:assert");
const { CrashDetector, syntheticTrace } = require("../lib/detector.js");
const run = (kind, opts) => { const d = new CrashDetector(); return syntheticTrace(kind, opts).map(s => d.push(s)).filter(Boolean); };

test("a fall at speed is confirmed as a crash", () => {
  const ev = run("crash", { speedKmh: 45 });
  const c = ev.find(e => e.type === "crash");
  assert.ok(c, JSON.stringify(ev));
  assert.ok(c.tiltDeg >= 50); assert.ok(c.score > 0.5 && c.score <= 1);
});
test("a fall above 60 km/h is marked critical", () => {
  assert.equal(run("crash", { speedKmh: 70 }).find(e => e.type === "crash").severity, "critical");
});
test("a phone dropped while parked is rejected by the speed gate", () => {
  const ev = run("drop");
  assert.ok(!ev.some(e => e.type === "crash")); assert.match(ev.find(e => e.type === "rejected").reason, /not moving/);
});
test("a pothole hit, rider stays upright, is rejected", () => {
  const ev = run("pothole");
  assert.ok(!ev.some(e => e.type === "crash")); assert.ok(ev.some(e => e.type === "rejected"));
});
test("hard braking is reported as a near-miss, not a crash", () => {
  const ev = run("brake");
  assert.ok(ev.some(e => e.type === "hard_brake")); assert.ok(!ev.some(e => e.type === "crash"));
});
test("randomised: 300 noisy traces never confuse the classes", () => {
  for (let i = 0; i < 300; i++) {
    const kind = ["crash", "pothole", "drop", "brake"][i % 4], speedKmh = 25 + Math.random() * 60;
    const crashed = run(kind, { speedKmh }).some(e => e.type === "crash");
    assert.equal(crashed, kind === "crash", `${kind} @ ${speedKmh.toFixed(0)} km/h`);
  }
});

test("a slide is still caught when the sensor's sideways axis reads nothing (seen in the public motorcycle data)", () => {
  const { CrashDetector } = require("../lib/detector.js"), run = opts => {
    const d = new CrashDetector(opts), out = [];
    for (let t = 0; t < 30000; t += 20) {   // ride upright at 45 km/h, go down at 12 s, lie still: gravity is now on the dead axis
      const down = t >= 12000, still = t >= 15000, n = still ? 0.02 : 1.5 * Math.sin(t);
      const e = d.push({ t, ax: 0, ay: down ? n : 9.81 + n, az: n / 2, speed: down ? Math.max(0, 12.5 - (t - 12000) / 200) : 12.5 });
      if (e && e.type === "crash") out.push(e.route);
    }
    return out;
  };
  assert.deepStrictEqual(run({ upTilt: false }), [], "the old measure of stillness needs 1 g in total");
  assert.deepStrictEqual(run({}), ["lean"]);
});
