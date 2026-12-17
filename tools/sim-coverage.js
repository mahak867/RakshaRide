// No-signal sensitivity for the impact model (tools/sim-impact.js). SIMULATED: no coverage was measured anywhere.
// Run through `node tools/sim-impact.js`, which appends this section to results/IMPACT.md and adds `coverage` to
// results/impact.json. The published arms A–D are not touched: this module only calls the model's evaluate() with a
// second, separate stream of coverage draws (drawCoverage, seed XOR 0xC0FE).
//
// What changes against the published model:
//   - Coverage is a property of the CRASH SITE, shared by the rider's phone, the crash unit, the witness and the web
//     page. The published model gives each its own independent signal draw, which hides dead zones where all fail.
//   - Three site states: full (data), voice (voice/SMS, no usable data), dead (no voice/SMS on any network).
//   - The phone app cannot send an SMS by itself: with no data it opens an sms: link that someone must tap
//     (public/index.html). The published model treats that SMS as automatic.
//   - The crash unit, as the firmware is built, stays silent once a live phone has taken over (crash_logic.h), even if
//     that phone has no data. Its SIM800L is 2G only.
//   - The bystander web page needs data. In a dead zone a witness must first reach signal to call.
//   - Optionally, an unwitnessed crash waits for passing traffic (an exponential wait at a given rate).
const S = require("./sim-impact.js");

const COVERAGE = {
  noVoice: { v: 0.10, range: [0, 0.35], src: null, note: "share of crash sites with no voice/SMS signal on any network (a dead zone). Assumption, no source; 0.10 equals the published model's 10% without GSM signal for the unit (`gsmCoverage` 0.9). Not a measured coverage figure" },
  noDataWhereVoice: { v: 0.06, range: [0, 0.6], src: null, note: "share of the other sites that have voice/SMS but no usable mobile data. Assumption, no source; with `noVoice` 0.10 it leaves 15.4% of sites without data, close to the published model's 15% (`dataCoverage` 0.85)" },
  smsTapped: { v: 0.3, range: [0, 1], src: null, note: "with voice/SMS but no data, someone (the rider, or a bystander on the rider's unlocked phone) taps the SMS the app opens. Assumption, no source. A web app cannot send an SMS by itself; it opens an sms: link (public/index.html). The published model treats this SMS as automatic, which is 1" },
  unit2g: { v: 1.0, range: [0.5, 1], src: null, note: "at a site with voice/SMS, the unit's SIM800L (2G only) also finds a 2G network. Assumption, no source; 1 is optimistic" },
  passersPerHour: { v: 1.4, range: [0.25, 12], src: null, note: "passers-by per hour who notice an unwitnessed crash and stop (exponential wait). Assumption, no source, not a traffic count. 1.4 an hour gives a median wait of 30 min (p90 99 min), chosen to match the published model's `discoverUnwitnessed` median of 30 min" },
  reachSignal: { v: [5, 20], src: null, note: "minutes for a witness in a dead zone to get to signal before calling 112/108. Assumption, no source (uniform)" },
  unitBackupNoData: { v: false, src: null, note: "PROPOSED, NOT BUILT: when the phone has taken over but has no data and nobody taps its SMS, it hands the SOS back to the unit's SMS module (adds the phone's 20 s countdown)" },
};
const covDefaults = () => Object.fromEntries(Object.entries(COVERAGE).map(([k, d]) => [k, d.v]));

// Each table varies one input with every other at the no-signal defaults, on the same crashes and coverage draws.
const COV_SENS = {
  noDataWhereVoice: [0, 0.06, 0.2, 0.4, 0.6],
  noVoice: [0, 0.05, 0.1, 0.2, 0.35],
  passersPerHour: [0.25, 0.5, 1.4, 4, 12],
  smsTapped: [0, 0.3, 1],
  unit2g: [0.5, 0.8, 1],
};
const PATHS = ["phone", "unit", "page", "call"];
const PATH_NAME = { phone: "Rider's phone app", unit: "ESP32 crash unit (SMS)", page: "Bystander web report", call: "Witness voice call (today)" };

