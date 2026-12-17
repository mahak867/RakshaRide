// No-signal sensitivity (tools/sim-coverage.js): deterministic, leaves the published model alone, and moves the right
// way when coverage moves.
const test = require("node:test"), assert = require("node:assert");
const fs = require("fs"), path = require("path");
const S = require("../tools/sim-impact.js");
const C = require("../tools/sim-coverage.js");

const N = 3000, SEED = 7, LAT = { phoneMs: 3200, unitMs: 4500 };
const P = (o = {}) => ({ ...S.defaults(), ...C.covDefaults(), ...o });

test("coverage model: same seed gives identical results, another seed differs", () => {
  const a = C.simulateCoverage({}, { n: N, seed: SEED }), b = C.simulateCoverage({}, { n: N, seed: SEED }), c = C.simulateCoverage({}, { n: N, seed: SEED + 1 });
  assert.deepStrictEqual(a.arms, b.arms); assert.deepStrictEqual(a.paths, b.paths);
  assert.notDeepStrictEqual(a.arms, c.arms);
});

test("coverage model: the published arms are unchanged (results/impact.json still matches a fresh run)", () => {
  const pub = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "results", "impact.json"), "utf8"));
  const fresh = S.simulate({}, { n: pub.n, seed: pub.seed });
  assert.deepStrictEqual(fresh.arms, pub.base.arms);
  assert.deepStrictEqual(pub.coverage.bridge[0].arms, pub.base.arms, "the bridge starts from the published numbers");
});

test("coverage model: coverage draws are a separate stream, so the crash draws do not move", () => {
  assert.deepStrictEqual(S.drawCrashes(50, SEED), S.drawCrashes(50, SEED));
  const k = S.drawCoverage(50, SEED);
  assert.equal(k.length, 50);
  assert.notStrictEqual(k[0].site, S.drawCrashes(1, SEED)[0].u.site);
});

test("coverage model: perfect coverage equals the published model with full data and GSM", () => {
  const crashes = S.drawCrashes(N, SEED), cover = S.drawCoverage(N, SEED);
  const pub = S.simulate({ dataCoverage: 1, gsmCoverage: 1 }, { crashes }).arms;
  const cov = C.simulateCoverage({ noVoice: 0, noDataWhereVoice: 0, unit2g: 1, passersPerHour: 0 }, { crashes, cover }).arms;
  assert.deepStrictEqual(cov, pub);
});

test("coverage model: site states follow the two shares and only get worse as either rises", () => {
  const p = P({ noVoice: 0.1, noDataWhereVoice: 0.5 });
  assert.equal(S.siteState(0.05, p), "dead");
  assert.equal(S.siteState(0.3, p), "voice");     // (0.3 - 0.1) / 0.9 = 0.22 < 0.5
  assert.equal(S.siteState(0.9, p), "full");
  const rank = { full: 2, voice: 1, dead: 0 };
  for (let x = 0; x < 1; x += 0.01) {
    assert.ok(rank[S.siteState(x, P({ noVoice: 0.3 }))] <= rank[S.siteState(x, P({ noVoice: 0.1 }))]);
    assert.ok(rank[S.siteState(x, P({ noDataWhereVoice: 0.4 }))] <= rank[S.siteState(x, P({ noDataWhereVoice: 0.1 }))]);
  }
});

test("coverage model: per crash, more dead zones never make any arm faster; arms still only add pathways", () => {
  const crashes = S.drawCrashes(N, SEED), cover = S.drawCoverage(N, SEED);
  for (let i = 0; i < N; i++) {
    const lo = S.evaluate(crashes[i], P({ noVoice: 0.05 }), LAT, cover[i]), hi = S.evaluate(crashes[i], P({ noVoice: 0.35 }), LAT, cover[i]);
    for (const a of S.ARMS) assert.ok(hi[a] >= lo[a], `${a} crash ${i}`);
    assert.ok(hi.B <= hi.A && hi.C <= hi.B && hi.D <= hi.C);
  }
});

