// Crash unit logic: expected behaviour (JS port) and C++ / JS parity (hardware/crash-unit/crash_logic.h).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync, spawnSync } = require("child_process");
const U = require("../lib/unit-sim.js");

const msgs = lines => lines.filter(l => !/ (H,|BUZZ )/.test(l)).map(l => l.split(" ").slice(1).join(" "));

const down = require("./fixtures/bike-down.js");
const SCENARIOS = {
  crash_phone_takes_over: ["crash", { reply: { C: "A" } }],
  pothole: ["pothole", { rideOn: true }],
  pothole_then_stopped: ["pothole", { after: 12000 }],
  pothole_then_stopped_no_answer: ["pothole", { after: 70000, phoneUntil: 9000 }],
  dropped_while_parked: ["drop", {}],
  hard_brake: ["brake", {}],
  crash_phone_broken: ["crash", { phoneUntil: 4500, noise: 3, after: 25000 }],
  crash_rider_cancels: ["crash", { buttonAt: 8000 }],
  crash_no_phone_ever: ["crash", { phone: false, noise: 3 }],
  parked_knock_no_phone: ["drop", { phone: false }],
};

test("crash with the phone connected: unit confirms, phone takes over, no SOS from the unit", () => {
  const out = U.runScenario(U.scenario(...SCENARIOS.crash_phone_takes_over));
  const m = msgs(out);
  assert.match(m[0], /^K,6\d$/);
  assert.match(m[1], /^C,6\d,\d+,55$/, "reports the speed before the crash");
  assert.ok(!out.some(l => / (F,|SOS)/.test(l)), "phone handled it");
});

test("pothole and hard braking are not crashes", () => {
  assert.deepStrictEqual(msgs(U.runScenario(U.scenario(...SCENARIOS.pothole))), ["K,63", "X,kept_moving"], "rode on");
  assert.ok(!msgs(U.runScenario(U.scenario("pothole", { after: 70000 }))).some(m => /^C/.test(m)), "stopped after it: never a crash");
  assert.deepStrictEqual(msgs(U.runScenario(U.scenario(...SCENARIOS.hard_brake))), []);
});

// The ask-first route, for a rider thrown off a bike that stays upright (same rule and limits as the phone's check-in route).
test("a hard hit, then stopped and still upright: the unit asks, it does not alarm", () => {
  const m = msgs(U.runScenario(U.scenario(...SCENARIOS.pothole_then_stopped)));
  assert.deepStrictEqual(m, ["K,63", "X,upright", "Q,63,55"]);
  assert.ok(!msgs(U.runScenario(U.scenario("pothole", { after: 12000, phone: false }))).some(x => /^Q/.test(x)), "never ridden as far as the unit knows: no question");
});

test("asked and nobody answers: beeps for 45 s, then the unit sends the SOS; the button or riding off again stops it", () => {
  const out = U.runScenario(U.scenario("pothole", { after: 70000, phoneUntil: 9000 }));
  const q = out.find(l => / Q,/.test(l)), sos = out.find(l => / SOS /.test(l));
  assert.ok(q && sos, out.filter(l => !/BUZZ|H,/.test(l)).join("\n"));
  const wait = +sos.split(" ")[0] - +q.split(" ")[0];
  assert.ok(wait >= 45000 && wait <= 45040, `45 s to answer, got ${wait}`);
  assert.match(sos, / serious/);
  const sent = [], u = new U.CrashUnit(x => { if (!x.startsWith("H")) sent.push(x); });
  const ride = (from, s, kmh, hit) => { for (let t = from; t < from + s * 1000; t += 10) { if (t % 1000 === 0) u.onPhoneMessage(t, `S,${kmh},20.3,85.8,1765000000`); u.step(t, hit && t < from + 60 ? 3.5 : 0, 1 + (kmh ? 0.3 * Math.sin(t) : 0), 0, false); } return from + s * 1000; };
  let t = ride(1000, 12, 40); t = ride(t, 1, 40, true); t = ride(t, 12, 0);
  assert.match(sent.at(-1), /^Q,3\d,40$/); assert.strictEqual(u.asking, true);
  ride(t, 3, 30);
  assert.strictEqual(sent.at(-1), "X,rode_on");
});

