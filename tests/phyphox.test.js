// tools/phyphox.js and its place in tools/import-results.js: sensor recordings made with the phyphox app.
// The recordings here are FIXTURES generated below. The real one is data/room/room-2026-12-26-hand-drop.csv (last test).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib");
const P = require("../tools/phyphox.js"), I = require("../tools/import-results.js");
const D = require("../lib/detector.js"), L = require("../lib/ride-log.js");

const HEAD = '"Time (s)","Acceleration x (m/s^2)","Acceleration y (m/s^2)","Acceleration z (m/s^2)","Absolute acceleration (m/s^2)"';
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "rr-phy-"));

// 100 Hz: still, 0.25 s of free fall, one hard landing, still again; repeated `drops` times.
function rawCsv(drops = 1, head = HEAD) {
  const out = [head]; let i = 0;
  const add = (n, x, y, z) => { for (let k = 0; k < n; k++, i++) out.push([(i / 100).toExponential(9), x, y, z, Math.hypot(x, y, z)].join(",")); };
  add(100, 0, 0, 9.81);
  for (let d = 0; d < drops; d++) { add(25, 0.1, 0.1, 0.3); add(1, 150, 60, 200); add(5, 2, 3, 20); add(200, 0, 0, 9.81); }
  return out.join("\n") + "\n";
}
// A minimal zip writer (stored or deflated), enough to build what the app exports.
function zip(files, deflate) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflate ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name), crc = zlib.crc32 ? zlib.crc32(raw) : 0;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(deflate ? 8 : 0, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(dir.length / 2, 8); e.writeUInt16LE(dir.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, e]);
}

test("phyphox: finds each drop once, with its fall time and the height that follows from it", () => {
  const rec = P.parse(Buffer.from(rawCsv(2))), drops = P.findDrops(rec.rows);
  assert.strictEqual(drops.length, 2);
  for (const d of drops) { assert.ok(d.fallMs >= 230 && d.fallMs <= 270, String(d.fallMs)); assert.ok(d.heightCm >= 26 && d.heightCm <= 36, String(d.heightCm)); assert.ok(d.peakG > 25); }
  assert.strictEqual(P.findDrops(P.parse(Buffer.from(rawCsv(0))).rows).length, 0, "a phone lying still has no drop");
});

test("phyphox: reads the exported zip, stored or deflated, and never makes up a speed", () => {
  for (const deflate of [false, true]) {
    const rec = P.parse(zip({ "Raw Data.csv": rawCsv(1), "meta/device.csv": '"property","value"\n"version","1.3.0"\n"deviceModel","iPhone"\n' }, deflate));
    assert.match(rec.app, /^phyphox/);
    const log = L.parseCSV(P.toRideLog(rec, L.HEADER));
    assert.strictEqual(log.rows.length, rec.rows.length);
    assert.ok(log.rows.every(r => r.speed == null && r.lat == null), "no speed and no position in the file");
    assert.strictEqual(log.meta.mount, "hand-drop");
    assert.strictEqual(log.rows.filter(r => /label:drop/.test(r.event || "")).length, 1);
  }
});

test("phyphox: a recording without gravity is refused, because free fall can't be told from lying still", () => {
  const linear = HEAD.replace(/Acceleration ([xyz])/g, "Linear Acceleration $1");
  assert.throws(() => P.parse(Buffer.from(rawCsv(1, linear))));
});

test("importer: a phyphox zip is filed as a room test, dropped phones are rejected; other zips and repeats are skipped", () => {
  const root = scratch(), inbox = path.join(root, "in"); fs.mkdirSync(inbox);
  fs.writeFileSync(path.join(inbox, "drops"), zip({ "Raw Data.csv": rawCsv(2) }, true));
  fs.writeFileSync(path.join(inbox, "photos.zip"), zip({ "a.txt": "hello" }, false));
  const log = I.importFiles([inbox], { root }), by = n => log.find(l => l.file === n);
  assert.strictEqual(by("drops").status, "imported");
  assert.match(by("drops").to[0].replace(/\\/g, "/"), /^data\/room\/room-.*hand-drop\.csv$/);
  assert.strictEqual(by("photos.zip").status, "skipped");
  assert.strictEqual(I.importFiles([path.join(inbox, "drops")], { root })[0].status, "duplicate");
  const rep = I.writeReports({ root, date: "2026-12-26" });
  assert.strictEqual(rep.bench.drops.length, 2);
  assert.ok(rep.bench.drops.every(d => /dropped phone/.test(d.verdict)));
  assert.strictEqual(rep.bench.roomCrashes, 0);
  assert.match(fs.readFileSync(path.join(root, "results", "BENCH.md"), "utf8"), /not a ride and not a crash/);
  assert.ok(!fs.existsSync(path.join(root, "data", "rides")), "never filed as a ride");
});

test("importer: a phyphox recording with no drop in it is skipped, never filed as a phone standing still", () => {
  const root = scratch(), f = path.join(root, "ride.csv"); fs.writeFileSync(f, rawCsv(0));
  const [r] = I.importFiles([f], { root });
  assert.strictEqual(r.status, "skipped");
  assert.match(r.why, /no speed/);
  assert.ok(!fs.existsSync(path.join(root, "data", "room")));
});

test("REAL recording (iPhone, phyphox, 26 Dec 2026): both hand drops pass 4 g and both are rejected", () => {
  const log = L.parseCSV(fs.readFileSync(path.join(__dirname, "..", "data", "room", "room-2026-12-26-hand-drop.csv"), "utf8"));
  const drops = P.findDrops(log.rows), det = new D.CrashDetector(), events = [];
  assert.strictEqual(drops.length, 2);
  assert.ok(drops.every(d => d.peakG > 25), "about seven times the 4 g trigger");
  for (const r of log.rows) { const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: r.speed }); if (e) events.push(e); }
  assert.ok(events.length >= 2 && events.every(e => e.type === "rejected" && /dropped phone/.test(e.reason)), JSON.stringify(events));
});

test("the live demo's copy of the real drop recording matches the filed one, sample for sample", () => {
  const demo = JSON.parse(fs.readFileSync(path.join(__dirname, "../public/phone-drop.json"), "utf8"));
  const rows = fs.readFileSync(path.join(__dirname, "..", demo.source), "utf8").split(/\r?\n/).filter(l => /^\d/.test(l)).map(l => l.split(",").slice(0, 4).map(Number));
  assert.ok(rows.length > 900); assert.deepEqual(demo.samples, rows);
});
