const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const { createCore } = require("../lib/core.js");
const RQ = require("../lib/requests.js"), BB = require("../lib/blackbox.js");
const hospitals = require("../data/hospitals.json").hospitals;

const SITE = { lat: 20.2997, lon: 85.8626 };   // NH-16, Rasulgarh, Bhubaneswar
function make(clock, opts = {}) {
  const db = opts.db || {}, events = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push({ type, d }), now: () => clock.t, requests: opts.requests });
  const sos = (extra = {}) => core.handle("POST", "/api/incidents", {}, { ...SITE, severity: "critical", t: clock.t, ...extra }).json.incident;
  const answer = (inc, hospitalId, body) => core.handle("POST", `/api/incidents/${inc.id}/respond`, {}, { hospitalId, ...body });
  return { core, db, events, sos, answer };
}
const states = inc => inc.requests.map(r => `${r.hospitalId}:${r.state}`);

test("requests: a new alert asks the primary and 2 backups, each with a 90 s deadline, in one timeline line", () => {
  const clock = { t: 1.8e12 }, { sos } = make(clock);
  const inc = sos();
  assert.equal(inc.requests.length, 3);
  assert.deepEqual(inc.requests.map(r => r.role), ["primary", "backup", "backup"]);
  assert.equal(inc.requests[0].hospitalId, inc.hospitalId, "the primary is the triage target");
  assert.ok(inc.requests.every(r => r.state === "pending" && r.deadline === clock.t + 90e3 && r.sentAt === clock.t));
  assert.equal(inc.dispatch.state, "asking"); assert.equal(inc.dispatch.primaryId, inc.hospitalId);
  assert.equal(inc.timeline.length, 2);
  assert.match(inc.timeline[1].what, /^alert received via app; request sent to .+ and 2 backups \(.+ and .+\), answer within 90 s$/);
  // fan-out and deadline are data
  const { sos: sos2 } = make(clock, { requests: { fanout: 2, deadlineMs: 30e3 } });
  const i2 = sos2({ riderId: "other" });
  assert.equal(i2.requests.length, 2); assert.equal(i2.requests[0].deadline, clock.t + 30e3);
});

test("requests: the first accept wins, others are told covered elsewhere and cannot accept; a backup accept switches the destination and ETA", () => {
  const clock = { t: 1.8e12 }, { sos, answer, events, core } = make(clock);
  const inc = sos(), [p, b1, b2] = inc.requests.map(r => r.hospitalId), primaryName = inc.hospitalName;
  clock.t += 40e3; events.length = 0;
  const a = answer(inc, b1, { decision: "accept", traumaBay: true, icuBed: "yes", note: "OT 2 ready", by: "ED registrar" });
  assert.equal(a.status, 200);
  assert.deepEqual(states(inc), [`${p}:covered`, `${b1}:accepted`, `${b2}:covered`]);
  assert.equal(inc.status, "accepted"); assert.equal(inc.dispatch.state, "confirmed"); assert.equal(inc.dispatch.confirmedId, b1);
  assert.equal(inc.hospitalId, b1, "destination switched to the hospital that accepted");
  const h = hospitals.find(x => x.id === b1), RT = require("../lib/triage.js");
  assert.equal(inc.etaMin, RT.etaMin(RT.haversineKm(SITE, h)));
  assert.deepEqual(inc.requests[1].resources, { traumaBay: true, icuBed: true, blood: null });
  assert.match(inc.timeline.at(-2).what, new RegExp(`^accepted by ${h.name} \\(ED registrar\\): trauma bay ready, ICU bed; OT 2 ready; .+ told: covered elsewhere$`));
  assert.equal(inc.timeline.at(-1).what, `destination changed from ${primaryName} to ${h.name}, about ${inc.etaMin} min (estimate)`);
  assert.equal(inc.handover.eta.hospitalName, h.name, "the handover follows the new destination");
  assert.deepEqual(inc.acks.map(x => x.hospitalId), [b1]);
  assert.deepEqual(events.map(e => e.type), ["update"]);
  // the primary answers late: refused, and recorded
  const late = answer(inc, p, { decision: "accept" });
  assert.equal(late.status, 409); assert.equal(late.json.error, "covered elsewhere"); assert.equal(late.json.confirmed, h.name);
  assert.match(inc.timeline.at(-1).what, /answered accept after the patient was covered by/);
  assert.equal(answer(inc, b1, { decision: "accept" }).status, 409, "already accepted");
  assert.equal(answer(inc, "no-such", { decision: "accept" }).status, 404);
  // nothing escalates once confirmed
  clock.t += 10 * 60e3; assert.deepEqual(core.tick(), []);
  // tracking page: rider-safe view
  const tr = core.handle("GET", `/api/track/${inc.token}`).json;
  assert.equal(tr.requests.state, "confirmed"); assert.equal(tr.requests.confirmed.name, h.name); assert.equal(tr.requests.confirmed.phone, null);
  assert.equal(tr.requests.hospitals.length, 3); assert.equal(tr.requests.hospitals[0].text, "covered elsewhere");
});

