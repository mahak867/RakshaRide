/* NEMSIS v3.5-style view of a Fall Guard alert, for EMS systems and researchers who use the US national EMS data
 * standard. Pure functions, no I/O; used by lib/core.js for GET /api/export/nemsis.json.
 *
 *   N.record(incident, { activation })  -> { id, elements: { "eScene.11": ..., ... }, notes: {...}, extra: {...} }
 *   N.exportAll(incidents, { now, activate })  -> { standard, conformance, generatedAt, elements: MAP, records: [...] }
 *
 * Why NEMSIS: it is the most widely used open EMS data dictionary, and v3.5 has an "ACN" group (eInjury.11-29) made
 * for automatic crash notifications, which is what a Fall Guard alert is. Mapping our fields to its element IDs lets an
 * EMS agency, a 108 operator or a researcher line our data up with patient-care records without guessing.
 *
 * What we read (NEMSIS Technical Assistance Center, nemsis.org, v3.5.0 data dictionary pages, read 16 Dec 2026):
 *  - element IDs and names: the EMSDataSet XSD pages for eTimes, eScene, eInjury and eDisposition;
 *  - eScene.11 format "latitude,longitude", up to 6 decimals; eTimes date/time with a required time-zone offset;
 *  - eScene.06 codes 2707001 Multiple / 2707005 Single; eSituation.02 code 9922005 Yes (possible injury, judged from
 *    the mechanism, not from an actual injury); YesNoValues 9923003 Yes (the type of eInjury.21 and eInjury.23);
 *  - 2021 field-triage codes for eInjury.03 and eInjury.04 (NEMSIS "Trauma Triage Criteria eInjury.03/.04" sheet);
 *  - the NEMSIS "Motor Vehicle Crash, Motorcycle" case definition (eInjury.01, ICD-10-CM V20-V29), which is why we
 *    leave eInjury.01 empty: the right code needs facts the alert does not have.
 * NEMSIS publishes the dictionary openly; we found no licence or terms on those pages, so we copy only element IDs,
 * element names and code values (needed to interoperate), not its definitions.
 *
 * Honest limits: this is JSON keyed by NEMSIS element IDs, not NEMSIS XML, and it has not been run through the NEMSIS
 * schematron. Most of a patient-care record (vitals, procedures, crew) comes from the ambulance crew, not from us.
 * Every code we set is a SUGGESTION from sensor data or a lay bystander, and is labelled so in notes.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRNemsis = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  // NEMSIS date/time: yyyy-mm-ddThh:mm:ss(.sss)+hh:mm. We give India time (IST, +05:30).
  const dt = t => (isNum(t) ? new Date(t + 19800e3).toISOString().replace(/\.\d+Z$/, "+05:30") : null);
  const gps = (lat, lon) => (isNum(lat) && isNum(lon) ? `${+lat.toFixed(6)},${+lon.toFixed(6)}` : null);

  // Every element we fill, with where the value comes from. Names as in the v3.5.0 data dictionary.
  const MAP = [
    { id: "eTimes.11", name: "Patient Arrived at Destination Date/Time", from: "the receiving desk's \"Arrived\" press" },
    { id: "eScene.06", name: "Number of Patients at Scene", from: "bystander's count of injured (1 = Single, 2 or more = Multiple)" },
    { id: "eScene.11", name: "Scene GPS Location", from: "crash position (phone GPS, crash unit or bystander's phone)" },
    { id: "eSituation.02", name: "Possible Injury", from: "always Yes for a crash alert: a two-wheeler crash is a mechanism that may injure" },
    { id: "eInjury.03", name: "Trauma Triage Criteria (High Risk for Serious Injury)", from: "red proxies of lib/handover.js (bystander: not awake and talking; heavy bleeding)" },
    { id: "eInjury.04", name: "Trauma Triage Criteria (Moderate Risk for Serious Injury)", from: "yellow proxies of lib/handover.js (sensor-confirmed fall; anticoagulant in the rider's profile)" },
    { id: "eInjury.11", name: "ACN System/Company Providing ACN Data", from: "constant: Fall Guard (prototype)" },
    { id: "eInjury.12", name: "ACN Incident ID", from: "Fall Guard alert id" },
    { id: "eInjury.14", name: "Date/Time of ACN Incident", from: "crash time" },
    { id: "eInjury.15", name: "ACN Incident Location", from: "crash position, written like eScene.11 (format of this element assumed, not read)" },
    { id: "eInjury.23", name: "ACN High Probability of Injury", from: "Yes only when a red proxy fired; left out otherwise (no red proxy is not a low probability)" },
    { id: "eDisposition.01", name: "Destination/Transferred To, Name", from: "the hospital that accepted (or was asked first)" },
  ];

  // lib/handover.js activation reason id -> 2021 NEMSIS triage code. Reasons not listed here are not coded (see notes).
  const TRIAGE = {
    not_awake: { el: "eInjury.03", code: "2903041", label: "Unable to follow commands (motor GCS < 6)", proxy: "a lay bystander's answer to \"awake and talking?\", not a GCS score" },
    heavy_bleeding: { el: "eInjury.03", code: "2903023", label: "Active bleeding requiring a tourniquet or wound packing with continuous pressure", proxy: "a lay report of heavy bleeding; nobody has assessed it" },
    fall: { el: "eInjury.04", code: "2904035", label: "Rider separated from transport vehicle with significant impact", proxy: "sensor-confirmed fall; the sensors cannot tell whether the rider separated from the bike" },
    anticoagulant: { el: "eInjury.04", code: "2904019", label: "Anticoagulant use", proxy: "the rider's own profile text (antiplatelet drugs included); not checked by a clinician" },
  };
  const NOT_CODED = {
    speed: "speed over 20 mph is the 2011 criterion \"Motorcycle Crash > 20 MPH\", which the 2021 list dropped; not coded",
    pregnancy: "the 2021 code is \"Pregnancy > 20 weeks\" and the weeks are not known; not coded",
    multiple_injured: "a local rule, not a field-triage criterion; shown in eScene.06 instead",
  };
  const CODES = { single: "2707005", multiple: "2707001", possibleInjuryYes: "9922005", yes: "9923003" };

  function record(i, opts = {}) {
    const act = opts.activation || i.activation || null;
    const reasons = act && Array.isArray(act.reasons) ? act.reasons : [];
    const el = {}, notes = {};
    if (isNum(i.arrivedAt)) el["eTimes.11"] = dt(i.arrivedAt);
    const injured = i.scene && isNum(i.scene.injured) ? i.scene.injured : isNum(i.injured) ? i.injured : null;
    if (injured != null) { el["eScene.06"] = injured >= 2 ? CODES.multiple : CODES.single; notes["eScene.06"] = "bystander's count, not checked"; }
    const pos = gps(i.lat, i.lon);
    if (pos) el["eScene.11"] = pos;
    el["eSituation.02"] = CODES.possibleInjuryYes;
    // eInjury.01 (Cause of Injury) is left to the crew or the coder: NEMSIS's motorcycle-crash case definition uses
    // ICD-10-CM V20-V29, and the exact code needs the collision partner, rider or passenger, and vehicle subtype.
    notes["eInjury.01"] = "not set: an ICD-10-CM code in V20-V29 (NEMSIS case definition \"Motor Vehicle Crash, Motorcycle\") needs the collision partner, rider or passenger and vehicle subtype, which the alert does not know";
    const tri = { "eInjury.03": [], "eInjury.04": [] };
    for (const r of reasons) {
      const m = TRIAGE[r.id];
      if (m) { tri[m.el].push(m.code); (notes[m.el] = notes[m.el] || []).push(`${m.code} ${m.label}: proxy, ${m.proxy}`); }
      else if (NOT_CODED[r.id]) (notes.notCoded = notes.notCoded || []).push(`${r.id}: ${NOT_CODED[r.id]}`);
    }
    for (const k of ["eInjury.03", "eInjury.04"]) if (tri[k].length) el[k] = tri[k];
    el["eInjury.11"] = "Fall Guard (prototype)";
    el["eInjury.12"] = String(i.id);
    if (isNum(i.t)) el["eInjury.14"] = dt(i.t);
    if (pos) el["eInjury.15"] = pos;
    if (tri["eInjury.03"].length) { el["eInjury.23"] = CODES.yes; notes["eInjury.23"] = "suggested from the red proxies above, not from a clinical assessment"; }
    if (i.hospitalName) el["eDisposition.01"] = String(i.hospitalName);
    // Things NEMSIS has elements for but whose code lists we did not read, plus Fall Guard-only fields: plain values.
    const d = i.detector || {};
    const extra = {
      detectedBy: i.via || "app", vehicle: "two-wheeler", alertReceivedAt: dt(isNum(i.receivedAt) ? i.receivedAt : i.t),
      helmet: typeof i.helmet === "boolean" ? i.helmet : null, peakG: isNum(d.peakG) ? d.peakG : null, speedBeforeKmh: isNum(d.speedBeforeKmh) ? d.speedBeforeKmh : null,
      activationSuggested: act ? act.tier : null, status: i.status || null,
      ambulance: i.ambulance && i.ambulance.unitId ? { simulated: true, unitId: i.ambulance.unitId, note: "SIMULATED demo fleet: its times are projections, so none is put in eTimes" } : null,
    };
    return { id: String(i.id), elements: el, notes, extra };
  }

  function exportAll(incidents, opts = {}) {
    const now = isNum(opts.now) ? opts.now : Date.now();
    const activate = typeof opts.activate === "function" ? opts.activate : null;
    return {
      standard: "NEMSIS v3.5.0 element IDs (EMS DataSet), nemsis.org",
      conformance: "JSON keyed by NEMSIS element IDs, not NEMSIS XML; not validated against the NEMSIS schematron. Codes are suggestions from sensors and lay bystanders; the ambulance crew's patient-care record is the source of truth.",
      generatedAt: dt(now),
      elements: MAP.map(m => ({ ...m })),
      records: (incidents || []).map(i => record(i, { activation: i.activation || (activate ? activate(i) : null) })),
    };
  }

  return { MAP, TRIAGE, NOT_CODED, CODES, record, exportAll, dt };
});
