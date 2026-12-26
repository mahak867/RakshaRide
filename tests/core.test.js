const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const { createCore, LIMITS } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;

function make(clock) {
  const db = {}, events = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push(type), now: () => clock.t });
  return { core, db, events };
}

test("core: rate limit per client, other clients unaffected, window slides", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const post = c => core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious" }, c).status;
  for (let i = 0; i < LIMITS.incident; i++) assert.equal(post("1.2.3.4"), 201);
  assert.equal(post("1.2.3.4"), 429, "7th fake crash in 10 min is refused");
  assert.equal(post("5.6.7.8"), 201, "another phone can still report");
  assert.equal(post(null), 201, "no client key (local demo) is not limited");
  clock.t += 601e3;
  assert.equal(post("1.2.3.4"), 201, "allowed again after the window");
});

test("core: retention purges photos after 30 days and tracks after 24 h", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/reports", { }, { lat: 20.3, lon: 85.84, photo: "data:image/jpeg;base64,AAAA" }).json;
  const inc = db.incidents[0];
  assert.equal(inc.hasPhoto, true);
  for (let k = 0; k < 5; k++) core.handle("POST", `/api/track/${r.token}`, {}, { lat: 20.3 + k / 1000, lon: 85.84 });
  assert.equal(inc.track.length, 6);
  assert.equal(core.handle("GET", `/api/incidents/${inc.id}/photo`).status, 200);
  clock.t += 25 * 3600e3; core.purge();
  assert.equal(inc.track.length, 1, "track cut to the crash point after 24 h");
  assert.equal(inc.hasPhoto, true);
  assert.equal(core.handle("GET", `/api/track/${r.token}`).status, 404, "tracking link expired");
  clock.t += 30 * 86400e3; core.purge();
  assert.equal(inc.hasPhoto, false);
  assert.equal(core.handle("GET", `/api/incidents/${inc.id}/photo`).status, 404, "photo deleted after 30 days");
});

test("core: input is cleaned (bad time, long text, odd detector fields)", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const r = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, t: 5, notes: "x".repeat(5000), detector: { peakG: "9", tiltDeg: 1e9, evil: "<script>" } }).json.incident;
  assert.equal(r.t, clock.t); assert.equal(r.notes.length, 200);
  assert.deepEqual(Object.keys(r.detector).sort(), ["peakG", "score", "source", "speedBeforeKmh", "tiltDeg"]);
  assert.equal(r.detector.peakG, 9); assert.equal(r.detector.tiltDeg, null);
  const csv = core.handle("GET", "/api/export/irad.csv");
  assert.match(csv.text.split("\n")[1], /,app,9,/);
  assert.equal(core.handle("POST", "/api/incidents", {}, "nonsense").status, 400);
});

// ---------------- road hazards: crowd-verified clusters and the repair loop ----------------
const T = require("../lib/triage.js");
const seed = require("../data/seed.js");
const JPEG = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
const BASE = { lat: 20.2992, lon: 85.8631 };   // NH-16 near Rasulgarh, a listed blackspot
const off = (north = 0, east = 0) => ({ lat: BASE.lat + north / 110574, lon: BASE.lon + east / (111320 * Math.cos(BASE.lat * Math.PI / 180)) });
function makeHz(clock, db = {}) {
  const events = [];
  const core = createCore({ hospitals, seedEvents: seed, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push({ type, d }), now: () => clock.t });
  return { core, db, events };
}
const bump = (core, dev, p = {}, client = null) => core.handle("POST", "/api/hazards", {}, { ...off(), kind: "pothole", severity: "high", peakG: 2.6, speedKmh: 38, mode: "motion", source: "phone", deviceId: dev, ...p }, client);
const setStatus = (core, id, status, extra = {}, client = null) => core.handle("POST", `/api/hazards/clusters/${id}/status`, {}, { status, by: "Ward engineer", ...extra }, client);
// A rider crossing the spot: a 50 m track segment through it (east = lateral offset in metres, dir -1 = the other way).
const pass = (core, dev, { speed = 32, east = 0, dir = 1, t } = {}, client = null) => core.handle("POST", "/api/hazards/passes", {}, {
  deviceId: dev, points: [{ ...off(-25 * dir, east), speedKmh: speed, ...(t ? { t } : {}) }, { ...off(25 * dir, east), speedKmh: speed, ...(t ? { t: t + 5000 } : {}) }] }, client);
const clusters = (core, q = {}) => core.handle("GET", "/api/hazards/clusters", q).json.clusters;
function confirmed(core, clock, devs = ["dev-conf01", "dev-conf02", "dev-conf03"]) {
  let r; for (const d of devs) { clock.t += 60e3; r = bump(core, d); }
  assert.equal(r.json.cluster.status, "confirmed");
  return r.json.cluster.id;
}
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch;
  }
  row.push(cell); rows.push(row); return rows;
}

