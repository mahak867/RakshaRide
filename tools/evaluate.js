// Evaluation on synthetic data. Writes results/RESULTS.md and results/results.json.
// Run: node tools/evaluate.js   (about 20 s, no dependencies)
// Everything here is SYNTHETIC: generated sensor traces and generated depth maps, not real rides or real roads.
const fs = require("fs"), path = require("path");
const D = require("../lib/detector.js"), U = require("../lib/unit-sim.js"), S = require("../lib/scan.js"), T = require("../lib/triage.js");

const N = 40, SPEEDS = [20, 30, 45, 60, 80], KINDS = ["crash", "pothole", "drop", "brake"];
const pct = (a, b) => b ? `${(100 * a / b).toFixed(1)}%` : "–";
const res = { generated: new Date().toISOString(), note: "synthetic data only", phone: {}, unit: {}, scan: {} };

// ---- 1. phone detector (lib/detector.js) ----
// Each trace goes through the detector as shipped (with its lean and check-in routes) and through the original two
// stages (routes off), so the table shows before and after on the same traces.
res.phoneBefore = {};
for (const kind of KINDS) {
  let crash = 0, total = 0, lat = [], before = 0, checkins = 0, routes = {};
  for (const v of SPEEDS) for (let i = 0; i < N; i++) {
    const det = new D.CrashDetector(), old = new D.CrashDetector({ leanRoute: false, checkinRoute: false }), tr = D.syntheticTrace(kind, { speedKmh: v });
    const impactT = (tr.find(s => Math.hypot(s.ax, s.ay, s.az) > 30) || {}).t;
    let hit = null, hitOld = false, ck = false;
    for (const s of tr) {
      const e = det.push(s); if (e && e.type === "crash" && !hit) { hit = s.t; routes[e.route] = (routes[e.route] || 0) + 1; } if (e && e.type === "checkin") ck = true;
      const o = old.push(s); if (o && o.type === "crash") hitOld = true;
    }
    total++; if (hit != null) { crash++; if (impactT != null) lat.push(hit - impactT); }
    if (hitOld) before++; if (ck && hit == null) checkins++;
  }
  res.phone[kind] = { runs: total, crashes: crash, rate: crash / total, checkins, routes, latencyMs: lat.length ? Math.round(lat.reduce((a, b) => a + b) / lat.length) : null };
  res.phoneBefore[kind] = { runs: total, crashes: before, rate: before / total };
}

// ---- 2. crash unit (lib/unit-sim.js = hardware/crash-unit/crash_logic.h) ----
const unitCases = {
  crash: ["crash", {}], pothole: ["pothole", {}], "knock while parked": ["drop", {}], "hard brake": ["brake", {}],
  "crash, phone broken": ["crash", { phoneUntil: 4500, noise: 3, after: 25000 }],
};
for (const [name, [kind, o]] of Object.entries(unitCases)) {
  let crash = 0, sos = 0, total = 0, lat = [];
  for (const v of SPEEDS) for (let i = 0; i < N; i++) {
    const out = U.runScenario(U.scenario(kind, { ...o, speedKmh: v }));
    const k = out.find(l => / K,/.test(l)), c = out.find(l => / C,/.test(l));
    total++; if (c) { crash++; if (k) lat.push(+c.split(" ")[0] - +k.split(" ")[0]); }
    if (out.some(l => / SOS /.test(l))) sos++;
  }
  res.unit[name] = { runs: total, crashes: crash, rate: crash / total, unitSos: sos, latencyMs: lat.length ? Math.round(lat.reduce((a, b) => a + b) / lat.length) : null };
}