test("requests: accept by the primary keeps the destination", () => {
  const clock = { t: 1.8e12 }, { sos, answer } = make(clock);
  const inc = sos(), hid = inc.hospitalId, eta = inc.etaMin;
  clock.t += 20e3;
  assert.equal(answer(inc, hid, { decision: "accept" }).status, 200);
  assert.equal(inc.hospitalId, hid); assert.equal(inc.etaMin, eta); assert.equal(inc.timeline.at(-1).what.split(":")[0].startsWith("accepted by"), true);
  assert.ok(!inc.timeline.some(e => /destination changed/.test(e.what)));
});

test("requests: decline needs a reason from the list; all declining escalates at once to the next 2", () => {
  const clock = { t: 1.8e12 }, { sos, answer } = make(clock);
  const inc = sos(), [p, b1, b2] = inc.requests.map(r => r.hospitalId);
  assert.equal(answer(inc, p, { decision: "decline" }).status, 400);
  assert.equal(answer(inc, p, { decision: "decline", reason: "busy" }).status, 400);
  assert.equal(answer(inc, p, { decision: "decline", reason: "other" }).status, 400, "other needs a note");
  assert.equal(answer(inc, p, { decision: "maybe" }).status, 400);
  clock.t += 10e3; assert.equal(answer(inc, p, { decision: "decline", reason: "no_icu_bed" }).status, 200);
  assert.match(inc.timeline.at(-1).what, /declined: no ICU bed$/);
  assert.equal(answer(inc, p, { decision: "decline", reason: "no_icu_bed" }).status, 409, "already declined");
  assert.equal(inc.requests.length, 3, "backups still open: no escalation yet");
  answer(inc, b1, { decision: "decline", reason: "no_surgeon" });
  clock.t += 5e3; answer(inc, b2, { decision: "decline", reason: "other", note: "CT down" });
  assert.equal(inc.requests.length, 5);
  assert.deepEqual(inc.requests.slice(3).map(r => [r.role, r.round, r.state, r.deadline]), [["escalation", 1, "pending", clock.t + 90e3], ["escalation", 1, "pending", clock.t + 90e3]]);
  assert.equal(inc.dispatch.escalations, 1);
  assert.match(inc.timeline.at(-1).what, /^request escalated to .+ and .+, answer within 90 s$/);
  assert.match(inc.timeline.at(-2).what, /declined: other reason \(CT down\)$/);
  // a hospital that declined may change its mind while nobody else has accepted
  assert.equal(answer(inc, b1, { decision: "accept" }).status, 200);
  assert.equal(inc.hospitalId, b1); assert.deepEqual(inc.requests.slice(3).map(r => r.state), ["covered", "covered"]);
});

test("requests: no answer by the deadline escalates; an expired hospital can still accept until another does", () => {
  const clock = { t: 1.8e12 }, { sos, answer, core, events } = make(clock);
  const inc = sos(), first = inc.requests.map(r => r.hospitalId);
  clock.t += 89e3; assert.deepEqual(core.tick(), [], "nothing before the deadline");
  clock.t += 1e3; events.length = 0;
  assert.deepEqual(core.tick().map(i => i.id), [inc.id]);
  assert.deepEqual(events.map(e => e.type), ["update"]);
  assert.deepEqual(inc.requests.slice(0, 3).map(r => r.state), ["expired", "expired", "expired"]);
  assert.equal(inc.requests.length, 5);
  assert.match(inc.timeline.at(-2).what, /^no answer from .+ within 90 s$/);
  assert.match(inc.timeline.at(-1).what, /^request escalated to /);
  assert.deepEqual(core.tick(), [], "the same deadline is handled once");
  // the second round also runs out
  clock.t += 90e3; core.tick();
  assert.equal(inc.requests.length, 7); assert.equal(inc.dispatch.escalations, 2);
  // the primary answers late: still welcome, nobody has accepted
  clock.t += 10e3;
  const r = answer(inc, first[0], { decision: "accept" });
  assert.equal(r.status, 200); assert.equal(inc.requests[0].late, true);
  assert.match(inc.timeline.at(-1).what, /after its deadline/);
  assert.deepEqual(inc.requests.slice(5).map(x => x.state), ["covered", "covered"]);
  const m = core.handle("GET", "/api/desk/metrics").json.requests;
  assert.equal(m.escalations, 2); assert.equal(m.escalatedAlerts, 1); assert.equal(m.firstAcceptSec.median, 190, "crash alert to the late accept: 90 + 90 + 10 s");
  assert.equal(m.requests.noAnswer, 5, "3 + 2 missed their deadline (one answered later)");
});

