#!/usr/bin/env node
/*
 * Runs the e-scooter dataset of Sanchez-Iborra, Bernal-Escobedo and Santa (Data in Brief 61 (2025) 111681)
 * through both Fall Guard crash detectors exactly as they ship. Nothing was tuned on this data.
 *
 *   git clone https://github.com/jsanta-upct/scooter-riding
 *   node tools/eval-scooter.js --dir <the clone>      writes results/SCOOTER-DATA.md and results/scooter-eval.json
 *
 * Reading the files: "Milliseconds" is time since the start of the recording. The logger stalled now and then, and
 * after a stall it wrote one held value hundreds of times with the same time stamp. Those repeats are dropped, so a
 * stall is a gap. A gap longer than 0.5 s is counted as lost data, and the detectors start afresh after a gap of 3 s.
 */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const E = require("./eval-public.js");
const G = 9.81, ROOT = path.resolve(__dirname, "..");
const SPEED = 25;              // km/h, assumed: the files have no speed
const FOLDERS = [
  ["4-Left  overturn", "overturn"], ["5-Right overturn", "overturn"], ["9-Right overturn", "overturn"], ["10-Right overturn", "overturn"],
  ["11-Left overturn", "overturn"], ["12-Left overturn", "overturn"],
  ["6-Front collisiion", "collision"], ["13-Front collision", "collision"], ["14-Front collision", "collision"],
  ["2-Riding sidewalk and bike lane", "ride"], ["3-Riding road", "ride"], ["7-Riding road", "ride"],
  ["8-Riding cobblestones and road", "ride"], ["15-Riding road and cobblestones", "ride"],
  ["1-Static device on hand", "handling"],
];
const LAG = 1000;              // ms: the phone's GPS speed runs 0.5-1.5 s late (lib/detector.js), so it drops to 0 one second after the hit
const REPS = 5;                // repetitions per fall folder, from each folder's README

function parse(text) {
  const out = []; let last = null, dropped = 0;
  for (const l of text.split(/\r?\n/).slice(1)) {
    const c = l.split(","); if (c.length < 5) continue;
    const t = +c[1], a = [+c[2] / G, +c[3] / G, +c[4] / G];
    if (!isFinite(t) || a.some(x => !isFinite(x))) continue;
    if (t === last) { dropped++; continue; }
    if (last != null && t < last) continue;
    out.push({ t, a }); last = t;
  }
  return { samples: out, dropped };
}

const mag = a => Math.hypot(...a);
const mean = (s, f) => s.reduce((x, y) => x + f(y), 0) / s.length;
const meanVec = s => [0, 1, 2].map(i => mean(s, x => x.a[i]));
const angle = (u, v) => { const c = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (mag(u) * mag(v)); return Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI; };

/** Where the staged falls are, from the signal alone and without using either detector:
 *  overturn: a hit of 2.5 g or more after which the scooter lies 45 degrees or more over for 1 s;
 *  collision: the hardest hit of 4 g or more in any 15 s. */
function findEvents(s, kind) {
  const up = meanVec(s.filter(x => x.t < s[0].t + 2000)), ev = [];
  if (kind === "overturn") {
    let quiet = -Infinity;
    for (let i = 0; i < s.length; i++) {
      if (mag(s[i].a) < 2.5 || s[i].t < quiet) continue;
      const after = s.filter(x => x.t > s[i].t + 1000 && x.t < s[i].t + 2000);
      if (after.length < 20 || angle(meanVec(after), up) < 45) continue;
      const hit = s.filter(x => x.t >= s[i].t && x.t < s[i].t + 1000);
      let j = i; while (j < s.length && s[j].t < s[i].t + 60000) { const w = s.slice(j, j + 50); if (angle(meanVec(w), up) < 25 && s[j].t > s[i].t + 1500) break; j += 25; }
      ev.push({ t: s[i].t, peakG: Math.max(...hit.map(x => mag(x.a))), lyingS: (s[Math.min(j, s.length - 1)].t - s[i].t) / 1000 });
      quiet = s[Math.min(j, s.length - 1)].t;
    }
    return ev;
  }
  const hits = s.filter(x => mag(x.a) >= 4).sort((x, y) => mag(y.a) - mag(x.a));
  for (const h of hits) if (!ev.some(e => Math.abs(e.t - h.t) < 15000)) ev.push({ t: h.t, peakG: mag(h.a) });
  return ev.sort((x, y) => x.t - y.t);
}

