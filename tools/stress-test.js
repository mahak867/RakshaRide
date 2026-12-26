#!/usr/bin/env node
/* Hard cases for the phone crash detector. Runs lib/detector.js twice over the SYNTHETIC traces in
 * lib/stress-traces.js: BEFORE = the original two stages (the extra routes turned off, default thresholds), and
 * AFTER = the detector as shipped, with the lean route and the check-in route on. Writes results/STRESS.md and
 * results/stress.json. The extra routes were designed while looking at these same traces (research note 07), so the
 * AFTER numbers show that the logic works on them, not real-world accuracy.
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

const BEFORE = { leanRoute: false, checkinRoute: false };

/** One run: feed every sample to a fresh detector as it was (BEFORE), to the detector with its extra routes (AFTER),
 *  and to the app's drop guard, which only adds a note. AFTER counts as an alert if any crash is confirmed (the app
 *  switches a running check-in to the crash countdown), and as a check-in prompt if only a check-in was raised. */
function runOne(name, speedKmh, seed) {
  const { samples, meta } = ST.generate(name, { speedKmh, seed });
  const det = new D.CrashDetector(BEFORE), full = new D.CrashDetector(), dg = new RM.DropGuard(), sec = new RM.SecureMonitor();
  let after = null, afterCheckin = null;
  let crash = null, fallNote = false, warned = false, warnedBefore = false, peak = 0;
  const rejected = [];
  for (const s of samples) {
    dg.push(s);
    const w = sec.push(s); if (w && w.type === "unsecured") warned = true;
    const f = full.push(s);
    if (f && f.type === "crash" && !after) after = f;
    if (f && f.type === "checkin" && !afterCheckin) afterCheckin = f;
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
    after: after ? "alert" : afterCheckin ? "checkin" : "none", afterRoute: after ? after.route : afterCheckin ? "checkin" : null,
    afterConfirmMs: meta.impactT == null ? null : after ? after.confirmedAt - meta.impactT : afterCheckin ? afterCheckin.confirmedAt - meta.impactT : null,
    meta,
  };
}

