#!/usr/bin/env node
/*
 * REAL DATA false-alarm test: runs public recordings of ordinary riding/driving (no crashes in them) through
 * Fall Guard's phone detector (lib/detector.js, all routes on, thresholds as shipped) and the crash unit's logic
 * (lib/unit-sim.js, fed the recording's GPS speed as if from the phone). Every crash alert is a false alarm.
 * Falls are scored separately by tools/eval-public.js (Boubezoul 2019 stunt falls).
 *
 *   node tools/eval-real-rides.js                          every dataset below whose files are present
 *   node tools/eval-real-rides.js --dataset <id>           one dataset (scooter-marrakech | uah-driveset)
 *   node tools/eval-real-rides.js --inspect <id>           print each file's columns (header, min, median, max)
 *   node tools/eval-real-rides.js --root <folder>          another data/public folder (used by the tests)
 *
 * Files go, unchanged, in data/public/<id>/raw/ (any folder depth; .gitignore keeps them out of git).
 * tools/fetch-real-data.ps1 (Windows) and tools/fetch-real-data.sh unpack a downloaded zip there and run this.
 * Writes results/REAL-RIDES.md, results/real-rides.json and data/public/<id>/SHA256SUMS.
 *
 * Adapter (what is assumed, and checked on each run where possible):
 *  - Units: from the median |a| of the file: about 1 -> g, about 9.8 -> m/s^2. If the median is near 0, the file
 *    has gravity removed: the Sensor Logger profile adds the Gravity.csv stream back; the UAH profile adds 1 g on
 *    the axis in its config (default Z). The detectors only use |a| and angles between gravity vectors, so the
 *    axis order and mounting rotation do not matter; adding a fixed gravity axis does hide real tilt (said in the output).
 *  - Rate: above 60 Hz the stream is block-averaged to 50 Hz for the phone and 100 Hz for the unit (as
 *    tools/eval-public.js does). Slower recordings (UAH: about 10 Hz) are used at their own rate, and the output
 *    says so: a 10 Hz log cannot show a short impact peak, so it tests riding false alarms, not impact sensing.
 *  - Speed: the recording's own GPS speed, held until the next fix for up to 3 s, then "unknown" (null).
 */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const D = require("../lib/detector.js");
const { resample, runUnit } = require("./eval-public.js");

const ROOT = path.resolve(__dirname, "..");
const STALE_MS = 3000, MOVING_KMH = 15;

