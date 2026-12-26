#!/usr/bin/env node
/*
 * Runs a public powered-two-wheeler (PTW) fall dataset through both Fall Guard crash detectors, as they are
 * (no re-tuning): the phone detector (lib/detector.js) and the crash unit's logic (lib/unit-sim.js, the
 * line-for-line port of hardware/crash-unit/crash_logic.h).
 *
 *   node tools/eval-public.js                 evaluate (writes results/PUBLIC-DATA.md and results/public-eval.json)
 *   node tools/eval-public.js --inspect       show the columns of the raw files, to fill in the config
 *   node tools/eval-public.js --dir <folder>  another dataset folder (default data/public/ptw-fall-2019)
 *
 * Dataset folder layout (see data/public/README.md):
 *   raw/          the files as downloaded (not committed until the licence is confirmed)
 *   config.json   how to read them: columns, units, which trial is a fall and when the impact was
 *   SHA256SUMS    written on each run, so anyone can check they have the same files
 *
 * The detectors are orientation-free (they use |a| and the angle between gravity vectors), so the axis order of
 * the dataset does not matter. What does matter, and is reported per trial: the sensor's range (a clipped
 * accelerometer can never show a 4 g impact), the sample rate (resampled to what each device really sees:
 * 100 Hz averaged for the unit, like the MPU6050's ~44 Hz filter, and 50 Hz for a phone) and the speed
 * (the phone needs GPS speed; the unit can use the phone's speed or, with no phone, road vibration).
 * When the dataset has no speed channel, runs that need one use the speed in the config and are labelled
 * "assumed speed".
 */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const D = require("../lib/detector.js"), U = require("../lib/unit-sim.js");

const ROOT = path.resolve(__dirname, "..");
const G = 9.81;
const FALL_WINDOW = [-2000, 10000];   // a crash confirmed for an impact from 2 s before to 10 s after the labelled impact counts

// ---------- what we know about the dataset without its files (status when they are missing) ----------
const DATASET = {
  id: "ptw-fall-2019",
  citation: "Boubezoul A, Dufour F, Bouaziz S, Larnaudie B, Espié S. Dataset on powered two wheelers fall and critical events detection. Data in Brief, 2019, article 103828. doi:10.1016/j.dib.2019.103828 (PMC6660605, PMID 31372464). Corrigendum: Data in Brief 30 (2020) 105577.",
  doi: "10.1016/j.dib.2019.103828",
  hosting: "Supplementary material of the article itself (\"Data is with this data article as supplementary material\"); no separate repository is named.",
  licence: "CC BY 4.0 (stated in the article's own text; no separate licence is given for the data files). The raw files are not committed here; config.json and SHA256SUMS are.",
  describedInArticle: [
    "3D inertial measurement unit (3 accelerometers, 3 gyroscopes; a Bosch automotive sensor) mounted on the motorcycle; lateral, longitudinal and vertical acceleration and roll, yaw and pitch rates",
    "1 kHz sampling, 4 µs time stamps; text files",
    "accelerometer range reported as ±1.8 g",
    "falls by a stunt rider in four scenarios: slippery straight road, intentional leaning, roundabout, curve (Table 1 gives one fall start and fall time each)",
    "near-falls by professional riders on a track: extreme braking, hard acceleration, zigzags, fall-like manoeuvres",
    "the mounting position on the bike is shown in a figure we could not see; no speed channel is described",
  ],
  table1: [
    { scenario: "Fall on a slippery straight road section", fallStartMs: 40132, fallMs: 40428 },
    { scenario: "Fall with leaning of the motorcycle", fallStartMs: 34288, fallMs: 34502 },
    { scenario: "Fall in the roundabout", fallStartMs: 35876, fallMs: 36160 },
    { scenario: "Fall in a curve", fallStartMs: 43486, fallMs: 43756 },
  ],
  table1Note: "Fall start: the lowest crash-protector bobbin touches the ground. Fall time: the stunt rider's hips touch the ground.",
  access: [
    "2026-12-12: from this project's build machine, ncbi.nlm.nih.gov, doi.org, hal.science, data.mendeley.com and zenodo.org were all refused by the machine's own network policy (HTTP 403 at the proxy), so no file could be downloaded here. This is a limit of the build environment, not of the publisher.",
    "2026-12-12: the PMC copy of the article could be read through a web reader (text only, no supplementary files, no licence line); ScienceDirect refuses automated readers; HAL served a bot check.",
    "2026-12-22: tried again: pmc.ncbi.nlm.nih.gov and data.mendeley.com still refused by the build machine's network policy (HTTP 403). Real riding recordings for a false-alarm test are tracked in results/REAL-RIDES.md (tools/eval-real-rides.js); none could be downloaded here either.",
    "2026-12-26: obtained. The article and its supplementary files were downloaded from the US National Library of Medicine's public PMC Open Access store (pmc-oa-opendata on Amazon S3).",
  ],
};

