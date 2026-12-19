// ESP-NOW V2V (lib/v2v.js, hardware/crash-unit/v2v_logic.h): beacon format, sender flags, relay, and C++/JS parity.
const test = require("node:test"), assert = require("node:assert");
const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const A = require("../lib/approach.js"), V = require("../lib/v2v.js");

test("beacon v2 packs into 27 bytes and back; a flipped bit or a wrong length is rejected", () => {
  const b = { id: 0xdeadbeef, lat: 20.2997123, lon: 85.8626456, kmh: 42.3, hdg: 359.96, kind: "T", brake: true, ind: "R", parked: false, decel: 5.9, lean: -9, hop: 1, seq: 65535 };
  const u = V.encode(b); assert.equal(u.length, 27);
  const d = V.decode(u);
  assert.deepEqual({ ...d, lat: +d.lat.toFixed(7), lon: +d.lon.toFixed(7) }, { v: 2, id: 0xdeadbeef, lat: 20.2997123, lon: 85.8626456, kmh: 42.3, hdg: 0, kind: "T", brake: true, ind: "R", parked: false, decel: 5.9, lean: -9, hop: 1, seq: 65535 });
  const bad = u.slice(); bad[7] ^= 4; assert.equal(V.decode(bad), null);
  assert.equal(V.decode(u.slice(0, 26)), null);
});

test("sender flags: hard braking after 300 ms of 0.4 g, sustained lean as an indicator, parked after 60 s still", () => {
  const m = new V.Motion(); let t = 0;
  const run = (secs, ax, rollDps, kmh) => { for (let i = 0; i < secs * 100; i++, t += 10) m.step(t, ax, 0, 1, rollDps, 0, 0, kmh); };
  run(2, 0, 0, 40); assert.equal(m.brake, false);
  run(0.2, -0.6, 0, 40); assert.equal(m.brake, false, "not before 300 ms");
  run(0.3, -0.6, 0, 40); assert.equal(m.brake, true); assert.ok(Math.abs(m.decel - 0.6 * 9.80665) < 0.6, `decel ${m.decel}`);
  run(1, 0, 0, 30); assert.equal(m.brake, false, "clears after 0.5 s below 0.25 g");
  run(0.2, -0.6, 0, 3); run(0.5, -0.6, 0, 3); assert.equal(m.brake, false, "not below 5 km/h");
  run(0.6, 0, 20, 40); run(0.6, 0, 0, 40); assert.equal(m.ind, "R"); assert.ok(m.lean > 8);
  run(0.6, 0, -20, 40); run(3, 0, 0, 40); assert.equal(m.ind, "");
  run(59, 0, 0, 0); assert.equal(m.parked, false); run(1.5, 0, 0, 0); assert.equal(m.parked, true);
  run(0.1, 0, 0, 3); assert.equal(m.parked, false);
});

test("relay: only hop-0 beacons, once per id and sequence, never our own, at most 20 a second", () => {
  const r = new V.Relay();
  assert.deepEqual(r.accept(0, 7, 1, 0, 99), { fresh: true, relay: true });
  assert.deepEqual(r.accept(5, 7, 1, 1, 99), { fresh: false, relay: false });   // heard again through someone's relay
  assert.deepEqual(r.accept(6, 8, 1, 1, 99), { fresh: true, relay: false });    // already relayed once
  assert.deepEqual(r.accept(7, 99, 3, 0, 99), { fresh: false, relay: false });  // our own beacon coming back
  let relayed = 0; for (let i = 0; i < 100; i++) if (r.accept(1000 + i * 10, 1000 + i, 0, 0, 99).relay) relayed++;   // 100 in 1 s
  assert.ok(relayed >= 20 && relayed <= 30, `relayed ${relayed}`);
});