// Every download attempt, kept even when it failed. Dates are when the attempt was made.
const ATTEMPTS = [
  { date: "2026-12-12", what: "Boubezoul 2019 PTW falls (supplementary files)", url: "ncbi.nlm.nih.gov, doi.org, hal.science, data.mendeley.com, zenodo.org", result: "refused by the build machine's network policy (HTTP 403 at its proxy); see PUBLIC-DATA.md", licence: "not confirmed" },
  { date: "2026-12-22", what: "Boubezoul 2019 PTW falls, again", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC6660605/ and data.mendeley.com", result: "refused by the build machine's network policy (HTTP 403 at its proxy)", licence: "not confirmed" },
  { date: "2026-12-22", what: "UAH-DriveSet (car, phone IMU + GPS)", url: "https://www.robesafe.uah.es/personal/eduardo.romera/uah-driveset/", result: "refused by the build machine's network policy (HTTP 403 at its proxy)", licence: "CC BY-NC 4.0, per the authors' reader repository README (github.com/Eromera/uah_driveset_reader); not checked on the dataset page itself" },
  { date: "2026-12-22", what: "Smartphone IMU/GNSS, 50 cc scooter riding, Marrakech (Mendeley Data ydxdfm547d)", url: "https://data.mendeley.com/datasets/ydxdfm547d/1", result: "found by web search; page read through a web reader; download refused by the build machine's network policy (HTTP 403)", licence: "CC BY 4.0 (dataset page)" },
  { date: "2026-12-22", what: "IMU Data for different Motorcyclist Behaviour (TU Wien, doi:10.48436/re6xk-ydq75)", url: "https://researchdata.tuwien.ac.at/records/re6xk-ydq75", result: "found by web search; download refused by the build machine's network policy (HTTP 403). Not adapted: 10 s segments with no GPS speed, so the detectors' speed gate could only run on an assumed speed", licence: "CC BY 4.0 (record page)" },
];

const DATASETS = {
  "scooter-marrakech": {
    title: "Smartphone IMU/GNSS dataset of urban 50 cc scooter riding in Marrakech, Morocco",
    citation: "Goucheg A, Tajer A, Boulghasoul Z (Cadi Ayyad University). Smartphone IMU/GNSS dataset of urban 50 cc scooter riding in Marrakech, Morocco. Mendeley Data, V1, 2026. doi:10.17632/ydxdfm547d.1",
    page: "https://data.mendeley.com/datasets/ydxdfm547d/1",
    licence: "CC BY 4.0 (as shown on the dataset page, read 2026-12-22 through a web reader; check it when you download)",
    described: "26 rides, 184.7 min, 81.6 km, one rider on a Kymco Agility 50 in city traffic; iPhone 14 Pro with the Sensor Logger app clamped on the rear luggage rack; inertial streams at a nominal 100 Hz, GPS speed at about 1 Hz (from the dataset page; not checked against the files).",
    fit: "A two-wheeler in mixed Indian-like city traffic, phone fixed to the frame: close to the crash unit's mounting and to a phone in a handlebar holder. No falls are reported, so every alert is a false alarm.",
    isTrip: files => files.includes("Location.csv") && (files.includes("TotalAcceleration.csv") || files.includes("Accelerometer.csv")),
    load: loadSensorLogger,
  },
  "uah-driveset": {
    title: "UAH-DriveSet",
    citation: "Romera E, Bergasa LM, Arroyo R. Need data for driver behaviour analysis? Presenting the public UAH-DriveSet. IEEE ITSC 2016, pp. 387-392. doi:10.1109/ITSC.2016.7795584",
    page: "https://www.robesafe.uah.es/personal/eduardo.romera/uah-driveset/",
    licence: "CC BY-NC 4.0 (personal and research use), per the authors' reader repository; not checked on the dataset page itself. Raw files must not be committed here.",
    described: "6 drivers and cars, normal, drowsy and aggressive driving on a motorway and a secondary road, over 500 minutes; phone on the windscreen; accelerometer about 10 Hz, GPS about 1 Hz (from papers that use it; check with --inspect).",
    fit: "A car, not a two-wheeler, and a 10 Hz log: a stress test for hard braking, aggressive cornering and bumps at speed, not for impact sensing. No crashes in it, so every alert is a false alarm.",
    isTrip: files => files.includes("RAW_ACCELEROMETERS.txt") && files.includes("RAW_GPS.txt"),
    load: loadUAH,
  },
};

// ---------- reading ----------
function readTable(file) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(l => l.trim());
  const split = l => l.trim().split(/[,;\t ]+/).map(x => x.replace(/^"|"$/g, ""));
  const first = split(lines[0] || "");
  const header = first.some(x => x !== "" && isNaN(+x)) ? first.map(x => x.toLowerCase()) : null;
  const rows = (header ? lines.slice(1) : lines).map(l => split(l).map(Number)).filter(r => r.length && r.every(v => !isNaN(v)));
  return { header, rows };
}
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const col = (t, ...names) => { if (!t.header) return -1; for (const n of names) { const i = t.header.indexOf(n); if (i >= 0) return i; } return -1; };
function toMs(v, name) {   // "seconds_elapsed" is s; "time" may be s, ms, us or ns since an epoch
  if (name === "seconds_elapsed") return v * 1000;
  const a = Math.abs(v);
  return a > 1e17 ? v / 1e6 : a > 1e14 ? v / 1e3 : a > 1e11 ? v : v * 1000;
}
/** Units from the median magnitude: ~1 -> g, ~9.8 -> m/s^2, near 0 -> gravity removed (unit unknown). */
function unitsOf(vecs) {
  const m = median(vecs.map(v => Math.hypot(...v)));
  if (m > 0.6 && m < 1.6) return { gravity: true, scale: 1, medianMag: m };
  if (m > 6 && m < 15) return { gravity: true, scale: 1 / 9.80665, medianMag: m };
  return { gravity: false, scale: null, medianMag: m };
}

