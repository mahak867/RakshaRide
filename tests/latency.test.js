const test = require("node:test"), assert = require("node:assert"), os = require("os"), path = require("path");
process.env.GHC_STORE = path.join(os.tmpdir(), `ghc-latency-test-${process.pid}.json`);
const L = require("../tools/latency.js");

test("latency: SOS → desk hears → Accept → tracking view confirmed, over HTTP, returns timings", async () => {
  const res = await L.measure({ runs: 3, bursts: [10], warmup: 1 });
  assert.equal(res.flow.total.n, 3);
  for (const k of ["sosReply", "deskHears", "accept", "riderSees", "total"]) {
    const s = res.flow[k];
    assert.ok(Number.isFinite(s.p50) && Number.isFinite(s.p90) && Number.isFinite(s.max), k);
    assert.ok(s.p50 >= 0 && s.p50 <= s.p90 && s.p90 <= s.max, k);
  }
  assert.ok(res.flow.total.max >= res.flow.deskHears.p50);
  assert.equal(res.bursts.length, 1);
  assert.equal(res.bursts[0].delivered, 10); assert.equal(res.bursts[0].refused, 0);
  assert.ok(res.bursts[0].perSec > 0);
  assert.ok(res.machine.cpus >= 1 && res.machine.node.startsWith("v"));
  const c = L.capacity(res);
  assert.ok(Math.abs(c.avgPerHour - 6483 / 8760) < 1e-9); assert.ok(Math.abs(c.peakPerMin - 10 * 6483 / 8760 / 60) < 1e-9);
  assert.ok(c.headroom > 1);
  const md = L.render(res);
  assert.match(md, /measured on localhost/); assert.match(md, /node tools\/latency\.js/); assert.match(md, /6,483 road deaths/);
});

test("latency: percentiles use nearest rank", () => {
  assert.equal(L.pct([5, 1, 3, 2, 4], 50), 3); assert.equal(L.pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9); assert.equal(L.pct([], 50), null);
});
