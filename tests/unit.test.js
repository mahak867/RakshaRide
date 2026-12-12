// Crash unit logic: expected behaviour (JS port) and C++ / JS parity (hardware/crash-unit/crash_logic.h).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync, spawnSync } = require("child_process");
const U = require("../lib/unit-sim.js");

const msgs = lines => lines.filter(l => !/ (H,|BUZZ )/.test(l)).map(l => l.split(" ").slice(1).join(" "));

const SCENARIOS = {
  crash_phone_takes_over: ["crash", { reply: { C: "A" } }],
  pothole: ["pothole", {}],
  dropped_while_parked: ["drop", {}],
  hard_brake: ["brake", {}],
  crash_phone_broken: ["crash", { phoneUntil: 4500, noise: 3, after: 25000 }],
  crash_rider_cancels: ["crash", { buttonAt: 8000 }],
  crash_no_phone_ever: ["crash", { phone: false, noise: 3 }],
  parked_knock_no_phone: ["drop", { phone: false }],
};
// Road bumps with the unit bolted to the frame (SYNTHETIC rides from lib/bump.js, 100 Hz like the firmware)
const ROAD = {
  road_pothole_30: ["pothole", { speedKmh: 30, seed: 1 }],
  road_pothole_45: ["pothole", { speedKmh: 45, seed: 2 }],
  road_deep_pothole_20: ["pothole", { speedKmh: 20, seed: 3 }],   // over 4 g: goes through the crash check first
  road_speed_breaker_30: ["speed_breaker", { speedKmh: 30, seed: 1 }],
  road_speed_breaker_45: ["speed_breaker", { speedKmh: 45, seed: 2 }],
  road_rough_patch: ["rough_patch", { speedKmh: 30, seed: 2 }],
  road_smooth: ["smooth", { speedKmh: 50, seed: 1 }],
  road_joint: ["joint", { speedKmh: 45, seed: 1 }],
  road_hard_brake: ["brake", { speedKmh: 45, seed: 1 }],
  road_swerve: ["swerve", { speedKmh: 40, seed: 1 }],
  road_pothole_no_phone: ["pothole", { speedKmh: 30, seed: 1, phone: false }],
};
const road = name => U.runScenario(U.roadScenario(...ROAD[name]));

test("crash with the phone connected: unit confirms, phone takes over, no SOS from the unit", () => {
  const out = U.runScenario(U.scenario(...SCENARIOS.crash_phone_takes_over));
  const m = msgs(out);
  assert.match(m[0], /^K,6\d$/);
  assert.match(m[1], /^C,6\d,\d+,55$/, "reports the speed before the crash");
  assert.ok(!out.some(l => / (F,|SOS)/.test(l)), "phone handled it");
});

test("pothole and hard braking are not crashes", () => {
  const m = msgs(U.runScenario(U.scenario(...SCENARIOS.pothole)));
  assert.deepStrictEqual(m.filter(x => x[0] !== "P"), ["K,63", "X,upright"]);
  assert.match(m[2], /^P,p,\d+,\d+$/, "once the crash check says it was not a crash, the jolt is reported as a pothole");
  assert.deepStrictEqual(msgs(U.runScenario(U.scenario(...SCENARIOS.hard_brake))), []);
});

test("road bumps on the frame: potholes and speed breakers are reported with kind, peak g and speed", () => {
  for (const name of ["road_pothole_30", "road_pothole_45"]) {
    const m = msgs(road(name)), kmh = ROAD[name][1].speedKmh;
    assert.strictEqual(m.length, 1, `${name}: ${m}`);
    const [k, kind, g, v] = m[0].split(",");
    assert.ok(k === "P" && kind === "p" && +g >= 9 && Math.abs(+v - kmh) <= 3, `${name}: ${m}`);
  }
  for (const name of ["road_speed_breaker_30", "road_speed_breaker_45"]) {
    const m = msgs(road(name));
    assert.strictEqual(m.length, 1, `${name}: ${m}`);
    assert.match(m[0], /^P,s,\d+,(1\d|2\d)$/, `${name}: crossed slowly`);
  }
  assert.match(msgs(road("road_rough_patch")).slice(-1)[0], /^P,r,/);
});

test("a deep pothole that jolts the frame past 4 g is checked as a crash first, then reported as a pothole", () => {
  const m = msgs(road("road_deep_pothole_20"));
  assert.match(m[0], /^K,\d+$/);
  assert.strictEqual(m[1], "X,kept_moving");
  assert.match(m[2], /^P,p,\d+,\d+$/);
  assert.strictEqual(m.length, 3);
});

test("no road bump from smooth road, expansion joints, hard braking, swerves, or without the phone's speed", () => {
  for (const name of ["road_smooth", "road_joint", "road_hard_brake", "road_swerve", "road_pothole_no_phone"])
    assert.deepStrictEqual(msgs(road(name)), [], name);
});

test("a road bump during a real crash is dropped", () => {
  for (const name of ["crash_phone_takes_over", "crash_rider_cancels"])
    assert.ok(!msgs(U.runScenario(U.scenario(...SCENARIOS[name]))).some(x => x[0] === "P"), name);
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
  const all = [...Object.values(SCENARIOS).map(([k, o]) => U.scenario(k, o)), ...Object.values(ROAD).map(([k, o]) => U.roadScenario(k, o))];
  for (const sc of all)
    for (const l of U.runScenario(sc)) {
      const msg = l.split(" ")[1];
      if (!/^(BUZZ|SOS)$/.test(msg)) assert.ok(msg.length <= 20, msg);
    }
});

// ---- C++ parity: same scenarios, compiled firmware logic, identical output ----
// (-ffp-contract=off: no fused multiply-add, so the laptop does float maths step by step like the JS port)
const gxx = spawnSync("g++", ["--version"]).status === 0;
test("C++ firmware logic and the JS port print the same thing", { skip: !gxx && "g++ not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-unit-")), bin = path.join(dir, "replay");
  execFileSync("g++", ["-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-ffp-contract=off", "-I", path.join(__dirname, "../hardware/crash-unit"),
    path.join(__dirname, "../hardware/test/replay.cpp"), "-o", bin]);
  const check = (name, sc) => {
    const cc = execFileSync(bin, { input: sc }).toString().trim().split("\n").filter(Boolean);
    assert.deepStrictEqual(U.runScenario(sc), cc, name);
  };
  for (let run = 0; run < 3; run++) {
    for (const [name, [kind, o]] of Object.entries(SCENARIOS)) check(`${name} (run ${run})`, U.scenario(kind, o));
    // road bumps: the fixed scenarios on the first run, then new random rides each run
    for (const [name, [kind, o]] of Object.entries(ROAD)) {
      const seed = run === 0 ? o.seed : 1 + Math.floor(Math.random() * 1e6);
      check(`${name} seed ${seed}`, U.roadScenario(kind, { ...o, seed }));
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
