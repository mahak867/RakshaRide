/* Road travel times from a precomputed matrix, with the straight-line estimate as the fallback.
 * Pure functions, no I/O. Shared by lib/core.js (server and in-browser demo) and lib/ambulance.js.
 *
 *   E.create(matrix, { snapKm })   -> a road model, or null when there is no matrix or it is malformed
 *   E.to(model, site, hospital)    -> { minutes, source: "road" | "estimate", ... }   crash site -> hospital
 *   E.from(model, hospital, site)  -> { minutes, source, ... }                         hospital (ambulance base) -> crash site
 *   E.provider(model)              -> (site, hospital) => eta, the form lib/triage.js and lib/requests.js take
 *   E.validate(matrix)             -> null when usable, else what is wrong
 *
 * Where the matrix comes from: tools/osrm-matrix.js asks the public OSRM table API (OpenStreetMap road network,
 * car profile) for the travel time from sample points every ~2 km along NH-16 Cuttack–Khordha to every hospital in
 * data/hospitals.json, and writes data/eta-matrix.json. That file is not in the repository until the team runs the
 * tool; without it every ETA is the straight-line estimate, exactly as before.
 *
 * How a crash gets a road time: it is snapped to the nearest sample point if one is within snapKm (1.5 km). The
 * time is then the OSRM time from that point plus the stretch from the crash to the point, estimated the
 * straight-line way (so a crash between two samples is never given less time than the sample itself). Further
 * from the corridor than snapKm, or for a hospital the matrix does not have, or where OSRM found no route, the
 * ETA falls back to the estimate and says so.
 *
 * Honest limits: OSRM's car profile is free-flow driving with no traffic, no signals delay to speak of and no
 * ambulance behaviour; Indian city traffic is usually slower, so a road time is a lower bound more than a
 * forecast. It is still closer to reality than straight-line distance × 1.35 because it follows the real roads,
 * river bridges and one-way stretches.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./triage.js"));
  else root.RREta = factory(root.GHTriage);
})(typeof self !== "undefined" ? self : this, function (T) {
  const SNAP_KM = 1.5;
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const isPt = p => p && isNum(p.lat) && isNum(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;

  /** The fallback: straight-line distance × 1.35 ÷ 45 km/h (lib/triage.js). */
  function estimate(a, b) {
    const km = T.haversineKm(a, b);
    return { minutes: T.etaMin(km), source: "estimate", km: +km.toFixed(1) };
  }

  // A matrix row per sample point, a column per hospital id; minutes may be null (no route found).
  function grid(rows, n, m) {
    return Array.isArray(rows) && rows.length === n && rows.every(r => Array.isArray(r) && r.length === m && r.every(v => v === null || (isNum(v) && v >= 0)));
  }
  function validate(mx) {
    if (!mx || typeof mx !== "object") return "not an object";
    if (!Array.isArray(mx.points) || !mx.points.length) return "points must be a non-empty array";
    if (!mx.points.every(isPt)) return "every point needs lat and lon";
    if (!Array.isArray(mx.hospitals) || !mx.hospitals.length || !mx.hospitals.every(h => typeof h === "string")) return "hospitals must be a non-empty array of ids";
    if (!grid(mx.minutes, mx.points.length, mx.hospitals.length)) return "minutes must have one row per point and one column per hospital (numbers >= 0 or null)";
    if (mx.minutesFrom != null && !grid(mx.minutesFrom, mx.points.length, mx.hospitals.length)) return "minutesFrom, when present, must have the same shape as minutes";
    return null;
  }

  function create(mx, opts = {}) {
    if (!mx || validate(mx)) return null;
    const col = new Map(mx.hospitals.map((id, k) => [id, k]));
    return {
      snapKm: isNum(opts.snapKm) && opts.snapKm > 0 ? opts.snapKm : SNAP_KM,
      points: mx.points, col, minutes: mx.minutes, minutesFrom: mx.minutesFrom || null,
      meta: { generated: mx.generated || null, source: mx.source || null, attribution: mx.attribution || null, corridor: mx.corridor ? mx.corridor.name || null : null },
    };
  }

  /** Nearest sample point within the model's snap distance, or null. */
  function snap(model, site) {
    if (!model || !isPt(site)) return null;
    let best = null, bestKm = Infinity;
    for (let i = 0; i < model.points.length; i++) {
      const km = T.haversineKm(site, model.points[i]);
      if (km < bestKm) { best = i; bestKm = km; }
    }
    return best != null && bestKm <= model.snapKm ? { point: best, km: bestKm } : null;
  }

  function road(model, site, h, table) {
    const s = snap(model, site), k = h && model ? model.col.get(h.id) : undefined;
    if (!s || k === undefined) return null;
    const v = table[s.point][k];
    if (!isNum(v)) return null;
    const offset = T.etaMin(s.km);   // crash to the sample point, estimated (0 when the crash is on the point)
    return { minutes: Math.round(v + offset), source: "road", roadMin: +v.toFixed(1), offsetMin: offset, snapKm: +s.km.toFixed(2), point: s.point };
  }

  /** Crash site -> hospital (the patient's trip). Always returns an ETA; source says which kind. */
  function to(model, site, h) {
    return (model && road(model, site, h, model.minutes)) || estimate(site, h);
  }
  /** Hospital -> crash site (an ambulance leaving a base at that hospital). Uses minutesFrom when the matrix has it;
   * otherwise the same road time as the other way, marked symmetric (roads here are mostly two-way, not all). */
  function from(model, h, site) {
    if (!model) return estimate(h, site);
    const r = road(model, site, h, model.minutesFrom || model.minutes);
    if (!r) return estimate(h, site);
    if (!model.minutesFrom) r.symmetric = true;
    return r;
  }
  const provider = model => (site, h) => to(model, site, h);
  const label = e => (e && e.source === "road" ? "by road" : "estimate");

  return { SNAP_KM, validate, create, snap, to, from, provider, estimate, label };
});
