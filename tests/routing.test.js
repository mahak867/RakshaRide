// Hospital data fixes and routing explanations: the AMRI/Manipal merge, dated caveats, skipped-hospital reasons,
// re-routing when a desk marks CT / ICU / theatre unavailable, PM-JAY / GJAY leads, and the PM-RAHAT citations.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const T = require("../lib/triage.js"), RQ = require("../lib/requests.js"), E = require("../lib/eta.js");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const MATRIX = require("../data/eta-matrix.json");
const byId = id => hospitals.find(h => h.id === id);
const at = (id, min, level, extra = {}) => ({ id, name: id.toUpperCase(), lat: 0, lon: min / 1.8 / 111.195, traumaLevel: level, ...extra });
const O = { lat: 0, lon: 0 };

test("data: AMRI Bhubaneswar is merged into Manipal Hospitals Bhubaneswar (one hospital since the May 2024 rebrand)", () => {
  assert.equal(byId("amri-bhubaneswar"), undefined);
  const m = byId("manipal-bhubaneswar");
  assert.deepEqual(m.formerNames, ["AMRI Hospitals Bhubaneswar"]);
  assert.equal(m.mergedFrom.id, "amri-bhubaneswar");
  assert.match(m.mergedFrom.source, /^https:\/\/odishabytes\.com\/amri-bhubaneswar-is-now-manipal-hospitals/);
  assert.match(m.mergedFrom.sourceType, /^news report/);
  assert.equal(m.coordsApprox, true, "the kept coordinate is not re-checked on a map");
  assert.equal(m.traumaLevel, 1); assert.equal(m.traumaLevelStatus, "reported");
});

