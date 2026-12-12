// Phone bench test (rider app, card 02): the alert it sends is stored as a test, and the page labels it everywhere.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;

test("an alert sent with demo: true (bench test) is stored as synthetic; a normal one is not", () => {
  const core = createCore({ hospitals, db: {}, randomBytes: n => crypto.randomBytes(n), broadcast: () => {}, now: () => 1.8e12 });
  const bench = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", demo: true, notes: "TEST: phone bench mode, not a real crash" }).json.incident;
  assert.strictEqual(bench.synthetic, true);
  assert.strictEqual(bench.notes, "TEST: phone bench mode, not a real crash");
  const real = core.handle("POST", "/api/incidents", {}, { lat: 20.31, lon: 85.85, severity: "serious", demo: "yes" }).json.incident;
  assert.strictEqual(real.synthetic, undefined, "only the boolean true marks a test");
});

test("rider page: bench checkbox, TEST marking, bench=1 in the recorder header, never an SMS", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /id="benchMode"[^>]*> Bench test: pretend 40 km\/h \(no real ride\)/);
  assert.match(html, /GHDetector\.benchSpeed\(det, BENCH_KMH\)/);
  assert.match(html, /bench: 1, bench_kmh: BENCH_KMH/);
  assert.match(html, /demo: true, notes: "TEST: phone bench mode, not a real crash"/);
  assert.match(html, /if \(e\.bench && offline\)/);
});