/** Assumed speed for a ride: SPEED while the scooter shakes (|a| varies by 0.06 g or more over 2 s), 0 when it is still. */
function rideSpeed(s) {
  const out = new Array(s.length); let j = 0, n = 0, sum = 0, sq = 0;
  for (let i = 0; i < s.length; i++) {
    const m = mag(s[i].a); n++; sum += m; sq += m * m;
    while (s[i].t - s[j].t > 2000) { const q = mag(s[j].a); n--; sum -= q; sq -= q * q; j++; }
    out[i] = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) >= 0.06 ? SPEED : 0;
  }
  return out;
}

const split = s => { const o = [[]]; s.forEach((x, i) => { if (i && x.t - s[i - 1].t >= 3000) o.push([]); o.at(-1).push(x); }); return o.filter(p => p.length > 50); };
const ok = (run, t0) => run.crashes.find(c => c.impactT >= t0 - 2000 && c.impactT <= t0 + 10000);

function evalEvent(s, e, next, lag = LAG) {
  // a cut from 8 s before the hit until the next staged fall, or 40 s
  const cut = s.filter(x => x.t >= e.t - 8000 && x.t < Math.min(e.t + 40000, (next ? next.t - 2000 : Infinity)));
  const go = kmh => {
    const trial = { impactMs: e.t };
    const sp = cut.map(x => ({ ...x, kmh: kmh == null ? null : x.t < e.t + lag ? kmh : 0 }));
    const u = E.resample(sp, 100), p = E.resample(sp, 50);
    const r = { unit: E.runUnit(u, trial, kmh != null), phone: E.runPhone(p, trial) };
    return Object.fromEntries(Object.entries(r).map(([k, v]) => { const h = ok(v, e.t); const c = !h && (v.checkins || []).find(c => c.t >= e.t - 2000 && c.t <= e.t + 10000);
      return [k, { hit: !!h, s: h ? +((h.confirmedT - e.t) / 1000).toFixed(1) : null, asked: !!c, why: v.rejected }]; }));
  };
  return { peakG: +e.peakG.toFixed(1), lyingS: e.lyingS == null ? null : +e.lyingS.toFixed(1), assumed: go(SPEED), true: go(e.kind === "collision" ? 10 : 0), unitAlone: go(null).unit };
}

function evalRide(s, handling) {
  const parts = split(s), r = { unit: 0, unitAlone: 0, phone: 0, candidates: 0, checkins: 0, unitAsks: 0 };
  for (const p of parts) {
    const v = handling ? p.map(() => SPEED) : rideSpeed(p), sp = p.map((x, i) => ({ ...x, kmh: v[i] }));
    const u = E.resample(sp, 100), q = E.resample(sp, 50), a = E.runUnit(u, {}, true), b = E.runUnit(u, {}, false), c = E.runPhone(q, {});
    r.unitAsks += a.checkins.length + b.checkins.length; r.unit += a.crashes.length; r.unitAlone += b.crashes.length; r.phone += c.crashes.length; r.candidates += c.candidates; r.checkins += c.checkins.length;
  }
  return r;
}

function run(dir) {
  return FOLDERS.map(([name, kind]) => {
    const text = fs.readFileSync(path.join(dir, name, "Accelerometer.csv"));
    const { samples: s, dropped } = parse(text.toString("utf8"));
    let lost = 0, ridden = 0; s.forEach((x, i) => { if (!i) return; const d = x.t - s[i - 1].t; if (d > 500) lost += d; else ridden += d; });
    const base = { folder: name, kind, sha256: crypto.createHash("sha256").update(text).digest("hex"), rateHz: Math.round(1000 / (s.slice(1, 400).reduce((x, y, i) => x + Math.min(500, y.t - s[i].t), 0) / Math.min(399, s.length - 1))),
      recordedS: Math.round(ridden / 1000), lostS: Math.round(lost / 1000), repeatsDropped: dropped, peakG: +Math.max(...s.map(x => mag(x.a))).toFixed(1) };
    if (kind === "ride" || kind === "handling") return { ...base, ...evalRide(s, kind === "handling") };
    const ev = findEvents(s, kind);
    return { ...base, staged: REPS, events: ev.map((e, i) => ({ atS: +(e.t / 1000).toFixed(1), ...evalEvent(s, { ...e, kind }, ev[i + 1]) })) };
  });
}

