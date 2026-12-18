const test = require("node:test"), assert = require("node:assert");
const H = require("../lib/handover.js");

const T0 = Date.UTC(2026, 11, 12, 8, 30);   // 14:00 IST
const base = (over = {}) => ({ id: "abc12345", t: T0, receivedAt: T0 + 20e3, lat: 20.3, lon: 85.84, severity: "serious", via: "app", status: "alerted",
  acks: [], timeline: [], track: [{ lat: 20.3, lon: 85.84, at: T0 }], hospitalName: "AIIMS Bhubaneswar", etaMin: 14, plan: "direct", ...over });
const rider = (over = {}) => base({ riderId: "r1", blood: "O+", patient: { name: "Test", age: "34", blood: "O+", conditions: "asthma" },
  detector: { peakG: 6.3, tiltDeg: 85, speedBeforeKmh: 45, score: 0.9, source: "phone" }, ...over });
const ids = a => a.reasons.map(r => r.id).sort();

test("handover: ATMIST fields from a rider-app SOS with a profile", () => {
  const h = H.build(rider(), { now: T0 + 12 * 60e3 });
  assert.equal(h.format, "ATMIST");
  assert.equal(h.age.text, "34 years"); assert.equal(h.age.source, "rider profile");
  assert.equal(h.time.clockIst, "14:00"); assert.equal(h.time.sinceMin, 12);
  assert.match(h.mechanism.text, /^Two-wheeler crash, about 45 km\/h just before impact, peak 6.3 g, rider's phone tilted 85 deg/);
  assert.match(h.mechanism.text, /helmet unknown, detected by rider's phone$/);
  assert.equal(h.mechanism.fallConfirmed, true);
  assert.equal(h.injuries.text, "unknown (no assessment yet)");
  assert.equal(h.signs.text, "conscious: unknown; breathing: unknown; vital signs: none received");
  assert.equal(h.treatment.text, "none reported");
  assert.equal(h.blood, "O+"); assert.equal(h.conditions, "asthma");
  assert.equal(h.eta.min, 14); assert.equal(h.eta.from, "crash site"); assert.equal(h.eta.plan, "direct"); assert.equal(h.eta.hospitalName, "AIIMS Bhubaneswar");
  assert.equal(h.activation.tier, "standby");
});

test("handover: unknowns stay unknown (SMS alert, no profile, no sensor data, no bystander)", () => {
  const i = base({ via: "sms", etaMin: null, hospitalName: null, plan: null });
  const h = H.build(i, { now: T0 }), a = H.activate(i);
  assert.equal(h.age.text, "unknown"); assert.equal(h.age.value, null);
  assert.match(h.mechanism.text, /speed unknown/); assert.match(h.mechanism.text, /helmet unknown/); assert.match(h.mechanism.text, /SMS fallback/);
  assert.equal(h.injuries.text, "unknown (no assessment yet)");
  assert.equal(h.signs.conscious, null); assert.equal(h.signs.breathing, null);
  assert.equal(h.blood, "unknown"); assert.equal(h.conditions, "none recorded"); assert.equal(h.eta.text, "unknown");
  assert.equal(a.tier, "routine"); assert.equal(a.dataLimited, true);
  for (const k of ["level of consciousness", "breathing", "bleeding", "vital signs", "speed before impact"]) assert.ok(a.missing.includes(k), k);
  // never invents a diagnosis
  const all = JSON.stringify(h).toLowerCase();
  for (const w of ["fracture", "head injury", "spinal", "haemorrhage", "hemorrhage", "tbi", "pneumothorax"]) assert.ok(!all.includes(w), w);
  assert.match(h.short, /I:unknown S:unknown/); assert.match(h.speak, /Injuries: unknown\. Signs: consciousness unknown\./);
});

test("handover: a bystander report fills I, S and T, and only with what was said", () => {
  const i = base({ via: "bystander", injured: 2, scene: { injured: 2, conscious: false, breathing: null, bleeding: true, firstAid: "pressure on the wound", reports: 1 }, bystanders: 1 });
  const h = H.build(i, { now: T0 });
  assert.equal(h.injuries.text, "2 injured (bystander); heavy bleeding reported by bystander; specific injuries unknown");
  assert.match(h.signs.text, /conscious: NOT awake and talking \(bystander\); breathing: unknown/);
  assert.equal(h.treatment.text, "1 bystander helping on scene; first aid reported: pressure on the wound");
  assert.equal(h.mechanism.detectedBy, "bystander"); assert.match(h.mechanism.text, /reported by a bystander$/);
  // heavy bleeding "no" is only "not reported": the report form preselects "no"
  const j = base({ via: "bystander", scene: { injured: 1, conscious: true, bleeding: false } });
  assert.equal(H.build(j, { now: T0 }).injuries.bleeding, false);
  assert.ok(H.activate(j).missing.includes("bleeding"));
  assert.equal(H.activate(j).tier, "routine");
});

test("handover: older stored bystander incidents (notes only) are read too", () => {
  const a = H.activate(base({ via: "bystander", injured: 1, notes: "unconscious, heavy bleeding" }));
  assert.equal(a.tier, "full"); assert.deepEqual(ids(a), ["heavy_bleeding", "not_awake"]);
});

test("handover: short text stays within 300 characters, speech has no symbols", () => {
  const long = rider({ patient: { age: "34", blood: "AB-", conditions: "x".repeat(80) }, blood: "AB-", hospitalName: "H".repeat(120), plan: "stabilise_then_transfer",
    scene: { injured: 3, conscious: false, bleeding: true, firstAid: "y".repeat(120) }, bystanders: 4, helmet: true });
  const h = H.build(long, { now: T0 + 5 * 60e3 });
  assert.ok(h.short.length <= H.RULES.shortMaxChars, h.short.length);
  assert.match(h.short, /^\[FULL TEAM\?\] A:34 T:14:00 IST M:2W crash 45km\/h 6.3g down helmet phone I:3\+ hurt, heavy bleeding S:NOT awake/);
  assert.match(h.speak, /Blood group AB negative\./); assert.ok(!/[+]/.test(h.speak));
  assert.match(h.speak, /^Trauma pre-alert\. Suggested: Full trauma team\./);
  const plain = H.build(rider(), { now: T0 });
  assert.ok(plain.short.length <= 300); assert.match(plain.short, /Hx:asthma ETA ~14m\(est\) AIIMS Bhubaneswar$/);
});

test("activation: each tier and the reasons that fired it", () => {
  const scene = s => base({ via: "bystander", scene: { injured: 1, conscious: null, bleeding: null, ...s } });
  const cases = [
    [scene({ conscious: false }), "full", ["not_awake"]],
    [scene({ bleeding: true }), "full", ["heavy_bleeding"]],
    [base({ detector: { speedBeforeKmh: 50 } }), "standby", ["speed"]],
    [base({ detector: { peakG: 5, tiltDeg: 70, speedBeforeKmh: 20 } }), "standby", ["fall"]],
    [base({ patient: { conditions: "Takes Acitrom (blood thinner)" } }), "standby", ["anticoagulant"]],
    [base({ patient: { conditions: "pregnant" } }), "standby", ["pregnancy"]],
    [scene({ injured: 2 }), "standby", ["multiple_injured"]],
    [base({ detector: { peakG: 5, tiltDeg: 30, speedBeforeKmh: 20 } }), "routine", []],
    [rider({ scene: { injured: 1, conscious: false } }), "full", ["fall", "not_awake", "speed"]],
  ];
  for (const [inc, tier, want] of cases) {
    const a = H.activate(inc);
    assert.equal(a.tier, tier, JSON.stringify(want)); assert.deepEqual(ids(a), want.slice().sort());
    assert.equal(a.label, H.TIERS[tier].label);
    assert.match(a.note, /not a diagnosis/);
    for (const r of a.reasons) { assert.ok(r.basis && r.proxy && r.text, r.id); assert.ok(["full", "standby"].includes(r.tier)); }
  }
  // the reasons cite the guideline items they stand for
  const a = H.activate(rider({ scene: { injured: 2, conscious: false, bleeding: true } }));
  const basis = Object.fromEntries(a.reasons.map(r => [r.id, r.basis]));
  assert.match(basis.not_awake, /2021.*red.*Unable to follow commands \(motor GCS <6\)/);
  assert.match(basis.heavy_bleeding, /2021.*red.*Active bleeding requiring a tourniquet or wound packing/);
  assert.match(basis.speed, /2011.*Step 3.*Motorcycle crash >20 mph/);
  assert.match(basis.fall, /2021.*yellow.*Rider separated from transport vehicle with significant impact/);
  assert.match(basis.multiple_injured, /Local rule, not a field-triage criterion/);
});

test("activation: thresholds at their boundaries", () => {
  const speed = v => H.activate(base({ detector: { speedBeforeKmh: v } })).tier;
  assert.equal(H.RULES.motorcycleSpeedKmh.toFixed(2), "32.19");
  assert.equal(speed(32), "routine"); assert.equal(speed(32.18), "routine"); assert.equal(speed(32.19), "standby"); assert.equal(speed(33), "standby");
  const fall = (g, tilt) => H.activate(base({ detector: { peakG: g, tiltDeg: tilt } })).tier;
  assert.equal(fall(3.9, 90), "routine"); assert.equal(fall(4, 49), "routine"); assert.equal(fall(4, 50), "standby");
  assert.equal(H.activate(base({ via: "device", detector: { peakG: 4, tiltDeg: 50, source: "device" } })).reasons[0].text, "Bike went down after a 4 g impact (tilt 50 deg)");
  const hurt = n => H.activate(base({ via: "bystander", scene: { injured: n } })).tier;
  assert.equal(hurt(1), "routine"); assert.equal(hurt(2), "standby");
  // a bystander-created incident has no sensor, so detector-like fields alone never make a "fall"
  assert.equal(H.activate(base({ via: "bystander", detector: { peakG: 9, tiltDeg: 90 } })).tier, "routine");
  assert.equal(H.rank("full") > H.rank("standby") && H.rank("standby") > H.rank("routine"), true);
});

test("activation: recomputed when bystander information arrives", () => {
  const i = rider({ patient: null, blood: null });
  assert.equal(H.activate(i).tier, "standby");
  i.bystanders = 1;
  assert.equal(H.build(i, { now: T0 }).treatment.text, "1 bystander helping on scene");
  i.scene = { injured: 1, conscious: false, bleeding: false, reports: 1 };
  const a = H.activate(i);
  assert.equal(a.tier, "full"); assert.equal(a.dataLimited, false);
  assert.equal(H.build(i, { now: T0, eta: { min: 6, from: "last tracked position" } }).eta.text, "about 6 min from last tracked position (estimate: straight-line distance × 1.35 at 45 km/h; excludes time on scene)");
});

test("metrics: no data gives nulls, never placeholders", () => {
  const m = H.metrics([]);
  assert.equal(m.incidents, 0); assert.equal(m.alertToAcceptMin.median, null); assert.equal(m.preAlertLeadMin.median, null);
  assert.equal(m.goldenHour.share, null); assert.equal(m.triage, null); assert.deepEqual(m.tiers, { full: 0, standby: 0, routine: 0 });
});

test("metrics: accept time, lead time, golden hour, tiers and over/under-triage from stored incidents", () => {
  const min = 60e3;
  const inc = (k, o) => base({ id: "i" + k, t: T0, receivedAt: T0 + min, ...o });
  const list = [
    // full suggested, accepted after 2 min, arrived 40 min after the crash, needed the team: correct
    inc(1, { scene: { injured: 1, conscious: false }, acks: [{ at: T0 + 3 * min }], arrivedAt: T0 + 40 * min, team: { status: "activated" }, outcome: { neededTraumaTeam: true } }),
    // standby, accepted after 4 min, arrived 70 min after the crash, needed the team: under-triaged by the rules, not by the desk
    inc(2, { detector: { speedBeforeKmh: 50 }, acks: [{ at: T0 + 5 * min }], timeline: [{ at: T0 + 70 * min, what: "patient arrived at hospital" }], team: { status: "activated" }, outcome: { neededTraumaTeam: true } }),
    // full suggested, did not need it: over-triaged by the rules; desk stood down
    inc(3, { scene: { bleeding: true }, team: { status: "stood_down" }, outcome: { neededTraumaTeam: false } }),
    // routine, no outcome recorded
    inc(4, {}),
    // a bystander report linked to an alert already counted: skipped
    inc(5, { via: "bystander", linkedTo: "i1", scene: { conscious: false } }),
  ];
  const m = H.metrics(list);
  assert.equal(m.incidents, 4);
  assert.deepEqual(m.alertToAcceptMin, { n: 2, median: 3 });
  assert.deepEqual(m.preAlertLeadMin, { n: 2, median: 54 });   // 39 and 69 min after the alert
  assert.deepEqual(m.goldenHour, { n: 2, within: 1, share: 0.5 });
  assert.deepEqual(m.tiers, { full: 2, standby: 1, routine: 1 });
  assert.deepEqual(m.decisions, { activated: 2, stood_down: 1 });
  assert.equal(m.outcomes, 3);
  assert.deepEqual(m.triage.rules.under, { n: 1, of: 2, rate: 0.5 });
  assert.deepEqual(m.triage.rules.over, { n: 1, of: 1, rate: 1 });
  assert.deepEqual(m.triage.desk.under, { n: 0, of: 2, rate: 0 });
  assert.deepEqual(m.triage.desk.over, { n: 0, of: 1, rate: 0 });
});

test("before-arrival checklist follows the alert's data and never claims more", () => {
  const H = require("../lib/handover.js");
  const base = { id: "x", t: Date.UTC(2026, 11, 18, 10, 0), lat: 20.29, lon: 85.82, severity: "critical", etaMin: 12, etaSource: "road" };
  const plain = H.build(base, { now: base.t });
  assert.ok(plain.prep.items.some(x => x.id === "blood" && /unknown/.test(x.text)));
  assert.ok(!plain.prep.items.some(x => x.id === "mtp"));
  assert.ok(/ready by about 15:42 IST/.test(plain.prep.items[0].text));
  assert.ok(/not a clinical order/.test(plain.prep.note));
  const rich = H.build({ ...base, blood: "B+", patient: { conditions: "on warfarin" }, scene: { bleeding: true, conscious: false, injured: 2 } }, { now: base.t });
  const ids = rich.prep.items.map(x => x.id);
  for (const id of ["blood", "mtp", "reversal", "head", "multiple"]) assert.ok(ids.includes(id), id);
  assert.ok(/B\+ \(self-reported, not verified\)/.test(rich.prep.items.find(x => x.id === "blood").text));
});
