// Helmet use: the rider's one-tap answer at ride start, a bystander's report, the handover and the iRAD-style export.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const { createCore } = require("../lib/core.js");
const H = require("../lib/handover.js"), IR = require("../lib/impact-record.js"), I = require("../lib/i18n.js");
const hospitals = require("../data/hospitals.json").hospitals;

const make = clock => { const db = {}; return { db, core: createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t }) }; };
const parseCsv = text => text.trim().split("\n").map(l => { const out = []; let cur = "", q = false;
  for (let k = 0; k < l.length; k++) { const c = l[k]; if (q) { if (c === '"' && l[k + 1] === '"') { cur += '"'; k++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c; }
  out.push(cur); return out; });
const iradRow = (core, id) => { const rows = parseCsv(core.handle("GET", "/api/export/irad.csv").text), head = rows[0], row = rows.find(r => r[0] === id);
  return { use: row[head.indexOf("helmet_use")], by: row[head.indexOf("helmet_reported_by")] }; };

const T0 = Date.UTC(2026, 11, 12, 8, 30);
const inc = (over = {}) => ({ id: "abc12345", t: T0, receivedAt: T0, lat: 20.3, lon: 85.84, severity: "serious", via: "app", status: "alerted", acks: [], timeline: [],
  track: [{ lat: 20.3, lon: 85.84, at: T0 }], hospitalName: "AIIMS Bhubaneswar", etaMin: 14, plan: "direct",
  detector: { peakG: 6.3, tiltDeg: 85, speedBeforeKmh: 45, score: 0.9, source: "phone" }, ...over });

test("helmet handover: says who reported it, stays unknown when nobody did, never changes the tier", () => {
  const cases = [
    [{}, "helmet unknown", null],
    [{ helmet: true, helmetBy: "rider" }, "helmet worn (per rider)", "helmet(rider)"],
    [{ helmet: false, helmetBy: "bystander" }, "no helmet (per bystander)", "no helmet(bystander)"],
    [{ helmet: true }, "helmet worn", "helmet"],   // stored before the source was kept
    [{ helmet: true, helmetBy: "rider", helmetDisputed: { by: "bystander", helmet: false } }, "helmet unclear: rider says helmet worn, bystander says no helmet", "helmet?(rider yes,bystander no)"],
  ];
  const tier = H.activate(inc()).tier;
  for (const [over, text, short] of cases) {
    const h = H.build(inc(over), { now: T0 + 60e3 });
    assert.match(h.mechanism.text, new RegExp(text.replace(/[()?]/g, "\\$&") + ", detected by rider's phone$"), text);
    assert.equal(h.mechanism.helmetText, text);
    assert.match(h.sbar.assessment.find(a => a.label === "Exposure").finding, new RegExp("^" + text.replace(/[()?]/g, "\\$&") + ";"));
    if (short) assert.ok(h.short.includes(" " + short + " "), `short has ${short}: ${h.short}`);
    else assert.ok(!/helmet/.test(h.short), "unknown helmet adds nothing to the short text");
    assert.ok(h.short.length <= H.RULES.shortMaxChars);
    assert.match(h.speak, /helmet (worn|unknown|unclear)|no helmet/);
    assert.equal(H.activate(inc(over)).tier, tier, "helmet use is not a field-triage criterion");
  }
  // a stored value that is not a boolean, or a source we do not know, is not shown as a fact
  assert.equal(H.build(inc({ helmet: "yes", helmetBy: "rider" })).mechanism.helmetText, "helmet unknown");
  assert.equal(H.build(inc({ helmet: false, helmetBy: "insurer" })).mechanism.helmetText, "no helmet");
});

test("helmet handover: the 300-character text still fits with a disputed helmet and a long profile", () => {
  const h = H.build(inc({ helmet: true, helmetBy: "rider", helmetDisputed: { by: "bystander", helmet: false }, blood: "AB+", bystanders: 3,
    patient: { age: "34", conditions: "x".repeat(200) }, scene: { injured: 3, conscious: false, bleeding: true, firstAid: "pressure on the leg" }, hospitalName: "Y".repeat(120) }), { now: T0 });
  assert.ok(h.short.length <= 300, h.short.length);
  assert.ok(h.short.includes("helmet?(rider yes,bystander no)"), h.short);
});

test("helmet API: the rider's SOS sets it (by rider), only a JSON boolean counts, the iRAD export carries it", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const yes = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", helmet: true }).json.incident;
  assert.equal(yes.helmet, true); assert.equal(yes.helmetBy, "rider");
  assert.match(yes.handover.mechanism.text, /helmet worn \(per rider\)/);
  assert.deepEqual(iradRow(core, yes.id), { use: "worn", by: "rider" });
  const no = core.handle("POST", "/api/incidents", {}, { lat: 20.1, lon: 85.6, helmet: false }).json.incident;
  assert.deepEqual(iradRow(core, no.id), { use: "not_worn", by: "rider" });
  for (const bad of ["true", "yes", 1, 0, null, {}, ["x"]]) {
    clock.t += 1000;
    const i = core.handle("POST", "/api/incidents", {}, { lat: 19.8, lon: 85.8, helmet: bad }).json.incident;
    assert.equal(i.helmet, undefined, JSON.stringify(bad)); assert.equal(i.helmetBy, undefined);
    assert.match(i.handover.mechanism.text, /helmet unknown/);
    assert.deepEqual(iradRow(core, i.id), { use: "unknown", by: "" });
  }
});

test("helmet API: a bystander report sets it (by bystander); can't tell stays unknown", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const a = core.handle("POST", "/api/reports", {}, { lat: 20.3, lon: 85.84, injured: 1, helmet: false }).json;
  const ia = db.incidents.find(i => i.token === a.token);
  assert.equal(ia.helmet, false); assert.equal(ia.helmetBy, "bystander");
  assert.match(ia.handover.mechanism.text, /no helmet \(per bystander\), reported by a bystander$/);
  clock.t += 2 * 3600e3;
  const b = core.handle("POST", "/api/reports", {}, { lat: 19.5, lon: 85.1, injured: 1, helmet: null }).json;
  const ib = db.incidents.find(i => i.token === b.token);
  assert.equal(ib.helmet, undefined); assert.deepEqual(iradRow(core, ib.id), { use: "unknown", by: "" });
});

