// tools/eval-public.js on a FIXTURE dataset: made-up 1 kHz traces written to a scratch folder, only to check the
// pipeline (reading, units, resampling, scoring). They are not data and never reach results/.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const E = require("../tools/eval-public.js"), D = require("../lib/detector.js");

function fixtureDataset({ rangeG = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-public-fixture-")), raw = path.join(dir, "raw");
  fs.mkdirSync(raw);
  const write = (name, kind) => {
    // m/s^2 -> g, time in s like many loggers; riding vibration as a 12 Hz wobble (white noise would be averaged away)
    const tr = D.syntheticTrace(kind, { speedKmh: 40, hz: 1000, noise: 0.5 });
    const hit = tr.find(s => Math.hypot(s.ax, s.ay, s.az) > 30).t;
    for (const s of tr) if (s.t < hit) s.ay += 2 * Math.sin(2 * Math.PI * 12 * s.t / 1000);
    const clip = v => rangeG ? Math.max(-rangeG, Math.min(rangeG, v)) : v;
    fs.writeFileSync(path.join(raw, name), "time_s ax_g ay_g az_g\n" + tr.map(s => [(s.t / 1000).toFixed(3), ...[s.ax, s.ay, s.az].map(v => clip(v / 9.81).toFixed(4))].join(" ")).join("\n") + "\n");
    return hit;
  };
  const fallAt = write("fixture-fall.txt", "crash");
  const bumpAt = write("fixture-pothole.txt", "pothole");
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    fixture: true, rateHz: 1000, timeColumn: 0, timeUnit: "s", accelColumns: [1, 2, 3], accelUnit: "g", accelRangeG: rangeG, speedColumn: null,
    trials: [
      { file: "fixture-fall.txt", kind: "fall", impactMs: fallAt, assumedSpeedKmh: 40 },
      { file: "fixture-pothole.txt", kind: "near_fall", impactMs: bumpAt, assumedSpeedKmh: 40 },
    ],
  }));
  return dir;
}

test("fixture fall is caught by all three runs, a pothole-like run is not a false alarm", () => {
  const res = E.run(fixtureDataset());
  assert.strictEqual(res.status, "evaluated"); assert.strictEqual(res.fixture, true);
  const [fall, pot] = res.trials;
  assert.strictEqual(fall.rateHz, 1000);
  assert.ok(fall.peakG > 6 && fall.peakG < 7, String(fall.peakG));
  for (const k of ["unitNoPhone", "unitWithPhone", "phone"]) {
    assert.strictEqual(fall[k].detected, true, k); assert.strictEqual(fall[k].falseAlarms, 0, k);
    assert.ok(fall[k].latencyMs > 800 && fall[k].latencyMs < 6000, `${k} ${fall[k].latencyMs}`);
    assert.strictEqual(pot[k].falseAlarms, 0, k);
  }
  assert.deepStrictEqual(res.totals.phone.falls, 1);
  assert.match(E.markdown(res), /Crash unit, no phone \| 1\/1 \| 0 in 1 runs/);
});

test("a ±1.8 g sensor can never reach the 4 g gate: the miss is explained, not hidden", () => {
  const res = E.run(fixtureDataset({ rangeG: 1.8 }));
  const fall = res.trials[0];
  assert.ok(fall.clippedShare > 0);
  assert.ok(fall.peakG100 < 4);
  // The unit's original rule needs the 4 g hit; its bike-down route does not, so the page shows both.
  for (const k of ["unitNoPhoneBefore", "unitWithPhoneBefore"]) assert.strictEqual(fall[k].detected, false, k);
  for (const k of ["unitNoPhone", "unitWithPhone"]) assert.ok(!fall[k].detected || fall[k].route === "down", k);
  // The phone's lean route needs no 4 g hit, so a clipped fall that ends on its side can still be caught, by that route only.
  assert.strictEqual(fall.phone.detected, true); assert.strictEqual(fall.phone.route, "lean");
  assert.match(E.markdown(res), /never reached the 4 g gate/);
});

test("with no files the page says so and gives no numbers; fixtures are refused for results/", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "rr-public-empty-"));
  const res = E.run(empty);
  assert.strictEqual(res.status, "not_obtained");
  const md = E.markdown(res);
  assert.match(md, /no real-data numbers on this page/);
  assert.ok(!/\| Crash unit, no phone \|/.test(md));
  assert.throws(() => execFileSync(process.execPath, [path.join(__dirname, "../tools/eval-public.js"), "--dir", fixtureDataset()], { stdio: "pipe" }), /fixture data/);
});

test("resampling 1 kHz to 100 Hz averages blocks of 10", () => {
  const s = Array.from({ length: 30 }, (_, i) => ({ t: i, a: [i, 0, 1], kmh: null }));
  const r = E.resample(s, 100);
  assert.deepStrictEqual(r.map(x => x.t), [0, 10, 20]);
  assert.deepStrictEqual(r.map(x => x.a[0]), [4.5, 14.5, 24.5]);
});