const ALTERNATIVE = {
  citation: "Sanchez-Iborra R, Bernal-Escobedo L, Santa J. Dataset on personal mobility vehicle's regular riding and fall events. Data in Brief 61 (2025) 111681. doi:10.1016/j.dib.2025.111681; data on Zenodo, doi:10.5281/zenodo.14887437.",
  why: "Scored separately in [SCOOTER-DATA.md](SCOOTER-DATA.md): it is a stand-up electric scooter with no rider and no speed in the files, so its numbers are not mixed with the motorcycle falls here.",
};

// ---------- reading the raw files ----------
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }

function readTable(file, cfg) {
  const text = fs.readFileSync(file, "utf8"), rows = [];
  const lines = text.split(/\r?\n/).slice(cfg.skipLines || 0);
  const delim = cfg.delimiter && cfg.delimiter !== "auto" ? cfg.delimiter : null;
  for (const l of lines) {
    const s = l.trim(); if (!s) continue;
    const c = (delim ? s.split(delim) : s.split(/[\s,;]+/)).map(Number);
    if (c.some(x => !isFinite(x))) continue;   // header or comment line
    rows.push(c);
  }
  return rows;
}

const TIME_MS = { ms: 1, s: 1000, us: 0.001 };
const ACC_G = { g: 1, "m/s2": 1 / G };
const SPEED_KMH = { "km/h": 1, "m/s": 3.6 };

function loadTrial(file, cfg) {
  const rows = readTable(file, cfg);
  const tc = cfg.timeColumn, ac = cfg.accelColumns, sc = cfg.speedColumn;
  const tk = TIME_MS[cfg.timeUnit || "ms"], ak = ACC_G[cfg.accelUnit || "g"], sk = SPEED_KMH[cfg.speedUnit || "km/h"];
  if (tk == null || ak == null || sk == null) throw new Error("unknown unit in config");
  const rate = cfg.rateHz || 1000;
  return rows.map((c, i) => ({
    t: tc == null ? i * 1000 / rate : c[tc] * tk,
    a: ac.map(j => c[j] * ak),
    kmh: sc == null ? null : c[sc] * sk,
  }));
}

// Block-average to a lower rate (a crude low-pass, then decimation): 1 kHz -> 100 Hz averages 10 samples,
// whose -3 dB point (~44 Hz) is close to the MPU6050 filter the unit uses.
function resample(samples, hz) {
  const step = 1000 / hz, out = [];
  let bin = null, acc = null;
  for (const s of samples) {
    const b = Math.floor(s.t / step);
    if (b !== bin) { if (acc) out.push(done(acc, bin)); bin = b; acc = { n: 0, a: [0, 0, 0], kmh: null }; }
    acc.n++; for (let i = 0; i < 3; i++) acc.a[i] += s.a[i]; if (s.kmh != null) acc.kmh = s.kmh;
  }
  if (acc) out.push(done(acc, bin));
  return out;
  function done(x, b) { return { t: Math.round(b * step), a: x.a.map(v => v / x.n), kmh: x.kmh }; }
}

