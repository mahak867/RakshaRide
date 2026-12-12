#!/usr/bin/env node
// Evaluates lib/bump.js (pothole / speed-breaker / rough-road detection) on SIMULATED rides and compares it with
// a plain threshold detector. Writes results/bump-eval.json and the "Road bumps" section of results/RESULTS.md.
// Run: node tools/eval-bump.js [rides]      (default 240 rides, about a minute)
//
// Everything here is SIMULATED: syntheticRide() in lib/bump.js (a two-quarter-car model of a two-wheeler on a
// generated road). It checks that the logic does what it was designed to do. It says nothing yet about real
// roads: the thresholds were tuned on this same simulator, so these numbers are optimistic. Real-ride
// validation (lib/ride-log.js recorder, tools/replay-rides.js) is pending.
const fs = require("fs"), path = require("path");
const B = require("../lib/bump.js");

const N = +process.argv[2] || 240;
const SPEEDS = [15, 25, 35, 45, 55, 70], MOUNTS = ["holder", "tank", "pocket", "unit"];
const G = B.G;
const metres = (a, b) => Math.hypot((b.lon - a.lon) * 111320 * Math.cos(a.lat * Math.PI / 180), (b.lat - a.lat) * 110574);

// One simulated ride: about 1.1 km with defects and look-alikes in random order, at least 70 m apart.
function makeRide(i) {
  const r = B.rng(9000 + i), v = SPEEDS[i % SPEEDS.length], mount = MOUNTS[Math.floor(i / SPEEDS.length) % MOUNTS.length];
  const items = [
    () => ({ type: "pothole", depthCm: r.range(3, 12), lengthCm: r.range(30, 120) }),
    () => ({ type: "pothole", depthCm: r.range(3, 12), lengthCm: r.range(30, 120) }),
    () => { const W = r() < 0.5 ? r.range(0.4, 1.2) : r.range(2.5, 4); return { type: "breaker", heightCm: r.range(5, 12), widthM: W, crossKmh: v > 25 && r() < 0.7 ? r.range(12, 25) : null }; },
    () => { const W = r() < 0.5 ? r.range(0.4, 1.2) : r.range(2.5, 4); return { type: "breaker", heightCm: r.range(5, 12), widthM: W, crossKmh: v > 25 && r() < 0.7 ? r.range(12, 25) : null }; },
    () => ({ type: "rough", lengthM: r.range(30, 120), level: 1 + Math.floor(r() * 3) }),
    () => ({ type: "joint", n: r() < 0.5 ? 1 : 8, spacingM: r.range(4, 6), depthCm: r.range(1, 2.5), gapCm: r.range(2, 6), stepCm: r() < 0.5 ? 0 : r.range(0.2, 0.6) }),
    () => ({ type: "brake", decelG: r.range(0.3, 0.8) }),
    () => ({ type: "knock" }),
    () => ({ type: "stop", holdS: 5 }),
  ].sort(() => r() - 0.5);
  let x = 50; const events = [];
  for (const mk of items) { const e = mk(); e.x = x; events.push(e); x += (e.lengthM || (e.n || 1) * (e.spacingM || 0)) + r.range(70, 110); }
  return B.syntheticRide({ seed: 100 + i, speedKmh: v, lengthM: x + 40, mount, events, gpsLagS: r.range(0.6, 1.4), gpsNoiseM: r.range(1.5, 4), hz: mount === "unit" ? 100 : (r() < 0.5 ? 50 : 60) });
}

