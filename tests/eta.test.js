const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const E = require("../lib/eta.js"), T = require("../lib/triage.js"), H = require("../lib/handover.js");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const MX = require("./fixtures/eta-matrix.small.json");   // made-up minutes, see its _note
const byId = id => hospitals.find(h => h.id === id);
const P0 = MX.points[0], P1 = MX.points[1];

test("eta: a malformed matrix is refused, so the app falls back to estimates", () => {
  assert.equal(E.create(null), null);
  assert.match(E.validate({ points: [], hospitals: ["a"], minutes: [] }), /points/);
  assert.match(E.validate({ points: [{ lat: 1, lon: 2 }], hospitals: ["a", "b"], minutes: [[1]] }), /one column per hospital/);
  assert.match(E.validate({ points: [{ lat: 1, lon: 2 }], hospitals: ["a"], minutes: [[-3]] }), /numbers >= 0/);
  assert.match(E.validate({ ...MX, minutesFrom: [[1]] }), /minutesFrom/);
  assert.equal(E.validate(MX), null);
  assert.equal(E.create({ ...MX, minutes: "x" }), null);
});

test("eta: on the corridor the road time is used; off it, or with no route, the estimate is used and says so", () => {
  const m = E.create(MX);
  const on = E.to(m, P0, byId("aiims-bhubaneswar"));
  assert.deepEqual([on.minutes, on.source, on.offsetMin, on.point], [45, "road", 0, 0]);
  // ~1 km from the sample point: road time + the crash-to-point stretch, estimated
  const near = { lat: P0.lat + 0.009, lon: P0.lon };
  const n = E.to(m, near, byId("aiims-bhubaneswar"));
  assert.equal(n.source, "road"); assert.ok(n.snapKm > 0.9 && n.snapKm < 1.1, n.snapKm);
  assert.equal(n.minutes, 45 + T.etaMin(T.haversineKm(near, P0)));
  // > 1.5 km from every sample point
  const far = { lat: P0.lat + 0.03, lon: P0.lon };
  const f = E.to(m, far, byId("aiims-bhubaneswar"));
  assert.equal(f.source, "estimate"); assert.equal(f.minutes, T.etaMin(T.haversineKm(far, byId("aiims-bhubaneswar"))));
  // OSRM found no route (null), and a hospital the matrix does not have
  assert.equal(E.to(m, P0, byId("scb-cuttack")).source, "estimate");
  assert.equal(E.to(m, P0, byId("kims-bhubaneswar")).source, "estimate");
  // no model at all
  assert.equal(E.to(null, P0, byId("aiims-bhubaneswar")).source, "estimate");
  // the snap distance is configurable
  assert.equal(E.to(E.create(MX, { snapKm: 0.5 }), near, byId("aiims-bhubaneswar")).source, "estimate");
});

test("eta: base to crash uses minutesFrom when present, else the same time marked symmetric", () => {
  const m = E.create(MX), cap = byId("capital-hospital-bhubaneswar");
  const a = E.from(m, cap, P1);
  assert.deepEqual([a.minutes, a.source, a.symmetric], [25, "road", undefined]);
  const { minutesFrom, ...noFrom } = MX;
  const b = E.from(E.create(noFrom), cap, P1);
  assert.deepEqual([b.minutes, b.source, b.symmetric], [12, "road", true]);
});

test("triage: road times can change the hospital, and every reason says road or estimate", () => {
  const est = T.rankHospitals(P0, hospitals, "critical");
  assert.equal(est.target.id, "aiims-bhubaneswar");
  assert.match(est.reason, /about 23 min \(estimate\)/);
  assert.ok(est.ranked.every(r => r.etaSource === "estimate"));
  // In the fixture AIIMS is 45 min by road from this point and Manipal (formerly AMRI, level 1 as reported) 30: more
  // than 5 min apart, so the designated-hospital preference no longer applies and the nearer level-1 centre is chosen.
  const road = T.rankHospitals(P0, hospitals, "critical", { eta: E.provider(E.create(MX)) });
  assert.equal(road.target.id, "manipal-bhubaneswar"); assert.equal(road.target.etaMin, 30); assert.equal(road.target.etaSource, "road");
  assert.match(road.reason, /about 30 min by road; PM-RAHAT designated: unverified/);
  // hospitals outside the matrix keep their estimate, labelled
  assert.equal(road.ranked.find(r => r.id === "kims-bhubaneswar").etaSource, "estimate");
  assert.equal(road.ranked.find(r => r.id === "scb-cuttack").etaSource, "estimate");
});

test("core: with data/eta-matrix.json the alert, the requests and the handover carry road times; without it, estimates", () => {
  const clock = { t: 1.8e12 };
  const mk = etaMatrix => createCore({ hospitals, db: {}, randomBytes: n => crypto.randomBytes(n), now: () => clock.t, etaMatrix });
  const sos = core => core.handle("POST", "/api/incidents", {}, { ...P0, severity: "critical", t: clock.t }).json.incident;
  const withRoad = sos(mk(MX));
  assert.equal(withRoad.hospitalId, "manipal-bhubaneswar"); assert.equal(withRoad.etaSource, "road");
  assert.equal(withRoad.requests[0].etaSource, "road");
  assert.match(withRoad.handover.eta.text, /^about 30 min by road from crash site \(OSRM car travel time, no traffic/);
  assert.match(withRoad.handover.short, /ETA ~30m\(road\)/); assert.match(withRoad.handover.speak, /road travel time\./);
  const plain = sos(mk(null));
  assert.equal(plain.etaSource, "estimate"); assert.equal(plain.hospitalId, "aiims-bhubaneswar");
  assert.match(plain.handover.eta.text, /\(estimate: straight-line distance × 1\.35 at 45 km\/h/);
  assert.match(plain.handover.short, /ETA ~\d+m\(est\)/);
  // a stored incident from before ETAs had a source is an estimate
  const old = { ...plain }; delete old.etaSource;
  assert.equal(H.build(old, { now: clock.t }).eta.source, "estimate");
  // the hospital list says which kind of ETA the server has
  assert.equal(mk(MX).handle("GET", "/api/hospitals").json.eta.kind, "road");
  assert.equal(mk(null).handle("GET", "/api/hospitals").json.eta.kind, "estimate");
  // a broken matrix is ignored rather than crashing the server
  assert.equal(sos(mk({ points: "nope" })).etaSource, "estimate");
});