// Speed the "phone" reports at time t: the dataset's own channel, or the assumed run-up speed until the impact,
// then nothing (as if the phone stopped reporting), so stillness is judged from the accelerometer.
function speedAt(s, trial) {
  if (s.kmh != null) return s.kmh;
  if (trial.assumedSpeedKmh != null && (trial.impactMs == null || s.t < trial.impactMs)) return trial.assumedSpeedKmh;
  return null;
}

// ---------- the two detectors ----------
function runUnit(samples100, trial, withPhone, cfg = {}) {
  const msgs = [];
  let now = 0;
  const unit = new U.CrashUnit(m => msgs.push({ t: now, m, at: unit.eventAt }), cfg);
  let nextS = 0;
  for (const s of samples100) {
    now = s.t;
    if (withPhone && now >= nextS) { const k = speedAt(s, trial); if (k != null) unit.onPhoneMessage(now, `S,${Math.round(k)},0,0,0`); nextS = now + 1000; }
    unit.step(now, s.a[0], s.a[1], s.a[2], false);
  }
  const cand = msgs.filter(x => x.m.startsWith("K,")), crash = msgs.filter(x => x.m.startsWith("C,"));
  const rejected = {}; for (const x of msgs) if (x.m.startsWith("X,")) rejected[x.m.slice(2)] = (rejected[x.m.slice(2)] || 0) + 1;
  // eventAt: when the impact, or the going down, behind the confirmation began
  const crashes = crash.map(c => ({ impactT: c.at, confirmedT: c.t, msg: c.m, route: cand.some(k => k.t === c.at) ? "impact" : "down" }));
  const checkins = msgs.filter(x => x.m.startsWith("Q,")).map(x => ({ t: x.at, confirmedT: x.t, joltG: +x.m.split(",")[1] / 10 }));   // "Are you OK?", not an alarm
  return { candidates: cand.length, crashes, rejected, checkins };
}

function runPhone(samples50, trial, opts = {}) {
  const det = new D.CrashDetector(opts), crashes = [], rejected = {}, checkins = [];   // all routes on, thresholds frozen as in lib/detector.js
  let candidates = 0;
  for (const s of samples50) {
    const k = speedAt(s, trial);
    const e = det.push({ t: s.t, ax: s.a[0] * G, ay: s.a[1] * G, az: s.a[2] * G, speed: k == null ? null : k / 3.6 });
    if (!e) continue;
    if (e.type === "candidate") candidates++;
    if (e.type === "rejected") rejected[e.reason] = (rejected[e.reason] || 0) + 1;
    if (e.type === "crash") crashes.push({ impactT: e.t, confirmedT: e.confirmedAt, peakG: e.peakG, tiltDeg: e.tiltDeg, route: e.route });
    if (e.type === "checkin") checkins.push({ t: e.t, confirmedT: e.confirmedAt, joltG: e.joltG });
  }
  return { candidates, crashes, rejected, checkins };
}

function score(run, trial) {
  const isFall = trial.kind === "fall";
  const inWin = c => trial.impactMs != null && c.impactT >= trial.impactMs + FALL_WINDOW[0] && c.impactT <= trial.impactMs + FALL_WINDOW[1];
  const hit = isFall ? run.crashes.find(inWin) : null;
  return {
    detected: isFall ? !!hit : null,
    latencyMs: hit ? hit.confirmedT - trial.impactMs : null,
    falseAlarms: run.crashes.filter(c => !isFall || !inWin(c)).length,
    candidates: run.candidates, rejected: run.rejected,
    route: hit && hit.route ? hit.route : null,   // phone only: "impact" (4 g, then still and tilted) or "lean" (no 4 g needed)
    checkins: run.checkins ? run.checkins.length : null,   // phone only: "Are you OK?" prompts (sideways jolt, then stopped), not alerts
  };
}