test("hazards: reports within 15 m (same kind family) merge; farther away or another family do not", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const a = bump(core, "dev-000001");
  assert.equal(a.status, 201); assert.equal(a.json.mode, "motion"); assert.equal(a.json.source, "phone"); assert.equal(a.json.cluster.status, "reported");
  const id = a.json.cluster.id;
  assert.equal(bump(core, "dev-000002", off(10)).json.cluster.id, id, "10 m away: the same pothole");
  assert.notEqual(bump(core, "dev-000003", off(26)).json.cluster.id, id, "21 m from the centroid: another pothole");
  assert.notEqual(bump(core, "dev-000004", { kind: "speed_breaker" }).json.cluster.id, id, "a speed breaker is tracked separately");
  const rough = bump(core, "dev-000005", { kind: "rough_patch", severity: "medium" }).json.cluster;
  assert.equal(rough.id, id, "a rough patch belongs to the same surface-defect family");
  assert.equal(rough.kind, "pothole"); assert.equal(rough.reports, 3); assert.equal(rough.reporters, 3);
  assert.ok(Math.abs(rough.lat - off(10 / 3).lat) < 1e-6, "centroid = mean of the reporters' positions");
  assert.equal(clusters(core).length, 3);
  const stretch = off(0, 2000);
  const r1 = bump(core, "dev-rough1", { ...stretch, kind: "rough_patch", severity: "medium" }).json.cluster.id;
  assert.equal(bump(core, "dev-rough2", { ...off(30, 2000), kind: "rough_patch", severity: "medium" }).json.cluster.id, r1, "a rough patch is a stretch: 40 m");
  assert.equal(clusters(core).length, 4);
  assert.equal(clusters(core, { kind: "speed_breaker" }).length, 1);
  assert.equal(clusters(core, { kind: "defect" }).length, 3);
  // a person can name the kind; unknown kinds fall back to pothole (as before)
  const man = core.handle("POST", "/api/hazards", {}, { lat: 20.25, lon: 85.78, kind: "open_manhole" }).json;
  assert.equal(man.kind, "open_manhole"); assert.equal(man.source, "person"); assert.equal(man.severity, "high"); assert.equal(man.mode, "manual");
  assert.equal(core.handle("POST", "/api/hazards", {}, { lat: 20.25, lon: 85.78, kind: "<script>" }).json.kind, "pothole");
});

test("hazards: one reporter counts once; 3 distinct reporters confirm; one network adds at most 2", () => {
  const clock = { t: 1.8e12 }, { core, db } = makeHz(clock);
  let r;
  for (let i = 0; i < 4; i++) { clock.t += 90e3; r = bump(core, "dev-same01"); }
  assert.equal(r.json.cluster.reports, 4); assert.equal(r.json.cluster.reporters, 1); assert.equal(r.json.cluster.status, "reported");
  clock.t += 10e3;
  const dup = bump(core, "dev-same01", { source: "unit" });
  assert.equal(dup.status, 200); assert.equal(dup.json.duplicate, true, "phone and crash unit felt the same bump: kept once");
  assert.equal(db.hazards.length, 4);
  // no device id: the network address is the reporter (stored only as a salted hash)
  bump(core, undefined, {}, "203.0.113.7"); r = bump(core, undefined, {}, "203.0.113.7");
  assert.equal(r.json.cluster.reporters, 2);
  r = bump(core, undefined, {}, "198.51.100.9");
  assert.equal(r.json.cluster.reporters, 3); assert.equal(r.json.cluster.status, "confirmed");
  assert.match(r.json.cluster.timeline.at(-1).what, /3 independent reporters/);
  // a script rotating device ids from one address adds at most 2 reporters to a hazard
  const other = off(300);
  for (const d of ["dev-net001", "dev-net002", "dev-net003", "dev-net004"]) r = bump(core, d, other, "192.0.2.50");
  assert.equal(r.json.cluster.reporters, 2); assert.equal(r.json.counted, false); assert.equal(r.json.cluster.status, "reported");
  // IPv6: the whole /64 is one network
  for (const ip of ["2001:db8:1:2::10", "2001:db8:1:2:aaaa::1", "2001:db8:1:2:ffff:1:2:3"]) r = bump(core, "dev-v6" + ip.length + ip.slice(-1), off(600), ip);
  assert.equal(r.json.cluster.reporters, 2);
  // nothing that identifies a reporter is stored or returned
  const all = JSON.stringify(db) + JSON.stringify(core.handle("GET", "/api/hazards/clusters").json) + JSON.stringify(core.handle("GET", "/api/hazards").json);
  for (const secret of ["dev-same01", "dev-net001", "203.0.113.7", "198.51.100.9", "192.0.2.50", "2001:db8"]) assert.ok(!all.includes(secret), "leaked " + secret);
});

test("hazards: a camera scan plus a motion bump from two reporters confirm it; one person doing both does not", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const scan = core.handle("POST", "/api/hazards", {}, { ...off(), kind: "pothole", widthCm: 50, lengthCm: 60, depthCm: 7, severity: "medium", mode: "depth-model", photo: JPEG, deviceId: "dev-cam001" });
  assert.equal(scan.status, 201); assert.equal(scan.json.depthCm, 7); assert.equal(scan.json.source, "scan"); assert.equal(scan.json.hasPhoto, true);
  assert.deepEqual(scan.json.cluster.evidence.photos, [scan.json.id]);
  assert.equal(core.handle("GET", `/api/hazards/${scan.json.id}/photo`).dataUrl, JPEG);
  clock.t += 120e3;
  assert.equal(bump(core, "dev-cam001", { severity: "medium" }).json.cluster.status, "reported", "the same phone scanning and riding over it is one reporter");
  clock.t += 120e3;
  const c = bump(core, "dev-mot002", { severity: "medium" }).json.cluster;
  assert.equal(c.status, "confirmed"); assert.equal(c.reporters, 2);
  assert.match(c.timeline.at(-1).what, /camera scan and motion/);
  assert.equal(c.evidence.camera, 1); assert.equal(c.evidence.motion, 2); assert.equal(c.evidence.maxDepthCm, 7); assert.equal(c.evidence.maxPeakG, 2.6);
  assert.ok(c.confidence > 0.8, "camera + motion agree: " + c.confidence);
  // sample scenes and demo buttons are labelled synthetic
  assert.equal(core.handle("POST", "/api/hazards", {}, { lat: 20.1, lon: 85.6, mode: "sample", widthCm: 30 }).json.synthetic, true);
  assert.equal(core.handle("POST", "/api/hazards", {}, { lat: 20.1, lon: 85.6, demo: true }).json.cluster.synthetic, true);
});

