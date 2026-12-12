const test = require("node:test"), assert = require("node:assert"), os = require("os"), path = require("path");
process.env.GHC_STORE = path.join(os.tmpdir(), `ghc-test-${process.pid}.json`);
const { createServer } = require("../server/server.js");
const T = require("../lib/triage.js");

test("API: profile → SOS → hospital accept → SMS fallback → risk", async () => {
  const srv = createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, body) => fetch(base + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    const prof = await j("/api/profile", { name: "Test Rider", blood: "O+", contact: "9999999999" });
    const pub = await j(`/api/profile/${prof.body.id}`);
    assert.equal(pub.body.blood, "O+"); assert.equal(pub.body.contact, undefined, "QR page must not leak the phone number");

    const sos = await j("/api/incidents", { lat: 20.3005, lon: 85.844, severity: "critical", riderId: prof.body.id, t: Date.now() });
    assert.equal(sos.status, 201); assert.ok(sos.body.incident.hospitalName); assert.equal(sos.body.incident.patient.name, "Test Rider");
    const dup = await j("/api/incidents", { lat: 20.3005, lon: 85.844, severity: "critical", riderId: prof.body.id, t: Date.now() });
    assert.equal(dup.body.duplicate, true);

    const ack = await j(`/api/incidents/${sos.body.incident.id}/ack`, { by: "AIIMS" });
    assert.equal(ack.body.status, "accepted");

    const sms = await j("/api/sms-inbound", { from: "+91", body: T.encodeSms({ lat: 20.05, lon: 85.83, t: Date.now(), severity: "serious" }) });
    assert.equal(sms.status, 201); assert.equal(sms.body.incident.via, "sms");
    assert.equal((await j("/api/incidents", { lat: "x" })).status, 400);

    const risk = await j("/api/risk?lat=20.2997&lon=85.8626&speed=70");
    assert.ok(["high", "medium"].includes(risk.body.level)); assert.equal(risk.body.warn, true);
    assert.ok((await j("/api/blackspots")).body.cells.length > 3);

    // live tracking link, bystander, arrival, timeline, export
    const tok = sos.body.incident.token;
    const tr = await j(`/api/track/${tok}`);
    assert.equal(tr.status, 200); assert.equal(tr.body.status, "accepted"); assert.equal(tr.body.riderId, undefined);
    assert.equal((await j("/api/track/notarealtoken1")).status, 404);
    assert.equal((await j(`/api/track/${tok}`, { lat: 20.31, lon: 85.85 })).status, 200);
    const hb = await j(`/api/profile/${prof.body.id}/helping`, {});
    assert.equal(hb.body.linked, true);
    await j(`/api/incidents/${sos.body.incident.id}/arrived`, {});
    const full = (await j(`/api/incidents/${sos.body.incident.id}`)).body;
    assert.equal(full.status, "arrived"); assert.equal(full.bystanders, 1);
    assert.deepEqual(full.timeline.map(e => e.what.split(" ")[0]), ["crash", "alert", "accepted", "a", "patient"]);
    // bystander report: no app, no name; photo stored separately and served as JPEG
    const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
    const rep = await j("/api/reports", { lat: 20.18, lon: 85.64, injured: 2, conscious: false, bleeding: false, photo: jpeg });
    assert.equal(rep.status, 201); assert.equal(rep.body.severity, "critical"); assert.match(rep.body.code, /^[0-9A-F]{6}$/);
    const list = (await j("/api/incidents")).body.incidents;
    const ri = list.find(i => i.token === rep.body.token);
    assert.equal(ri.via, "bystander"); assert.equal(ri.hasPhoto, true); assert.equal(ri.notes, "unconscious"); assert.equal(ri.photo, undefined);
    const img = await fetch(`${base}/api/incidents/${ri.id}/photo`);
    assert.equal(img.headers.get("content-type"), "image/jpeg");
    assert.equal((await j("/api/reports", { lat: 999, lon: 0 })).status, 400);
    assert.equal((await j("/api/reports", { lat: 20, lon: 85, photo: "data:image/png;base64,AAAA" })).body.severity, "serious");
    const crit = await j("/api/reports", { lat: 20.1, lon: 85.6, injured: 5 });
    assert.equal(crit.body.severity, "critical");

    const hz = await j("/api/hazards", { lat: 20.3, lon: 85.84, widthCm: 50, lengthCm: 60, depthCm: 6, severity: "medium", mode: "depth-model" });
    assert.equal(hz.status, 201); assert.equal(hz.body.depthCm, 6);
    assert.equal((await j("/api/hazards")).body.hazards[0].id, hz.body.id);
    assert.equal((await j("/api/hazards", { lat: "no" })).status, 400);

    const csv = await (await fetch(base + "/api/export/irad.csv")).text();
    assert.match(csv.split("\n")[0], /^source_id,datetime_ist,latitude/); assert.ok(csv.includes(sos.body.incident.id));
  } finally { srv.close(); }
});

