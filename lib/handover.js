/* Pre-arrival handover (ATMIST) and trauma-team activation suggestion for the hospital desk.
 * Pure functions, no I/O; shared by lib/core.js (server and in-browser demo) and public/hospital.html.
 *
 *   H.activate(incident)                 -> { tier, label, reasons[], missing[], dataLimited, note }
 *   H.build(incident, { now, eta })      -> { age, time, mechanism, injuries, signs, treatment, blood, conditions, eta, short, speak }
 *   H.metrics(incidents)                 -> desk metrics from stored incidents only (null where there is no data)
 *   h.prep                               -> "before arrival" checklist from the alert's data (never a clinical order)
 *   H.sbar(incident, { now, eta })       -> the same facts as SBAR in C-ABCDE order (WHO CFAR / BEC handover); also h.sbar
 *
 * ATMIST is the UK pre-alert structure: Age, Time of injury, Mechanism, Injuries, Signs, Treatment
 * (RCEM Learning; NICE NG40 rec. 1.3.1 lists the same items plus ETA and special requirements).
 *
 * The activation rules map the little this system knows (phone or crash-unit sensors, a lay bystander report,
 * the rider's own profile) onto the field-triage criteria they come closest to:
 *  - 2021 National Guideline for the Field Triage of Injured Patients (Newgard et al., J Trauma Acute Care Surg
 *    2022;93(2):e49-e60): red = high risk, yellow = moderate risk.
 *  - 2011 CDC Guidelines for Field Triage of Injured Patients (Sasser et al., MMWR Recomm Rep 2012;61(RR-1):1-20).
 * Every reason says which criterion it stands in for and why it is only a proxy. The 2021 guideline itself says it
 * is "not intended to guide ... in-hospital trauma team responses", so this is decision support for the receiving
 * team, never a diagnosis and never a replacement for the hospital's own written activation criteria.
 *
 * Wearable heart rate (lib/wearable.js): shown in Signs as the rider's own device reading, never as a vital sign
 * taken by a clinician. No field-triage criterion uses heart rate on its own: the 2021 guideline's red criterion is
 * "Heart rate >SBP" (age 10 and over), which needs a blood pressure this system does not have. So a wearable
 * reading never changes the suggested tier; it can only add a "check" note (activation.checks) for the team.
 *
 * Helmet use (the rider's one-tap answer at ride start, or a bystander's report) goes into Mechanism and the SBAR's
 * Exposure line with who said it. It never changes the suggested tier: neither field-triage guideline above lists
 * helmet use as a criterion.
 */
