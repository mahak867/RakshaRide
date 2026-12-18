/* The rider's own 112 fallback on the SOS result (public/index.html): a one-tap "Call 112" (tel:112), pre-filled SMS
 * with the location to 112 and to the rider's emergency contact, and a short script to read out on the call.
 * Pure functions, no I/O: require() in Node, window.RRCall112 in a page. Text: lib/i18n.js (f112.*); the SMS bodies are
 * plain English (lib/firstaid.js) so they stay GSM-7 and readable on any phone or control-room screen.
 *
 * Nothing dials or sends by itself: a web page cannot, and we would not auto-dial anyway. Each link needs the rider's
 * (or a helper's) tap, and then the phone's own Send.
 * SMS to 112: 112.gov.in lists SMS among the channels and its FAQ says SMS to 112 is supported (https://112.gov.in/faq,
 * https://112.gov.in/features, per our research notes, read 17 Dec 2026). We have not tested an SMS to 112 in Odisha.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./firstaid.js"), require("./i18n.js"));
  else root.RRCall112 = factory(root.RRFirstAid, root.RRI18n);
})(typeof self !== "undefined" ? self : this, function (F, I) {
  const SOURCES = { sms: "https://112.gov.in/faq", channels: "https://112.gov.in/features" };
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const hasPos = p => !!p && isNum(p.lat) && isNum(p.lon);

  /** The sentences to read out to the 112 operator, in the rider's language. s = { pos, hospitalName, blood } */
  function script(lang, s = {}) {
    const t = (k, v) => I.t(lang, k, v), L = [t("f112.scrCrash")];
    L.push(hasPos(s.pos) ? t("f112.scrWhere", { lat: s.pos.lat.toFixed(5), lon: s.pos.lon.toFixed(5) }) : t("f112.scrWhereNone"));
    if (s.hospitalName) L.push(t("f112.scrHosp", { h: s.hospitalName }));
    if (s.blood) L.push(t("f112.scrBlood", { b: s.blood }));
    return L;
  }

  /** The links: tel:112 always; SMS to 112 and to the contact only with a location to send. */
  function links({ pos, t = Date.now(), blood, contact, hospitalName, plat = "other" } = {}) {
    const out = { call: "tel:112", sms112: null, smsContact: null };
    if (!hasPos(pos)) return out;
    out.sms112 = F.smsHref("112", F.riderSms112Body({ pos, t, blood }), plat);
    if (contact && /\d{6,}/.test(String(contact).replace(/\D/g, ""))) out.smsContact = F.smsHref(contact, F.riderSmsContactBody({ pos, t, blood, hospitalName }), plat);
    return out;
  }

  return { SOURCES, script, links };
});
