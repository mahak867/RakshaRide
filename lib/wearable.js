/* Wearable heart rate: Bluetooth heart-rate bands, the Apple Watch companion (HealthKit) and a SIMULATED band.
 *
 * On the phone (public/index.html):
 *   const r = RRWearable.parseHeartRate(dataView);     // one Heart Rate Measurement notification (GATT 0x2A37)
 *   const buf = new RRWearable.Vitals();  buf.push(r);  // rolling 2-minute buffer
 *   buf.markImpact()                                    // when the crash detector sees the impact
 *   buf.snapshot({ source: "ble-hr", device: "HR strap" })   // compact object sent with the SOS as `vitals`
 * On the server (lib/core.js):
 *   RRWearable.clean(body.vitals, now) -> stored object or null
 *   RRWearable.addLive(stored, { hr, t, contact }, now)   // live updates on POST api/track/<token>
 *   RRWearable.liveView(stored, now)                       // what the hospital desk and handover read (recentMin/Max:
 *                                                          // the last 60 s of readings, always including the latest)
 *
 * Heart Rate Measurement format: Bluetooth SIG Heart Rate Service v1.0 (flags byte; bit 0 = 16-bit value,
 * bits 1-2 = sensor contact status/support, bit 3 = Energy Expended present (UINT16, kJ), bit 4 = RR-Intervals
 * present) and the GATT Specification Supplement, Heart Rate Measurement (RR-Interval in 1/1024 s, UINT16 each).
 *
 * Nothing here is a diagnosis. These are readings from the rider's own consumer device, as accurate as that device
 * is, and every text says so. The only reference range used is the American Heart Association's "normal resting
 * heart rate is between 60 and 100 beats per minute" (sitting or lying, calm); after a crash, pain and stress raise
 * the rate, so a rate above that range is expected and is only shown, never scored.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRWearable = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const RULES = {
    v: 1,
    bpmMin: 20, bpmMax: 250,        // a reading outside this is treated as no reading (and refused by the server)
    windowMs: 120e3,                // the phone keeps the last 2 minutes
    statsMs: 60e3,                  // min / max / mean over the last 60 s
    preImpactMs: 30e3,              // "before impact" = mean of the 30 s before it
    postImpactMs: 60e3,             // "after impact" = mean of up to 60 s after it
    trendMs: 15e3, trendBpm: 10,    // rising / falling: last 15 s vs the 15 s before differ by 10 bpm or more
    staleMs: 10e3,                  // no valid reading for 10 s = "no reading"
    restLow: 60, restHigh: 100,     // AHA adult resting range (only used to word a reading, never to score it)
    sustainMs: 30e3,                // "sustained" = every reading over at least 30 s
    lostAfterImpactMs: 60e3,        // readings stopped within 60 s after the impact
    maxSamples: 120,                // snapshot keeps at most 120 [dtSec, bpm] pairs (one per second over 2 min)
    maxRawSamples: 600,             // the server refuses a larger array outright
    maxLive: 360,                   // live updates kept on the server (30 min at one every 5 s)
    deviceMax: 40,
    sources: ["ble-hr", "healthkit", "wear-os", "simulated"],
  };
  const REST_SRC = "American Heart Association: a normal resting heart rate for adults is 60-100 beats per minute";
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const okBpm = v => isNum(v) && v >= RULES.bpmMin && v <= RULES.bpmMax;
  const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const r0 = v => (v == null ? null : Math.round(v));

  // ---------------- GATT Heart Rate Measurement (0x2A37) ----------------
  function bytesOf(x) {
    if (x == null) return null;
    if (typeof DataView !== "undefined" && x instanceof DataView) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    if (typeof ArrayBuffer !== "undefined" && x instanceof ArrayBuffer) return new Uint8Array(x);
    if (ArrayBuffer.isView && ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    if (Array.isArray(x)) return Uint8Array.from(x);
    return null;
  }
  /** Parse one notification. Returns { bpm, format, contact, contactSupported, energyKJ, rrRaw, rr } or null if malformed.
   *  contact: true / false when the sensor supports contact detection, null when it does not. rr in seconds. */
  function parseHeartRate(data) {
    const b = bytesOf(data);
    if (!b || b.length < 2) return null;
    const flags = b[0], wide = !!(flags & 0x01), contactSupported = !!(flags & 0x04), hasEnergy = !!(flags & 0x08), hasRR = !!(flags & 0x10);
    let i = 1;
    const u16 = () => { const v = b[i] | (b[i + 1] << 8); i += 2; return v; };
    if (wide && b.length < 3) return null;
    const bpm = wide ? u16() : b[i++];
    let energyKJ = null;
    if (hasEnergy) { if (b.length < i + 2) return null; energyKJ = u16(); }
    const rrRaw = [];
    if (hasRR) while (i + 1 < b.length) rrRaw.push(u16());
    return { bpm, format: wide ? 16 : 8, contactSupported, contact: contactSupported ? !!(flags & 0x02) : null, energyKJ, rrRaw, rr: rrRaw.map(v => +(v / 1024).toFixed(4)) };
  }
  /** Build a notification (for the simulated band and the tests): the same bytes a real strap sends. */
  function encodeHeartRate({ bpm, contact = null, energyKJ = null, rr = [], wide = null } = {}) {
    const w = wide == null ? bpm > 255 : !!wide;
    const out = [(w ? 0x01 : 0) | (contact == null ? 0 : 0x04 | (contact ? 0x02 : 0)) | (energyKJ != null ? 0x08 : 0) | (rr.length ? 0x10 : 0)];
    const p16 = v => out.push(v & 0xff, (v >> 8) & 0xff);
    if (w) p16(Math.round(bpm)); else out.push(Math.round(bpm) & 0xff);
    if (energyKJ != null) p16(Math.min(0xffff, Math.round(energyKJ)));
    for (const s of rr) p16(Math.min(0xffff, Math.round(s * 1024)));
    return Uint8Array.from(out);
  }

  // ---------------- rolling buffer on the phone ----------------
  class Vitals {
    constructor({ now = () => Date.now(), windowMs = RULES.windowMs } = {}) { this.clock = now; this.windowMs = windowMs; this.reset(); }
    reset() { this.samples = []; this.lastPacketAt = null; this.lastValidAt = null; this.contact = null; this.impactAt = null; this.rrCount = 0; }
    /** One reading: a parseHeartRate() result (or { bpm, contact }), at epoch ms t. */
    push(r, t = this.clock()) {
      if (!r || !isNum(t)) return false;
      this.lastPacketAt = t;
      this.contact = r.contact === true || r.contact === false ? r.contact : null;
      if (Array.isArray(r.rr)) this.rrCount += r.rr.length;
      // many straps send 0 bpm (or nonsense) while off the skin; a sensor that says "no contact" is not counted either
      const valid = okBpm(r.bpm) && r.contact !== false;
      if (valid) { this.samples.push([t, Math.round(r.bpm)]); this.lastValidAt = t; }
      while (this.samples.length && this.samples[0][0] <= t - this.windowMs) this.samples.shift();
      return valid;
    }
    markImpact(t = this.clock()) { this.impactAt = t; }
    latest() { const s = this.samples[this.samples.length - 1]; return s ? { t: s[0], bpm: s[1] } : null; }
    between(a, b) { return this.samples.filter(s => s[0] > a && s[0] <= b).map(s => s[1]); }   // (a, b]
    stats(t = this.clock(), ms = RULES.statsMs) {
      const xs = this.between(t - ms, t);
      return { n: xs.length, min: xs.length ? Math.min(...xs) : null, max: xs.length ? Math.max(...xs) : null, mean: r0(mean(xs)) };
    }
    trend(t = this.clock()) {
      const a = this.between(t - 2 * RULES.trendMs, t - RULES.trendMs), b = this.between(t - RULES.trendMs, t);
      if (a.length < 3 || b.length < 3) return null;
      const d = mean(b) - mean(a);
      return d >= RULES.trendBpm ? "rising" : d <= -RULES.trendBpm ? "falling" : "steady";
    }
    /** Compact object for the SOS payload, or null when there has been no reading in the last 2 minutes. */
    snapshot({ source = "ble-hr", device = null, t = this.clock(), impactAt = this.impactAt } = {}) {
      if (this.lastPacketAt == null || t - this.lastPacketAt > this.windowMs) return null;
      const st = this.stats(t), last = this.latest(), imp = isNum(impactAt) ? impactAt : null;
      const pre = imp != null ? this.between(imp - RULES.preImpactMs, imp - 1) : [];
      const post = imp != null ? this.between(imp + 1, Math.min(t, imp + RULES.postImpactMs)) : [];
      // one sample per second (the newest of each second), newest last, capped
      const bySec = new Map();
      for (const [ts, bpm] of this.samples) if (ts >= t - this.windowMs && ts <= t) bySec.set(Math.round((ts - t) / 1000), bpm);
      const samples = [...bySec.entries()].sort((a, b) => a[0] - b[0]).slice(-RULES.maxSamples);
      return {
        v: RULES.v, source: RULES.sources.includes(source) ? source : "ble-hr", device: cleanDevice(device), t: Math.round(t),
        hrNow: last ? last.bpm : null, hrAt: last ? Math.round(last.t) : null,
        hrMin: st.min, hrMax: st.max, hrMean: st.mean,
        impactAt: imp != null ? Math.round(imp) : null, preImpactHr: r0(mean(pre)), postImpactHr: r0(mean(post)),
        trend: this.trend(t), contact: this.contact, samples,
      };
    }
  }
  function cleanDevice(d) {
    if (typeof d !== "string") return null;
    const s = d.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, RULES.deviceMax);
    return s || null;
  }

  // ---------------- server side ----------------
  /** Validate the `vitals` of an SOS. Returns the stored object (with an empty `live` list) or null. */
  function clean(v, tNow) {
    if (!v || typeof v !== "object" || Array.isArray(v) || v.v !== 1) return null;
    if (!RULES.sources.includes(v.source)) return null;
    const now = isNum(tNow) ? tNow : Date.now();
    const time = x => (isNum(x) && x > 1e12 && x < 1e13 && x <= now + 120e3 && x >= now - 6 * 3600e3 ? Math.round(x) : null);
    const t = time(v.t);
    if (t == null) return null;
    const bpm = x => (x == null ? null : okBpm(x) ? Math.round(x) : undefined);
    const out = { v: 1, source: v.source, device: cleanDevice(v.device), t };
    for (const k of ["hrNow", "hrMin", "hrMax", "hrMean", "preImpactHr", "postImpactHr"]) {
      const x = bpm(v[k]);
      if (x === undefined) return null;   // a value out of range means the snapshot is not trustworthy
      out[k] = x;
    }
    out.hrAt = v.hrAt == null ? null : time(v.hrAt);
    if (out.hrNow != null && out.hrAt == null) out.hrAt = t;
    out.impactAt = v.impactAt == null ? null : time(v.impactAt);
    out.trend = ["rising", "falling", "steady"].includes(v.trend) ? v.trend : null;
    out.contact = v.contact === true || v.contact === false ? v.contact : null;
    if (v.samples != null && (!Array.isArray(v.samples) || v.samples.length > RULES.maxRawSamples)) return null;
    let dropped = 0;
    const rows = [];
    for (const s of v.samples || []) {
      if (!Array.isArray(s) || s.length !== 2 || !isNum(s[0]) || s[0] < -600 || s[0] > 0 || !okBpm(s[1])) { dropped++; continue; }
      rows.push([Math.round(s[0]), Math.round(s[1])]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    if (rows.length > RULES.maxSamples) { dropped += rows.length - RULES.maxSamples; rows.splice(0, rows.length - RULES.maxSamples); }
    out.samples = rows; out.dropped = dropped; out.live = [];
    return out;
  }
  /** A live update from the tracking route: { hr, t?, contact? }. Returns { error } or { ok: true, vitals }. */
  function cleanLive(b, tNow) {
    const hr = Number(b.hr);
    if (b.hr == null || b.hr === "" || !okBpm(hr)) return { error: `hr must be ${RULES.bpmMin}-${RULES.bpmMax} bpm` };
    const t = isNum(Number(b.t)) && b.t != null && b.t !== "" && Number(b.t) <= tNow + 120e3 && Number(b.t) >= tNow - 10 * 60e3 ? Math.round(Math.min(Number(b.t), tNow)) : tNow;
    return { hr: Math.round(hr), t, contact: b.contact === true || b.contact === false ? b.contact : null };
  }
  /** Start a stored object for an alert that had no wearable when it was sent. */
  function fromLive(b, tNow) {
    return { v: 1, source: RULES.sources.includes(b.source) ? b.source : "ble-hr", device: cleanDevice(b.device), t: tNow,
      hrNow: null, hrAt: null, hrMin: null, hrMax: null, hrMean: null, impactAt: null, preImpactHr: null, postImpactHr: null,
      trend: null, contact: null, samples: [], dropped: 0, live: [], lateStart: true };
  }
  function addLive(v, u) {
    v.live ||= [];
    const last = v.live[v.live.length - 1];
    if (last && u.t < last[0]) return false;   // out of order: keep the series monotonic
    v.live.push([u.t, u.hr]);
    if (v.live.length > RULES.maxLive) v.live.splice(0, v.live.length - RULES.maxLive);
    v.hrNow = u.hr; v.hrAt = u.t; if (u.contact != null) v.contact = u.contact;
    return true;
  }
  /** All readings on one clock (epoch ms): the SOS snapshot then the live updates. */
  function series(v) {
    if (!v) return [];
    const pts = (v.samples || []).map(([dt, bpm]) => [v.t + dt * 1000, bpm]).concat(v.live || []);
    return pts.sort((a, b) => a[0] - b[0]);
  }

  const SOURCE_TEXT = { "ble-hr": "Bluetooth heart-rate band", healthkit: "Apple Watch (HealthKit)", "wear-os": "Wear OS watch", simulated: "SIMULATED wearable (demo data)" };
  /** What the desk and the handover read: the latest reading, its age, and plain flags. Never a diagnosis. */
  function liveView(v, tNow) {
    if (!v) return null;
    const now = isNum(tNow) ? tNow : Date.now();
    const pts = series(v), last = pts[pts.length - 1] || null;
    const hr = last ? last[1] : v.hrNow ?? null, at = last ? last[0] : v.hrAt ?? null;
    const ageSec = at != null ? Math.max(0, Math.round((now - at) / 1000)) : null;
    const flags = [];
    if (at == null) flags.push({ id: "no_reading", text: "No heart-rate reading received from the rider's wearable" });
    else if (now - at >= RULES.staleMs) flags.push({ id: "no_reading", text: `No new reading from the rider's wearable for ${fmtAge(ageSec)} (strap or watch off, out of Bluetooth range, or the phone stopped sending; after a crash this may itself matter)` });
    if (v.contact === false) flags.push({ id: "no_contact", text: "The sensor reported poor or no skin contact" });
    if (hr != null && hr > RULES.restHigh) flags.push({ id: "above_resting", text: `Last reading ${hr} bpm is above the usual adult resting range of 60-100 bpm (${REST_SRC}); pain, stress and exertion raise it` });
    if (hr != null && hr < RULES.restLow) flags.push({ id: "below_resting", text: `Last reading ${hr} bpm is below the usual adult resting range of 60-100 bpm (${REST_SRC}); some fit people rest below 60` });
    // Range of the readings in the 60 s up to and including the latest one, so it always contains `hr`. (hrMin / hrMax /
    // hrMean are the phone's own figures for the 60 s before the SOS; live updates after the SOS move `hr` but not them.)
    const recent = last ? pts.filter(p => p[0] > last[0] - RULES.statsMs).map(p => p[1]) : [];
    return { hr, at, ageSec, stale: at == null || now - at >= RULES.staleMs, source: v.source, sourceText: SOURCE_TEXT[v.source] || v.source, device: v.device || null,
      simulated: v.source === "simulated", flags, preImpactHr: v.preImpactHr ?? null, postImpactHr: v.postImpactHr ?? null, impactAt: v.impactAt ?? null,
      hrMin: v.hrMin ?? null, hrMax: v.hrMax ?? null, hrMean: v.hrMean ?? null, points: pts.length,
      recentMin: recent.length ? Math.min(...recent) : null, recentMax: recent.length ? Math.max(...recent) : null,
      recentMean: r0(mean(recent)), recentN: recent.length };
  }
  function fmtAge(s) { return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; }

  /** "Check" notes for the receiving team (never a triage tier): see lib/handover.js. */
  function checks(v, tNow, crashT) {
    if (!v) return [];
    const now = isNum(tNow) ? tNow : Date.now(), pts = series(v), out = [];
    const imp = isNum(v.impactAt) ? v.impactAt : isNum(crashT) ? crashT : null;
    const last = pts[pts.length - 1] || null;
    // Readings stopped soon after the impact: the band worked before it and has sent nothing since.
    if (imp != null && pts.some(p => p[0] < imp && p[0] >= imp - RULES.preImpactMs) && (!last || (last[0] <= imp + RULES.lostAfterImpactMs && now - last[0] >= RULES.staleMs)))
      out.push({ id: "hr_lost_after_impact", text: `Wearable heart rate stopped${last && last[0] > imp ? ` ${Math.round((last[0] - imp) / 1000)} s` : ""} after the impact and has not come back: strap displaced, out of range, phone off, or no pulse picked up. This system cannot tell which; reach the rider or a bystander.` });
    // Sustained rate outside the resting range over the newest 30 s of readings after the impact (or of all readings).
    const from = imp != null ? imp : -Infinity;
    const recent = pts.filter(p => p[0] >= from && last && p[0] >= last[0] - RULES.sustainMs);
    if (last && now - last[0] < RULES.staleMs * 3 && recent.length >= 5 && recent[recent.length - 1][0] - recent[0][0] >= RULES.sustainMs * 0.9) {
      if (recent.every(p => p[1] > RULES.restHigh)) out.push({ id: "hr_sustained_high", text: `Wearable heart rate above 100 bpm for the last ${Math.round((recent[recent.length - 1][0] - recent[0][0]) / 1000)} s (${Math.min(...recent.map(p => p[1]))}-${Math.max(...recent.map(p => p[1]))} bpm). Measure blood pressure on arrival and compare.` });
      else if (recent.every(p => p[1] < RULES.restLow)) out.push({ id: "hr_sustained_low", text: `Wearable heart rate below 60 bpm for the last ${Math.round((recent[recent.length - 1][0] - recent[0][0]) / 1000)} s (${Math.min(...recent.map(p => p[1]))}-${Math.max(...recent.map(p => p[1]))} bpm). Check the rider directly.` });
    }
    return out;
  }

  // ---------------- SIMULATED band (demo and tests): resting -> riding -> impact -> after the crash ----------------
  // Shapes only, to exercise the code path; NOT physiology. Numbers are plausible for a demo and labelled simulated
  // wherever they are shown. A seeded generator, so tests are repeatable.
  function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  class SimulatedBand {
    constructor({ seed = 7, restBpm = 72, rideBpm = 96, peakBpm = 138, afterBpm = 124 } = {}) {
      this.r = rng(seed); this.p = { restBpm, rideBpm, peakBpm, afterBpm }; this.phase = "rest"; this.since = 0; this.t = 0; this.bpm = restBpm; this.off = false;
    }
    setPhase(phase) { if (["rest", "ride", "impact", "after"].includes(phase) && phase !== this.phase) { this.phase = phase; this.since = this.t; } }
    strapOff(off = true) { this.off = !!off; }
    target() {
      const { restBpm, rideBpm, peakBpm, afterBpm } = this.p, s = this.t - this.since;
      if (this.phase === "rest") return restBpm;
      if (this.phase === "ride") return rideBpm;
      if (this.phase === "impact") { if (s > 20) { this.phase = "after"; this.since = this.t; } return peakBpm; }
      return afterBpm + 6 * Math.sin(this.t / 9);
    }
    /** Advance dtSec seconds; returns one decoded reading { bpm, contact, rr, energyKJ } built from real packet bytes. */
    next(dtSec = 1) {
      this.t += dtSec;
      const tau = this.phase === "impact" ? 2.5 : 8, k = 1 - Math.exp(-dtSec / tau);
      this.bpm += (this.target() - this.bpm) * k + (this.r() - 0.5) * 3;
      if (this.off) return parseHeartRate(encodeHeartRate({ bpm: 0, contact: false }));
      const bpm = Math.max(RULES.bpmMin, Math.min(RULES.bpmMax, Math.round(this.bpm)));
      const rr = [60 / bpm * (1 + (this.r() - 0.5) * 0.04)];
      return parseHeartRate(encodeHeartRate({ bpm, contact: true, rr }));
    }
  }
  /** A whole simulated trace: [[tSec, bpm|null], ...] with the impact at impactSec. */
  function simulatedTrace({ seed = 7, seconds = 120, rideFromSec = 20, impactSec = 80, strapOffSec = null } = {}) {
    const band = new SimulatedBand({ seed }), out = [];
    for (let s = 1; s <= seconds; s++) {
      if (s === rideFromSec) band.setPhase("ride");
      if (s === impactSec) band.setPhase("impact");
      if (strapOffSec != null && s === strapOffSec) band.strapOff(true);
      const r = band.next(1);
      out.push([s, r.contact === false ? null : r.bpm]);
    }
    return out;
  }

  return { RULES, SOURCE_TEXT, parseHeartRate, encodeHeartRate, Vitals, clean, cleanLive, fromLive, addLive, series, liveView, checks, SimulatedBand, simulatedTrace };
});