// ---- 3. pothole depth (lib/scan.js) ----
function scanErr({ depths = [3, 4.5, 6, 8, 10, 12], noise = 0, pitch = 45, assumedH = 1.3, trueH = 1.3, runs = 6 } = {}) {
  const errs = []; let missed = 0;
  for (const d of depths) for (let i = 0; i < runs; i++) {
    const truthCam = S.camera({ W: 160, H: 120, heightM: trueH, pitchDeg: pitch, vfovDeg: 60 });
    const usedCam = S.camera({ W: 160, H: 120, heightM: assumedH, pitchDeg: pitch, vfovDeg: 60 });
    const disp = S.syntheticDisparity(truthCam, { depthCm: d, cz: 1.4 + 0.1 * i, noise, s: 1 + 3 * Math.random(), t: Math.random() * 0.3 });
    const r = S.analyze(disp, usedCam);
    if (!r.best) { missed++; continue; }
    errs.push(Math.abs(r.best.maxDepthCm - d));
  }
  const mae = errs.length ? errs.reduce((a, b) => a + b) / errs.length : null;
  return { cases: depths.length * runs, missed, maeCm: mae && +mae.toFixed(2), maxErrCm: errs.length ? +Math.max(...errs).toFixed(2) : null };
}
res.scan = {
  "ideal (model noise 0, height known)": scanErr(),
  "model noise 0.002": scanErr({ noise: 0.002 }),
  "model noise 0.005": scanErr({ noise: 0.005 }),
  "phone held 10 cm lower than assumed": scanErr({ trueH: 1.2 }),
  "phone held 20 cm higher than assumed": scanErr({ trueH: 1.5 }),
  "steep tilt (60°)": scanErr({ pitch: 60 }),
  "shallow tilt (35°)": scanErr({ pitch: 35 }),
};
let flatFalse = 0; for (let i = 0; i < 30; i++) if (S.analyze(S.syntheticDisparity(S.camera({ W: 160, H: 120 }), { depthCm: 0, noise: 0.002 }), S.camera({ W: 160, H: 120 })).best) flatFalse++;
res.scan.flatRoadFalsePotholes = `${flatFalse}/30`;

// ---- 4. SMS fallback size ----
const sms = T.encodeSms({ lat: 20.29971, lon: 85.86262, t: Date.now(), severity: "critical", blood: "B+", riderId: "a1b2c3d4" });
res.smsChars = sms.length;