// The same script through the JavaScript and the C++.
function parityScript() {
  const L = [];
  for (const [name, seed] of [["brake_ahead", 11], ["brake_ahead", 12], ["cut_in_next_lane", 13], ["next_lane_signals_away", 14], ["parked_roadside", 15],
    ["rear_fast_truck", 16], ["junction_cross", 17], ["oncoming_in_lane", 18], ["following_same", 19]]) L.push(V.passScript(A.syntheticPass(name, seed, { channel: "espnow" })));
  L.push(V.passScript(A.syntheticPass("parked_roadside", 21, { channel: "espnow" }), { oldBeacons: true }));
  L.push(V.passScript(A.syntheticPass("stopped_ahead", 22)));
  const b = (lat, lon, kmh, hdg, kind, brake, ind, parked, decel, lean, hop, seq) => `e ${0x1234567 + seq} ${lat} ${lon} ${kmh} ${hdg} ${kind} ${brake} ${ind} ${parked} ${decel} ${lean} ${hop} ${seq}`;
  L.push(b(20.2997, 85.8626, 40, 12.34, "B", 0, "-", 0, 0, 0, 0, 1), b(-33.8688197, 151.2092955, 655.35, -0.04, "A", 1, "L", 1, 25.5, 127, 255, 2),
    b(13.0827, 80.2707, 0, 359.95, "C", 0, "R", 1, 0, -128, 0, 3), b(28.6139, 77.209, 3.3, 180, "X", 1, "-", 0, 30, 4.5, 0, 65535));
  const u = V.encode({ id: 5, lat: 20.3, lon: 85.86, kmh: 30, hdg: 90, kind: "C", seq: 9 }), hx = Array.from(u, x => x.toString(16).padStart(2, "0")).join("");
  L.push(`x ${hx}`, `x ${hx.slice(0, 50)}`, `x ${hx.slice(0, 20)}ff${hx.slice(22)}`);
  let t = 0, r = 1;
  const noise = () => { r = (r * 1103515245 + 12345) % 2147483648; return (r / 2147483648 - 0.5) * 0.04; };
  const run = (secs, ax, roll, kmh) => { for (let i = 0; i < secs * 100; i++, t += 10) L.push(`m ${t} ${ax + noise()} ${noise()} ${1 + noise()} ${roll + noise() * 20} ${noise() * 20} ${noise() * 20} ${kmh}`); };
  run(2, 0, 0, 40); run(1.5, -0.55, 0, 40); run(1, 0, 0, 25); run(0.5, 0, 22, 40); run(1, 0, 0, 40); run(0.5, 0, -22, 40); run(2, 0, 0, 40);
  run(0.5, 0, -24, 40); run(1, 0, 0, -1); run(61, 0, 0, 0.4); run(0.2, 0, 0, 2);
  for (let i = 0; i < 60; i++) L.push(`r ${i * 7} ${i % 9} ${Math.floor(i / 3)} ${i % 4 === 3 ? 1 : 0} 4`);
  const fixes = [[0, "S,0,20.2997,85.8626,1765000000"], [1000, "S,36,20.2998,85.8626,1765000001"], [2000, "S,36,20.29989,85.86262,1765000002"], [3000, "S,36,20.29990,85.862621,1765000003"], [4000, "S,0,0,0,0"]];
  for (const [ms, m] of fixes) { L.push(`s ${ms} ${m}`); L.push(`o ${ms + 500}`); }
  L.push("o 9000");
  return L.join("\n") + "\n";
}

const gxx = spawnSync("g++", ["--version"]).status === 0;
test("C++ V2V logic (v2v_logic.h) and the JS (lib/v2v.js, lib/approach.js) print the same thing", { skip: !gxx && "g++ not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "v2v-")), bin = path.join(dir, "v2v_replay");
  try {
    execFileSync("g++", ["-std=c++17", "-O2", "-ffp-contract=off", "-Wall", "-Wextra", "-Werror", "-I", path.join(__dirname, "../hardware/crash-unit"),
      path.join(__dirname, "../hardware/test/v2v_replay.cpp"), "-o", bin]);
    const sc = parityScript(), js = V.replayRun(sc);
    const cc = execFileSync(bin, { input: sc, maxBuffer: 1 << 26 }).toString().trim().split(/\r?\n/).filter(Boolean);
    const firstDiff = js.findIndex((x, i) => x !== cc[i]);
    assert.equal(firstDiff, -1, `first difference at line ${firstDiff}: js "${js[firstDiff]}" c++ "${cc[firstDiff]}"`);
    assert.equal(cc.length, js.length);
    // the comparison covers what matters: warnings of every kind, the beacon bytes, flags, relay and own position
    for (const re of [/ A,F,2,\d+,C,b$/, / A,[LR],2,\d+,C,i$/, / A,[FL],1,\d+,T,p$/, / A,B,2,\d+,T$/, / A,[LRF],2,\d+,C$/, /^E 5202/, /^D bad$/, / M 1 \d+ - 0/, / M 0 0 [LR] 0/, / M 0 0 - 1/, / R 1 1$/, / R 0 0$/, / O \d+ \d+ \d+ 1$/])
      assert.ok(js.some(x => re.test(x)), `no line matches ${re}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
