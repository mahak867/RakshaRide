#!/usr/bin/env node
/*
 * Imports the files testers send back and regenerates the results that come from them.
 *
 *   node tools/import-results.js [files or folders...] [--trim-m 300] [--as room|ride|bench] [--dry-run]
 *
 * With no paths it reads /mnt/project-files/uploads/hearth and data/incoming/. Files may have no extension:
 * each one is recognised by its content.
 *   - Ride logs from the rider app's recorder (first line "# Fall Guard ride log v1 ...", or the old name)
 *       real ride               -> data/rides/ride-<date>-<mount>.csv   (optionally minus the first/last N metres)
 *       recorded standing still -> data/room/room-<date>-<mount>.csv     (room test; GPS columns removed)
 *       bench mode (bench=1)    -> data/bench/phone-bench-<date>.csv     (pretend speed; GPS columns removed)
 *   - phyphox "Acceleration (with g)" exports, the .zip or its Raw Data.csv (tools/phyphox.js)
 *       no speed in the file    -> data/room/room-<date>-hand-drop.csv    (drops labelled; never a ride or a crash test)
 *   - ESP32 Serial Monitor text (K, C, X, F, H, P lines; a D,1 raw log inside it is kept too)
 *                               -> data/bench/unit-serial-<date>.txt (+ unit-log-<date>.csv)
 *   - Drill tables "run,arm,seconds,error_m,notes" -> data/drill/drill-<date>.csv
 * Then it writes results/RIDES.md (tools/replay-rides.js), results/BENCH.md and results/DRILL.md.
 * No results file ever holds a GPS position.
 *
 * Test fixtures (a file name containing "fixture", a "fixture=1" header or a "# FIXTURE" line) are refused,
 * so they cannot reach the real results. Tests import them with --allow-fixtures into a scratch --root only.
 */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const D = require("../lib/detector.js"), L = require("../lib/ride-log.js"), R = require("./replay-rides.js"), P = require("./phyphox.js");

const REPO = path.resolve(__dirname, "..");
const DEFAULT_INPUTS = ["/mnt/project-files/uploads/hearth", "data/incoming"];
const BENCH_KMH_DEFAULT = 40;
const ROOM_MAX_KM = 0.3, ROOM_MAX_KMH = 15, UNIT_RIDE_MIN_KM = 0.5;