test("hazards: status changes are validated, need a reason to reject, and are kept in a timeline", () => {
  const clock = { t: 1.8e12 }, { core, events } = makeHz(clock);
  const id = confirmed(core, clock);
  assert.equal(setStatus(core, "HZ-NOPE00", "sent").status, 404);
  assert.equal(setStatus(core, id, "fixed").status, 400);
  const bad = setStatus(core, id, "acknowledged");
  assert.equal(bad.status, 409); assert.deepEqual(bad.json.allowed, ["sent", "rejected"]);
  assert.equal(setStatus(core, id, "rejected").status, 400, "a rejection needs a reason");
  clock.t += 3600e3; assert.equal(setStatus(core, id, "sent", { road: "NH-16 service road, km 412" }).json.status, "sent");
  clock.t += 3600e3; assert.equal(setStatus(core, id, "acknowledged").json.status, "acknowledged");
  clock.t += 86400e3; const claimed = setStatus(core, id, "fixed_claimed", { by: "Contractor crew 4", note: "patched with cold mix" }).json;
  assert.equal(claimed.status, "fixed_claimed"); assert.equal(claimed.road, "NH-16 service road, km 412"); assert.equal(claimed.sla.met, true);
  const v = setStatus(core, id, "verified_fixed");
  assert.equal(v.status, 409); assert.match(v.json.error, /only riders can verify/);
  const rework = setStatus(core, id, "acknowledged", { note: "inspection: patch too shallow" }).json;
  assert.equal(rework.status, "acknowledged"); assert.equal(rework.claimAt, null);
  assert.deepEqual(rework.timeline.map(e => e.status), ["reported", "confirmed", "sent", "acknowledged", "fixed_claimed", "acknowledged"]);
  assert.equal(rework.timeline[4].by, "Contractor crew 4"); assert.equal(rework.timeline[4].note, "patched with cold mix");
  assert.match(rework.timeline[5].what, /withdrawn/);
  assert.equal(events.filter(e => e.type === "hazard" && e.d.id === id).length, 3 + 4, "every report and status change is broadcast to the desks; refused ones are not");
  // the detail view lists the raw reports
  const det = core.handle("GET", `/api/hazards/clusters/${id}`).json;
  assert.equal(det.reportList.length, 3); assert.ok(det.reportList.every(h => h.clusterId === id));
});

test("hazards: 5 clean passes by 3 riders verify a fix; slow, distant, repeated, own-ride and wrong-way passes do not count", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const id = confirmed(core, clock, ["dev-hit001", "dev-hit002", "dev-hit003"]);
  assert.deepEqual(pass(core, "dev-hit003").json.passed, [], "the rider who just reported the bump: same ride");
  setStatus(core, id, "sent"); setStatus(core, id, "fixed_claimed");
  clock.t += 3600e3;
  assert.deepEqual(pass(core, "dev-pass01", { speed: 10 }).json.passed, [], "too slow to feel it");
  assert.deepEqual(pass(core, "dev-pass01", { east: 14 }).json.passed, [], "14 m to the side");
  assert.deepEqual(pass(core, "dev-pass01").json.passed, [id]);
  assert.deepEqual(pass(core, "dev-pass01").json.passed, [], "one rider counts once per 30 min");
  pass(core, "dev-pass02");
  clock.t += 31 * 60e3; pass(core, "dev-pass01"); pass(core, "dev-pass02");
  clock.t += 31 * 60e3;
  const five = pass(core, "dev-pass01").json;
  assert.deepEqual(five.verified, [], "5 passes but only 2 riders");
  let c = clusters(core)[0];
  assert.equal(c.passes.clean, 5); assert.equal(c.passes.riders, 2); assert.equal(c.status, "fixed_claimed");
  assert.ok(c.confidence < 0.5, "clean passes lower the confidence: " + c.confidence);
  const done = pass(core, "dev-pass03").json;
  assert.deepEqual(done.verified, [id]);
  c = clusters(core)[0];
  assert.equal(c.status, "verified_fixed"); assert.equal(c.fixes, 1); assert.equal(c.priority, 0); assert.equal(c.sla.met, true);
  assert.match(c.timeline.at(-1).what, /6 clean passes by 3 riders/);
  assert.equal(core.hazards.riskEvents().length, 0, "a verified repair leaves the risk map");
  // headings: if bumps were felt going north, riders going south (other carriageway) prove nothing
  const n = off(500), hd = { lat: n.lat, lon: n.lon, heading: 0 };
  for (const d of ["dev-head01", "dev-head02", "dev-head03"]) { clock.t += 60e3; bump(core, d, hd); }
  clock.t += 3600e3;
  const southbound = core.handle("POST", "/api/hazards/passes", {}, { deviceId: "dev-south1", points: [{ lat: n.lat + 0.0002, lon: n.lon, speedKmh: 40 }, { lat: n.lat - 0.0002, lon: n.lon, speedKmh: 40 }] }).json;
  assert.deepEqual(southbound.passed, []);
  const northbound = core.handle("POST", "/api/hazards/passes", {}, { deviceId: "dev-north1", points: [{ lat: n.lat - 0.0002, lon: n.lon, speedKmh: 40 }, { lat: n.lat + 0.0002, lon: n.lon, speedKmh: 40 }] }).json;
  assert.equal(northbound.passed.length, 1);
  // a bump restarts the clean-pass run
  clock.t += 60e3; bump(core, "dev-head04", hd);
  assert.equal(clusters(core, { status: "confirmed" })[0].passes.clean, 0);
  assert.equal(core.handle("POST", "/api/hazards/passes", {}, { points: "nope" }).status, 400);
  assert.equal(core.handle("POST", "/api/hazards/passes", {}, { points: [{ lat: "x" }] }).status, 400);
});