function pathStats(times) {   // times: minutes, or null when the path sent nothing from the site
  const sent = times.filter(t => t != null && Number.isFinite(t)).sort((a, b) => a - b);
  const q = p => { if (!sent.length) return null; const i = (sent.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return +(sent[lo] + (sent[hi] - sent[lo]) * (i - lo)).toFixed(1); };
  return { sent: +(sent.length / times.length).toFixed(4), median: q(0.5), p90: q(0.9) };
}

/** The no-signal model: arms A–D plus, per path, the share of crashes where an alert leaves the site and how soon. */
function simulateCoverage(params = {}, { n = 20000, seed = 20261215, crashes, cover } = {}) {
  const P = { ...S.defaults(), ...covDefaults(), ...params }, lat = S.detectorLatencies();
  const cs = crashes || S.drawCrashes(n, seed), ks = cover || S.drawCoverage(cs.length, seed);
  const vals = { A: [], B: [], C: [], D: [] }, out = { phone: [], unit: [], page: [], call: [] };
  const bySite = { full: { A: [], B: [], C: [], D: [] }, voice: { A: [], B: [], C: [], D: [] }, dead: { A: [], B: [], C: [], D: [] } };
  const deadUnw = { A: [], D: [] };
  for (let i = 0; i < cs.length; i++) {
    const r = S.evaluate(cs[i], P, lat, ks[i]);
    for (const a of S.ARMS) { vals[a].push(r[a]); bySite[r.site][a].push(r[a]); }
    for (const p of PATHS) out[p].push(r.out[p]);
    if (r.site === "dead" && !r.witnessed) { deadUnw.A.push(r.A); deadUnw.D.push(r.D); }
  }
  const sum = o => Object.fromEntries(Object.entries(o).map(([a, v]) => [a, v.length ? S.summarise(v) : null]));
  return {
    params: P, n: cs.length, seed,
    arms: sum(vals),
    paths: Object.fromEntries(PATHS.map(p => [p, pathStats(out[p])])),
    bySite: Object.fromEntries(Object.entries(bySite).map(([s, v]) => [s, { share: +(v.A.length / cs.length).toFixed(4), arms: sum(v) }])),
    deadUnwitnessed: deadUnw.A.length ? sum(deadUnw) : null,
  };
}

// The step from the published model to the no-signal model, one change at a time, on the same crashes.
const BRIDGE = [
  { label: "Published model (independent signal per device, phone SMS automatic, log-normal discovery)", published: true },
  { label: "Coverage shared by the site (phone, unit, witness, web page); phone SMS still automatic", params: { smsTapped: 1, passersPerHour: 0 } },
  { label: "+ the phone's no-data SMS needs a tap", params: { passersPerHour: 0 } },
  { label: "+ unwitnessed crashes wait for passing traffic (= no-signal defaults)", params: {} },
  { label: "+ proposed, not built: phone hands the SOS back to the unit when it cannot send", params: { unitBackupNoData: true } },
];

function coverageRun({ n = 20000, seed = 20261215 } = {}) {
  const crashes = S.drawCrashes(n, seed), cover = S.drawCoverage(n, seed);
  const base = simulateCoverage({}, { crashes, cover, seed });
  const bridge = BRIDGE.map(b => ({ label: b.label, arms: b.published ? S.simulate({}, { crashes, seed }).arms : simulateCoverage(b.params, { crashes, cover, seed }).arms }));
  const sens = {};
  for (const [k, vs] of Object.entries(COV_SENS)) sens[k] = vs.map(v => { const r = simulateCoverage({ [k]: v }, { crashes, cover, seed }); return { value: v, arms: r.arms, paths: r.paths }; });
  return { n, seed, defaults: COVERAGE, base, bridge, sensitivity: sens };
}

// ---- report section for results/IMPACT.md ----
const pc = x => (x == null ? "–" : `${(100 * x).toFixed(1)}%`);
const fmtV = v => (Array.isArray(v) ? `${v[0]}–${v[1]} min (uniform)` : String(v));
function coverageSection(res) {
  const L = [], b = res.base;
  L.push("## No mobile signal: coverage sensitivity (SIMULATED)", "");
  L.push(`Generated by the same run (\`node tools/sim-impact.js\`, the same ${res.n} simulated crashes, seed ${res.seed}; coverage draws come from a second stream, seed XOR 0xC0FE, so the published numbers above are unchanged). Code: \`tools/sim-coverage.js\`.`, "");
  L.push("**Simulated, not measured.** No signal coverage was measured on NH-16 or anywhere else, and none of the coverage inputs below has a source. The point is to show what each alert path does when the crash site has no data or no signal at all, and how fast the gain falls as dead zones grow.", "");
  L.push("What changes against the published model:", "");
  L.push("- **Coverage belongs to the crash site.** The phone, the crash unit, the witness and the web page share it. (In the published model the witness's call and the phone's SMS always get through and the unit's signal is a separate draw, so a site where every path fails at once never happens there.)");
  L.push("- **Three site states:** full (mobile data), voice only (voice and SMS, no usable data), dead (no voice or SMS on any network).");
  L.push("- **The phone app cannot send an SMS by itself.** With no data it opens an SMS for someone to tap (`public/index.html`), addressed to the rider's emergency contact. An unconscious rider cannot tap it. The published model treats this SMS as automatic.");
  L.push("- **The crash unit stays silent once a live phone has taken over** (the phone answers `A`, `hardware/crash-unit/crash_logic.h`), even if that phone then has no data. The unit sends its SMS (SIM800L, 2G only) when no phone answers, and it tries once: `sendSms()` in `crash-unit.ino` does not check the reply or retry.");
  L.push("- **The bystander web page needs mobile data** (it tells the witness to call 112 if sending fails). In a dead zone a witness must first get to signal before calling.");
  L.push("- **Unwitnessed crashes wait for passing traffic:** the first passer-by who stops, at a set rate per hour (the published model uses a fixed log-normal wait).", "");

  L.push("### From the published model to the no-signal model", "");
  L.push("One change per row, on the same crashes. Cells: median minutes to trauma care / share within 60 min.", "");
  L.push(`| Model | ${S.ARMS.join(" | ")} |`, `|---|${S.ARMS.map(() => "---").join("|")}|`);
  for (const r of res.bridge) L.push(`| ${r.label} | ${S.ARMS.map(a => `${r.arms[a].median} / ${pc(r.arms[a].within60)}`).join(" | ")} |`);
  L.push("");

  L.push("### At the no-signal defaults", "");
  L.push("**Time until an alert leaves the crash site, per path** (share of all simulated crashes where that path sends an alert from the site, and minutes after the crash among those):", "");
  L.push("| Path | Alert leaves the site | Median, min | 90th percentile, min |", "|---|---|---|---|");
  for (const p of PATHS) { const s = b.paths[p]; L.push(`| ${PATH_NAME[p]} | ${pc(s.sent)} | ${s.median ?? "–"} | ${s.p90 ?? "–"} |`); }
  L.push("");
  L.push("The voice call excludes crashes where bystanders drive the victim (no call is made); in a dead zone it counts once the witness has reached signal. The crash unit's share is small by design: as built it only sends when no phone answered. Every path counts on its own; in arms B–D the victim takes whichever pathway reaches care first.", "");
  L.push("**By site state** (share within 60 min of reaching trauma care):", "");
  L.push(`| Site | Share of crashes | ${S.ARMS.join(" | ")} |`, `|---|---|${S.ARMS.map(() => "---").join("|")}|`);
  for (const [s, v] of Object.entries(b.bySite)) L.push(`| ${{ full: "Mobile data", voice: "Voice/SMS only", dead: "No signal at all" }[s]} | ${pc(v.share)} | ${S.ARMS.map(a => (v.arms[a] ? pc(v.arms[a].within60) : "–")).join(" | ")} |`);
  L.push("");
  if (b.deadUnwitnessed) L.push(`**Unwitnessed crashes in a dead zone** (n = ${b.deadUnwitnessed.A.n}): today median ${b.deadUnwitnessed.A.median} min, ${pc(b.deadUnwitnessed.A.within60)} within 60 min; with D, median ${b.deadUnwitnessed.D.median}, ${pc(b.deadUnwitnessed.D.within60)}. None of RakshaRide's paths can send from here; everything waits for passing traffic.`, "");

  const label = { noDataWhereVoice: "(a) Sites with voice/SMS but no usable data (share of sites that have voice)", noVoice: "(b) Sites with no voice/SMS at all (dead zones)", passersPerHour: "(c) Passing traffic: passers-by per hour who stop at an unwitnessed crash", smsTapped: "Someone taps the phone's no-data SMS", unit2g: "Unit finds a 2G network where there is voice/SMS" };
  L.push("### One-way sensitivity", "");
  L.push("Each table changes one input and keeps every other at the no-signal defaults. \"Out\" cells: share of crashes where that path gets an alert out of the site / median minutes until it does. Arm cells: share reaching trauma care within 60 min.", "");
  for (const [k, rows] of Object.entries(res.sensitivity)) {
    L.push(`**${label[k] || k}** (default ${fmtV(COVERAGE[k].v)})`, "");
    L.push(`| Value | Phone out | Unit out | Web report out | Voice call out | ${S.ARMS.map(a => `${a} ≤60 min`).join(" | ")} |`, `|---|---|---|---|---|${S.ARMS.map(() => "---").join("|")}|`);
    for (const r of rows) L.push(`| ${fmtV(r.value)} | ${PATHS.map(p => `${pc(r.paths[p].sent)} / ${r.paths[p].median ?? "–"}`).join(" | ")} | ${S.ARMS.map(a => pc(r.arms[a].within60)).join(" | ")} |`);
    L.push("");
  }

  const row = (k, v) => res.sensitivity[k].find(r => r.value === v);
  const nv0 = row("noVoice", 0), nv35 = row("noVoice", 0.35), tap0 = row("smsTapped", 0), tap1 = row("smsTapped", 1), slow = row("passersPerHour", 0.25), fast = row("passersPerHour", 12);
  const fix = res.bridge[res.bridge.length - 1].arms, def = b.arms;
  L.push("### What this shows", "");
  L.push(`- **Dead zones cost every path at once.** With no dead zones, D reaches ${pc(nv0.arms.D.within60)} within 60 min; with 35% of sites dead, ${pc(nv35.arms.D.within60)} (today's arm: ${pc(nv0.arms.A.within60)} → ${pc(nv35.arms.A.within60)}). RakshaRide's gain over today shrinks from ${(100 * (nv0.arms.D.within60 - nv0.arms.A.within60)).toFixed(1)} to ${(100 * (nv35.arms.D.within60 - nv35.arms.A.within60)).toFixed(1)} percentage points, because in a dead zone no path of ours can send.`);
  L.push(`- **The phone's no-data SMS is the weak link in voice-only sites** (${pc(b.bySite.voice.share)} of crashes at the defaults, so the totals move little). If nobody taps it, the phone sends nothing there and, as built, the unit stays quiet too: B reaches ${pc(tap0.arms.B.within60)} within 60 min against ${pc(tap1.arms.B.within60)} if the SMS went by itself. Handing the SOS back to the unit (proposed, not built) moves C from ${pc(def.C.within60)} to ${pc(fix.C.within60)} at the defaults.`);
  L.push(`- **Passing traffic decides unwitnessed crashes that no device reports.** At 0.25 passers-by an hour today's arm reaches ${pc(slow.arms.A.within60)} within 60 min and D ${pc(slow.arms.D.within60)}; at 12 an hour, ${pc(fast.arms.A.within60)} and ${pc(fast.arms.D.within60)}. D moves less because outside dead zones a device alert already covers most unwitnessed crashes; inside them, nothing but passing traffic helps (table above).`);
  L.push("- **Not modelled:** a phone that regains signal on the way to hospital and sends its queued SOS (the app queues it, but by then the victim is already moving); an SMS to the rider's contact taking longer to reach dispatch than an SMS to a gateway; 112's SMS service; satellite messaging on some phones.", "");
  L.push("### Roadmap (no code yet)", "");
  L.push("- **Bluetooth store-and-forward relay** for dead zones, an idea raised by rival entries and known as prior art from offline-finding and mesh-messaging apps generally: the crash unit keeps beaconing its SOS over Bluetooth, a passing phone running RakshaRide picks it up and forwards it once that phone has signal. It needs riders nearby with the app, so it helps most on busy roads where passing traffic already finds crashes fastest. Not built, not simulated here.");
  L.push("");
  L.push("### No-signal inputs (all assumptions, no source)", "");
  L.push("| Input | Default | Tested range | Basis |", "|---|---|---|---|");
  for (const [k, d] of Object.entries(COVERAGE)) L.push(`| \`${k}\` | ${fmtV(d.v)} | ${d.range ? `${d.range[0]}–${d.range[1]}` : "–"} | ${d.note} |`);
  L.push("", "Every other input is the published model's default (table above), with the same source or \"no source\" marking.", "");
  return L.join("\n");
}

module.exports = { COVERAGE, COV_SENS, BRIDGE, PATHS, covDefaults, simulateCoverage, coverageRun, coverageSection };
