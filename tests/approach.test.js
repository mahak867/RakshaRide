const test = require("node:test"), assert = require("node:assert");
const A = require("../lib/approach.js");

test("a truck closing fast from behind in the rider's lane is warned in time", () => {
  let ok = 0;
  for (let i = 0; i < 20; i++) { const p = A.syntheticPass("rear_fast_truck", 500 + i); const r = A.runPass(p); if (r.lead != null && r.lead >= 1.5) ok++; }
  assert.ok(ok >= 15, `caught ${ok}/20`);
});
test("a car following at the same speed gets no warning", () => {
  let bad = 0;
  for (let i = 0; i < 20; i++) if (A.runPass(A.syntheticPass("following_same", 900 + i)).firstWarn != null) bad++;
  assert.ok(bad <= 2, `${bad}/20 false warnings`);
});
test("a crossing car that arrives well after the rider gets no warning", () => {
  for (let i = 0; i < 10; i++) assert.strictEqual(A.runPass(A.syntheticPass("junction_clear", 40 + i)).firstWarn, null);
});
test("no noise: stopped truck dead ahead gives a warning, a level-1 caution first", () => {
  const c = A.create(); let first = null, caution = null;
  for (let i = 0; i < 80; i++) {
    const t = i * 100, y = 40 / 3.6 * i / 10;
    c.hear({ id: 7, x: 0, y: 60, kmh: 0, hdg: 0, kind: "T" }, t);
    const ev = c.tick({ x: 0, y, kmh: 40, hdg: 0 }, t);
    if (ev.level >= 1 && caution == null) caution = i;
    if (ev.level === 2 && first == null) { first = i; assert.strictEqual(ev.dir, "F"); }
  }
  assert.ok(caution != null && first != null && caution < first);
});
test("unit-to-phone line round-trips and reads as plain words", () => {
  const ev = { level: 2, dir: "B", tcpa: 2.34, kind: "T" };
  const m = A.message(ev); assert.strictEqual(m, "A,B,2,23,T");
  const back = A.parse(m); assert.deepStrictEqual(back, { dir: "B", level: 2, tcpa: 2.3, kind: "T" });
  assert.match(A.riderText(back), /Truck or bus closing fast behind you, about 2 s/);
  assert.strictEqual(A.message(null), "A,-,0,0,-"); assert.strictEqual(A.riderText(A.parse("A,-,0,0,-")), "");
  assert.strictEqual(A.parse("Z,1"), null);
});
test("no noise: a truck parked at the kerb (3.2 m left) gets no warning", () => {
  const c = A.create();
  for (let i = 0; i < 80; i++) {
    const t = i * 100, y = 35 / 3.6 * i / 10;
    c.hear({ id: 3, x: -3.2, y: 60, kmh: 0, hdg: 0, kind: "T" }, t);
    assert.ok(c.tick({ x: 0, y, kmh: 35, hdg: 0 }, t).level < 2);
  }
});
test("a lost beacon does not freeze the vehicle: its position is carried forward with its advertised speed", () => {
  // heard once 70 m behind, closing at 20 m/s, then every beacon lost; frozen at 70 m it would stay 3.5 s away (no warning)
  const c = A.create(); c.hear({ id: 5, x: 0, y: -70, kmh: 72, hdg: 0, kind: "C" }, 0);
  let level = 0;
  for (let t = 0; t <= 800; t += 100) level = Math.max(level, c.tick({ x: 0, y: 0, kmh: 0.1, hdg: 0 }, t).level);
  assert.strictEqual(level, 2);
});