test("hazards: bumps from 2 riders after a fix claim reopen it, and the SLA clock keeps running", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const t0 = clock.t, id = confirmed(core, clock);
  setStatus(core, id, "sent"); clock.t += 2 * 86400e3; setStatus(core, id, "fixed_claimed");
  clock.t += 86400e3;
  assert.equal(bump(core, "dev-again1").json.cluster.status, "fixed_claimed");
  clock.t += 120e3;
  assert.equal(bump(core, "dev-again1").json.cluster.status, "fixed_claimed", "the same rider twice is still one");
  const c = bump(core, "dev-again2").json.cluster;
  assert.equal(c.status, "reopened"); assert.equal(c.failedFixes, 1); assert.equal(c.claimAt, null);
  assert.match(c.timeline.at(-1).what, /did not hold/);
  assert.deepEqual(c.next, ["sent", "acknowledged", "fixed_claimed", "rejected"]);
  clock.t = t0 + 9 * 86400e3;
  const late = clusters(core)[0];
  assert.equal(late.sla.days, 7); assert.equal(late.sla.breached, true); assert.ok(late.sla.overdueDays >= 1.9);
  assert.equal(core.handle("GET", "/api/hazards/clusters").json.kpi.breached, 1);
  assert.ok(late.daysOpen >= 9);
});

test("hazards: speed breakers hit hard at speed are flagged unmarked?; a legal, marked hump can be rejected with a reason", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const hard = off(0, 200), soft = off(0, 600);
  let r;
  for (const d of ["dev-sb0001", "dev-sb0002", "dev-sb0003"]) { clock.t += 60e3; r = bump(core, d, { ...hard, kind: "speed_breaker", severity: "medium", speedKmh: 42, peakG: 2.2 }); }
  assert.equal(r.json.cluster.category, "speed_breaker"); assert.equal(r.json.cluster.status, "confirmed"); assert.equal(r.json.cluster.flags.unmarked, true);
  for (const d of ["dev-sb0004", "dev-sb0005", "dev-sb0006"]) { clock.t += 60e3; r = bump(core, d, { ...soft, kind: "speed_breaker", severity: "low", speedKmh: 18, peakG: 1.2 }); }
  const legal = r.json.cluster;
  assert.equal(legal.flags.unmarked, false); assert.equal(legal.flags.steep, false);
  const ev = core.hazards.riskEvents();
  assert.equal(ev.length, 1, "only the unmarked hump is a risk"); assert.equal(ev[0].kind, "speed_breaker");
  assert.equal(legal.sla, null, "a legal hump has no repair clock"); assert.equal(clusters(core, { kind: "speed_breaker" })[0].sla.days, 7);
  const k = core.handle("GET", "/api/hazards/clusters").json.kpi;
  assert.equal(k.workOrders, 1, "the unmarked hump is a work order, the legal one is not"); assert.equal(k.unmarkedBreakers, 1); assert.equal(k.speedBreakers, 2);
  assert.equal(setStatus(core, legal.id, "rejected").status, 400);
  assert.equal(setStatus(core, legal.id, "rejected", { note: "legal hump, marked and signed as per IRC:99-2018" }).json.status, "rejected");
  for (const d of ["dev-sb0007", "dev-sb0008", "dev-sb0009"]) { clock.t += 60e3; r = bump(core, d, { ...soft, kind: "speed_breaker", severity: "low", speedKmh: 18 }); }
  assert.equal(r.json.cluster.status, "rejected", "riders crossing a legal hump do not reopen it");
  // a rejected pothole that 3 new people keep reporting is reopened
  const p = off(0, 900);
  for (const d of ["dev-rj0001", "dev-rj0002", "dev-rj0003"]) { clock.t += 60e3; r = bump(core, d, p); }
  setStatus(core, r.json.cluster.id, "rejected", { note: "duplicate" });
  for (const d of ["dev-rj0004", "dev-rj0005", "dev-rj0006"]) { clock.t += 60e3; r = bump(core, d, p); }
  assert.equal(r.json.cluster.status, "reopened"); assert.match(r.json.cluster.timeline.at(-1).what, /after it was rejected/);
});