test("coverage model: in a dead zone no RakshaRide path sends from the site and the witness call is delayed", () => {
  const crashes = S.drawCrashes(N, SEED), cover = S.drawCoverage(N, SEED);
  let dead = 0;
  for (let i = 0; i < N; i++) {
    const r = S.evaluate(crashes[i], P({ noVoice: 1 }), LAT, cover[i]);
    assert.equal(r.site, "dead");
    assert.equal(r.out.phone, null); assert.equal(r.out.unit, null); assert.equal(r.out.page, null);
    assert.equal(r.D, r.A);
    dead++;
  }
  assert.equal(dead, N);
  const all = C.simulateCoverage({ noVoice: 1 }, { crashes, cover }), none = C.simulateCoverage({ noVoice: 0 }, { crashes, cover });
  assert.ok(all.paths.call.median > none.paths.call.median, "calls wait until the witness reaches signal");
});

test("coverage model: the web report needs data; the phone's no-data SMS needs a tap", () => {
  const crashes = S.drawCrashes(N, SEED), cover = S.drawCoverage(N, SEED);
  const voiceOnly = { noVoice: 0, noDataWhereVoice: 1 };
  const r0 = C.simulateCoverage({ ...voiceOnly, smsTapped: 0 }, { crashes, cover }), r1 = C.simulateCoverage({ ...voiceOnly, smsTapped: 1 }, { crashes, cover });
  assert.equal(r0.paths.page.sent, 0);
  assert.equal(r0.paths.phone.sent, 0, "nobody taps: nothing leaves the phone");
  assert.ok(r1.paths.phone.sent > 0.5 && r1.paths.phone.median > 0.8, "SMS is slower than data");
  assert.ok(r1.arms.B.within60 > r0.arms.B.within60);
});

test("coverage model: as built the unit stays quiet behind a live phone; the proposed hand-back lets it send", () => {
  const crashes = S.drawCrashes(N, SEED), cover = S.drawCoverage(N, SEED);
  const q = { noVoice: 0, noDataWhereVoice: 1, smsTapped: 0 };
  const built = C.simulateCoverage(q, { crashes, cover }), fix = C.simulateCoverage({ ...q, unitBackupNoData: true }, { crashes, cover });
  assert.ok(fix.paths.unit.sent > built.paths.unit.sent + 0.3);
  assert.ok(fix.arms.C.within60 > built.arms.C.within60);
  assert.deepStrictEqual(fix.arms.B, built.arms.B, "the hand-back is a unit pathway, so arm B is unchanged");
});

test("coverage model: more passing traffic finds unwitnessed crashes sooner", () => {
  const crashes = S.drawCrashes(N, SEED), cover = S.drawCoverage(N, SEED);
  const runs = [0.25, 1.4, 12].map(v => C.simulateCoverage({ passersPerHour: v, noVoice: 1 }, { crashes, cover }));
  for (let i = 1; i < runs.length; i++) {
    assert.ok(runs[i].arms.A.within60 >= runs[i - 1].arms.A.within60);
    assert.ok(runs[i].deadUnwitnessed.A.median < runs[i - 1].deadUnwitnessed.A.median);
  }
});

test("coverage model: the report section is labelled simulated and every input is marked as an assumption", () => {
  const res = C.coverageRun({ n: 2000, seed: SEED });
  const md = C.coverageSection(res);
  assert.match(md, /## No mobile signal: coverage sensitivity \(SIMULATED\)/);
  assert.match(md, /Bluetooth store-and-forward relay/);
  assert.match(md, /Not built, not simulated here/);
  for (const [k, d] of Object.entries(C.COVERAGE)) { assert.ok(d.src === null, k); assert.match(d.note, /assumption, no source|NOT BUILT/i, k); }
  assert.equal(res.bridge.length, C.BRIDGE.length);
  for (const k of Object.keys(C.COV_SENS)) assert.equal(res.sensitivity[k].length, C.COV_SENS[k].length);
});