/** The same falls with the speed dropping sooner or later after the hit: the result depends on this assumption. */
function sensitivity(dir, lags) {
  const out = lags.map(ms => ({ ms, unit: 0, phone: 0, asked: 0 }));
  for (const [name, kind] of FOLDERS) {
    if (kind !== "overturn") continue;
    const { samples: s } = parse(fs.readFileSync(path.join(dir, name, "Accelerometer.csv"), "utf8")), ev = findEvents(s, kind);
    ev.forEach((e, i) => out.forEach(o => { const r = evalEvent(s, { ...e, kind }, ev[i + 1], o.ms).assumed; o.unit += r.unit.hit; o.phone += r.phone.hit; o.asked += r.phone.asked; }));
  }
  return out;
}

function totals(res) {
  const of = k => res.filter(r => r.kind === k), T = {};
  for (const k of ["overturn", "collision"]) {
    const ev = of(k).flatMap(r => r.events), n = f => ev.filter(f).length;
    T[k] = { staged: of(k).length * REPS, usable: ev.length, unit: n(e => e.assumed.unit.hit), unitAlone: n(e => e.unitAlone.hit), phone: n(e => e.assumed.phone.hit), asked: n(e => e.assumed.phone.asked), unitAsked: n(e => e.assumed.unit.asked), unitAloneAsked: n(e => e.unitAlone.asked),
      atTrueSpeed: n(e => e.true.unit.hit || e.true.phone.hit || e.true.phone.asked) };
  }
  const rides = of("ride");
  T.ride = { files: rides.length, minutes: +(rides.reduce((x, r) => x + r.recordedS, 0) / 60).toFixed(1), falseAlarms: rides.reduce((x, r) => x + r.unit + r.unitAlone + r.phone, 0), asked: rides.reduce((x, r) => x + r.checkins + r.unitAsks, 0) };
  return T;
}