// Baseline: a plain threshold detector, as a simple accelerometer/gyro "change > threshold" device would do.
// Z-THRESH (Mednis et al. 2011): |vertical - 1 g| > 0.4 g, given the true vertical axis (the device is mounted
// level and known), every trigger reported as a pothole, with a 1 s refractory period and no speed gate.
// It is placed at the latest GPS fix, like a simple device.
function baseline(ride, useVertical) {
  const out = []; let last = -1e9, fix = null, up = null;
  const s0 = ride.samples.slice(0, 50);
  if (useVertical) { const m = [0, 1, 2].map(k => s0.reduce((a, s) => a + [s.ax, s.ay, s.az][k], 0) / s0.length), n = Math.hypot(...m); up = m.map(x => x / n); }
  for (const s of ride.samples) {
    if (s.lat != null) fix = { lat: s.lat, lon: s.lon };
    const a = [s.ax, s.ay, s.az], g = useVertical ? (a[0] * up[0] + a[1] * up[1] + a[2] * up[2]) / G : Math.hypot(...a) / G;
    if (Math.abs(g - 1) > 0.4 && s.t - last > 1000) { last = s.t; out.push({ kind: "pothole", t: s.t, lat: fix && fix.lat, lon: fix && fix.lon }); }
  }
  return out;
}

const KINDS = ["pothole", "speed_breaker", "rough_patch"];
const zero = () => ({ tp: 0, fp: 0, fn: 0 });
const R = { ours: Object.fromEntries(KINDS.map(k => [k, zero()])), base: { pothole: zero(), any: zero() }, baseV: { pothole: zero(), any: zero() } };
const locComp = { pothole: [], speed_breaker: [] }, locNaive = { pothole: [], speed_breaker: [] }, baseLoc = [], roughEnds = [];
const negHits = {}, negCount = {}, sevConf = { pothole: {}, speed_breaker: {}, rough_patch: {} }, byMount = {}, bySpeed = {};
let km = 0, fpOurs = 0, fpBase = 0, fpBaseV = 0;
const add = (o, k, f) => { (o[k] ||= { tp: 0, fn: 0 })[f]++; };

