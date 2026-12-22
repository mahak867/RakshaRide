#!/usr/bin/env node
// Builds the GitHub Pages live demo into _site/: the same pages as the Node server, with the API answered
// inside the browser by lib/core.js (see public/static-backend.js). Usage: node tools/build-static.js [outDir]
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, ".."), OUT = path.resolve(process.argv[2] || path.join(ROOT, "_site"));
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });

fs.rmSync(OUT, { recursive: true, force: true });
copy(path.join(ROOT, "public"), OUT);
copy(path.join(ROOT, "lib"), path.join(OUT, "lib"));
copy(path.join(ROOT, "pitch"), path.join(OUT, "pitch"));
// The results page (results.html) reads these files as they are; nothing is recomputed here.
fs.mkdirSync(path.join(OUT, "results"), { recursive: true });
for (const f of require(path.join(ROOT, "lib", "results-view.js")).FILES) fs.copyFileSync(path.join(ROOT, "results", f), path.join(OUT, "results", f));
for (const f of fs.readdirSync(path.join(OUT, "pitch"))) if (/\.(mp4|srt)$/.test(f)) fs.rmSync(path.join(OUT, "pitch", f));   // video is linked from the README, not hosted twice

// The deck reads its fonts from ../public/fonts; on Pages the public folder is the site root.
for (const f of fs.readdirSync(path.join(OUT, "pitch")).filter(f => f.endsWith(".html"))) { const p = path.join(OUT, "pitch", f); fs.writeFileSync(p, fs.readFileSync(p, "utf8").replaceAll("../public/", "../")); }
const data = {
  hospitals: JSON.parse(fs.readFileSync(path.join(ROOT, "data", "hospitals.json"), "utf8")).hospitals,
  seedEvents: require(path.join(ROOT, "data", "seed.js"))(),
};
// Road travel times (tools/osrm-matrix.js), only if the team has generated them; never invented here.
const etaFile = path.join(ROOT, "data", "eta-matrix.json");
if (fs.existsSync(etaFile)) data.etaMatrix = JSON.parse(fs.readFileSync(etaFile, "utf8"));
fs.mkdirSync(path.join(OUT, "hardware"), { recursive: true }); fs.copyFileSync(path.join(ROOT, "hardware", "wiring.svg"), path.join(OUT, "hardware", "wiring.svg"));
fs.writeFileSync(path.join(OUT, "demo-data.js"), "window.RR_DEMO_DATA = " + JSON.stringify(data) + ";\n");

const inject = '<script src="demo-data.js"></script><script src="lib/triage.js"></script><script src="lib/wearable.js"></script><script src="lib/handover.js"></script><script src="lib/requests.js"></script><script src="lib/blackbox.js"></script><script src="lib/feeds.js"></script><script src="lib/eta.js"></script><script src="lib/ambulance.js"></script><script src="lib/nemsis.js"></script><script src="lib/edar.js"></script><script src="lib/sign.js"></script><script src="lib/helpers.js"></script><script src="lib/core.js"></script><script src="static-backend.js"></script>\n';
let pages = 0;
// demo.html (the judge demo) only frames the other pages, which load the backend themselves; a second copy in the
// outer page would only add another tab's worth of work and its banner over the guide.
const FRAME_ONLY = new Set(["demo.html"]);
for (const f of fs.readdirSync(OUT).filter(f => f.endsWith(".html") && !FRAME_ONLY.has(f))) {
  const p = path.join(OUT, f), html = fs.readFileSync(p, "utf8");
  if (!html.includes("</head>")) throw new Error(f + " has no </head>");
  fs.writeFileSync(p, html.replace("</head>", inject + "</head>")); pages++;
}
// The service worker must also cache the demo backend, or the app would not work offline on Pages.
const sw = path.join(OUT, "sw.js");
fs.writeFileSync(sw, fs.readFileSync(sw, "utf8").replace('"lib/i18n.js"]', '"lib/i18n.js", "lib/eta.js", "lib/ambulance.js", "lib/sign.js", "lib/helpers.js", "lib/edar.js", "lib/core.js", "demo-data.js", "static-backend.js"]').replace(/const V = "([^"]+)"/, 'const V = "$1-pages"'));
fs.writeFileSync(path.join(OUT, ".nojekyll"), "");
console.log(`built ${OUT}: ${pages} pages, ${data.hospitals.length} hospitals, ${data.seedEvents.length} blackspots, ETAs: ${data.etaMatrix ? "road matrix" : "estimates only"}`);