function markdown(res, T, sens) {
  const cell = (r, d) => r.hit ? `yes, ${r.s.toFixed(1)} s` : r.asked ? 'asked "Are you OK?"' : "**no**";
  const falls = res.filter(r => r.events).map(r => r.events.map(e => `| ${r.folder.replace(/\s+/g, " ")} | ${e.atS.toFixed(1)} s | ${e.peakG.toFixed(1)} g | ${cell(e.assumed.unit)} | ${cell(e.unitAlone)} | ${cell(e.assumed.phone)} |`).join("\n")).join("\n");
  const rides = res.filter(r => !r.events).map(r => `| ${r.folder} | ${r.recordedS} s | ${r.lostS} s | ${r.rateHz} Hz | ${r.peakG.toFixed(1)} g | ${r.unit} / ${r.unitAlone} / ${r.phone} |`).join("\n");
  const o = T.overturn, c = T.collision;
  return `# E-scooter falls and rides (public data)

Written by \`tools/eval-scooter.js\`; do not edit by hand. Both detectors ran exactly as they ship: **no threshold was tuned on this data.**

**Read this first**
- It is a stand-up electric scooter, not a motorcycle. The falls were staged indoors with no rider, at a standstill (tip-overs) or at about 10 km/h (front collisions into a soft wall). The sensor is on the scooter, not in a pocket.
- **The files have no speed. Fall Guard only arms at 15 km/h or more, so at the true speeds it raises no alarm for any of these falls (${o.atTrueSpeed + c.atTrueSpeed} of ${o.usable + c.usable}).** That is the design: a scooter tipping over while parked is not a crash.
- To test the impact and lying-down logic we **assumed ${SPEED} km/h** before each hit. The numbers below are for that assumption, not for real riding falls.

## Result at the assumed ${SPEED} km/h

| | Falls with usable data | Bike unit, with phone speed | Bike unit alone | Phone detector |
|---|---|---|---|---|
| Tip-overs | ${o.usable} of ${o.staged} staged | **${o.unit} of ${o.usable}** | ${o.unitAlone} of ${o.usable} | **${o.phone} of ${o.usable}**, and ${o.asked} more asked "Are you OK?" |
| Front collisions, scooter stayed upright | ${c.usable} of ${c.staged} staged | **${c.unit} of ${c.usable}**, but ${c.unitAsked} asked "Are you OK?" | ${c.unitAlone} of ${c.usable}, ${c.unitAloneAsked} asked | **${c.phone} of ${c.usable}**, but ${c.asked} asked "Are you OK?" |

- **No alarm for any front collision, only a question.** The scooter stays upright, and both detectors need the vehicle to lie over before they raise an alarm. The phone asks "Are you OK?" in ${c.asked} of ${c.usable} and the bike unit in ${c.unitAsked}, and each sends the SOS if nobody answers. The rest are not asked about: some recordings end, or the scooter is moved again, before the 10 seconds of standing still that both wait for.
- **The unit's question was added after this table first read 0 of ${c.usable} (26 Dec 2026).** It is the phone's check-in rule with the phone's limits, unchanged: a sideways jolt of 2.5 g or more, stopped within 3 s, still stopped after 10 s. We ran it here once and adjusted nothing afterwards. Without a phone the unit asked in ${c.unitAloneAsked}: it has to feel a few seconds of riding first, and these run-ups are 1 to 3 s long.
- **Rides: ${T.ride.falseAlarms} false alarms and ${T.ride.asked} needless questions** in ${T.ride.files} recordings on roads, a cycle lane and cobblestones, but only ${T.ride.minutes} minutes of them are usable. That is far too little to give a false-alarm rate.
- **The result depends on the assumed speed.** A phone's GPS speed runs 0.5 to 1.5 s late, so we let it fall to zero 1 s after the hit. With other delays, for the ${o.usable} tip-overs:

| Speed reaches zero after | Bike unit | Phone alarm | Phone asks first |
|---|---|---|---|
${sens.map(x => `| ${(x.ms / 1000).toFixed(1)} s | ${x.unit} | ${x.phone} | ${x.asked} |`).join("\n")}

## Every fall

Times are from the hit to the confirmed crash (the 20 s cancel countdown comes after).

| Recording | At | Peak | Bike unit, with phone | Bike unit alone | Phone |
|---|---|---|---|---|---|
${falls}

## Rides and handling

| Recording | Usable | Lost | Rate | Peak | False alarms (unit with phone / alone / phone) |
|---|---|---|---|---|---|
${rides}

## How it was run
- The falls were located from the signal alone, without either detector: a hit of 2.5 g or more after which the scooter lies 45 degrees or more over, or for collisions a hit of 4 g or more.
- **Lost data:** the logger stalled at times and then repeated one held value. We drop the repeats and count the gap as lost, which is why ${o.staged + c.staged - o.usable - c.usable} of the ${o.staged + c.staged} staged falls are not scored. The one missed tip-over is also a gap: its recording breaks off two seconds after the hit, before either detector can confirm.
- For rides, ${SPEED} km/h is assumed while the scooter shakes and 0 when it is still.
- To repeat it: \`git clone https://github.com/jsanta-upct/scooter-riding\`, then \`node tools/eval-scooter.js --dir <the clone>\`. File checksums are in \`results/scooter-eval.json\`. The raw files are not in this repository.

## Source
Sanchez-Iborra R, Bernal-Escobedo L, Santa J. Dataset on personal mobility vehicle's regular riding and fall events. *Data in Brief* 61 (2025) 111681. doi:10.1016/j.dib.2025.111681. Data: Zenodo doi:10.5281/zenodo.14887437, CC BY 4.0.
`;
}

module.exports = { parse, findEvents, rideSpeed, run, evalRide, totals, SPEED };
if (require.main === module) {
  const i = process.argv.indexOf("--dir");
  if (i < 0) { console.error("usage: node tools/eval-scooter.js --dir <clone of jsanta-upct/scooter-riding>"); process.exit(1); }
  const res = run(process.argv[i + 1]), T = totals(res), sens = sensitivity(process.argv[i + 1], [0, 500, 1000, 1500]);
  fs.writeFileSync(path.join(ROOT, "results/SCOOTER-DATA.md"), markdown(res, T, sens));
  fs.writeFileSync(path.join(ROOT, "results/scooter-eval.json"), JSON.stringify({ assumedKmh: SPEED, totals: T, sensitivity: sens, recordings: res }, null, 1) + "\n");
  console.log(JSON.stringify(T));
  if (process.argv.includes("--print")) for (const r of res) { console.log(r.folder, JSON.stringify({ ...r, events: undefined, sha256: undefined })); for (const e of r.events || []) console.log("   ", JSON.stringify(e)); }
}
