#!/usr/bin/env node
/* Hard cases for the phone crash detector. Runs lib/detector.js, unchanged and with its default thresholds, over
 * the SYNTHETIC traces in lib/stress-traces.js and writes results/STRESS.md and results/stress.json.
 * Run: node tools/stress-test.js   (about 40 s, no dependencies; seeded, so the numbers repeat exactly)
 *      node tools/stress-test.js --runs 10   (quicker look, not for the results file)
 * Nothing here is recorded data: these are generated traces of situations that are hard for a phone to tell apart. */
const fs = require("fs"), path = require("path");
const D = require("../lib/detector.js"), ST = require("../lib/stress-traces.js"), RM = require("../lib/ridemode.js");

const SPEEDS = [20, 40, 60], RUNS = 100;
const G = 9.81;
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(0)}%` : "–");
const quant = (a, q) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// Detector rejection messages -> what stopped it, in plain words (and which setting in DEFAULTS).
const o = D.DEFAULTS;
const RULES = {
  none: `stage 1 never fired: no reading of ${o.impactG} g or more (impactG)`,
  speed: `speed gate: under ${Math.round(o.minSpeedBefore * 3.6)} km/h in the 3 s before the hit (minSpeedBefore)`,
  upright: `stopped upright: still, but tilted less than ${o.tiltDeg}° (tiltDeg)`,
  moving: `timed out: not still for ${o.stillMs / 1000} s within ${o.confirmWindowMs / 1000} s of the hit (confirmWindowMs)`,
};
const ruleOf = reason => (/not moving/.test(reason) ? "speed" : /upright/.test(reason) ? "upright" : /kept moving/.test(reason) ? "moving" : "other");

/** One run: feed every sample to a fresh detector (and the app's drop guard, which only adds a note). */
function runOne(name, speedKmh, seed) {
  const { samples, meta } = ST.generate(name, { speedKmh, seed });
  const det = new D.CrashDetector(), dg = new RM.DropGuard(), sec = new RM.SecureMonitor();
  let crash = null, fallNote = false, warned = false, warnedBefore = false, peak = 0;
  const rejected = [];
  for (const s of samples) {
    dg.push(s);
    const w = sec.push(s); if (w && w.type === "unsecured") warned = true;
    const e = det.push(s);
    const inWin = meta.impactT == null || (s.t >= meta.impactT - 1000 && s.t <= meta.impactT + 5000);
    if (inWin) peak = Math.max(peak, Math.hypot(s.ax, s.ay, s.az) / G);
    if (!e) continue;
    if (e.type === "crash" && !crash) { crash = e; fallNote = !!dg.fallBefore(s.t); warnedBefore = warned; }
    if (e.type === "rejected") rejected.push({ t: e.t, rule: ruleOf(e.reason) });
  }
  // What decided the run: an alert, or the first rule that rejected the main hit (crash cases), or every rule that
  // stopped something (no-alert cases).
  let decided;
  if (crash) decided = ["alert"];
  else if (meta.impactT != null && meta.expect === "all") {
    const r = rejected.find(x => x.t >= meta.impactT - 500);
    decided = [r ? r.rule : "none"];
  } else decided = rejected.length ? [...new Set(rejected.map(x => x.rule))] : ["none"];
  return {
    flagged: !!crash, decided, peakG: peak, fallNote, warnedBefore,
    confirmMs: crash && meta.impactT != null ? crash.confirmedAt - meta.impactT : null,
    meta,
  };
}

function runCase(name, { runs = RUNS, speeds = SPEEDS } = {}) {
  const c = ST.CASES[name], out = { name, title: c.title, expect: c.expect, describe: c.describe, runs: 0, flagged: 0, bySpeed: {}, decided: {}, confirmMs: [], peakG: [], fallNotes: 0, securedWarnings: 0, example: null };
  for (const v of speeds) {
    const sp = { runs: 0, flagged: 0, confirmMs: [] };
    for (let i = 0; i < runs; i++) {
      const seed = ST.seedFor(name, v, i), r = runOne(name, v, seed);
      sp.runs++; out.runs++;
      if (r.flagged) { sp.flagged++; out.flagged++; if (r.fallNote) out.fallNotes++; if (r.warnedBefore) out.securedWarnings++; }
      if (r.confirmMs != null) { sp.confirmMs.push(r.confirmMs); out.confirmMs.push(r.confirmMs); }
      for (const d of r.decided) out.decided[d] = (out.decided[d] || 0) + 1;
      out.peakG.push(r.peakG);
      if (!out.example) out.example = { seed, ...r.meta };
    }
    sp.rate = sp.flagged / sp.runs;
    sp.medianConfirmS = sp.confirmMs.length ? +(quant(sp.confirmMs, 0.5) / 1000).toFixed(1) : null;
    delete sp.confirmMs;
    out.bySpeed[v] = sp;
  }
  out.rate = out.flagged / out.runs;
  out.ok = c.expect === "all" ? out.flagged === out.runs : out.flagged === 0;
  out.medianConfirmS = out.confirmMs.length ? +(quant(out.confirmMs, 0.5) / 1000).toFixed(1) : null;
  out.p90ConfirmS = out.confirmMs.length ? +(quant(out.confirmMs, 0.9) / 1000).toFixed(1) : null;
  out.peakGMedian = +quant(out.peakG, 0.5).toFixed(1); out.peakGP10 = +quant(out.peakG, 0.1).toFixed(1); out.peakGP90 = +quant(out.peakG, 0.9).toFixed(1);
  delete out.confirmMs; delete out.peakG;
  return out;
}

function run(opts = {}) {
  const t0 = Date.now(), cases = (opts.cases || ST.NAMES).map(n => runCase(n, opts));
  return { generated: new Date().toISOString(), note: "synthetic hard cases, not real data", detector: "lib/detector.js DEFAULTS (unchanged)", thresholds: D.DEFAULTS, speedsKmh: opts.speeds || SPEEDS, runsPerSpeed: opts.runs || RUNS, seconds: +((Date.now() - t0) / 1000).toFixed(1), cases };
}

// ---------------------------------------------------------------- why a case fails, from the detector's logic
const WHY = {
  loose_bag: "Every stage passed, so to the detector this was a crash: a knock of 4 g or more while the GPS still said the bike was moving, then the phone lay still, turned more than 50° from how it sat before, within 6 s. That is exactly what a phone sees in a fall. It happens here when the bag lurches as the rider brakes for a signal and the phone ends up turned over; knocks in the middle of the ride are thrown out because the rider keeps moving. The detector has no way to know the phone is in a bag rather than on a falling bike.",
  drop_on_road: "Every stage passed: the phone hit the road hard (8-30 g) at riding speed, then lay flat and still on the road, usually more than 50° from its holder angle (a holder tilted far back is closer to flat, which is why a few runs end as \"stopped upright\"). For the phone this is a crash; nothing in the detector separates \"my phone fell\" from \"I fell\". It alerts less often at 60 km/h only because the phone slides longer and the GPS speed (about 1 s late) stays above 5.4 km/h past the 6 s window, so the time-out rule throws it out. The app's drop guard (lib/ridemode.js) sees the free fall before the hit and adds a \"your phone fell\" note to the countdown, but by design it never cancels the alert, because a thrown rider also falls freely.",
  low_side_slide: "Mostly stage 1: the bike goes down by leaning over and sliding, so the hardest reading stays under the 4 g impact threshold and the detector never starts checking. The runs that are caught are the ones where scraping on the road pushes a single reading over 4 g. At 60 km/h even those are thrown out by the time-out rule: the slide lasts longer and the GPS speed, about 1 s late, does not drop under 5.4 km/h until after the 6 s window has closed.",
  crash_gets_up: "Misses are the time-out rule: after a long tumble and slide, the GPS speed (one fix a second, about 1 s late) is not under 5.4 km/h for a full 2.5 s before 6 s have passed since the hit, so the candidate is dropped as \"rider kept moving\", and nothing re-checks once the bike lies still. The rider getting up at 10 s does not matter to the detector: when it confirms, it does so a few seconds after the hit, long before that, and it never takes a confirmed crash back. Getting up only matters for the 20 s \"I'm OK\" countdown, which is the rider's chance to cancel.",
  high_side: "The same time-out rule as above: a 0.8-2 s tumble, then a slide, then a GPS speed that lags by about 1 s means the phone is not seen as still for 2.5 s until after the 6 s window. The faster the crash, the longer the tumble and slide, so this gets worse with speed. Stage 1 and the tilt check are not the problem here: every high-side hits well over 4 g and ends far from upright.",
  upright_hit: "Stage 2's tilt check: the bike, with the phone in its holder, ends up still but less than 50° from how it was riding, which is the exact rule that keeps potholes and hard stops from alerting. A phone on the handlebar measures the bike, not the rider, so a rider thrown off an upright bike is invisible to it. This is a known blind spot, not a tuning problem. (In some runs the shove is also too soft or too short to reach 4 g once the sensor has smoothed it, so stage 1 never fires.)",
  hit_at_signal: "The speed gate: the rider was stopped, so the GPS speed in the 3 s before the hit was under 15 km/h, and the detector treats the hit as a phone dropped while parked. That rule is what keeps dropped phones and knocks at a standstill from alerting; it also makes a rider rear-ended at a signal invisible.",
  speed_breaker: "A breaker taken fast can pass stage 1; it was rejected because the rider kept moving.",
  rough_road: "Deeper holes pass stage 1 and are then thrown out: mostly because the rider keeps moving, or, when the stretch ends at a junction, because the bike stops upright. At low speed the speed gate stops a few first.",
  side_stand: "No reading reached the impact threshold while moving.",
  kerb_hit: "The kerb strike usually passes stage 1 (unless the approach was under 15 km/h), but the rider holds the bike upright, so the tilt check rejects it.",
};

// ---------------------------------------------------------------- Markdown
function toMarkdown(res) {
  const C = Object.fromEntries(res.cases.map(c => [c.name, c])), S = res.speedsKmh;
  const fa = res.cases.filter(c => c.expect === "none"), al = res.cases.filter(c => c.expect === "all");
  const sumFlag = a => a.reduce((x, c) => x + c.flagged, 0), sumRuns = a => a.reduce((x, c) => x + c.runs, 0);
  const verdict = c => (c.expect === "all" ? (c.flagged === c.runs ? "caught" : `**missed ${pct(c.runs - c.flagged, c.runs)}**`) : c.flagged ? `**false alarm ${pct(c.flagged, c.runs)}**` : "no false alarm");
  const row = c => `| ${c.title} | ${c.expect === "all" ? "yes" : "no"} | ${c.runs} | ${c.flagged} (${pct(c.flagged, c.runs)}) | ${S.map(v => pct(c.bySpeed[v].flagged, c.bySpeed[v].runs)).join(" | ")} | ${c.medianConfirmS != null && c.expect === "all" ? `${c.medianConfirmS} s` : "–"} | ${verdict(c)} |`;
  const decidedRows = c => Object.entries(c.decided).sort((a, b) => b[1] - a[1]).map(([k, n]) => `| ${k === "alert" ? "**alert raised** (all stages passed)" : RULES[k] || k} | ${n} |`).join("\n");
  const g = n => C[n] || { flagged: 0, runs: 0, bySpeed: {}, fallNotes: 0 };
  const bs = (n, v) => (g(n).bySpeed[v] ? pct(g(n).bySpeed[v].flagged, g(n).bySpeed[v].runs) : "–");

  const sections = res.cases.map((c, i) => {
    const p = Object.entries(c.example || {}).filter(([k, v]) => !["case", "expect", "simulated", "hz", "noise", "seed", "speedKmh"].includes(k) && v != null).map(([k, v]) => `\`${k}=${v}\``).join(", ");
    const bad = c.expect === "all" ? c.runs - c.flagged : c.flagged;
    return `### ${i + 1}. ${c.title}  (should ${c.expect === "all" ? "alert" : "not alert"})
${c.describe}

| Speed | Runs | Flagged as crash | Impact → confirmed (median) |
|---|---|---|---|
${S.map(v => `| ${v} km/h | ${c.bySpeed[v].runs} | ${c.bySpeed[v].flagged} (${pct(c.bySpeed[v].flagged, c.bySpeed[v].runs)}) | ${c.bySpeed[v].medianConfirmS != null && c.expect === "all" ? `${c.bySpeed[v].medianConfirmS} s` : "–"} |`).join("\n")}

Highest reading${c.expect === "all" ? " around the hit" : ""}: median ${c.peakGMedian} g (10th-90th percentile ${c.peakGP10}-${c.peakGP90} g). Example run (seed ${c.example.seed}, ${c.example.speedKmh} km/h): ${p}.

| What decided the run${c.expect === "none" ? " (a run can be stopped by more than one rule)" : ""} | Runs |
|---|---|
${decidedRows(c)}
${c.name === "loose_bag" && c.flagged ? `\nRide mode's "Phone not secured" warning (SecureMonitor in \`lib/ridemode.js\`, three shifts of the phone within 2 min while moving) had fired before the alert in ${c.securedWarnings} of the ${c.flagged} false alarms.\n` : ""}${c.fallNotes ? `\nThe app's drop guard would have added its "your phone fell" note to the countdown in ${c.fallNotes} of the ${c.flagged} alerts.\n` : ""}
${bad ? `**Why it ${c.expect === "all" ? "misses" : "false-alarms"}:** ${WHY[c.name]}` : `**How it is handled:** ${WHY[c.name]}`}
`;
  }).join("\n");

  return `# Hard cases for the phone crash detector

**Synthetic hard cases. Not real data.** Every trace here is generated by \`lib/stress-traces.js\`; no ride, fall or crash was recorded. Regenerate with \`node tools/stress-test.js\` (about ${Math.max(10, Math.round(res.seconds / 10) * 10)} s, no dependencies). Runs are seeded, so the numbers repeat exactly.

Generated on ${res.generated.slice(0, 10)}. ${res.runsPerSpeed} runs per case at each of ${S.join(", ")} km/h, each with its own random parameters and noise.

## Why this file exists
Section 1 of [RESULTS.md](RESULTS.md) runs the detector on clean textbook traces and gets 100% of crashes and no false alarms. That shows the logic does what it was designed to do; it does not show where it breaks. Here the same detector, **unchanged** (\`lib/detector.js\`, default thresholds: impact ${o.impactG} g, moving at ${Math.round(o.minSpeedBefore * 3.6)} km/h or more before it, then still for ${o.stillMs / 1000} s and tilted ${o.tiltDeg}° or more within ${o.confirmWindowMs / 1000} s), meets situations that are hard to tell apart, and it fails some of them. We report those failures as they came out.

How the traces are made (details at the top of \`lib/stress-traces.js\`): motion in the bike's frame (lean, pitch, linear acceleration, speed) plus half-sine impacts given as total g, turned into the phone's frame by a random holder angle (or a fully random orientation for a phone in a bag); the accelerometer is sampled at 50 Hz as the average over each sample interval (so short hits are smeared, as on a real phone) with noise and road or engine vibration; the GPS speed is one fix a second, 0.5-1.5 s late, noisy, held between fixes, which is how the app feeds the detector.

## Summary
| Case | Should alert? | Runs | Flagged as crash | ${S.map(v => `${v} km/h`).join(" | ")} | Impact → confirmed (median) | Result |
|---|---|---|---|${S.map(() => "---").join("|")}|---|---|
${fa.map(row).join("\n")}
${al.map(row).join("\n")}

Should not alert: ${sumFlag(fa)} false alarms in ${sumRuns(fa)} runs (${pct(sumFlag(fa), sumRuns(fa))}). Should alert: ${sumFlag(al)} of ${sumRuns(al)} caught (${pct(sumFlag(al), sumRuns(al))}). These rates depend entirely on the parameter ranges chosen for each case, so they are not a field false-alarm rate or a field detection rate; read them case by case.

## What this means (known limitations, in plain words)
1. **A rider thrown off a bike that stays upright is not detected** (${pct(g("upright_hit").flagged, g("upright_hit").runs)} flagged). The phone in the holder measures the bike. The crash unit (\`hardware/crash-unit/\`) is mounted on the same frame and uses the same tilt rule, so it misses this too. What is left: the rider's own "Hold 2 s for SOS" button on the Ride-mode pocket screen (if they can reach the phone), and the no-login bystander "Report crash" page. A phone in the rider's pocket would travel with the rider and see the fall; we have not tested that here.
2. **A rider rear-ended while stopped at a signal is not detected** (${pct(g("hit_at_signal").flagged, g("hit_at_signal").runs)} flagged). The speed gate that stops dropped phones from alerting also hides this. The crash unit uses the phone's GPS speed for the same gate, so it misses it too. Same fallbacks: manual SOS and bystander report.
3. **Low-side slides are mostly missed** (${bs("low_side_slide", 20)} / ${bs("low_side_slide", 40)} / ${bs("low_side_slide", 60)} flagged at ${S.join(" / ")} km/h). A bike that leans over and slides never produces a 4 g reading. This is the most important gap, because slides on gravel, sand and wet roads are common, especially in rain. A fix to test on real data: a second way into stage 2 when the phone rotates past the tilt angle while moving and then goes still, without needing a 4 g hit. Not done: we did not change the detector for this file.
4. **Long, fast crashes can time out** (high-side ${bs("high_side", 20)} / ${bs("high_side", 40)} / ${bs("high_side", 60)} and fall-then-get-up ${bs("crash_gets_up", 20)} / ${bs("crash_gets_up", 40)} / ${bs("crash_gets_up", 60)} caught at ${S.join(" / ")} km/h). The rider must be seen still for ${o.stillMs / 1000} s within ${o.confirmWindowMs / 1000} s of the hit, and GPS speed arrives once a second and about 1 s late, so a 1-2 s tumble plus a slide often runs out the window. The textbook trace in RESULTS.md stops dead after 0.5 s, which is why it never showed this. How often this happens depends on how late a real phone's GPS speed is; we assumed 0.5-1.5 s, and recorded rides will tell. Fix to test: a longer window, or keep watching after a time-out and confirm when the phone goes still and tilted.
5. **A phone that falls out of the holder onto the road raises an alert** (${pct(g("drop_on_road").flagged, g("drop_on_road").runs)} of runs). To the phone, that is a fall. The 20 s "I'm OK" countdown is the guard: the rider is walking back to the phone and can cancel, and the drop guard adds a "your phone fell" note when it saw the free fall (${g("drop_on_road").fallNotes} of ${g("drop_on_road").flagged} alerts). Fewer of these alert at 60 km/h for the same time-out reason as in point 4, which is luck, not design.
6. **A phone loose in a bag can false-alarm** (${pct(g("loose_bag").flagged, g("loose_bag").runs)} of runs) when it is knocked and turned over just as the rider stops. The app currently tells riders to keep the phone "in a pocket or a mount"; a zipped pocket or a holder avoids this. Ride mode's "Phone not secured" warning needs three shifts of the phone within 2 minutes, and fired before ${g("loose_bag").securedWarnings} of these alerts. Again the countdown is the guard.
7. **What held up:** fast speed breakers, long broken-road stretches, a kerb strike with the rider staying on, and putting the bike on its stand and the phone down flat raised no alert in any run. The two-stage design (impact, then still and tilted) is doing its job for those.

These are model results. The real tests that matter are listed in [TESTING.md](../TESTING.md): recorded rides for false alarms per 100 km, and bench or stunt-dummy falls for detection.

## The cases
${sections}`;
}

function main() {
  const i = process.argv.indexOf("--runs"), runs = i > 0 ? +process.argv[i + 1] : RUNS;
  const res = run({ runs });
  const dir = path.join(__dirname, "../results");
  fs.mkdirSync(dir, { recursive: true });
  if (runs !== RUNS) { console.log(toMarkdown(res)); console.error(`(--runs ${runs}: printed only; results/STRESS.md is written with ${RUNS} runs)`); return; }
  fs.writeFileSync(path.join(dir, "stress.json"), JSON.stringify(res, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "STRESS.md"), toMarkdown(res));
  for (const c of res.cases) console.log(`${c.name.padEnd(16)} expect ${c.expect.padEnd(4)} flagged ${String(c.flagged).padStart(3)}/${c.runs} ${S(c)}`);
  console.log(`wrote results/STRESS.md and results/stress.json in ${res.seconds} s`);
}
const S = c => SPEEDS.map(v => `${v}:${c.bySpeed[v] ? c.bySpeed[v].flagged : "-"}`).join(" ");

if (require.main === module) main();
module.exports = { run, runCase, runOne, toMarkdown, SPEEDS, RUNS };