(function (root, factory) {
  // lib/wearable.js is optional: without it an incident's wearable heart rate is not shown
  if (typeof module === "object" && module.exports) module.exports = factory(require("./wearable.js"));
  else root.RRHandover = factory(root.RRWearable || null);
})(typeof self !== "undefined" ? self : this, function (W) {
  const MPH_KMH = 1.609344;

  // All thresholds and word lists in one place (tune here, nowhere else).
  const RULES = {
    version: 1,
    motorcycleSpeedKmh: 20 * MPH_KMH,   // 2011 Step 3 "Motorcycle crash >20 mph" = 32.19 km/h (strictly greater)
    fallImpactG: 4,                     // sensor-confirmed fall = the crash detector's own two stages
    fallTiltDeg: 50,                    //   (lib/detector.js and hardware/crash-unit/crash_logic.h: >= 4 g, then >= 50 deg and still)
    multipleInjured: 2,                 // local rule: a bystander reports 2 or more people hurt
    // 2021 yellow EMS judgment "Anticoagulation use"; the guideline's rationale counts antiplatelet agents too.
    anticoagulantWords: ["anticoag", "blood thinner", "warfarin", "acitrom", "acenocoumarol", "heparin", "enoxaparin", "apixaban",
      "rivaroxaban", "dabigatran", "edoxaban", "clopidogrel", "ticagrelor", "prasugrel", "aspirin", "ecosprin"],
    pregnancyWords: ["pregnan"],        // 2021 yellow EMS judgment "Pregnancy >20 weeks" (weeks are not known here)
    goldenHourMin: 60,
    shortMaxChars: 300,
  };
  const TIERS = {
    full: { rank: 2, label: "Full trauma team" },
    standby: { rank: 1, label: "Trauma alert / standby" },
    routine: { rank: 0, label: "Routine: no activation criteria met" },
  };
  const NOTE = "Decision support for the trauma team, not a diagnosis. Built only from sensor data, a lay bystander report and the rider's own profile; apply your hospital's activation criteria and reassess on arrival.";
  const G2021 = "2021 national field-triage guideline", G2011 = "2011 CDC field-triage guideline";

  const has = (text, words) => { const s = String(text || "").toLowerCase(); return words.find(w => s.includes(w)) || null; };
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const istClock = t => new Date(t + 19800e3).toISOString().slice(11, 16);

  // The scene as a bystander described it. Older stored incidents only kept free-text notes: read those.
  function sceneOf(i) {
    if (i.scene && typeof i.scene === "object") return i.scene;
    if (i.via !== "bystander") return null;
    const n = String(i.notes || "");
    return { injured: isNum(i.injured) ? i.injured : null, conscious: /unconscious/.test(n) ? false : null, breathing: null,
      bleeding: /heavy bleeding/.test(n) ? true : null, firstAid: null, reports: 1 };
  }

  // Helmet use: who said it (the rider's own one-tap answer at ride start, or a bystander's report), and a later answer
  // from someone else that disagrees. Neither is checked by anyone; a bystander may also see the helmet after it was
  // taken off for CPR, so a disagreement is shown, never resolved.
  const HELMET_BY = ["rider", "bystander"];
  function helmetOf(i) {
    const helmet = typeof i.helmet === "boolean" ? i.helmet : null;
    const by = helmet != null && HELMET_BY.includes(i.helmetBy) ? i.helmetBy : null;
    const d = i.helmetDisputed, disputed = helmet != null && d && typeof d.helmet === "boolean" && d.helmet !== helmet && HELMET_BY.includes(d.by) ? { by: d.by, helmet: d.helmet } : null;
    return { helmet, helmetBy: by, helmetDisputed: disputed };
  }
  // "helmet worn (per rider)", "no helmet (per bystander)", "helmet unknown", or both answers when they disagree.
  function helmetText(f) {
    const w = v => (v ? "helmet worn" : "no helmet");
    if (f.helmet == null) return "helmet unknown";
    if (f.helmetDisputed) return `helmet unclear: ${f.helmetBy || "first report"} says ${w(f.helmet)}, ${f.helmetDisputed.by} says ${w(f.helmetDisputed.helmet)}`;
    return w(f.helmet) + (f.helmetBy ? ` (per ${f.helmetBy})` : "");
  }
  // For the 300-character text: "helmet(rider)", "no helmet(bystander)", "helmet?(rider yes,bystander no)".
  function helmetShort(f) {
    if (f.helmet == null) return null;
    if (f.helmetDisputed) return `helmet?(${f.helmetBy || "1st"} ${f.helmet ? "yes" : "no"},${f.helmetDisputed.by} ${f.helmetDisputed.helmet ? "yes" : "no"})`;
    return (f.helmet ? "helmet" : "no helmet") + (f.helmetBy ? `(${f.helmetBy})` : "");
  }

  // What the data says, normalised. Unknown stays null.
  function facts(i, now = Date.now()) {
    const d = i.detector || null, scene = sceneOf(i);
    const sensor = i.via === "device" || d?.source === "device" ? "crash unit" : i.via === "bystander" ? null : i.via === "sms" ? "rider's phone (SMS fallback)"
      : d?.source === "apple-watch-fall" ? "Apple Watch fall detection" : "rider's phone";
    const speed = d && isNum(d.speedBeforeKmh) ? d.speedBeforeKmh : null, peakG = d && isNum(d.peakG) ? d.peakG : null, tilt = d && isNum(d.tiltDeg) ? d.tiltDeg : null;
    const p = i.patient || {};
    return {
      sensor, speed, peakG, tilt, scene, speedFromBlackbox: !!(d && d.speedSource === "blackbox" && speed != null),
      fall: sensor != null && peakG != null && tilt != null && peakG >= RULES.fallImpactG && tilt >= RULES.fallTiltDeg,
      age: p.age != null && String(p.age).trim() ? String(p.age).trim() : null,
      conditions: p.conditions != null && String(p.conditions).trim() ? String(p.conditions).trim() : null,
      blood: i.blood || p.blood || null, ...helmetOf(i),
      bystanders: i.bystanders || 0,
      injured: scene && isNum(scene.injured) ? scene.injured : null,
      hr: W && i.vitals ? W.liveView(i.vitals, now) : null,
    };
  }

  // Each criterion: the tier it suggests, the guideline item it stands for (quoted), and the honest limit of our proxy.
  const CRITERIA = [
    { id: "not_awake", tier: "full", basis: `${G2021}, red: "Unable to follow commands (motor GCS <6)"`,
      proxy: "a lay bystander's answer, not a GCS score",
      test: f => f.scene && f.scene.conscious === false, text: () => "Bystander: injured person is not awake and talking" },
    { id: "heavy_bleeding", tier: "full", basis: `${G2021}, red: "Active bleeding requiring a tourniquet or wound packing with continuous pressure"`,
      proxy: "a lay report of heavy bleeding; nobody has assessed it",
      test: f => f.scene && f.scene.bleeding === true, text: () => "Bystander: heavy bleeding" },
    { id: "speed", tier: "standby", basis: `${G2011}, Step 3 mechanism: "Motorcycle crash >20 mph"`,
      proxy: "speed from the phone's GPS just before the impact; the 2021 panel removed the speed requirement because it added little predictive value",
      test: f => f.speed != null && f.speed > RULES.motorcycleSpeedKmh, text: f => `Two-wheeler crash at about ${Math.round(f.speed)} km/h (over 20 mph)` },
    { id: "fall", tier: "standby", basis: `${G2021}, yellow: "Rider separated from transport vehicle with significant impact (e.g., motorcycle ...)"`,
      proxy: `sensor-confirmed fall (impact of at least ${RULES.fallImpactG} g, then tilted at least ${RULES.fallTiltDeg} degrees and still); sensors cannot tell whether the rider was separated from the bike`,
      test: f => f.fall, text: f => `${f.sensor === "crash unit" ? "Bike" : "Rider's phone"} went down after a ${f.peakG} g impact (tilt ${Math.round(f.tilt)} deg)` },
    { id: "anticoagulant", tier: "standby", basis: `${G2021}, yellow EMS judgment: "Anticoagulation use"`,
      proxy: "the rider's own profile text; not checked by a clinician",
      test: f => !!has(f.conditions, RULES.anticoagulantWords), text: f => `Rider profile mentions "${has(f.conditions, RULES.anticoagulantWords)}" (anticoagulant or antiplatelet)` },
    { id: "pregnancy", tier: "standby", basis: `${G2021}, yellow EMS judgment: "Pregnancy >20 weeks"`,
      proxy: "the rider's own profile text; weeks of pregnancy unknown",
      test: f => !!has(f.conditions, RULES.pregnancyWords), text: () => "Rider profile mentions pregnancy (weeks unknown)" },
    { id: "multiple_injured", tier: "standby", basis: "Local rule, not a field-triage criterion: more than one casualty may arrive",
      proxy: "bystander's count",
      test: f => f.injured != null && f.injured >= RULES.multipleInjured, text: f => `Bystander reports ${f.injured >= 3 ? "3 or more" : f.injured} people injured` },
  ];

  // Notes for the team that never change the tier: built only from the wearable reading (see the header).
  const CHECK_BASIS = `No field-triage criterion uses heart rate alone; the ${G2021}'s red criterion is "Heart rate >SBP" (age 10 and over), which needs a blood pressure`;
  function checks(i, now = Date.now()) {
    if (!W || !i || !i.vitals) return [];
    return W.checks(i.vitals, now, i.t).map(c => ({ ...c, tier: "check", basis: CHECK_BASIS, proxy: "a reading from the rider's own consumer device, not clinically verified" }));
  }

  function activate(i, opts = {}) {
    const now = isNum(opts.now) ? opts.now : Date.now(), f = facts(i, now);
    const reasons = CRITERIA.filter(c => c.test(f)).map(c => ({ id: c.id, tier: c.tier, text: c.text(f), basis: c.basis, proxy: c.proxy }));
    const tier = reasons.some(r => r.tier === "full") ? "full" : reasons.length ? "standby" : "routine";
    const missing = [];
    if (!f.scene || f.scene.conscious == null) missing.push("level of consciousness");
    if (!f.scene || f.scene.breathing == null) missing.push("breathing");
    if (!f.scene || f.scene.bleeding !== true) missing.push("bleeding");
    missing.push(f.hr && f.hr.hr != null ? "vital signs other than the wearable's heart rate" : "vital signs");
    if (f.speed == null) missing.push("speed before impact");
    return { tier, label: TIERS[tier].label, reasons, checks: checks(i, now), missing, dataLimited: !f.scene, rulesVersion: RULES.version, note: NOTE };
  }
  const rank = tier => (TIERS[tier] ? TIERS[tier].rank : -1);

  // "HR 128 bpm from rider's wearable (chest strap) at 10:42 IST, not clinically verified"
  function hrText(hr, now) {
    if (!hr || hr.hr == null) return hr ? "vital signs: none received (rider's wearable connected, no reading yet)" : "vital signs: none received";
    const from = hr.simulated ? "a SIMULATED wearable (demo data)" : `rider's wearable${hr.device ? ` (${hr.device})` : ""}`;
    const age = hr.stale ? `; no new reading for ${hr.ageSec < 90 ? hr.ageSec + " s" : Math.round(hr.ageSec / 60) + " min"}` : "";
    return `HR ${hr.hr} bpm from ${from} at ${istClock(hr.at)} IST, not clinically verified${age}; other vital signs: none received`;
  }

  function build(i, opts = {}) {
    const now = isNum(opts.now) ? opts.now : Date.now(), f = facts(i, now), act = opts.activation || activate(i, { now });
    const sinceMin = Math.max(0, Math.round((now - i.t) / 60000));
    // A
    const ageText = f.age == null ? "unknown" : /^\d{1,3}$/.test(f.age) ? `${f.age} years` : f.age;
    // M
    const mech = ["Two-wheeler crash"];
    mech.push(f.speed != null ? `about ${Math.round(f.speed)} km/h just before impact${f.speedFromBlackbox ? " (from the crash black box)" : ""}` : "speed unknown");
    if (f.peakG != null) mech.push(`peak ${f.peakG} g`);
    if (f.fall) mech.push(f.sensor === "crash unit" ? `bike on its side (tilt ${Math.round(f.tilt)} deg)` : `rider's phone tilted ${Math.round(f.tilt)} deg and still (rider likely down)`);
    mech.push(helmetText(f));
    mech.push(f.sensor ? `detected by ${f.sensor}` : "reported by a bystander");
    // I: only what was reported. Never a diagnosis.
    const inj = [];
    if (f.injured != null) inj.push(`${f.injured >= 3 ? "3 or more" : f.injured} injured (bystander)`);
    if (f.scene && f.scene.bleeding === true) inj.push("heavy bleeding reported by bystander");
    const injText = inj.length ? inj.join("; ") + "; specific injuries unknown" : "unknown (no assessment yet)";
    // S
    const consc = !f.scene || f.scene.conscious == null ? "unknown" : f.scene.conscious ? "awake and talking (bystander)" : "NOT awake and talking (bystander)";
    const breath = !f.scene || f.scene.breathing == null ? "unknown" : f.scene.breathing ? "breathing (bystander)" : "NOT breathing (bystander)";
    // T
    const tx = [];
    if (f.bystanders) tx.push(`${f.bystanders} bystander${f.bystanders > 1 ? "s" : ""} helping on scene`);
    if (f.scene && f.scene.firstAid) tx.push(`first aid reported: ${f.scene.firstAid}`);
    const txText = tx.length ? tx.join("; ") : "none reported";
    // ETA and destination
    // An ETA is a road time only when it says so (lib/eta.js, from an OSRM matrix); anything else, including incidents
    // stored before ETAs carried a source, is the straight-line estimate and is labelled as one.
    const eta = opts.eta && isNum(opts.eta.min) ? opts.eta : isNum(i.etaMin) ? { min: i.etaMin, from: "crash site", source: i.etaSource } : null;
    const etaSource = eta ? (eta.source === "road" ? "road" : "estimate") : null;
    const plan = i.plan === "stabilise_then_transfer" ? "stabilise, then transfer" : i.plan === "direct" ? "direct" : null;
    const etaText = !eta ? "unknown" : etaSource === "road"
      ? `about ${eta.min} min by road from ${eta.from} (OSRM car travel time, no traffic; excludes time on scene)`
      : `about ${eta.min} min from ${eta.from} (estimate: straight-line distance × 1.35 at 45 km/h; excludes time on scene)`;
    // The simulated 108 ambulance (lib/ambulance.js), when one was assigned: never real, and labelled so everywhere.
    const amb = i.ambulance && i.ambulance.unitId ? i.ambulance : null;

    const h = {
      format: "ATMIST", rulesVersion: RULES.version, generatedAt: now, readyAt: isNum(opts.readyAt) ? opts.readyAt : now,
      age: { value: f.age, text: ageText, source: f.age != null ? "rider profile" : null },
      time: { injuryAt: i.t, clockIst: istClock(i.t), sinceMin, text: `${istClock(i.t)} IST (${sinceMin} min before this handover)` },
      mechanism: { text: mech.join(", "), speedKmh: f.speed, speedSource: f.speed == null ? null : f.speedFromBlackbox ? "blackbox" : "detector", peakG: f.peakG, tiltDeg: f.tilt, fallConfirmed: f.fall, helmet: f.helmet,
        helmetBy: f.helmetBy, helmetDisputed: f.helmetDisputed, helmetText: helmetText(f), detectedBy: f.sensor || "bystander" },
      injuries: { text: injText, injured: f.injured, bleeding: f.scene ? f.scene.bleeding ?? null : null },
      signs: { text: `conscious: ${consc}; breathing: ${breath}; ${hrText(f.hr, now)}`, conscious: f.scene ? f.scene.conscious ?? null : null, breathing: f.scene ? f.scene.breathing ?? null : null,
        heartRate: f.hr && f.hr.hr != null ? { bpm: f.hr.hr, at: f.hr.at, ageSec: f.hr.ageSec, source: f.hr.source, device: f.hr.device, simulated: f.hr.simulated, verified: false } : null },
      treatment: { text: txText, bystanders: f.bystanders, firstAid: f.scene ? f.scene.firstAid || null : null },
      blood: f.blood || "unknown", conditions: f.conditions || "none recorded",
      eta: { min: eta ? eta.min : null, from: eta ? eta.from : null, source: etaSource, text: etaText, hospitalName: i.hospitalName || null, plan },
      ambulance: amb ? { simulated: true, unitId: amb.unitId, base: amb.baseName, atSceneMin: amb.atSceneMin, source: amb.etaSource,
        text: `SIMULATED 108 (demo fleet, not a real ambulance): ${amb.unitId} from ${amb.baseName}, at scene about ${amb.atSceneMin} min after the alert (${amb.etaSource === "road" ? "road time" : "estimate"})` } : null,
      activation: { tier: act.tier, label: act.label },
    };
    h.prep = prepFrom(h, f, act, now);
    h.short = shortText(h, f);
    h.speak = speakText(h, f);
    h.sbar = sbarFrom(h, f, i);
    return h;
  }

  // "Before arrival" checklist for the receiving team: what to have ready, from this alert's data only. Every item says
  // what it rests on; none is a clinical order (the hospital's own protocols decide, e.g. its massive-transfusion and
  // head-injury pathways). Added 18 Dec 2026; not reviewed by a clinician.
  function prepFrom(h, f, act, now) {
    const items = [], sc = f.scene;
    const ready = h.eta.min != null ? istClock(now + h.eta.min * 60000) : null;
    items.push({ id: "team", text: `Trauma bay and team at the level your criteria give (suggested here: ${act.label})${ready ? `, ready by about ${ready} IST` : ""}`, basis: "suggested activation tier and ETA above" });
    if (f.blood) items.push({ id: "blood", text: `Group and cross-match on arrival; the rider's profile says ${f.blood} (self-reported, not verified)`, basis: "rider profile" });
    else items.push({ id: "blood", text: "Group and cross-match on arrival; blood group unknown", basis: "no blood group in the alert" });
    if (sc && sc.bleeding === true) items.push({ id: "mtp", text: "Heavy bleeding reported: consider readying your massive-transfusion protocol", basis: "bystander report" });
    const ac = has(f.conditions, RULES.anticoagulantWords);
    if (ac) items.push({ id: "reversal", text: `Profile mentions "${ac}": anticoagulant reversal per your protocol`, basis: "rider profile" });
    if (sc && sc.conscious === false) items.push({ id: "head", text: "Not awake and talking: head-injury pathway; check CT is free", basis: "bystander report" });
    else if (act.tier === "full") items.push({ id: "ct", text: "Check CT is free (suggested full activation)", basis: "suggested activation tier" });
    if (sc && sc.breathing === false) items.push({ id: "airway", text: "Not breathing reported: airway team ready", basis: "bystander report" });
    if (has(f.conditions, RULES.pregnancyWords)) items.push({ id: "obstetric", text: "Profile mentions pregnancy: tell the obstetric team", basis: "rider profile" });
    if (f.injured != null && f.injured >= 2) items.push({ id: "multiple", text: `${f.injured >= 3 ? "3 or more" : f.injured} injured reported: more than one patient may come`, basis: "bystander report" });
    return { items, note: "A checklist from this alert's data, not a clinical order. Your hospital's protocols decide." };
  }

  // SBAR handover in the C-ABCDE order of WHO's Community First Aid Responder (CFAR) pocket guide and the WHO-ICRC
  // Basic Emergency Care SBAR job aid: Situation, Background, Assessment, Recommendation, then the receiver repeats
  // the key points back. Same facts as the ATMIST above, laid out for a 108 crew or a voice handover; every finding
  // says who reported it, and what nobody assessed says "not assessed" (never "normal").
  function sbarFrom(h, f, i) {
    const sc = f.scene, by = " (bystander)";
    const pos = isNum(i.lat) && isNum(i.lon) ? `${+i.lat.toFixed(5)},${+i.lon.toFixed(5)}` : null;
    const hr = f.hr && f.hr.hr != null ? `HR ${f.hr.hr} bpm from ${f.hr.simulated ? "a SIMULATED wearable" : "the rider's wearable"}, not clinically verified` : "no reading";
    const assessment = [
      { key: "C", label: "Catastrophic bleeding", finding: sc && sc.bleeding === true ? "heavy bleeding reported" + by : "none reported (not assessed)" },
      { key: "A", label: "Airway", finding: "not assessed" },
      { key: "B", label: "Breathing", finding: !sc || sc.breathing == null ? "not assessed" : sc.breathing ? "breathing" + by : "NOT breathing" + by },
      { key: "C", label: "Circulation", finding: hr },
      { key: "D", label: "Disability", finding: !sc || sc.conscious == null ? "not assessed" : sc.conscious ? "awake and talking" + by : "NOT awake and talking" + by },
      { key: "E", label: "Exposure", finding: `${helmetText(f)}; injuries: ${h.injuries.text}` },
    ];
    const situation = `Two-wheeler crash at ${h.time.clockIst} IST, ${h.time.sinceMin} min ago${pos ? `, at ${pos}` : ""}, ${f.sensor ? "detected by " + f.sensor : "reported by a bystander"}. Suggested: ${h.activation.label}.`;
    const background = `Age ${h.age.text}; blood group ${h.blood}; known conditions (rider's profile): ${h.conditions}; mechanism: ${h.mechanism.text}; treatment so far: ${h.treatment.text}.`;
    const recommendation = `Take to ${h.eta.hospitalName || "a trauma-capable hospital (none confirmed yet)"}${h.eta.plan ? ` (${h.eta.plan})` : ""}; ETA ${h.eta.text}. The trauma-team level is a suggestion; the receiving team decides. Receiver: repeat back the key points.`;
    const text = [`S: ${situation}`, `B: ${background}`, `A: ${assessment.map(a => `${a.key} ${a.label}: ${a.finding}`).join("; ")}.`, `R: ${recommendation}`].join("\n");
    return { format: "SBAR", order: "C-ABCDE", situation, background, assessment, recommendation, readBack: true, text };
  }

  // ≤ 300 characters, for phones and SMS. Drops detail in a fixed order until it fits.
  function shortText(h, f) {
    const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
    const sc = f.scene;
    const m = ["2W crash", f.speed != null ? `${Math.round(f.speed)}km/h` : "speed?", f.peakG != null ? `${f.peakG}g` : null, f.fall ? "down" : null,
      helmetShort(f), f.sensor ? (f.sensor === "crash unit" ? "unit" : f.sensor === "Apple Watch fall detection" ? "watch" : "phone") : "bystander"].filter(Boolean).join(" ");
    const inj = f.injured != null || (sc && sc.bleeding) ? [f.injured != null ? `${f.injured >= 3 ? "3+" : f.injured} hurt` : null, sc && sc.bleeding ? "heavy bleeding" : null].filter(Boolean).join(", ") : "unknown";
    const s = (sc && sc.conscious != null ? (sc.conscious ? "awake" : "NOT awake") : "unknown") + (f.hr && f.hr.hr != null ? ` HR${f.hr.hr}${f.hr.simulated ? "(sim)" : "(wearable)"}` : "");
    const t = [f.bystanders ? `${f.bystanders} bystander` : null, sc && sc.firstAid ? "first aid" : null].filter(Boolean).join(", ") || "none";
    const eta = h.eta.min != null ? `ETA ~${h.eta.min}m${h.eta.source === "road" ? "(road)" : "(est)"}` : "ETA ?";
    const parts = [`[${h.activation.tier === "full" ? "FULL TEAM?" : h.activation.tier === "standby" ? "STANDBY?" : "ROUTINE"}]`,
      `A:${f.age != null ? clip(f.age, 12) : "?"}`, `T:${h.time.clockIst} IST`, `M:${m}`, `I:${inj}`, `S:${s}`, `T:${t}`,
      `Blood:${f.blood ? clip(f.blood, 8) : "?"}`];
    let cond = f.conditions ? `Hx:${f.conditions}` : null, dest = h.eta.hospitalName ? `${eta} ${h.eta.hospitalName}${h.eta.plan === "stabilise, then transfer" ? " (stabilise+transfer)" : ""}` : eta;
    const join = () => parts.concat(cond ? [cond] : [], [dest]).join(" ");
    let out = join();
    if (out.length > RULES.shortMaxChars && cond) { cond = clip(cond, Math.max(12, cond.length - (out.length - RULES.shortMaxChars))); out = join(); }
    if (out.length > RULES.shortMaxChars) { dest = clip(dest, Math.max(10, dest.length - (out.length - RULES.shortMaxChars))); out = join(); }
    return clip(out, RULES.shortMaxChars);
  }

  // For speechSynthesis: plain words, no abbreviations a voice would misread.
  function speakText(h, f) {
    const blood = f.blood ? String(f.blood).replace(/\+/g, " positive").replace(/-/g, " negative") : "unknown";
    const sc = f.scene;
    return [
      `Trauma pre-alert. Suggested: ${h.activation.label}.`,
      `Age ${f.age != null ? h.age.text : "unknown"}.`,
      `Crash at ${h.time.clockIst}, ${h.time.sinceMin} minutes ago.`,
      `Two-wheeler crash, ${f.speed != null ? `about ${Math.round(f.speed)} kilometres per hour` : "speed unknown"}${f.fall ? ", rider likely down" : ""}, ${f.helmet == null ? "helmet unknown" : f.helmetDisputed ? `helmet unclear, the ${f.helmetBy || "first report"} and the ${f.helmetDisputed.by} disagree` : `${f.helmet ? "helmet worn" : "no helmet"}${f.helmetBy ? " per " + f.helmetBy : ""}`}.`,
      f.injured != null || (sc && sc.bleeding) ? `Injuries: ${f.injured != null ? `${f.injured >= 3 ? "three or more" : f.injured} injured. ` : ""}${sc && sc.bleeding ? "Heavy bleeding reported. " : ""}Specific injuries unknown.` : "Injuries: unknown.",
      `Signs: ${sc && sc.conscious === false ? "not awake and talking, per bystander" : sc && sc.conscious ? "awake and talking, per bystander" : "consciousness unknown"}.`,
      f.hr && f.hr.hr != null ? `Heart rate ${f.hr.hr} from ${f.hr.simulated ? "a simulated wearable" : "the rider's wearable"}, not clinically verified.` : "",
      `Treatment: ${h.treatment.text}.`,
      `Blood group ${blood}.`,
      h.eta.min != null ? `Arriving in about ${h.eta.min} minutes${h.eta.hospitalName ? " at " + h.eta.hospitalName : ""}${h.eta.source === "road" ? ", road travel time" : ", estimated"}.` : "Arrival time unknown.",
    ].filter(Boolean).join(" ");
  }

  // ---------------- desk metrics (stored incidents only) ----------------
  const median = xs => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1); };
  const arrivedAtOf = i => (isNum(i.arrivedAt) ? i.arrivedAt : (i.timeline || []).find(e => /^patient arrived/.test(e.what))?.at ?? null);
  const ratio = (n, of) => ({ n, of, rate: of ? +(n / of).toFixed(3) : null });

  function metrics(incidents) {
    const list = Array.isArray(incidents) ? incidents : [];
    const accept = [], lead = [], arrivedSinceCrash = [];
    const tiers = { full: 0, standby: 0, routine: 0 }, decisions = { activated: 0, stood_down: 0 };
    const rules = { neededFull: 0, needed: 0, notNeeded: 0, notNeededFull: 0 }, desk = { needed: 0, neededActivated: 0, notNeeded: 0, notNeededActivated: 0 };
    let counted = 0;
    for (const i of list) {
      // A bystander report attached to an alert already on the desk is the same crash: count the crash once.
      if (!i || !isNum(i.t) || i.linkedTo) continue;
      counted++;
      const rec = isNum(i.receivedAt) ? i.receivedAt : i.t;
      if (i.acks && i.acks[0] && isNum(i.acks[0].at)) accept.push((i.acks[0].at - rec) / 60000);
      const arr = arrivedAtOf(i);
      if (arr != null) { lead.push((arr - rec) / 60000); arrivedSinceCrash.push((arr - i.t) / 60000); }
      const tier = (i.activation && TIERS[i.activation.tier] ? i.activation : activate(i)).tier;
      tiers[tier]++;
      if (i.team && decisions[i.team.status] != null) decisions[i.team.status]++;
      const need = i.outcome ? i.outcome.neededTraumaTeam : null;
      if (need === true) { rules.needed++; if (tier === "full") rules.neededFull++; desk.needed++; if (i.team?.status === "activated") desk.neededActivated++; }
      else if (need === false) { rules.notNeeded++; if (tier === "full") rules.notNeededFull++; desk.notNeeded++; if (i.team?.status === "activated") desk.notNeededActivated++; }
    }
    const within = arrivedSinceCrash.filter(m => m <= RULES.goldenHourMin).length;
    const outcomes = rules.needed + rules.notNeeded;
    return {
      incidents: counted,
      alertToAcceptMin: { n: accept.length, median: median(accept) },
      preAlertLeadMin: { n: lead.length, median: median(lead) },
      goldenHour: { n: arrivedSinceCrash.length, within, share: arrivedSinceCrash.length ? +(within / arrivedSinceCrash.length).toFixed(3) : null },
      tiers, decisions,
      outcomes,
      // Under-triage: needed the trauma team but was not suggested a full activation (share of those who needed it).
      // Over-triage: suggested a full activation but did not need it (share of those who did not).
      triage: outcomes ? {
        rules: { under: ratio(rules.needed - rules.neededFull, rules.needed), over: ratio(rules.notNeededFull, rules.notNeeded) },
        desk: { under: ratio(desk.needed - desk.neededActivated, desk.needed), over: ratio(desk.notNeededActivated, desk.notNeeded) },
      } : null,
    };
  }

  // SBAR for an incident on its own (the desk builds it inside build(); this is for pages and exports).
  const sbar = (i, opts = {}) => build(i, opts).sbar;
  return { RULES, TIERS, CRITERIA, NOTE, activate, checks, build, rank, metrics, facts, sceneOf, sbar, helmetOf, helmetText };
});