test("API: crowd-verified hazards over HTTP (clusters, status, passes, live event, exports)", async () => {
  const srv = createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, body) => fetch(base + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}).then(async r => ({ status: r.status, body: await r.json() }));
  const ctl = new AbortController();
  try {
    // a desk listening on the live stream
    const stream = await fetch(base + "/api/stream", { signal: ctl.signal }), reader = stream.body.getReader();
    const heard = (async () => { let s = ""; while (!s.includes("event: hazard")) { const { value, done } = await reader.read(); if (done) break; s += Buffer.from(value).toString(); } return s; })();
    const at = { lat: 20.2601, lon: 85.8228 };
    let r;
    for (const d of ["srv-dev-01", "srv-dev-02", "srv-dev-03"]) r = await j("/api/hazards", { ...at, kind: "pothole", severity: "high", peakG: 2.4, speedKmh: 35, mode: "motion", source: "unit", deviceId: d, t: Date.now() });
    assert.equal(r.status, 201); assert.equal(r.body.source, "unit"); assert.equal(r.body.cluster.status, "confirmed"); assert.equal(r.body.cluster.reporters, 3);
    assert.match(await heard, /event: hazard\ndata: \{"id":"HZ-/);
    const id = r.body.cluster.id;
    const list = await j("/api/hazards/clusters?status=confirmed&kind=pothole&minConfidence=0.5&bbox=85.8,20.2,85.9,20.3");
    assert.equal(list.status, 200); assert.ok(list.body.clusters.some(c => c.id === id)); assert.equal(list.body.rules.radiusM, 15);
    assert.equal((await j("/api/hazards/clusters?bbox=oops")).status, 400);
    assert.equal((await j(`/api/hazards/clusters/${id}/status`, { status: "sent", by: "PWD division" })).body.status, "sent");
    assert.equal((await j(`/api/hazards/clusters/${id}/status`, { status: "verified_fixed" })).status, 409);
    const ps = await j("/api/hazards/passes", { deviceId: "srv-pass-01", points: [{ lat: at.lat - 0.0002, lon: at.lon, speedKmh: 30 }, { lat: at.lat + 0.0002, lon: at.lon, speedKmh: 30 }] });
    assert.equal(ps.status, 200); assert.equal(ps.body.ok, true);
    const gj = await fetch(base + "/api/export/hazards.geojson");
    assert.equal(gj.headers.get("content-type"), "application/geo+json"); assert.match(gj.headers.get("content-disposition"), /attachment/);
    assert.ok(JSON.parse(await gj.text()).features.some(f => f.id === id && f.properties.status === "sent"));
    const csv = await fetch(base + "/api/export/hazards.csv?status=open");
    assert.equal(csv.headers.get("content-type"), "text/csv"); assert.match((await csv.text()).split("\n")[0], /^id,status,kind/);
  } finally { ctl.abort(); srv.close(); }
});

