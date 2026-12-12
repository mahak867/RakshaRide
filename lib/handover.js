/*
 * RakshaRide pre-arrival handover for the hospital desk (public/hospital.html). Pure functions, no I/O: runs in Node
 * (tests) and in the browser (global RRHandover).
 *
 *   const h = RRHandover.build(incident, { now: Date.now() });
 *   h.atmist      [{ key: "A", label: "Age", text, from }, ...]  Age, Time, Mechanism, Injuries, Signs, Treatment
 *   h.triggers    field-triage triggers found in the alert data, each with the criterion it matches
 *   h.tta         { consider, level, label }: "Consider trauma team activation" or not
 *   h.goldenHour  60 minutes from the crash: minutes left / over / stopped at arrival
 *   h.text        plain text to read over the phone, paste or print
 *   RRHandover.compare(a, b)                      priority order for the desk
 *   RRHandover.metrics(incidents, { levels })     the desk's "Today" numbers
 *
 * Everything comes from phone or crash-unit sensors, a bystander's answers or the rider's own profile. It is NOT a
 * clinical assessment, and every handover says so. Only whitelisted fields are read: the rider's phone number,
 * contact, rider id and tracking token are never output, and phone numbers or e-mail addresses typed into free text
 * (notes, conditions) are removed.
 *
 * Sources
 *  - ATMIST (Age, Time of incident, Mechanism, Injuries suspected, Signs, Treatment given): the pre-alert and handover
 *    format used by UK ambulance services. Handover formats are reviewed in Wood K, Crouch R, Rowland E, Pope C.
 *    Clinical handovers between prehospital and hospital staff: literature review. Emerg Med J 2015;32(7):577-581.
 *  - MIST (Mechanism and time of injury, Injuries found and suspected, Symptoms and signs, Treatment initiated): the
 *    prehospital handover taught in ATLS. American College of Surgeons. ATLS Student Course Manual, 10th ed. 2018.
 *  - Newgard CD, Fischer PE, Gestring M, et al. National guideline for the field triage of injured patients:
 *    recommendations of the National Expert Panel on Field Triage, 2021. J Trauma Acute Care Surg 2022;93(2):e49-e60
 *    (ACS Committee on Trauma; PMC9323557). Red criteria (high risk): e.g. unable to follow commands (motor GCS < 6),
 *    active bleeding needing a tourniquet or wound packing. Yellow criteria (moderate risk): mechanism (rider separated
 *    from transport vehicle with significant impact; vehicle telemetry consistent with severe injury; need for
 *    extrication) and EMS judgment (anticoagulant use, pregnancy > 20 weeks, older adults).
 *  - Sasser SM, Hunt RC, Faul M, et al. Guidelines for field triage of injured patients: recommendations of the
 *    National Expert Panel on Field Triage, 2011. MMWR Recomm Rep 2012;61(RR-1):1-20 (CDC). Step 3 (mechanism of
 *    injury) lists "motorcycle crash > 20 mph".
 *    Hospitals usually base their trauma team activation tiers on these criteria, so the desk only says "consider
 *    trauma team activation": the hospital's own activation policy and the trauma team leader decide.
 *  - Golden hour: Motor Vehicles Act 1988, s.2(12A) (inserted by the MV (Amendment) Act 2019): the hour after a
 *    traumatic injury when prompt care is most likely to prevent death. The evidence for a sharp 60-minute cut-off is
 *    weak (Lerner EB, Moscati RM. The golden hour: scientific fact or medical "urban legend"? Acad Emerg Med
 *    2001;8(7):758-760), so the desk shows it as a target, not a clinical rule.
 *  - Severity "critical" from the rider app and the crash unit means impact >= 8 g or speed >= 60 km/h
 *    (lib/detector.js, lib/unit-sim.js). 8 g is this project's own cut-off, not a validated injury threshold.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRHandover = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const MPH20_KMH = 20 * 1.609344;   // 32.19 km/h: "motorcycle crash > 20 mph"
  const HIGH_G = 8;                  // the app's and crash unit's own "critical" impact level
  const DOWN_TILT = 50;              // tilt the detector needs before it confirms a fall (stage 2)
  const DISCLAIMER = "From sensors / bystander, not a clinical assessment.";
  const VIA = {
    app: "rider app", sms: "SMS fallback from the rider app (no mobile data)", device: "bike crash unit", bystander: "bystander report (no app, anonymous)",
  };
  const ANTICOAG = /anti-?coag|blood[- ]?thinner|warfarin|acitrom|acenocoumarol|apixaban|eliquis|rivaroxaban|xarelto|dabigatran|pradaxa|edoxaban|heparin|ha?emophilia|bleeding disorder/i;
  const SOURCES = [
    { id: "atmist", text: "ATMIST pre-alert and handover (Age, Time, Mechanism, Injuries, Signs, Treatment), used by UK ambulance services. Review of handover formats: Wood K, Crouch R, Rowland E, Pope C. Emerg Med J 2015;32(7):577-581." },
    { id: "mist", text: "MIST prehospital handover taught in ATLS: American College of Surgeons, ATLS Student Course Manual, 10th ed., 2018." },
    { id: "ft2021", text: "Newgard CD, Fischer PE, Gestring M, et al. National guideline for the field triage of injured patients, 2021. J Trauma Acute Care Surg 2022;93(2):e49-e60 (ACS Committee on Trauma).", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9323557/" },
    { id: "ft2011", text: "Sasser SM, Hunt RC, Faul M, et al. Guidelines for field triage of injured patients, 2011. MMWR Recomm Rep 2012;61(RR-1):1-20 (CDC): motorcycle crash > 20 mph.", url: "https://www.cdc.gov/mmwr/preview/mmwrhtml/rr6101a1.htm" },
    { id: "golden", text: "Golden hour: Motor Vehicles Act 1988, s.2(12A), inserted in 2019. A planning target: Lerner EB, Moscati RM. Acad Emerg Med 2001;8(7):758-760." },
  ];

  const num = v => (v === null || v === undefined || v === "" || typeof v === "boolean" || !Number.isFinite(Number(v)) ? null : Number(v));
  const obj = v => (v && typeof v === "object" ? v : null);
  // Phone numbers (8+ digits, with spaces, dots, dashes or brackets) and e-mail addresses never reach the handover.
  const PHONE = /\+?\d[\d\s().-]{6,}\d/g, EMAIL = /[^\s@,;:()<>"']+@[^\s@,;:()<>"']+\.[a-z]{2,}/gi;
  const redact = s => String(s).replace(EMAIL, "[contact removed]").replace(PHONE, m => (m.replace(/\D/g, "").length >= 8 ? "[number removed]" : m));
  function clean(v, max = 160) {
    if (v == null || typeof v === "object") return "";
    const s = redact(String(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim());
    return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
  }
  const g1 = g => String(Math.round(g * 10) / 10);
  const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

  // ---- time ----------------------------------------------------------------------------------------------------
  // Clock time in a fixed offset (default IST, +05:30): deterministic on any machine, no time-zone database needed.
  function clock(t, o = {}, sec = false) {
    if (num(t) == null) return "--:--";
    const off = num(o.tzOffsetMin) ?? 330, d = new Date(Number(t) + off * MIN), p = n => String(n).padStart(2, "0");
    return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${sec ? ":" + p(d.getUTCSeconds()) : ""}`;
  }
  const zone = o => (o.tzLabel != null ? o.tzLabel : (num(o.tzOffsetMin) ?? 330) === 330 ? "IST" : "");
  const at = (t, o = {}) => clock(t, o) + (zone(o) ? " " + zone(o) : "");
  function dur(ms) {
    if (num(ms) == null) return "?";
    ms = Math.max(0, ms);
    if (ms < 90e3) return Math.round(ms / 1000) + " s";
    if (ms < HOUR) { const m = ms / MIN; return (m < 10 ? Math.round(m * 10) / 10 : Math.round(m)) + " min"; }
    const h = Math.floor(ms / HOUR), m = Math.floor((ms - h * HOUR) / MIN);
    return h + " h" + (m ? " " + m + " min" : "");
  }
  function ago(ms) {
    if (num(ms) == null) return "";
    if (ms < MIN) return "just now";
    if (ms < 2 * HOUR) return Math.floor(ms / MIN) + " min ago";
    if (ms < 2 * DAY) return dur(ms).replace(/ \d+ min$/, "") + " ago";
    return Math.floor(ms / DAY) + " days ago";
  }

  // ---- timeline facts ------------------------------------------------------------------------------------------
  const timeline = i => (Array.isArray(i.timeline) ? i.timeline.filter(e => obj(e) && num(e.at) != null) : []);
  const arrivedAt = i => { const e = timeline(i).find(e => /arrived/i.test(e.what || "")); return e ? Number(e.at) : null; };
  const closedAt = i => { const e = timeline(i).filter(e => /^closed\b/i.test(e.what || "")).pop(); return e ? Number(e.at) : null; };
  const crashAt = i => num(i.t) ?? num(i.receivedAt);
  // Alert received at the desk -> first acceptance (the same number as alert_to_accept_min in the iRAD export).
  function acceptMs(i) {
    const a = Array.isArray(i.acks) ? obj(i.acks[0]) : null, from = num(i.receivedAt) ?? crashAt(i);
    return a && num(a.at) != null && from != null ? Math.max(0, a.at - from) : null;
  }

  // Golden hour: 60 minutes from the crash (from the report for bystander reports: the crash time is not known).
  // It stops when the patient arrives, or when the alert is closed without an arrival.
  function goldenHour(i, now = Date.now()) {
    const start = crashAt(i) ?? now, end = start + HOUR, arr = arrivedAt(i);
    const stop = arr ?? (i.status === "closed" ? closedAt(i) : null);
    const elapsedMs = Math.max(0, (stop ?? now) - start), elapsedMin = Math.floor(elapsedMs / MIN), over = elapsedMs >= HOUR;
    const leftMin = over ? 0 : 60 - elapsedMin;
    return {
      startAt: start, endsAt: end, elapsedMs, elapsedMin, leftMin, over,
      overMin: over ? Math.max(1, Math.ceil((elapsedMs - HOUR) / MIN)) : 0,
      fraction: Math.max(0, Math.min(1, 1 - elapsedMs / HOUR)),
      stopped: stop != null, stoppedAt: stop, arrivedAt: arr, withinGoldenHour: arr != null ? arr - start <= HOUR : null,
      from: i.via === "bystander" ? "report" : "crash",
      level: stop != null ? "stopped" : over ? "over" : leftMin > 30 ? "ok" : leftMin > 10 ? "warn" : "crit",
    };
  }
  function ghText(g, o = {}) {
    if (g.arrivedAt != null) return `patient arrived ${g.elapsedMin} min after the ${g.from} (${g.withinGoldenHour ? "within" : "after"} the golden hour)`;
    if (g.stopped) return `closed ${g.elapsedMin} min after the ${g.from}`;
    if (g.over) return `over by ${g.overMin} min (ended ${at(g.endsAt, o)})`;
    return `${g.leftMin} min left (ends ${at(g.endsAt, o)})`;
  }

  // ---- what the alert says ---------------------------------------------------------------------------------------
  function readNotes(i) {
    const raw = clean(i.notes, 200), unitDirect = /phone did not answer/i.test(raw);
    const other = unitDirect ? "" : raw.replace(/\b(unconscious|heavy bleeding)\b/gi, "").replace(/\s*,\s*(,\s*)+/g, ", ").replace(/^[\s,;]+|[\s,;]+$/g, "");
    return { raw, unconscious: /\bunconscious\b/i.test(raw), bleeding: /\bheavy bleeding\b/i.test(raw), unitDirect, other };
  }
  const isUnit = i => { const d = obj(i.detector) || {}; return d.source === "device" || d.source === "unit" || i.via === "device"; };

  // "two-wheeler crash, ~55 km/h, impact 9.3 g, rider down" from the detector numbers.
  function mechanism(i) {
    const d = obj(i.detector) || {}, n = readNotes(i), via = VIA[i.via] ? i.via : "app";
    const v = num(d.speedBeforeKmh), g = num(d.peakG), tilt = num(d.tiltDeg), unit = isUnit(i), sensor = v != null || g != null || tilt != null;
    if (via === "bystander") {
      return { text: "Road crash reported by a bystander" + (n.other ? ` ("${n.other}")` : ""), detail: "no sensor data", source: VIA.bystander, sensor: false, unit: false, down: false };
    }
    const bits = ["Two-wheeler crash"], down = tilt != null && tilt >= DOWN_TILT;
    if (v != null && v > 0) bits.push(`~${Math.round(v)} km/h`);
    if (g != null) bits.push(`impact ${g1(g)} g`);
    if (down) bits.push(unit ? "bike down" : "rider down");
    let text = bits.join(", ");
    if (!sensor) text += via === "sms" ? " (the SMS carries no sensor numbers)" : " (no sensor numbers received)";
    const detail = tilt != null ? `${unit ? "frame" : "phone"} tilted ${Math.round(tilt)}°${down ? ", then still" : ""}` : "";
    const source = unit ? (n.unitDirect ? "bike crash unit; it sent the alert itself because the phone did not answer" : "bike crash unit, relayed by the rider's phone")
      : via === "sms" ? VIA.sms : sensor ? "rider's phone sensors" : VIA.app;
    return { text, detail, source, sensor, unit, down };
  }

  // Field-triage triggers in the alert data. tier: "high-risk" (red criteria, reported by people at the scene),
  // "mechanism" (yellow criteria), "risk-factor" (EMS judgment, from the rider's own profile), "resource".
  function triggers(i) {
    const d = obj(i.detector) || {}, n = readNotes(i), out = [], via = VIA[i.via] ? i.via : "app";
    const v = num(d.speedBeforeKmh), g = num(d.peakG), who = via === "bystander" ? "bystander" : "alert note";
    const add = (id, tier, from, text, basis) => out.push({ id, tier, from, text, basis });
    if (n.unconscious) add("consciousness", "high-risk", who, "Not awake and talking, says the bystander: possible reduced consciousness",
      "2021 field triage guideline, red criterion: unable to follow commands (motor GCS < 6). Lay report: confirm clinically.");
    if (n.bleeding) add("bleeding", "high-risk", who, "Heavy bleeding reported",
      "2021 field triage guideline, red criterion: active bleeding needing a tourniquet or wound packing. Lay report: confirm clinically.");
    if (v != null && v > MPH20_KMH) add("speed", "mechanism", "sensor", `Two-wheeler crash at ~${Math.round(v)} km/h, over 20 mph (32 km/h)`,
      "Motorcycle crash > 20 mph: CDC field triage guideline 2011, step 3. The 2021 guideline: rider separated from the vehicle with significant impact.");
    if (g != null && g >= HIGH_G) add("impact", "mechanism", "sensor", `High-energy impact: peak ${g1(g)} g`,
      "2021 field triage guideline: vehicle telemetry consistent with severe injury. 8 g is this app's own cut-off, not a validated injury threshold.");
    if (via !== "bystander" && v == null && g == null && i.severity === "critical") add("app-critical", "mechanism", "sensor",
      "The rider's app rated the crash critical (impact of 8 g or more, or 60 km/h or more); the numbers did not arrive",
      "2021 field triage guideline: vehicle telemetry consistent with severe injury.");
    if (/\b(thrown|ejected|flung)\b/i.test(n.raw)) add("ejection", "mechanism", who, "Rider thrown from the vehicle",
      "2021 field triage guideline: rider separated from the vehicle with significant impact (2011: ejection).");
    if (/\brun over\b/i.test(n.raw)) add("run-over", "mechanism", who, "Run over", "2021 field triage guideline: thrown, run over, or with significant impact.");
    if (/\b(trapped|entrapped|pinned)\b/i.test(n.raw)) add("entrapment", "mechanism", who, "Trapped: may need extrication", "2021 field triage guideline: need for extrication of an entrapped patient.");
    const inj = num(i.injured);
    if (inj != null && inj >= 3) add("casualties", "resource", who, `${via === "bystander" && inj === 3 ? "3 or more" : inj} people injured`,
      "More than one patient: plan staff, beds and blood for several casualties (local major-incident policy).");
    const p = obj(i.patient), age = p ? parseInt(p.age, 10) : NaN, cond = p ? clean(p.conditions, 200) : "";
    if (age >= 65 && age < 130) add("age", "risk-factor", "profile", `Age ${age}`,
      "2021 field triage guideline: older adults (65+) get stricter thresholds (e.g. systolic BP < 110 mmHg) as their injuries are easily under-triaged.");
    if (ANTICOAG.test(cond)) add("anticoagulant", "risk-factor", "profile", "Blood thinner or bleeding disorder in the rider's profile", "2021 field triage guideline, EMS judgment: anticoagulant use.");
    if (/pregnan/i.test(cond)) add("pregnancy", "risk-factor", "profile", "Pregnancy in the rider's profile", "2021 field triage guideline, EMS judgment: pregnancy over 20 weeks.");
    return out;
  }
  function ttaOf(list) {
    if (list.some(t => t.tier === "high-risk")) return { consider: true, level: "high-risk", label: "Consider trauma team activation", why: "high-risk sign reported from the scene" };
    if (list.some(t => t.tier === "mechanism")) return { consider: true, level: "mechanism", label: "Consider trauma team activation", why: "mechanism of injury" };
    if (list.some(t => t.tier === "risk-factor")) return { consider: false, level: "risk-factor", label: "Risk factors: lower the threshold for trauma team activation", why: "" };
    return { consider: false, level: null, label: "No field-triage trigger in the alert data", why: "this does not rule out serious injury" };
  }

  const SEV_TEXT = { critical: "CRITICAL", serious: "SERIOUS", minor: "MINOR" };
  const STATUS_TEXT = { alerted: "awaiting accept", accepted: "accepted", arrived: "arrived", closed: "closed" };
  const PLAN_TEXT = { direct: "direct", stabilise_then_transfer: "stabilise, then transfer to a trauma centre" };

  // ---- the handover ----------------------------------------------------------------------------------------------
  function build(i, o = {}) {
    i = obj(i) || {};
    const now = num(o.now) ?? Date.now(), via = VIA[i.via] ? i.via : "app", n = readNotes(i), m = mechanism(i);
    const trig = triggers(i), tta = ttaOf(trig), gh = goldenHour(i, now), p = obj(i.patient);
    const t0 = crashAt(i) ?? now, alertAt = num(i.receivedAt) ?? t0, injured = num(i.injured), bys = num(i.bystanders) || 0;
    const patient = {
      name: p ? clean(p.name, 60) : "", age: p ? clean(p.age, 20) : "",
      blood: clean(i.blood, 8) || (p ? clean(p.blood, 8) : ""), conditions: p ? clean(p.conditions, 160) : "",
    };
    const injuredText = injured != null ? `${via === "bystander" && injured === 3 ? "3 or more" : injured} ${injured === 1 ? "person" : "people"} injured` : "";
    const atmist = [];
    const row = (key, label, text, from) => atmist.push({ key, label, text, from: from || "" });

    row("A", "Age", patient.age || "Not known", patient.age ? "rider profile, self-reported" : via === "bystander" ? "bystander report" + (injured > 1 ? ", " + injuredText : "") : "no rider profile");
    const delay = alertAt - t0;
    const time = {
      crashAt: t0, alertAt, at: at(t0, o), ago: ago(now - t0),
      note: via === "bystander" ? "time of the report; the crash time is not known" : delay >= 1000 ? `alert reached the desk ${dur(delay)} after the crash` : "",
    };
    row("T", "Time", `${time.at} (${time.ago})${time.note ? "; " + time.note : ""}`);
    row("M", "Mechanism", m.text + (m.detail ? ` (${m.detail})` : ""), m.source);
    const inj = [];
    if (via === "bystander") {
      if (n.bleeding) inj.push("heavy bleeding reported");
      if (injuredText) inj.push(injuredText);
      if (i.hasPhoto) inj.push("scene photo on the desk");
      inj.push("no clinical assessment yet");
    } else {
      if (n.bleeding) inj.push("heavy bleeding reported");
      inj.push("not known: sensors cannot see injuries");
      if (tta.consider) inj.push("the mechanism suggests possible serious injury until assessed");
    }
    row("I", "Injuries", cap(inj.join("; ")), via === "bystander" ? "bystander" : "");
    const sig = [];
    if (n.unconscious) sig.push("not awake and talking (bystander)");
    else if (via === "bystander") sig.push("responsiveness not reported");
    if (via !== "bystander") sig.push(m.unit && n.unitDirect ? "phone did not answer; the crash unit sent the SOS after its 15 s wait" : "rider did not cancel the 20 s crash alarm");
    if (m.down) sig.push(m.unit ? "no movement of the bike after the fall (crash unit)" : "no movement after the fall (phone sensors)");
    if (bys > 0) sig.push(`${bys} bystander${bys > 1 ? "s" : ""} helping on scene`);
    sig.push("no vital signs available");
    row("S", "Signs", cap(sig.join("; ")));
    row("T", "Treatment", "None known" + (bys > 0 ? "; a bystander is with the casualty (first aid not reported)" : "; no responder report yet"));

    const ack = Array.isArray(i.acks) ? obj(i.acks[0]) : null, aMs = acceptMs(i), arr = arrivedAt(i), cl = closedAt(i);
    let status = STATUS_TEXT[i.status] || "awaiting accept";
    if (ack && num(ack.at) != null) status = `accepted ${at(ack.at, o)} by ${clean(ack.by, 60) || "hospital"}; alert to accept ${dur(aMs)}`;
    if (arr != null) status += `; patient arrived ${at(arr, o)}`;
    if (i.status === "closed") status += `; closed${cl != null ? " " + at(cl, o) : ""}`;
    const lat = num(i.lat), lon = num(i.lon), hasLoc = lat != null && lon != null;
    const location = {
      lat, lon, text: hasLoc ? `${lat.toFixed(5)}, ${lon.toFixed(5)}` : "not known",
      mapUrl: hasLoc ? `https://maps.google.com/?q=${lat.toFixed(5)},${lon.toFixed(5)}` : "",
    };
    const hospital = {
      name: clean(i.hospitalName, 80), etaMin: num(i.etaMin), plan: PLAN_TEXT[i.plan] ? i.plan : null,
      planText: PLAN_TEXT[i.plan] || "no plan", reason: clean(i.reason, 200),
    };
    const h = {
      id: clean(i.id, 20), code: clean(i.id, 20).slice(0, 6).toUpperCase(), status: STATUS_TEXT[i.status] ? i.status : "alerted",
      severity: SEV_TEXT[i.severity] ? i.severity : null, severityText: SEV_TEXT[i.severity] || "SEVERITY NOT KNOWN",
      severityFrom: via === "bystander" ? "from the bystander's answers" : "app estimate from sensors",
      via, viaText: m.source, disclaimer: DISCLAIMER, generatedAt: now, generated: at(now, o),
      atmist, age: atmist[0].text, time, mechanism: m, injuries: atmist[3].text, signs: atmist[4].text, treatment: atmist[5].text,
      notes: n, injured, injuredText, bystanders: bys, patient, triggers: trig, tta, goldenHour: gh, ghText: ghText(gh, o),
      acceptMs: aMs, acceptedAt: ack ? num(ack.at) : null, arrivedAt: arr, statusText: status, location, hospital,
      timeline: timeline(i).map(e => ({ at: Number(e.at), clock: clock(e.at, o, true), what: clean(e.what, 140) })),
    };
    h.text = toText(h);
    return h;
  }

  function toText(h) {
    const L = [
      `RAKSHARIDE PRE-ARRIVAL HANDOVER (ATMIST): alert ${h.code}`,
      h.disclaimer,
      "",
      `${h.severityText} (${h.severityFrom})${h.tta.consider ? ` | ${h.tta.label.toUpperCase()} (${h.tta.why})` : ""}`,
      h.hospital.name ? `To ${h.hospital.name}, ${h.hospital.planText}; ~${h.hospital.etaMin ?? "?"} min from the scene (estimate)` : "No hospital matched",
      `Golden hour${h.goldenHour.from === "report" ? " (counted from the report)" : ""}: ${h.ghText}`,
      "",
    ];
    for (const x of h.atmist) L.push(`${x.key}  ${x.label.padEnd(10)} ${x.text}${x.from ? ` (${x.from})` : ""}`);
    L.push("");
    if (h.triggers.length) {
      L.push(h.tta.consider ? "Trauma triggers (field triage criteria; your trauma team activation policy decides):" : `Trauma triggers: ${h.tta.label.toLowerCase()}.`);
      for (const t of h.triggers) L.push(`- ${t.text}. [${t.basis}]`);
    } else L.push(`Trauma triggers: none in the alert data (${h.tta.why}).`);
    L.push("");
    if (h.patient.name) L.push(`Patient: ${h.patient.name} (rider profile)`);
    L.push(`Blood group: ${h.patient.blood ? h.patient.blood + " (self-reported, not cross-matched)" : "not known"}`);
    if (h.patient.conditions) L.push(`Known conditions: ${h.patient.conditions} (self-reported)`);
    L.push(`Location: ${h.location.text}${h.location.mapUrl ? "  " + h.location.mapUrl : ""}`);
    L.push(`Alert via: ${h.viaText}`);
    L.push(`Status: ${h.statusText}`);
    L.push(`Generated ${h.generated} by the RakshaRide hospital desk.`);
    return L.join("\n");
  }

  // ---- priority order ----------------------------------------------------------------------------------------------
  // Alerts waiting to be accepted first, then accepted, arrived and closed. Within the open groups: critical first,
  // then high-risk signs, then mechanism triggers, then the oldest crash (least golden hour left). Arrived and closed:
  // newest first. Nothing here depends on the clock, so the order only changes when the data does.
  const GROUP = { alerted: 0, accepted: 1, arrived: 2, closed: 3 }, SEVR = { critical: 0, serious: 1, minor: 2 };
  function rank(i) {
    const lvl = ttaOf(triggers(i)).level;
    return { group: GROUP[i.status] ?? 0, sev: SEVR[i.severity] ?? 1, tta: lvl === "high-risk" ? 0 : lvl === "mechanism" ? 1 : 2, t: crashAt(i) ?? 0 };
  }
  function compare(a, b) {
    const x = rank(a), y = rank(b);
    if (x.group !== y.group) return x.group - y.group;
    const id = String(a.id || "").localeCompare(String(b.id || ""));
    if (x.group >= 2) return y.t - x.t || id;
    return x.sev - y.sev || x.tta - y.tta || x.t - y.t || id;
  }

  // ---- "Today" numbers ---------------------------------------------------------------------------------------------
  const startOfDay = (now, o = {}) => { const off = (num(o.tzOffsetMin) ?? 330) * MIN; return Math.floor((now + off) / DAY) * DAY - off; };
  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y), k = s.length >> 1;
    return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
  }
  // levels: { hospitalId: traumaLevel } (from /api/hospitals). since: start of "today" (default: midnight IST).
  function metrics(list, o = {}) {
    const now = num(o.now) ?? Date.now(), since = num(o.since) ?? startOfDay(now, o), lv = obj(o.levels) || {};
    const all = (Array.isArray(list) ? list : []).filter(obj), today = all.filter(i => (num(i.receivedAt) ?? crashAt(i) ?? -Infinity) >= since);
    const acc = today.map(acceptMs).filter(x => x != null), arrivals = all.filter(i => (arrivedAt(i) ?? -Infinity) >= since);
    const crit = today.filter(i => i.severity === "critical"), known = crit.filter(i => num(lv[i.hospitalId]) != null), toTC = known.filter(i => lv[i.hospitalId] <= 2);
    return {
      since, alerts: today.length, critical: crit.length, awaiting: all.filter(i => (i.status || "alerted") === "alerted").length,
      accepted: acc.length, medianAcceptMs: median(acc),
      arrivals: arrivals.length, arrivalsInGoldenHour: arrivals.filter(i => goldenHour(i, now).withinGoldenHour).length,
      criticalToTrauma: toTC.length, criticalKnownLevel: known.length, criticalToTraumaPct: known.length ? Math.round(100 * toTC.length / known.length) : null,
    };
  }

  return {
    build, toText, mechanism, triggers, tta: ttaOf, goldenHour, ghText, acceptMs, arrivedAt, closedAt, compare, rank, metrics, median,
    clock, at, dur, ago, clean, redact, startOfDay, DISCLAIMER, SOURCES, MPH20_KMH, HIGH_G, HOUR,
  };
});
