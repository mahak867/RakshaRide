// eDAR (formerly iRAD) export columns in the statutory form wording, the ERSS 112 push PROPOSAL, and the rider's 112 fallback.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const { createCore } = require("../lib/core.js");
const ED = require("../lib/edar.js"), X = require("../lib/erss.js"), C = require("../lib/call112.js"), F = require("../lib/firstaid.js"), I = require("../lib/i18n.js");
const hospitals = require("../data/hospitals.json").hospitals;

const parseCsv = text => text.trim().split("\n").map(l => { const out = []; let cur = "", q = false;
  for (let k = 0; k < l.length; k++) { const c = l[k]; if (q) { if (c === '"' && l[k + 1] === '"') { cur += '"'; k++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c; }
  out.push(cur); return out; });
const make = (clock, opts = {}) => { const db = {}; return { db, core: createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t, ...opts }) }; };
const T0 = Date.UTC(2026, 11, 17, 6, 0);

test("eDAR form columns: Seatbelt/ Helmet, Source of Information, Mode of Transport", () => {
  assert.deepEqual(ED.HEADERS, ["Seatbelt/ Helmet", "Source of Information", "Mode of Transport"]);
  assert.equal(ED.seatbeltHelmet("worn"), "Yes"); assert.equal(ED.seatbeltHelmet("not_worn"), "No");
  assert.equal(ED.seatbeltHelmet("disputed"), "Not Known"); assert.equal(ED.seatbeltHelmet("unknown"), "Not Known");
  for (const v of ["worn", "not_worn", "disputed", "unknown", undefined]) assert.ok(ED.SEATBELT_HELMET.includes(ED.seatbeltHelmet(v)), "only the form's options");
  assert.equal(ED.sourceOfInformation("bystander"), "Good Samaritan");
  for (const via of [undefined, "device", "sms", "provisional"]) assert.match(ED.sourceOfInformation(via), /not checked against the form/);
  const amb = { unitId: "SIM-108-01" };
  assert.equal(ED.modeOfTransport({ ambulance: amb, arrivedAt: T0 }), "108 Ambulance");
  assert.equal(ED.modeOfTransport({ ambulance: amb }), "", "not yet at hospital: not known how the patient got there");
  assert.equal(ED.modeOfTransport({ ambulance: { ...amb, releasedAt: T0 }, arrivedAt: T0 }), "", "a released unit carried nobody");
  assert.equal(ED.modeOfTransport({ ambulance: { unitId: null }, arrivedAt: T0 }), "", "no free unit");
  assert.equal(ED.modeOfTransport({ arrivedAt: T0 }), "");
  assert.match(ED.RULES_URL, /^https:\/\/morth\.gov\.in\/.*GSR%20164\(E\)/);
});

test("eDAR export: new address with the old one kept as an alias; form columns filled from the alert", () => {
  const clock = { t: T0 }, { core } = make(clock);
  const a = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", helmet: true, t: clock.t }).json.incident;
  clock.t += 60e3;
  const r = core.handle("POST", "/api/reports", {}, { lat: 20.36, lon: 85.9, injured: 2, conscious: false, helmet: false }).json;
  clock.t += 20 * 60e3; core.handle("POST", `/api/incidents/${a.id}/arrived`, {}, {});
  const edar = core.handle("GET", "/api/export/edar.csv"), irad = core.handle("GET", "/api/export/irad.csv");
  assert.equal(edar.status, 200); assert.equal(edar.type, "text/csv");
  assert.match(edar.headers["Content-Disposition"], /raksharide-edar-export\.csv/);
  assert.equal(irad.text, edar.text, "old irad.csv address still works and gives the same file");
  const rows = parseCsv(edar.text), head = rows[0], col = (row, k) => row[head.indexOf(k)];
  for (const k of [...ED.HEADERS, "helmet_use", "helmet_reported_by", "mode_of_transport"]) assert.ok(head.includes(k), k);
  assert.ok(rows.every(rw => rw.length === head.length), "every row (alerts and near-misses) has every column");
  const ra = rows.find(rw => rw[0] === a.id), rb = rows.slice(1).find(rw => rw[0] !== a.id && rw[0] && !rw[0].startsWith("nm-"));
  assert.equal(col(ra, "helmet_use"), "worn"); assert.equal(col(ra, "helmet_reported_by"), "rider"); assert.equal(col(ra, "Seatbelt/ Helmet"), "Yes");
  assert.match(col(ra, "Source of Information"), /not checked against the form/);
  assert.equal(col(ra, "Mode of Transport"), "108 Ambulance", "the (simulated) 108 unit carried the patient to the hospital");
  assert.match(col(ra, "mode_of_transport"), /simulated unit SIM-108/, "the next column still says the fleet is simulated");
  assert.ok(rb, "bystander row"); assert.equal(col(rb, "Source of Information"), "Good Samaritan");
  assert.equal(col(rb, "Seatbelt/ Helmet"), "No"); assert.equal(col(rb, "Mode of Transport"), "", "not arrived: blank");
  assert.ok(r.token);
});

test("eDAR export: with the simulated fleet off, Mode of Transport stays blank", () => {
  const clock = { t: T0 }, { core } = make(clock, { simulatedFleet: false });
  const a = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", t: clock.t }).json.incident;
  clock.t += 20 * 60e3; core.handle("POST", `/api/incidents/${a.id}/arrived`, {}, {});
  const rows = parseCsv(core.handle("GET", "/api/export/edar.csv").text), row = rows.find(rw => rw[0] === a.id);
  assert.equal(row[rows[0].indexOf("Mode of Transport")], ""); assert.equal(row[rows[0].indexOf("Seatbelt/ Helmet")], "Not Known");
});

