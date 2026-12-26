#!/usr/bin/env node
// SIMULATED evaluation of lib/pointcloud.js: ray-marched depth maps of potholes of known size (bowl and
// flat-bottomed), seen from 1 m at 65° and from 1.2 m at 40°, with sensor noise, spikes and dropouts.
// Reports mean absolute errors. These numbers describe the algorithm on ideal geometry, not a real phone.
// Usage: node tools/eval-pointcloud.js
const PC = require("../lib/pointcloud.js");
const rows = [];
let seed = 1;
for (const view of [{ name: "1.0 m, 65°", heightM: 1.0, pitchDeg: 65 }, { name: "1.2 m, 40°", heightM: 1.2, pitchDeg: 40 }])
  for (const noiseM of [0.003, 0.006])
    for (const profile of ["bowl", "flat"]) {
      const err = { w: [], l: [], d: [], v: [] }; let missed = 0;
      for (const depthCm of [3, 5, 8, 12]) for (const [rx, rz] of [[0.12, 0.15], [0.2, 0.3], [0.3, 0.35]]) for (const rotDeg of [0, 35]) {
        const z = view.heightM / Math.tan(view.pitchDeg * Math.PI / 180);
        const dm = PC.syntheticDepthMap({ ...view, noiseM, seed: seed++, slopeX: 0.02, slopeZ: 0.03, holes: [{ x: 0, z, rx, rz, depthCm, profile, rotDeg }] });
        const b = PC.measureDepthMap(dm).best, t = dm.truth[0];
        if (!b) { missed++; continue; }
        err.w.push(Math.abs(b.widthCm - t.widthCm)); err.l.push(Math.abs(b.lengthCm - t.lengthCm));
        err.d.push(Math.abs(b.maxDepthCm - t.maxDepthCm)); err.v.push(Math.abs(b.volumeL - t.volumeL) / t.volumeL * 100);
      }
      const m = a => (a.reduce((s, x) => s + x, 0) / a.length).toFixed(1);
      rows.push([view.name, (noiseM * 1000) + " mm", profile, m(err.w), m(err.l), m(err.d), m(err.v), missed]);
    }
let falsePos = 0;
for (let s = 0; s < 30; s++) if (PC.measureDepthMap(PC.syntheticDepthMap({ holes: [], noiseM: 0.003 + (s % 3) * 0.002, outlierFrac: 0.01 + (s % 4) * 0.02, seed: 500 + s, slopeZ: 0.03 })).best) falsePos++;
console.log("SIMULATED scans, 24 potholes per row (3–12 cm deep, 24×30 to 60×70 cm)\n");
console.log("| View | Noise σ | Profile | Width MAE cm | Length MAE cm | Depth MAE cm | Volume MAPE % | Missed |");
console.log("|---|---|---|---|---|---|---|---|");
for (const r of rows) console.log("| " + r.join(" | ") + " |");
console.log(`\nFlat roads (noise 3–7 mm, 1–7 % spikes): ${falsePos}/30 false potholes.`);

// Roads that are not flat: the same scans measured from one flat plane (the method until 26 Dec 2026) and from the
// road's own shape (now). Seeds differ from the ones used while the method was being written.
const uneven = [["Crowned road", { crownX: 0.03 }], ["Sagging road", { sagZ: -0.03, crownX: -0.02 }], ["Rutted, 1.5 cm waves", { waveM: 0.015, waveLenM: 1.8 }], ["Slow sensor error, 5 mm", { warpM: 0.005 }],
  ["All together", { crownX: 0.02, waveM: 0.008, warpM: 0.003, noiseM: 0.006, outlierFrac: 0.03 }]];
console.log("\nUneven roads, 24 potholes and 16 empty roads per row (before → now)\n");
console.log("| Road | Depth MAE cm | Volume MAPE % | Missed | False potholes | True depth inside the ± range |");
console.log("|---|---|---|---|---|---|");
const rnd = PC.rng(77), avg = a => (a.reduce((s, x) => s + x, 0) / a.length).toFixed(1);
for (const [name, road] of uneven) {
  const t = [{ flatRoad: true }, {}].map(opts => ({ opts, d: [], v: [], miss: 0, fp: 0, inside: 0 }));
  for (let i = 0; i < 24; i++) {
    const dm = PC.syntheticDepthMap({ slopeX: 0.02, slopeZ: 0.02, rollDeg: 3, ...road, seed: 7000 + i, holes: [{ x: (rnd() - 0.5) * 0.2, z: 1 / Math.tan(65 * Math.PI / 180), rx: 0.12 + 0.18 * rnd(), rz: 0.15 + 0.2 * rnd(), depthCm: 3 + 9 * rnd(), profile: ["bowl", "flat", "cone"][i % 3], rotDeg: 90 * rnd() }] }), T = dm.truth[0];
    for (const q of t) {
      const b = PC.measureDepthMap(dm, q.opts).best; if (!b) { q.miss++; continue; }
      const e = Math.abs(b.maxDepthCm - T.maxDepthCm); q.d.push(e); q.v.push(Math.abs(b.volumeL / T.volumeL - 1) * 100); if (e <= b.depthErrCm) q.inside++;
    }
  }
  for (let i = 0; i < 16; i++) { const dm = PC.syntheticDepthMap({ slopeX: 0.02, slopeZ: 0.02, ...road, seed: 8000 + i, holes: [] }); for (const q of t) if (PC.measureDepthMap(dm, q.opts).best) q.fp++; }
  const [a, b] = t; console.log(`| ${name} | ${avg(a.d)} → ${avg(b.d)} | ${avg(a.v)} → ${avg(b.v)} | ${a.miss} → ${b.miss} | ${a.fp}/16 → ${b.fp}/16 | ${b.inside}/${b.d.length} |`);
}
