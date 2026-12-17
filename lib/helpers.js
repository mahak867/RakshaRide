/* Nearby helpers: people who opt in (trained first-aiders, or anyone willing to stop as a Good Samaritan) get a
 * one-way notice when a crash alert is raised near them. Pure rules and functions, no DOM and no Node APIs, shared by
 * lib/core.js (the Node server and the in-browser demo backend) and the tests.
 *
 * Privacy, by design:
 *  - opting in keeps only an approximate place (snapped to a grid of about 400 m), whether the person says they are
 *    trained in first aid, and when the opt-in ends (12 h at most). No name, no phone number, no account.
 *  - a notice says how far away the crash is (rounded to 100 m) and what kind of alert it is. It never names the rider.
 *    Only a helper who taps "I'm going" gets the exact place and a directions link.
 *  - helper places are never sent to riders, families, hospital desks or the public: the desk sees two numbers
 *    (helpers notified, helpers going).
 *  - at most 5 helpers per alert (the nearest), at most 3 notices per helper per hour, no second notice for what is
 *    probably the same crash (within 500 m in the last hour), and the opt-in expires.
 * Untested with real helpers: these rules are a starting point for a pilot, not a measured result.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRHelpers = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const HOUR = 3600e3;
  const RULES = {
    radiusM: 2000,            // notify helpers whose (approximate) place is within 2 km of the alert
    maxPerAlert: 5,           // nearest first; real helpers before SIMULATED ones
    ttlMs: 12 * HOUR,         // an opt-in lasts 12 h at most, then it is deleted
    minTtlMs: 1 * HOUR,
    gridDeg: 0.004,           // a helper's place is snapped to this grid (about 440 m north-south, 420 m east-west at 20°N)
    noticeOpenMs: 1 * HOUR,   // "I'm going" is accepted for 1 h after the alert (and while the alert is open)
    perHelperPerHour: 3,      // a helper gets at most 3 notices an hour, so one area's alerts cannot flood a person
    sameCrashM: 500,          // an alert within 500 m of one the helper got in the last hour is probably the same crash: no second notice
    keepNotices: 20,          // notices kept per helper
    max: 5000,                // opt-ins held at once (the oldest go first)
  };
  const KIND = { app: "sos", sms: "sos", device: "sos", provisional: "silent", bystander: "bystander" };

  const num = (v, lo, hi) => { const n = Number(v); return v !== null && v !== "" && v !== undefined && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const metres = (aLat, aLon, bLat, bLon) => Math.hypot((bLon - aLon) * Math.cos(((aLat + bLat) / 2) * Math.PI / 180) * 111320, (bLat - aLat) * 110574);
  /** The approximate place kept for a helper: the centre of its grid cell (never the exact position sent). */
  function snap(lat, lon, R = RULES) {
    const g = R.gridDeg, s = v => Math.round((Math.floor(v / g) + 0.5) * g * 1e6) / 1e6;
    return { lat: s(lat), lon: s(lon) };
  }
  /** Distance as shown to a helper: rounded to 100 m, at least 100 m. */
  const shownM = m => Math.max(100, Math.round(m / 100) * 100);

  /** Opt-in body -> { lat, lon, trained, ttlMs } (place already snapped) or { error }. */
  function clean(b, R = RULES) {
    b = b && typeof b === "object" ? b : {};
    const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
    if (lat == null || lon == null) return { error: "lat/lon required" };
    const hours = num(b.hours, 0, 1e4);
    const ttlMs = hours == null ? R.ttlMs : Math.min(R.ttlMs, Math.max(R.minTtlMs, hours * HOUR));
    return { ...snap(lat, lon, R), trained: b.trained === true, ttlMs };
  }
  const live = (h, t) => !!h && t < h.expiresAt;
  const recentNotices = (h, t) => (h.notices || []).filter(n => t - n.at < HOUR).length;

  /**
   * Which helpers to notify for an alert at { lat, lon }: live opt-ins within the radius, not over their hourly limit,
   * nearest first, real helpers before SIMULATED ones, at most maxPerAlert. `realOk` false (a TEST alert) leaves out
   * every real helper. Returns [{ helper, distanceM }].
   */
  function match(helpers, at, t, { R = RULES, realOk = true, simulatedOk = true } = {}) {
    const out = [];
    for (const h of helpers || []) {
      if (!live(h, t) || (h.simulated ? !simulatedOk : !realOk)) continue;
      if ((h.notices || []).some(n => n.alertId === at.id)) continue;
      if (recentNotices(h, t) >= R.perHelperPerHour) continue;
      if ((h.notices || []).some(n => t - n.at < R.noticeOpenMs && Number.isFinite(n.lat) && metres(at.lat, at.lon, n.lat, n.lon) <= R.sameCrashM)) continue;
      const d = metres(at.lat, at.lon, h.lat, h.lon);
      if (d <= R.radiusM) out.push({ helper: h, distanceM: d });
    }
    out.sort((a, b) => (a.helper.simulated ? 1 : 0) - (b.helper.simulated ? 1 : 0) || a.distanceM - b.distanceM);
    return out.slice(0, R.maxPerAlert);
  }

  /** Drop expired opt-ins (and their notices); keep at most R.max, newest first. Returns how many were removed. */
  function purge(helpers, t, R = RULES) {
    let n = 0;
    for (let i = helpers.length - 1; i >= 0; i--) if (!live(helpers[i], t)) { helpers.splice(i, 1); n++; }
    if (helpers.length > R.max) { helpers.sort((a, b) => b.at - a.at); n += helpers.length - R.max; helpers.length = R.max; }
    return n;
  }

  const directions = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${+lat},${+lon}`;
  /** Whether "I'm going" is still accepted for this notice. */
  const isOpen = (n, inc, t, R = RULES) => !!inc && t - n.at < R.noticeOpenMs && !["closed", "arrived"].includes(inc.status);

  /**
   * What a helper sees for one notice. Distance and kind only, until the helper said "I'm going": then the alert's
   * current place and a directions link. Never the rider's name, profile, phone, track token or alert id.
   */
  function view(n, inc, t, { R = RULES, law = null } = {}) {
    const open = isOpen(n, inc, t, R);
    const v = { id: n.id, at: n.at, kind: n.kind, severity: n.severity || null, distanceM: n.distanceM, simulated: !!n.simulated,
      state: n.going ? "going" : open ? "open" : "closed", firstAid: "help.html", law };
    if (n.going && inc) Object.assign(v, { goingAt: n.going, lat: inc.lat, lon: inc.lon, directions: directions(inc.lat, inc.lon) });
    return v;
  }
  /** The counts the hospital desk sees on an alert (never who, never where). */
  function summary(inc) {
    const h = inc && inc.helpers;
    return h ? { notified: h.notified || 0, going: h.going || 0, simulated: h.simulated || 0 } : { notified: 0, going: 0, simulated: 0 };
  }

  return { RULES, KIND, snap, shownM, clean, live, match, purge, isOpen, view, summary, directions, metres };
});
