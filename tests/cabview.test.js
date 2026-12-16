// The 3D truck cab view (lib/cabview.js) draws on a plain 2D canvas. These tests run it against a
// recording mock context: no browser needed.
const test = require("node:test");
const assert = require("node:assert");
const V = require("../lib/cabview.js");
const B = require("../lib/blindspot.js");

function mockCtx() {
  const texts = [];
  let fills = 0;
  const grad = () => ({ addColorStop() {} });
  const ctx = new Proxy({}, {
    get(o, k) {
      if (k === "texts") return texts;
      if (k === "fills") return fills;
      if (k === "fillText") return t => texts.push(String(t));
      if (k === "fill" || k === "fillRect") return () => { fills++; };
      if (k === "measureText") return t => ({ width: String(t).length * 7 });
      if (k === "createLinearGradient" || k === "createRadialGradient") return grad;
      if (k in o) return o[k];
      return () => {};
    },
    set(o, k, v) { o[k] = v; return true; },
  });
  return ctx;
}

function runScenario(name, ticks) {
  const pass = B.syntheticPass(name, 101), core = new B.BlindSpotCore(() => {});
  const truth = new Map(pass.truth.map(x => [x.t, x]));
  let last = null, n = 0;
  for (const e of pass.events) {
    if (e.type === "truck") core.setTruck(e.kmh, e.ind, e.reverse);
    else if (e.type === "ble") core.observe(e.t, core.nodeIndex(e.node), e.id, e.rssi, e.kmh);
    else if (e.type === "sonar") core.sonar(e.t, core.nodeIndex(e.node), e.cm);
    else if (e.type === "tick") { core.tick(e.t); last = { t: e.t, tr: truth.get(e.t) }; if (++n >= ticks) break; }
  }
  return { zones: Object.fromEntries(core.state().map(s => [s.zone, s.level])), last };
}

test("project(): the look-at point lands on the screen centre line, behind the camera is null", () => {
  const cam = V.camera(960, 540);
  const p = V.project(cam, -3, 0.6, 0);
  assert.ok(p, "look point projects");
  assert.ok(Math.abs(p[0] - 480) < 2, "look point is centred horizontally");
  assert.ok(p[1] > 0 && p[1] < 540, "look point is on screen");
  assert.strictEqual(V.project(cam, -60, 2.2, 11), null, "a point behind the camera does not project");
});

test("project(): farther points sit higher on screen (perspective)", () => {
  const cam = V.camera(960, 540);
  const near = V.project(cam, -10, 0, 0), far = V.project(cam, 40, 0, 0);
  assert.ok(near[1] > far[1]);
  assert.ok(far[2] > near[2], "depth grows with distance");
});

test("render() runs for every scenario without throwing and draws something", () => {
  for (const name of Object.keys(B.SCENARIOS)) {
    const sc = B.SCENARIOS[name], { zones, last } = runScenario(name, 70), ctx = mockCtx();
    const kind = sc.rider.world ? (sc.rider.beacon === false ? "pole" : "parked") : sc.rider.beacon === false ? "nounit" : "rider";
    V.render(ctx, 960, 540, { zones, rider: last.tr ? { x: last.tr.x, y: last.tr.y, kind } : null,
      kmh: last.tr ? last.tr.kmh : 0, ind: last.tr ? last.tr.ind : 0, dist: 12, t: last.t, receivers: B.RX, sim: true, caption: name });
    assert.ok(ctx.fills > 20, `${name}: drew a scene`);
  }
});

test("a lit left zone shows the WARNING banner; a clear scene shows none", () => {
  const lit = mockCtx();
  V.render(lit, 960, 540, { zones: { L: 2, R: 0, F: 0, B: 0 }, rider: { x: -5, y: 2.2, kind: "rider" }, kmh: 12, ind: 1, dist: 0, t: 0, receivers: B.RX });
  assert.ok(lit.texts.some(t => /WARNING/.test(t) && /LEFT/.test(t)), lit.texts.join(" | "));
  const clear = mockCtx();
  V.render(clear, 960, 540, { zones: {}, rider: null, kmh: 30, ind: 0, dist: 0, t: 0, receivers: B.RX });
  assert.ok(!clear.texts.some(t => /WARNING|Caution/.test(t)));
});

test("the SIMULATED badge shows unless the state says it is live", () => {
  const sim = mockCtx(), live = mockCtx();
  V.render(sim, 960, 540, { zones: {}, rider: null, kmh: 0, ind: 0, dist: 0, t: 0 });
  V.render(live, 960, 540, { zones: {}, rider: null, kmh: 0, ind: 0, dist: 0, t: 0, sim: false });
  assert.ok(sim.texts.includes("SIMULATED"));
  assert.ok(!live.texts.includes("SIMULATED"));
});