function evaluateTrial(trial, cfg, dir) {
  const raw = loadTrial(path.join(dir, "raw", trial.file), cfg);
  const range = cfg.accelRangeG || null;
  const peak = raw.reduce((m, s) => Math.max(m, Math.hypot(...s.a)), 0);
  const clipped = range ? raw.filter(s => s.a.some(v => Math.abs(v) >= 0.98 * range)).length : null;
  const u100 = resample(raw, 100), p50 = resample(raw, 50);
  const hasSpeed = raw.some(s => s.kmh != null) || trial.assumedSpeedKmh != null;
  const speedNote = raw.some(s => s.kmh != null) ? "dataset speed" : trial.assumedSpeedKmh != null ? `assumed ${trial.assumedSpeedKmh} km/h${trial.impactMs != null ? " until the fall" : " throughout"}` : "no speed";
  return {
    file: trial.file, kind: trial.kind, assumedSpeedKmh: trial.assumedSpeedKmh ?? null, scenario: trial.scenario || "", impactMs: trial.impactMs ?? null, speed: speedNote,
    samples: raw.length, durationS: raw.length ? +((raw[raw.length - 1].t - raw[0].t) / 1000).toFixed(1) : 0,
    rateHz: raw.length > 1 ? Math.round((raw.length - 1) / ((raw[raw.length - 1].t - raw[0].t) / 1000)) : null,
    peakG: +peak.toFixed(2), peakG100: +u100.reduce((m, s) => Math.max(m, Math.hypot(...s.a)), 0).toFixed(2),
    clippedSamples: clipped, clippedShare: clipped == null ? null : +(clipped / raw.length).toFixed(4),
    unitNoPhone: score(runUnit(u100, trial, false), trial),
    unitNoPhoneBefore: score(runUnit(u100, trial, false, { downRoute: false }), trial),
    unitWithPhoneBefore: hasSpeed ? score(runUnit(u100, trial, true, { downRoute: false }), trial) : null,
    unitWithPhone: hasSpeed ? score(runUnit(u100, trial, true), trial) : null,
    phoneBefore: score(runPhone(p50, trial, { upTilt: false }), trial),
    phone: score(runPhone(p50, trial), trial),
  };
}

// ---------- reporting ----------
const yes = b => b == null ? "–" : b ? "yes" : "no";
const lat = s => s.latencyMs == null ? "" : ` (${(s.latencyMs / 1000).toFixed(1)} s)`;
const why = s => Object.entries(s.rejected).map(([k, v]) => `${v}× ${k}`).join("; ");

function totals(trials, key) {
  const t = trials.map(x => x[key]).filter(Boolean), falls = trials.filter(x => x.kind === "fall" && x[key]);
  const lats = falls.map(x => x[key].latencyMs).filter(x => x != null).sort((a, b) => a - b);
  return {
    falls: falls.length, detected: falls.filter(x => x[key].detected).length,
    nonFallTrials: trials.filter(x => x.kind !== "fall" && x[key]).length,
    falseAlarms: t.reduce((a, s) => a + s.falseAlarms, 0),
    falseAlarmsOnNonFalls: trials.filter(x => x.kind !== "fall" && x[key]).reduce((a, x) => a + x[key].falseAlarms, 0),
    medianLatencyMs: lats.length ? lats[lats.length >> 1] : null,
  };
}