test("hazards: the risk map counts a confirmed hazard once, by severity; one spammer cannot paint it", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const spot = off(0, -3000), key = T.cellKey(spot.lat, spot.lon);
  const score = () => (core.handle("GET", "/api/blackspots").json.cells.find(c => c.key === key) || { score: 0 }).score;
  const before = score();
  const codes = [];
  for (let i = 0; i < LIMITS.hazard + 5; i++) codes.push(bump(core, "dev-spam" + String(i).padStart(2, "0"), spot, "192.0.2.66").status);
  assert.equal(codes.filter(s => s === 201 || s === 200).length, LIMITS.hazard); assert.equal(codes.at(-1), 429);
  assert.equal(score(), before, "20 reports from one address change nothing");
  const c = clusters(core)[0]; assert.equal(c.reports, LIMITS.hazard); assert.equal(c.reporters, 2); assert.equal(c.status, "reported");
  assert.equal(bump(core, "dev-real01", spot, "198.51.100.20").json.cluster.status, "confirmed");
  assert.equal(score(), before + 2, "one confirmed high-severity pothole adds 2 (a crash adds 4)");
  for (let i = 0; i < 5; i++) bump(core, "dev-real0" + (i + 2), spot, "198.51.100." + (30 + i));
  assert.equal(score(), before + 2, "more reports of the same pothole do not add more risk");
  // status changes are rate-limited too
  const id = c.id;
  setStatus(core, id, "sent", {}, "203.0.113.99");
  let last;
  for (let i = 0; i < LIMITS.hzstatus; i++) last = setStatus(core, id, i % 2 ? "acknowledged" : "fixed_claimed", {}, "203.0.113.99").status;
  assert.equal(last, 429);
});

test("hazards: GeoJSON and CSV work-order exports are valid and carry the evidence", () => {
  const clock = { t: 1.8e12 }, { core } = makeHz(clock);
  const scan = core.handle("POST", "/api/hazards", {}, { ...off(), widthCm: 40, lengthCm: 55, depthCm: 8, severity: "high", mode: "depth-model", photo: JPEG, deviceId: "dev-exp001" }).json;
  clock.t += 60e3; bump(core, "dev-exp002");
  const id = scan.cluster.id;
  setStatus(core, id, "sent", { note: '=HYPERLINK("http://evil"), "quoted"' });
  core.handle("POST", "/api/hazards", {}, { lat: 20.0, lon: 85.0, kind: "waterlogging", deviceId: "dev-exp003" });
  const csvR = core.handle("GET", "/api/export/hazards.csv", { base: "https://example.org/fallguard" });
  assert.equal(csvR.type, "text/csv"); assert.match(csvR.headers["Content-Disposition"], /filename=fallguard-hazards\.csv/);
  const rows = parseCsv(csvR.text), head = rows[0];
  for (const f of ["id", "latitude", "longitude", "road", "area_hint", "kind", "severity", "confidence", "distinct_reporters", "first_seen_ist", "days_open", "status", "sla_breached", "photo_links", "map_link"]) assert.ok(head.includes(f), f);
  assert.equal(rows.length, 3); assert.ok(rows.every(r => r.length === head.length), "same column count on every row");
  const row = Object.fromEntries(head.map((k, i) => [k, rows.find(r => r[0] === id)[i]]));
  assert.equal(row.status, "sent"); assert.equal(row.distinct_reporters, "2"); assert.equal(row.max_depth_cm, "8");
  assert.equal(row.photo_links, `https://example.org/fallguard/api/hazards/${scan.id}/photo`);
  assert.match(row.area_hint, /Rasulgarh/); assert.match(row.first_seen_ist, /\+05:30$/);
  assert.ok(row.last_note.startsWith("'="), "a note cannot run as a spreadsheet formula");
  const gj = core.handle("GET", "/api/export/hazards.geojson", { status: "open" });
  assert.equal(gj.type, "application/geo+json");
  const fc = JSON.parse(gj.text);
  assert.equal(fc.type, "FeatureCollection"); assert.equal(fc.features.length, 2);
  const f = fc.features.find(x => x.id === id);
  const cl = clusters(core).find(c => c.id === id);
  assert.equal(f.geometry.type, "Point"); assert.deepEqual(f.geometry.coordinates, [cl.lon, cl.lat], "GeoJSON order: [lon, lat]");
  assert.equal(f.properties.distinct_reporters, 2); assert.equal(f.properties.photo_links, `api/hazards/${scan.id}/photo`);
  assert.equal(JSON.parse(core.handle("GET", "/api/export/hazards.geojson", { status: "verified_fixed" }).text).features.length, 0);
  assert.equal(core.handle("GET", "/api/export/hazards.csv", { status: "bogus" }).status, 400);
  assert.equal(parseCsv(core.handle("GET", "/api/export/hazards.csv", { kind: "speed_breaker" }).text).length, 1, "header only");
});

test("hazards: an old store migrates on load (clusters built, per-report risk events removed)", () => {
  const clock = { t: 1.8e12 }, t = clock.t - 5 * 86400e3, p2 = off(8), far = off(0, 2000);
  const legacy = (id, p, dt, extra = {}) => ({ id, kind: "pothole", lat: p.lat, lon: p.lon, t: t + dt, widthCm: 50, lengthCm: 60, depthCm: 6, severity: "medium", mode: "depth-model", hasPhoto: false, ...extra });
  const db = {
    incidents: [], profiles: {}, photos: { "hz-old00001": JPEG },
    events: [{ lat: BASE.lat, lon: BASE.lon, kind: "pothole", source: "scan", t, severity: "medium" }, { lat: 20.1, lon: 85.6, kind: "crash", source: "app", t }],
    hazards: [legacy("old00004", far, 4e3), legacy("old00003", p2, 3e3), legacy("old00002", off(), 2e3), legacy("old00001", off(), 1e3, { hasPhoto: true })],
  };
  let saves = 0;
  const mk = () => createCore({ hospitals, seedEvents: seed, db, randomBytes: n => crypto.randomBytes(n), save: () => saves++, now: () => clock.t });
  const core = mk();
  assert.equal(saves, 1);
  assert.deepEqual(db.events.map(e => e.kind), ["crash"], "per-report pothole events are replaced by clusters");
  assert.equal(db.hazardClusters.length, 2);
  const c = clusters(core).find(x => x.reports === 3);
  assert.equal(c.reporters, 3); assert.equal(c.status, "confirmed"); assert.equal(c.firstSeen, t + 1e3);
  assert.deepEqual(c.evidence.photos, ["old00001"]);
  assert.deepEqual(core.handle("GET", "/api/hazards").json.hazards.map(h => h.id), ["old00004", "old00003", "old00002", "old00001"]);
  assert.equal(core.handle("GET", "/api/hazards/old00001/photo").status, 200);
  assert.equal(core.hazards.riskEvents().length, 1);
  mk(); assert.equal(saves, 1, "loading again changes nothing"); assert.equal(db.hazardClusters.length, 2);
});

