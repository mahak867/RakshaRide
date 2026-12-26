// Writes the "Real data" section of results/RESULTS.md from what the real-data tools produced:
// results/public-eval.json (tools/eval-public.js) and results/imported-results.json (tools/import-results.js).
// The section sits between two markers; tools/evaluate.js keeps it when it rewrites the synthetic sections.
// Usage: node tools/real-data-summary.js   (the two tools also call it after they run)
const fs = require("fs"), path = require("path");

const { MIN_KM_FOR_RATE } = require("./replay-rides.js");
const START = "<!-- real-data:start -->", END = "<!-- real-data:end -->";
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const s1 = ms => ms == null ? "–" : (ms / 1000).toFixed(1) + " s";

function section(resultsDir) {
  const pub = readJson(path.join(resultsDir, "public-eval.json")), imp = readJson(path.join(resultsDir, "imported-results.json")) || {};
  const rows = [];
  if (!pub || pub.status !== "evaluated") rows.push(["Public fall dataset (Boubezoul et al., Data in Brief 2019): IMU on a motorcycle, stunt falls and near-falls", `**Not obtained**: ${pub ? pub.reason : "not run yet"}`, "none"]);
  else {
    const t = pub.totals, f = (n, s) => `${n}: ${s.detected}/${s.falls} falls, ${s.falseAlarmsOnNonFalls} false alarms in ${s.nonFallTrials} non-fall runs, median ${s1(s.medianLatencyMs)}`;
    rows.push(["Public fall dataset (Boubezoul et al., Data in Brief 2019): IMU on a motorcycle, so it tests the frame unit's placement, not a pocket", `Evaluated on ${pub.trials.length} files, thresholds as shipped`, [f("unit, no phone", t.unitNoPhone), f("unit, with phone speed", t.unitWithPhone), f("phone logic on the bike's sensor", t.phone)].join("; ")]);
  }
  const r = imp.rides;
  rows.push(["Own rides, phone recorder (riding only; bench and room tests excluded)", r ? `${r.files} ride(s)` : "**None received yet**",
    r ? `${r.km.toFixed(1)} km, ${r.falseAlarms} false alarm(s)${r.falseAlarms === 0 && r.ruleOfThree ? `; 95% upper bound ${r.ruleOfThree.per100Km.toFixed(1)} per 100 km (rule of three)` : r.km >= MIN_KM_FOR_RATE ? `, ${(100 * r.falseAlarms / r.km).toFixed(2)} per 100 km` : "; too little riding for a rate"}` : "–"]);
  if (fs.existsSync(path.join(resultsDir, "SCOOTY-RIDES.md"))) rows.push(["Own rides: acceleration only, no speed or distance", `${fs.readdirSync(path.join(__dirname, "../data/rides-accel")).length} short recordings`, "see [SCOOTY-RIDES.md](SCOOTY-RIDES.md)"]);
  const b = imp.bench;
  rows.push(["Phone room tests: stationary false-alarm check, not crash accuracy", b && b.room ? `${b.room} recording(s)` : "**None received yet**", b && b.room ? `${b.roomCrashes} crash alarm(s) over ${b.roomImpacts} impact(s) of 4 g or more${b.drops && b.drops.length ? `; ${b.drops.length} phone drop(s), landing at ${b.drops.map(d => d.peakG + " g").join(" and ")}, ${b.drops.filter(d => /^rejected/.test(d.verdict)).length} rejected` : ""}` : "–"]);
  rows.push(["Crash unit on the bench (ESP32 Serial Monitor): hand-made knocks and tip-overs, not crashes", b && b.serialFiles ? `${b.serialFiles} capture(s), ${b.trials} trial(s)` : "**None received yet**",
    b && b.serialFiles ? `crash confirmed ${b.outcomes.crash}, upright ${b.outcomes.upright}, kept moving ${b.outcomes.kept_moving}, not moving ${b.outcomes.not_moving}` : "–"]);
  rows.push(["Phone bench mode (pretend 40 km/h, no real ride)", b && b.phoneBench ? `${b.phoneBench} recording(s)` : "**None received yet**", b && b.phoneBench ? "see BENCH.md" : "–"]);
  const d = imp.drill;
  rows.push(["\"Missing minutes\" drill: tabletop drill, not a field trial", d ? `${Object.values(d).reduce((a, x) => a + x.n, 0)} run(s)` : "**None received yet**",
    d ? Object.entries(d).map(([arm, x]) => `${arm} median ${x.medianS} s (${x.rangeS[0]}–${x.rangeS[1]} s)`).join("; ") : "–"]);
  const links = ["PUBLIC-DATA.md", "RIDES.md", "SCOOTY-RIDES.md", "BENCH.md", "DRILL.md"].filter(f => fs.existsSync(path.join(resultsDir, f))).map(f => `[${f}](${f})`);
  return `${START}
## Real data (kept apart from the synthetic sections below)
Written by \`node tools/real-data-summary.js\` from what \`tools/eval-public.js\` and \`tools/import-results.js\` produced. Every number in this table comes from a real file; where there is no file, it says so.${links.length ? " Details: " + links.join(", ") + "." : ""}

| Source | Status | Numbers |
|---|---|---|
${rows.map(x => `| ${x.join(" | ")} |`).join("\n")}
${END}`;
}

function update(resultsDir = path.join(__dirname, "..", "results")) {
  const file = path.join(resultsDir, "RESULTS.md");
  if (!fs.existsSync(file)) return false;
  const md = fs.readFileSync(file, "utf8"), sec = section(resultsDir);
  const a = md.indexOf(START), b = md.indexOf(END);
  let out;
  if (a >= 0 && b > a) out = md.slice(0, a) + sec + md.slice(b + END.length);
  else { const i = md.indexOf("\n## 1. "); out = i >= 0 ? md.slice(0, i + 1) + sec + "\n\n" + md.slice(i + 1) : md + "\n" + sec + "\n"; }
  fs.writeFileSync(file, out);
  return true;
}

if (require.main === module) console.log(update() ? "updated results/RESULTS.md" : "results/RESULTS.md not found");
module.exports = { update, section, START, END };
