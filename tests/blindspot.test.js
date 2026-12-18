const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync, execFileSync } = require("child_process");
const B = require("../lib/blindspot.js");

// A rider pass is "warned" if any tick while the rider is truly in that zone shows level >= 1 there.
function score(name, seed) {
  const p = B.syntheticPass(name, seed), r = B.runPass(p), tz = new Map(p.truth.map(x => [x.t, x.zone]));
  let inZone = 0, hit = 0, wrong = 0;
  for (const s of r.states) {
    const truth = tz.get(s.t) || null;
    const on = s.zones.filter(z => z.level > 0).map(z => z.zone);
    if (truth && /^[LRFB]$/.test(truth)) { inZone++; if (on.includes(truth)) hit++; }
    for (const z of on) if (!truth || (truth[0] !== z)) wrong++;
  }
  return { inZone, hit, wrong };
}

test("blindspot: SIMULATED filtering rider on the left is flagged on the left for most of the pass", () => {
  let inZone = 0, hit = 0;
  for (let seed = 1; seed <= 10; seed++) { const s = score("left_filter_turn", seed); inZone += s.inZone; hit += s.hit; }
  assert.ok(hit / inZone > 0.7, `left caught ${hit}/${inZone}`);
});

test("blindspot: a parked bike and a pole never raise a warning while the truck moves", () => {
  for (const name of ["parked_kerb", "pole"]) for (let seed = 1; seed <= 10; seed++) assert.equal(score(name, seed).wrong, 0, `${name} seed ${seed}`);
});

test("blindspot: indicator towards the rider raises level 2, the other side stays level 1", () => {
  const ev = [], core = new B.BlindSpotCore(e => ev.push(e));
  core.setTruck(20, B.IND.L, false);
  for (let t = 0; t <= 1000; t += 100) { core.observe(t, core.nodeIndex("LF"), 7, -60, 18); core.observe(t, core.nodeIndex("RF"), 7, -85, 18); core.tick(t); }
  assert.deepEqual(core.state().find(z => z.zone === "L"), { zone: "L", level: 2, src: 1, n: 1 });
  assert.deepEqual(core.riderWarnings(), [{ id: 7, zone: "L", level: 2 }]);
  core.setTruck(20, B.IND.R, false); core.tick(1100);
  assert.equal(core.state().find(z => z.zone === "L").level, 1);
});

test("blindspot: ultrasonic alone counts only when it persists, and only at low speed", () => {
  const mk = kmh => { const core = new B.BlindSpotCore(null); core.setTruck(kmh, 0, false); return core; };
  const slow = mk(10), fast = mk(50), k = slow.nodeIndex("LM");
  for (let t = 0; t <= 1000; t += 100) { slow.sonar(t, k, 120); fast.sonar(t, k, 120); slow.tick(t); fast.tick(t); if (t === 400) assert.equal(slow.state()[0].level, 0, "not yet 0.6 s"); }
  assert.deepEqual(slow.state()[0], { zone: "L", level: 1, src: 2, n: 0 });
  assert.equal(fast.state()[0].level, 0, "sensor-only is ignored above 30 km/h");
});

test("blindspot: beacon and warning payloads round-trip and cannot be confused", () => {
  const b = B.beaconPayload(0xdeadbeef, 23.4, true), w = B.warningPayload(0xdeadbeef, "R", 2);
  assert.deepEqual(B.parseBeacon(b), { id: 0xdeadbeef, kmh: 23, sos: true });
  assert.deepEqual(B.parseWarning(w), { id: 0xdeadbeef, zone: "R", level: 2 });
  assert.equal(B.parseBeacon(w), null); assert.equal(B.parseWarning(b), null);
  assert.deepEqual(B.parseMessage("Z,L,2,3,1"), { kind: "zone", zone: "L", level: 2, src: "both", n: 1 });
  assert.deepEqual(B.parseMessage("B,F,1"), { kind: "rider", zone: "F", level: 1 });
  assert.match(B.riderText("L", 2), /Drop back/);
});

const gxx = spawnSync("g++", ["--version"]).status === 0;
test("C++ blind-spot logic and the JS port print the same thing", { skip: !gxx && "g++ not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bs-")), exe = path.join(dir, "bsr");
  execFileSync("g++", ["-std=c++17", "-O2", "-ffp-contract=off", "-Wall", "-Wextra", "-Werror", "-o", exe, path.join(__dirname, "../hardware/test/blindspot_replay.cpp")]);
  let n = 0;
  for (const name of Object.keys(B.SCENARIOS)) for (let seed = 1; seed <= 3; seed++) {
    const p = B.syntheticPass(name, seed);
    const want = B.replayOutput(p), got = execFileSync(exe, { input: B.replayScript(p) }).toString().replace(/\r\n/g, "\n");
    assert.equal(got, want, `${name} seed ${seed}`); n++;
  }
  assert.ok(n >= 30);
});

test("the crash unit's copy of blindspot_logic.h matches the truck unit's", () => {
  const a = fs.readFileSync(path.join(__dirname, "../hardware/truck-unit/blindspot_logic.h"), "utf8");
  const b = fs.readFileSync(path.join(__dirname, "../hardware/crash-unit/blindspot_logic.h"), "utf8");
  assert.equal(b, a, "copy hardware/truck-unit/blindspot_logic.h to hardware/crash-unit/");
});