test("hazards: retention: photos 30 days, unconfirmed hazards 90 days, reporter hashes forgotten 90 days after closing", () => {
  const clock = { t: 1.8e12 }, { core, db } = makeHz(clock);
  const scan = core.handle("POST", "/api/hazards", {}, { ...off(), widthCm: 40, depthCm: 5, mode: "depth-model", photo: JPEG, deviceId: "dev-ret001" }).json;
  const lone = bump(core, "dev-ret009", off(0, 3000)).json;
  const id = confirmed(core, clock, ["dev-ret002", "dev-ret003"]);
  assert.equal(id, scan.cluster.id);
  clock.t += 31 * 86400e3; core.purge();
  assert.equal(db.photos["hz-" + scan.id], undefined); assert.deepEqual(clusters(core).find(c => c.id === id).evidence.photos, []);
  assert.equal(core.handle("GET", `/api/hazards/${scan.id}/photo`).status, 404);
  clock.t += 60 * 86400e3; core.purge();
  assert.equal(clusters(core).find(c => c.id === lone.cluster.id), undefined, "nobody confirmed it in 90 days: deleted");
  assert.ok(!db.hazards.some(h => h.id === lone.id));
  setStatus(core, id, "rejected", { note: "resurfaced by the city (inspection)" });
  assert.ok(Object.keys(db.hazardClusters.find(c => c.id === id).rep).length === 3);
  clock.t += 91 * 86400e3; core.purge();
  const kept = db.hazardClusters.find(c => c.id === id);
  assert.deepEqual(kept.rep, {}); assert.equal(kept.nrep, 3, "the count stays, the hashes go");
});

// ---------------- hospital desk: ATMIST handover, activation suggestion, team decision, outcome, metrics ----------------
test("desk: every incident carries an ATMIST handover and an activation suggestion from creation", () => {
  const clock = { t: 1.8e12 }, { core, events } = make(clock);
  const prof = core.handle("POST", "/api/profile", {}, { name: "R", age: "41", blood: "A+", conditions: "on clopidogrel" }).json;
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", riderId: prof.id, t: clock.t, helmet: true,
    detector: { peakG: 5.2, tiltDeg: 80, speedBeforeKmh: 28, score: 0.8, source: "phone" } }).json.incident;
  assert.equal(inc.activation.tier, "standby");
  assert.deepEqual(inc.activation.reasons.map(r => r.id).sort(), ["anticoagulant", "fall"]);
  assert.equal(inc.handover.age.text, "41 years"); assert.match(inc.handover.mechanism.text, /about 28 km\/h.*helmet worn/);
  assert.equal(inc.handover.readyAt, clock.t); assert.ok(inc.handover.short.length <= 300);
  assert.equal(inc.timeline.length, 2, "no extra timeline entry at creation");
  assert.equal(events[0], "incident");
  // a plain SOS with nothing else known: routine, data-limited
  const bare = core.handle("POST", "/api/incidents", {}, { lat: 20.1, lon: 85.6 }).json.incident;
  assert.equal(bare.activation.tier, "routine"); assert.equal(bare.activation.dataLimited, true);
});

test("desk: a bystander report of the same crash is linked and raises the suggestion; far, late or closed ones are not", () => {
  const clock = { t: 1.8e12 }, { core, db, events } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, t: clock.t, detector: { peakG: 6, tiltDeg: 80, speedBeforeKmh: 45, source: "phone" } }).json.incident;
  assert.equal(inc.activation.tier, "standby");
  const far = core.handle("POST", "/api/reports", {}, { lat: 20.31, lon: 85.84, injured: 1, conscious: false }).json;   // ~1.1 km away
  assert.equal(db.incidents.find(i => i.token === far.token).linkedTo, undefined);
  clock.t += 5 * 60e3; events.length = 0;
  const rep = core.handle("POST", "/api/reports", {}, { lat: 20.3008, lon: 85.8402, injured: 2, conscious: false, bleeding: false, firstAid: "kept the rider still" });
  assert.equal(rep.status, 201); assert.equal(rep.json.severity, "critical");
  const repInc = db.incidents.find(i => i.token === rep.json.token);
  assert.equal(repInc.linkedTo, inc.id); assert.deepEqual(inc.linkedReports, [repInc.id]);
  assert.equal(repInc.scene.conscious, false); assert.equal(repInc.scene.firstAid, "kept the rider still");
  assert.equal(inc.scene.injured, 2); assert.equal(inc.activation.tier, "full");
  assert.match(inc.timeline.at(-2).what, /^bystander report \w+ probably of this crash \(\d+ m away\): 2 injured, not awake and talking$/);
  assert.match(inc.timeline.at(-1).what, /^trauma activation suggestion raised to "Full trauma team": Bystander: injured person is not awake and talking$/);
  assert.match(inc.handover.signs.text, /NOT awake and talking/); assert.match(inc.handover.treatment.text, /first aid reported: kept the rider still/);
  assert.equal(inc.handover.readyAt, 1.8e12, "ready time is when the first handover was built");
  assert.deepEqual(events, ["incident", "update", "update"]);
  // a later report (outside 60 min) or one after the alert is closed is not linked
  clock.t += 61 * 60e3;
  const late = core.handle("POST", "/api/reports", {}, { lat: 20.3008, lon: 85.8402, injured: 1 }).json;
  assert.equal(db.incidents.find(i => i.token === late.token).linkedTo, undefined);
});

