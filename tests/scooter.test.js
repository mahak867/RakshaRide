const test = require("node:test"), assert = require("node:assert");
const S = require("../tools/eval-scooter.js"), saved = require("../results/scooter-eval.json");

const row = (t, x, y, z) => `h,${t},${x * 9.81},${y * 9.81},${z * 9.81}`;

test("scooter reader: a logger stall is a gap, not hundreds of repeated samples", () => {
  const lines = ["Time,Milliseconds,X,Y,Z"];
  for (let i = 0; i < 10; i++) lines.push(row(i * 10, 0, 1, 0));
  for (let i = 0; i < 300; i++) lines.push(row(5000, 0, 1, 0));
  lines.push(row(5010, 0, 1, 0));
  const { samples, dropped } = S.parse(lines.join("\n"));
  assert.equal(samples.length, 12); assert.equal(dropped, 299);
  assert.ok(Math.abs(samples[0].a[1] - 1) < 1e-9);
});

test("scooter falls are found from the signal alone: a hit that ends lying down counts, a knock that stays upright does not", () => {
  const s = [];
  for (let t = 0; t < 40000; t += 10) {
    const down = t >= 20000 && t < 26000;
    s.push({ t, a: t === 10000 ? [0, 5, 0] : t === 20000 ? [8, 2, 0] : down ? [1, 0.1, 0] : [0, 1, 0] });
  }
  const ev = S.findEvents(s, "overturn");
  assert.equal(ev.length, 1); assert.ok(Math.abs(ev[0].t - 20000) < 50); assert.ok(ev[0].lyingS > 5 && ev[0].lyingS < 7);
});

test("the saved scooter result still adds up, and reports the misses", () => {
  const T = S.totals(saved.recordings);
  assert.deepEqual(T, saved.totals);
  assert.equal(T.collision.unit, 0); assert.ok(T.overturn.usable < T.overturn.staged);
  assert.equal(T.overturn.atTrueSpeed + T.collision.atTrueSpeed, 0);
});
