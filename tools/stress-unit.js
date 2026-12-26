#!/usr/bin/env node
/* The crash unit's logic (lib/unit-sim.js = hardware/crash-unit/crash_logic.h) on the SYNTHETIC hard cases of
 * lib/stress-traces.js, with its bike-down and ask-first routes off (before) and on (as shipped). The traces were written before the
 * route and are generated, not recorded. Cases about a phone that is loose, laid flat or falls out of its holder are left out: the
 * unit is bolted to the frame. Traces are 50 Hz and are interpolated to the unit's 100 Hz.
 * Run: node tools/stress-unit.js [--runs 100]    Writes results/UNIT-STRESS.md. Seeded: the numbers repeat exactly. */
const fs = require("fs"), path = require("path");
const U = require("../lib/unit-sim.js"), ST = require("../lib/stress-traces.js");
const G = 9.81, SPEEDS = [20, 40, 60], PHONE_ONLY = ["loose_bag", "drop_on_road", "side_stand"];

function runUnit(samples, { phone, downRoute }) {
  let now = 0, crash = null, asked = false, nextS = 0;
  const u = new U.CrashUnit(m => { if (m.startsWith("C,") && !crash) crash = { t: now }; if (m.startsWith("Q,")) asked = true; }, { downRoute, askRoute: downRoute });
  const push = (t, a, speed) => {
    now = Math.round(t);
    if (phone && speed != null && now >= nextS) { u.onPhoneMessage(now, `S,${Math.round(speed * 3.6)},0,0,0`); nextS = now + 1000; }
    u.step(now, a[0] / G, a[1] / G, a[2] / G, false);
  };
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i], p = samples[i - 1];
    if (p && s.t - p.t > 15) push((p.t + s.t) / 2, [(p.ax + s.ax) / 2, (p.ay + s.ay) / 2, (p.az + s.az) / 2], p.speed);
    push(s.t, [s.ax, s.ay, s.az], s.speed);
  }
  return { crash: !!crash, asked: asked && !crash };
}

function runCase(name, runs) {
  const r = { name, title: ST.CASES[name].title, expect: ST.CASES[name].expect, runs: 0, phone: [0, 0], alone: [0, 0], asked: [0, 0] };
  for (const v of SPEEDS) for (let i = 0; i < runs; i++) {
    const { samples } = ST.generate(name, { speedKmh: v, seed: ST.seedFor(name, v, i) });
    r.runs++;
    for (const d of [0, 1]) { const p = runUnit(samples, { phone: true, downRoute: !!d }), a = runUnit(samples, { phone: false, downRoute: !!d }); r.phone[d] += p.crash; r.alone[d] += a.crash; if (d) { r.asked[0] += p.asked; r.asked[1] += a.asked; } }
  }
  return r;
}

function markdown(rows) {
  const c = (n, r) => `${n} (${(100 * n / r.runs).toFixed(0)}%)`, sum = (exp, k, d) => rows.filter(r => (r.expect === "all") === exp).reduce((a, r) => a + r[k][d], 0);
  const tot = exp => rows.filter(r => (r.expect === "all") === exp).reduce((a, r) => a + r.runs, 0);
  return `# Crash unit on hard cases (SYNTHETIC)

Written by \`node tools/stress-unit.js\`. Generated traces, not recordings. "Before" is the unit's original rule (a 4 g hit, then tilted and still). "After" adds the bike-down route: the bike was riding, went 60° over or more, and lies still. The traces were written before that route. Real motorcycle falls are in [PUBLIC-DATA.md](PUBLIC-DATA.md).

| Case | Should alert? | Runs | With phone speed: before | after | Unit alone: before | after | Asks "Are you OK?": with phone | alone |
|---|---|---|---|---|---|---|---|---|
${rows.map(r => `| ${r.title} | ${r.expect === "all" ? "yes" : "no"} | ${r.runs} | ${c(r.phone[0], r)} | ${c(r.phone[1], r)} | ${c(r.alone[0], r)} | ${c(r.alone[1], r)} | ${c(r.asked[0], r)} | ${c(r.asked[1], r)} |`).join("\n")}

- **Crashes caught:** with phone speed ${sum(true, "phone", 0)} before and ${sum(true, "phone", 1)} after, of ${tot(true)}; unit alone ${sum(true, "alone", 0)} and ${sum(true, "alone", 1)}.
- **False alarms:** with phone speed ${sum(false, "phone", 0)} before and ${sum(false, "phone", 1)} after, in ${tot(false)} runs; unit alone ${sum(false, "alone", 0)} and ${sum(false, "alone", 1)}.
- **Questions** ("Are you OK?", 45 s to answer, then the SOS; a hard sideways hit, then stopped and still upright): with phone speed ${sum(true, "asked", 0)} more crash runs and ${sum(false, "asked", 0)} no-crash runs; unit alone ${sum(true, "asked", 1)} and ${sum(false, "asked", 1)}.
- Left out because the unit is bolted to the frame: ${PHONE_ONLY.filter(n => ST.CASES[n]).map(n => ST.CASES[n].title.toLowerCase()).join("; ")}.
`;
}

if (require.main === module) {
  const i = process.argv.indexOf("--runs"), runs = i > 0 ? +process.argv[i + 1] : 100;
  const rows = ST.NAMES.filter(n => !PHONE_ONLY.includes(n)).map(n => runCase(n, runs)), md = markdown(rows);
  if (runs === 100) fs.writeFileSync(path.join(__dirname, "../results/UNIT-STRESS.md"), md);
  console.log(md);
}
module.exports = { runUnit, runCase, markdown };