// ---------- recognising files ----------
const MSG = /^(?:#\s*)?([HKXCFP]),(\S*)$/;
const stripStamp = l => l.replace(/\r$/, "").replace(/^\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\s*->\s*/, "").trim();   // Arduino IDE "Show timestamp"

function isFixture(text, name = "") {
  if (/fixture/i.test(path.basename(name))) return true;
  const head = text.split(/\r?\n/, 5).join("\n");
  return /\bfixture\s*=\s*(1|true|yes)\b/i.test(head) || /^#\s*FIXTURE\b/m.test(text);
}

function sniff(text) {
  const lines = text.split(/\r?\n/).map(stripStamp).filter(Boolean);
  if (!lines.length) return "unknown";
  if (lines.some(l => /^run\s*,\s*arm\s*,\s*seconds\s*,\s*error_m\s*,\s*notes\s*$/i.test(l))) return "drill";
  const header = lines.find(l => L.isHeader(l));
  const msgs = lines.filter(l => MSG.test(l)).length;
  if (header && /device=crash-unit|mount=frame/.test(header)) return "serial";   // a D,1 capture from the Serial Monitor
  if (header && L.isHeader(lines[0])) return "ride";
  if (header) return msgs ? "serial" : "ride";
  if (P.isPhyphoxCsv(text)) return "phyphox";
  if (msgs || lines.some(l => /^MPU6050 (ok|NOT FOUND)/.test(l))) return "serial";
  return "unknown";
}

// ---------- ride logs ----------
const meta = text => L.parseCSV(text.split(/\r?\n/).filter(l => l.startsWith("#")).join("\n")).meta;
const truthy = v => /^(1|true|yes)$/i.test(String(v || ""));

function addHeader(text, extra) {
  const lines = text.split(/\r?\n/), i = lines.findIndex(l => L.isHeader(l));
  lines[i] += Object.entries(extra).map(([k, v]) => ` | ${k}=${v}`).join("");
  return lines.join("\n");
}

// Blank the lat and lon columns (room and bench tests are recorded where the tester lives).
function dropGps(text) {
  return text.split(/\r?\n/).map(l => {
    if (!l || l[0] === "#" || l.startsWith("t_ms")) return l;
    const c = l.split(","); if (c.length >= 7) { c[5] = ""; c[6] = ""; } return c.join(",");
  }).join("\n");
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

function haversineM(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// What kind of phone recording this is: "ride", "room" (standing still) or "bench" (bench mode).
function classifyRide(text) {
  const log = L.parseCSV(text), a = L.analyze(log);
  if (truthy(log.meta.bench)) return { kind: "bench", a, meta: log.meta };
  if (a.km < ROOM_MAX_KM && a.maxKmh < ROOM_MAX_KMH) return { kind: "room", a, meta: log.meta };
  return { kind: "ride", a, meta: log.meta };
}

// Replay a phone bench-mode log the way the page ran it: pretend speed until an impact, then unknown.
function replayBench(text) {
  const log = L.parseCSV(text), kmh = +log.meta.bench_kmh || BENCH_KMH_DEFAULT;
  const det = new D.CrashDetector(), out = { kmh, samples: 0, candidates: 0, crashes: 0, rejected: {}, peakG: [], tilt: [], latencyMs: [] };
  for (const r of log.rows) {
    if (r.ax == null) continue;
    out.samples++;
    const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: D.benchSpeed(det, kmh) });
    if (!e) continue;
    if (e.type === "candidate") out.candidates++;
    if (e.type === "rejected") out.rejected[e.reason] = (out.rejected[e.reason] || 0) + 1;
    if (e.type === "crash") { out.crashes++; out.peakG.push(e.peakG); out.tilt.push(e.tiltDeg); out.latencyMs.push(e.confirmedAt - e.t); }
  }
  const t = log.rows.filter(r => r.ax != null);
  out.minutes = t.length ? +((t[t.length - 1].t - t[0].t) / 60000).toFixed(1) : 0;
  out.labels = {};
  for (const r of log.rows) for (const e of (r.event || "").split(";")) if (e.startsWith("label:")) out.labels[e.slice(6)] = (out.labels[e.slice(6)] || 0) + 1;
  return out;
}

// Each free fall and landing in a stationary recording, with what the detector said about that landing.
function dropVerdicts(log) {
  const rows = log.rows.filter(r => r.ax != null), det = new D.CrashDetector(), events = [];
  for (const r of rows) { const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: r.speed }); if (e) events.push({ at: r.t, ...e }); }
  return P.findDrops(rows).map(d => {
    const es = events.filter(e => e.at >= d.fellAt && e.at <= d.landedAt + 1500);
    return { fallMs: d.fallMs, heightCm: d.heightCm, peakG: d.peakG, verdict: es.some(e => e.type === "crash") ? "CRASH ALARM" : es.length && es.every(e => e.type === "rejected") ? `rejected: ${es[0].reason}` : es.map(e => e.type).join(", ") || "no event" };
  });
}

// Room test: the phone stood or was carried around indoors. Every impact must be rejected.
function roomStats(text) {
  const log = L.parseCSV(text), a = L.analyze(log), det = new D.CrashDetector(), reasons = {};
  let impacts = 0, maxG = 0, lastHigh = -Infinity;
  for (const r of log.rows) {
    if (r.ax == null) continue;
    const g = Math.hypot(r.ax, r.ay, r.az) / 9.81;
    maxG = Math.max(maxG, g);
    if (g >= D.DEFAULTS.impactG) { if (r.t - lastHigh > 1000) impacts++; lastHigh = r.t; }   // one impact = samples >= 4 g less than 1 s apart
    const e = det.push({ t: r.t, ax: r.ax, ay: r.ay, az: r.az, speed: r.speed });
    if (e && e.type === "rejected") reasons[e.reason] = (reasons[e.reason] || 0) + 1;
  }
  const labels = {};
  for (const r of log.rows) for (const e of (r.event || "").split(";")) if (e.startsWith("label:")) labels[e.slice(6)] = (labels[e.slice(6)] || 0) + 1;
  return { mount: log.meta.mount || "?", minutes: a.durationMin, sampleHz: a.sampleHz, impacts, crashes: a.crashes, maxG: +maxG.toFixed(1), reasons, labels, maxKmh: a.maxKmh, seconds: +((log.rows[log.rows.length - 1].t - log.rows[0].t) / 1000).toFixed(1), source: log.meta.source || null, drops: dropVerdicts(log) };
}

