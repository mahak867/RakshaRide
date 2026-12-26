// tools/import-results.js: recognising the files testers send back, filing them, and the reports built from them.
// Everything here runs on FIXTURES (tests/fixtures/import/ and rides generated below): made-up files that exist only to
// test the importer. They are imported into a scratch folder, never into the repository's data/ or results/.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const I = require("../tools/import-results.js"), R = require("../tools/replay-rides.js");
const D = require("../lib/detector.js"), L = require("../lib/ride-log.js");

const FX = path.join(__dirname, "fixtures", "import");
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "rr-import-"));
const read = f => fs.readFileSync(f, "utf8");

// A fixture ride: 3 km north at 40 km/h, 50 Hz, GPS once a second, with a labelled speed breaker. No crash.
function fixtureRide({ km = 3, mount = "holder", started = "2026-12-11T17:30:00.000Z" } = {}) {
  const rec = new L.RideRecorder({ started, mount, device: "FIXTURE", fixture: 1 });
  const v = 40 / 3.6, secs = Math.round(km * 1000 / v);
  let lat = 1, t = 0;
  for (let s = 0; s < secs; s++) {
    lat += v / 111320; rec.gps(+lat.toFixed(6), 1, v);
    for (let i = 0; i < 50; i++, t += 20) rec.motion(t, 0.3 + Math.sin(t) * 0.4, 9.81 + Math.cos(t) * 0.5, 0.5);
    if (s === 60) rec.label("speed_breaker");
  }
  return rec.toCSV();
}

test("recognises each kind of file by its content, with or without an extension", () => {
  assert.strictEqual(I.sniff(read(path.join(FX, "fixture-room-test"))), "ride");
  assert.strictEqual(I.sniff(read(path.join(FX, "fixture-phone-bench.csv"))), "ride");
  assert.strictEqual(I.sniff(read(path.join(FX, "fixture-unit-serial"))), "serial");
  assert.strictEqual(I.sniff(read(path.join(FX, "fixture-drill.csv"))), "drill");
  assert.strictEqual(I.sniff("MPU6050 ok\nH,5\nX,not_moving\n"), "serial");
  assert.strictEqual(I.sniff("MPU6050 ok\n# RakshaRide ride log v1 | mount=frame | device=crash-unit RR-1 | rate=50\nt_ms,ax,ay,az,speed_ms,lat,lon,event\n0,0,0,9.8,0,,,\n"), "serial", "a D,1 capture, saved before the rename");
  assert.strictEqual(I.sniff("hello\nworld\n"), "unknown");
  assert.strictEqual(I.sniff(fixtureRide({ km: 0.5 })), "ride");
});

test("fixtures are refused unless explicitly allowed, and never into the repository", () => {
  const root = scratch();
  const log = I.importFiles([FX], { root });
  assert.ok(log.length >= 4 && log.every(l => l.status === "refused"), JSON.stringify(log));
  assert.ok(!fs.existsSync(path.join(root, "data", "rides")) && !fs.existsSync(path.join(root, "data", "bench")));
  assert.throws(() => I.importFiles([FX], { allowFixtures: true }), /scratch --root/);
  assert.throws(() => I.importFiles([FX], { allowFixtures: true, root: path.join(__dirname, "..") }), /scratch --root/);
});

