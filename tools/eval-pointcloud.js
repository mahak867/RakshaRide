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
