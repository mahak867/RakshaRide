// Redirect audit: over simulated crash sites, how often was the NEAREST hospital passed over, and why?
// Writes results/REDIRECTS.md and results/redirects.json.
// Run: node tools/redirect-audit.js [--n 20000] [--seed 20261215]
//
// SIMULATED. No real crash, patient or hospital answer went into this. It runs the hospital choice in lib/triage.js
// (rankHospitals) over two sets of crash sites that are already in this repository:
//   1. the impact model's simulated crash sites (tools/sim-impact.js: 20,000 points along NH-16 Cuttack–Khordha,
//      same seed, so the same sites as results/IMPACT.md), each as a critical and as a serious patient;
//   2. the listed NH-16 / NH-316 blackspots with coordinates in data/odisha-real.json (approximate place centres),
//      each as a critical and as a serious patient.
// Travel times are what the live app uses: OSRM road times from data/eta-matrix.json (lib/eta.js) where a site is
// within 1.5 km of the NH-16 Cuttack–Khordha sample points, else the straight-line estimate (× 1.35 at 45 km/h). Hospital data, trauma
// levels and caveats come from data/hospitals.json; no desk status (diverting, CT down) is set, so every redirect
// here comes from the data alone. It counts what the rule does; it does not show that a redirect saves time or lives.
const fs = require("fs"), path = require("path");
const T = require("../lib/triage.js"), E = require("../lib/eta.js");
const S = require("./sim-impact.js");

const ROOT = path.join(__dirname, "..");
const HOSPITALS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "hospitals.json"), "utf8")).hospitals;
const MATRIX_FILE = path.join(ROOT, "data", "eta-matrix.json");
const ETA = fs.existsSync(MATRIX_FILE) ? E.provider(E.create(JSON.parse(fs.readFileSync(MATRIX_FILE, "utf8")))) : null;
const rank = (p, hospitals, severity) => T.rankHospitals(p, hospitals, severity, ETA ? { eta: ETA } : {});
const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "odisha-real.json"), "utf8"));
const SEVERITIES = ["critical", "serious"];
const CODE_TEXT = {
  level: "trauma level too low for this injury",
  level_unknown: "trauma level unknown",
  caveat: "data caveat (audit or news report that its trauma facility was not working)",
  unavailable: "capability marked unavailable by its desk",
  higher_level: "a higher trauma level within 5 min",
  rahat: "a PM-RAHAT-designated trauma centre at most 5 / 10 min further",
  diverting: "its desk set diverting",
};

// The same point-along-the-corridor rule as tools/sim-impact.js (pointAt), from its exported ROUTE.
function corridorPoint(u) {
  const R = S.ROUTE, segs = []; let total = 0;
  for (let i = 1; i < R.length; i++) { const km = T.haversineKm(R[i - 1], R[i]); segs.push({ a: R[i - 1], b: R[i], km, start: total }); total += km; }
  const d = u * total, s = segs.find(x => d < x.start + x.km) || segs[segs.length - 1], f = s.km ? (d - s.start) / s.km : 0;
  return { lat: s.a.lat + f * (s.b.lat - s.a.lat), lon: s.a.lon + f * (s.b.lon - s.a.lon) };
}
function sites({ n = 20000, seed = 20261215 } = {}) {
  const corridor = S.drawCrashes(n, seed).map(c => corridorPoint(Math.min(c.u.site, 0.999999)));
  const seen = new Set(), spots = [];
  for (const b of REAL.blackspots) {
    if (b.lat == null || b.lon == null) continue;
    const k = `${b.lat},${b.lon}`; if (seen.has(k)) continue; seen.add(k);
    spots.push({ lat: b.lat, lon: b.lon, name: b.name, road: b.road || null });
  }
  return { corridor, spots };
}

