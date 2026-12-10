const test = require("node:test"), assert = require("node:assert");
const S = require("../lib/scan.js");
const cam = S.camera({ W: 160, H: 120, heightM: 1.3, pitchDeg: 50, vfovDeg: 60 });

test("pixel ↔ ground projection round-trips", () => {
  for (const [X, Z] of [[0, 1], [0.5, 2], [-1, 3.5]]) {
    const p = S.groundToPixel(cam, X, Z), g = S.pixelToGround(cam, p.x, p.y);
    assert.ok(Math.abs(g.X - X) < 1e-6 && Math.abs(g.Z - Z) < 1e-6, JSON.stringify({ X, Z, g }));
  }
  // optical axis hits the road at h / tan(pitch)
  assert.ok(Math.abs(S.pixelToGround(cam, 80, 60).Z - 1.3 / Math.tan(50 * Math.PI / 180)) < 1e-6);
});

test("finds a 50 × 60 cm, 6 cm deep pothole in a synthetic disparity map", () => {
  const d = S.syntheticDisparity(cam, { cx: 0, cz: 1.6, rx: 0.25, rz: 0.3, depthCm: 6 });
  const r = S.analyze(d, cam);
  assert.ok(r.best, JSON.stringify(r.error));
  assert.ok(Math.abs(r.best.maxDepthCm - 6) < 1.5, `depth ${r.best.maxDepthCm}`);
  assert.ok(Math.abs(r.best.widthCm - 50) < 15, `width ${r.best.widthCm}`);
  assert.ok(Math.abs(r.best.lengthCm - 60) < 18, `length ${r.best.lengthCm}`);
  assert.ok(Math.abs(r.best.distanceM - 1.6) < 0.2);
  assert.equal(r.severity, "medium");
});

test("calibration absorbs the model's unknown scale and shift", () => {
  for (const [s, t] of [[0.7, 0], [9, 3], [40, -2]]) {
    const r = S.analyze(S.syntheticDisparity(cam, { depthCm: 9, s, t }), cam);
    assert.ok(Math.abs(r.best.maxDepthCm - 9) < 2, `s=${s} t=${t} → ${r.best.maxDepthCm}`);
    assert.equal(r.severity, "high");
  }
});

test("a flat road (with mild model noise) gives no pothole", () => {
  const r = S.analyze(S.syntheticDisparity(cam, { depthCm: 0, noise: 0.002 }), cam);
  assert.equal(r.best, null);
});

test("manual box measurement uses the same ground grid", () => {
  const a = S.groundToPixel(cam, -0.2, 1.4), b = S.groundToPixel(cam, 0.2, 1.8);
  const m = S.measureBox(cam, [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)]);
  assert.ok(Math.abs(m.lengthCm - 40) <= 3, JSON.stringify(m));
  assert.ok(m.widthCm >= 40 && m.widthCm <= 55, JSON.stringify(m));   // box edges at the far row are wider in ground units
});