test("desk: helping bystanders and track updates refresh the handover; activate / stand down / outcome are recorded", () => {
  const clock = { t: 1.8e12 }, { core, events } = make(clock);
  const prof = core.handle("POST", "/api/profile", {}, { name: "R" }).json;
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, riderId: prof.id, t: clock.t }).json.incident;
  const eta0 = inc.handover.eta.min;
  core.handle("POST", `/api/profile/${prof.id}/helping`, {}, {});
  assert.equal(inc.handover.treatment.text, "1 bystander helping on scene");
  clock.t += 60e3;
  core.handle("POST", `/api/track/${inc.token}`, {}, { lat: 20.24, lon: 85.80 });
  assert.equal(inc.handover.eta.from, "last tracked position"); assert.notEqual(inc.handover.eta.min, eta0);
  assert.equal(core.handle("POST", `/api/incidents/${inc.id}/activate`, {}, { decision: "maybe" }).status, 400);
  clock.t += 30e3; events.length = 0;
  const a = core.handle("POST", `/api/incidents/${inc.id}/activate`, {}, { decision: "activate", by: "TTL Dr Rao" });
  assert.equal(a.status, 200); assert.equal(a.json.team.status, "activated"); assert.equal(a.json.team.by, "TTL Dr Rao"); assert.equal(a.json.team.at, clock.t);
  assert.equal(a.json.team.suggested, "routine"); assert.equal(inc.timeline.at(-1).what, "trauma team activated by TTL Dr Rao");
  assert.deepEqual(events, ["update"]);
  clock.t += 60e3;
  core.handle("POST", `/api/incidents/${inc.id}/activate`, {}, { decision: "stand_down", by: "TTL Dr Rao" });
  assert.equal(inc.team.status, "stood_down"); assert.deepEqual(inc.team.history.map(h => h.status), ["activated", "stood_down"]);
  assert.equal(core.handle("POST", "/api/incidents/nope/activate", {}, { decision: "activate" }).status, 404);
  core.handle("POST", `/api/incidents/${inc.id}/ack`, {}, { by: "ED" });
  clock.t += 20 * 60e3;
  core.handle("POST", `/api/incidents/${inc.id}/arrived`, {}, {});
  assert.equal(inc.arrivedAt, clock.t);
  core.handle("POST", `/api/incidents/${inc.id}/close`, {}, { neededTraumaTeam: "no", by: "ED" });
  assert.deepEqual(inc.outcome, { neededTraumaTeam: false, by: "ED", at: clock.t });
  assert.equal(inc.timeline.at(-1).what, "closed; outcome: trauma team was not needed (ED)");
  // close without an outcome keeps the old behaviour
  const other = core.handle("POST", "/api/incidents", {}, { lat: 20.1, lon: 85.6 }).json.incident;
  core.handle("POST", `/api/incidents/${other.id}/close`, {}, {});
  assert.equal(other.outcome, undefined); assert.equal(other.timeline.at(-1).what, "closed");
});

test("desk: the PM-RAHAT police step is recorded in order, only after arrival, and can be undone", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84 }).json.incident, step = s => core.handle("POST", `/api/incidents/${inc.id}/tms`, {}, { step: s, by: "ED" }).status;
  assert.equal(step("raised"), 409); assert.equal(inc.tms, undefined);
  core.handle("POST", `/api/incidents/${inc.id}/arrived`, {}, {});
  assert.equal(step("confirmed"), 409); assert.equal(step("nonsense"), 400);
  assert.equal(step("raised"), 200); assert.equal(inc.tms.at, clock.t); assert.equal(step("raised"), 409);
  assert.equal(step("life_threatening"), 200); assert.equal(inc.tms.lifeThreatening, true);
  assert.equal(step("confirmed"), 200); assert.equal(inc.tms.answer.ok, true); assert.equal(step("not_confirmed"), 409);
  assert.equal(inc.timeline.at(-1).what, "PM-RAHAT: police confirmed the crash on TMS");
  const seen = JSON.stringify(core.handle("GET", `/api/track/${inc.token}`).json); assert.match(seen, /patient arrived/); assert.doesNotMatch(seen, /TMS/, "the public tracking page does not show the paperwork");
  assert.equal(step("undo"), 200); assert.equal(inc.tms.answer, null); assert.equal(step("undo"), 200); assert.equal(inc.tms, null); assert.equal(step("undo"), 409);
});