function runCase(name, { runs = RUNS, speeds = SPEEDS, offset = 0 } = {}) {
  const c = ST.CASES[name], out = { name, title: c.title, expect: c.expect, describe: c.describe, runs: 0, flagged: 0, bySpeed: {}, decided: {}, confirmMs: [], peakG: [], fallNotes: 0, securedWarnings: 0, example: null,
    after: { alert: 0, checkin: 0, byRoute: {}, bySpeed: {}, confirmMs: [] } };
  for (const v of speeds) {
    const sp = { runs: 0, flagged: 0, confirmMs: [] }, asp = { alert: 0, checkin: 0 };
    for (let i = 0; i < runs; i++) {
      const seed = ST.seedFor(name, v, offset + i), r = runOne(name, v, seed);
      sp.runs++; out.runs++;
      if (r.flagged) { sp.flagged++; out.flagged++; if (r.fallNote) out.fallNotes++; if (r.warnedBefore) out.securedWarnings++; }
      if (r.confirmMs != null) { sp.confirmMs.push(r.confirmMs); out.confirmMs.push(r.confirmMs); }
      for (const d of r.decided) out.decided[d] = (out.decided[d] || 0) + 1;
      if (r.after !== "none") { out.after[r.after]++; asp[r.after]++; out.after.byRoute[r.afterRoute] = (out.after.byRoute[r.afterRoute] || 0) + 1; if (r.afterConfirmMs != null) out.after.confirmMs.push(r.afterConfirmMs); }
      out.peakG.push(r.peakG);
      if (!out.example) out.example = { seed, ...r.meta };
    }
    sp.rate = sp.flagged / sp.runs;
    sp.medianConfirmS = sp.confirmMs.length ? +(quant(sp.confirmMs, 0.5) / 1000).toFixed(1) : null;
    delete sp.confirmMs;
    out.bySpeed[v] = sp; out.after.bySpeed[v] = asp;
  }
  out.after.medianConfirmS = out.after.confirmMs.length ? +(quant(out.after.confirmMs, 0.5) / 1000).toFixed(1) : null;
  delete out.after.confirmMs;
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
  return { generated: new Date().toISOString(), note: "synthetic hard cases, not real data; the extra routes (after) were designed on these same traces", detector: "before: lib/detector.js DEFAULTS with the extra routes off; after: as shipped, with ROUTE_DEFAULTS", thresholds: D.DEFAULTS, routeThresholds: D.ROUTE_DEFAULTS, speedsKmh: opts.speeds || SPEEDS, runsPerSpeed: opts.runs || RUNS, seconds: +((Date.now() - t0) / 1000).toFixed(1), cases };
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

const ROUTE_NAMES = { impact: "impact (original)", lean: "lean", checkin: "check-in", stationary: "stationary (19 Dec)" };
const routeList = by => Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${ROUTE_NAMES[k] || k} ${n}`).join(", ");
// What the extra routes change, case by case (after).
const AFTER_NOTE = {
  loose_bag: "Most alerts here come from the lean route: the phone ends up still on its side as the rider stops, as it would after a slide. Since 19 Dec an event that starts after the rider had already braked or stopped (GPS) becomes a check-in instead, which removed a few of these. Tuning round 4 (19 Dec) added three more guards: a 4 g knock after the phone was seen sitting in one place and then another while riding becomes a check-in; a lean is dropped if the rider is still riding at speed 5 s later; and a lean that began while the GPS already showed the rider braking hard becomes a check-in. Most remaining ones are at 20 km/h, where braking to a stop takes under 2.5 s and the GPS, about 1 s late, does not show it before the phone tips.",
  drop_on_road: "Since 19 Dec the free-fall guard also covers the original impact route: when the 4 g reading is the landing of a free fall, the rider gets an \"Are you OK?\" check-in instead of the crash countdown. That moves nearly all of these from a false alarm to a check-in; the SOS still goes if nobody answers, so a real crash in which the phone is thrown from its holder is asked about, not dropped.",
  kerb_hit: "The check-in, if any, is a boundary effect: this trace's rider waits exactly 10 s, the same as the check-in hold.",
  low_side_slide: "The lean route catches the slides the 4 g impact stage never saw.",
  crash_gets_up: "The lean route catches the runs the 6 s window dropped, because it keeps watching for 15 s.",
  high_side: "The lean route catches the long tumbles the 6 s window dropped.",
  upright_hit: "No crash alert: the bike stays upright, so neither the tilt rule nor the lean route can see it. The check-in route asks the rider instead; in the missed runs, about half had no sideways reading of 2.5 g or more (the 50 Hz averaging smears a short shove), and the other half had one but the GPS speed, one fix a second and up to 1.5 s late, did not show the stop within 3 s of it.",
  hit_at_signal: "Since 19 Dec the stationary route asks \"Are you OK?\" after a 4 g hit while standing still within 2 min of riding, with no free fall before it, then still and tilted. It is a check-in, not the crash countdown: without speed this looks like a phone knocked out of its holder at a stop. The SOS goes if nobody answers.",
};

// ---------------------------------------------------------------- Markdown
function toMarkdown(res) {
  const C = Object.fromEntries(res.cases.map(c => [c.name, c])), S = res.speedsKmh;
  const fa = res.cases.filter(c => c.expect === "none"), al = res.cases.filter(c => c.expect === "all");
  const sumFlag = a => a.reduce((x, c) => x + c.flagged, 0), sumRuns = a => a.reduce((x, c) => x + c.runs, 0);
  const verdict = c => (c.expect === "all" ? (c.flagged === c.runs ? "caught" : `**missed ${pct(c.runs - c.flagged, c.runs)}**`) : c.flagged ? `**false alarm ${pct(c.flagged, c.runs)}**` : "no false alarm");
  const row = c => `| ${c.title} | ${c.expect === "all" ? "yes" : "no"} | ${c.runs} | ${c.flagged} (${pct(c.flagged, c.runs)}) | ${S.map(v => pct(c.bySpeed[v].flagged, c.bySpeed[v].runs)).join(" | ")} | ${c.medianConfirmS != null && c.expect === "all" ? `${c.medianConfirmS} s` : "–"} | ${verdict(c)} |`;
  const decidedRows = c => Object.entries(c.decided).sort((a, b) => b[1] - a[1]).map(([k, n]) => `| ${k === "alert" ? "**alert raised** (all stages passed)" : RULES[k] || k} | ${n} |`).join("\n");
  const g = n => C[n] || { flagged: 0, runs: 0, bySpeed: {}, fallNotes: 0, after: { alert: 0, checkin: 0, byRoute: {}, bySpeed: {} } };
  const bs = (n, v) => (g(n).bySpeed[v] ? pct(g(n).bySpeed[v].flagged, g(n).bySpeed[v].runs) : "–");
  const bs2 = (n, v) => (g(n).bySpeed[v] ? pct(g(n).after.bySpeed[v].alert, g(n).bySpeed[v].runs) : "–");
  const r = res.routeThresholds || D.ROUTE_DEFAULTS;
  const sumAfter = (a, k) => a.reduce((x, c) => x + c.after[k], 0);
  const change = c => { const d = c.after.alert - c.flagged; if (c.expect === "all") return d > 0 ? `+${pct(d, c.runs)} alerts` + (c.after.checkin ? `, +${pct(c.after.checkin, c.runs)} check-ins` : "") : c.after.checkin ? `+${pct(c.after.checkin, c.runs)} check-ins` : d < 0 ? `**${pct(-d, c.runs)} fewer**` : "none"; return d > 0 ? `**+${pct(d, c.runs)} false alarms (worse)**` + (c.after.checkin ? `, +${c.after.checkin} check-ins` : "") : c.after.checkin ? `+${c.after.checkin} check-in${c.after.checkin > 1 ? "s" : ""}` : d < 0 ? `${pct(-d, c.runs)} fewer false alarms` : "none"; };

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
${bad ? `**Why the original two stages ${c.expect === "all" ? "miss" : "false-alarm"}:** ${WHY[c.name]}` : `**How it is handled:** ${WHY[c.name]}`}

**With the extra routes (after):** full alert in ${c.after.alert} of ${c.runs} runs (${pct(c.after.alert, c.runs)}; ${S.map(v => `${pct(c.after.bySpeed[v].alert, c.runs / S.length)} at ${v} km/h`).join(", ")}), "Are you OK?" check-in only in ${c.after.checkin} (${pct(c.after.checkin, c.runs)}). ${Object.keys(c.after.byRoute).length ? `First route to fire: ${routeList(c.after.byRoute)}.` : "No route fired."}${AFTER_NOTE[c.name] ? " " + AFTER_NOTE[c.name] : ""}
`;
  }).join("\n");

  return `# Hard cases for the phone crash detector

**Synthetic hard cases. Not real data.** Every trace here is generated by \`lib/stress-traces.js\`; no ride, fall or crash was recorded. Regenerate with \`node tools/stress-test.js\` (about ${Math.max(10, Math.round(res.seconds / 10) * 10)} s, no dependencies). Runs are seeded, so the numbers repeat exactly.

Generated on ${res.generated.slice(0, 10)}. ${res.runsPerSpeed} runs per case at each of ${S.join(", ")} km/h, each with its own random parameters and noise.

## Why this file exists
Section 1 of [RESULTS.md](RESULTS.md) runs the detector on clean textbook traces and gets 100% of crashes and no false alarms. That shows the logic does what it was designed to do; it does not show where it breaks. Here the detector meets situations that are hard to tell apart, and it fails some of them. We report those failures as they came out.

Every trace is run through the detector twice:
- **Before:** the original two stages (\`lib/detector.js\` with the extra routes turned off; default thresholds: impact ${o.impactG} g, moving at ${Math.round(o.minSpeedBefore * 3.6)} km/h or more before it, then still for ${o.stillMs / 1000} s and tilted ${o.tiltDeg}° or more within ${o.confirmWindowMs / 1000} s). These are the numbers this file reported until 17 Dec 2026, unchanged.
- **After:** the detector as the app ships it, with two extra routes added on 17 Dec 2026 (details at the top of \`lib/detector.js\`). The **lean route** raises a crash when the phone turns ${r.leanDeg}° or more from how it sat while riding, for ${r.leanHoldMs / 1000} s, while the bike was moving, and is then still and tilted ${o.tiltDeg}° or more within ${r.leanWindowMs / 1000} s; no 4 g hit is needed. It is refused after a free fall (a phone dropping out of its holder) and for ${r.shiftQuietMs / 1000} s after the phone shifted position while riding (a loose phone). The **check-in route** raises an "Are you OK?" prompt with a 60 s countdown, **not** a crash alert, after a sideways jolt of ${r.checkinJoltG} g or more while moving, when the speed then drops and does not restart for ${r.checkinHoldMs / 1000} s; the SOS goes only if nobody answers. Both follow the motorcycle detector of Gelmini et al. 2019 ("lean above a normal ride" and a separate "crash with no fall" route; research note 07).

**Read the "after" numbers with care.** The two routes and their thresholds were designed while looking at these same synthetic traces (research note 07 prototyped them on them). So these numbers show that the logic does what it was built to do on the cases it was built for; they are **not** a measure of real-world accuracy, and a better score here was expected by construction. The held-out test is still to do: freeze the thresholds as they are now and run them on public data nobody tuned on, the Boubezoul et al. 2019 powered-two-wheeler falls and near-falls (CC BY 4.0, stated on the article's page; see [PUBLIC-DATA.md](PUBLIC-DATA.md), not yet obtained from our build machine) and the Bike&Safe phone-on-handlebar normal riding (Mendeley Data, CC BY 4.0, stated on the dataset page; not yet downloaded), then report falls caught, near-falls flagged and false alarms per hour.

How the traces are made (details at the top of \`lib/stress-traces.js\`): motion in the bike's frame (lean, pitch, linear acceleration, speed) plus half-sine impacts given as total g, turned into the phone's frame by a random holder angle (or a fully random orientation for a phone in a bag); the accelerometer is sampled at 50 Hz as the average over each sample interval (so short hits are smeared, as on a real phone) with noise and road or engine vibration; the GPS speed is one fix a second, 0.5-1.5 s late, noisy, held between fixes, which is how the app feeds the detector.

## Summary
| Case | Should alert? | Runs | Flagged as crash | ${S.map(v => `${v} km/h`).join(" | ")} | Impact → confirmed (median) | Result |
|---|---|---|---|${S.map(() => "---").join("|")}|---|---|
${fa.map(row).join("\n")}
${al.map(row).join("\n")}

The table above is **before** (the original two stages). Should not alert: ${sumFlag(fa)} false alarms in ${sumRuns(fa)} runs (${pct(sumFlag(fa), sumRuns(fa))}). Should alert: ${sumFlag(al)} of ${sumRuns(al)} caught (${pct(sumFlag(al), sumRuns(al))}). These rates depend entirely on the parameter ranges chosen for each case, so they are not a field false-alarm rate or a field detection rate; read them case by case.

## Tuning round 3 (19 Dec 2026)
Three guards were added to the shipped detector, designed on these tuning traces (run numbers 0–29 were used while choosing them) and checked on the held-out traces in [STRESS-HELDOUT.md](STRESS-HELDOUT.md): (1) the free-fall guard now also covers the original impact route, so a phone that falls out of its holder gets an "Are you OK?" check-in, not the crash countdown; (2) a **stationary route**: a 4 g hit while standing still within 2 min of riding, with no free fall before it, then still and tilted, gives an "Are you OK?" check-in (rear-ended at a signal; a check-in, not the crash countdown, because without speed it looks like a phone knocked out of its holder at a stop); (3) an impact or lean event that starts after the GPS shows the rider already braking to a stop becomes a check-in. The "after" columns below include all three.

## Tuning round 4 (19 Dec 2026): a phone loose in a bag or pocket
Three more guards, chosen on tuning run numbers 0–29 and checked on the held-out traces: (1) **loose guard**: an impact-route crash becomes an "Are you OK?" check-in when, within 60 s before the hit, the phone was seen settled in one place while riding and then settled 35° or more away from it, still riding (a phone put back in its holder at a stop does not count); (2) **ride-on guard**: a lean is dropped when, 5 s after it began, the GPS still shows 75% or more of the speed before it (a bike that went down slows at once); (3) **onset braking guard**: a lean crash becomes a check-in when, at the moment the phone first turned 30° away from its riding attitude, the GPS speed was already falling and 2.5 m/s (9 km/h) or more under the highest of the 3.5 s before (the GPS is late, so that drop came before the phone moved: a planned stop). The "after" columns below include them; no crash case changed.

## Before and after the two extra routes
Synthetic, and designed on these same traces (see above). "Check-in only" means the rider was asked "Are you OK?" with a 60 s countdown and no crash was confirmed; it becomes an SOS only if nobody answers.

| Case | Should alert? | Before: alert | After: alert | After: check-in only | Change | First route to fire (after) |
|---|---|---|---|---|---|---|
${[...fa, ...al].map(c => `| ${c.title} | ${c.expect === "all" ? "yes" : "no"} | ${c.flagged} (${pct(c.flagged, c.runs)}) | ${c.after.alert} (${pct(c.after.alert, c.runs)}) | ${c.after.checkin} (${pct(c.after.checkin, c.runs)}) | ${change(c)} | ${Object.keys(c.after.byRoute).length ? routeList(c.after.byRoute) : "–"} |`).join("\n")}

After, should not alert: ${sumAfter(fa, "alert")} false alarms in ${sumRuns(fa)} runs (${pct(sumAfter(fa, "alert"), sumRuns(fa))}; before ${pct(sumFlag(fa), sumRuns(fa))}), plus ${sumAfter(fa, "checkin")} check-in prompts (${pct(sumAfter(fa, "checkin"), sumRuns(fa))}). Should alert: ${sumAfter(al, "alert")} of ${sumRuns(al)} raised a crash alert (${pct(sumAfter(al, "alert"), sumRuns(al))}; before ${pct(sumFlag(al), sumRuns(al))}), and ${sumAfter(al, "checkin")} more (${pct(sumAfter(al, "checkin"), sumRuns(al))}) a check-in prompt.

**The costs, stated plainly:**
- **More false alarms from a phone loose in a bag or pocket than from any other no-crash case:** ${pct(g("loose_bag").flagged, g("loose_bag").runs)} before, ${pct(g("loose_bag").after.alert, g("loose_bag").runs)} after (plus ${pct(g("loose_bag").after.checkin, g("loose_bag").runs)} check-ins). A phone that is knocked over and then lies still on its side, as the rider stops, looks like a slide to the lean route. The phone-shift guard and the round 4 guards (loose, ride-on, onset braking) turn many of these into check-ins or remove them; what is left is mostly a phone that sat still in the bag all ride and tips over in a short, low-speed stop that the late GPS has not shown yet. The 20 s countdown is still the guard, and a mount or a zipped pocket avoids it.
- **A phone falling out of the holder now gets an "Are you OK?" check-in instead of the crash countdown:** ${pct(g("drop_on_road").flagged, g("drop_on_road").runs)} crash alerts before, ${pct(g("drop_on_road").after.alert, g("drop_on_road").runs)} after, plus ${pct(g("drop_on_road").after.checkin, g("drop_on_road").runs)} check-ins (since 19 Dec). The cost: a real crash in which the phone is thrown out of its holder in free fall is also asked first, with a 60 s countdown, before the SOS goes.
- **A real pothole or kerb hit followed by a long stop would get a check-in prompt.** In these synthetic runs, speed breakers, broken road and the side stand gave ${["speed_breaker", "rough_road", "side_stand"].map(n => g(n).after.checkin).reduce((a, b) => a + b, 0)} check-ins, and kerb strikes ${g("kerb_hit").after.checkin} (that trace's rider waits exactly 10 s, the same as the check-in hold, so it sits on the boundary; a rider who waited longer would be asked). A rider who hits something hard sideways and then stops for more than 10 s will be asked "Are you OK?"; that costs one tap.
- **A rider rear-ended while stopped at a signal** now gets an "Are you OK?" check-in from the stationary route (${pct(g("hit_at_signal").after.checkin, g("hit_at_signal").runs)} of runs, since 19 Dec), not the crash countdown, so the SOS goes after 60 s with no answer instead of 20 s. A phone knocked out of its holder at a stop gets the same prompt.
- **The crash unit has its own bike-down route** since 26 Dec 2026 (\`hardware/crash-unit/crash_logic.h\`), scored in [UNIT-STRESS.md](UNIT-STRESS.md). It has no check-in route.

## What this means (known limitations, in plain words)
Points 1 to 6 describe the original two stages (before); each ends with what the extra routes change (after, synthetic, designed on these traces).

1. **A rider thrown off a bike that stays upright is not detected** (${pct(g("upright_hit").flagged, g("upright_hit").runs)} flagged before). *After:* still no crash alert (${pct(g("upright_hit").after.alert, g("upright_hit").runs)}), but a check-in prompt in ${pct(g("upright_hit").after.checkin, g("upright_hit").runs)} of runs; the SOS goes after 60 s if nobody answers. The phone in the holder measures the bike. The crash unit (\`hardware/crash-unit/\`) is mounted on the same frame and uses the same tilt rule, so it misses this too. What is left: the rider's own "Hold 2 s for SOS" button on the Ride-mode pocket screen (if they can reach the phone), and the no-login bystander "Report crash" page. A phone in the rider's pocket would travel with the rider and see the fall; we have not tested that here.
2. **A rider rear-ended while stopped at a signal is not detected** (${pct(g("hit_at_signal").flagged, g("hit_at_signal").runs)} flagged). The speed gate that stops dropped phones from alerting also hides this. The crash unit uses the phone's GPS speed for the same gate, so it misses it too. Same fallbacks: manual SOS and bystander report. *After:* ${pct(g("hit_at_signal").after.alert, g("hit_at_signal").runs)} (lean route, only when the shove moved the bike fast enough), so still mostly missed.
3. **Low-side slides are mostly missed** (${bs("low_side_slide", 20)} / ${bs("low_side_slide", 40)} / ${bs("low_side_slide", 60)} flagged at ${S.join(" / ")} km/h). A bike that leans over and slides never produces a 4 g reading. This is the most important gap, because slides on gravel, sand and wet roads are common, especially in rain. *After:* ${bs2("low_side_slide", 20)} / ${bs2("low_side_slide", 40)} / ${bs2("low_side_slide", 60)} with the lean route, which needs no 4 g hit.
4. **Long, fast crashes can time out** (high-side ${bs("high_side", 20)} / ${bs("high_side", 40)} / ${bs("high_side", 60)} and fall-then-get-up ${bs("crash_gets_up", 20)} / ${bs("crash_gets_up", 40)} / ${bs("crash_gets_up", 60)} caught at ${S.join(" / ")} km/h). The rider must be seen still for ${o.stillMs / 1000} s within ${o.confirmWindowMs / 1000} s of the hit, and GPS speed arrives once a second and about 1 s late, so a 1-2 s tumble plus a slide often runs out the window. The textbook trace in RESULTS.md stops dead after 0.5 s, which is why it never showed this. How often this happens depends on how late a real phone's GPS speed is; we assumed 0.5-1.5 s, and recorded rides will tell. *After:* high-side ${bs2("high_side", 20)} / ${bs2("high_side", 40)} / ${bs2("high_side", 60)}, fall-then-get-up ${bs2("crash_gets_up", 20)} / ${bs2("crash_gets_up", 40)} / ${bs2("crash_gets_up", 60)}: the lean route keeps watching for ${r.leanWindowMs / 1000} s.
5. **A phone that falls out of the holder onto the road raises an alert** (${pct(g("drop_on_road").flagged, g("drop_on_road").runs)} of runs). To the phone, that is a fall. The 20 s "I'm OK" countdown is the guard: the rider is walking back to the phone and can cancel, and the drop guard adds a "your phone fell" note when it saw the free fall (${g("drop_on_road").fallNotes} of ${g("drop_on_road").flagged} alerts). Fewer of these alert at 60 km/h for the same time-out reason as in point 4, which is luck, not design. *After:* ${pct(g("drop_on_road").after.alert, g("drop_on_road").runs)} alert, ${pct(g("drop_on_road").after.checkin, g("drop_on_road").runs)} check-in; the free-fall guard keeps the lean route out of nearly all of these.
6. **A phone loose in a bag can false-alarm** (${pct(g("loose_bag").flagged, g("loose_bag").runs)} of runs) when it is knocked and turned over just as the rider stops. The app currently tells riders to keep the phone "in a pocket or a mount"; a zipped pocket or a holder avoids this. Ride mode's "Phone not secured" warning needs three shifts of the phone within 2 minutes, and fired before ${g("loose_bag").securedWarnings} of these alerts. Again the countdown is the guard. *After:* **worse**, ${pct(g("loose_bag").after.alert, g("loose_bag").runs)} alert and ${pct(g("loose_bag").after.checkin, g("loose_bag").runs)} check-in (see the costs above).
7. **What held up:** fast speed breakers, long broken-road stretches, a kerb strike with the rider staying on, and putting the bike on its stand and the phone down flat raised no alert in any run, before or after (after: ${["speed_breaker", "rough_road", "kerb_hit", "side_stand"].map(n => g(n).after.checkin).reduce((a, b) => a + b, 0)} check-in prompts in ${["speed_breaker", "rough_road", "kerb_hit", "side_stand"].map(n => g(n).runs).reduce((a, b) => a + b, 0)} of these runs). The two-stage design (impact, then still and tilted) is doing its job for those.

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
