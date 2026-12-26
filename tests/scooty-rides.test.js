// tools/scooty-rides.js: the real acceleration-only recordings are readable, and results/SCOOTY-RIDES.md says what they give.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs");
const S = require("../tools/scooty-rides.js"), D = require("../lib/detector.js");

test("all six recordings read back whole, with no position in them", () => {
  const rides = S.files().map(S.read);
  assert.deepEqual(rides.map(r => r.rows.length), [86249, 41814, 95193, 71626, 34200, 13330]);
  for (const r of rides) { assert.ok(["scooty", "not stated"].includes(r.meta.vehicle)); assert.deepEqual(Object.keys(r.rows[0]), ["t", "ax", "ay", "az"]); assert.ok(r.rows.every(x => Number.isFinite(x.t + x.ax + x.ay + x.az))); }
});

test("two real rides pass the impact trigger, and the page says the same peaks", () => {
  const page = fs.readFileSync(S.OUT, "utf8");
  const over = [];
  for (const r of S.files().map(S.read)) {
    const peak = Math.max(...S.thin(r.rows, 1e4).map(x => Math.hypot(x.ax, x.ay, x.az) / 9.81));
    if (peak >= D.DEFAULTS.impactG) over.push(r.file); assert.ok(page.includes(`${peak.toFixed(2)} g (at`));
  }
  assert.deepEqual(over, ["scooty-2026-12-26-5.csv.gz", "ride-2026-12-26-6.csv.gz"]);
});

test("the stop replay does find an alarm when the phone has turned over and the rider then stops", () => {
  const still = (from, to, v) => { const o = []; for (let t = from; t < to; t += 20) o.push({ t, ax: v[0], ay: v[1], az: v[2] }); return o; };
  const turned = S.stops([...still(0, 6000, [0, 9.81, 0]), ...still(6000, 24000, [9.81, 0, 0])]), steady = S.stops(still(0, 24000, [0, 9.81, 0]));
  assert.ok(turned.crash.length > 0); assert.equal(steady.crash.length, 0); assert.equal(steady.tried, 7);
});

test("no ride in the repository holds a position", () => {
  const L = require("../lib/ride-log.js"), dir = require("path").join(__dirname, "../data/rides");
  const rides = fs.readdirSync(dir).filter(f => f.endsWith(".csv")); assert.ok(rides.length);
  for (const f of rides) { const r = L.parseCSV(fs.readFileSync(dir + "/" + f, "utf8")); assert.equal(r.meta.gps_removed, "1", f); assert.ok(r.rows.every(x => x.lat == null && x.lon == null), f); assert.ok(L.analyze(r).km > 0, f); }
});

test("the real 5.6 g ride: four jolts, all taken for a dropped phone without a speed", () => {
  const { rows } = S.read(S.files()[5]), ev = k => S.atSpeed(rows, k);
  assert.equal(ev(null).length, 4); assert.ok(ev(null).every(e => /dropped phone/.test(e.reason)));
  for (const k of [20, 30, 45, 60]) { assert.equal(ev(k).filter(e => e.type === "candidate").length, 4); assert.equal(ev(k).filter(e => e.type === "crash").length, 0); }
});

test("the real 5.29 g bump: taken for a dropped phone without a speed, checked and thrown out with one", () => {
  const { rows } = S.read(S.files()[4]), types = k => S.atSpeed(rows, k).map(e => e.type + (e.reason ? ": " + e.reason : ""));
  assert.ok(types(null).length && types(null).every(t => /dropped phone/.test(t)));
  for (const k of [20, 30, 45, 60]) assert.deepEqual(types(k), ["candidate", "rejected: rider kept moving after the impact"]);
});

test("the real ride with GPS speed: every jolt over 4 g is checked at a real speed and none becomes an alarm", () => {
  const L = require("../lib/ride-log.js"), a = L.analyze(L.parseCSV(fs.readFileSync(require("path").join(__dirname, "../data/rides/ride-2026-12-26-iphone.csv"), "utf8")));
  assert.equal(a.km, 4.93); assert.equal(a.crashes, 0); assert.equal(a.jolts.length, 11);
  assert.ok(a.jolts.every(j => j.peakG >= 4 && j.speedKmh > 10 && /^rejected/.test(j.verdict)), JSON.stringify(a.jolts));
});