function gAtFresh(gr, t) {   // nearest earlier gravity sample, by binary search
  let lo = 0, hi = gr.gt.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (gr.gt[m] <= t) lo = m; else hi = m - 1; }
  return gr.gv[lo];
}

function loadSensorLogger(dir) {
  const has = f => fs.existsSync(path.join(dir, f));
  const accName = has("TotalAcceleration.csv") ? "TotalAcceleration.csv" : "Accelerometer.csv";
  const acc = readTable(path.join(dir, accName)), loc = readTable(path.join(dir, "Location.csv"));
  const tName = ["seconds_elapsed", "time"].find(n => col(acc, n) >= 0 && col(loc, n) >= 0);
  if (!tName) throw new Error(`${dir}: no shared time column (seconds_elapsed or time)`);
  const xyz = t => ["x", "y", "z"].map(n => col(t, n));
  const ai = xyz(acc); if (ai.some(i => i < 0)) throw new Error(`${dir}/${accName}: no x, y, z columns`);
  const ti = col(acc, tName);
  let vec = acc.rows.map(r => ai.map(i => r[i]));
  const notes = [`acceleration from ${accName}`];
  // Gravity in the file or not: with a Gravity.csv, whichever of |a| and |a + gravity| sits nearer the gravity
  // magnitude decides (riding vibration alone can have a median near 1, so the magnitude test is not enough).
  let gr = null;
  if (has("Gravity.csv")) {
    const t = readTable(path.join(dir, "Gravity.csv")), gi = xyz(t), gti = col(t, tName);
    if (gi.every(i => i >= 0) && gti >= 0) { const gv = t.rows.map(r => gi.map(i => r[i])); gr = { gv, gt: t.rows.map(r => toMs(r[gti], tName)), u: unitsOf(gv) }; }
  }
  const gAt = (() => { let j = 0; return t => { while (j + 1 < gr.gt.length && gr.gt[j + 1] <= t) j++; return gr.gv[j]; }; })();
  let included;
  if (gr && gr.u.gravity) {
    const n = Math.min(vec.length, 20000), gm = gr.u.medianMag, idx = [...Array(n).keys()].map(k => Math.floor(k * vec.length / n));
    const plain = median(idx.map(k => Math.hypot(...vec[k]))), withG = median(idx.map(k => { const g = gAtFresh(gr, toMs(acc.rows[k][ti], tName)); return Math.hypot(...vec[k].map((x, c) => x + g[c])); }));
    included = Math.abs(plain - gm) <= Math.abs(withG - gm);
    if (included) { vec = vec.map(v => v.map(x => x * gr.u.scale)); notes.push(`gravity included in the file; read in the unit of Gravity.csv (${gr.u.scale === 1 ? "g" : "m/s^2"})`); }
    else {
      vec = vec.map((v, k) => { const g = gAt(toMs(acc.rows[k][ti], tName)); return v.map((x, c) => (x + g[c]) * gr.u.scale); });
      notes.push(`gravity removed in the file; added back from Gravity.csv, both read as ${gr.u.scale === 1 ? "g" : "m/s^2"} (the unit of Gravity.csv)`);
    }
  } else {
    const u = unitsOf(vec);
    if (!u.gravity) throw new Error(`${dir}/${accName}: gravity removed (median |a| ${u.medianMag.toFixed(2)}) and no usable Gravity.csv to add it back`);
    vec = vec.map(v => v.map(x => x * u.scale));
    notes.push(`units from the median |a| (${u.medianMag.toFixed(2)}): ${u.scale === 1 ? "g" : "m/s^2"}`);
  }
  const si = col(loc, "speed"), lti = col(loc, tName);
  if (si < 0) throw new Error(`${dir}/Location.csv: no speed column`);
  const fixes = loc.rows.map(r => ({ t: toMs(r[lti], tName), kmh: r[si] >= 0 ? r[si] * 3.6 : null }));   // iOS gives -1 for "no speed"
  return merge(acc.rows.map((r, k) => ({ t: toMs(r[ti], tName), a: vec[k] })), fixes, notes);
}