/** One set of sites at one severity: how often the nearest hospital was skipped, and the reasons. */
function audit(points, severity, hospitals = HOSPITALS) {
  const out = { severity, n: points.length, nearestSkipped: 0, nearestNotCapable: 0, notCapableSentToCapable: 0, stabiliseFirst: 0, byCode: {}, byHospital: {}, pairs: {}, roadTimed: 0 };
  for (const p of points) {
    const r = rank(p, hospitals, severity);
    if (r.target && r.target.etaSource === "road") out.roadTimed++;
    if (r.plan === "stabilise_then_transfer") out.stabiliseFirst++;
    const nearest = r.ranked[0];
    // the nearest cannot treat this patient by the data (level, unknown level, caveat): was the patient sent to one that can?
    if (!nearest.capable) { out.nearestNotCapable++; if (r.plan === "direct" && r.target.capable) out.notCapableSentToCapable++; }
    if (!r.target || r.target.id === nearest.id) continue;
    out.nearestSkipped++;
    const sk = r.skipped.find(x => x.id === nearest.id);
    const codes = sk ? sk.codes : ["unexplained"];
    for (const c of new Set(codes)) out.byCode[c] = (out.byCode[c] || 0) + 1;
    out.byHospital[nearest.name] = (out.byHospital[nearest.name] || 0) + 1;
    const pair = `${nearest.name} → ${r.target.name}`;
    out.pairs[pair] = (out.pairs[pair] || 0) + 1;
  }
  return out;
}

function run(opts = {}) {
  const { corridor, spots } = sites(opts);
  const sets = {
    corridor: { label: `impact-model crash sites on NH-16 Cuttack–Khordha (n = ${corridor.length}, seed ${opts.seed ?? 20261215})`, results: SEVERITIES.map(s => audit(corridor, s)) },
    blackspots: { label: `listed blackspots with coordinates in data/odisha-real.json (n = ${spots.length})`, results: SEVERITIES.map(s => audit(spots, s)),
      perSite: spots.map(p => ({ name: p.name, road: p.road, ...Object.fromEntries(SEVERITIES.map(s => {
        const r = rank(p, HOSPITALS, s), nearest = r.ranked[0], sk = r.skipped.find(x => x.id === nearest.id);
        return [s, { nearest: nearest.name, chosen: r.target.name, plan: r.plan, skippedWhy: r.target.id === nearest.id ? null : sk ? sk.why : ["unexplained"] }];
      })) })) },
  };
  return { simulated: true, generated: "node tools/redirect-audit.js", hospitals: HOSPITALS.length, n: opts.n ?? 20000, seed: opts.seed ?? 20261215, codes: CODE_TEXT, sets };
}