test("data: the 2022 state Level I list is not cited as naming Apollo or Manipal under its own name", () => {
  const apollo = byId("apollo-bhubaneswar");
  assert.equal(apollo.traumaLevelStatus, "assumed");
  assert.match(apollo.traumaLevelSourceRole, /^checked, not listed/);
  assert.match(apollo.traumaLevelBasis, /NOT on Odisha's 2022 list/);
  assert.match(byId("manipal-bhubaneswar").traumaLevelSourceRole, /former name \(AMRI/);
});

test("data: every caveat is dated, sourced and says what kind of source it is; news-only caveats say so", () => {
  const withCaveats = hospitals.filter(h => (h.caveats || []).length).map(h => h.id).sort();
  assert.deepEqual(withCaveats, ["capital-hospital-bhubaneswar", "dhh-bhadrak", "dhh-puri"]);
  for (const h of hospitals) for (const c of h.caveats || []) {
    assert.match(c.source, /^https:\/\//, h.id); assert.ok(c.dated && c.sourceType && c.checked && c.short, h.id);
    if (c.kind === "news") assert.match(c.sourceType, /^news report/, h.id);
    if (c.kind === "audit") assert.match(c.sourceType, /^CAG audit report/, h.id);
  }
  assert.equal(byId("capital-hospital-bhubaneswar").caveats[0].dated, "30 Oct 2025");
});

test("data: PM-RAHAT confirmed for 6 of 16 (AIIMS from its own pages; 5 on the PM-JAY finder, 19 Dec 2026); empanelment leads never route", () => {
  assert.equal(hospitals.length, 16);
  assert.deepEqual(hospitals.filter(h => T.rahatOf(h) === true).map(h => h.id).sort(), ["aiims-bhubaneswar", "capital-hospital-bhubaneswar", "dhh-jajpur", "dhh-khordha", "dhh-puri", "scb-cuttack"]);
  const leads = hospitals.filter(h => h.empanelmentLead);
  assert.ok(leads.length >= 1);
  for (const h of leads) {
    assert.equal(h.empanelmentLead.pmjayGjay, "lead, not confirmed", h.id);
    assert.ok(h.empanelmentLead.leads.every(l => /^https:\/\//.test(l.source)), h.id);
  }
  // removing every lead changes no hospital choice
  const bare = hospitals.map(({ empanelmentLead, ...h }) => h);
  for (const sev of ["critical", "serious"]) for (const site of MATRIX.points.slice(0, 26)) {
    assert.equal(T.rankHospitals(site, hospitals, sev).target.id, T.rankHospitals(site, bare, sev).target.id);
  }
});

test("data: the OSRM matrix covers exactly the listed hospitals (AMRI column dropped, no time invented)", () => {
  assert.deepEqual([...MATRIX.hospitals].sort(), hospitals.map(h => h.id).sort());
  assert.ok(MATRIX.minutes.every(r => r.length === hospitals.length) && MATRIX.minutesFrom.every(r => r.length === hospitals.length));
  assert.equal(E.validate(MATRIX), null);
  assert.match(MATRIX.merged, /No time was added or changed/);
  // every hospital a corridor crash is ranked against gets a road time
  const eta = E.provider(E.create(MATRIX)), r = T.rankHospitals(MATRIX.points[10], hospitals, "critical", { eta });
  assert.ok(r.ranked.every(x => x.etaSource === "road"));
});

test("capability: caveats take a hospital out only for the patients it reportedly cannot treat", () => {
  const puri = byId("dhh-puri"), bhadrak = byId("dhh-bhadrak"), capital = byId("capital-hospital-bhubaneswar");
  assert.equal(T.capableFor(puri, "serious").ok, false);
  assert.ok(T.capableFor(puri, "serious").why.some(w => w.code === "caveat" && /CAG audit report/.test(w.text)));
  assert.equal(T.capableFor(capital, "critical").ok, false);
  assert.ok(T.capableFor(capital, "critical").why.some(w => w.code === "caveat" && /news report \(Sambad English\), 30 Oct 2025/.test(w.text)));
  assert.equal(T.capableFor(capital, "serious").ok, true);
  assert.equal(T.capableFor(bhadrak, "critical").ok, false);
  assert.equal(T.capableFor(bhadrak, "serious").ok, true, "the ICU caveat does not apply to a patient who needs no ICU");
  // a caveat that does not rule the target out is still said in the reason
  const r = T.rankHospitals({ lat: capital.lat, lon: capital.lon }, [capital], "serious");
  assert.equal(r.target.id, capital.id); assert.match(r.reason, /Data caveat for .*not open.*news report \(Sambad English\), 30 Oct 2025/);
});

test("skipped: every nearer hospital passed over is listed with why (level, caveat, desk unavailable, diverting)", () => {
  const hs = [at("low", 4, 3), at("cav", 6, 1, { caveats: [{ short: "ward closed", sourceType: "news report (X)", dated: "1 Jan 2026", notFor: ["critical"] }] }),
    at("ct", 8, 1), at("good", 12, 2)];
  const r = T.rankHospitals(O, hs, "critical", { limits: { ct: { missing: ["ct"] } }, withheld: [{ hospital: at("div", 2, 1), code: "diverting", text: "its desk set diverting" }] });
  assert.equal(r.target.id, "good");
  assert.deepEqual(r.skipped.map(x => [x.id, x.codes[0]]), [["div", "diverting"], ["low", "level"], ["cav", "caveat"], ["ct", "unavailable"]]);
  assert.match(r.skipped.find(x => x.id === "cav").text, /data caveat: ward closed \(news report \(X\), 1 Jan 2026\)/);
  assert.match(r.skipped.find(x => x.id === "ct").why[0], /CT scanner marked unavailable by its desk/);
  // a hospital further than the target is not "skipped"
  assert.ok(!r.skipped.some(x => x.id === "good"));
  // ICU down at a hospital does not matter for a serious patient
  const s = T.rankHospitals(O, [at("a", 5, 2), at("b", 9, 2)], "serious", { limits: { a: { missing: ["icu"] } } });
  assert.equal(s.target.id, "a"); assert.deepEqual(s.skipped, []);
});

function make(clock) {
  const db = {}, events = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push({ type, d }), now: () => clock.t });
  const sos = (sev = "critical") => core.handle("POST", "/api/incidents", {}, { lat: 20.2997, lon: 85.8626, severity: sev, t: clock.t }).json.incident;
  const status = (id, body) => core.handle("POST", `/api/hospitals/${id}/status`, {}, { mode: "accepting", ...body });
  return { core, db, events, sos, status };
}

test("re-route: the destination marks CT unavailable, the alert moves to the next capable hospital with the reason shown", () => {
  const clock = { t: 1.8e12 }, { core, sos, status, events } = make(clock);
  const inc = sos(), from = inc.hospitalId, fromName = inc.hospitalName;
  clock.t += 20e3; events.length = 0;
  const res = status(from, { unavailable: ["ct"], by: "ED desk" });
  assert.equal(res.status, 200); assert.deepEqual(res.json.status.unavailable, ["ct"]);
  assert.equal(res.json.rerouted.length, 1); assert.equal(res.json.rerouted[0].id, inc.id);
  assert.notEqual(inc.hospitalId, from);
  assert.equal(T.capableFor(byId(inc.hospitalId), "critical").ok, true, "moved to a capable hospital");
  assert.equal(inc.requests.find(r => r.hospitalId === from).state, "withdrawn");
  assert.equal(inc.requests.find(r => r.hospitalId === inc.hospitalId).state, "pending");
  assert.match(inc.reason, new RegExp(`^Moved from ${fromName.replace(/[()]/g, "\\$&")}: its desk marked CT scanner unavailable\\.`));
  assert.match(inc.reason, /Now asking .+: trauma level \d, about \d+ min/); assert.doesNotMatch(inc.reason, /confirmed/);
  assert.ok(inc.timeline.some(e => /marked CT scanner unavailable for this patient: alert moved to/.test(e.what)));
  assert.ok(events.some(e => e.type === "update" && e.d.id === inc.id));
  const v = RQ.publicView(inc);
  assert.equal(v.moves.length, 1); assert.equal(v.moves[0].to, inc.hospitalName);
  assert.match(RQ.panel(v), /Moved from .* to .*: .* marked CT scanner unavailable\./);
  // the withdrawn desk cannot accept any more
  const late = core.handle("POST", `/api/incidents/${inc.id}/respond`, {}, { hospitalId: from, decision: "accept" });
  assert.equal(late.status, 409); assert.match(late.json.error, /marked CT scanner unavailable/);
  // a new critical alert from the same place skips that hospital and says why
  const next = sos();
  assert.notEqual(next.hospitalId, from);
  assert.ok(next.skipped.some(x => x.id === from && x.codes.includes("unavailable")));
  // the family view carries the reason and the skipped list
  const fam = core.handle("GET", `/api/track/${next.token}`, {}, {});
  assert.equal(fam.status, 200); assert.deepEqual(fam.json.skipped.map(x => x.id), next.skipped.map(x => x.id)); assert.equal(fam.json.reason, next.reason);
});

test("re-route: a capability the patient does not need moves nothing; no capable hospital left says call 108 / 112", () => {
  const clock = { t: 1.8e12 }, { sos, status } = make(clock);
  const serious = sos("serious"), dest = serious.hospitalId;
  const r1 = status(dest, { unavailable: ["icu"] });
  assert.deepEqual(r1.json.rerouted, []); assert.equal(serious.hospitalId, dest);
  // every other hospital lacks CT: nothing to move to
  const clock2 = { t: 1.8e12 }, m = make(clock2), inc = m.sos();
  for (const h of hospitals) if (h.id !== inc.hospitalId) m.status(h.id, { unavailable: ["ct"] });
  const r2 = m.status(inc.hospitalId, { unavailable: ["ct"] });
  assert.deepEqual(r2.json.rerouted, [{ id: inc.id, to: null }]);
  assert.match(inc.reason, /no other capable hospital on the list .*call 108 \/ 112/);
  assert.equal(RQ.publicView(inc).moves[0].to, null);
});

test("status: only CT, ICU and operating theatre can be marked unavailable", () => {
  const r = RQ.cleanStatus({ mode: "accepting", unavailable: ["ct", "mri", "ot", "ct"] }, { t: 1 });
  assert.deepEqual(r.status.unavailable, ["ct", "ot"]);
  assert.ok(!("unavailable" in RQ.cleanStatus({ mode: "accepting" }, { t: 1 }).status));
});

test("PM-RAHAT citation: the guidelines (S.O. 2489(E)) were renamed by S.O. 951(E); S.O. 952(E) renamed the scheme", () => {
  assert.match(T.RAHAT.cite24h, /S\.O\. 2489\(E\).*renamed for PM-RAHAT by S\.O\. 951\(E\).*scheme renamed by S\.O\. 952\(E\)/);
  assert.equal(T.RAHAT.sources.guidelinesRenamed, "https://egazette.gov.in/WriteReadData/2026/270413.pdf");
  assert.equal(T.RAHAT.sources.schemeRenamed, "https://egazette.gov.in/WriteReadData/2026/270414.pdf");
});

test("redirect audit (SIMULATED): same seed, same counts; every skip of the nearest has a reason", () => {
  const A = require("../tools/redirect-audit.js");
  const a = A.run({ n: 400, seed: 7 }), b = A.run({ n: 400, seed: 7 });
  assert.deepEqual(a.sets.corridor.results, b.sets.corridor.results);
  assert.equal(a.simulated, true);
  for (const set of Object.values(a.sets)) for (const r of set.results) assert.ok(!("unexplained" in r.byCode), r.severity);
});

test("re-route: the skipped list then explains the new destination, not the old one", () => {
  const clock = { t: 1.8e12 }, cap = byId("capital-hospital-bhubaneswar");   // the SOS is beside Capital Hospital
  const m = make(clock), first = m.core.handle("POST", "/api/incidents", {}, { lat: cap.lat, lon: cap.lon, severity: "critical", t: clock.t }).json.incident;
  const from = first.hospitalId;
  assert.ok(first.skipped.some(x => x.id === cap.id && x.codes.includes("caveat")));
  m.status(from, { unavailable: ["ct"] });
  assert.notEqual(first.hospitalId, from);
  assert.ok(!first.skipped.some(x => x.id === first.hospitalId), "the new destination is not listed as passed over");
  assert.ok(first.skipped.every(x => !x.codes.every(c => c === "rahat" || c === "higher_level")), "preferences about the old pick are gone");
  assert.ok(first.skipped.some(x => x.id === cap.id), "the caveated nearer hospital is still explained");
  assert.ok(first.skipped.every(x => x.etaMin <= first.etaMin));
});