function loadUAH(dir, cfg = {}) {
  const acc = readTable(path.join(dir, "RAW_ACCELEROMETERS.txt")), gps = readTable(path.join(dir, "RAW_GPS.txt"));
  const tc = cfg.accTimeColumn ?? 0, ac = cfg.accelColumns || [2, 3, 4], gc = cfg.gpsTimeColumn ?? 0, sc = cfg.speedColumn ?? 1;
  let vec = acc.rows.map(r => ac.map(i => r[i]));
  const u = unitsOf(vec), notes = [`columns assumed: time ${tc} (s), acceleration ${ac.join(",")}, GPS time ${gc} (s), speed ${sc} (km/h); check with --inspect`];
  if (u.gravity) vec = vec.map(v => v.map(x => x * u.scale));
  else {
    const ax = cfg.gravityAxis ?? 2, sc2 = cfg.accelUnit === "m/s2" ? 1 / 9.80665 : 1;
    vec = vec.map(v => v.map((x, c) => x * sc2 + (c === ax ? 1 : 0)));
    notes.push(`gravity removed in the file (median |a| ${u.medianMag.toFixed(2)}); 1 g added on axis ${ax}, so the tilt checks see no real tilt`);
  }
  const fixes = gps.rows.map(r => ({ t: r[gc] * 1000, kmh: r[sc] >= 0 ? r[sc] : null }));
  return merge(acc.rows.map((r, k) => ({ t: r[tc] * 1000, a: vec[k] })), fixes, notes);
}

/** Attach to each sample the last GPS fix at or before it (fresh for STALE_MS), on a clock starting at 0. */
function merge(samples, fixes, notes) {
  samples = samples.filter(s => Number.isFinite(s.t) && s.a.every(Number.isFinite)).sort((a, b) => a.t - b.t);
  fixes = fixes.filter(f => Number.isFinite(f.t)).sort((a, b) => a.t - b.t);
  const t0 = samples.length ? samples[0].t : 0;
  let j = -1;
  const out = samples.map(s => {
    while (j + 1 < fixes.length && fixes[j + 1].t <= s.t) j++;
    const f = j >= 0 && s.t - fixes[j].t <= STALE_MS ? fixes[j] : null;
    return { t: Math.round(s.t - t0), a: s.a, kmh: f ? f.kmh : null };
  });
  const dts = []; for (let i = 1; i < Math.min(out.length, 5000); i++) dts.push(out[i].t - out[i - 1].t);
  return { samples: out, rateHz: Math.round(1000 / (median(dts.filter(d => d > 0)) || 1)), notes };
}

function findTrips(dir, isTrip, out = []) {
  if (!fs.existsSync(dir)) return out;
  const ents = fs.readdirSync(dir, { withFileTypes: true }), files = ents.filter(e => e.isFile()).map(e => e.name);
  if (isTrip(files)) out.push(dir);
  for (const e of ents) if (e.isDirectory()) findTrips(path.join(dir, e.name), isTrip, out);
  return out.sort();
}
function listFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); e.isDirectory() ? listFiles(p, out) : out.push(p); }
  return out;
}

