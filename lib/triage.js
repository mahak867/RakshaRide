/* Decision rules shared by the app and the server: hospital ranking, the SMS fallback
 * format, and the blackspot risk map with speed advice. Pure functions, no I/O. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GHTriage = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const R = 6371;
  const rad = d => d * Math.PI / 180;
  function haversineKm(a, b) {
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // Straight-line distance × road-detour factor ÷ an ambulance speed. Replaced by OSRM road ETAs when online.
  const ROAD_FACTOR = 1.35, AMBULANCE_KMH = 45;
  const etaMin = km => Math.round(km * ROAD_FACTOR / AMBULANCE_KMH * 60);

  /**
   * Rank hospitals for a crash. A critical patient goes to the nearest hospital with trauma level 1–2,
   * unless that is more than 30 minutes further than the nearest hospital of any level: then the plan is
   * "stabilise at the nearest, then transfer". Cashless-scheme hospitals win ties within 5 minutes.
   */
  function rankHospitals(site, hospitals, severity = "serious") {
    const needLevel = severity === "critical" ? 2 : severity === "serious" ? 3 : 3;
    const rows = hospitals.map(h => {
      const km = haversineKm(site, h);
      return { ...h, km: +km.toFixed(1), etaMin: etaMin(km), capable: h.traumaLevel <= needLevel };
    }).sort((a, b) => a.etaMin - b.etaMin);
    if (!rows.length) return { plan: "none", ranked: [] };
    const nearest = rows[0];
    const capable = rows.filter(r => r.capable)
      .sort((a, b) => (Math.abs(a.etaMin - b.etaMin) <= 5 ? (b.cashless - a.cashless) || (a.traumaLevel - b.traumaLevel) || (a.etaMin - b.etaMin) : a.etaMin - b.etaMin));
    let plan, target, reason;
    if (!capable.length) {
      plan = "stabilise_then_transfer"; target = nearest; reason = "No trauma-capable hospital on the list; stabilise at the nearest.";
    } else if (capable[0].etaMin - nearest.etaMin > 30 && severity === "critical") {
      plan = "stabilise_then_transfer"; target = nearest;
      reason = `Nearest trauma centre (${capable[0].name}) is ${capable[0].etaMin} min away; stabilise at ${nearest.name} (${nearest.etaMin} min) first.`;
    } else {
      plan = "direct"; target = capable[0];
      reason = `${target.name}: trauma level ${target.traumaLevel}, about ${target.etaMin} min${target.cashless ? ", cashless scheme" : ""}.`;
    }
    return { plan, target, reason, ranked: rows };
  }

  /** Compact SOS that fits one SMS (≤160 chars). Parsed by the server's SMS gateway webhook. */
  function encodeSms(p) {
    const s = `GHC1|${p.lat.toFixed(5)},${p.lon.toFixed(5)}|${Math.round(p.t / 1000)}|${p.severity[0].toUpperCase()}|${p.blood || "-"}|${p.riderId || "-"}`;
    return `${s} SOS road crash. Map: https://maps.google.com/?q=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  }
  function decodeSms(body) {
    const m = /GHC1\|(-?\d+\.\d+),(-?\d+\.\d+)\|(\d+)\|([CSM])\|([^|]+)\|(\S+?)(?:\s|$)/.exec(body || "");
    if (!m) return null;
    const sev = { C: "critical", S: "serious", M: "minor" }[m[4]];
    return { lat: +m[1], lon: +m[2], t: +m[3] * 1000, severity: sev, blood: m[5] === "-" ? null : m[5], riderId: m[6] === "-" ? null : m[6], via: "sms" };
  }

  // Risk grid: ~550 m cells. Weights follow the iRAD/e-DAR severity classes.
  const CELL = 0.005;
  const WEIGHT = { fatal: 10, grievous: 4, minor: 1, crash: 4, hard_brake: 0.25, pothole: 0.5, listed_blackspot: 20 };
  const cellKey = (lat, lon) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
  const cellCentre = key => { const [a, b] = key.split(":").map(Number); return { lat: (a + 0.5) * CELL, lon: (b + 0.5) * CELL }; };

  // An event may carry its own weight (a crowd-confirmed road hazard is weighted by its severity).
  function buildRiskMap(events) {
    const cells = {};
    for (const e of events) {
      const k = cellKey(e.lat, e.lon);
      const c = cells[k] ||= { key: k, ...cellCentre(k), score: 0, counts: {} };
      c.score += typeof e.weight === "number" && Number.isFinite(e.weight) ? e.weight : WEIGHT[e.kind] ?? 1;
      c.counts[e.kind] = (c.counts[e.kind] || 0) + 1;
    }
    return cells;
  }
  function band(score) { return score >= 20 ? "high" : score >= 8 ? "medium" : score > 0 ? "low" : "none"; }
  const ADVISORY_KMH = { high: 40, medium: 50 };

  /** Speed advice for a rider at (lat, lon), checking this cell and its 8 neighbours. */
  function speedAdvice(cells, lat, lon, speedKmh) {
    const a = Math.floor(lat / CELL), b = Math.floor(lon / CELL);
    let worst = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const c = cells[`${a + i}:${b + j}`];
      if (c && (!worst || c.score > worst.score)) worst = c;
    }
    const level = worst ? band(worst.score) : "none";
    const limit = ADVISORY_KMH[level] ?? null;
    return { level, advisoryKmh: limit, warn: limit != null && speedKmh > limit + 5, cell: worst ? worst.key : null, score: worst ? +worst.score.toFixed(1) : 0 };
  }

  return { haversineKm, etaMin, rankHospitals, encodeSms, decodeSms, buildRiskMap, speedAdvice, band, cellKey, CELL };
});