function markdown(res) {
  const d = DATASET;
  const head = `# Public fall data: Fall Guard's detectors on a real powered-two-wheeler dataset

Generated by \`node tools/eval-public.js\` on ${res.generated.slice(0, 10)}. **Status: ${res.status === "evaluated" ? "evaluated on the real dataset files" : "not run: the dataset files could not be obtained"}.**

## The dataset
- **Citation:** ${d.citation}
- **Where the data is:** ${d.hosting}
- **Licence:** ${res.licence || d.licence}
- **What the article says it contains** (${res.status === "evaluated" ? "the files themselves were checked by this tool, see below" : "the files themselves have not been seen"}):
${d.describedInArticle.map(x => `  - ${x}`).join("\n")}
- **Falls in Table 1** (${d.table1Note}):

| Scenario | Fall start (ms) | Fall (ms) |
|---|---|---|
${d.table1.map(r => `| ${r.scenario} | ${r.fallStartMs} | ${r.fallMs} |`).join("\n")}
`;
  if (res.status !== "evaluated") return head + `
## Could we get it?
${res.status === "not_obtained" ? "No. " : ""}${res.reason}
${d.access.map(x => `- ${x}`).join("\n")}

So **there are no real-data numbers on this page**, and none anywhere else in the results that come from this dataset. Nothing was substituted for it.

## What to expect when it is run (pre-analysis, not a result)
- **The sensor range may decide the outcome.** If the accelerometer really saturates at ±1.8 g, no sample can reach the 4 g impact gate of either detector, so the impact route of both would miss every fall *by construction*. That would say the dataset cannot test an impact-gated detector, not that the detectors fail. The phone detector's lean route (lean, then still and tilted; added 17 Dec 2026) needs no 4 g hit, so it can still be tested on clipped data; the crash unit has no lean route yet. The lean route's thresholds are frozen as they are in \`lib/detector.js\`; they were set on our synthetic traces, so this dataset would be a held-out test of them. The tool reports, per trial, the peak |a| and the share of clipped samples, so this is checked, not assumed. If it holds, the honest next step is to report it and test the second stage (tilt, then stillness) on its own, not to lower the 4 g threshold to fit.
- **Placement:** the IMU is on the motorcycle. It tests where the crash unit sits (on the frame), not a phone in a rider's pocket: in a fall the rider separates from the bike, and the phone goes with the rider.
- **Speed:** no speed channel is described. The phone detector needs GPS speed to arm, and the unit uses the phone's speed or, with no phone, road vibration. The tool runs the unit both ways and labels any run that uses a speed from the config as "assumed speed".
- **Size:** four falls. Per-trial results only; no recall percentage would be meaningful.
- **No tuning:** thresholds are used as they are. If they are ever tuned on this data, the before and after numbers both go here, with a held-out split.

## How to run it once the files are available
1. Download the article's supplementary data from the publisher's page for doi:${d.doi} and check the licence shown there.
2. Put the files, unchanged, in \`data/public/ptw-fall-2019/raw/\`.
3. \`node tools/eval-public.js --inspect\` lists each file's columns (range, mean, apparent rate) to fill in \`data/public/ptw-fall-2019/config.json\` from \`config.example.json\`: time, acceleration and speed columns, units, the accelerometer range, and for each file whether it is a fall (with the impact time from Table 1) or a near-fall.
4. \`node tools/eval-public.js\` writes this page and \`results/public-eval.json\`, plus \`SHA256SUMS\` for the files used.

## A different public dataset?
${ALTERNATIVE.citation} ${ALTERNATIVE.why}
`;

  const tr = res.trials;
  const row = (t, k) => t[k] ? `${t.kind === "fall" ? yes(t[k].detected) + lat(t[k]) + (t[k].route ? `, ${t[k].route} route` : "") : "–"} / ${t[k].falseAlarms}${t[k].checkins ? ` (+${t[k].checkins} check-in)` : ""}` : "not run";
  return head + `
## How it was run
- Files: ${tr.length} (checksums in \`SHA256SUMS\`). Phone detector: thresholds as shipped, nothing changed. Crash unit: see "How the bike-down route came about" below.
- Crash unit: block-averaged to 100 Hz, in g, fed to \`lib/unit-sim.js\` (identical to \`crash_logic.h\`). "No phone" uses the unit's road-vibration gate (|a| must vary by 0.06 g or more over 2 s; vibration above about 44 Hz is averaged away, as the real unit's filter does); "with phone" sends the speed once a second as the phone would.
- Phone detector: block-averaged to 50 Hz, in m/s², fed to \`lib/detector.js\` with all its routes on (impact, lean, and the check-in prompt, which is counted apart and is not an alert). **The dataset's sensor is on the motorcycle, not in a pocket**, so this shows how the phone's logic treats bike motion, not how a phone on a rider would fare.
- A fall counts as detected when a crash is confirmed for an impact between 2 s before and 10 s after the impact time in the config (Table 1's fall start). Latency is confirmation minus that impact time. Any other confirmed crash is a false alarm.

## Totals
| Detector | Falls detected | False alarms on non-fall runs | Other false alarms | Median latency |
|---|---|---|---|---|
${[["Crash unit as it was before 26 Dec, no phone", "unitNoPhoneBefore"], ["Crash unit as it was before 26 Dec, with phone speed", "unitWithPhoneBefore"], ["Crash unit, no phone", "unitNoPhone"], ["Crash unit, with phone speed", "unitWithPhone"], ["Phone detector as it was before 26 Dec (sensor on the bike)", "phoneBefore"], ["Phone detector (sensor on the bike)", "phone"]].map(([n, k]) => { const s = res.totals[k]; return `| ${n} | ${s.falls ? `${s.detected}/${s.falls}` : "–"} | ${s.nonFallTrials ? `${s.falseAlarmsOnNonFalls} in ${s.nonFallTrials} runs` : "–"} | ${s.falseAlarms - s.falseAlarmsOnNonFalls} | ${s.medianLatencyMs == null ? "–" : (s.medianLatencyMs / 1000).toFixed(1) + " s"} |`; }).join("\n")}

${res.fixture ? "" : `**How the bike-down route came about, and why this is a development result.** The unit's original rule needs a 4 g hit and caught none of the four falls. The unit then got a second route: the bike was riding, went 60° over or more, and lies still. Its angle and time limits are the ones the phone's lean route already used, but **the route was written and corrected while looking at these four falls**, so 4 of 4 shows that it works on real motorcycle motion, not how often it would work on a new fall. A separate check on synthetic traces written before the route is in [UNIT-STRESS.md](UNIT-STRESS.md).

**What limits this test:**
- Four staged falls by one stunt rider, on one bike. Too few for a rate.
- **The speed is assumed** (${[...new Set(res.trials.map(t => t.assumedSpeedKmh).filter(Boolean))].join(", ")} km/h) in the "with phone speed" and phone rows, because the dataset has no speed channel. "No phone" uses no speed at all, only the vibration in the recording.
- The sensor tops out near 2 g, so **the 4 g impact rule cannot be tested here**.
- The sideways axis reads about zero even with the bike on its side, so it looks dead in these files. The crash unit copes because it only asks how much gravity is left along "up". The phone detector used all three axes to judge tilt and stillness and caught none of the four, so later on 26 Dec its lean route was given the unit's two measures as well: still means steady against its own average, and tilt means gravity missing along "up". It now catches all four. **That is a repair for a dead axis, made while looking at these same falls: also a development result.** A healthy phone gains little from it: on the 3,300 synthetic hard cases it changed one run (one "Are you OK?" fewer). A phone also rides on the rider, not on the frame, so this row is not a fair test of a phone in real use.
- The unit's logic ran in the simulator that matches the firmware line for line. The firmware has not run on a board.
- Time to alert is counted from the first touch of the ground, and most of it is the bike sliding and coming to rest: the route waits for 2.5 s of stillness.
`}
## Per trial
Cells: detected (latency, and for the phone which route confirmed it) / false alarms (+ check-in prompts, phone only).

| File | Kind | Speed used | Rate | Peak |a| (raw / 100 Hz) | Clipped samples | Unit, no phone | Unit, with phone | Phone |
|---|---|---|---|---|---|---|---|---|
${tr.map(t => `| ${t.file} | ${t.kind}${t.scenario ? ": " + t.scenario : ""} | ${t.speed} | ${t.rateHz} Hz | ${t.peakG} / ${t.peakG100} g | ${t.clippedShare == null ? "–" : (100 * t.clippedShare).toFixed(2) + "%"} | ${row(t, "unitNoPhone")} | ${row(t, "unitWithPhone")} | ${row(t, "phone")} |`).join("\n")}

## Why the misses happened
${tr.filter(t => t.kind === "fall").map(t => `- **${t.file}**: ${[["unit before 26 Dec, with or without a phone", t.unitNoPhoneBefore.detected || (t.unitWithPhoneBefore || {}).detected ? null : t.unitNoPhoneBefore], ["unit, no phone", t.unitNoPhone], ["unit, with phone", t.unitWithPhone], ["phone", t.phone]].filter(([, s]) => s && !s.detected).map(([n, s]) => `${n}: ${t.peakG100 < 4 ? `peak ${t.peakG100} g never reached the 4 g gate${n === "phone" && !res.fixture ? ", and its lean route did not confirm either (dead sideways axis, see above)" : ""}` : s.candidates ? `impact seen, then ${why(s) || "no verdict before the trace ended"}` : why(s) || "no impact"}`).join("; ") || "caught by every run"}`).join("\n") || "- No fall trials in the config."}
`;
}