// ---- write ----
const dir = path.join(__dirname, "../results"); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(res, null, 2));
const row2 = (name, k, expect) => { const a = res.phone[k], b = res.phoneBefore[k]; return `| ${name} | ${a.runs} | ${b.crashes} (${pct(b.crashes, b.runs)}) | ${a.crashes} (${pct(a.crashes, a.runs)}) | ${a.checkins} | ${expect} |${a.latencyMs != null ? ` ${(a.latencyMs / 1000).toFixed(1)} s` : " –"} |`; };
const row = (name, r, expect) => `| ${name} | ${r.runs} | ${r.crashes} (${pct(r.crashes, r.runs)}) | ${expect} |${r.latencyMs != null ? ` ${(r.latencyMs / 1000).toFixed(1)} s` : " –"} |`;
const md = `# Results: synthetic tests, and the real data so far

Generated by \`node tools/evaluate.js\` on ${res.generated.slice(0, 10)}. **Sections 1 to 5 are on synthetic data**: generated accelerometer traces (\`syntheticTrace\` in \`lib/detector.js\`) and generated depth maps (\`syntheticDisparity\` in \`lib/scan.js\`). They show that the logic does what it is designed to do. They say **nothing about real rides, real roads, night or rain**. Real data is reported only in its own section, next, and never mixed into the synthetic tables. See also "What we have not measured" below.

## 1. Phone crash detector (\`lib/detector.js\`, synthetic traces)
${N} random traces at each of ${SPEEDS.join(", ")} km/h per case. Each trace goes through the detector twice: **before** is the original two stages (impact, then still and tilted), **after** is the detector as shipped since 17 Dec 2026, which adds a lean route (lean, then still; no 4 g hit needed) and a check-in route ("Are you OK?" after a sideways jolt and a stop with no fall; not an alert unless unanswered). See [STRESS.md](STRESS.md) for what the routes change on the hard cases, including the false alarms they add.

| Case | Runs | Before: flagged as crash | After: flagged as crash | After: check-in prompts | Should be | Impact → confirmed (after) |
|---|---|---|---|---|---|---|
${row2("Crash (fall, bike on its side, still)", "crash", "all")}
${row2("Pothole hit (upright, keeps going)", "pothole", "none")}
${row2("Phone dropped while parked", "drop", "none")}
${row2("Hard braking", "brake", "none")}

False alarms on the ${3 * N * SPEEDS.length} pothole, dropped-phone and hard-braking traces: ${["pothole", "drop", "brake"].map(k => res.phoneBefore[k].crashes).reduce((a, b) => a + b, 0)} before, ${["pothole", "drop", "brake"].map(k => res.phone[k].crashes).reduce((a, b) => a + b, 0)} after, plus ${["pothole", "drop", "brake"].map(k => res.phone[k].checkins).reduce((a, b) => a + b, 0)} check-in prompts after. Every crash was confirmed by the original impact route${res.phone.crash.routes.lean ? `, except ${res.phone.crash.routes.lean} by the lean route` : ""}. The pothole traces end 6 s after the hit, so they cannot show the check-in route's one real cost: a rider who hits something hard sideways and then stops for more than 10 s is asked "Are you OK?".

After confirmation the rider has a 20 s "I'm OK" countdown, so crash → hospital alert ≈ ${((res.phone.crash.latencyMs || 0) / 1000 + 20).toFixed(0)} s plus network time.

Hard cases (low-side slides, long tumbles, rear-end hits, a phone dropped on the road or loose in a bag), where the original two stages miss crashes and raise false alarms, and what the extra routes change there, more false alarms from a loose phone included: [STRESS.md](STRESS.md) (\`node tools/stress-test.js\`). The routes were designed while looking at those same synthetic traces, so their numbers there show that the logic works, not real-world accuracy; a held-out test on public data (Boubezoul et al. 2019, Bike&Safe; both CC BY 4.0 as stated on their pages) is still to do.

## 2. ESP32 crash unit logic (\`crash_logic.h\`, run through its JS port; synthetic scenarios)
The crash unit has the original two stages plus, since 26 Dec 2026, a bike-down route for slides without a 4 g hit (hard cases: [UNIT-STRESS.md](UNIT-STRESS.md); real motorcycle falls: [PUBLIC-DATA.md](PUBLIC-DATA.md)). The check-in route of the phone detector has not been ported to \`crash_logic.h\`.
| Case | Runs | Flagged as crash | Should be | Impact → confirmed |
|---|---|---|---|---|
${Object.entries(res.unit).map(([k, r]) => row(k, r, /pothole|parked|brake/.test(k) ? "none" : "all")).join("\n")}

With the phone broken, the unit sent the SOS itself in ${res.unit["crash, phone broken"].unitSos}/${res.unit["crash, phone broken"].runs} runs, 15 s after confirming the crash. \`npm test\` also checks that the compiled C++ gives exactly the same output as the JS port.

## 3. Pothole depth from the camera (\`lib/scan.js\`)
6 depths (3–12 cm) × 6 positions each. "Model noise" is random error added to the depth model output, relative to its range.

| Condition | Cases | Missed | Mean abs. depth error | Worst |
|---|---|---|---|---|
${Object.entries(res.scan).filter(([, v]) => typeof v === "object").map(([k, v]) => `| ${k} | ${v.cases} | ${v.missed} | ${v.maeCm ?? "–"} cm | ${v.maxErrCm ?? "–"} cm |`).join("\n")}

A flat road with model noise 0.002 produced a false pothole in ${res.scan.flatRoadFalsePotholes} runs. The biggest error source is the **holding height**: the scale of every centimetre comes from it. That is why the app asks for it and defaults to chest height (1.3 m).

## 4. Offline SMS
The compact SOS code is ${res.smsChars} characters (limit 160): \`${sms}\`.

## What we have not measured (and will before a pilot)
- **Real rides:** no labelled real crashes exist for us to test on. Next we will record normal rides, potholes, speed breakers and phone drops on Bhubaneswar roads, to count false alarms per 100 km, and use stunt-dummy or bench tests for falls. The literature on phone-based crash detection reports false-alarm problems in the field, which is why we use the two-stage check and the 20 s countdown.
- **Night and rain:** the crash detector does not use the camera, so light does not matter. Rain changes how bikes fall (more low-speed slides), and that is untested. The pothole scan needs daylight. At night or with water in the pothole the depth model is unreliable, and the app says so.
- **Rural roads:** the SMS fallback is built for no-data zones but has not been tested on a live SMS gateway. The ETA uses straight-line distance × 1.35, which underestimates on winding rural roads. OSRM routing is the next step.
- **Hardware:** the ESP32 firmware compiles for cores 3.3.10 and 4.0.0 but has not been run on a board yet.
- **Road bumps on real roads:** section 5 is simulated rides only, with thresholds tuned on the same model. Recorded rides with pothole and speed-breaker labels (card 06, \`node tools/replay-rides.js\`) are needed to measure real precision and recall, and severity needs depth measurements of the defects that were felt.
`;
// Section 5 (road bumps) is written by tools/eval-bump.js: keep it when this file is regenerated.
let bumpSection = "";
try { const old = fs.readFileSync(path.join(dir, "RESULTS.md"), "utf8"), a = old.indexOf("## 5. Road bumps"), b = old.indexOf("## What we have not measured"); if (a >= 0 && b > a) bumpSection = old.slice(a, b); } catch {}
fs.writeFileSync(path.join(dir, "RESULTS.md"), bumpSection ? md.replace("## What we have not measured", bumpSection + "## What we have not measured") : md);
// The "Real data" section is written by tools/real-data-summary.js from real files only: rebuild it in place.
require("./real-data-summary.js").update(dir);
console.log(md);
