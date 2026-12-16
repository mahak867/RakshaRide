// NEMSIS v3.5-style export (lib/nemsis.js, GET /api/export/nemsis.json) and the SBAR handover (lib/handover.js).
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const N = require("../lib/nemsis.js"), H = require("../lib/handover.js");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;

const T0 = Date.UTC(2026, 11, 12, 8, 30);   // 14:00 IST
const base = (over = {}) => ({ id: "abc12345", t: T0, receivedAt: T0 + 20e3, lat: 20.2992123, lon: 85.8631456, severity: "serious", via: "app", status: "alerted",
  acks: [], timeline: [], hospitalName: "AIIMS Bhubaneswar", etaMin: 14, plan: "direct", ...over });

test("nemsis: element IDs, GPS and time formats from a rider-app alert", () => {
  const i = base({ detector: { peakG: 6.3, tiltDeg: 85, speedBeforeKmh: 45, source: "phone" }, patient: { conditions: "on warfarin" }, arrivedAt: T0 + 30 * 60e3 });
  const r = N.record(i, { activation: H.activate(i) });
  assert.equal(r.elements["eScene.11"], "20.299212,85.863146", "latitude,longitude with at most 6 decimals");
  assert.equal(r.elements["eInjury.15"], r.elements["eScene.11"]);
  assert.equal(r.elements["eInjury.14"], "2026-12-12T14:00:00+05:30", "IST with the offset NEMSIS requires");
  assert.equal(r.elements["eTimes.11"], "2026-12-12T14:30:00+05:30");
  assert.match(r.elements["eInjury.14"], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$/);
  assert.equal(r.elements["eSituation.02"], "9922005");
  assert.equal(r.elements["eInjury.12"], "abc12345");
  assert.equal(r.elements["eDisposition.01"], "AIIMS Bhubaneswar");
  // fall (yellow) and anticoagulant (yellow) are coded; speed (2011 criterion) is not
  assert.deepEqual(r.elements["eInjury.04"].slice().sort(), ["2904019", "2904035"]);
  assert.equal(r.elements["eInjury.03"], undefined);
  assert.equal(r.elements["eInjury.23"], undefined, "no red proxy: high probability of injury left out, not set to No");
  assert.ok(r.notes.notCoded.some(n => /^speed:/.test(n)));
  assert.equal(r.elements["eInjury.01"], undefined, "cause of injury is left to the crew or coder");
  assert.equal(r.elements["eScene.06"], undefined, "no bystander count: number of patients not recorded");
});

test("nemsis: a bystander report codes red proxies, patient count and high probability of injury", () => {
  const i = base({ via: "bystander", injured: 2, scene: { injured: 2, conscious: false, breathing: null, bleeding: true, reports: 1 } });
  const r = N.record(i, { activation: H.activate(i) });
  assert.deepEqual(r.elements["eInjury.03"].slice().sort(), ["2903023", "2903041"]);
  assert.equal(r.elements["eInjury.23"], "9923003");
  assert.equal(r.elements["eScene.06"], "2707001");
  assert.equal(N.record(base({ via: "bystander", scene: { injured: 1 } })).elements["eScene.06"], "2707005");
  // every coded value carries a "proxy" note, and no ambulance time is invented
  for (const n of r.notes["eInjury.03"]) assert.match(n, /proxy/);
  assert.ok(!Object.keys(r.elements).some(k => /^eTimes\.0/.test(k)));
});

test("nemsis: every element written is in the published map, and a simulated ambulance stays out of eTimes", () => {
  const ids = new Set(N.MAP.map(m => m.id));
  const i = base({ via: "bystander", scene: { injured: 3, conscious: false, bleeding: true }, arrivedAt: T0 + 60e3,
    ambulance: { simulated: true, unitId: "SIM-108-01", dispatchedAt: T0 + 60e3, atSceneAt: T0 + 9 * 60e3 } });
  const r = N.record(i, { activation: H.activate(i) });
  for (const k of Object.keys(r.elements)) assert.ok(ids.has(k), k);
  assert.equal(r.extra.ambulance.simulated, true);
  assert.ok(!JSON.stringify(r.elements).includes("SIM-108"));
  for (const m of N.MAP) assert.match(m.id, /^e(Times|Scene|Situation|Injury|Disposition)\.\d{2}$/);
});