// ---------- scoring ----------
function runPhone(stream) {
  const det = new D.CrashDetector(), out = { alarms: [], checkins: 0, hardBrakes: 0, candidates: 0 };
  for (const s of stream) {
    const e = det.push({ t: s.t, ax: s.a[0] * 9.81, ay: s.a[1] * 9.81, az: s.a[2] * 9.81, speed: s.kmh == null ? null : s.kmh / 3.6 });
    if (!e) continue;
    if (e.type === "crash") out.alarms.push({ tS: +(e.t / 1000).toFixed(1), route: e.route, peakG: e.peakG, speedBeforeKmh: e.speedBeforeKmh });
    else if (e.type === "checkin") out.checkins++;
    else if (e.type === "hard_brake") out.hardBrakes++;
    else if (e.type === "candidate") out.candidates++;
  }
  return out;
}

function evaluateTrip(dir, ds, cfg) {
  const { samples, rateHz, notes } = ds.load(dir, cfg);
  if (samples.length < 2) throw new Error(`${dir}: no samples`);
  const fast = rateHz > 60;
  const p = fast ? resample(samples, 50) : samples, u = fast && rateHz >= 100 ? resample(samples, 100) : samples;
  let movingMs = 0, km = 0;
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t, k = samples[i - 1].kmh;
    if (k != null && dt > 0 && dt < STALE_MS) { km += k * dt / 3.6e6; if (k >= MOVING_KMH) movingMs += dt; }
  }
  const phone = runPhone(p), unit = runUnit(u, {}, true);
  return {
    trip: dir, rateHz, phoneRateHz: fast ? 50 : rateHz, unitRateHz: fast && rateHz >= 100 ? 100 : rateHz, notes,
    hours: +(samples[samples.length - 1].t / 3.6e6).toFixed(4), movingHours: +(movingMs / 3.6e6).toFixed(4), km: +km.toFixed(2),
    peakG: +Math.max(...samples.map(s => Math.hypot(...s.a))).toFixed(2),
    phone: { alarms: phone.alarms, checkins: phone.checkins, hardBrakes: phone.hardBrakes },
    unit: { alarms: unit.crashes.map(c => ({ tS: +(c.impactT / 1000).toFixed(1) })), candidates: unit.candidates },
  };
}

function evaluateDataset(id, root) {
  const ds = DATASETS[id], dir = path.join(root, id), raw = path.join(dir, "raw");
  const base = { id, title: ds.title, citation: ds.citation, page: ds.page, licence: ds.licence, described: ds.described, fit: ds.fit };
  const trips = findTrips(raw, ds.isTrip);
  if (!trips.length) return { ...base, status: "not run: files not obtained" };
  const cfgFile = path.join(dir, "config.json"), cfg = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, "utf8")) : {};
  const results = [], errors = [];
  for (const t of trips) { try { results.push(evaluateTrip(t, ds, cfg)); } catch (e) { errors.push(e.message); } }
  for (const r of results) r.trip = path.relative(raw, r.trip) || ".";
  const sum = k => +results.reduce((a, r) => a + r[k], 0).toFixed(3);
  const n = f => results.reduce((a, r) => a + f(r), 0);
  const hours = sum("hours"), km = sum("km");
  const per = (x, d) => d > 0 ? +(x / d).toFixed(3) : null;
  const tot = {
    trips: results.length, hours, movingHours: sum("movingHours"), km,
    phoneAlarms: n(r => r.phone.alarms.length), phoneCheckins: n(r => r.phone.checkins), hardBrakes: n(r => r.phone.hardBrakes), unitAlarms: n(r => r.unit.alarms.length),
  };
  tot.phoneAlarmsPerHour = per(tot.phoneAlarms, hours); tot.phoneAlarmsPer100km = per(tot.phoneAlarms * 100, km);
  tot.phoneCheckinsPerHour = per(tot.phoneCheckins, hours); tot.unitAlarmsPerHour = per(tot.unitAlarms, hours);
  const files = listFiles(raw).map(f => path.relative(dir, f).split(path.sep).join("/")).sort();
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), files.map(f => `${crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, f))).digest("hex")}  ${f}`).join("\n") + "\n");
  return { ...base, status: results.length ? "evaluated" : "not run: files could not be read", fixture: !!cfg.fixture, totals: tot, trips: results, errors };
}

