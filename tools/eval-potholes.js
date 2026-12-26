#!/usr/bin/env node
/* Pothole accuracy, before and after the changes of 26 Dec 2026. Writes results/POTHOLES.md (about a minute, 4 processes).
 *   1. REAL recordings: does the same ride give the same road reports at different sample rates? (lib/bump.js)
 *   2. SIMULATED rides at 50 to 500 samples a second, none of them used to choose the fix. (lib/bump.js)
 *   3. SIMULATED depth pictures, on random numbers not used to choose the new rules. (lib/scan.js)
 * "Before" is the same code with the change switched off: minStepMs 0, strict false.
 * Usage: node tools/eval-potholes.js */
const fs = require("fs"), path = require("path"), zlib = require("zlib"), { fork } = require("child_process");
const B = require("../lib/bump.js"), S = require("../lib/scan.js"), { rng } = require("../lib/pointcloud.js");
const DATA = path.join(__dirname, "../data"), KINDS = ["pothole", "speed_breaker", "rough_patch"], WORKERS = 4;
const VERSIONS = { before: { minStepMs: 0 }, after: {} }, ASSUMED_KMH = 25;
const add = (T, k, n = 1) => { T[k] = (T[k] || 0) + n; };

function load(file) {
  const raw = file.endsWith("gz") ? zlib.gunzipSync(fs.readFileSync(file)).toString() : fs.readFileSync(file, "utf8");
  const L = raw.trim().split("\n").filter(l => !l.startsWith("#")), head = L[0].split(",");
  return L.slice(1).map(l => { const c = l.split(","); return Object.fromEntries(head.map((h, i) => [h, c[i] === "" || c[i] == null ? null : +c[i]])); });
}
function reports(samples, opts) { const d = new B.BumpDetector(opts), out = []; for (const s of samples) out.push(...d.push(s)); out.push(...d.flush()); return out; }

// ---- 1. one recording at several sample rates
function thin(rows, hz) { const out = []; let next = -Infinity; for (const r of rows) if (r.t_ms >= next) { out.push(r); next = Math.max(next + 1000 / hz, r.t_ms + 1000 / hz - 1); } return out; }
function consistency(rel) {
  const rows = load(path.join(DATA, rel)), real = "speed_ms" in rows[0], own = Math.round((rows.length - 1) / (rows[rows.length - 1].t_ms - rows[0].t_ms) * 1000);
  const rates = [own, 250, 200, 100, 60, 50].filter((h, i) => !i || h < own - 5); if (rates.length === 1) rates.push(30);
  const res = { file: path.basename(rel), real, rates, before: [], after: [] };
  for (const v in VERSIONS) for (const hz of rates) {
    let speed = null;
    const ev = reports((hz === own ? rows : thin(rows, hz)).map(r => { if (r.speed_ms != null) speed = r.speed_ms; return { t: r.t_ms, ax: r.ax, ay: r.ay, az: r.az, speed: real ? speed : ASSUMED_KMH / 3.6 }; }), VERSIONS[v]);
    res[v].push(KINDS.map(k => ev.filter(e => e.kind === k).length));
  }
  return res;
}

// ---- 2. simulated rides. The road is the one tools/eval-bump.js uses, with other random numbers.
const SPEEDS = [15, 25, 35, 45, 55, 70], MOUNTS = ["holder", "tank", "pocket", "unit"], RATES = [50, 100, 200, 500], RIDES = 100;
function simRide(i, hz) {
  const r = B.rng(900000 + i), v = SPEEDS[i % 6], mount = MOUNTS[Math.floor(i / 6) % 4], events = []; let x = 50;
  const pothole = () => ({ type: "pothole", depthCm: r.range(3, 12), lengthCm: r.range(30, 120) });
  const breaker = () => ({ type: "breaker", heightCm: r.range(5, 12), widthM: r() < 0.5 ? r.range(0.4, 1.2) : r.range(2.5, 4), crossKmh: v > 25 && r() < 0.7 ? r.range(12, 25) : null });
  const items = [pothole, pothole, breaker, breaker, () => ({ type: "rough", lengthM: r.range(30, 120), level: 1 + Math.floor(r() * 3) }),
    () => ({ type: "joint", n: r() < 0.5 ? 1 : 8, spacingM: r.range(4, 6), depthCm: r.range(1, 2.5), gapCm: r.range(2, 6), stepCm: r() < 0.5 ? 0 : r.range(0.2, 0.6) }),
    () => ({ type: "brake", decelG: r.range(0.3, 0.8) }), () => ({ type: "knock" }), () => ({ type: "stop", holdS: 5 })];
  for (let k = items.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [items[k], items[j]] = [items[j], items[k]]; }
  for (const mk of items) { const e = mk(); e.x = x; events.push(e); x += (e.lengthM || (e.n || 1) * (e.spacingM || 0)) + r.range(70, 110); }
  return B.syntheticRide({ seed: 700000 + i, speedKmh: v, lengthM: x + 40, mount, events, hz });
}
function scoreRide(T, tag, ride, opts) {
  const evs = reports(ride.samples, opts), used = new Set();
  for (const t of ride.truth) {
    if (!KINDS.includes(t.kind)) continue;
    const e = evs.find(e => !used.has(e) && e.kind === t.kind && (t.kind === "rough_patch" ? e.tStart <= t.t1 + 1000 && e.tEnd >= t.t - 1000 : e.t >= t.t - 1500 && e.t <= t.t + 2000));
    add(T, `${tag} ${t.kind} n`); if (e) { used.add(e); add(T, `${tag} ${t.kind} found`); }
  }
  for (const e of evs) if (!used.has(e)) add(T, `${tag} ${e.kind} false`);
}