// ---------- ESP32 Serial Monitor text ----------
const OUTCOME_TEXT = {
  crash: "crash confirmed (K then C)",
  upright: "impact, stopped upright: rejected (X,upright)",
  kept_moving: "impact, kept moving: rejected (X,kept_moving)",
  not_moving: "knock while not moving: rejected (X,not_moving)",
  open: "impact with no verdict in the capture",
};
const EXPECT = { crash: ["crash"], cancel: ["crash"], pothole: ["upright"], parked: ["not_moving"], knock: ["not_moving"] };

function parseSerial(text) {
  const trials = [], other = {}, bumps = [];
  let open = null, last = null, testType = null, logStart = -1;
  const lines = text.split(/\r?\n/).map(stripStamp);
  lines.forEach((l, i) => {
    if (!l) return;
    if (L.isHeader(l) && logStart < 0) logStart = i;
    const marker = /^(?:#\s*)?test\s*:\s*([a-z_ ]+)$/i.exec(l);
    if (marker) { testType = marker[1].trim().toLowerCase().split(/\s+/)[0]; return; }
    const m = MSG.exec(l); if (!m) return;
    const [, k, rest] = m, p = rest.split(",");
    if (k === "H") return;
    if (k === "P") { bumps.push({ kind: p[0], sev: +p[1] }); return; }
    if (k === "K") { if (open) trials.push(open); open = { type: testType, peakG: +p[0] / 10, outcome: "open" }; testType = null; return; }
    if (k === "C") {
      const t = open || { type: testType, peakG: null }; open = null; testType = null;
      Object.assign(t, { outcome: "crash", peakG: +p[0] / 10, tiltDeg: +p[1], kmh: +p[2] });
      trials.push(t); last = t; return;
    }
    if (k === "F") { if (last && last.outcome === "crash") last.fallback = true; return; }   // never keep the coordinates
    if (k === "X") {
      const r = p[0];
      if (r === "upright" || r === "kept_moving") { const t = open || { type: testType, peakG: null }; open = null; testType = null; t.outcome = r; trials.push(t); last = t; return; }
      if (r === "not_moving") { if (open) { trials.push(open); open = null; } trials.push({ type: testType, peakG: null, outcome: "not_moving" }); testType = null; last = trials[trials.length - 1]; return; }
      if (last && last.outcome === "crash" && ["cancelled", "rearmed", "sms_sent", "sms_no_location", "wifi_sent", "wifi_failed", "wifi_down", "wifi_no_location"].includes(r)) { (last.after ||= []).push(r); return; }
      other[r] = (other[r] || 0) + 1;
    }
  });
  if (open) trials.push(open);
  let unitLog = null;
  if (logStart >= 0) {   // the D,1 raw log: header, column line and sample rows; unit messages stay as "# ..." comments
    const keep = lines.slice(logStart).filter(l => l.startsWith("#") || l.startsWith("t_ms") || /^\d+,/.test(l));
    unitLog = keep.join("\n") + "\n";
  }
  return { trials, other, bumps, unitLog, mpu: /MPU6050 ok/.test(text) ? "ok" : /MPU6050 NOT FOUND/.test(text) ? "not found" : null };
}

// ---------- drill tables ----------
function parseCsvLine(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur); return out;
}

function parseDrill(text) {
  const rows = [], bad = [];
  let started = false;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith("#")) continue;
    if (/^run\s*,\s*arm\s*,/i.test(l)) { started = true; continue; }
    if (!started) continue;
    const c = parseCsvLine(l), seconds = parseFloat(c[2]), err = c[3] === "" || c[3] == null ? null : parseFloat(c[3]);
    if (!c[1] || !isFinite(seconds)) { bad.push(l); continue; }
    rows.push({ run: c[0].trim(), arm: c[1].trim().toLowerCase(), seconds, errorM: isFinite(err) ? err : null, notes: c.slice(4).join(",").trim() });
  }
  return { rows, bad };
}

const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const range = a => a.length ? [Math.min(...a), Math.max(...a)] : null;

function drillStats(rows) {
  const arms = {};
  for (const r of rows) (arms[r.arm] ||= []).push(r);
  return Object.fromEntries(Object.entries(arms).map(([arm, rs]) => {
    const s = rs.map(r => r.seconds), e = rs.map(r => r.errorM).filter(x => x != null);
    return [arm, { n: rs.length, medianS: median(s), rangeS: range(s), medianErrorM: median(e), rangeErrorM: range(e) }];
  }));
}