function markdown(res) {
  const L = [];
  L.push("# REAL DATA: false alarms on real riding and driving recordings", "");
  L.push(`Generated by \`node tools/eval-real-rides.js\` on ${res.generated.slice(0, 10)}. Detector thresholds as shipped (lib/detector.js, all routes on; the crash unit's logic in lib/unit-sim.js fed the recording's GPS speed). No tuning on this data.`, "");
  L.push("These recordings contain **no crashes**, so every crash alert counted here is a **false alarm**. Falls (caught or missed, time to alert) are scored on the Boubezoul 2019 stunt-fall dataset by `tools/eval-public.js` ([PUBLIC-DATA.md](PUBLIC-DATA.md)); it has not been obtained either.", "");
  const ran = res.datasets.filter(d => d.status === "evaluated");
  L.push(ran.length ? `**Status:** ${ran.map(d => d.id).join(", ")} evaluated; the rest not run.` : "**Status: not run. No real-data numbers exist yet: the build machine could not download any of the datasets (access record below). Nothing was substituted for them.**", "");
  for (const d of res.datasets) {
    L.push(`## ${d.title} (\`${d.id}\`)`, "");
    L.push(`- **Citation:** ${d.citation}`, `- **Where:** ${d.page}`, `- **Licence:** ${d.licence}`, `- **What it is:** ${d.described}`, `- **Why it fits, and its limits:** ${d.fit}`);
    L.push(`- **Status:** ${d.status}${d.fixture ? " (FIXTURE: made-up test data, not a result)" : ""}`, "");
    if (d.status !== "evaluated") continue;
    const t = d.totals;
    L.push("| Measure | Value |", "|---|---|",
      `| Trips | ${t.trips} |`, `| Hours recorded (moving at 15 km/h or more) | ${t.hours.toFixed(2)} (${t.movingHours.toFixed(2)}) |`, `| Distance (GPS) | ${t.km.toFixed(1)} km |`,
      `| Phone detector: false crash alarms | ${t.phoneAlarms} (${t.phoneAlarmsPerHour} per hour, ${t.phoneAlarmsPer100km ?? "n/a"} per 100 km) |`,
      `| Phone detector: "Are you OK?" check-ins (not alarms) | ${t.phoneCheckins} (${t.phoneCheckinsPerHour} per hour) |`,
      `| Phone detector: hard-braking reports (near-miss map) | ${t.hardBrakes} |`,
      `| Crash unit logic: false crash alarms | ${t.unitAlarms} (${t.unitAlarmsPerHour} per hour) |`, "");
    L.push("| Trip | Rate (Hz) | Hours | km | Peak g | Phone alarms | Check-ins | Unit alarms |", "|---|---|---|---|---|---|---|---|");
    for (const r of d.trips) L.push(`| ${r.trip} | ${r.rateHz} | ${r.hours.toFixed(2)} | ${r.km.toFixed(1)} | ${r.peakG} | ${r.phone.alarms.map(a => `${a.tS}s ${a.route}`).join("; ") || 0} | ${r.phone.checkins} | ${r.unit.alarms.length} |`);
    const notes = [...new Set(d.trips.flatMap(r => r.notes))];
    L.push("", "Adapter notes: " + notes.join("; ") + ".");
    if (d.errors.length) L.push("", "Files that could not be read: " + d.errors.join("; "));
    L.push("");
  }
  L.push("## Access record (every attempt, including failures)", "", "| Date | Dataset | Where | Result | Licence |", "|---|---|---|---|---|");
  for (const a of res.attempts) L.push(`| ${a.date} | ${a.what} | ${a.url} | ${a.result} | ${a.licence} |`);
  L.push("", "## How to run it on a laptop", "",
    "1. Open the dataset page, check the licence, download the zip (Mendeley: \"Download All\").",
    "2. Windows: `powershell -ExecutionPolicy Bypass -File tools\\fetch-real-data.ps1 -Dataset scooter-marrakech -Zip <path to zip>`; macOS/Linux: `sh tools/fetch-real-data.sh scooter-marrakech <path to zip>`. It unpacks into `data/public/<id>/raw/` (kept out of git) and runs this tool.",
    "3. Check the adapter notes on this page (units, gravity, rate). If a column was guessed wrong, `node tools/eval-real-rides.js --inspect <id>` shows every column; UAH column numbers can be set in `data/public/uah-driveset/config.json`.",
    "4. Commit this page, `results/real-rides.json` and `data/public/<id>/SHA256SUMS`; never the raw files (UAH is non-commercial; the scooter set is CC BY 4.0 but large).",
    "", "Never run the scripts that come inside a downloaded dataset; this tool only reads its CSV and text files.", "");
  return L.join("\n");
}

