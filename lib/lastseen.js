/* Where to search when a rider's phone goes silent after an impact (the "phone went silent" alert, lib/core.js).
 * Pure functions, no I/O. The hospital desk shows the result; tools/search-area.js scores it on SIMULATED crashes.
 *
 * What we have: the last place the phone sent, when it sent it, and the speed at the impact. What we don't have:
 * a direction, or anything after the last message. So the answer is a stretch of road, the same length both ways:
 *
 *   GPS error  +  distance ridden since the GPS fix was taken  +  distance slid until everything stops
 *   20 m          speed × 2 s                                     speed² ÷ (2 × 0.3 g)
 *
 * If the phone was still sending a place after rider and bike must have stopped, only the GPS error is left.
 *
 * Honest limits: the three numbers in RULES are our own cautious assumptions, not measurements (motorcycle slide
 * tests are published, e.g. SAE 961017, but we could read only the abstract, which gives no figures). A rider thrown
 * down a slope or into water, a vehicle that carries the phone away, or a rider who never fell and rode on out of
 * coverage can all be outside the stretch. It says where to look first, never where the rider is.
 *
 * The idea of showing a "last seen" place with a likely search stretch comes from LastSeen, another public entry in
 * this hackathon. The method and the code here are our own.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRLastSeen = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const RULES = { gpsErrorM: 20, fixAgeSec: 2, slideG: 0.3, roundM: 10, maxSpeedKmh: 150 };
  const G = 9.81;
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const up = m => Math.ceil(m / RULES.roundM - 1e-9) * RULES.roundM;

  /** in: { lat, lon, speedKmh, impactAt, placeAt } -> null without a place, else
   *  { lat, lon, placeAt, eachWayM (null when the speed is unknown), settled, parts: { gpsM, rideM, slideM } } */
  function estimate(p) {
    if (!p || !isNum(p.lat) || !isNum(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null;
    const base = { lat: p.lat, lon: p.lon, placeAt: isNum(p.placeAt) ? p.placeAt : isNum(p.impactAt) ? p.impactAt : null };
    if (!isNum(p.speedKmh) || p.speedKmh < 0) return { ...base, eachWayM: null, settled: false, parts: null };
    const v = Math.min(p.speedKmh, RULES.maxSpeedKmh) / 3.6;
    const stopSec = RULES.fixAgeSec + v / (RULES.slideG * G);   // by then even the oldest fix is from after the stop
    const settled = isNum(p.placeAt) && isNum(p.impactAt) && (p.placeAt - p.impactAt) / 1000 >= stopSec;
    const rideM = settled ? 0 : v * RULES.fixAgeSec, slideM = settled ? 0 : v * v / (2 * RULES.slideG * G);
    return { ...base, eachWayM: up(RULES.gpsErrorM + rideM + slideM), settled, parts: { gpsM: RULES.gpsErrorM, rideM: Math.round(rideM), slideM: Math.round(slideM) } };
  }

  /** The estimate for an alert the server raised because the phone went silent; null for every other alert, and once
   *  the rider's own SOS has arrived (it carries its own place). */
  function forIncident(i) {
    const s = i && i.silent; if (!s || s.mergedAt) return null;
    return estimate({ lat: i.lat, lon: i.lon, speedKmh: i.detector ? i.detector.speedBeforeKmh : null, impactAt: s.impactAt, placeAt: isNum(s.placeAt) ? s.placeAt : s.impactAt });
  }

  const ago = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
  /** The words for the desk. short: one line to read out on the phone to 108, 112 or the police. */
  function words(e, now) {
    if (!e) return null;
    const at = `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}`, seen = e.placeAt != null && isNum(now) ? `, sent ${ago(now - e.placeAt)}` : "";
    const short = e.eachWayM == null
      ? `Last place from the phone: ${at}${seen}. Speed unknown, so no stretch can be estimated: search both ways along the road from there.`
      : `Last place from the phone: ${at}${seen}. Search about ${e.eachWayM} m of road each way from there, and both verges.`;
    const why = e.eachWayM == null ? "The phone sent no speed with the impact."
      : e.settled ? `The phone was still sending its place after the bike should have stopped, so only the GPS error is left (${e.parts.gpsM} m).`
      : `${e.parts.gpsM} m GPS error + ${e.parts.rideM} m ridden since the GPS reading + ${e.parts.slideM} m sliding to a stop.`;
    return { short, why, limits: "An estimate from our own assumptions, not a measured place. If the rider never fell and rode on without signal, they are outside it." };
  }
  return { RULES, estimate, forIncident, words };
});