test("requests: when the list runs out the rider and family see 'no hospital confirmed'", () => {
  const clock = { t: 1.8e12 }, { sos, answer, core } = make(clock, { requests: { maxEtaMin: 10 } });
  const inc = sos();
  assert.equal(inc.dispatch.order.length, 2, "only hospitals within 10 min are asked (Hi-Tech, Apollo; AMRI was merged into Manipal, 18 min away)");
  for (const r of inc.requests) answer(inc, r.hospitalId, { decision: "decline", reason: "no_trauma_bay" });
  assert.equal(inc.dispatch.state, "exhausted"); assert.equal(inc.status, "alerted");
  assert.equal(inc.timeline.at(-1).what, "no hospital confirmed: every hospital asked declined or did not answer; call 108 / 112");
  const tr = core.handle("GET", `/api/track/${inc.token}`).json.requests;
  assert.equal(tr.state, "exhausted"); assert.equal(tr.confirmed, null);
  assert.match(RQ.panel(tr), /No hospital has confirmed yet/); assert.match(RQ.panel(tr), /tel:112/);
  assert.equal(core.handle("GET", "/api/desk/metrics").json.requests.noHospitalConfirmed, 1);
  // deadlines: a timeout also ends in the same flag
  const c2 = { t: 1.8e12 }, x = make(c2, { requests: { maxEtaMin: 10 } });
  const i2 = x.sos(); c2.t += 90e3; x.core.tick();
  assert.equal(i2.dispatch.state, "exhausted");
});

test("requests: a diverting hospital is skipped; status is validated and expires after 12 h", () => {
  const clock = { t: 1.8e12 }, { core, sos } = make(clock);
  const base = sos({ riderId: "r0" }), top = base.hospitalId;
  core.handle("POST", `/api/incidents/${base.id}/close`, {}, {});
  assert.equal(core.handle("POST", "/api/hospitals/nope/status", {}, { mode: "diverting" }).status, 404);
  assert.equal(core.handle("POST", `/api/hospitals/${top}/status`, {}, { mode: "closed" }).status, 400);
  const st = core.handle("POST", `/api/hospitals/${top}/status`, {}, { mode: "diverting", traumaBay: false, icuBeds: "0", blood: ["O+", "Z"], note: "CT down", by: "Night CMO" });
  assert.equal(st.status, 200);
  assert.deepEqual(st.json.status, { mode: "diverting", traumaBay: false, icuBeds: 0, blood: ["O+"], note: "CT down", by: "Night CMO", at: clock.t });
  assert.equal(core.handle("GET", "/api/hospitals").json.statuses[top].mode, "diverting");
  clock.t += 5 * 60e3;
  const inc = sos({ riderId: "r1" });
  assert.notEqual(inc.hospitalId, top); assert.ok(!inc.requests.some(r => r.hospitalId === top));
  assert.match(inc.timeline[1].what, /; skipped \(diverting\): /);
  // escalation skips it too, even if it was on the list before it started diverting
  const other = inc.requests[1].hospitalId;
  core.handle("POST", `/api/hospitals/${other}/status`, {}, { mode: "accepting" });
  clock.t += 13 * 3600e3;
  assert.equal(core.handle("GET", "/api/hospitals").json.statuses[top], undefined, "a 12 h old status is ignored");
  const later = sos({ riderId: "r2" });
  assert.equal(later.hospitalId, top);
});