function inspect(id, root) {
  const ds = DATASETS[id]; if (!ds) throw new Error("unknown dataset " + id);
  const trips = findTrips(path.join(root, id, "raw"), ds.isTrip);
  if (!trips.length) { console.log(`no ${id} files in ${path.join(root, id, "raw")}`); return; }
  const d = trips[0]; console.log(`${trips.length} trips; first: ${d}`);
  for (const f of fs.readdirSync(d).filter(f => /\.(csv|txt)$/i.test(f))) {
    const t = readTable(path.join(d, f)); console.log(`\n${f}: ${t.rows.length} rows`);
    const w = t.rows[0] ? t.rows[0].length : 0;
    for (let i = 0; i < w; i++) { const v = t.rows.map(r => r[i]); console.log(`  [${i}] ${t.header ? t.header[i] : ""}  min ${Math.min(...v.slice(0, 1e5))}  median ${median(v)}  max ${Math.max(...v.slice(0, 1e5))}`); }
  }
}

function run({ root = path.join(ROOT, "data", "public"), only = null, write = true } = {}) {
  if (only && !DATASETS[only]) throw new Error("unknown dataset " + only);
  const ids = Object.keys(DATASETS);   // the page always covers every dataset, so --dataset only checks the name
  const res = { generated: new Date().toISOString(), label: "REAL DATA (false-alarm test; no crashes in these recordings)", attempts: ATTEMPTS, datasets: ids.map(id => evaluateDataset(id, root)) };
  if (write && !res.datasets.some(d => d.fixture)) {
    fs.writeFileSync(path.join(ROOT, "results", "REAL-RIDES.md"), markdown(res));
    fs.writeFileSync(path.join(ROOT, "results", "real-rides.json"), JSON.stringify(res, null, 1) + "\n");
  }
  return res;
}

if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  try {
    const root = arg("--root") ? path.resolve(arg("--root")) : undefined;
    if (a.includes("--inspect")) inspect(arg("--inspect"), root || path.join(ROOT, "data", "public"));
    else {
      const res = run({ root, only: arg("--dataset") });
      for (const d of res.datasets) console.log(`${d.id}: ${d.status}${d.totals ? `; ${d.totals.hours.toFixed(2)} h, ${d.totals.km.toFixed(1)} km, phone false alarms ${d.totals.phoneAlarms} (${d.totals.phoneAlarmsPerHour}/h), unit ${d.totals.unitAlarms}` : ""}`);
      console.log("wrote results/REAL-RIDES.md and results/real-rides.json");
    }
  } catch (e) { console.error("error: " + e.message); process.exit(1); }
}

module.exports = { run, markdown, readTable, unitsOf, loadSensorLogger, loadUAH, evaluateDataset, DATASETS, ATTEMPTS };