const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + "%" : "–");
function markdown(R) {
  const L = [];
  L.push("# Redirect audit: when the nearest hospital is passed over, and why (SIMULATED)", "");
  L.push(`Generated by \`node tools/redirect-audit.js\` (seed ${R.seed}). Re-running gives the same numbers.`, "");
  L.push("**SIMULATED.** No real crash, patient or hospital answer went into this. It runs RakshaRide's hospital choice (`lib/triage.js`) over crash sites that are already in this repository and counts how often the nearest listed hospital was *not* chosen, with the reason the app shows. Travel times are the ones the live app uses: OSRM road times (\`data/eta-matrix.json\`, no traffic, car profile) where a site is within 1.5 km of the NH-16 Cuttack–Khordha sample points, otherwise the straight-line estimate (× 1.35 at 45 km/h); the last column of each table says how many chosen hospitals had a road time. No desk status is set (nobody diverting, no CT marked down), so every redirect below comes from the hospital data alone: trauma levels (5 official, 4 from a news report, 7 assumed) and dated caveats (`docs/hospitals.md`). It shows what the rule does, not that a redirect saves time or lives.", "");
  for (const [k, set] of Object.entries(R.sets)) {
    L.push(`## ${k === "corridor" ? "1" : "2"}. ${set.label[0].toUpperCase() + set.label.slice(1)}`, "");
    L.push("| Patient | Sites | Nearest hospital skipped | Nearest not trauma-capable for this patient (by the data) | … of those, sent straight to a capable hospital | Stabilise at nearest, then transfer | Chosen hospital timed by road |", "|---|---|---|---|---|---|---|");
    for (const r of set.results) L.push(`| ${r.severity} | ${r.n} | ${r.nearestSkipped} (${pct(r.nearestSkipped, r.n)}) | ${r.nearestNotCapable} (${pct(r.nearestNotCapable, r.n)}) | ${r.notCapableSentToCapable} of ${r.nearestNotCapable} | ${r.stabiliseFirst} (${pct(r.stabiliseFirst, r.n)}) | ${r.roadTimed} (${pct(r.roadTimed, r.n)}) |`);
    L.push("", "A skip is either because the nearest cannot treat the patient by the data (trauma level, unknown level, a caveat) or a preference among capable hospitals (a higher trauma level within 5 min, a PM-RAHAT-designated one a few minutes further).");
    L.push("", "Why the nearest was skipped (a site can have more than one reason):", "");
    L.push("| Patient | Reason | Sites |", "|---|---|---|");
    for (const r of set.results) for (const [c, v] of Object.entries(r.byCode).sort((a, b) => b[1] - a[1])) L.push(`| ${r.severity} | ${R.codes[c] || c} | ${v} (${pct(v, r.nearestSkipped)} of skips) |`);
    L.push("", "Nearest → chosen:", "");
    L.push("| Patient | Nearest (skipped) → chosen | Sites |", "|---|---|---|");
    for (const r of set.results) for (const [p, v] of Object.entries(r.pairs).sort((a, b) => b[1] - a[1]).slice(0, 6)) L.push(`| ${r.severity} | ${p} | ${v} |`);
    if (set.perSite) {
      L.push("", "Each listed blackspot:", "", "| Blackspot | Critical: chosen (why the nearest was skipped) | Serious: chosen (why) |", "|---|---|---|");
      const cell = x => `${x.chosen}${x.plan === "stabilise_then_transfer" ? " (stabilise, then transfer)" : ""}${x.skippedWhy ? `; skipped ${x.nearest}: ${x.skippedWhy.join("; ")}` : ""}`;
      for (const s of set.perSite) L.push(`| ${s.name} (${s.road || "road?"}) | ${cell(s.critical)} | ${cell(s.serious)} |`);
    }
    L.push("");
  }
  L.push("## Limits", "");
  L.push("- The crash sites are simulated (set 1) or approximate place centres (set 2); neither is a crash record.");
  L.push("- Seven of 16 trauma levels are assumed from hospital type; a wrong level changes which hospital is skipped. The caveats rest on a 2022 audit and a 2025 news report and may be out of date (see `docs/hospitals.md`).");
  L.push("- \"Skipped\" means the app would advise another hospital. 108 dispatch decides where an ambulance goes; since 10 Dec 2026 Odisha lets 108 take crash victims to the nearest PM-JAY / GJAY-empanelled private hospital (news report, see `docs/hospitals.md`).");
  L.push("- Hospital desks marking CT, ICU or a theatre unavailable, or diverting, would add redirects at run time; none is simulated here.");
  return L.join("\n") + "\n";
}

if (require.main === module) {
  const arg = k => { const i = process.argv.indexOf("--" + k); return i > 0 ? +process.argv[i + 1] : undefined; };
  const R = run({ n: arg("n") ?? 20000, seed: arg("seed") ?? 20261215 });
  fs.writeFileSync(path.join(ROOT, "results", "redirects.json"), JSON.stringify(R, null, 1) + "\n");
  fs.writeFileSync(path.join(ROOT, "results", "REDIRECTS.md"), markdown(R));
  for (const [k, set] of Object.entries(R.sets)) for (const r of set.results) console.log(`${k} ${r.severity}: nearest skipped ${r.nearestSkipped}/${r.n}`, JSON.stringify(r.byCode));
}
module.exports = { run, audit, sites, markdown, CODE_TEXT };
