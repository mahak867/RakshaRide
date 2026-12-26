// Ride logs: record -> CSV -> parse -> replay through the detector.
const test = require("node:test");
const assert = require("node:assert");
const D = require("../lib/detector.js"), L = require("../lib/ride-log.js");

// A synthetic ride: 3 min riding north at 40 km/h with a labelled pothole, a stop with a phone drop,
// then a labelled crash. Used only to check the tool; real numbers come from real rides.
function syntheticRide() {
  const rec = new L.RideRecorder({ mount: "pocket", device: "test", note: "synthetic" });
  let t = 1000, lat = 20.2, lon = 85.8;
  const ride = (seconds, kmh) => {
    for (let i = 0; i < seconds * 50; i++, t += 20) {
      if (i % 50 === 0) { lat += (kmh / 3.6) / 111320; rec.gps(lat, lon, kmh / 3.6); }
      rec.motion(t, 0.3 + (Math.random() - 0.5), 9.81 + (Math.random() - 0.5), 0.5 + (Math.random() - 0.5));
    }
  };
  const play = (kind, label) => {
    const tr = D.syntheticTrace(kind, { speedKmh: 40 }), start = t;
    tr.forEach((s, i) => {
      if (i % 50 === 0) rec.gps(lat, lon, s.speed);
      if (label && Math.hypot(s.ax, s.ay, s.az) > 30 && !play.marked) { rec.label(label); play.marked = true; }
      rec.motion(start + s.t, s.ax, s.ay, s.az);
    });
    play.marked = false; t = start + tr[tr.length - 1].t + 20;
  };
  ride(60, 40); play("pothole", "pothole"); ride(60, 40); ride(5, 0); play("drop", "drop"); ride(40, 40); play("crash", "crash");
  return rec;
}

test("CSV round trip keeps samples, GPS fixes and labels", () => {
  const rec = syntheticRide(), csv = rec.toCSV(), parsed = L.parseCSV(csv);
  assert.match(csv.split("\n")[0], /^# Fall Guard ride log v1 \| started=.* \| mount=pocket/);
  assert.strictEqual(parsed.rows.length, rec.rows.length);
  assert.strictEqual(parsed.meta.mount, "pocket");
  assert.deepStrictEqual(parsed.rows.filter(r => r.event.startsWith("label:")).map(r => r.event), ["label:pothole", "label:drop", "label:crash"]);
  assert.ok(parsed.rows.filter(r => r.lat != null).length > 150);
});

test("replay: pothole and drop are not crashes, the labelled crash is caught, distance is right", () => {
  const r = L.analyze(L.parseCSV(syntheticRide().toCSV()));
  assert.strictEqual(r.falseAlarms, 0, JSON.stringify(r));
  assert.strictEqual(r.realCrashes, 1); assert.strictEqual(r.realCrashesCaught, 1);
  assert.strictEqual(r.labels.pothole.flaggedAsCrash, 0); assert.strictEqual(r.labels.pothole.sawImpact, 1);
  assert.strictEqual(r.labels.drop.flaggedAsCrash, 0);
  assert.ok(r.km > 1.6 && r.km < 2.1, `km ${r.km}`);   // 160 s at 40 km/h is about 1.8 km
  assert.ok(r.sampleHz > 45 && r.sampleHz <= 55, `rate ${r.sampleHz}`);
});

test("recorder caps a fast sensor at ~66 samples a second and keeps every sample of a 60 Hz phone", () => {
  const rec = new L.RideRecorder();
  for (let t = 0; t < 1000; t += 5) rec.motion(t, 0, 9.81, 0);   // a 200 Hz sensor
  assert.ok(rec.rows.length <= 67 && rec.rows.length >= 45, String(rec.rows.length));
  const iphone = new L.RideRecorder();
  for (let k = 0; k < 60; k++) iphone.motion(k * 1000 / 60, 0, 9.81, 0);
  assert.strictEqual(iphone.rows.length, 60);
});

test("crash-unit USB log (D,1) parses: unit messages are comments, header metadata is kept", () => {
  const lines = ["MPU6050 ok", "# Fall Guard ride log v1 | mount=frame | device=crash-unit RR-UNIT-01 | rate=50", "t_ms,ax,ay,az,speed_ms,lat,lon,event"];
  for (let t = 0; t <= 4000; t += 20) {
    const hit = t === 2000;
    lines.push(`${t},${hit ? 70.1 : 0.12},${hit ? -20.3 : 0.08},${hit ? 9.9 : 9.79},11.11,${t === 0 ? "20.299700,85.862600" : ","},${hit ? "det:candidate" : ""}`);
    if (t === 2000) lines.push("# K,73");
    if (t === 2500) lines.push("# H,5");
  }
  const log = L.parseCSV(lines.slice(1).join("\n"));
  assert.strictEqual(log.meta.device, "crash-unit RR-UNIT-01"); assert.strictEqual(log.meta.mount, "frame");
  assert.strictEqual(log.rows.length, 201);
  assert.strictEqual(log.rows[0].lat, 20.2997); assert.strictEqual(log.rows[1].lat, null);
  assert.strictEqual(log.rows[100].event, "det:candidate"); assert.strictEqual(log.rows[100].speed, 11.11);
  const r = L.analyze(log);
  assert.ok(r.sampleHz > 45 && r.sampleHz <= 55, `rate ${r.sampleHz}`);
  assert.strictEqual(r.falseAlarms, 0, "a single knock while upright is not a crash");
});
