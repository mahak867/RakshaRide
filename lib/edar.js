/* eDAR (Electronic Detailed Accident Report, formerly iRAD) form wording for the export (docs/edar.md).
 * Pure functions, no I/O: require() in Node, window.RREdar in a page.
 *
 * Three export columns use the labels and options of the statutory forms in the Central Motor Vehicles (Fifth
 * Amendment) Rules 2022, G.S.R. 164(E), as our research notes report them (we could not open the MoRTH PDF ourselves):
 *   "Seatbelt/ Helmet"       Form-III item 15(vi) (Form-V 12(ix) for passengers): Yes / No / Not Known
 *   "Source of Information"  Form-I item 4: the research names the option "Good Samaritan"; the form's other
 *                            options were NOT checked, so other alerts say so instead of guessing an option
 *   "Mode of Transport"      Form-III item 15(viii): options include "108 Ambulance" and "Private Ambulance"
 * Police still confirm every field in eDAR; nothing is uploaded automatically.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RREdar = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const RULES_URL = "https://morth.gov.in/sites/default/files/notifications_document/GSR%20164(E)%20Detailed%20Accident%20Report.pdf";
  const HEADERS = ["Seatbelt/ Helmet", "Source of Information", "Mode of Transport"];
  const SEATBELT_HELMET = ["Yes", "No", "Not Known"];
  const GOOD_SAMARITAN = "Good Samaritan";
  const NOT_CHECKED = "Rider's device (not checked against the form)";
  const AMBULANCE_108 = "108 Ambulance";

  /** helmet_use (worn / not_worn / disputed / unknown) -> Form-III 15(vi). Two sources that disagree are "Not Known". */
  const seatbeltHelmet = helmetUse => (helmetUse === "worn" ? "Yes" : helmetUse === "not_worn" ? "No" : "Not Known");

  /** Form-I item 4. A bystander's report is a Good Samaritan's; every other alert came from the rider's phone or crash
   *  unit, for which we did not confirm which option the form offers. */
  const sourceOfInformation = via => (via === "bystander" ? GOOD_SAMARITAN : NOT_CHECKED);

  /** Form-III 15(viii): "108 Ambulance" only when a 108 unit was assigned (and not released) and the hospital desk
   *  marked the patient arrived; blank otherwise (we do not know how the patient got there). In the demo the 108 fleet
   *  is SIMULATED, which the export's own mode_of_transport column says next to this one. */
  function modeOfTransport(inc) {
    const a = inc && inc.ambulance;
    return a && a.unitId && a.releasedAt == null && inc.arrivedAt != null ? AMBULANCE_108 : "";
  }

  /** The three form columns for one alert, in HEADERS order. helmetUse is the export's own helmet_use value. */
  const formCols = (inc, helmetUse) => [seatbeltHelmet(helmetUse), sourceOfInformation(inc && inc.via), modeOfTransport(inc)];

  return { RULES_URL, HEADERS, SEATBELT_HELMET, GOOD_SAMARITAN, NOT_CHECKED, AMBULANCE_108, seatbeltHelmet, sourceOfInformation, modeOfTransport, formCols };
});