test("imports fixtures into a scratch folder: rides, room test, bench mode, unit serial text, drill", () => {
  const root = scratch(), inbox = path.join(root, "data", "incoming");
  fs.mkdirSync(inbox, { recursive: true });
  for (const f of fs.readdirSync(FX)) fs.copyFileSync(path.join(FX, f), path.join(inbox, f));
  fs.writeFileSync(path.join(inbox, "fixture-ride-a"), fixtureRide());
  fs.writeFileSync(path.join(inbox, "notes.txt"), "just some notes\n");
  const log = I.importFiles([inbox], { root, allowFixtures: true });
  const by = n => log.find(l => l.file === n);
  assert.strictEqual(by("fixture-ride-a").kind, "ride");
  assert.match(by("fixture-ride-a").to[0].replace(/\\/g, "/"), /^data\/rides\/fixture-ride-2026-12-11-holder\.csv$/);
  assert.strictEqual(by("fixture-room-test").kind, "room test (stationary)");
  assert.strictEqual(by("fixture-phone-bench.csv").kind, "phone bench mode");
  assert.match(by("fixture-unit-serial").to[0].replace(/\\/g, "/"), /^data\/bench\/fixture-unit-serial-\d{4}-\d{2}-\d{2}\.txt$/);
  assert.match(by("fixture-drill.csv").to[0].replace(/\\/g, "/"), /^data\/drill\/fixture-drill-/);
  assert.strictEqual(by("notes.txt").status, "skipped");

  // every stored file loses its GPS columns; a ride keeps the distance they gave
  const kept = L.parseCSV(read(path.join(root, by("fixture-ride-a").to[0])));
  assert.ok(kept.rows.every(r => r.lat == null && r.lon == null), "no positions left in the ride");
  assert.strictEqual(L.analyze(kept).km, L.analyze(L.parseCSV(fixtureRide())).km);
  const room = read(path.join(root, by("fixture-room-test").to[0]));
  assert.match(room.split("\n")[0], /gps_removed=1/);
  assert.ok(!/1\.000000/.test(room), "no positions left in the room test");

  const rep = I.writeReports({ root, allowFixtures: true, date: "2026-12-12" });
  const rides = read(path.join(root, "results", "RIDES.md")), bench = read(path.join(root, "results", "BENCH.md")), drill = read(path.join(root, "results", "DRILL.md"));
  for (const md of [rides, bench, drill]) {
    assert.match(md, /FIXTURE DATA/);
    assert.ok(!/\d+\.\d{4,}\s*,\s*-?\d+\.\d{4,}/.test(md), "no GPS points in a results page");
  }
  // rides: about 3 km, 0 false alarms, and no rate from so little riding
  assert.ok(rep.rides.km > 2.8 && rep.rides.km < 3.2, String(rep.rides.km));
  assert.strictEqual(rep.rides.falseAlarms, 0);
  assert.match(rides, /0 false alarms in 3\.\d km.*too little riding to give a rate/s);
  // bench: verdicts counted from the Serial Monitor text
  assert.deepStrictEqual(rep.bench.outcomes, { crash: 2, upright: 2, kept_moving: 1, not_moving: 1, open: 0 });
  assert.match(bench, /siren and unit SOS \(`F`\) in 1\/2, cancelled with the button in 1/);
  assert.match(bench, /\| pothole \| 2 \| impact, stopped upright \| 2 \|/);
  assert.match(bench, /\| crash \| 2 \| crash confirmed \| 1 \|/);
  assert.match(bench, /not riding/);
  assert.match(bench, /stationary false-alarm check/);
  assert.strictEqual(rep.bench.roomCrashes, 0);
  assert.strictEqual(rep.bench.roomImpacts, 2);
  // the phone bench recording: the shake-then-still is confirmed as a crash on the bench
  assert.match(bench, /fixture-phone-bench-2026-12-12\.csv \| 0\.2 \| 301 \| 1 \| 1 \|/);
  // drill: medians and ranges per method, labelled as a tabletop drill, coordinates in notes removed
  assert.deepStrictEqual(rep.drill.voice, { n: 3, medianS: 74, rangeS: [61, 120], medianErrorM: 350, rangeErrorM: [150, 900] });
  assert.deepStrictEqual(rep.drill.fallguard, { n: 3, medianS: 11, rangeS: [9, 27], medianErrorM: 0, rangeErrorM: [0, 0] });
  assert.match(drill, /Tabletop drill, not a field trial/);
  assert.match(drill, /pin at \(location removed\)/);

  // importing the same files again changes nothing
  const again = I.importFiles([inbox], { root, allowFixtures: true });
  assert.ok(again.filter(l => l.status !== "skipped").every(l => l.status === "duplicate"), JSON.stringify(again));
});

test("--trim-m cuts the first and last metres of a ride; too short a ride is not imported", () => {
  const csv = fixtureRide({ km: 3 }), t = I.trimRide(csv, 300);
  const full = L.analyze(L.parseCSV(csv)), cut = L.analyze(L.parseCSV(t.text));
  assert.ok(Math.abs(full.km - cut.km - 0.6) < 0.05, `${full.km} -> ${cut.km}`);
  assert.throws(() => I.trimRide(fixtureRide({ km: 0.5 }), 300), /too short/);
  const root = scratch(), f = path.join(root, "fixture-ride-b");
  fs.writeFileSync(f, csv);
  const log = I.importFiles([f], { root, allowFixtures: true, trimM: 300 });
  assert.match(log[0].why, /first and last 300 m cut/);
  assert.match(read(path.join(root, log[0].to[0])).split("\n")[0], /trimmed_m=300/);
});

test("the real reports leave out fixture files that end up in the data folders", () => {
  const root = scratch(), rides = path.join(root, "data", "rides");
  fs.mkdirSync(rides, { recursive: true });
  fs.writeFileSync(path.join(rides, "fixture-ride-x.csv"), fixtureRide({ km: 1 }));
  const rep = I.writeReports({ root });
  assert.deepStrictEqual(rep.flaggedFixtures, ["fixture-ride-x.csv"]);
  assert.ok(!fs.existsSync(path.join(root, "results", "RIDES.md")));
});

test("replay-rides never counts bench-mode logs or fixtures as riding", () => {
  const root = scratch(), a = path.join(root, "a.csv"), b = path.join(root, "b.csv");
  fs.writeFileSync(a, fixtureRide({ km: 1 }).replace(" | fixture=1", ""));
  fs.writeFileSync(b, fixtureRide({ km: 1 }).replace(" | fixture=1", " | bench=1"));
  const r = R.report([a, b, path.join(FX, "fixture-room-test")]);
  assert.strictEqual(r.rides.length, 1);
  assert.deepStrictEqual(r.skipped.map(s => s.why), ["bench mode (pretend speed, no real ride)", "test fixture"]);
});

test("bench speed: a shake then lying still is a crash only with the pretend speed", () => {
  const rows = L.parseCSV(read(path.join(FX, "fixture-phone-bench.csv"))).rows;
  const run = speedFn => { const det = new D.CrashDetector(); const ev = []; for (const r of rows) { const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: speedFn(det) }); if (e) ev.push(e.type); } return ev; };
  assert.deepStrictEqual(run(det => D.benchSpeed(det, 40)), ["candidate", "crash"]);
  assert.ok(!run(() => 0).includes("crash"), "standing still (speed 0): never a crash");
  assert.strictEqual(D.benchSpeed({ candidate: null }, 40), 40 / 3.6);
  assert.strictEqual(D.benchSpeed({ candidate: {} }, 40), null);
});
