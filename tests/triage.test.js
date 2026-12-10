const test = require("node:test"), assert = require("node:assert");
const T = require("../lib/triage.js");
const H = require("../data/hospitals.json").hospitals;

test("haversine: Bhubaneswar to Cuttack is about 20 km straight-line", () => {
  const km = T.haversineKm({ lat: 20.2961, lon: 85.8245 }, { lat: 20.4625, lon: 85.8830 });
  assert.ok(km > 18 && km < 22, km);
});
test("critical patient skips a closer level-3 hospital for a trauma centre", () => {
  const r = T.rankHospitals({ lat: 20.19, lon: 85.63 }, H, "critical");   // next to Khordha DHH (level 3)
  assert.equal(r.ranked[0].id, "dhh-khordha");
  assert.ok(r.target.traumaLevel <= 2); assert.equal(r.plan, "direct");
});
test("if the trauma centre is >30 min further, stabilise at the nearest first", () => {
  const far = [{ id: "near", name: "CHC", lat: 0, lon: 0, traumaLevel: 3, cashless: true }, { id: "tc", name: "TC", lat: 0.6, lon: 0, traumaLevel: 1, cashless: true }];
  const r = T.rankHospitals({ lat: 0, lon: 0 }, far, "critical");
  assert.equal(r.plan, "stabilise_then_transfer"); assert.equal(r.target.id, "near");
});
test("a cashless hospital wins a near-tie", () => {
  const hs = [{ id: "a", name: "A", lat: 0, lon: 0.01, traumaLevel: 2, cashless: false }, { id: "b", name: "B", lat: 0, lon: 0.02, traumaLevel: 2, cashless: true }];
  assert.equal(T.rankHospitals({ lat: 0, lon: 0 }, hs, "critical").target.id, "b");
});
test("SMS round-trips and fits in 160 characters", () => {
  const p = { lat: 20.300512, lon: 85.844013, t: 1765000000000, severity: "critical", blood: "B+", riderId: "a1b2c3d4e5" };
  const s = T.encodeSms(p); assert.ok(s.length <= 160, s.length);
  const d = T.decodeSms(s);
  assert.equal(d.lat, 20.30051); assert.equal(d.severity, "critical"); assert.equal(d.blood, "B+"); assert.equal(d.riderId, "a1b2c3d4e5");
  assert.equal(T.decodeSms("hello"), null);
});
test("speed advice warns only above advisory + 5 km/h in a hot cell", () => {
  const ev = Array.from({ length: 3 }, () => ({ lat: 20.3005, lon: 85.844, kind: "fatal" }));
  const cells = T.buildRiskMap(ev);
  const a = T.speedAdvice(cells, 20.3006, 85.8441, 60);
  assert.equal(a.level, "high"); assert.equal(a.advisoryKmh, 40); assert.equal(a.warn, true);
  assert.equal(T.speedAdvice(cells, 20.3006, 85.8441, 44).warn, false);
  assert.equal(T.speedAdvice(cells, 21, 86, 90).level, "none");
});