// ---- 3. simulated depth pictures: phone angle and height wrong, smooth distortion, noise, 8-bit rounding
const PICS = { "small errors": { dp: 3, roll: 4, dh: 0.08, warp: 0.012, noise: 0.004 }, "small errors, 8-bit": { dp: 3, roll: 4, dh: 0.08, warp: 0.012, noise: 0.004, q: 1 },
  "larger errors, 8-bit": { dp: -3, roll: -3, dh: -0.05, warp: 0.02, noise: 0.006, q: 1 } }, PER = 23;
const W = 160, H = 120, cam = () => S.camera({ W, H, heightM: 1.3, pitchDeg: 50, vfovDeg: 60 });
function picture(R, o, hole) {
  const G = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R());
  const c = S.camera({ W, H, heightM: 1.3 + o.dh, pitchDeg: 50 + o.dp, vfovDeg: 60, rollDeg: o.roll }), a1 = R() * 6.28, a2 = R() * 6.28, D = new Float32Array(W * H); let mn = 1e9, mx = -1e9;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = S.pixelToGround(c, x + 0.5, y + 0.5), i = y * W + x; let d = 0.02;
    if (p) { const e = hole ? ((p.X - hole.cx) / hole.rx) ** 2 + ((p.Z - hole.cz) / hole.rz) ** 2 : 1; d = p.invZ / (1 + (e < 1 ? hole.d / 100 * (1 - e * e) : 0) / c.h); }
    d *= 1 + o.warp * Math.sin(6.6 * x / W + a1) * Math.cos(5 * y / H + a2);
    D[i] = 2.5 * d + 0.15 + o.noise * G(); mn = Math.min(mn, D[i]); mx = Math.max(mx, D[i]);
  }
  for (let i = 0; i < D.length; i++) { D[i] = (D[i] - mn) / (mx - mn); if (o.q) D[i] = Math.round(D[i] * 255) / 255; }
  return D;
}
function scorePictures(T, seed) {
  const R = rng(seed);
  for (const c in PICS) for (let i = 0; i < PER; i++) {
    const empty = picture(R, PICS[c], null); add(T, `pic ${c} empty`);
    for (const v of ["before", "after"]) if (S.analyze(empty, cam(), { strict: v === "after" }).best) add(T, `pic ${c} false ${v}`);
    for (const [lo, hi] of [[1, 2], [2, 3.2]]) {
      const h = { cx: (R() - 0.5) * 0.6, cz: lo + (hi - lo) * R(), rx: 0.12 + 0.25 * R(), rz: 0.12 + 0.25 * R(), d: 2.5 + 8 * R() }, D = picture(R, PICS[c], h); add(T, `pic ${c} holes`);
      for (const v of ["before", "after"]) { const b = S.analyze(D, cam(), { strict: v === "after" }).best; if (b && Math.hypot(b.centre.X - h.cx, b.centre.Z - h.cz) < 0.35) add(T, `pic ${c} found ${v}`); }
    }
  }
}

if (process.env.POTHOLE_WORKER != null) {
  const w = +process.env.POTHOLE_WORKER, T = {};
  for (let i = w; i < RIDES; i += WORKERS) for (const hz of RATES) { const ride = simRide(i, hz); for (const v in VERSIONS) scoreRide(T, `ride ${hz} ${v}`, ride, VERSIONS[v]); }
  scorePictures(T, 5001 + w);
  process.send(T, () => process.exit());
} else if (require.main === module) {
  const T = {}; let done = 0;
  for (let w = 0; w < WORKERS; w++) fork(__filename, [], { env: { ...process.env, POTHOLE_WORKER: w } }).on("message", m => { for (const k in m) add(T, k, m[k]); if (++done === WORKERS) write(T); }).on("exit", c => { if (c) process.exit(c); });
}