test("a knock while parked is rejected once, not once per sample", () => {
  assert.deepStrictEqual(msgs(U.runScenario(U.scenario(...SCENARIOS.dropped_while_parked))), ["X,not_moving"]);
  assert.deepStrictEqual(msgs(U.runScenario(U.scenario(...SCENARIOS.parked_knock_no_phone))), ["X,not_moving"], "no phone and no vibration: not riding");
});

test("phone broken in the crash: siren after 15 s and the unit sends the SOS with the last location", () => {
  const out = U.runScenario(U.scenario(...SCENARIOS.crash_phone_broken));
  const c = out.find(l => / C,/.test(l)), sos = out.find(l => / SOS /.test(l));
  assert.ok(c && sos, out.filter(l => !/BUZZ|H,/.test(l)).join("\n"));
  const wait = +sos.split(" ")[0] - +c.split(" ")[0];
  assert.ok(wait >= 15000 && wait <= 15040, `15 s for the rider to cancel, got ${wait}`);
  assert.match(sos, /SOS 20\.29970,85\.86260 serious/);
  assert.ok(out.some(l => / F,20\.29970,85\.86260/.test(l)));
});

test("the rider can cancel with the button", () => {
  const m = msgs(U.runScenario(U.scenario(...SCENARIOS.crash_rider_cancels)));
  assert.deepStrictEqual(m.slice(-1), ["X,cancelled"]);
  assert.ok(!m.some(x => x.startsWith("F,")));
});

test("messages fit one 20-byte BLE packet", () => {
  for (const [kind, o] of Object.values(SCENARIOS))
    for (const l of U.runScenario(U.scenario(kind, o))) {
      const msg = l.split(" ")[1];
      if (!/^(BUZZ|SOS)$/.test(msg)) assert.ok(msg.length <= 20, msg);
    }
});

// ---- C++ parity: same scenarios, compiled firmware logic, identical output ----
const gxx = spawnSync("g++", ["--version"]).status === 0;
test("C++ firmware logic and the JS port print the same thing", { skip: !gxx && "g++ not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-unit-")), bin = path.join(dir, "replay");
  execFileSync("g++", ["-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-I", path.join(__dirname, "../hardware/crash-unit"),
    path.join(__dirname, "../hardware/test/replay.cpp"), "-o", bin]);
  const same = (sc, name) => assert.deepStrictEqual(U.runScenario(sc), execFileSync(bin, { input: sc }).toString().trim().split(/\r?\n/).filter(Boolean), name);
  for (const kind of ["slide", "parkedTip", "pickedUp", "corner", "loose"]) for (const mount of ["upright", "side", "inverted"]) for (const phone of [true, false])
    same(down[kind]({ mount, phone }), `bike-down ${kind} ${mount} phone=${phone}`);
  for (let run = 0; run < 3; run++)
    for (const [name, [kind, o]] of Object.entries(SCENARIOS)) {
      const sc = U.scenario(kind, o);
      const cc = execFileSync(bin, { input: sc }).toString().trim().split(/\r?\n/).filter(Boolean);
      assert.deepStrictEqual(U.runScenario(sc), cc, `${name} (run ${run})`);
    }
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- Bike-down route: low-side slides without a 4 g hit ----
test("bike-down route: a slide without a 4 g hit alerts, whichever way the unit is mounted, with or without the phone", () => {
  for (const mount of ["upright", "side", "inverted"]) for (const phone of [true, false]) {
    const m = msgs(U.runScenario(down.slide({ mount, phone })));
    assert.strictEqual(m.filter(x => x.startsWith("C,")).length, 1, `${mount} phone=${phone}: ${m}`);
    assert.ok(+m.find(x => x.startsWith("C,")).split(",")[1] < 40, "no 4 g hit in this trace");
  }
});
test("bike-down route stays quiet: parked bike tips over, bike is picked up, unit works loose, deep lean in a corner", () => {
  for (const phone of [true, false]) {
    assert.deepStrictEqual(msgs(U.runScenario(down.parkedTip({ phone }))).filter(x => x[0] === "C"), [], `parked tip, phone=${phone}`);
    assert.deepStrictEqual(msgs(U.runScenario(down.pickedUp({ phone }))).filter(x => x[0] === "C"), [], `picked up, phone=${phone}`);
    assert.deepStrictEqual(msgs(U.runScenario(down.corner({ phone }))).filter(x => x[0] === "C"), [], `corner, phone=${phone}`);
    assert.deepStrictEqual(msgs(U.runScenario(down.loose({ phone }))).filter(x => x[0] === "C"), [], `unit loose, phone=${phone}`);
  }
});