test("desk: metrics route and the iRAD export use stored incidents only", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const empty = core.handle("GET", "/api/desk/metrics").json;
  assert.equal(empty.incidents, 0); assert.equal(empty.alertToAcceptMin.median, null); assert.equal(empty.triage, null);
  const a = core.handle("POST", "/api/reports", {}, { lat: 20.3, lon: 85.84, injured: 1, conscious: false }).json;
  const inc = core.db.incidents.find(i => i.token === a.token);
  clock.t += 3 * 60e3; core.handle("POST", `/api/incidents/${inc.id}/ack`, {}, { by: "ED" });
  clock.t += 30 * 60e3; core.handle("POST", `/api/incidents/${inc.id}/arrived`, {}, {});
  core.handle("POST", `/api/incidents/${inc.id}/close`, {}, { neededTraumaTeam: true });
  const m = core.handle("GET", "/api/desk/metrics").json;
  assert.equal(m.incidents, 1); assert.deepEqual(m.alertToAcceptMin, { n: 1, median: 3 }); assert.deepEqual(m.preAlertLeadMin, { n: 1, median: 33 });
  assert.deepEqual(m.goldenHour, { n: 1, within: 1, share: 1 }); assert.equal(m.tiers.full, 1);
  assert.deepEqual(m.triage.rules.under, { n: 0, of: 1, rate: 0 }); assert.deepEqual(m.triage.desk.under, { n: 1, of: 1, rate: 1 });
  assert.equal(core.handle("GET", "/api/desk/metrics", { hospital: "no-such-hospital" }).json.incidents, 0);
  assert.equal(core.handle("GET", "/api/desk/metrics", { hospital: inc.hospitalId }).json.incidents, 1);
  const rows = parseCsv(core.handle("GET", "/api/export/irad.csv").text);
  assert.deepEqual(rows[0].slice(13, 16), ["activation_tier_suggested", "trauma_team_decision", "handover_ready_ist"]);
  assert.deepEqual(rows[1].slice(13, 16), ["full", "", "2027-01-15T13:30:00.000+05:30"]);
  assert.deepEqual(rows[0].slice(16, 23), ["reporting_datetime_ist", "injured_reported", "severity_of_injury_suggested", "mode_of_transport", "hospitalization_delay_min", "helmet_use", "helmet_reported_by"]);
  assert.deepEqual(rows[1].slice(21, 23), ["unknown", ""], "no helmet answer: unknown, never guessed");
  assert.deepEqual(rows[0].slice(23), ["Seatbelt/ Helmet", "Source of Information", "Mode of Transport"], "eDAR form wording (CMV Fifth Amendment Rules 2022)");
  assert.deepEqual(rows[1].slice(23), ["Not Known", "Good Samaritan", "108 Ambulance"]);
  assert.ok(rows.every(r => r.length === rows[0].length));
});

test("desk: incidents stored before the handover existed still work (suggestion computed on the fly)", () => {
  const clock = { t: 1.8e12 }, db = { incidents: [{ id: "old00001", t: clock.t, receivedAt: clock.t, lat: 20.3, lon: 85.84, severity: "critical", via: "bystander",
    injured: 1, notes: "unconscious", status: "alerted", acks: [], timeline: [], track: [{ lat: 20.3, lon: 85.84, at: clock.t }], hospitalId: "x" }] };
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t });
  assert.equal(core.handle("GET", "/api/desk/metrics").json.tiers.full, 1);
  assert.match(core.handle("GET", "/api/export/irad.csv").text.split("\n")[1], /,alerted,full,,,/);
  core.handle("POST", "/api/incidents/old00001/ack", {}, { by: "ED" });
  assert.equal(db.incidents[0].activation.tier, "full"); assert.equal(db.incidents[0].handover.format, "ATMIST");
});

test("core: rider 'I'm OK' after an alert is recorded once, never closes the alert, and dies with the link", () => {
  const clock = { t: 1.8e12 }, { core, events } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious" }).json.incident;
  assert.equal(core.handle("POST", "/api/track/not-a-real-token/ok").status, 404);
  const r = core.handle("POST", `/api/track/${inc.token}/ok`, {}, {});
  assert.equal(r.status, 200); assert.equal(r.json.status, "alerted", "the alert stays open for the desk");
  assert.ok(inc.riderOk && inc.riderOk.at === clock.t); assert.ok(events.includes("update"));
  const lines = inc.timeline.length; clock.t += 5000;
  core.handle("POST", `/api/track/${inc.token}/ok`, {}, {});
  assert.equal(inc.timeline.length, lines, "a second tap adds nothing"); assert.equal(inc.riderOk.at, clock.t - 5000);
  assert.ok(core.handle("GET", `/api/track/${inc.token}`).json.riderOk, "the tracking page sees it");
  clock.t += 7 * 3600e3;
  assert.equal(core.handle("POST", `/api/track/${inc.token}/ok`).status, 404, "expired with the tracking link");
});

test("iRAD export: hospitalization delay and reporting time come from the alert", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", injured: 2 }).json.incident;
  clock.t += 25 * 60e3; core.handle("POST", `/api/incidents/${inc.id}/arrived`, {}, {});
  // hospital names can hold commas ("Hi-Tech Medical College and Hospital, Bhubaneswar"): split quoted CSV properly
  const cells = line => { const out = [""]; let q = false;
    for (let k = 0; k < line.length; k++) { const c = line[k];
      if (q) { if (c === '"' && line[k + 1] === '"') { out[out.length - 1] += '"'; k++; } else if (c === '"') q = false; else out[out.length - 1] += c; }
      else if (c === '"') q = true; else if (c === ",") out.push(""); else out[out.length - 1] += c; }
    return out; };
  const csv = core.handle("GET", "/api/export/irad.csv").text.trim().split("\n"), head = cells(csv[0]), row = cells(csv[1]);
  const col = k => row[head.indexOf(k)];
  assert.equal(col("hospitalization_delay_min"), "25.0");
  assert.equal(col("severity_of_injury_suggested"), "grievous (suggested)");
  assert.equal(col("reporting_datetime_ist"), new Date(1.8e12 + 19800e3).toISOString().replace("Z", "+05:30"));
});