test("requests: the old one-button Accept (/ack) is an accept by the primary", () => {
  const clock = { t: 1.8e12 }, { core, sos, answer } = make(clock);
  const inc = sos(), [p, b1, b2] = inc.requests.map(r => r.hospitalId);
  clock.t += 30e3;
  core.handle("POST", `/api/incidents/${inc.id}/ack`, {}, { by: "ED" });
  assert.equal(inc.status, "accepted"); assert.equal(inc.hospitalId, p);
  assert.deepEqual(states(inc), [`${p}:accepted`, `${b1}:covered`, `${b2}:covered`]);
  assert.match(inc.timeline.at(-1).what, /^accepted by ED; .+ told: covered elsewhere$/);
  assert.equal(answer(inc, b1, { decision: "accept" }).status, 409);
  assert.deepEqual(core.handle("GET", "/api/desk/metrics").json.alertToAcceptMin, { n: 1, median: 0.5 });
  // arrival and close stop any open request; incidents stored before requests existed still take /ack
  const other = sos({ riderId: "r9" });
  core.handle("POST", `/api/incidents/${other.id}/arrived`, {}, {});
  assert.deepEqual(other.requests.map(r => r.state), ["cancelled", "cancelled", "cancelled"]); assert.equal(other.dispatch.state, "ended");
  assert.equal(other.timeline.at(-1).what, "patient arrived at hospital");
  assert.equal(answer(other, other.requests[0].hospitalId, { decision: "accept" }).status, 409);
  const db = { incidents: [{ id: "old00002", t: clock.t, receivedAt: clock.t, lat: 20.3, lon: 85.84, severity: "serious", via: "app", status: "alerted", acks: [], timeline: [], track: [{ lat: 20.3, lon: 85.84, at: clock.t }], hospitalId: "x" }] };
  const old = make(clock, { db });
  assert.equal(old.core.handle("POST", "/api/incidents/old00002/ack", {}, { by: "ED" }).json.status, "accepted");
  assert.equal(old.core.handle("POST", "/api/incidents/old00002/respond", {}, { hospitalId: "x", decision: "accept" }).status, 409);
  assert.deepEqual(old.core.tick(), []);
});

test("requests: a bystander report linked to an alert withdraws its own requests; metrics count declines by reason", () => {
  const clock = { t: 1.8e12 }, { core, db, sos, answer } = make(clock);
  const inc = sos();
  clock.t += 60e3;
  const rep = core.handle("POST", "/api/reports", {}, { lat: SITE.lat + 0.0005, lon: SITE.lon, injured: 1 }).json;
  const ri = db.incidents.find(i => i.token === rep.token);
  assert.equal(ri.linkedTo, inc.id); assert.equal(ri.dispatch.state, "merged"); assert.ok(ri.requests.every(r => r.state === "cancelled"));
  answer(inc, inc.requests[0].hospitalId, { decision: "decline", reason: "no_blood" });
  answer(inc, inc.requests[1].hospitalId, { decision: "decline", reason: "no_blood" });
  clock.t += 15e3; answer(inc, inc.requests[2].hospitalId, { decision: "accept" });
  const m = core.handle("GET", "/api/desk/metrics").json.requests;
  assert.equal(m.alerts, 1, "the merged report is not counted");
  assert.deepEqual(m.declinesByReason, { no_trauma_bay: 0, no_surgeon: 0, no_icu_bed: 0, no_blood: 2, other: 0 });
  assert.equal(m.requests.sent, 3); assert.equal(m.requests.accepted, 1); assert.equal(m.firstAcceptSec.median, 75); assert.equal(m.confirmedByOther, 1);
  assert.equal(m.answerSec.n, 3);
  const mine = core.handle("GET", "/api/desk/metrics", { hospital: inc.requests[0].hospitalId }).json.requests;
  assert.equal(mine.requests.sent, 1); assert.equal(mine.requests.declined, 1); assert.equal(mine.declinesByReason.no_blood, 1);
  const none = RQ.metrics([], null);
  assert.equal(none.firstAcceptSec.median, null); assert.equal(none.alerts, 0);
});

// ---------------- crash black box ----------------
function trace() {   // a synthetic crash through the phone recorder: 10 s riding at 40 km/h, impact, bike on its side
  let wall = 1.8e12;
  const rec = new BB.Recorder({ now: () => wall });
  let t = 0;
  for (; t < 10000; t += 20) { rec.push(t, 0.3, 9.8, 0.5, 40 / 3.6); wall += 20; }
  for (let k = 0; k < 8; k++, t += 20) { rec.push(t, 42, 38, 25, 20 / 3.6); wall += 20; }
  for (; t < 18000; t += 20) { rec.push(t, 9.6, 0.5, 1.2, 0); wall += 20; }
  return { rec, wall: () => wall, setWall: w => { wall = w; } };
}

