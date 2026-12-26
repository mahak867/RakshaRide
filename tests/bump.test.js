// Road-bump detection (lib/bump.js, hardware/crash-unit/bump_logic.h): potholes, speed breakers, rough road.
// All rides here are SIMULATED (lib/bump.js syntheticRide, a quarter-car model). They check that the rules do what
// they claim on that model; they say nothing about accuracy on real roads.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync, spawnSync } = require("child_process");
const B = require("../lib/bump.js");

const MOUNTS = ["holder", "tank", "pocket", "unit"];
function detect(ride, opts) {
  const d = new B.BumpDetector(opts), out = [];
  for (const s of ride.samples) out.push(...d.push(s));
  out.push(...d.flush());
  return out;
}
const ride = (seed, events, o = {}) => B.syntheticRide({ seed, speedKmh: 40, lengthM: 140, mount: MOUNTS[seed % 4], events, ...o });
const near = (e, t) => e.t >= t.t - 1500 && e.t <= t.t + 2000;
const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180));
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

test("simulated rides are labelled simulated", () => {
  const r = ride(1, []);
  assert.equal(r.meta.simulated, true);
});

test("pothole: classified as a pothole, once", () => {
  let ok = 0, extra = 0;
  for (let i = 0; i < 24; i++) {
    const r = ride(100 + i, [{ type: "pothole", x: 70, depthCm: 6 + (i % 5), lengthCm: 50 + (i % 4) * 15 }], { speedKmh: [25, 35, 45][i % 3] });
    const ev = detect(r), t = r.truth[0];
    if (ev.filter(e => e.kind === "pothole" && near(e, t)).length === 1) ok++;
    if (ev.length > 1) extra++;
  }
  assert.ok(ok >= 17, `potholes found ${ok}/24`);
  assert.ok(extra <= 2, `rides with more than one report: ${extra}`);
});

test("speed breaker: classified as a speed breaker, front and rear wheel are one report", () => {
  let ok = 0, multi = 0;
  for (let i = 0; i < 24; i++) {
    const narrow = i % 2 === 0;
    const r = ride(200 + i, [{ type: "breaker", x: 70, heightCm: 7 + (i % 4), widthM: narrow ? 0.6 + (i % 3) * 0.2 : 3 + (i % 3) * 0.3, crossKmh: i % 3 ? 18 : null }]);
    const ev = detect(r), t = r.truth[0];
    if (ev.some(e => e.kind === "speed_breaker" && near(e, t))) ok++;
    if (ev.filter(e => e.kind === "speed_breaker").length > 1) multi++;
  }
  assert.ok(ok >= 19, `speed breakers found ${ok}/24`);
  assert.equal(multi, 0, "one speed breaker must give one report (the rear wheel is the same breaker)");
});

test("rough stretch: reported once, with its start, end and length, and not as a string of potholes", () => {
  for (let i = 0; i < 8; i++) {
    const L = 60 + i * 8, r = ride(300 + i, [{ type: "rough", x: 40, lengthM: L, level: 1 + (i % 3) }], { lengthM: 160 + L });
    const ev = detect(r), t = r.truth[0];
    const rough = ev.filter(e => e.kind === "rough_patch");
    assert.equal(rough.length, 1, `ride ${i}: ${rough.length} rough-patch reports`);
    const e = rough[0];
    assert.ok(Math.abs(e.lengthM - L) <= 0.4 * L, `ride ${i}: length ${e.lengthM} m vs ${L} m`);
    for (const k of ["startLat", "startLon", "endLat", "endLon"]) assert.equal(typeof e[k], "number");
    const inside = ev.filter(x => x.kind !== "rough_patch" && x.t >= t.t && x.t <= t.t1);
    assert.equal(inside.length, 0, `ride ${i}: ${inside.length} other reports inside the rough stretch`);
  }
});

test("road joints are not reported (single joints and an evenly spaced series)", () => {
  let bad = 0;
  for (let i = 0; i < 24; i++) {
    const series = i % 2 === 0;
    const r = ride(400 + i, [{ type: "joint", x: 30, n: series ? 8 : 1, spacingM: 4 + (i % 3), depthCm: 1 + (i % 4) * 0.4, gapCm: 3, stepCm: i % 3 === 0 ? 0.3 : 0 }], { speedKmh: [30, 45, 60][i % 3] });
    if (detect(r).length) bad++;
  }
  assert.ok(bad <= 3, `rides with a report on joints only: ${bad}/24`);
});

test("knocks at 0 km/h, hard braking and knocks while riding are not reported", () => {
  let stop = 0, brake = 0, knock = 0;
  for (let i = 0; i < 16; i++) {
    if (detect(ride(500 + i, [{ type: "stop", x: 50, holdS: 6 }])).length) stop++;
    if (detect(ride(520 + i, [{ type: "brake", x: 50, decelG: 0.4 + (i % 4) * 0.1 }])).length) brake++;
    if (detect(ride(540 + i, [{ type: "knock", x: 60 }])).length) knock++;
  }
  assert.equal(stop, 0, "a knock while stopped was reported");
  assert.ok(brake <= 1, `braking reported in ${brake}/16 rides`);
  assert.ok(knock <= 4, `a knock while riding reported in ${knock}/16 rides`);
});

