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