function write(T) {
  const g = k => T[k] || 0, pct = (a, b) => b ? Math.round(100 * a / b) + "%" : "–";
  const real = [...fs.readdirSync(path.join(DATA, "rides-accel")).filter(f => f.endsWith(".csv.gz")).map(f => "rides-accel/" + f), ...fs.readdirSync(path.join(DATA, "rides")).filter(f => f.endsWith(".csv")).map(f => "rides/" + f)].map(consistency);
  const cell = (r, v) => r[v].map((c, i) => `${r.rates[i]} Hz: ${c.join("/")}`).join(" · "), range = (r, v) => { const p = r[v].map(c => c[0]); return `${Math.min(...p)} to ${Math.max(...p)}`; };
  const row = (hz, v) => { const a = k => [g(`ride ${hz} ${v} ${k} found`), g(`ride ${hz} ${v} ${k} n`), g(`ride ${hz} ${v} ${k} false`)], [p, pn, pf] = a("pothole"), [s, sn, sf] = a("speed_breaker"); return `| ${hz} Hz | ${v} | ${p} of ${pn} (${pct(p, pn)}) | ${pf} (${pct(p, p + pf)} right) | ${s} of ${sn} (${pct(s, sn)}) | ${sf} |`; };
  const all = (k, v) => Object.keys(PICS).reduce((a, c) => a + g(`pic ${c} ${k}${v ? " " + v : ""}`), 0);
  const md = `# Potholes: what changed on 26 December, and what it did

Generated by \`node tools/eval-potholes.js\`. "Before" is the same code with the change switched off. **No recording here has marked potholes, so nothing on this page is an accuracy on real roads.**

## 1. Fast phones no longer lose bumps (lib/bump.js)

Phones record at 50 to 500 samples a second. The detector's buffers are sized for 50 to 100. At 500 a single bump overran them and was thrown away. Fast recordings are now averaged down to about 60 a second first. The crash unit's code and the crash detector are not touched.

**Real recordings.** The same ride, thinned to several sample rates, should give about the same reports. Each cell is potholes/speed breakers/rough stretches.

| Recording | Speed | Potholes reported, before | Potholes reported, after | Before | After |
|---|---|---|---|---|---|
${real.map(r => `| ${r.file} | ${r.real ? "from GPS" : `assumed ${ASSUMED_KMH} km/h`} | ${range(r, "before")} | ${range(r, "after")} | ${cell(r, "before")} | ${cell(r, "after")} |`).join("\n")}

A narrower range means steadier, not more correct.

**Simulated rides** (${RIDES} rides at each rate, 2 potholes and 2 speed breakers each, random numbers not used for choosing the fix):

| Sensor | Version | Potholes found | False pothole reports | Speed breakers found | False breaker reports |
|---|---|---|---|---|---|
${RATES.flatMap(hz => ["before", "after"].map(v => row(hz, v))).join("\n")}

## 2. Fewer false potholes in the camera scan (lib/scan.js)

**Simulated depth pictures.** The false potholes were of two kinds: a small shape cut off by the edge of the picture, and a faint patch far away. A shape at the edge now has to be at least 5 cm deep, or the app asks for the photo again. A faint patch also has to be large.

| Errors added to the picture | False potholes on empty road, before | after | Potholes found, before | after |
|---|---|---|---|---|
${Object.keys(PICS).map(c => `| ${c} | ${g(`pic ${c} false before`)} of ${g(`pic ${c} empty`)} | ${g(`pic ${c} false after`)} of ${g(`pic ${c} empty`)} | ${g(`pic ${c} found before`)} of ${g(`pic ${c} holes`)} | ${g(`pic ${c} found after`)} of ${g(`pic ${c} holes`)} |`).join("\n")}
| **All** | **${all("false", "before")} of ${all("empty")}** | **${all("false", "after")} of ${all("empty")}** | **${all("found", "before")} of ${all("holes")}** | **${all("found", "after")} of ${all("holes")}** |

Still open: a phone tilted 4° more or less than its sensor says puts the depth off by 1 to 2 cm, and one photo cannot show that. Real pictures also have shadows, water and patches, which this simulation leaves out.

## 3. Tried and left out

A new rule for telling potholes from speed breakers, fitted on simulated rides, got about 5 points more potholes and breakers right on other simulated rides. On our first real scooter recording (speed assumed) it then called every pothole a speed breaker. That suggests it learned the simulator, not the road, so it is not in the app.

## 4. Public road data: a car, not a scooter

We ran the detector on the [Pothole Detection Lab](https://github.com/warstad11/pothole) recordings by Warren Stading (doi 10.5281/zenodo.22071639, sensor data CC BY-NC 4.0, not copied into this repo): 56 minutes in a car in Austin, with 232 short moments labelled by hand. The set has no speed and gravity is taken out, so we assumed 30 km/h and added gravity back along the axis that moves most.

- **Labelled potholes with a pothole report:** 1 of 12, both before and after.
- **"Not a pothole" moments with any report:** 0 of 141, both before and after.

It misses most potholes in a car. The thresholds are set for a two-wheeler's stiffer ride, 12 potholes are very few, and only moments that some other detector had flagged were labelled. We did not tune on it.

## What would settle it

Rides with the potholes marked. In card 06 on the Ride page, tick **record this ride** and start. After riding over a pothole or a speed breaker, stop somewhere safe within about a minute and tap **Pothole** or **Speed breaker**, once for each. Never tap while moving. \`node tools/replay-rides.js\` then scores the detector against those taps.
`;
  fs.writeFileSync(path.join(__dirname, "../results/POTHOLES.md"), md);
  console.log("wrote results/POTHOLES.md");
}
module.exports = { reports, thin };