function inspect(dir) {
  const raw = path.join(dir, "raw");
  const files = fs.existsSync(raw) ? fs.readdirSync(raw).filter(f => !f.startsWith(".")).sort() : [];
  if (!files.length) { console.log(`No files in ${raw}`); return; }
  for (const f of files) {
    const rows = readTable(path.join(raw, f), {});
    console.log(`\n${f}: ${rows.length} numeric rows, ${rows[0] ? rows[0].length : 0} columns`);
    if (!rows.length) continue;
    for (let j = 0; j < rows[0].length; j++) {
      const v = rows.map(r => r[j]).filter(isFinite), mono = v.every((x, i) => !i || x >= v[i - 1]);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      console.log(`  col ${j}: min ${Math.min(...v).toFixed(4)}  max ${Math.max(...v).toFixed(4)}  mean ${mean.toFixed(4)}${mono ? "  (increasing: time?)" : ""}`);
    }
  }
}

function main() {
  const args = process.argv.slice(2), dirArg = args.indexOf("--dir");
  const dir = path.resolve(dirArg >= 0 ? args[dirArg + 1] : path.join(ROOT, "data", "public", DATASET.id));
  const outDir = path.resolve(args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(ROOT, "results"));
  if (args.includes("--inspect")) return inspect(dir);
  const res = run(dir);
  if (res.fixture && outDir === path.join(ROOT, "results")) throw new Error("fixture data: write it somewhere else with --out, never into results/");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "public-eval.json"), JSON.stringify(res, null, 2) + "\n");
  fs.writeFileSync(path.join(outDir, "PUBLIC-DATA.md"), (res.fixture ? "> **FIXTURE DATA**: generated test files, not a result.\n\n" : "") + markdown(res));
  require("./real-data-summary.js").update(outDir);
  console.log(`${res.status}: wrote ${path.relative(ROOT, outDir) || "."}/PUBLIC-DATA.md and public-eval.json`);
}