const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const ride = makeRide(i), m = ride.meta;
  km += m.lengthM / 1000;
  const det = new B.BumpDetector({ gpsLatencyMs: 1000 }), evs = [];
  for (const s of ride.samples) evs.push(...det.push(s));
  evs.push(...det.flush());
  const truth = ride.truth, defects = truth.filter(t => KINDS.includes(t.kind)), negs = truth.filter(t => t.negative);
  // match: same kind, event time within [-1.5 s, +2 s] of the truth (rough: the time ranges overlap)
  const used = new Set();
  const hit = (e, t) => t.kind === "rough_patch" ? e.tStart <= t.t1 + 1000 && e.tEnd >= t.t - 1000 : e.t >= t.t - 1500 && e.t <= t.t + 2000;
  for (const t of defects) {
    const e = evs.find(e => !used.has(e) && e.kind === t.kind && hit(e, t));
    const key = t.kind;
    if (e) {
      used.add(e); R.ours[key].tp++;
      add(byMount, m.mount + "|" + key, "tp"); add(bySpeed, m.speedKmh + "|" + key, "tp");
      (sevConf[key][t.severity] ||= {})[e.severity] = ((sevConf[key][t.severity] || {})[e.severity] || 0) + 1;
      if (key === "rough_patch") { if (e.startLat != null) roughEnds.push(metres({ lat: e.startLat, lon: e.startLon }, { lat: t.startLat, lon: t.startLon }), metres({ lat: e.endLat, lon: e.endLon }, { lat: t.endLat, lon: t.endLon })); }
      else if (e.lat != null) { locComp[key].push(metres(e, t)); if (e.uncompensated) locNaive[key].push(metres(e.uncompensated, t)); }
    } else { R.ours[key].fn++; add(byMount, m.mount + "|" + key, "fn"); add(bySpeed, m.speedKmh + "|" + key, "fn"); }
  }
  for (const e of evs) if (!used.has(e)) {
    R.ours[e.kind].fp++; fpOurs++;
    const n = negs.find(t => Math.abs(e.t - t.t) <= 2500 || (t.spec.n > 1 && e.t >= t.t - 1500 && e.t <= t.t + (t.spec.n * t.spec.spacingM) / Math.max(1, t.speedKmh / 3.6) * 1000 + 2000));
    const d = defects.find(t => t.kind === "rough_patch" ? e.t >= t.t - 1500 && e.t <= t.t1 + 2000 : e.t >= t.t - 1500 && e.t <= t.t + 2500);
    const why = n ? n.kind + (n.kind === "joint" && n.spec.n > 1 ? " series" : "") : d ? (used.has(evs.find(x => x !== e && hit(x, d) && x.kind === d.kind)) ? "second report of a defect" : "a defect, wrong class") : "nothing nearby";
    negHits[why] = (negHits[why] || 0) + 1;
  }
  for (const t of negs) { const k = t.kind + (t.kind === "joint" && t.spec.n > 1 ? " series" : ""); if (t.kind === "joint" && truth.indexOf(t) !== truth.findIndex(u => u.spec === t.spec)) continue; negCount[k] = (negCount[k] || 0) + 1; }
  // baselines
  for (const [B_, useV, key] of [[R.base, false, "b"], [R.baseV, true, "v"]]) {
    const bs = baseline(ride, useV), usedB = new Set();
    for (const t of defects) {
      const near = bs.filter(e => !usedB.has(e) && (t.kind === "rough_patch" ? e.t >= t.t - 1000 && e.t <= t.t1 + 1000 : e.t >= t.t - 1500 && e.t <= t.t + 2000));
      if (near.length) { B_.any.tp++; if (t.kind === "rough_patch") near.forEach(e => usedB.add(e)); else usedB.add(near[0]); } else B_.any.fn++;
      if (t.kind === "pothole") { if (near.length) { B_.pothole.tp++; if (useV && near[0].lat != null) baseLoc.push(metres(near[0], t)); } else B_.pothole.fn++; }
    }
    const fps = bs.filter(e => !usedB.has(e)).length;
    B_.any.fp += fps; if (key === "b") fpBase += fps; else fpBaseV += fps;
    // every baseline report is labelled "pothole": breakers and rough patches it reports are wrong labels
    B_.pothole.fp += bs.filter(e => !defects.some(t => t.kind === "pothole" && e.t >= t.t - 1500 && e.t <= t.t + 2000)).length;
  }
  if ((i + 1) % 40 === 0) process.stderr.write(`${i + 1}/${N} rides (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
}

const prf = x => { const p = x.tp + x.fp ? x.tp / (x.tp + x.fp) : null, r = x.tp + x.fn ? x.tp / (x.tp + x.fn) : null; return { ...x, precision: p, recall: r, f1: p != null && r != null && p + r ? 2 * p * r / (p + r) : null }; };
const q = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); };
const stats = a => ({ n: a.length, median: q(a, 0.5), p90: q(a, 0.9) });
const res = {
  generated: new Date().toISOString().slice(0, 10), simulated: true,
  note: "SIMULATED rides (lib/bump.js syntheticRide, a two-quarter-car model). Thresholds were tuned on the same simulator, so these numbers are optimistic. Real-ride validation is pending.",
  setup: { rides: N, km: +km.toFixed(1), speedsKmh: SPEEDS, mounts: MOUNTS, orientation: "random per ride (phones); fixed (unit)", gpsLagS: "0.6-1.4 (compensation assumes 1.0)", gpsNoiseM: "1.5-4 (correlated)", sensorHz: "50/60 phone, 100 unit" },
  ours: Object.fromEntries(KINDS.map(k => [k, prf(R.ours[k])])),
  oursAnyDefect: prf(KINDS.reduce((a, k) => ({ tp: a.tp + R.ours[k].tp, fp: a.fp + R.ours[k].fp, fn: a.fn + R.ours[k].fn }), zero())),
  falseReportsPerKm: { ours: +(fpOurs / km).toFixed(2), zThreshMagnitude: +(fpBase / km).toFixed(2), zThreshVertical: +(fpBaseV / km).toFixed(2) },
  falseReportsBySource: negHits, lookAlikesPresent: negCount,
  baselineZThreshMagnitude: { pothole: prf(R.base.pothole), anyDefect: prf(R.base.any) },
  baselineZThreshVertical: { pothole: prf(R.baseV.pothole), anyDefect: prf(R.baseV.any) },
  localisationM: {
    pothole: { lagCompensated: stats(locComp.pothole), latestFix: stats(locNaive.pothole) },
    speed_breaker: { lagCompensated: stats(locComp.speed_breaker), latestFix: stats(locNaive.speed_breaker) },
    rough_patch_ends: stats(roughEnds), baselineZThreshPothole: stats(baseLoc),
  },
  severityConfusion: sevConf,
  recallByMount: Object.fromEntries(Object.entries(byMount).map(([k, v]) => [k, +(v.tp / (v.tp + v.fn)).toFixed(2)])),
  recallBySpeed: Object.fromEntries(Object.entries(bySpeed).map(([k, v]) => [k, +(v.tp / (v.tp + v.fn)).toFixed(2)])),
};
fs.mkdirSync(path.join(__dirname, "../results"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "../results/bump-eval.json"), JSON.stringify(res, null, 1) + "\n");

// ---- RESULTS.md section ----
const pc = x => (x == null ? "–" : (100 * x).toFixed(0) + "%");
const row = (name, x) => `| ${name} | ${x.tp} | ${x.fp} | ${x.fn} | ${pc(x.precision)} | ${pc(x.recall)} | ${pc(x.f1)} |`;
const L = res.localisationM;
const recallTable = (obj, keys, label) => {
  const cols = KINDS.map(k => k.replace("_", " "));
  return `| ${label} | ${cols.join(" | ")} |\n|---|${cols.map(() => "---").join("|")}|\n` + keys.map(m => `| ${m} | ${KINDS.map(k => obj[m + "|" + k] != null ? pc(obj[m + "|" + k]) : "–").join(" | ")} |`).join("\n");
};
const md = `## 5. Road bumps: potholes, speed breakers, rough road (\`lib/bump.js\`, SIMULATED)
Generated by \`node tools/eval-bump.js\` on ${res.generated}. **Simulated rides only.** ${N} rides, ${res.setup.km} km, at ${SPEEDS.join(", ")} km/h, with the phone in a handlebar holder, a tank bag or a pocket (random orientation, 50 or 60 Hz) or on the crash unit (100 Hz). GPS fixes arrive once a second, 0.6–1.4 s late and with 1.5–4 m of correlated noise. Each ride has 2 potholes, 2 speed breakers, a rough stretch and look-alikes that must not be reported: a road joint or a series of 8 joints, hard braking, a knock on the phone while riding, and a knock while stopped.

**Read this with care:** the road and bike are a model (two quarter-cars, a rigid tyre over sharp edges), and the thresholds were tuned on this same model. Real roads, real suspensions and real phones will do worse. Validation on recorded rides (card 06 in the rider app, \`node tools/replay-rides.js\`) is pending.

| Detector, class | TP | FP | FN | Precision | Recall | F1 |
|---|---|---|---|---|---|---|
${KINDS.map(k => row("lib/bump.js, " + k.replace("_", " "), res.ours[k])).join("\n")}
${row("lib/bump.js, any defect", res.oursAnyDefect)}
${row("Z-THRESH 0.4 g on \\|a\\|, any defect", res.baselineZThreshMagnitude.anyDefect)}
${row("Z-THRESH 0.4 g on true vertical, any defect", res.baselineZThreshVertical.anyDefect)}
${row("Z-THRESH on true vertical, as \"pothole\"", res.baselineZThreshVertical.pothole)}

"Any defect" ignores the class. The threshold baselines (Mednis et al. 2011, Z-THRESH at 0.4 g; one on the acceleration magnitude, as a device that knows nothing of its orientation would do, one given the true vertical axis) report every trigger as a pothole, so they cannot tell a speed breaker or rough road from a pothole, and have no speed gate.

**False reports per km:** lib/bump.js ${res.falseReportsPerKm.ours}, Z-THRESH on |a| ${res.falseReportsPerKm.zThreshMagnitude}, Z-THRESH on the vertical ${res.falseReportsPerKm.zThreshVertical}. Where lib/bump.js's false reports came from: ${Object.entries(negHits).map(([k, v]) => `${k} ${v}`).join(", ") || "none"} (look-alikes present: ${Object.entries(negCount).map(([k, v]) => `${k} ${v}`).join(", ")}). "A defect, wrong class" is a real pothole, speed breaker or rough stretch reported as another kind (it also counts as a miss of that defect); "nothing nearby" is a report with no defect or look-alike near it.

**Where it is placed (metres from the true spot):**
| | Median | 90th percentile |
|---|---|---|
| Pothole, lag-compensated | ${L.pothole.lagCompensated.median} | ${L.pothole.lagCompensated.p90} |
| Pothole, latest GPS fix (no compensation) | ${L.pothole.latestFix.median} | ${L.pothole.latestFix.p90} |
| Speed breaker, lag-compensated | ${L.speed_breaker.lagCompensated.median} | ${L.speed_breaker.lagCompensated.p90} |
| Speed breaker, latest GPS fix | ${L.speed_breaker.latestFix.median} | ${L.speed_breaker.latestFix.p90} |
| Rough stretch, start and end points | ${L.rough_patch_ends.median} | ${L.rough_patch_ends.p90} |
| Z-THRESH pothole hits, latest GPS fix | ${L.baselineZThreshPothole.median} | ${L.baselineZThreshPothole.p90} |

GPS noise alone (1.5–4 m) sets a floor of a few metres; the server's 15 m clustering (40 m for rough road) absorbs the rest.

**Recall by mount and by speed:**

${recallTable(res.recallByMount, MOUNTS, "Mount")}

${recallTable(res.recallBySpeed, SPEEDS, "km/h")}

**Severity** (rows: simulated truth, by pothole depth, breaker height ÷ width, rough level; columns: reported). It is a weak signal: the peak felt depends on the defect's length and the speed as much as on its depth.
${Object.entries(sevConf).map(([k, m]) => `- ${k.replace("_", " ")}: ` + ["low", "medium", "high"].map(t => `${t} → ${["low", "medium", "high"].map(p => (m[t] || {})[p] || 0).join("/")}`).join("; ")).join("\n")}

**Known weak spots in this simulation:** small potholes crossed fast are skimmed and often missed; a long, deep pothole can look like a step up and be called a speed breaker; a speed hump crossed gently (below ~15 km/h) is often not felt at all; a knock on the phone while riding is mostly, not always, rejected. Rough stretches are found every time here because the simulated ones are long and plainly rougher than the road around them; real broken surfaces grade into ordinary bad road, so expect misses and disagreement about where a stretch starts. Knock rejection relies partly on a simulated knock being a clean one-sided pulse; a real knock on a phone in a holder may ring and look two-sided, which is untested.
`;
const resPath = path.join(__dirname, "../results/RESULTS.md");
let doc = fs.readFileSync(resPath, "utf8");
const start = doc.indexOf("## 5. Road bumps"), end = doc.indexOf("## What we have not measured");
if (start >= 0) doc = doc.slice(0, start) + md + "\n" + doc.slice(end);
else doc = doc.slice(0, end) + md + "\n" + doc.slice(end);
fs.writeFileSync(resPath, doc);
console.log(JSON.stringify({ ours: res.ours, anyDefect: res.oursAnyDefect, falseReportsPerKm: res.falseReportsPerKm, localisationM: res.localisationM, falseReportsBySource: negHits }, null, 1));
console.log(`wrote results/bump-eval.json and results/RESULTS.md section 5 (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
