/* PROPOSAL ONLY: a JSON message RakshaRide could push to ERSS 112 (docs/erss-push.md). Nothing calls this from the
 * server or the app, and no 112 control room receives it: there is no integration with ERSS, 108 or 1033.
 * Pure functions, no I/O: require() in Node, window.RRErss in a page.
 *
 *   X.payload(incident, { now })  -> the proposed push message for one alert
 *   X.nhaiTargets(t)              -> the NHAI Care response clocks measured from t (ms)
 *
 * Why a proposal: the MHA ERSS 2.0 guidelines (Jan 2026, s.3) recommend a Push API ("External systems send data to
 * ERSS 2.0 in real-time when an incident occurs") and list IoT signals as a channel (s.1.3), but define no field list
 * or data format. So every field name below is ours, for discussion with C-DAC / the state's ERSS team.
 * https://www.mha.gov.in/files/inline-documents/GuidelinesERSS20_03112026.pdf
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./edar.js"));
  else root.RRErss = factory(root.RREdar || null);
})(typeof self !== "undefined" ? self : this, function (ED) {
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const ist = t => (isNum(t) ? new Date(t + 19800e3).toISOString().replace(/\.\d+Z$/, "+05:30") : null);
  const MIN = 60e3;

  const FORMAT = "raksharide-erss-push/proposal-0";
  // NHAI Incident Management System on NHAI Care (reported Aug 2026): accept the alert in 1 min, ambulance moving in
  // 2 min, on site in 10 min within 10 km of the unit, victim at the nearest hospital within 1 h.
  // https://swarajyamag.com/infrastructure/nhai-mandates-10-minute-ambulance-response-within-10-km-of-highway-accidents-links-delays-to-rs-10000-penalty
  const NHAI = { acceptMin: 1, movingMin: 2, onSiteMin: 10, onSiteWithinKm: 10, atHospitalMin: 60 };
  // Helplines: 112 (ERSS), 108 (National Ambulance Service), 1033 (NHAI national-highway helpline). The Supreme Court
  // (26 May 2026, WP(C) 726/2024, para 12(a)) ordered 108, 1033 and others merged into 112; until a state has done it,
  // 1033 stays the national-highway number.
  const HELPLINES = [
    { number: "112", name: "ERSS (all emergencies)" },
    { number: "108", name: "National Ambulance Service" },
    { number: "1033", name: "NHAI national-highway helpline (for crashes on a national highway, e.g. NH-16)" },
  ];
  // How the alert started, in eCall's terms (automatic or manual activation).
  const ACTIVATION = { undefined: "automatic", device: "automatic", sms: "automatic", provisional: "automatic", bystander: "manual" };
  const SOURCE = { undefined: "rider_phone_app", device: "crash_unit", sms: "rider_phone_sms_fallback", provisional: "rider_phone_silent_after_impact", bystander: "bystander_web_report" };

  /** NHAI Care clocks measured from t (when the alert was received). They apply only on national highways. */
  function nhaiTargets(t) {
    if (!isNum(t)) return null;
    return {
      applies: "national highways only (NHAI Care)",
      accept_by_ist: ist(t + NHAI.acceptMin * MIN),
      ambulance_moving_by_ist: ist(t + NHAI.movingMin * MIN),
      on_site_by_ist: ist(t + NHAI.onSiteMin * MIN), on_site_rule: `within ${NHAI.onSiteWithinKm} km of the unit`,
      at_hospital_by_ist: ist(t + NHAI.atHospitalMin * MIN),
    };
  }

  const helmetUse = i => (typeof i.helmet !== "boolean" ? "unknown"
    : i.helmetDisputed && typeof i.helmetDisputed.helmet === "boolean" && i.helmetDisputed.helmet !== i.helmet ? "disputed" : i.helmet ? "worn" : "not_worn");

  /** The proposed push message for one alert. Never carries the tracking token, desk links or the rider's name or phone. */
  function payload(i, { now = Date.now() } = {}) {
    i = i || {};
    const received = isNum(i.receivedAt) ? i.receivedAt : i.t;
    const hu = helmetUse(i);
    const eDAR = ED ? ED.formCols(i, hu) : ["", "", ""];
    const accepted = ["accepted", "arrived"].includes(i.status);
    return {
      format: FORMAT,
      proposal: true,
      note: "PROPOSAL: field names are RakshaRide's own. MHA ERSS 2.0 defines no push fields. Not sent to any 112 system.",
      test: !!i.demo,
      sent_at_ist: ist(now),
      event: { type: "road_crash", vehicle: "two_wheeler", id: i.id || null, activation: ACTIVATION[i.via] || "automatic", source: SOURCE[i.via] || "rider_phone_app" },
      time: { crash_ist: ist(i.t), received_ist: ist(received) },
      location: isNum(i.lat) && isNum(i.lon) ? { lat: +i.lat.toFixed(6), lon: +i.lon.toFixed(6), datum: "WGS84" } : null,
      casualty: {
        severity_suggested: i.severity || null,   // the app's suggestion, never "fatal"
        injured_reported: isNum(i.injured) ? i.injured : null,
        helmet: hu,
        blood_group: i.blood || null,             // only if the rider chose to share it
        rider_says_ok: !!i.riderOk,
      },
      destination: i.hospitalName ? {
        hospital_id: i.hospitalId || null, hospital_name: i.hospitalName,
        accepted, pm_rahat_designated: i.pmRahat ? i.pmRahat.designated : null,
        eta_min: isNum(i.etaMin) ? i.etaMin : null, eta_source: i.etaSource === "road" ? "road" : "estimate",
      } : null,
      // The same answers in the statutory form wording (lib/edar.js), so police can carry them into eDAR.
      edar: { seatbelt_helmet: eDAR[0], source_of_information: eDAR[1], mode_of_transport: eDAR[2] },
      response_clocks: nhaiTargets(received),
      helplines: HELPLINES,
    };
  }

  return { FORMAT, NHAI, HELPLINES, nhaiTargets, payload };
});