test("API: hospital desk over HTTP (handover on the live event, activate, outcome on close, metrics)", async () => {
  const srv = createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, body) => fetch(base + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}).then(async r => ({ status: r.status, body: await r.json() }));
  const ctl = new AbortController();
  try {
    const stream = await fetch(base + "/api/stream", { signal: ctl.signal }), reader = stream.body.getReader();
    const heard = (async () => { let s = ""; while (!s.includes("event: incident")) { const { value, done } = await reader.read(); if (done) break; s += Buffer.from(value).toString(); } return s; })();
    const sos = await j("/api/incidents", { lat: 19.9, lon: 85.1, severity: "serious", t: Date.now(), detector: { peakG: 7, tiltDeg: 88, speedBeforeKmh: 52, source: "phone" } });
    assert.equal(sos.status, 201); assert.equal(sos.body.incident.activation.tier, "standby");
    const ev = JSON.parse((await heard).split("event: incident\ndata: ")[1].split("\n")[0]);
    assert.equal(ev.handover.format, "ATMIST"); assert.equal(ev.activation.tier, "standby");
    const id = sos.body.incident.id;
    assert.equal((await j(`/api/incidents/${id}/activate`, { decision: "launch" })).status, 400);
    const act = await j(`/api/incidents/${id}/activate`, { decision: "activate", by: "Trauma desk" });
    assert.equal(act.status, 200); assert.equal(act.body.team.status, "activated");
    await j(`/api/incidents/${id}/ack`, { by: "Trauma desk" });
    await j(`/api/incidents/${id}/arrived`, {});
    const closed = await j(`/api/incidents/${id}/close`, { neededTraumaTeam: "yes", by: "Trauma desk" });
    assert.equal(closed.body.outcome.neededTraumaTeam, true);
    const m = await j(`/api/desk/metrics?hospital=${encodeURIComponent(sos.body.incident.hospitalId)}`);
    assert.equal(m.status, 200); assert.ok(m.body.incidents >= 1); assert.ok(m.body.outcomes >= 1); assert.ok(m.body.decisions.activated >= 1);
    assert.ok(m.body.alertToAcceptMin.n >= 1 && m.body.preAlertLeadMin.n >= 1 && m.body.goldenHour.n >= 1);
  } finally { ctl.abort(); srv.close(); }
});

test("API: nearby-hospital requests over HTTP (status, respond, live update, tracking view, black box)", async () => {
  const srv = createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, body) => fetch(base + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}).then(async r => ({ status: r.status, body: await r.json() }));
  const ctl = new AbortController();
  try {
    const hs = await j("/api/hospitals");
    assert.ok(hs.body.hospitals.length > 3); assert.equal(hs.body.requestRules.deadlineMs, 90000);
    const bb = { v: 1, hz: 10, tEnd: Date.now(), s: Array.from({ length: 150 }, (_, k) => [(k - 149) * 100, k === 100 ? 65 : 10, k < 100 ? 48 : 0, k < 100 ? 3 : 85]) };
    const sos = await j("/api/incidents", { lat: 20.35, lon: 85.82, severity: "serious", t: Date.now(), blackbox: bb });
    const inc = sos.body.incident;
    assert.equal(inc.requests.length, 3); assert.equal(inc.blackbox.speedBeforeKmh, 48); assert.equal(inc.detector.speedSource, "blackbox");
    const stream = await fetch(base + "/api/stream", { signal: ctl.signal }), reader = stream.body.getReader();
    const heard = (async () => { let s = ""; while (!s.includes("event: update")) { const { value, done } = await reader.read(); if (done) break; s += Buffer.from(value).toString(); } return s; })();
    const backup = inc.requests[2].hospitalId;
    assert.equal((await j(`/api/incidents/${inc.id}/respond`, { hospitalId: backup, decision: "decline" })).status, 400);
    const acc = await j(`/api/incidents/${inc.id}/respond`, { hospitalId: backup, decision: "accept", blood: true, by: "Casualty" });
    assert.equal(acc.status, 200); assert.equal(acc.body.hospitalId, backup); assert.equal(acc.body.dispatch.state, "confirmed");
    assert.match(await heard, /event: update\ndata: \{"id":"/);
    const tr = await j(`/api/track/${inc.token}`);
    assert.equal(tr.body.requests.confirmed.name, acc.body.hospitalName); assert.equal(tr.body.hospitalName, acc.body.hospitalName);
    const st = await j(`/api/hospitals/${inc.requests[0].hospitalId}/status`, { mode: "diverting", icuBeds: 0 });
    assert.equal(st.status, 200); assert.equal(st.body.status.mode, "diverting");
    assert.equal((await j("/api/hospitals")).body.statuses[inc.requests[0].hospitalId].mode, "diverting");
    await j(`/api/hospitals/${inc.requests[0].hospitalId}/status`, { mode: "accepting" });
    const m = await j(`/api/desk/metrics?hospital=${backup}`);
    assert.ok(m.body.requests.requests.accepted >= 1);
  } finally { ctl.abort(); srv.close(); }
});
