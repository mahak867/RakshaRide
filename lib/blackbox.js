/* Crash black box: the last 15 s of motion and speed before an SOS, at 10 rows a second.
 *
 * On the phone (public/index.html):   const bb = new RRBlackbox.Recorder();  bb.push(t, ax, ay, az, speedMs);
 *                                      bb.freeze() when a crash is confirmed, bb.snapshot() for the SOS payload
 * On the server (lib/core.js):         RRBlackbox.clean(body.blackbox, now) -> stored object or null
 *
 * Wire format (compact, about 3 KB for 15 s):
 *   { v: 1, hz: 10, tEnd: <epoch ms of the last row>, s: [[dtMs, gTimes10, speedKmh|null, tiltDeg|null], ...] }
 *   dtMs      row time minus tEnd, so -15000 ... 0
 *   gTimes10  peak |acceleration| in the 100 ms bin, in g × 10 (rounded); the peak is kept so a short impact
 *             spike survives the downsampling
 *   speedKmh  last GPS speed in the bin, null if unknown
 *   tiltDeg   how far the phone has turned from its riding position (gravity direction while moving above
 *             10 km/h), null until that position is known; a phone lying on the road reads 60-90
 * Nothing here is a diagnosis: the numbers are the phone's sensors, as noisy as they are.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRBlackbox = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const G = 9.81;
  const RULES = { v: 1, hz: 10, windowMs: 15000, maxRows: 150, maxRawRows: 1000, staleMs: 30000, refMinKmh: 10, impactMinG: 2, speedLookbackMs: 3000, speedGapMs: 200 };
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const angle = (a, b) => {
    const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
    return Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI;
  };

  class Recorder {
    constructor({ hz = RULES.hz, windowMs = RULES.windowMs, now = () => Date.now() } = {}) { this.binMs = 1000 / hz; this.hz = hz; this.windowMs = windowMs; this.clock = now; this.reset(); }
    reset() { this.rows = []; this.bin = null; this.lastT = null; this.lastWall = null; this.grav = null; this.ref = null; this.spikeT = null; this.frozen = null; }
    /** One motion sample: t in ms on any steady clock (performance.now, a trace's own clock), acceleration incl. gravity in m/s², speed in m/s or null. */
    push(t, ax, ay, az, speedMs) {
      if (![t, ax, ay, az].every(isNum)) return;
      if (this.lastT != null && t < this.lastT) { const f = this.frozen; this.reset(); this.frozen = f; }   // a new clock (another replay): start over
      this.lastT = t; this.lastWall = this.clock();
      const a = [ax, ay, az], g = Math.hypot(ax, ay, az) / G, kmh = isNum(speedMs) ? speedMs * 3.6 : null;
      this.grav = this.grav ? this.grav.map((x, k) => x + 0.1 * (a[k] - x)) : a.slice();
      // Riding position: the gravity direction while clearly moving, not jolted, and not just after a jolt (a bike
      // tumbling at speed is not a riding position); frozen once the bike stops.
      if (g >= RULES.impactMinG) this.spikeT = t;
      if (kmh != null && kmh >= RULES.refMinKmh && Math.abs(g - 1) < 0.3 && (this.spikeT == null || t - this.spikeT >= 2000)) this.ref = this.ref ? this.ref.map((x, k) => x + 0.02 * (this.grav[k] - x)) : this.grav.slice();
      const tilt = this.ref ? Math.round(angle(this.ref, this.grav)) : null;
      if (!this.bin || t - this.bin.t0 >= this.binMs) { if (this.bin) this.rows.push(this.close(this.bin)); this.bin = { t0: t, t, g, kmh, tilt }; }
      else { this.bin.t = t; this.bin.g = Math.max(this.bin.g, g); if (kmh != null) this.bin.kmh = kmh; this.bin.tilt = tilt; }
      while (this.rows.length && this.rows[0].t < t - this.windowMs) this.rows.shift();
    }
    close(b) { return { t: b.t, g10: Math.min(2000, Math.round(b.g * 10)), kmh: b.kmh == null ? null : Math.round(b.kmh), tilt: b.tilt }; }
    /** Keep what the buffer holds now (call when a crash is confirmed: the SOS goes out 20 s later). */
    freeze() { this.frozen = null; this.frozen = this.snapshot(); return this.frozen; }   // a stale buffer is not frozen
    unfreeze() { this.frozen = null; }
    build() {
      if (this.lastT == null) return null;
      const rows = this.rows.concat(this.bin ? [this.close(this.bin)] : []).filter(r => r.t >= this.lastT - this.windowMs).slice(-RULES.maxRows);
      if (!rows.length) return null;
      return { v: RULES.v, hz: this.hz, tEnd: Math.round(this.lastWall), s: rows.map(r => [Math.round(r.t - this.lastT), r.g10, r.kmh, r.tilt]) };
    }
    /** The frozen snapshot if there is one, else the live buffer; null if empty or older than 30 s. */
    snapshot() {
      if (this.frozen) return this.frozen;
      if (this.lastWall == null || this.clock() - this.lastWall > RULES.staleMs) return null;
      return this.build();
    }
  }

  // Impact = the row with the highest g (if at least 2 g). Speed before impact = the highest speed 3 s to 0.2 s
  // before it, as lib/detector.js measures it.
  function summarize(s) {
    let imp = null;
    for (const r of s) if (!imp || r[1] > imp[1]) imp = r;
    if (!imp || imp[1] < RULES.impactMinG * 10) return { peakG: imp ? imp[1] / 10 : null, impactDt: null, speedBeforeKmh: null };
    const before = s.filter(r => r[2] != null && r[0] >= imp[0] - RULES.speedLookbackMs && r[0] <= imp[0] - RULES.speedGapMs).map(r => r[2]);
    return { peakG: imp[1] / 10, impactDt: imp[0], speedBeforeKmh: before.length ? Math.max(...before) : null };
  }

  /** Server side: validate a black box from an SOS. Returns the stored object, or null if it is unusable. */
  function clean(b, tNow) {
    if (!b || typeof b !== "object" || Array.isArray(b) || b.v !== 1 || !Array.isArray(b.s) || b.s.length > RULES.maxRawRows) return null;
    const hz = Number(b.hz), tEnd = Number(b.tEnd);
    if (!isNum(hz) || hz < 1 || hz > 100 || !isNum(tEnd) || tEnd < 1e12 || tEnd > 1e13 || (isNum(tNow) && tEnd > tNow + 120e3)) return null;
    const ok = (v, lo, hi) => isNum(v) && v >= lo && v <= hi;
    let dropped = 0;
    const rows = [];
    for (const r of b.s) {
      if (!Array.isArray(r) || r.length !== 4 || !ok(r[0], -60000, 0) || !ok(r[1], 0, 2000) || !(r[2] === null || ok(r[2], 0, 300)) || !(r[3] === null || ok(r[3], 0, 180))) { dropped++; continue; }
      rows.push([Math.round(r[0]), Math.round(r[1]), r[2] === null ? null : Math.round(r[2]), r[3] === null ? null : Math.round(r[3])]);
    }
    rows.sort((x, y) => x[0] - y[0]);
    if (rows.length > RULES.maxRows) { dropped += rows.length - RULES.maxRows; rows.splice(0, rows.length - RULES.maxRows); }   // keep the rows nearest the end
    if (!rows.length) return null;
    return { v: 1, hz: Math.round(hz), tEnd: Math.round(tEnd), s: rows, dropped, ...summarize(rows) };
  }

  return { RULES, Recorder, clean, summarize };
});
