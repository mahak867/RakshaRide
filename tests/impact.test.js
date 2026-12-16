// Impact model (tools/sim-impact.js): reproducible, and moves the right way when an input moves.
const test = require("node:test"), assert = require("node:assert");
const S = require("../tools/sim-impact.js");

const N = 3000, SEED = 7;

test("impact model: same seed gives identical results, another seed differs", () => {
  const a = S.simulate({}, { n: N, seed: SEED }), b = S.simulate({}, { n: N, seed: SEED }), c = S.simulate({}, { n: N, seed: SEED + 1 });
  assert.deepStrictEqual(a.arms, b.arms);
  assert.notDeepStrictEqual(a.arms, c.arms);
});

test("impact model: each arm only adds pathways, so no crash gets slower (B ≤ A, C ≤ B, D ≤ C)", () => {
  const P = S.defaults(), lat = { phoneMs: 3200, unitMs: 4500 };
  for (const c of S.drawCrashes(N, SEED)) {
    const r = S.evaluate(c, P, lat);
    assert.ok(r.B <= r.A && r.C <= r.B && r.D <= r.C, JSON.stringify(r));
    assert.ok(Number.isFinite(r.A) && r.A > 0);
  }
});

test("impact model: more unwitnessed night crashes make today's arm worse", () => {
  const crashes = S.drawCrashes(N, SEED);
  const runs = [0, 0.3, 0.6].map(v => S.simulate({ unwitnessedNight: v }, { crashes }).arms.A);
  for (let i = 1; i < runs.length; i++) {
    assert.ok(runs[i].median >= runs[i - 1].median, "median should not fall");
    assert.ok(runs[i].within60 <= runs[i - 1].within60, "share within 60 min should not rise");
  }
  assert.ok(runs[2].median > runs[0].median);
});

test("impact model: higher adoption helps arm B; zero adoption equals today", () => {
  const crashes = S.drawCrashes(N, SEED);
  const B = [0, 0.2, 0.5, 1].map(v => S.simulate({ adoption: v }, { crashes }).arms);
  assert.deepStrictEqual(B[0].B, B[0].A);
  for (let i = 1; i < B.length; i++) assert.ok(B[i].B.within60 >= B[i - 1].B.within60);
  assert.ok(B[3].B.within60 > B[0].B.within60);
});

test("impact model: more false alarms (more call-back checks) never speed up device arms", () => {
  const crashes = S.drawCrashes(N, SEED);
  const lo = S.simulate({ falseAlarmShare: 0 }, { crashes }).arms, hi = S.simulate({ falseAlarmShare: 0.8 }, { crashes }).arms;
  assert.deepStrictEqual(lo.A, hi.A);
  assert.ok(hi.B.median >= lo.B.median && hi.C.median >= lo.C.median);
});

test("impact model: slower ambulances make every arm slower", () => {
  const crashes = S.drawCrashes(N, SEED);
  const fast = S.simulate({ ambulanceResponse: S.LN(10, 20) }, { crashes }).arms, slow = S.simulate({ ambulanceResponse: S.LN(30, 60) }, { crashes }).arms;
  for (const a of ["A", "B", "C", "D"]) assert.ok(slow[a].median > fast[a].median, a);
});

test("impact model: corridor and geography come from the repo's data", () => {
  assert.ok(S.routeKm() > 30 && S.routeKm() < 80, `route ${S.routeKm()} km`);
  assert.ok(S.ROUTE.length >= 5);
  const g = S.geoFor(0.5);
  assert.ok(g.capableEta > 0 && g.appCapable === true);
  for (const k of Object.keys(S.DEFAULTS)) assert.ok(S.DEFAULTS[k].note, `${k} has a stated basis`);
  for (const d of Object.values(S.DEFAULTS)) if (d.src) assert.ok(S.SOURCES[d.src], `source ${d.src} listed`);
});
