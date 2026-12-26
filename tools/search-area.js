#!/usr/bin/env node
// Scores the search stretch (lib/lastseen.js) on SIMULATED crashes: how often does the bike or rider come to rest inside it?
// Usage: node tools/search-area.js [--write]   (writes results/SEARCH-AREA.md)
const fs = require("fs"), path = require("path"), LS = require("../lib/lastseen.js");
const N = 20000, G = 9.81;
const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const CASES = [
  { name: "Expected: dry road, GPS once a second", g: [0.35, 0.9], age: [0, 1.5], gps: 8 },
  { name: "Wet road: slides much further", g: [0.2, 0.45], age: [0, 1.5], gps: 8 },
  { name: "GPS reading 2 to 5 s old", g: [0.35, 0.9], age: [2, 5], gps: 8 },
  { name: "Poor GPS (tall buildings, trees)", g: [0.35, 0.9], age: [0, 1.5], gps: 30 },
  { name: "Wet road, old GPS reading and poor GPS together", g: [0.2, 0.45], age: [2, 5], gps: 30 },
];
function run() {
  return CASES.map((c, k) => {
    const r = rng(2026 + k), u = ([a, b]) => a + (b - a) * r(), gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    let inside = 0, near = 0; const len = [];
    for (let n = 0; n < N; n++) {
      const kmh = u([15, 90]), v = kmh / 3.6;
      const rest = v * u(c.age) + v * v / (2 * u(c.g) * G) + c.gps * gauss();   // metres along the road from the place the phone sent
      const e = LS.estimate({ lat: 20.3, lon: 85.8, speedKmh: kmh, impactAt: 0, placeAt: 0 });
      len.push(e.eachWayM); if (Math.abs(rest) <= e.eachWayM) inside++; if (Math.abs(rest) <= 25) near++;
    }
    return { name: c.name, inside: inside / N, near: near / N, median: len.sort((a, b) => a - b)[N / 2] };
  });
}
const pct = x => (x > 0.999 ? "over 99.9%" : (100 * x).toFixed(1) + "%");
const report = rows => `# Where to search when the phone goes silent (SIMULATED)

When a phone sends an impact and then nothing more, the hospital desk shows the last place it sent and a stretch of road to
search, the same length both ways (\`lib/lastseen.js\`). This table asks how often a simulated crash comes to rest inside
that stretch: ${N.toLocaleString("en-US")} crashes per row at 15 to 90 km/h, with random slide friction, age of the GPS reading and GPS error.
Half of the stretches are ${rows[0].median} m each way or shorter.

| Conditions (all SIMULATED) | Comes to rest inside the stretch | Within 25 m of the last place |
|---|---|---|
${rows.map(r => `| ${r.name} | ${pct(r.inside)} | ${pct(r.near)} |`).join("\n")}

Read it with care:
- No real crash is in this table. The friction, GPS age and GPS error are our own assumptions, and so are the numbers inside
  the estimate, so the first row mostly shows that the two agree. The rows below it show how it fails when they don't.
- It works along the road only. A rider thrown down a slope or into water is not modelled.
- A rider who never fell and rode on out of coverage is outside the stretch. The desk says so next to it.
- The phone sends no direction, so half of the stretch is always the wrong way.

Regenerate: \`node tools/search-area.js --write\` (fixed seed).
`;
module.exports = { run, report };
if (require.main === module) { const t = report(run()); if (process.argv.includes("--write")) fs.writeFileSync(path.join(__dirname, "../results/SEARCH-AREA.md"), t); console.log(t); }
