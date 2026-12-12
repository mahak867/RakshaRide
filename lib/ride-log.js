/*
 * Ride logs: record real rides on a phone, then replay them through the crash detector and the
 * road-bump detector (lib/bump.js).
 *
 * This is how RakshaRide gets real-world numbers: ride normally with the recorder on, label
 * potholes / speed breakers / phone drops when it is safe (or let a pillion do it), download
 * the CSV, and run `node tools/replay-rides.js data/rides/*.csv`. Every crash the detector
 * raises on a normal ride is a false alarm, so this measures false alarms per 100 km. Bumps
 * found are compared with the pothole / speed breaker / rough patch labels: recall per label,
 * and detections with no label nearby per km (TESTING.md says how to label).
 *
 * CSV format (one line per accelerometer sample, at most ~50 per second):
 *   # RakshaRide ride log v1 | key=value | key=value ...      (header comments: mount, device, started)
 *   t_ms,ax,ay,az,speed_ms,lat,lon,event
 *   t_ms   milliseconds since the start of the recording
 *   ax..az acceleration including gravity, m/s^2 (DeviceMotionEvent.accelerationIncludingGravity)
 *   speed  last GPS speed in m/s (blank if unknown)
 *   lat,lon only on rows where a new GPS fix arrived
 *   event  label:<pothole|speed_breaker|rough_patch|drop|bump|crash|other>
 *          or det:<candidate|crash|rejected|hard_brake|pothole|speed_breaker|rough_patch>
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./detector.js"), require("./bump.js"));
  else root.RRRideLog = factory(root.GHDetector, root.RRBump);
})(typeof self !== "undefined" ? self : this, function (GHDetector, RRBump) {
  const LABELS = ["pothole", "speed_breaker", "rough_patch", "drop", "bump", "crash", "other"];
  const BUMP_LABELS = ["pothole", "speed_breaker", "rough_patch", "bump"];   // a detection near one of these is not false
  const MIN_GAP_MS = 18;   // keep at most ~55 samples a second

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
    toCSV() {
      const head = "# RakshaRide ride log v1 | " + Object.entries(this.meta).map(([k, v]) => `${k}=${String(v).replace(/[|\n]/g, " ")}`).join(" | ");
      const num = (x, d) => x == null || !isFinite(x) ? "" : (+x).toFixed(d);
      return [head, "t_ms,ax,ay,az,speed_ms,lat,lon,event",
        ...this.rows.map(r => [r[0], num(r[1], 3), num(r[2], 3), num(r[3], 3), num(r[4], 2), num(r[5], 6), num(r[6], 6), r[7] || ""].join(","))].join("\n") + "\n";
    }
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
  // Road bumps: a label matches a detection from bumpBeforeMs before the label to bumpAfterMs after it (riders tap
  // the label a few seconds after the bump, once it is safe).
  function analyze(ride, { detectorOptions = {}, windowMs = 8000, bumpOptions = {}, bumpBeforeMs = 10000, bumpAfterMs = 2000 } = {}) {
    const det = new GHDetector.CrashDetector(detectorOptions), bumpDet = RRBump ? new RRBump.BumpDetector(bumpOptions) : null;
    const crashes = [], candidates = [], brakes = [], labels = [], bumps = [], fixes = [];
    let distM = 0, last = null, movingS = 0, prevT = null, maxKmh = 0;
    for (const r of ride.rows) {
      if (r.lat != null && r.lon != null) {
        const fix = { lat: r.lat, lon: r.lon, t: r.t };
        fixes.push(fix);
        if (last) { const d = haversineM(last, fix), dt = (fix.t - last.t) / 1000; if (dt > 0 && d / dt < 60) distM += d; }   // skip GPS jumps > 216 km/h
        last = fix;
      }
      if (r.speed != null) { maxKmh = Math.max(maxKmh, r.speed * 3.6); if (prevT != null && r.speed > 1.4) movingS += (r.t - prevT) / 1000; }
      prevT = r.t;
      for (const e of (r.event || "").split(";")) if (e.startsWith("label:")) labels.push({ t: r.t, kind: e.slice(6) });
      if (r.ax == null) continue;
      const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: r.speed });
      if (!e) continue;
      if (e.type === "candidate") candidates.push({ t: r.t, peakG: e.peakG });
      if (e.type === "crash") crashes.push({ t: e.t ?? r.t, peakG: e.peakG, tiltDeg: e.tiltDeg, speedKmh: e.speedBeforeKmh });
      if (e.type === "hard_brake") brakes.push({ t: r.t });
    }
    if (bumpDet) for (const r of ride.rows) {
      if (r.ax == null) continue;
      const b = bumpDet.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: r.speed });
      if (b) bumps.push(b);
    }
    const near = (t, list) => list.some(x => Math.abs(x.t - t) <= windowMs);
    const realCrashes = labels.filter(l => l.kind === "crash");
    const falseAlarms = crashes.filter(c => !near(c.t, realCrashes));
    const byKind = {};
    for (const l of labels) {
      const k = (byKind[l.kind] = byKind[l.kind] || { n: 0, flaggedAsCrash: 0, sawImpact: 0 });
      k.n++; if (near(l.t, crashes)) k.flaggedAsCrash++; if (near(l.t, candidates)) k.sawImpact++;
    }
    const durationS = ride.rows.length ? (ride.rows[ride.rows.length - 1].t - ride.rows[0].t) / 1000 : 0;
    // road bumps vs labels
    const bumpLabels = labels.filter(l => BUMP_LABELS.includes(l.kind));
    const matches = (b, l) => b.t >= l.t - bumpBeforeMs && b.t <= l.t + bumpAfterMs;
    const fixAt = t => { let f = null; for (const x of fixes) { if (x.t > t + 1000) break; f = x; } return f; };   // GPS lags ~1 s
    const bumpList = bumps.map(b => { const f = fixAt(b.t); return { t: +(b.t / 1000).toFixed(1), kind: b.kind, severity: b.severity, peakG: b.peakG, speedKmh: b.speedKmh,
      lat: f ? f.lat : null, lon: f ? f.lon : null, labelled: bumpLabels.some(l => matches(b, l)) }; });
    const perLabel = {};
    for (const k of ["pothole", "speed_breaker", "rough_patch"]) {
      const ls = labels.filter(l => l.kind === k);
      if (!ls.length) continue;
      const found = ls.filter(l => bumps.some(b => matches(b, l))), asKind = ls.filter(l => bumps.some(b => b.kind === k && matches(b, l)));
      perLabel[k] = { n: ls.length, found: found.length, foundAsKind: asKind.length, recall: +(found.length / ls.length).toFixed(2) };
    }
    const unlabelled = bumpList.filter(b => !b.labelled).length;
    const byKindB = {};
    for (const b of bumps) byKindB[b.kind] = (byKindB[b.kind] || 0) + 1;
    return {
      meta: ride.meta, samples: ride.rows.length, durationMin: +(durationS / 60).toFixed(1), movingMin: +(movingS / 60).toFixed(1),
      km: +(distM / 1000).toFixed(2), maxKmh: Math.round(maxKmh),
      sampleHz: durationS ? +(ride.rows.filter(r => r.ax != null).length / durationS).toFixed(1) : 0,
      candidates: candidates.length, crashes: crashes.length, falseAlarms: falseAlarms.length, hardBrakes: brakes.length,
      realCrashesCaught: realCrashes.filter(l => near(l.t, crashes)).length, realCrashes: realCrashes.length,
      labels: byKind, falseAlarmTimes: falseAlarms.map(c => +(c.t / 1000).toFixed(1)),
      bumps: { detected: bumps.length, byKind: byKindB, labels: perLabel, unlabelled,
        unlabelledPerKm: distM > 0 ? +(unlabelled / (distM / 1000)).toFixed(2) : null, events: bumpList },
    };
  }

  return { RideRecorder, parseCSV, analyze, LABELS, BUMP_LABELS };
});
