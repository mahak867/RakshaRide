// Tuning round 3 (19 Dec 2026): drop guard on the impact route, stationary route, braking guard. Synthetic traces.
const test = require("node:test"), assert = require("node:assert");
const ST = require("../lib/stress-traces.js"), D = require("../lib/detector.js");
function first(name, v, run, opts) {
  const { samples } = ST.generate(name, { speedKmh: v, seed: ST.seedFor(name, v, 20000 + run) });
  const d = new D.CrashDetector(opts); let crash = null, checkin = null;
  for (const s of samples) { const e = d.push(s); if (e && e.type === "crash" && !crash) crash = e; if (e && e.type === "checkin" && !checkin) checkin = e; }
  return { crash, checkin };
}
test("a phone falling out of its holder gets a check-in, not the crash countdown", () => {
  let crashes = 0, checkins = 0;
  for (let i = 0; i < 10; i++) { const r = first("drop_on_road", 40, i); if (r.crash) crashes++; else if (r.checkin) checkins++; }
  assert.ok(crashes <= 1, `${crashes}/10 crash alerts`); assert.ok(checkins >= 5, `${checkins}/10 check-ins`);
});
test("rear-ended while standing at a signal gets an \"Are you OK?\" check-in (stationary route)", () => {
  let n = 0;
  for (let i = 0; i < 10; i++) { const r = first("hit_at_signal", 40, i); if (!r.crash && r.checkin && r.checkin.route === "stationary") n++; }
  assert.ok(n >= 8, `${n}/10 caught`);
});
test("a stationary hit never starts the crash countdown on its own", () => {
  for (let i = 0; i < 5; i++) assert.strictEqual(first("hit_at_signal", 40, i).crash, null);
});
test("slides and high-side crashes are still crash alerts with the new guards on", () => {
  for (const c of ["low_side_slide", "high_side"]) { let n = 0; for (let i = 0; i < 10; i++) if (first(c, 40, i).crash) n++; assert.ok(n >= 9, `${c}: ${n}/10`); }
});
