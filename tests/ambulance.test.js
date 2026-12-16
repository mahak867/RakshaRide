const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const A = require("../lib/ambulance.js"), E = require("../lib/eta.js"), T = require("../lib/triage.js");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const MX = require("./fixtures/eta-matrix.small.json");   // made-up minutes, see its _note
const KOLATHIA = MX.points[1];
const T0 = 1.8e12;

test("ambulance: the fleet is synthetic, labelled, and based at hospitals from our list", () => {
  const f = A.createFleet(hospitals);
  assert.equal(f.simulated, true); assert.match(f.note, /SIMULATED/);
  assert.equal(f.units.length, A.SIM_UNITS.length);
  assert.ok(f.units.every(u => /^SIM-108-/.test(u.unitId) && hospitals.some(h => h.id === u.baseId && h.lat === u.lat)));
  // a base that is not in the hospital list is dropped rather than placed somewhere invented
  assert.equal(A.createFleet(hospitals, [{ unitId: "SIM-X", baseId: "nowhere" }]).units.length, 0);
});

test("ambulance: the nearest free unit goes; dispatch and arrival times follow the stated assumptions", () => {
  const f = A.createFleet(hospitals);
  const a = A.assign(f, { id: "c1", ...KOLATHIA, toHospitalMin: 9 }, { t: T0 });
  // Capital Hospital is ~4 km from Kolathia: one of its two units goes (ties broken by unit id)
  assert.equal(a.unitId, "SIM-108-01"); assert.equal(a.etaSource, "estimate"); assert.equal(a.simulated, true);
  const drive = T.etaMin(T.haversineKm(f.units[0], KOLATHIA));
  assert.equal(a.driveMin, drive);
  assert.equal(a.dispatchedAt, T0 + A.RULES.dispatchMin * 60e3);
  assert.equal(a.atSceneAt, a.dispatchedAt + drive * 60e3); assert.equal(a.atSceneMin, A.RULES.dispatchMin + drive);
  assert.equal(a.atHospitalAt, a.atSceneAt + (A.RULES.sceneMin + 9) * 60e3);
  // that unit is now busy: the second unit at the same base goes next, then the next nearest base
  assert.equal(A.assign(f, { id: "c2", ...KOLATHIA }, { t: T0 }).unitId, "SIM-108-02");
  const third = A.assign(f, { id: "c3", ...KOLATHIA }, { t: T0 });
  assert.notEqual(third.unitId, "SIM-108-01"); assert.notEqual(third.unitId, "SIM-108-02");
  // free again once the cycle (scene + hospital + handover) is over
  assert.equal(A.view(f, T0).find(u => u.unitId === "SIM-108-01").free, false);
  assert.equal(A.view(f, f.units[0].busyUntil).find(u => u.unitId === "SIM-108-01").free, true);
  // release puts a unit back at once
  assert.equal(A.release(f, "SIM-108-02", T0 + 1), true);
  assert.equal(A.assign(f, { id: "c4", ...KOLATHIA }, { t: T0 + 2 }).unitId, "SIM-108-02");
});

test("ambulance: when every unit is busy the record says call 108 instead of inventing one", () => {
  const f = A.createFleet(hospitals);
  for (let k = 0; k < f.units.length; k++) assert.ok(A.assign(f, { id: "c" + k, ...KOLATHIA }, { t: T0 }).unitId);
  const none = A.assign(f, { id: "late", ...KOLATHIA }, { t: T0 });
  assert.equal(none.unitId, null); assert.match(none.reason, /busy: call 108/); assert.equal(none.simulated, true);
});

test("ambulance: road times from the matrix can send a different unit, and say so", () => {
  // In the fixture the road from Capital Hospital to Kolathia takes 25 min and from Khordha 18 min (made up)
  const m = E.create(MX), f = A.createFleet(hospitals);
  const a = A.assign(f, { id: "c1", ...KOLATHIA }, { t: T0, from: (b, s) => E.from(m, b, s) });
  assert.equal(a.unitId, "SIM-108-03"); assert.equal(a.baseId, "dhh-khordha");
  assert.equal(a.driveMin, 18); assert.equal(a.etaSource, "road");
});

test("core: each alert carries its simulated ambulance; a merged bystander report gives its unit back; the desk can list the fleet", () => {
  const clock = { t: T0 }, db = {};
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t, etaMatrix: MX });
  const inc = core.handle("POST", "/api/incidents", {}, { ...KOLATHIA, severity: "critical", t: clock.t }).json.incident;
  assert.equal(inc.ambulance.simulated, true); assert.equal(inc.ambulance.unitId, "SIM-108-03"); assert.equal(inc.ambulance.etaSource, "road");
  assert.match(inc.handover.ambulance.text, /^SIMULATED 108 \(demo fleet, not a real ambulance\): SIM-108-03 from District HQ Hospital Khordha/);
  assert.equal(inc.timeline.length, 2, "no extra timeline line");
  clock.t += 30e3;
  const rep = core.handle("POST", "/api/reports", {}, { lat: KOLATHIA.lat + 0.0005, lon: KOLATHIA.lon, injured: 1 }).json;
  const ri = db.incidents.find(i => i.token === rep.token);
  assert.equal(ri.linkedTo, inc.id); assert.equal(ri.ambulance.releasedAt, clock.t);
  const fleet = core.handle("GET", "/api/ambulances").json;
  assert.equal(fleet.simulated, true);
  assert.equal(fleet.units.find(u => u.unitId === ri.ambulance.unitId).free, true);
  assert.equal(fleet.units.find(u => u.unitId === "SIM-108-03").free, false);
  // off switch
  const off = createCore({ hospitals, db: {}, randomBytes: n => crypto.randomBytes(n), now: () => clock.t, simulatedFleet: false });
  assert.equal(off.handle("POST", "/api/incidents", {}, { ...KOLATHIA, severity: "critical" }).json.incident.ambulance, undefined);
  assert.equal(off.handle("GET", "/api/ambulances").status, 404);
});