test("helmet API: a bystander report of the rider's crash fills an unknown helmet, and a disagreement is kept beside it", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  // rider gave no answer: the bystander's fills it
  const r1 = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, riderId: "rider00001", t: clock.t }).json.incident;
  clock.t += 60e3; core.handle("POST", "/api/reports", {}, { lat: 20.3005, lon: 85.8403, injured: 1, helmet: true });
  assert.equal(r1.helmet, true); assert.equal(r1.helmetBy, "bystander");
  assert.ok(r1.timeline.some(e => /bystander report .*helmet on/.test(e.what)));
  // rider said helmet on; a bystander says no helmet: both are shown, nothing is overwritten
  clock.t += 3 * 3600e3;
  const r2 = core.handle("POST", "/api/incidents", {}, { lat: 20.2, lon: 85.7, riderId: "rider00002", t: clock.t, helmet: true }).json.incident;
  clock.t += 60e3; core.handle("POST", "/api/reports", {}, { lat: 20.2003, lon: 85.7002, injured: 1, helmet: false });
  assert.equal(r2.helmet, true); assert.equal(r2.helmetBy, "rider"); assert.equal(r2.helmetDisputed.by, "bystander"); assert.equal(r2.helmetDisputed.helmet, false);
  assert.match(r2.handover.mechanism.text, /helmet unclear: rider says helmet worn, bystander says no helmet/);
  assert.ok(r2.timeline.some(e => /no helmet \(the rider said helmet on\)/.test(e.what)));
  assert.deepEqual(iradRow(core, r2.id), { use: "disputed", by: "rider+bystander" });
  // the same answer again changes nothing
  clock.t += 30e3; core.handle("POST", "/api/reports", {}, { lat: 20.2003, lon: 85.7002, injured: 1, helmet: false });
  assert.equal(r2.helmetDisputed.at, clock.t - 30e3);
  assert.equal(db.incidents.filter(i => i.via !== "bystander").length, 2);
});

test("helmet impact record: the phone's record carries only true/false, and the alert raised from it says helmet (per rider)", () => {
  assert.equal(IR.body({ lat: 20.3, lon: 85.84, helmet: true }).helmet, true);
  assert.equal(IR.body({ lat: 20.3, lon: 85.84, helmet: false }).helmet, false);
  for (const v of [undefined, null, "true", 1]) assert.ok(!("helmet" in IR.body({ lat: 20.3, lon: 85.84, helmet: v })), String(v));
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/provisional", {}, { lat: 20.3, lon: 85.84, peakG: 9, helmet: false }).json;
  assert.equal(db.provisional[0].helmet, false);
  const odd = core.handle("POST", "/api/provisional", {}, { lat: 20.0, lon: 85.0, helmet: "no" }).json;
  assert.equal(db.provisional.find(p => p.id === odd.id).helmet, undefined);
  clock.t += 31e3; core.tick();
  const silent = db.incidents.find(i => i.silent && i.silent.provisionalId === r.id);
  assert.equal(silent.helmet, false); assert.equal(silent.helmetBy, "rider");
  assert.match(silent.handover.short, / no helmet\(rider\) /);
});

test("helmet: the rider's later SOS adds it to an alert raised without it (silent phone, or a duplicate)", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/provisional", {}, { lat: 20.3, lon: 85.84, peakG: 9 }).json;
  clock.t += 31e3; core.tick();
  const silent = db.incidents[0]; assert.equal(silent.helmet, undefined);
  const m = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, t: clock.t - 31e3, provisional: { id: r.id, key: r.key }, helmet: true }).json;
  assert.ok(m.merged); assert.equal(silent.helmet, true); assert.equal(silent.helmetBy, "rider");
  // duplicate SOS of the same rider within 2 minutes (app, then SMS or crash unit)
  clock.t += 3 * 3600e3;
  const first = core.handle("POST", "/api/incidents", {}, { lat: 20.1, lon: 85.6, riderId: "rider00003", t: clock.t, via: "device" }).json.incident;
  const dup = core.handle("POST", "/api/incidents", {}, { lat: 20.1, lon: 85.6, riderId: "rider00003", t: clock.t + 5e3, helmet: false }).json;
  assert.ok(dup.duplicate); assert.equal(first.helmet, false); assert.match(first.handover.mechanism.text, /no helmet \(per rider\)/);
});

test("helmet text: every new string is in all six languages", () => {
  for (const k of ["ride.helmetQ", "ride.helmetYes", "ride.helmetNo", "ride.helmetNote", "rep.helmet", "rep.helmetDk"])
    for (const l of Object.keys(I.LANGS)) assert.ok(I.STRINGS[l][k] && I.STRINGS[l][k].trim(), `${l} ${k}`);
  assert.notEqual(I.t("hi", "rep.helmet"), I.t("en", "rep.helmet"));
});