// ---------- the import ----------
function sha(text) { return crypto.createHash("sha256").update(text).digest("hex"); }
function listInputs(p) {
  if (!fs.existsSync(p)) return [];
  const st = fs.statSync(p);
  if (st.isFile()) return [p];
  return fs.readdirSync(p).filter(f => !f.startsWith(".")).map(f => path.join(p, f)).filter(f => fs.statSync(f).isFile()).sort();
}
const dateOf = (iso, file) => (/^\d{4}-\d{2}-\d{2}/.test(iso || "") ? iso.slice(0, 10) : fs.statSync(file).mtime.toISOString().slice(0, 10));
const slug = s => String(s || "unknown").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "unknown";

function uniqueName(dir, base, ext) {
  let n = 1, name = base + ext;
  while (fs.existsSync(path.join(dir, name))) name = `${base}-${++n}${ext}`;
  return name;
}

function importFiles(inputs, opts = {}) {
  const root = path.resolve(opts.root || REPO), trimM = +opts.trimM || 0, dry = !!opts.dryRun;
  if (opts.allowFixtures && root === REPO) throw new Error("fixtures may only be imported into a scratch --root, never into the repository");
  const manifestPath = path.join(root, "data", "import-manifest.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : { imported: [] };
  const seen = new Set(manifest.imported.map(m => m.sourceSha256)), before = manifest.imported.length;
  const log = [];
  const write = (sub, name, text) => {
    const dir = path.join(root, "data", sub);
    if (!dry) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
    return path.join("data", sub, name);
  };
  for (const file of inputs.flatMap(listInputs)) {
    const name = path.basename(file);
    let text, phy = null, hash;
    try {
      const buf = fs.readFileSync(file); text = buf.toString("utf8"); hash = sha(buf);
      if (P.isZip(buf)) {   // the only zip we read is a phyphox export: anything else is skipped below as binary
        try { phy = P.parse(buf); text = P.toRideLog(phy, L.HEADER); } catch (e) { log.push({ file: name, status: "skipped", why: `zip file: ${e.message}` }); continue; }
      } else if (P.isPhyphoxCsv(text)) { phy = P.parse(buf); text = P.toRideLog(phy, L.HEADER); }
    } catch (e) { log.push({ file: name, status: "unreadable", why: e.message }); continue; }
    if (text.includes("\u0000")) { log.push({ file: name, status: "skipped", why: "binary file" }); continue; }
    const fixture = isFixture(text, name);
    if (fixture && !opts.allowFixtures) { log.push({ file: name, status: "refused", why: "test fixture: never imported into real results" }); continue; }
    const kind = phy ? "phyphox" : sniff(text);
    if (kind === "unknown") { log.push({ file: name, status: "skipped", why: "not a ride log, Serial Monitor text or drill table" }); continue; }
    if (seen.has(hash)) { log.push({ file: name, status: "duplicate", why: "already imported" }); continue; }
    const fx = fixture ? "fixture-" : "", made = [];
    try {
      if (kind === "phyphox") {   // no speed and no GPS in the file, so it is always filed as a stationary test
        const date = dateOf(phy.started, file), drops = P.findDrops(phy.rows);
        if (!drops.length) { log.push({ file: name, status: "skipped", why: "no drop in this phyphox recording. If it is a ride, it can't be used: phyphox saved no speed, so record rides with Fall Guard's own ride log" }); continue; }   // never file a ride as "nobody was riding"
        made.push(write("room", uniqueName(path.join(root, "data", "room"), `${fx}room-${date}-hand-drop`, ".csv"), addHeader(text, { source_sha256: hash.slice(0, 16) })));
        log.push({ file: name, status: "imported", kind: "phyphox recording (stationary)", to: made, why: `${(phy.rows[phy.rows.length - 1].t / 1000).toFixed(1)} s, ${drops.length} drop(s) found` });
      } else if (kind === "ride") {
        let { kind: k, a, meta: m } = classifyRide(text);
        if (opts.as && ["ride", "room", "bench"].includes(opts.as)) k = opts.as;
        const date = dateOf(m.started, file), extra = { source_sha256: hash.slice(0, 16) };
        if (k === "ride") {
          let out = text, note = "";
          if (trimM > 0) { const t = trimRide(text, trimM); out = t.text; extra.trimmed_m = trimM; note = `, first and last ${trimM} m cut (${t.keptM} of ${t.totalM} m kept)`; }
          const dir = path.join(root, "data", "rides");
          made.push(write("rides", uniqueName(dir, `${fx}ride-${date}-${slug(m.mount)}`, ".csv"), addHeader(out, extra)));
          log.push({ file: name, status: "imported", kind: "ride", to: made, why: `${a.km} km, max ${a.maxKmh} km/h${note}` });
        } else {
          extra.gps_removed = 1;
          const sub = k === "bench" ? "bench" : "room", base = k === "bench" ? `${fx}phone-bench-${date}` : `${fx}room-${date}-${slug(m.mount)}`;
          made.push(write(sub, uniqueName(path.join(root, "data", sub), base, ".csv"), addHeader(dropGps(text), extra)));
          log.push({ file: name, status: "imported", kind: k === "bench" ? "phone bench mode" : "room test (stationary)", to: made, why: `${a.durationMin} min, max ${a.maxKmh} km/h` });
        }
      } else if (kind === "serial") {
        const s = parseSerial(text), date = dateOf(null, file), bdir = path.join(root, "data", "bench");
        // A D,1 log recorded on a real ride (the unit on a bike) is riding data; a bench log is not.
        let unitRide = false;
        if (s.unitLog) { const a = L.analyze(L.parseCSV(s.unitLog)); unitRide = a.km >= UNIT_RIDE_MIN_KM; }
        made.push(write("bench", uniqueName(bdir, `${fx}unit-serial-${date}`, ".txt"), `# source_sha256=${hash.slice(0, 16)}\n` + text.replace(/^(\s*(?:\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\s*->\s*)?(?:#\s*)?F,)[^\r\n]*/gm, "$1location_removed")));
        if (s.unitLog) {
          const t = addHeader(unitRide ? s.unitLog : dropGps(s.unitLog), unitRide ? { source_sha256: hash.slice(0, 16) } : { source_sha256: hash.slice(0, 16), gps_removed: 1 });
          made.push(unitRide ? write("rides", uniqueName(path.join(root, "data", "rides"), `${fx}ride-${date}-frame`, ".csv"), t)
                             : write("bench", uniqueName(bdir, `${fx}unit-log-${date}`, ".csv"), t));
        }
        log.push({ file: name, status: "imported", kind: "ESP32 Serial Monitor text", to: made, why: `${s.trials.length} trial(s)${s.unitLog ? ", with a D,1 raw log" + (unitRide ? " recorded on a ride" : "") : ""}` });
      } else if (kind === "drill") {
        const d = parseDrill(text);
        if (!d.rows.length) { log.push({ file: name, status: "skipped", why: "drill table with no valid rows" }); continue; }
        made.push(write("drill", uniqueName(path.join(root, "data", "drill"), `${fx}drill-${dateOf(null, file)}`, ".csv"), text.endsWith("\n") ? text : text + "\n"));
        log.push({ file: name, status: "imported", kind: "drill table", to: made, why: `${d.rows.length} run(s)${d.bad.length ? `, ${d.bad.length} line(s) not understood` : ""}` });
      }
    } catch (e) { log.push({ file: name, status: "failed", kind, why: e.message }); continue; }
    seen.add(hash);
    manifest.imported.push({ sourceSha256: hash, kind, importedAs: made, importedOn: new Date().toISOString().slice(0, 10), fixture: fixture || undefined });
  }
  if (!dry && manifest.imported.length > before) { fs.mkdirSync(path.dirname(manifestPath), { recursive: true }); fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n"); }
  return log;
}

// ---------- reports ----------
const files = (dir, re) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => re.test(f)).sort().map(f => path.join(dir, f)) : [];
const fmt = (x, d) => x == null ? "–" : d == null ? (Number.isInteger(+x) ? String(+x) : (+x).toFixed(1)) : (+x).toFixed(d);
const rangeTxt = (r, d = 0) => r ? `${fmt(r[0], d)}–${fmt(r[1], d)}` : "–";
const fixtureBanner = "> **FIXTURE DATA.** Every file behind this page is a generated test fixture, not a result. It exists only to test the importer.\n\n";

function writeReports(opts = {}) {
  const root = path.resolve(opts.root || REPO), date = opts.date || new Date().toISOString().slice(0, 10), fixtures = !!opts.allowFixtures;
  const keep = f => fixtures || !isFixture(fs.readFileSync(f, "utf8"), f);
  const flagged = [];
  const pick = (dir, re) => files(path.join(root, "data", dir), re).filter(f => keep(f) || (flagged.push(path.basename(f)), false));
  const resDir = path.join(root, "results"); fs.mkdirSync(resDir, { recursive: true });
  const banner = fixtures ? fixtureBanner : "";
  const out = {};

  // RIDES.md (only when there are rides: the page keeps saying "none yet" otherwise)
  const rides = pick("rides", /\.csv$/);
  if (rides.length) { const r = R.report(rides, { date, allowFixtures: fixtures }); fs.writeFileSync(path.join(resDir, "RIDES.md"), banner + r.md); out.rides = { files: rides.length, km: r.km, falseAlarms: r.falseAlarms, ruleOfThree: r.ruleOfThree }; }

  // BENCH.md
  const serial = pick("bench", /^(fixture-)?unit-serial-.*\.txt$/), unitLogs = pick("bench", /^(fixture-)?unit-log-.*\.csv$/);
  const phoneBench = pick("bench", /^(fixture-)?phone-bench-.*\.csv$/), room = pick("room", /\.csv$/);
  if (serial.length || phoneBench.length || room.length || unitLogs.length) {
    const trials = [], other = {}, bumps = []; let mpuFail = 0;
    for (const f of serial) { const s = parseSerial(fs.readFileSync(f, "utf8")); trials.push(...s.trials); bumps.push(...s.bumps); for (const [k, v] of Object.entries(s.other)) other[k] = (other[k] || 0) + v; if (s.mpu === "not found") mpuFail++; }
    const by = o => trials.filter(t => t.outcome === o);
    const crashes = by("crash"), after = r => crashes.filter(t => (t.after || []).includes(r)).length;
    const typed = trials.filter(t => t.type);
    const types = [...new Set(typed.map(t => t.type))];
    const g = trials.map(t => t.peakG).filter(x => x != null), tilt = crashes.map(t => t.tiltDeg).filter(x => x != null);
    const pb = phoneBench.map(f => ({ file: path.basename(f), ...replayBench(fs.readFileSync(f, "utf8")) }));
    const rm = room.map(f => ({ file: path.basename(f), ...roomStats(fs.readFileSync(f, "utf8")) }));
    const dropTable = rm.flatMap(r => r.drops.map((d, i) => ({ file: r.file, n: i + 1, ...d })));
    const roomCrashes = rm.reduce((a, r) => a + r.crashes, 0), roomImpacts = rm.reduce((a, r) => a + r.impacts, 0);
    const roomLabels = {}; for (const r of rm) for (const [k, v] of Object.entries(r.labels)) roomLabels[k] = (roomLabels[k] || 0) + v;
    const md = `# Bench and room tests

Generated by \`node tools/import-results.js\` on ${date}. **Nothing on this page is riding data, and nothing here measures how well a real crash is caught.** Bench tests check that the detection logic runs on real hardware and gives the expected verdicts for hand-made motions; room tests check that a phone that is not moving never raises a crash alarm. Riding results are in [RIDES.md](RIDES.md); the public fall data is in [PUBLIC-DATA.md](PUBLIC-DATA.md).

${banner}## 1. Crash unit on the bench (ESP32 Serial Monitor text)
${serial.length ? `${serial.length} capture(s) in \`data/bench/\`. A bench test is the board rapped and tipped by hand, with the speed typed in (\`S,40,...\`): it is not a crash and not a field trial.${mpuFail ? ` **${mpuFail} capture(s) report "MPU6050 NOT FOUND".**` : ""}

| Verdict the unit printed | Count |
|---|---|
${Object.entries(OUTCOME_TEXT).map(([k, v]) => `| ${v} | ${by(k).length} |`).join("\n")}
| **All trials** | **${trials.length}** |

After a confirmed crash: siren and unit SOS (\`F\`) in ${crashes.filter(t => t.fallback).length}/${crashes.length}, cancelled with the button in ${after("cancelled")}, SMS sent in ${after("sms_sent")}, posted over Wi-Fi in ${after("wifi_sent")}, re-armed after 60 s in ${after("rearmed")}.
Peak g at the impact (from \`K\`/\`C\`): median ${fmt(median(g), 1)} g, range ${rangeTxt(range(g), 1)} g. Tilt at confirmation: median ${fmt(median(tilt))}°, range ${rangeTxt(range(tilt))}°.${bumps.length ? ` Road-bump messages (\`P\`) during bench tests: ${bumps.length}.` : ""}${Object.keys(other).length ? ` Other unit messages: ${Object.entries(other).map(([k, v]) => `\`X,${k}\` ×${v}`).join(", ")}.` : ""}
${types.length ? `
Trials marked with a \`test: <type>\` line before them:

| Test | Trials | Expected verdict | Got it |
|---|---|---|---|
${types.map(t => { const ts = typed.filter(x => x.type === t), exp = EXPECT[t]; return `| ${t} | ${ts.length} | ${exp ? exp.map(e => OUTCOME_TEXT[e].split(":")[0].split(" (")[0]).join(" or ") : "–"} | ${exp ? ts.filter(x => exp.includes(x.outcome)).length + (t === "cancel" ? ` (cancelled: ${ts.filter(x => (x.after || []).includes("cancelled")).length})` : "") : "–"} |`; }).join("\n")}
` : `
No \`test: <type>\` marker lines, so trials are counted by the verdict only; the tester's own counts of what they did go next to this table.
`}${unitLogs.length ? `\nRaw unit logs (\`D,1\`) kept for replay: ${unitLogs.length} file(s), GPS columns removed.\n` : ""}` : "No Serial Monitor captures imported yet.\n"}
## 2. Phone bench mode (pretend ${BENCH_KMH_DEFAULT} km/h, no real ride)
${pb.length ? `Recorded with "Bench test" ticked in the rider app: the detector was given a pretend speed until an impact, so a hard shake followed by laying the phone still runs the real crash path indoors. **These minutes are not riding and count towards no km or false-alarm rate.**

| File | Min | Samples | Impacts (stage 1) | Crash alarms | Rejected | Impact → confirmed |
|---|---|---|---|---|---|---|
${pb.map(r => `| ${r.file} | ${r.minutes} | ${r.samples} | ${r.candidates} | ${r.crashes} | ${Object.entries(r.rejected).map(([k, v]) => `${v}× ${k}`).join("; ") || "–"} | ${r.latencyMs.length ? `median ${(median(r.latencyMs) / 1000).toFixed(1)} s` : "–"} |`).join("\n")}
` : "No bench-mode recordings imported yet.\n"}
## 3. Phone room tests (stationary false-alarm check)
${rm.length ? `Recorded indoors with the phone standing still, dropped, shaken or carried (TESTING.md part A, or a phyphox sensor recording). Nobody was riding, so the speed gate (15 km/h) should reject every impact: this checks the gate, **not** crash detection accuracy.

| File | Mount | Min | Sample rate | Peak g | Impacts ≥ 4 g | Crash alarms (should be 0) | Labels |
|---|---|---|---|---|---|---|---|
${rm.map(r => `| ${r.file} | ${r.mount} | ${r.minutes >= 1 ? r.minutes : (r.seconds / 60).toFixed(2)} | ${r.sampleHz} Hz | ${r.maxG} | ${r.impacts} | ${r.crashes} | ${Object.entries(r.labels).map(([k, v]) => `${k} ${v}`).join(", ") || "–"} |`).join("\n")}

Total: ${roomCrashes} crash alarm(s) over ${roomImpacts} impact(s) of 4 g or more${Object.keys(roomLabels).length ? ` (labelled: ${Object.entries(roomLabels).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}.${roomCrashes === 0 && roomImpacts >= 10 ? ` 0 alarms in ${roomImpacts} impacts: by the rule of three the 95% upper bound is about ${(300 / roomImpacts).toFixed(0)}% of stationary impacts.` : ""}
${dropTable.length ? `
### Phone drops, one by one
Free fall and landing found in the raw samples (free fall: under 0.35 g for 0.1 s or more). The height is worked out from the fall time (h = g·t²/2), not measured. The landing passes the detector's 4 g trigger, so a detector that looked only at g-force would have raised an alarm; the speed check is what rejects it.

| File | Drop | Free fall | Height (worked out) | Peak at landing | Verdict |
|---|---|---|---|---|---|
${dropTable.map(d => `| ${d.file} | ${d.n} | ${(d.fallMs / 1000).toFixed(2)} s | about ${d.heightCm} cm | ${d.peakG} g | ${d.verdict} |`).join("\n")}

**What this shows and does not show.** It shows a dropped phone being rejected on real phone sensor data. It is not a ride and not a crash: it says nothing about how many real crashes are caught, and ${dropTable.length === 1 ? "one drop is" : dropTable.length + " drops are"} far too few for a rate.
` : ""}` : "No room-test recordings imported yet.\n"}`;
    fs.writeFileSync(path.join(resDir, "BENCH.md"), md);
    out.bench = { serialFiles: serial.length, trials: trials.length, outcomes: Object.fromEntries(Object.keys(OUTCOME_TEXT).map(k => [k, by(k).length])), phoneBench: pb.length, room: rm.length, roomCrashes, roomImpacts, drops: dropTable.map(({ file, n, ...d }) => d) };
  }

  // DRILL.md
  const drills = pick("drill", /\.csv$/);
  if (drills.length) {
    const rows = drills.flatMap(f => parseDrill(fs.readFileSync(f, "utf8")).rows), st = drillStats(rows);
    const redact = s => s.replace(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g, "(location removed)").replace(/\|/g, "/");
    const md = `# "Missing minutes" drill

Generated by \`node tools/import-results.js\` on ${date} from ${drills.length} table(s) in \`data/drill/\`. **Tabletop drill, not a field trial:** two people, one playing a caller and one a dispatcher with a map, at spots chosen by the caller. No real emergency number was called. It compares how long it takes to put a correct pin on a map by voice against Fall Guard sending the position.

${banner}| Method | Runs | Median time | Range | Median pin error | Range |
|---|---|---|---|---|---|
${Object.entries(st).map(([arm, s]) => `| ${arm} | ${s.n} | ${fmt(s.medianS)} s | ${rangeTxt(s.rangeS)} s | ${s.medianErrorM == null ? "–" : fmt(s.medianErrorM) + " m"} | ${s.rangeErrorM ? rangeTxt(s.rangeErrorM) + " m" : "–"} |`).join("\n")}

)} runs): read the medians and ranges, not percentages. Fall Guard's time includes the 20 s "I'm OK" window only if the tester waited it out; the notes say which.

| Run | Method | Seconds | Pin error (m) | Notes |
|---|---|---|---|---|
${rows.map(r => `| ${r.run} | ${r.arm} | ${fmt(r.seconds)} | ${r.errorM == null ? "–" : fmt(r.errorM)} | ${redact(r.notes) || ""} |`).join("\n")}
`;
    fs.writeFileSync(path.join(resDir, "DRILL.md"), md);
    out.drill = st;
  }
  out.flaggedFixtures = flagged;
  fs.writeFileSync(path.join(resDir, "imported-results.json"), JSON.stringify({ generated: date, fixture: fixtures || undefined, ...out }, null, 2) + "\n");
  require("./real-data-summary.js").update(resDir);
  return out;
}

// ---------- command line ----------
function parseArgs(argv) {
  const o = { inputs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--trim-m") o.trimM = +argv[++i];
    else if (a === "--root") o.root = argv[++i];
    else if (a === "--as") o.as = argv[++i];
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--allow-fixtures") o.allowFixtures = true;
    else if (a === "--reports-only") o.reportsOnly = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else o.inputs.push(a);
  }
  return o;
}

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]); process.exit(0); }
  const root = path.resolve(o.root || REPO);
  const inputs = o.inputs.length ? o.inputs : DEFAULT_INPUTS.map(p => path.isAbsolute(p) ? p : path.join(root, p));
  try {
    if (!o.reportsOnly) {
      const log = importFiles(inputs, { ...o, root });
      for (const l of log) console.log(`${l.status.padEnd(9)} ${l.file}${l.kind ? ` [${l.kind}]` : ""}${l.to ? " -> " + l.to.join(", ") : ""}${l.why ? "  (" + l.why + ")" : ""}`);
      if (!log.length) console.log("Nothing to import in: " + inputs.join(", "));
      if (log.some(l => l.kind === "ride") && !o.trimM) console.log("Note: rides were imported untrimmed. Re-import with --trim-m 300 (after deleting them) to cut the first and last 300 m.");
    }
    if (!o.dryRun) { const r = writeReports({ root, allowFixtures: o.allowFixtures }); console.log("results:", JSON.stringify(r)); }
  } catch (e) { console.error("error: " + e.message); process.exit(1); }
}

module.exports = { sniff, isFixture, trimRide, dropGps, classifyRide, replayBench, roomStats, parseSerial, parseDrill, drillStats, importFiles, writeReports, median };
