// Depth-sensor pothole measurement (lib/pointcloud.js). Every scan here is SIMULATED: a ray-marched road with
// elliptical potholes, sensor noise, outlier spikes and missing pixels (syntheticDepthMap). Tolerances are stated
// per test; they say how well the algorithm recovers a known shape, not how accurate a real phone is.
const test = require("node:test"), assert = require("node:assert");
const PC = require("../lib/pointcloud.js");

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: got ${a}, want ${b} ± ${tol}`);
const angleDeg = (a, b) => Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180 / Math.PI;

test("plane fit recovers a tilted road through 20 % outliers", () => {
  const dm = PC.syntheticDepthMap({ holes: [], slopeX: 0.04, slopeZ: -0.06, rollDeg: 9, outlierFrac: 0.2, missingFrac: 0.05, seed: 3 });
  const { points } = PC.backproject({ ...dm, minConfidence: 0 });   // keep the outliers in
  const pl = PC.fitPlane(points, { seed: 1 });
  assert.ok(angleDeg(pl.n, dm.normalCam) < 0.5, `normal off by ${angleDeg(pl.n, dm.normalCam).toFixed(2)}°`);
  assert.ok(pl.inlierFraction > 0.7 && pl.inlierFraction < 0.85, `inliers ${pl.inlierFraction}`);
  assert.ok(pl.rms < 0.006, `rms ${pl.rms}`);
  // the camera sits 1 m above the road: distance from the origin to the plane
  const r = PC.measureDepthMap(dm);
  near(Math.abs(r.plane.d), 1 / Math.hypot(0.04, 1, 0.06), 0.01, "camera height above the plane");
  assert.ok(angleDeg(r.plane.normal, dm.normalCam) < 0.5);
  assert.ok(r.plane.normal[1] < 0, "normal points towards the sensor (up = −y in camera coordinates)");
});

test("plane fit is deterministic for a given seed", () => {
  const { points } = PC.backproject({ ...PC.syntheticDepthMap({ seed: 11 }), minConfidence: 0 });
  assert.deepEqual(PC.fitPlane(points, { seed: 5 }), PC.fitPlane(points, { seed: 5 }));
});

test("measures simulated bowls and flat-bottomed potholes (size ±3 cm, depth ±0.6 cm, volume ±8 %)", () => {
  for (const profile of ["bowl", "flat"]) for (const depthCm of [3, 6, 10]) for (const [rx, rz] of [[0.25, 0.3], [0.15, 0.22]]) {
    const dm = PC.syntheticDepthMap({ holes: [{ x: 0.05, z: 0.47, rx, rz, depthCm, profile }], slopeX: 0.03, slopeZ: 0.04, rollDeg: 6, seed: depthCm });
    const r = PC.measureDepthMap(dm), b = r.best, t = dm.truth[0], tag = `${profile} ${depthCm} cm ${rx}×${rz}`;
    assert.ok(b, tag + ": no pothole found");
    near(b.widthCm, t.widthCm, 3, tag + " width"); near(b.lengthCm, t.lengthCm, 3, tag + " length");
    near(b.maxDepthCm, t.maxDepthCm, 0.6, tag + " depth");
    near(b.volumeL, t.volumeL, 0.08 * t.volumeL, tag + " volume");
    near(b.areaCm2, t.areaCm2, 0.1 * t.areaCm2, tag + " area");
    near(b.coldMixKg, b.volumeL / 1000 * 1.1 * 2400, 0.1, tag + " cold mix");
    assert.equal(b.truncated, false);
    assert.equal(r.severity, require("../lib/scan.js").band(b), "severity uses the shared bands");
  }
});

test("a rotated pothole seen from further away (pitch 40°, 1.2 m) — size ±4 cm, volume ±15 %", () => {
  const dm = PC.syntheticDepthMap({ pitchDeg: 40, heightM: 1.2, holes: [{ x: 0.1, z: 1.3, rx: 0.3, rz: 0.2, depthCm: 7, profile: "flat", rotDeg: 30 }] });
  const b = PC.measureDepthMap(dm).best, t = dm.truth[0];
  near(b.widthCm, t.widthCm, 4, "width"); near(b.lengthCm, t.lengthCm, 4, "length");
  near(b.maxDepthCm, 7, 0.6, "depth"); near(b.volumeL, t.volumeL, 0.15 * t.volumeL, "volume");
  near(b.distanceM, Math.hypot(0.1, 1.2, 1.3), 0.1, "distance from the phone");
});

test("two potholes: largest by default, the tapped one on request", () => {
  const dm = PC.syntheticDepthMap({ holes: [{ x: -0.25, z: 0.4, rx: 0.12, rz: 0.15, depthCm: 5 }, { x: 0.25, z: 0.55, rx: 0.2, rz: 0.2, depthCm: 8 }] });
  const r = PC.measureDepthMap(dm);
  assert.equal(r.candidates.length, 2);
  near(r.best.widthCm, 40, 3, "largest"); assert.equal(r.severity, "high");
  const small = r.candidates.find(c => c !== r.best);
  const t = PC.measureDepthMap(dm, { tap: small.centre }).best;
  near(t.widthCm, 24, 3, "tapped width"); near(t.lengthCm, 30, 3, "tapped length"); near(t.maxDepthCm, 5, 0.6, "tapped depth");
  // a tap given as a depth-map pixel works the same way: find the pixel nearest the small pothole's centre
  const bp = PC.backproject({ ...dm, minConfidence: 0 });
  let bestPix = 0, bd = Infinity;
  for (let j = 0; j < bp.pixels.length; j++) { const d = Math.hypot(bp.points[3 * j] - small.centre[0], bp.points[3 * j + 1] - small.centre[1], bp.points[3 * j + 2] - small.centre[2]); if (d < bd) { bd = d; bestPix = bp.pixels[j]; } }
  const tp = PC.measureDepthMap({ ...dm, tapPixel: { x: bestPix % dm.width, y: Math.floor(bestPix / dm.width) } }).best;
  assert.equal(tp.widthCm, t.widthCm);
});

test("no pothole on a flat, noisy road", () => {
  for (const [noiseM, outlierFrac, seed] of [[0.004, 0.01, 1], [0.008, 0.05, 2], [0.006, 0.1, 3]]) {
    const r = PC.measureDepthMap(PC.syntheticDepthMap({ holes: [], noiseM, outlierFrac, seed, slopeZ: 0.05 }));
    assert.equal(r.best, null, `noise ${noiseM}: found ${JSON.stringify(r.best)}`); assert.equal(r.severity, "none");
  }
});

test("confidence filter drops a low-confidence patch that would look like a pothole", () => {
  const dm = PC.syntheticDepthMap({ holes: [], seed: 4 });
  // A dark or wet patch: depths 8 cm too long, all flagged low confidence by the sensor (ARConfidenceLevel.low = 0).
  for (let v = 80; v < 120; v++) for (let u = 100; u < 150; u++) { const i = v * dm.width + u; dm.depth[i] *= 1.08; dm.confidence[i] = 0; }
  assert.equal(PC.measureDepthMap(dm).best, null, "filtered: no pothole");
  const raw = PC.measureDepthMap({ ...dm, confidence: null }).best;
  assert.ok(raw && raw.maxDepthCm > 4, "unfiltered: the patch reads as a fake pothole");
  const bp = PC.backproject({ ...dm });
  assert.ok(bp.droppedLowConfidence >= 40 * 50);
});

test("a pothole running off the edge of the scan is flagged as truncated", () => {
  const dm = PC.syntheticDepthMap({ holes: [{ x: 0.55, z: 0.47, rx: 0.3, rz: 0.3, depthCm: 6 }] });
  const r = PC.measureDepthMap(dm);
  assert.ok(r.best && r.best.truncated, JSON.stringify(r.best));
  assert.ok(r.warnings.some(w => /lower bounds/.test(w)));
});

test("point clouds: ASCII PLY, binary PLY and OBJ give the same measurement", () => {
  const cl = PC.syntheticCloud({ holes: [{ x: 0, z: 0.47, rx: 0.25, rz: 0.3, depthCm: 6 }] }), t = cl.truth[0];
  const direct = PC.measure(cl.points);
  assert.equal(direct.plane.up, "+y", "y-up world frame detected");
  near(direct.best.widthCm, t.widthCm, 3, "width"); near(direct.best.lengthCm, t.lengthCm, 3, "length");
  near(direct.best.maxDepthCm, 6, 0.6, "depth"); near(direct.best.volumeL, t.volumeL, 0.08 * t.volumeL, "volume");

  const ascii = PC.parsePLY(PC.toPLY(cl.points));
  assert.equal(ascii.count, cl.points.length / 3); assert.equal(ascii.format, "ply-ascii");
  const a = PC.measure(ascii.points).best;
  near(a.volumeL, direct.best.volumeL, 0.05, "ascii PLY volume");

  // binary little-endian: float x y z, uchar r g b, then a face element that must be ignored
  const n = cl.points.length / 3, head = `ply\nformat binary_little_endian 1.0\ncomment SIMULATED\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n`;
  const buf = new Uint8Array(head.length + n * 15 + 13), dv = new DataView(buf.buffer);
  for (let i = 0; i < head.length; i++) buf[i] = head.charCodeAt(i);
  for (let k = 0; k < n; k++) { const o = head.length + 15 * k; for (let c = 0; c < 3; c++) dv.setFloat32(o + 4 * c, cl.points[3 * k + c], true); buf[o + 12] = 90; }
  const bin = PC.parsePLY(buf.buffer);
  assert.equal(bin.count, n); near(bin.points[3 * 7 + 1], cl.points[3 * 7 + 1], 1e-6, "binary value");
  near(PC.measure(bin.points).best.volumeL, direct.best.volumeL, 0.05, "binary PLY volume");

  const obj = "# SIMULATED\no road\n" + Array.from({ length: n }, (_, k) => `v ${cl.points[3 * k]} ${cl.points[3 * k + 1]} ${cl.points[3 * k + 2]} 0.5 0.5 0.5`).join("\n") + "\nvn 0 1 0\nf 1 2 3\n";
  const o = PC.parseOBJ(obj); assert.equal(o.count, n);
  near(PC.measure(o.points).best.volumeL, direct.best.volumeL, 0.01, "OBJ volume");
  assert.equal(PC.parseFile("scan.OBJ", obj).count, n);
});

test("parsers reject bad and oversized input", () => {
  assert.throws(() => PC.parsePLY("hello"), /not a PLY/);
  assert.throws(() => PC.parsePLY("ply\nformat ascii 1.0\nelement vertex 3000001\nproperty float x\nproperty float y\nproperty float z\nend_header\n"), /limit/);
  assert.throws(() => PC.parsePLY("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nend_header\n1 2\n"), /x, y, z/);
  assert.throws(() => PC.parsePLY("ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n4 five 6\n"), /bad PLY vertex/);
  assert.throws(() => PC.parsePLY(new Uint8Array(100), { maxBytes: 50 }), /larger than/);
  const trunc = "ply\nformat binary_little_endian 1.0\nelement vertex 10\nproperty float x\nproperty float y\nproperty float z\nend_header\n";
  assert.throws(() => PC.parsePLY(Uint8Array.from(trunc + "abc", c => c.charCodeAt(0))), /truncated/);
  assert.throws(() => PC.parseOBJ("v 1 2 3\nv 4 5 6\nv 7 8 9\n", { maxVertices: 2 }), /more than 2/);
  assert.throws(() => PC.parseOBJ("# nothing\n"), /no vertices/);
  assert.throws(() => PC.parseFile("scan.las", ""), /\.ply, \.obj or \.json/);
  assert.throws(() => PC.backproject({ depth: new Float32Array(4), width: 2048, height: 2048, fx: 1, fy: 1, cx: 0, cy: 0 }), /size out of range/);
  assert.throws(() => PC.parseDepthJSON({ format: "other" }), /fallguard-depth/);
  assert.throws(() => PC.parseDepthJSON({ format: "fallguard-depth", version: 1, kind: "depthmap", width: 4, height: 4, intrinsics: {}, depth: [1, 2] }), /wrong length/);
  assert.equal(PC.measure(new Float64Array(30)).error.startsWith("Too few"), true);
});

test("the JSON depth-map format round-trips and measures like the original", () => {
  const dm = PC.syntheticDepthMap({ seed: 9 });
  const json = PC.toDepthJSON(dm, { source: "simulated", frames: 1 });
  const back = PC.parseDepthJSON(json);
  assert.equal(back.kind, "depthmap"); assert.equal(back.width, 256); assert.equal(back.height, 192); assert.equal(back.source, "simulated");
  assert.ok(back.confidence && back.confidence[500] === dm.confidence[500]);
  const a = PC.measureDepthMap(dm).best, b = PC.measureLoaded(back).best;
  assert.equal(a.volumeL, b.volumeL); assert.equal(a.widthCm, b.widthCm);
  // the "points" form, as the iOS module writes it after merging frames
  const cl = PC.syntheticCloud({ seed: 9 }), f = new Uint8Array(Float32Array.from(cl.points).buffer);
  const pj = PC.parseDepthJSON({ format: "fallguard-depth", version: 1, kind: "points", up: [0, 1, 0], points: { encoding: "float32le-base64", data: Buffer.from(f).toString("base64") } });
  assert.equal(pj.points.length, cl.points.length);
  near(PC.measureLoaded(pj).best.volumeL, cl.truth[0].volumeL, 0.08 * cl.truth[0].volumeL, "points JSON volume");
});

test("WebXR-style back-projection (projection matrix + depth-buffer transform) matches the pinhole model", () => {
  const dm = PC.syntheticDepthMap({ holes: [{ x: 0, z: 0.47, rx: 0.2, rz: 0.2, depthCm: 6 }], noiseM: 0, outlierFrac: 0, missingFrac: 0 });
  const W = dm.width, H = dm.height, f = 1 / 0.1, nearP = 0.1, farP = 100;
  // A perspective projection with the same field of view (column-major, as XRView.projectionMatrix).
  const proj = new Float32Array(16); proj[0] = 2 * dm.fx / W; proj[5] = 2 * dm.fy / H; proj[10] = -(farP + nearP) / (farP - nearP); proj[11] = -1; proj[14] = -2 * farP * nearP / (farP - nearP);
  // Depth buffer stored transposed-free but flipped vertically relative to the view: normView = (x, 1 − y).
  const flipped = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) flipped[(H - 1 - j) * W + i] = dm.depth[j * W + i];
  const normViewFromNormDepth = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1];
  const xr = PC.backprojectView({ values: flipped, width: W, height: H, proj, normViewFromNormDepth });
  const pin = PC.backproject({ ...dm, confidence: null });
  assert.equal(xr.points.length, pin.points.length);
  // view space (x right, y up, −z forward) vs camera space (x right, y down, z forward), same set of points
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, set = new Set();
  for (let i = 0; i < pin.points.length; i += 3) set.add(key(pin.points[i], -pin.points[i + 1], -pin.points[i + 2]));
  let hit = 0; for (let i = 0; i < xr.points.length; i += 3) if (set.has(key(xr.points[i], xr.points[i + 1], xr.points[i + 2]))) hit++;
  assert.ok(hit / (xr.points.length / 3) > 0.99, `matched ${hit}`);
  const r = PC.measure(xr.points, { origin: [0, 0, 0] });
  near(r.best.widthCm, 40, 3, "width"); near(r.best.maxDepthCm, 6, 0.6, "depth");
});

test("the point cap subsamples instead of failing", () => {
  const cl = PC.syntheticCloud({ width: 800, height: 600, holes: [{ x: 0, z: 0.47, rx: 0.25, rz: 0.3, depthCm: 6 }], seed: 2 });
  assert.ok(cl.points.length / 3 > PC.LIMITS.maxPoints);
  const r = PC.measure(cl.points);
  assert.ok(r.warnings.some(w => /Subsampled/.test(w)));
  near(r.best.maxDepthCm, 6, 0.6, "depth"); near(r.best.volumeL, cl.truth[0].volumeL, 0.1 * cl.truth[0].volumeL, "volume");
});

test("hazard API: a depth-sensor report keeps its volume, and the work order carries volume and cold mix", () => {
  const crypto = require("crypto"), { createCore } = require("../lib/core.js");
  const core = createCore({ hospitals: require("../data/hospitals.json").hospitals, db: {}, randomBytes: n => crypto.randomBytes(n), broadcast: () => {}, now: () => 1.8e12 });
  const dm = PC.syntheticDepthMap({ seed: 21 }), b = PC.measureDepthMap(dm).best;   // SIMULATED scan
  const r = core.handle("POST", "/api/hazards", {}, { lat: 20.3, lon: 85.84, kind: "pothole", widthCm: b.widthCm, lengthCm: b.lengthCm, depthCm: b.maxDepthCm,
    volumeL: b.volumeL, severity: "medium", mode: "depth-sensor", deviceId: "dev-lidar01", demo: true });
  assert.equal(r.status, 201);
  assert.equal(r.json.mode, "depth-sensor"); assert.equal(r.json.source, "scan"); assert.equal(r.json.volumeL, b.volumeL); assert.equal(r.json.synthetic, true);
  assert.equal(r.json.cluster.evidence.maxVolumeL, b.volumeL);
  near(r.json.cluster.evidence.coldMixKgEst, b.volumeL * 1.1 * 2.4, 0.1, "cold mix kg");
  assert.match(r.json.cluster.timeline[0].what, /depth-sensor scan/);
  // other modes do not carry a volume
  const cam = core.handle("POST", "/api/hazards", {}, { lat: 21.3, lon: 85.84, widthCm: 40, depthCm: 5, volumeL: 9, mode: "depth-model", deviceId: "dev-cam002" });
  assert.equal(cam.json.volumeL, undefined); assert.equal(cam.json.cluster.evidence.maxVolumeL, null);
  const csv = core.handle("GET", "/api/export/hazards.csv", { base: "https://example.org/" }).text.split("\n");
  const head = csv[0].split(","), row = csv.find(l => l.startsWith(r.json.cluster.id)).split(",");
  assert.equal(row[head.indexOf("volume_l")], String(b.volumeL));
  assert.equal(row[head.indexOf("cold_mix_kg_est")], String(r.json.cluster.evidence.coldMixKgEst));
});

test("uneven roads: a crowned, sagging or rutted road is not a pothole, and depth is still right on it", () => {
  const z = 1 / Math.tan(65 * Math.PI / 180);
  for (const [name, road] of [["crowned", { crownX: 0.03 }], ["sagging", { sagZ: -0.03 }], ["rutted", { waveM: 0.012 }]]) for (let s = 0; s < 3; s++) {
    assert.equal(PC.measureDepthMap(PC.syntheticDepthMap({ ...road, holes: [], seed: 900 + s })).best, null, name + " empty road");
    const dm = PC.syntheticDepthMap({ ...road, seed: 910 + s, holes: [{ x: 0, z, rx: 0.2, rz: 0.25, depthCm: 6, profile: ["bowl", "flat", "cone"][s] }] }), b = PC.measureDepthMap(dm).best;
    assert.ok(b, name); near(b.maxDepthCm, dm.truth[0].maxDepthCm, 1.3, name + " depth");
    near(b.volumeL, dm.truth[0].volumeL, 0.15 * dm.truth[0].volumeL, name + " volume");
  }
});

test("max depth carries a ± range that covers at least the 1 cm sensor error", () => {
  const b = PC.measureDepthMap(PC.syntheticDepthMap({ seed: 930 })).best, rough = PC.measureDepthMap(PC.syntheticDepthMap({ seed: 930, waveM: 0.015, noiseM: 0.008 })).best;
  assert.ok(b.depthErrCm >= 1 && b.depthErrCm < 2, String(b.depthErrCm)); assert.ok(rough.depthErrCm >= b.depthErrCm);
});