test("nemsis: export route needs a desk link when desk links are on, and lists stored alerts", () => {
  const clock = { t: 1.8e12 }, db = {};
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: () => {}, now: () => clock.t, deskTokens: { "s3cret-control": "*" } });
  core.handle("POST", "/api/reports", {}, { lat: 20.3, lon: 85.84, injured: 2, conscious: false });
  assert.equal(core.handle("GET", "/api/export/nemsis.json").status, 401, "no desk link, no export");
  const r = core.handle("GET", "/api/export/nemsis.json", {}, {}, null, { headers: { authorization: "Bearer s3cret-control" } });
  assert.equal(r.status, 200);
  assert.match(r.json.standard, /NEMSIS v3\.5/); assert.match(r.json.conformance, /not NEMSIS XML/);
  assert.equal(r.json.records.length, 1);
  assert.deepEqual(r.json.records[0].elements["eInjury.03"], ["2903041"]);
  assert.equal(r.json.records[0].elements["eScene.06"], "2707001");
});

test("sbar: C-ABCDE order, unknowns say not assessed, same facts as ATMIST", () => {
  const i = base({ via: "bystander", injured: 2, bystanders: 1, scene: { injured: 2, conscious: false, breathing: null, bleeding: true, reports: 1 } });
  const s = H.sbar(i, { now: T0 + 5 * 60e3 });
  assert.equal(s.format, "SBAR"); assert.equal(s.readBack, true);
  assert.deepEqual(s.assessment.map(a => a.key), ["C", "A", "B", "C", "D", "E"]);
  assert.equal(s.assessment[0].finding, "heavy bleeding reported (bystander)");
  assert.equal(s.assessment[1].finding, "not assessed");
  assert.equal(s.assessment[2].finding, "not assessed");
  assert.equal(s.assessment[4].finding, "NOT awake and talking (bystander)");
  assert.match(s.situation, /^Two-wheeler crash at 14:00 IST, 5 min ago, at 20\.29921,85\.86315, reported by a bystander\. Suggested: Full trauma team\.$/);
  assert.match(s.recommendation, /AIIMS Bhubaneswar \(direct\)/); assert.match(s.recommendation, /repeat back/);
  assert.deepEqual(s.text.split("\n").map(l => l.slice(0, 2)), ["S:", "B:", "A:", "R:"]);
  // the preselected "no" for bleeding is "none reported", never "no bleeding"
  const j = H.sbar(base({ via: "bystander", scene: { injured: 1, conscious: true, bleeding: false } }), { now: T0 });
  assert.equal(j.assessment[0].finding, "none reported (not assessed)");
  // nothing assessed is ever called normal, and no diagnosis appears
  const all = (s.text + j.text).toLowerCase();
  for (const w of ["normal", "fracture", "head injury", "spinal", "haemorrhage", "hemorrhage"]) assert.ok(!all.includes(w), w);
  assert.deepEqual(H.build(i, { now: T0 + 5 * 60e3 }).sbar, s, "h.sbar matches H.sbar");
});

test("sbar: rider alert with no scene report and no confirmed hospital", () => {
  const s = H.sbar(base({ via: "sms", hospitalName: null, plan: null, etaMin: null }), { now: T0 });
  assert.match(s.situation, /detected by rider's phone \(SMS fallback\)/);
  assert.match(s.recommendation, /none confirmed yet/);
  assert.ok(s.assessment.slice(1, 3).every(a => a.finding === "not assessed"));
  assert.equal(s.assessment[3].finding, "no reading");
});