test("speed gate: no report below the minimum speed or with no speed at all", () => {
  for (let i = 0; i < 6; i++) {
    const slow = ride(600 + i, [{ type: "pothole", x: 30, depthCm: 9, lengthCm: 60 }], { speedKmh: 8, lengthM: 60 });
    assert.equal(detect(slow).length, 0, "pothole at 8 km/h was reported");
    const r = ride(610 + i, [{ type: "pothole", x: 70, depthCm: 9, lengthCm: 60 }]);
    const blind = { ...r, samples: r.samples.map(s => ({ ...s, speed: null })) };
    assert.equal(detect(blind).length, 0, "reported with the speed unknown");
  }
});

test("GPS lag compensation places bumps closer than the latest fix does", () => {
  const comp = [], naive = [];
  for (let i = 0; i < 16; i++) {
    const r = ride(700 + i, [{ type: "pothole", x: 60, depthCm: 8, lengthCm: 70 }, { type: "breaker", x: 120, heightCm: 9, widthM: 0.8 }],
      { lengthM: 180, speedKmh: [30, 45, 60][i % 3], gpsLagS: 1.0, gpsNoiseM: 2 });
    const ev = detect(r);
    for (const t of r.truth) {
      const e = ev.find(x => x.kind === t.kind && near(x, t));
      if (e) { comp.push(metres(e, t)); naive.push(metres(e.uncompensated, t)); }
    }
  }
  assert.ok(comp.length >= 20, `only ${comp.length} detections`);
  assert.ok(median(comp) < 8, `median error with compensation ${median(comp).toFixed(1)} m`);
  assert.ok(median(comp) < median(naive) * 0.75, `compensated ${median(comp).toFixed(1)} m vs latest fix ${median(naive).toFixed(1)} m`);
});

test("orientation invariance: the same ride seen by a phone mounted any way gives the same reports", () => {
  const base = ride(800, [{ type: "pothole", x: 50, depthCm: 9, lengthCm: 70 }, { type: "breaker", x: 100, heightCm: 10, widthM: 0.8 }], { rotation: "upright", mount: "unit" });
  const kinds = ev => ev.map(e => e.kind).join(",");
  const want = kinds(detect(base));
  assert.equal(want, "pothole,speed_breaker");
  const r = B.rng(5);
  let same = 0;
  for (let k = 0; k < 6; k++) {
    // a random rotation applied to every sample (sensor frame -> another sensor frame)
    const q = [r.normal(), r.normal(), r.normal(), r.normal()], n = Math.hypot(...q), [w, x, y, z] = q.map(v => v / n);
    const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
    const rot = { ...base, samples: base.samples.map(s => ({ ...s, ax: R[0][0] * s.ax + R[0][1] * s.ay + R[0][2] * s.az, ay: R[1][0] * s.ax + R[1][1] * s.ay + R[1][2] * s.az, az: R[2][0] * s.ax + R[2][1] * s.ay + R[2][2] * s.az })) };
    if (kinds(detect(rot)) === want) same++;
  }
  assert.ok(same >= 5, `same reports in ${same}/6 orientations`);
});

test("dedupe: a second report within the cooldown is not made for one defect", () => {
  for (let i = 0; i < 8; i++) {
    const r = ride(900 + i, [{ type: "pothole", x: 60, depthCm: 10, lengthCm: 110 }]);
    assert.ok(detect(r).length <= 1, `ride ${i}: more than one report for one pothole`);
  }
});

test("unit message: P,<k>,<sev>,<g*10>,<kmh> fits 20 bytes and parses back", () => {
  const ev = { kind: "p", sev: 3, peakG: 123.4, kmh: 999, lenM: 0 };
  const m = B.unitMessage(ev);
  assert.ok(m.length <= 20, m);
  assert.match(m, /^P,p,3,\d+,\d+$/);
  const r = B.unitMessage({ kind: "r", sev: 2, peakG: 1.44, kmh: 41.6, lenM: 123456 });
  assert.ok(r.length <= 20, r);
  assert.deepEqual(B.parseUnitMessage("P,s,2,19,45"), { kind: "speed_breaker", severity: "medium", peakG: 1.9, speedKmh: 45, lengthM: null });
  assert.equal(B.parseUnitMessage("P,r,1,12,30,85").lengthM, 85);
  assert.equal(B.unitMessage({ kind: "j", sev: 0, peakG: 1, kmh: 40 }), null, "rejected events are not sent");
});

test("phone places a unit P message on its own GPS track", () => {
  const d = new B.BumpDetector();
  for (let k = 0; k <= 10; k++) d.fix(k * 1000, 20.3 + k * 1e-4, 85.86, 11.1, 0);   // north at 40 km/h
  const e = d.unitEvent("P,p,2,15,40", 8000);   // arrives 8 s in; the bump was reportDelayMs earlier
  assert.equal(e.kind, "pothole"); assert.equal(e.source, "unit"); assert.equal(e.severity, "medium");
  assert.ok(e.lat > 20.3 && e.lat < 20.301, `lat ${e.lat}`);
  assert.equal(d.unitEvent("garbage", 8000), null);
});

