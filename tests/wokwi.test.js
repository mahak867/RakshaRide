// The Wokwi simulator files (hardware/wokwi) match the firmware and the wiring table, and the simulator build stays off by default.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const HW = path.join(__dirname, "..", "hardware");
const INO = fs.readFileSync(path.join(HW, "crash-unit", "crash-unit.ino"), "utf8");
const D = JSON.parse(fs.readFileSync(path.join(HW, "wokwi", "diagram.json"), "utf8"));

test("wokwi: the simulator build is off by default and replaces the modem with a printed SMS", () => {
  assert.match(INO, /#define WOKWI_SIM 0 /, "a real board gets the normal build");
  assert.match(INO, /#if WOKWI_SIM[\s\S]{0,200}#define USE_SIM800 0/, "no SIM800L in the simulator");
  assert.match(INO, /SIMULATED SMS \(no modem\)/);
  assert.match(fs.readFileSync(path.join(HW, "compile-all.sh"), "utf8"), /#define WOKWI_SIM \$6 /, "CI compiles the simulator build too");
});

test("wokwi: every wire joins parts that exist, wired as in the hardware README", () => {
  const ids = new Set(D.parts.map(p => p.id).concat(["$serialMonitor"]));
  for (const [a, b] of D.connections) for (const end of [a, b]) assert.ok(ids.has(end.split(":")[0]), end);
  const wired = (x, y) => D.connections.some(([a, b]) => (a === x && b === y) || (a === y && b === x));
  assert.equal(D.parts.find(p => p.id === "esp").type, "wokwi-esp32-devkit-v1");
  assert.ok(wired("imu:SDA", "esp:D21") && wired("imu:SCL", "esp:D22") && wired("imu:VCC", "esp:3V3"), "MPU6050 on I2C 21/22, 3V3");
  assert.ok(wired("bz:2", "esp:D25"), "buzzer on GPIO25 (PIN_BUZZER)");
  assert.match(INO, /PIN_BUZZER = 25, PIN_BUTTON = WOKWI_SIM \? 4 : 0/);
  assert.ok(wired("btn:1.l", "esp:D4"), "cancel button on GPIO4 in the simulator");
});
