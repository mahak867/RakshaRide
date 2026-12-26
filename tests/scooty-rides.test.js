// tools/scooty-rides.js: the two real scooty recordings are readable, and results/SCOOTY-RIDES.md says what they give.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs");
const S = require("../tools/scooty-rides.js"), D = require("../lib/detector.js");

test("both recordings read back whole, with no position in them", () => {
  const rides = S.files().map(S.read);
  assert.deepEqual(rides.map(r => r.rows.length), [86249, 41814]);
  for (const r of rides) { assert.equal(r.meta.vehicle, "scooty"); assert.deepEqual(Object.keys(r.rows[0]), ["t", "ax", "ay", "az"]); assert.ok(r.rows.every(x => Number.isFinite(x.t + x.ax + x.ay + x.az))); }
});

test("no real sample reaches the impact trigger, and the page says the same peaks", () => {
  const page = fs.readFileSync(S.OUT, "utf8");
  for (const r of S.files().map(S.read)) {
    const peak = Math.max(...S.thin(r.rows, 1e4).map(x => Math.hypot(x.ax, x.ay, x.az) / 9.81));
    assert.ok(peak < D.DEFAULTS.impactG); assert.ok(page.includes(`${peak.toFixed(2)} g (at`));
  }
});

test("the stop replay does find an alarm when the phone has turned over and the rider then stops", () => {
  const still = (from, to, v) => { const o = []; for (let t = from; t < to; t += 20) o.push({ t, ax: v[0], ay: v[1], az: v[2] }); return o; };
  const turned = S.stops([...still(0, 6000, [0, 9.81, 0]), ...still(6000, 24000, [9.81, 0, 0])]), steady = S.stops(still(0, 24000, [0, 9.81, 0]));
  assert.ok(turned.crash.length > 0); assert.equal(steady.crash.length, 0); assert.equal(steady.tried, 7);
});