test("ERSS push PROPOSAL: maps the alert, says it is a proposal, adds NHAI clocks and 1033, leaks no secrets", () => {
  const clock = { t: T0 }, { db, core } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.296123456, lon: 85.824512345, severity: "critical", helmet: false, blood: "O+", t: clock.t }).json.incident;
  const stored = db.incidents.find(i => i.id === inc.id);
  const p = X.payload(stored, { now: T0 + 5e3 });
  assert.equal(p.proposal, true); assert.match(p.note, /PROPOSAL/); assert.match(p.note, /defines no push fields/);
  assert.equal(p.format, X.FORMAT);
  assert.deepEqual(p.event, { type: "road_crash", vehicle: "two_wheeler", id: inc.id, activation: "automatic", source: "rider_phone_app" });
  assert.deepEqual(p.location, { lat: 20.296123, lon: 85.824512, datum: "WGS84" });
  assert.equal(p.time.crash_ist, "2026-12-17T11:30:00+05:30");
  assert.equal(p.casualty.helmet, "not_worn"); assert.equal(p.casualty.blood_group, "O+"); assert.equal(p.casualty.severity_suggested, "critical");
  assert.equal(p.edar.seatbelt_helmet, "No");
  assert.equal(p.destination.hospital_name, stored.hospitalName); assert.equal(p.destination.accepted, false);
  assert.deepEqual(p.response_clocks, { applies: "national highways only (NHAI Care)", accept_by_ist: "2026-12-17T11:31:00+05:30", ambulance_moving_by_ist: "2026-12-17T11:32:00+05:30",
    on_site_by_ist: "2026-12-17T11:40:00+05:30", on_site_rule: "within 10 km of the unit", at_hospital_by_ist: "2026-12-17T12:30:00+05:30" });
  assert.deepEqual(p.helplines.map(h => h.number), ["112", "108", "1033"]);
  const text = JSON.stringify(p);
  assert.ok(!text.includes(stored.token), "no tracking token"); assert.doesNotMatch(text, /"token"|desk|contact|"phone"/i);
  // a bystander report is a manual activation from a Good Samaritan
  const bys = X.payload({ id: "b1", t: T0, lat: 20, lon: 85, via: "bystander", injured: 3, status: "accepted", hospitalName: "X" });
  assert.equal(bys.event.activation, "manual"); assert.equal(bys.event.source, "bystander_web_report");
  assert.equal(bys.edar.source_of_information, "Good Samaritan"); assert.equal(bys.casualty.injured_reported, 3); assert.equal(bys.destination.accepted, true);
  assert.equal(X.payload({}).location, null); assert.equal(X.nhaiTargets(undefined), null);
});

test("no integration is claimed: the proposal module is not wired into the server or the app", () => {
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  assert.doesNotMatch(read("lib/core.js"), /erss\.js|RRErss/);
  assert.doesNotMatch(read("public/index.html"), /erss\.js/);
  const doc = read("docs/erss-push.md");
  assert.match(doc, /PROPOSAL/); assert.match(doc, /not an integration/i); assert.match(doc, /1033/);
  assert.match(doc, /GuidelinesERSS20_03112026\.pdf/);
  assert.match(read("docs/edar.md"), /GSR%20164\(E\)%20Detailed%20Accident%20Report\.pdf/);
});

test("112 fallback: tel:112 always, location SMS to 112 and the contact only with a fix, nothing auto-sent", () => {
  const pos = { lat: 20.29612, lon: 85.82449 };
  const l = C.links({ pos, blood: "B+", contact: "+91 98765 43210", hospitalName: "AIIMS Bhubaneswar", t: T0 });
  assert.equal(l.call, "tel:112");
  assert.match(l.sms112, /^sms:112\?body=/);
  const b112 = decodeURIComponent(l.sms112.split("body=")[1]);
  assert.match(b112, /ROAD CRASH/); assert.match(b112, /20\.29612,85\.82449/); assert.match(b112, /Blood group B\+/); assert.match(b112, /rider's phone/);
  assert.ok(F.smsInfo(b112).segments <= 2 && F.smsInfo(b112).encoding === "gsm7", "fits two plain SMS");
  assert.match(l.smsContact, /^sms:\+919876543210\?body=/);
  assert.match(decodeURIComponent(l.smsContact.split("body=")[1]), /The app alerted AIIMS Bhubaneswar\. Please call 112/);
  assert.match(C.links({ pos, plat: "ios" }).sms112, /^sms:112&body=/, "iOS form");
  assert.equal(C.links({ pos }).smsContact, null, "no contact saved");
  assert.equal(C.links({ pos, contact: "abc" }).smsContact, null, "not a phone number");
  assert.deepEqual(C.links({}), { call: "tel:112", sms112: null, smsContact: null }, "no location: only the call");
  assert.match(C.SOURCES.sms, /^https:\/\/112\.gov\.in\/faq$/);
});

test("112 fallback script: location, hospital and blood group in every language; no fix asks for a landmark", () => {
  const s = C.script("en", { pos: { lat: 20.29612, lon: 85.82449 }, hospitalName: "SCB Cuttack", blood: "O-" }).join(" ");
  assert.equal(s, "Road crash. A two-wheeler rider is hurt. Location 20.29612, 85.82449. The RakshaRide app alerted SCB Cuttack. Blood group O-.");
  assert.match(C.script("en", {}).join(" "), /Nearest landmark, road name or km stone/);
  for (const l of Object.keys(I.LANGS)) {
    const x = C.script(l, { pos: { lat: 1.5, lon: 2.25 }, hospitalName: "H1", blood: "A+" }).join(" ");
    assert.ok(x.includes("1.50000") && x.includes("2.25000") && x.includes("H1") && x.includes("A+"), l);
    assert.deepEqual(I.missingKeys(l), [], l);
  }
});