// ---- Round 4: v2 beacons over ESP-NOW (flags from the other vehicle's own unit) ----
function noiseFree(beaconAt, ownKmh, ticks = 80) {   // returns every event; beaconAt(i) -> beacon or null
  const c = A.create(), evs = [];
  for (let i = 0; i < ticks; i++) { const t = i * 100, b = beaconAt(i); if (b) c.hear(b, t); evs.push(c.tick({ x: 0, y: ownKmh / 3.6 * i / 10, kmh: ownKmh, hdg: 0 }, t)); }
  return evs;
}
test("v2: a truck flagged parked at the kerb gets at most a caution; one broken down squarely in the lane still gets the warning", () => {
  const at = (x, parked) => noiseFree(() => ({ id: 1, x, y: 60, kmh: 0, hdg: 0, kind: "T", v: 2, parked }), 40);
  const kerb = at(-2.0, true), lane = at(0.2, true), plain = at(0.2, false);
  assert.ok(kerb.every(e => e.level < 2)); assert.ok(kerb.some(e => e.level === 1 && e.why === "p"));
  assert.ok(lane.some(e => e.level === 2), "a breakdown in the rider's path is not capped");
  assert.ok(plain.some(e => e.level === 2));
  assert.match(A.riderText(A.parse(A.message(kerb.find(e => e.level === 1)))), /^Parked truck or bus/);
});
test("v2: a car ahead braking hard is warned as the brakes go on, earlier than from its falling speed alone", () => {
  const car = flag => i => {   // same speed 25 m ahead, brakes at 6 m/s^2 from 1 s (flag after 300 ms, as the unit sets it)
    const t = i / 10, v0 = 40 / 3.6, tau = Math.min(Math.max(0, t - 1), v0 / 6), y = 25 + v0 * Math.min(t, 1) + v0 * tau - 3 * tau * tau;
    const b = { id: 2, x: 0, y, kmh: (v0 - 6 * tau) * 3.6, hdg: 0, kind: "C" };
    return flag ? Object.assign(b, { v: 2, brake: t >= 1.3 && tau < v0 / 6, decel: 6 }) : b;
  };
  const first = evs => evs.findIndex(e => e.level === 2);
  const a = noiseFree(car(true), 40), b = noiseFree(car(false), 40);
  assert.ok(first(a) > 0 && first(a) < first(b) - 3, `flagged ${first(a)}, unflagged ${first(b)} ticks`);
  const ev = a[first(a)]; assert.strictEqual(ev.why, "b"); assert.strictEqual(ev.dir, "F");
  assert.match(A.riderText(A.parse(A.message(ev))), /^Car ahead braking hard, about \d s\. Brake now\.$/);
});
test("v2: a car alongside in the next lane signalling toward the rider is a warning; signalling away, or not at all, is not", () => {
  const side = ind => noiseFree(() => ({ id: 3, x: 3.6, y: 2, kmh: 40, hdg: 0, kind: "C", v: 2, ind }), 40, 30);
  const toward = side("L");
  assert.ok(toward.some(e => e.level === 2 && e.why === "i" && e.dir === "R"));
  assert.match(A.riderText(A.parse(A.message(toward.find(e => e.level === 2)))), /^Car on your right moving into your lane/);
  assert.ok(side("R").every(e => e.level === 0)); assert.ok(side("").every(e => e.level === 0));
});
test("v2: the unit-to-phone line gains an optional reason field; old 5-field lines still parse the same", () => {
  assert.strictEqual(A.message({ level: 2, dir: "F", tcpa: 1.96, kind: "C", why: "b" }), "A,F,2,20,C,b");
  assert.deepStrictEqual(A.parse("A,F,2,20,C,b"), { dir: "F", level: 2, tcpa: 2, kind: "C", why: "b" });
  assert.deepStrictEqual(A.parse("A,F,2,20,C,z"), { dir: "F", level: 2, tcpa: 2, kind: "C" });
  assert.strictEqual(A.parse("A,F,2,20,C,b,x"), null);
});
test("ESP-NOW channel model: fine to 100 m, nothing by 200 m, 10% lost anyway", () => {
  assert.strictEqual(A.espnowRecv(50), 0.9); assert.ok(A.espnowRecv(150) > 0.4 && A.espnowRecv(150) < 0.5); assert.strictEqual(A.espnowRecv(200), 0);
});