test("black box: the phone recorder keeps 15 s at 10 rows/s, keeps the impact peak, and freezes for the SOS", () => {
  const { rec, wall, setWall } = trace();
  const s = rec.snapshot();
  assert.equal(s.v, 1); assert.equal(s.hz, 10); assert.equal(s.tEnd, wall() - 20, "wall time of the last sample");
  assert.ok(s.s.length >= 148 && s.s.length <= 151, "about 150 rows: " + s.s.length);
  assert.equal(s.s.at(-1)[0], 0); assert.ok(s.s[0][0] >= -15000);
  const peak = s.s.reduce((a, r) => (r[1] > a[1] ? r : a));
  assert.ok(peak[1] >= 60, "6+ g impact survives downsampling: " + peak[1]);
  assert.equal(s.s.find(r => r[0] < peak[0] - 1000)[2], 40);
  assert.ok(s.s.at(-1)[3] > 60, "phone on its side reads a large tilt: " + s.s.at(-1)[3]);
  assert.equal(s.s[0][3] < 10, true, "upright while riding");
  rec.freeze(); setWall(wall() + 60e3);
  for (let t = 18000; t < 40000; t += 20) rec.push(t, 9.6, 0.5, 1.2, 0);
  assert.deepEqual(rec.snapshot(), s, "the frozen snapshot is what the SOS sends 20 s later");
  rec.unfreeze(); setWall(wall() + 120e3);
  assert.equal(rec.snapshot(), null, "a stale buffer is not sent");
  assert.equal(rec.freeze(), null, "an old buffer is not frozen for a later SOS either");
  assert.equal(new BB.Recorder().snapshot(), null);
});

test("black box: validated, capped and stored with the incident; it fills in the speed before impact", () => {
  const clock = { t: 1.8e12 }, { core, sos } = make(clock);
  const { rec } = trace(), bb = rec.snapshot();
  bb.tEnd = clock.t - 1000;
  const inc = sos({ blackbox: bb });
  assert.equal(inc.blackbox.s.length, bb.s.length); assert.equal(inc.blackbox.speedBeforeKmh, 40);
  assert.ok(inc.blackbox.peakG >= 6); assert.ok(inc.blackbox.impactDt < -6000 && inc.blackbox.impactDt > -9000);
  assert.deepEqual(inc.detector, { peakG: null, tiltDeg: null, speedBeforeKmh: 40, score: null, source: null, speedSource: "blackbox" });
  assert.match(inc.handover.mechanism.text, /about 40 km\/h just before impact \(from the crash black box\)/);
  assert.equal(inc.activation.reasons.some(r => r.id === "speed"), true, "40 km/h > 20 mph");
  // the detector's own speed wins
  const own = sos({ riderId: "d1", blackbox: bb, detector: { peakG: 6.3, speedBeforeKmh: 52, tiltDeg: 85, source: "phone" } });
  assert.equal(own.detector.speedBeforeKmh, 52); assert.equal(own.detector.speedSource, undefined);
  // bad rows are dropped, too many rows are cut to the last 150, junk is refused
  const rows = Array.from({ length: 300 }, (_, k) => [-(299 - k) * 50, 10, 30, 5]);
  rows.push([1, 10, 30, 5], ["x", 1, 1, 1], [-5, 9999, 1, 1], [-5, 10, 1], [-5, 10, -3, null], [-5, 10, null, 200]);
  const c = BB.clean({ v: 1, hz: 20, tEnd: clock.t, s: rows }, clock.t);
  assert.equal(c.s.length, 150); assert.equal(c.dropped, 156); assert.equal(c.s.at(-1)[0], 0); assert.equal(c.s[0][0], -149 * 50);
  assert.equal(c.impactDt, null, "no 2 g row: no impact marked");
  for (const junk of [null, "x", [], { v: 2, hz: 10, tEnd: clock.t, s: [[0, 10, 1, 1]] }, { v: 1, hz: 0, tEnd: clock.t, s: [[0, 10, 1, 1]] },
    { v: 1, hz: 10, tEnd: clock.t + 3600e3, s: [[0, 10, 1, 1]] }, { v: 1, hz: 10, tEnd: clock.t, s: [] }, { v: 1, hz: 10, tEnd: clock.t, s: Array(1001).fill([0, 1, 1, 1]) }])
    assert.equal(BB.clean(junk, clock.t), null, JSON.stringify(junk).slice(0, 60));
  const bad = sos({ riderId: "d2", blackbox: { v: 1, hz: 10, tEnd: "soon", s: [[0, 10, 1, 1]] } });
  assert.equal(bad.blackbox, undefined); assert.equal(bad.detector, null);
  assert.equal(core.handle("GET", `/api/track/${inc.token}`).json.blackbox, undefined, "the family page does not get the sensor trace");
});
