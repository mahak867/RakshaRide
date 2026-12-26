/*
 * Ride logs: record real rides on a phone, then replay them through the crash detector.
 *
 * This is how Fall Guard gets real-world numbers: ride normally with the recorder on, label
 * potholes / speed breakers / phone drops when it is safe (or let a pillion do it), download
 * the CSV, and run `node tools/replay-rides.js data/rides/*.csv`. Every crash the detector
 * raises on a normal ride is a false alarm, so this measures false alarms per 100 km.
 *
 * CSV format (one line per accelerometer sample, at most ~50 per second):
 *   # Fall Guard ride log v1 | key=value | key=value ...      (header comments: mount, device, started)
 *   t_ms,ax,ay,az,speed_ms,lat,lon,event
 *   t_ms   milliseconds since the start of the recording
 *   ax..az acceleration including gravity, m/s^2 (DeviceMotionEvent.accelerationIncludingGravity)
 *   speed  last GPS speed in m/s (blank if unknown)
 *   lat,lon only on rows where a new GPS fix arrived. A ride added to this repository has them blanked
 *          (gps_removed=1) and its distance kept as distance_m=<metres>: a route can show where the rider lives
 *   event  label:<pothole|speed_breaker|drop|bump|crash|other> or det:<candidate|crash|rejected|hard_brake>
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./detector.js"));
  else root.RRRideLog = factory(root.GHDetector);
})(typeof self !== "undefined" ? self : this, function (GHDetector) {
  const HEADER = "# Fall Guard ride log v1";
  // Logs recorded before 26 Dec 2026 carry the project's old name; they are read the same way.
  const HEADERS = [HEADER, "# RakshaRide ride log v1"];
  const isHeader = line => HEADERS.some(h => line.startsWith(h));
  const LABELS = ["pothole", "speed_breaker", "drop", "bump", "crash", "other"];
  const MIN_GAP_MS = 15;   // keep every sample of a 60 Hz phone (16-17 ms apart), at most ~66 a second

  class RideRecorder {
    constructor(meta = {}) { this.meta = { started: new Date().toISOString(), ...meta }; this.rows = []; this.t0 = null; this.lastT = -Infinity; this.pendingFix = null; this.pendingEvents = []; this.speed = null; }
    now(t) { if (this.t0 == null) this.t0 = t; return Math.round(t - this.t0); }
    motion(t, ax, ay, az) {
      const tm = this.now(t);
      if (tm - this.lastT < MIN_GAP_MS && !this.pendingEvents.length && !this.pendingFix) return;
      this.lastT = tm;
      const f = this.pendingFix; this.pendingFix = null;
      const ev = this.pendingEvents.join(";"); this.pendingEvents = [];
      this.rows.push([tm, ax, ay, az, this.speed, f ? f.lat : null, f ? f.lon : null, ev]);
    }
    gps(lat, lon, speedMs) { this.pendingFix = { lat, lon }; if (speedMs != null && isFinite(speedMs)) this.speed = speedMs; }
    event(name) { this.pendingEvents.push(name); }
    label(kind) { if (LABELS.includes(kind)) this.event("label:" + kind); }
    get seconds() { return this.rows.length ? this.rows[this.rows.length - 1][0] / 1000 : 0; }
    header() {
      return HEADER + " | " + Object.entries(this.meta).map(([k, v]) => `${k}=${String(v).replace(/[|\n]/g, " ")}`).join(" | ") + "\nt_ms,ax,ay,az,speed_ms,lat,lon,event\n";
    }
    /** Samples from..to as CSV lines (lib/ride-store.js saves a ride piece by piece). */
    lines(from = 0, to = this.rows.length) {
      const num = (x, d) => x == null || !isFinite(x) ? "" : (+x).toFixed(d);
      return this.rows.slice(from, to).map(r => [r[0], num(r[1], 3), num(r[2], 3), num(r[3], 3), num(r[4], 2), num(r[5], 6), num(r[6], 6), r[7] || ""].join(",") + "\n").join("");
    }
    toCSV() { return this.header() + this.lines(); }
  }

  function parseCSV(text) {
    const meta = {}, rows = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      if (line[0] === "#") { for (const part of line.split("|").slice(1)) { const i = part.indexOf("="); if (i > 0) meta[part.slice(0, i).trim()] = part.slice(i + 1).trim(); } continue; }
      if (line.startsWith("t_ms")) continue;
      const c = line.split(","), n = i => c[i] === "" || c[i] == null ? null : +c[i];
      rows.push({ t: +c[0], ax: n(1), ay: n(2), az: n(3), speed: n(4), lat: n(5), lon: n(6), event: c.slice(7).join(",") || "" });
    }
    return { meta, rows };
  }

  function haversineM(a, b) {
    const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // Replay one ride through a fresh detector. Labels within +-windowMs of a detector event count as "handled".
  function analyze(ride, { detectorOptions = {}, windowMs = 8000 } = {}) {
    const det = new GHDetector.CrashDetector(detectorOptions);
    const crashes = [], candidates = [], brakes = [], labels = [];
    let distM = 0, last = null, movingS = 0, prevT = null, maxKmh = 0;
    for (const r of ride.rows) {
      if (r.lat != null && r.lon != null) {
        const fix = { lat: r.lat, lon: r.lon, t: r.t };
        if (last) { const d = haversineM(last, fix), dt = (fix.t - last.t) / 1000; if (dt > 0 && d / dt < 60) distM += d; }   // skip GPS jumps > 216 km/h
        last = fix;
      }
      if (r.speed != null) { maxKmh = Math.max(maxKmh, r.speed * 3.6); if (prevT != null && r.speed > 1.4) movingS += (r.t - prevT) / 1000; }
      prevT = r.t;
      for (const e of (r.event || "").split(";")) if (e.startsWith("label:")) labels.push({ t: r.t, kind: e.slice(6) });
      if (r.ax == null) continue;
      const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: r.speed });
      if (!e) continue;
      if (e.type === "candidate") candidates.push({ t: r.t, peakG: e.peakG, speedKmh: r.speed == null ? null : Math.round(r.speed * 3.6), verdict: "open" });
      // the detector's answer to the latest candidate
      const c = candidates[candidates.length - 1];
      if (c && c.verdict === "open" && (e.type === "crash" || e.type === "rejected")) c.verdict = e.type === "crash" ? "crash alarm" : "rejected: " + e.reason;
      if (e.type === "crash") crashes.push({ t: e.t ?? r.t, peakG: e.peakG, tiltDeg: e.tiltDeg, speedKmh: e.speedBeforeKmh });
      if (e.type === "hard_brake") brakes.push({ t: r.t });
    }
    // Rides are published with the positions taken out; the distance they gave is kept in the header.
    if (!last && +ride.meta.distance_m > 0) distM = +ride.meta.distance_m;
    const near = (t, list) => list.some(x => Math.abs(x.t - t) <= windowMs);
    const realCrashes = labels.filter(l => l.kind === "crash");
    const falseAlarms = crashes.filter(c => !near(c.t, realCrashes));
    const byKind = {};
    for (const l of labels) {
      const k = (byKind[l.kind] = byKind[l.kind] || { n: 0, flaggedAsCrash: 0, sawImpact: 0 });
      k.n++; if (near(l.t, crashes)) k.flaggedAsCrash++; if (near(l.t, candidates)) k.sawImpact++;
    }
    const durationS = ride.rows.length ? (ride.rows[ride.rows.length - 1].t - ride.rows[0].t) / 1000 : 0;
    return {
      meta: ride.meta, samples: ride.rows.length, durationMin: +(durationS / 60).toFixed(1), movingMin: +(movingS / 60).toFixed(1),
      km: +(distM / 1000).toFixed(2), maxKmh: Math.round(maxKmh),
      sampleHz: durationS ? +(ride.rows.filter(r => r.ax != null).length / durationS).toFixed(1) : 0,
      candidates: candidates.length, crashes: crashes.length, falseAlarms: falseAlarms.length, hardBrakes: brakes.length,
      realCrashesCaught: realCrashes.filter(l => near(l.t, crashes)).length, realCrashes: realCrashes.length,
      labels: byKind, jolts: candidates.map(c => ({ ...c, t: +(c.t / 1000).toFixed(1) })), falseAlarmTimes: falseAlarms.map(c => +(c.t / 1000).toFixed(1)),
    };
  }

  // Cut the first and last `metres` of the GPS track (and every sample recorded there).
  function trimRide(text, metres) {
    const lines = text.split(/\r?\n/), head = [], body = [];
    for (const l of lines) (l.startsWith("#") || l.startsWith("t_ms") ? head : body).push(l);
    const rows = body.filter(Boolean).map(l => ({ l, c: l.split(",") }));
    const fixes = []; let cum = 0, last = null;
    for (const r of rows) {
      if (r.c[5] === "" || r.c[6] === "" || r.c[5] == null) continue;
      const f = { t: +r.c[0], lat: +r.c[5], lon: +r.c[6] };
      if (last) { const d = haversineM(last, f), dt = (f.t - last.t) / 1000; if (dt > 0 && d / dt < 60) cum += d; }
      f.cum = cum; fixes.push(f); last = f;
    }
    if (cum < 2 * metres + 100) throw new Error(`track is ${Math.round(cum)} m: too short to trim ${metres} m at each end`);
    const t0 = fixes.find(f => f.cum >= metres).t, t1 = [...fixes].reverse().find(f => f.cum <= cum - metres).t;
    const kept = rows.filter(r => +r.c[0] >= t0 && +r.c[0] <= t1).map(r => r.l);
    return { text: [...head, ...kept].join("\n") + "\n", keptM: Math.round(cum - 2 * metres), totalM: Math.round(cum) };
  }

  return { trimRide, RideRecorder, parseCSV, analyze, LABELS, HEADER, isHeader };
});
