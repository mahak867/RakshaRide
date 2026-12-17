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

  // Straight-line distance × road-detour factor ÷ an ambulance speed: the "estimate". Where data/eta-matrix.json
  // exists (tools/osrm-matrix.js), lib/eta.js gives OSRM road times instead and the caller passes them in opts.eta.
  const ROAD_FACTOR = 1.35, AMBULANCE_KMH = 45;
  const etaMin = km => Math.round(km * ROAD_FACTOR / AMBULANCE_KMH * 60);
  // "about 12 min by road" / "about 12 min (estimate)": every minute figure on screen says which kind it is.
  const etaWords = (min, source) => `${min} min${source === "road" ? " by road" : " (estimate)"}`;

  // PM-RAHAT (Prime Minister - Road Accident Victims' Hospitalisation and Assured Treatment) scheme: the facts the
  // app shows, each from the scheme's own documents (see docs/hospitals.md for the full list of sources).
  const RAHAT = {
    freeLine: "Free treatment up to ₹1.5 lakh for 7 days at designated hospitals (PM-RAHAT)",
    unverifiedLine: "PM-RAHAT designated: unverified",
    lakh: 1.5, days: 7,
    firstAdmissionHours: 24,      // guidelines cl. 2.4: first hospitalisation more than 24 h after the accident is not eligible
    policeHours: 24,              // cl. 6.5 / 6.8: police respond within 24 h of the TMS treatment ID, or the ID times out
    lifeThreateningPoliceHours: 48,   // cl. 6.7 / 9.5: a further 24 h when the hospital flags the case as life-threatening
    // A designated hospital is preferred over a non-designated (or unverified) one only if it is at most this many
    // minutes further. Critical: 5 min, the same near-tie window as the trauma-level rule; others: 10 min.
    maxExtraMin: { critical: 5, serious: 10, minor: 10 },
    sources: {
      scheme: "https://pib.gov.in/PressReleasePage.aspx?PRID=2228172",
      guidelines: "https://cdnbbsr.s3waas.gov.in/s3250413d2982f1f83aa62a3a323cd2a87/uploads/2026/06/20260618497759032.pdf",
    },
    cite24h: "Cashless Treatment of Road Accident Victims guidelines, S.O. 2489(E), 4 Jun 2025 (scheme renamed PM-RAHAT by S.O. 952(E), 19 Feb 2026), cl. 2.4",
    citePolice: "same guidelines, cl. 6.5-6.8 and 9.5",
  };
  // true = designated (with a cited source), false = not designated, null = unknown / unverified.
  const rahatOf = h => (h && h.pmRahat && typeof h.pmRahat.designated === "boolean" ? h.pmRahat.designated : null);
  const rahatText = h => ({ true: "PM-RAHAT designated", false: "not PM-RAHAT designated", null: RAHAT.unverifiedLine })[String(rahatOf(h))];
  /** The 24-hour clock of the scheme (cl. 2.4): the first hospitalisation must start within 24 h of the crash. */
  function rahatClock(crashT, now, admittedAt = null) {
    const limit = crashT + RAHAT.firstAdmissionHours * 3600e3;
    if (admittedAt != null) return { state: admittedAt <= limit ? "met" : "missed", leftMin: 0, at: admittedAt };
    const left = Math.round((limit - now) / 60000);
    return { state: left > 0 ? "open" : "over", leftMin: Math.max(0, left), at: null };
  }
  const isDesignated = h => rahatOf(h) === true;

  /**
   * Rank hospitals for a crash. A critical patient goes to the nearest hospital with trauma level 1–2,
   * unless that is more than 30 minutes further than the nearest hospital of any level: then the plan is
   * "stabilise at the nearest, then transfer". Within 5 minutes, a higher trauma level wins.
   *
   * PM-RAHAT: among hospitals that meet the trauma need, a designated one is preferred over the payment-blind
   * choice only if it is at most RAHAT.maxExtraMin[severity] minutes further (5 min for a critical patient), and
   * only if it also stays within the 30-minute stabilise-then-transfer limit. Unknown status counts as not
   * designated for this preference but never excludes a hospital. The plan (direct or stabilise first) is
   * decided before payment is looked at, so payment never turns a direct trip into a transfer or the reverse.
   * Non-designated hospitals can still stabilise a victim under the scheme (guidelines cl. 3.3).
   *
   * opts.eta(site, hospital) may return { minutes, source: "road" | "estimate" } (lib/eta.js); without it, or when it
   * returns nothing, the straight-line estimate is used. Each row carries etaSource so the screen can say which.
   */
  function rankHospitals(site, hospitals, severity = "serious", opts = {}) {
    const needLevel = severity === "critical" ? 2 : severity === "serious" ? 3 : 3;
    const extra = RAHAT.maxExtraMin[severity] ?? RAHAT.maxExtraMin.serious;
    const rows = hospitals.map(h => {
      const km = haversineKm(site, h), e = (opts && typeof opts.eta === "function" && opts.eta(site, h)) || null;
      const road = e && e.source === "road" && Number.isFinite(e.minutes);
      return { ...h, km: +km.toFixed(1), etaMin: road ? e.minutes : etaMin(km), etaSource: road ? "road" : "estimate", capable: h.traumaLevel <= needLevel, pmRahatDesignated: rahatOf(h) };
    }).sort((a, b) => a.etaMin - b.etaMin);
    if (!rows.length) return { plan: "none", ranked: [], severity };
    const nearest = rows[0];
    const capable = rows.filter(r => r.capable)
      .sort((a, b) => (Math.abs(a.etaMin - b.etaMin) <= 5 ? (a.traumaLevel - b.traumaLevel) || (a.etaMin - b.etaMin) : a.etaMin - b.etaMin));
    let plan, target, reason, choice;
    const rahatNote = h => (isDesignated(h) ? `PM-RAHAT designated: free treatment up to ₹${RAHAT.lakh} lakh for ${RAHAT.days} days` : rahatText(h));
    const about = r => etaWords(r.etaMin, r.etaSource);
    const notWhy = h => (rahatOf(h) === false ? "it is not PM-RAHAT designated" : "its PM-RAHAT status is unverified");
    if (!capable.length) {
      plan = "stabilise_then_transfer"; target = nearest; choice = "stabilise_nearest";
      reason = `No trauma-capable hospital on the list; stabilise at the nearest (${rahatText(nearest)}).`;
    } else if (capable[0].etaMin - nearest.etaMin > 30 && severity === "critical") {
      plan = "stabilise_then_transfer"; target = nearest; choice = "stabilise_nearest";
      reason = `Nearest trauma centre (${capable[0].name}) is ${about(capable[0])} away; stabilise at ${nearest.name} (${about(nearest)}, ${rahatText(nearest)}) first.`;
    } else {
      plan = "direct";
      const best = capable[0];
      const alt = isDesignated(best) ? null : capable.filter(r => isDesignated(r) && r.etaMin - best.etaMin <= extra && (severity !== "critical" || r.etaMin - nearest.etaMin <= 30))
        .sort((a, b) => a.etaMin - b.etaMin || a.traumaLevel - b.traumaLevel)[0] || null;
      target = alt || best;
      if (alt) {
        choice = "nearest_designated_trauma";
        reason = `${alt.name}: nearest PM-RAHAT-designated trauma centre (trauma level ${alt.traumaLevel}), about ${about(alt)}. ${best.name} is about ${about(best)} but ${notWhy(best)}; a designated hospital is preferred only when it is at most ${extra} min further.`;
      } else {
        choice = isDesignated(best) ? "nearest_trauma_designated" : "nearest_trauma";
        reason = `${best.name}: nearest trauma centre for this injury (trauma level ${best.traumaLevel}), about ${about(best)}; ${rahatNote(best)}.`;
      }
    }
    return { plan, target, reason, choice, severity, ranked: rows };
  }

  /* Compact SOS that fits one SMS (at most 160 GSM-7 characters). Parsed by the server's SMS webhooks.
   *   GHC2|lat,lon|epoch_s|sev|blood|rider|CRC  SOS road crash. Map: https://maps.google.com/?q=lat,lon
   * CRC is CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) of every character from "GHC2" up to and including the "|"
   * before it, as 4 upper-case hex digits. The crash unit's firmware builds the same text (hardware/crash-unit/sms_code.h;
   * tests/sms-gateway.test.js compiles it and compares). The checksum catches a garbled or cut SMS; it is not a
   * signature: anyone who knows the format can compute it. GHC1 (no checksum, older firmware) is still read. */
  function crc16(s) {
    let c = 0xffff;
    for (let i = 0; i < s.length; i++) {
      c ^= (s.charCodeAt(i) & 0xff) << 8;
      for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
    }
    return c.toString(16).toUpperCase().padStart(4, "0");
  }
  // Length in GSM-7 septets: | ^ { } [ ] ~ \ and the euro sign take two (escape + character). The code has 7 pipes.
  const smsSeptets = s => s.length + (String(s).match(/[|^{}[\]~\\\u20ac]/g) || []).length;
  const field = (v, re, n) => { const x = v == null ? "" : String(v).replace(re, "").slice(0, n); return x || "-"; };
  function encodeSms(p) {
    const lat = p.lat.toFixed(5), lon = p.lon.toFixed(5);
    const sev = p.severity[0].toUpperCase();
    const head = `GHC2|${lat},${lon}|${Math.round((p.t || 0) / 1000)}|${sev}|${field(p.blood, /[^A-Za-z0-9+-]/g, 4)}|${field(p.riderId, /[^A-Za-z0-9_-]/g, 20)}|`;
    return `${head}${crc16(head)} SOS road crash. Map: https://maps.google.com/?q=${lat},${lon}`;
  }
  const SMS_RE = /GHC([12])\|(-?\d{1,3}\.\d{1,7}),(-?\d{1,3}\.\d{1,7})\|(\d{1,11})\|([CSM])\|([^|\s]{1,8})\|([^|\s]{1,20})(?:\|([0-9A-Fa-f]{4}))?(?=\s|$)/;
  /** { ok: true, sos, version, checked } or { ok: false, error } where error is "no_code", "checksum", "missing_checksum" or "range". */
  function checkSms(body) {
    const text = String(body == null ? "" : body);
    const m = SMS_RE.exec(text);
    if (!m) return { ok: false, error: "no_code" };
    const version = +m[1];
    if (version === 2) {
      if (!m[8]) return { ok: false, error: "missing_checksum" };
      const head = m[0].slice(0, m[0].length - 4);
      if (crc16(head) !== m[8].toUpperCase()) return { ok: false, error: "checksum" };
    } else if (m[8]) return { ok: false, error: "no_code" };   // GHC1 never carried a checksum field
    const lat = +m[2], lon = +m[3];
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) return { ok: false, error: "range" };
    const sev = { C: "critical", S: "serious", M: "minor" }[m[5]];
    const sos = { lat, lon, t: +m[4] * 1000, severity: sev, blood: m[6] === "-" ? null : m[6], riderId: m[7] === "-" ? null : m[7], via: "sms" };
    return { ok: true, sos, version, checked: version === 2 };
  }
  function decodeSms(body) { const r = checkSms(body); return r.ok ? r.sos : null; }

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

  return { haversineKm, etaMin, etaWords, rankHospitals, RAHAT, rahatOf, rahatText, rahatClock, encodeSms, decodeSms, checkSms, crc16, smsSeptets, buildRiskMap, speedAdvice, band, cellKey, CELL };
});
