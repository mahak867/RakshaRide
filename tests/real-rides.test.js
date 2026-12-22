// tools/eval-real-rides.js on FIXTURE recordings: made-up traces written to a scratch folder in the two layouts
// (Sensor Logger CSVs, UAH-DriveSet text files), only to check the adapter (columns, units, gravity, speed,
// counting). They are not data and never reach results/.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const R = require("../tools/eval-real-rides.js"), D = require("../lib/detector.js");
const G = 9.80665;

function ride(kind) {   // 50 Hz synthetic trace, then 60 s of smooth riding so the trip ends moving
  const tr = D.syntheticTrace(kind, { speedKmh: 40, hz: 100, noise: 0.5 });
  if (kind === "pothole") { const end = tr[tr.length - 1].t; for (let i = 1; i <= 6000; i++) tr.push({ t: end + i * 10, ax: 0.3, ay: 9.81, az: 0.5, speed: 40 / 3.6 }); }
  return tr;
}

function sensorLoggerTrip(dir, kind) {
  fs.mkdirSync(dir, { recursive: true });
  const tr = ride(kind), grav = [0.3, 9.81, 0.5].map(v => v / Math.hypot(0.3, 9.81, 0.5) * G);
  // Sensor Logger order (time ns, seconds_elapsed, z, y, x), m/s^2; the pothole ride has gravity removed plus a Gravity file
  const line = (s, v) => `${1.7e18 + s.t * 1e6},${(s.t / 1000).toFixed(3)},${v[2]},${v[1]},${v[0]}`;
  if (kind === "crash") {   // gravity included (the phone turns over, so a fixed gravity stream would be wrong here)
    fs.writeFileSync(path.join(dir, "TotalAcceleration.csv"), "time,seconds_elapsed,z,y,x\n" + tr.map(s => line(s, [s.ax, s.ay, s.az].map(v => v.toFixed(4)))).join("\n"));
  } else {
    fs.writeFileSync(path.join(dir, "Accelerometer.csv"), "time,seconds_elapsed,z,y,x\n" + tr.map(s => line(s, [s.ax, s.ay, s.az].map((v, i) => (v - grav[i]).toFixed(4)))).join("\n"));
    fs.writeFileSync(path.join(dir, "Gravity.csv"), "time,seconds_elapsed,z,y,x\n" + tr.map(s => line(s, grav.map(v => v.toFixed(4)))).join("\n"));
  }
  const fixes = tr.filter(s => s.t % 1000 === 0);
  fs.writeFileSync(path.join(dir, "Location.csv"), "time,seconds_elapsed,latitude,longitude,speed\n" + fixes.map(s => `${1.7e18 + s.t * 1e6},${(s.t / 1000).toFixed(3)},31.6,-8.0,${s.speed.toFixed(2)}`).join("\n"));
}

function uahTrip(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tr = ride("pothole").filter(s => s.t % 100 === 0);   // 10 Hz, gravity removed, Z vertical, in g
  fs.writeFileSync(path.join(dir, "RAW_ACCELEROMETERS.txt"), tr.map(s => `${(s.t / 1000).toFixed(2)} 1 ${(s.ax / G).toFixed(3)} ${(s.az / G).toFixed(3)} ${(s.ay / G - 1).toFixed(3)}`).join("\n"));
  fs.writeFileSync(path.join(dir, "RAW_GPS.txt"), tr.filter(s => s.t % 1000 === 0).map(s => `${s.t / 1000} ${(s.speed * 3.6).toFixed(1)} 40.4 -3.6`).join("\n"));
}

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rr-real-fixture-"));
  for (const id of ["scooter-marrakech", "uah-driveset"]) { fs.mkdirSync(path.join(root, id, "raw"), { recursive: true }); fs.writeFileSync(path.join(root, id, "config.json"), '{"fixture":true}'); }
  sensorLoggerTrip(path.join(root, "scooter-marrakech", "raw", "rides", "R01"), "pothole");
  sensorLoggerTrip(path.join(root, "scooter-marrakech", "raw", "rides", "R02"), "crash");
  uahTrip(path.join(root, "uah-driveset", "raw", "D1", "trip1"));
  return root;
}

test("units are told apart by the median magnitude", () => {
  assert.deepStrictEqual(R.unitsOf([[0, 0, 1], [0, 0.1, 0.99]]).scale, 1);
  assert.ok(Math.abs(R.unitsOf([[0, 0, 9.81]]).scale - 1 / G) < 1e-9);
  assert.strictEqual(R.unitsOf([[0, 0.02, 0.01]]).gravity, false);
});

test("fixture rides: gravity added back, speed read, a pothole is no alarm, a crash trace is counted", () => {
  const root = fixtureRoot();
  const res = R.run({ root, write: false });
  const sc = res.datasets.find(d => d.id === "scooter-marrakech"), ua = res.datasets.find(d => d.id === "uah-driveset");
  assert.strictEqual(sc.status, "evaluated"); assert.strictEqual(sc.fixture, true);
  const [r1, r2] = sc.trips;
  assert.strictEqual(r1.trip, path.join("rides", "R01")); assert.strictEqual(r1.rateHz, 100); assert.strictEqual(r1.phoneRateHz, 50);
  assert.ok(r1.notes.some(n => /Gravity\.csv/.test(n)));
  assert.ok(r1.km > 0.6 && r1.km < 1, String(r1.km));          // about 70 s at 40 km/h
  assert.strictEqual(r1.phone.alarms.length, 0); assert.strictEqual(r1.unit.alarms.length, 0);
  assert.ok(r2.notes.includes("acceleration from TotalAcceleration.csv"));
  assert.strictEqual(r2.phone.alarms.length, 1); assert.strictEqual(r2.unit.alarms.length, 1);
  assert.strictEqual(sc.totals.phoneAlarms, 1);
  assert.ok(sc.totals.phoneAlarmsPerHour > 0);
  assert.ok(fs.readFileSync(path.join(root, "scooter-marrakech", "SHA256SUMS"), "utf8").includes("raw/rides/R01/Location.csv"));
  assert.strictEqual(ua.status, "evaluated"); assert.strictEqual(ua.trips[0].rateHz, 10);
  assert.ok(ua.trips[0].notes.some(n => /1 g added on axis 2/.test(n)));
  assert.strictEqual(ua.totals.phoneAlarms, 0); assert.strictEqual(ua.totals.unitAlarms, 0);
  assert.ok(/FIXTURE/.test(R.markdown(res)));
});

test("missing files: not run, and the access record is kept", () => {
  const res = R.run({ root: fs.mkdtempSync(path.join(os.tmpdir(), "rr-real-empty-")), write: false });
  assert.ok(res.datasets.every(d => d.status.startsWith("not run")));
  assert.ok(R.markdown(res).includes("No real-data numbers exist yet"));
  assert.ok(res.attempts.length >= 4);
});