function run(dir) {
  const generated = new Date().toISOString();
  const rawDir = path.join(dir, "raw"), cfgFile = path.join(dir, "config.json");
  const files = fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter(f => !f.startsWith(".")) : [];
  const base = { generated, dataset: { citation: DATASET.citation, doi: DATASET.doi, licence: DATASET.licence }, tuned: false };
  if (!files.length) return { ...base, status: "not_obtained", reason: "The dataset files are not in data/public/ptw-fall-2019/raw/: they could not be downloaded from the build machine, and the licence could not be confirmed.", trials: [] };
  if (!fs.existsSync(cfgFile)) return { ...base, status: "not_configured", reason: "Files are present but data/public/ptw-fall-2019/config.json is missing: run with --inspect and fill it in from config.example.json.", trials: [] };
  const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), files.sort().map(f => `${sha256(path.join(rawDir, f))}  raw/${f}`).join("\n") + "\n");
  const trials = cfg.trials.map(t => evaluateTrial(t, cfg, dir));
  return {
    ...base, status: "evaluated", fixture: !!cfg.fixture, licence: cfg.licence || undefined, config: { ...cfg, trials: undefined },
    totals: { unitNoPhoneBefore: totals(trials, "unitNoPhoneBefore"), unitWithPhoneBefore: totals(trials, "unitWithPhoneBefore"), unitNoPhone: totals(trials, "unitNoPhone"), unitWithPhone: totals(trials, "unitWithPhone"), phoneBefore: totals(trials, "phoneBefore"), phone: totals(trials, "phone") },
    trials,
  };
}

if (require.main === module) { try { main(); } catch (e) { console.error("error: " + e.message); process.exit(1); } }
module.exports = { run, markdown, resample, loadTrial, evaluateTrial, runUnit, runPhone, DATASET };