test("report body is accepted by the server as a motion report", async () => {
  process.env.GHC_STORE = path.join(os.tmpdir(), `bump-test-${process.pid}.json`);
  const { createServer } = require("../server/server.js");
  const srv = createServer().listen(0), base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = ride(1000, [{ type: "pothole", x: 70, depthCm: 9, lengthCm: 70 }], { mount: "holder" });
    const [e] = detect(r);
    assert.ok(e, "no detection");
    const body = B.toReport(e, { source: "phone", deviceId: "dTEST0001", epochOffsetMs: Date.now() - r.samples[r.samples.length - 1].t, demo: true });
    const res = await fetch(base + "/api/hazards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(res.status, 201);
    const j = await res.json();
    assert.equal(j.mode, "motion"); assert.equal(j.source, "phone"); assert.equal(j.kind, "pothole"); assert.equal(j.synthetic, true);
    const p = await fetch(base + "/api/hazards/passes", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: "dTEST0002", points: [{ lat: e.lat, lon: e.lon, speedKmh: 40, t: Date.now() }] }) });
    assert.equal(p.status, 200);
  } finally { srv.close(); fs.rmSync(process.env.GHC_STORE, { force: true }); }
});

test("simulated unit: the pothole and speed-breaker buttons produce real P messages", () => {
  const U = require("../lib/unit-sim.js");
  const realNow = Date.now, realSet = global.setInterval, realClear = global.clearInterval;
  let now = 0, tick = null; Date.now = () => now; global.setInterval = fn => { tick = fn; return 1; }; global.clearInterval = () => {};
  try {
    const got = [], v = new U.VirtualUnit(m => { if (m[0] === "P") got.push(m); });
    const run = ms => { for (let t = 0; t < ms; t += 20) { now += 20; if (now % 1000 === 0) v.write("S,45,20.3,85.86,1765000000"); tick(); } };
    run(5000); assert.equal(got.length, 0, "idle riding produced a road report: " + got);
    v.inject("pothole", 45, 11); run(8000);
    assert.equal(got.length, 1); assert.match(got[0], /^P,p,[123],\d+,45$/);
    v.inject("breaker", 45, 12); run(8000);
    assert.equal(got.length, 2); assert.match(got[1], /^P,s,[123],\d+,45$/);
    v.close && v.close();
  } finally { Date.now = realNow; global.setInterval = realSet; global.clearInterval = realClear; }
});

const gxx = spawnSync("g++", ["--version"]).status === 0;
test("a fast phone does not lose bumps: 500 samples a second finds about what 50 does, and slow phones are untouched", () => {
  const n = { slow: 0, fast: 0, old: 0 };
  for (let i = 0; i < 12; i++) {
    const ev = [{ type: "pothole", x: 70, depthCm: 6 + (i % 5), lengthCm: 60 }], o = { speedKmh: [25, 35, 45][i % 3] };
    const slow = ride(400 + i, ev, { ...o, hz: 50 }), fast = ride(400 + i, ev, { ...o, hz: 500 }), kinds = r => r.filter(e => e.kind !== "rough_patch").length;
    n.slow += kinds(detect(slow)); n.fast += kinds(detect(fast)); n.old += kinds(detect(fast, { minStepMs: 0 }));
    assert.deepEqual(detect(slow), detect(slow, { minStepMs: 0 }));
  }
  assert.ok(n.fast >= 9 && Math.abs(n.fast - n.slow) <= 3, JSON.stringify(n));
  assert.ok(n.old < n.fast, `the old reading should lose bumps: ${JSON.stringify(n)}`);
});

test("C++ bump logic and the JS port print the same thing", { skip: !gxx && "g++ not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bump-")), bin = path.join(dir, "bump_replay");
  try {
    execFileSync("g++", ["-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-I", path.join(__dirname, "../hardware/crash-unit"),
      path.join(__dirname, "../hardware/test/bump_replay.cpp"), "-o", bin]);
    let lines = 0;
    for (let i = 0; i < 8; i++) {
      const v = [15, 30, 45, 60][i % 4];
      const r = B.syntheticRide({ seed: 1100 + i, speedKmh: v, lengthM: 600, mount: MOUNTS[i % 4],
        events: [{ type: "pothole", x: 80, depthCm: 7, lengthCm: 60 }, { type: "breaker", x: 170, heightCm: 9, widthM: i % 2 ? 0.8 : 3.5, crossKmh: v > 25 ? 18 : null },
          { type: "rough", x: 260, lengthM: 90, level: 2 }, { type: "joint", x: 420, n: 8, spacingM: 4.5, depthCm: 2 }, { type: "knock", x: 520 }, { type: "brake", x: 560 }] });
      const sc = B.unitScenario(r), js = B.runUnitScenario(sc);
      const cc = execFileSync(bin, { input: sc }).toString().trim().split(/\r?\n/).filter(Boolean);
      assert.deepEqual(cc, js, `ride ${i}`);
      lines += js.length;
    }
    assert.ok(lines > 20, `only ${lines} events compared`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
