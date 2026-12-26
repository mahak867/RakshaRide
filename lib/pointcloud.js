/* Pothole measurement from metric 3D points: a LiDAR / time-of-flight depth map, a WebXR depth frame or an exported
 * point cloud (PLY / OBJ). Pure functions, no dependencies beyond lib/scan.js (for the shared severity bands).
 * Used by public/scan.html, steps 1-2 and 4-6 ported to Swift in ios/FallGuardDepth, tested in tests/pointcloud.test.js.
 *
 * Unlike lib/scan.js (one photo, a depth model with unknown scale), the input here is already in metres, so no
 * height or tilt assumptions are needed:
 *   1. back-project the depth map with the camera intrinsics, dropping low-confidence and out-of-range pixels;
 *   2. fit the road plane robustly: RANSAC on a seeded random sample, then total least squares on the inliers;
 *   3. take every point's signed distance below that plane, then subtract the road's own shape: a robust smooth curve
 *      fitted to the plain road (crown, sag, ruts), so an uneven road is not mistaken for depth;
 *   4. rasterise into a 2D grid in the plane's own coordinates (median per cell, so single spikes do not count);
 *   5. segment the depression with hysteresis thresholds set from the measured noise, fill gaps the sensor could
 *      not see (e.g. under the near rim) when the gap is enclosed by the pothole, and pick one pothole (the one the
 *      rider tapped, or the largest by volume). A gentle dip with no broken edge is not a pothole;
 *   6. measure it: rectangle along the pothole's principal axes (width = short side, length = long side), area, robust max depth
 *      (99th percentile of the smoothed cells) with a ± range, mean depth, volume (depth integrated over the cells),
 *      and a material quantity for patching;
 *   7. look again: refit the road from the ring around the pothole just found and measure once more.
 * Method after Zeybek & Ediz 2022 (plane fit + point-to-plane distance on iPhone LiDAR scans of potholes) and
 * Riyaz Khan & Vasantha Kumar 2025 (volume of the segmented pothole instead of length × width × depth).
 * See research/prior-art.md section 2.11 for sources and accuracy limits. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./scan.js"));
  else root.GHPointCloud = factory(root.GHScan);
})(typeof self !== "undefined" ? self : this, function (Scan) {
  // Patching material: hole volume × compaction allowance × compacted density. 2.4 t/m³ is the density a cold-mix
  // maker lists (Boral Bitupack data); the 1.1 allowance for compaction and overfill is our assumption. No price:
  // we found no official schedule-of-rates figure to cite.
  const MATERIAL = { compaction: 1.1, coldMixTPerM3: 2.4 };
  const LIMITS = { maxBytes: 40e6, maxVertices: 2e6, maxPoints: 400000, maxCells: 1.5e6, maxDepthPixels: 1 << 20 };

  // ---------------- small helpers ----------------
  function rng(seed) {   // mulberry32: deterministic, so the same scan always gives the same answer
    let a = seed >>> 0 || 1;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  function median(arr) {
    if (!arr.length) return NaN;
    const s = Float64Array.from(arr).sort(), m = s.length >> 1;
    return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function percentile(arr, p) { const s = Float64Array.from(arr).sort(); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))] : NaN; }
  // Column-major 4×4 matrix (WebXR / simd layout) times (x, y, z, 1).
  const mul4 = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

  // Symmetric 3×3 eigen-decomposition (cyclic Jacobi). Returns eigenvalues ascending with their vectors.
  function eigSym3(A) {
    const a = [[A[0], A[1], A[2]], [A[1], A[3], A[4]], [A[2], A[4], A[5]]], v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let sweep = 0; sweep < 50; sweep++) {
      const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
      if (off < 1e-30) break;
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
      }
    }
    return [0, 1, 2].map(i => ({ value: a[i][i], vector: [v[0][i], v[1][i], v[2][i]] })).sort((x, y) => x.value - y.value);
  }

  // ---------------- 1. depth map → points ----------------
  /**
   * Back-project a depth map (metres along the optical axis, as ARKit sceneDepth and the WebXR / ARCore depth APIs
   * give it) with pinhole intrinsics in depth-map pixels. Output is in camera coordinates: x right, y down, z forward.
   * confidence: optional per-pixel 0/1/2 (ARKit ARConfidenceLevel low/medium/high); pixels below minConfidence are dropped.
   */
  function backproject({ depth, width, height, fx, fy, cx, cy, confidence = null, minConfidence = 2, minRange = 0.15, maxRange = 5, stride = 1 }) {
    if (!(width > 0 && height > 0) || width * height > LIMITS.maxDepthPixels) throw new Error("depth map size out of range");
    if (!depth || depth.length < width * height) throw new Error("depth map is shorter than width × height");
    if (!(fx > 0 && fy > 0)) throw new Error("intrinsics fx, fy required");
    const pts = [], pix = [];
    let dropped = 0;
    for (let v = 0; v < height; v += stride) for (let u = 0; u < width; u += stride) {
      const i = v * width + u, d = depth[i];
      if (!(d >= minRange && d <= maxRange)) continue;
      if (confidence && confidence[i] < minConfidence) { dropped++; continue; }
      pts.push((u + 0.5 - cx) / fx * d, (v + 0.5 - cy) / fy * d, d); pix.push(i);
    }
    return { points: Float64Array.from(pts), pixels: Int32Array.from(pix), droppedLowConfidence: dropped };
  }

  /**
   * Back-project one WebXR CPU depth frame into the session's reference space (y up for 'local' spaces on ARCore).
   * values: depth in metres, row-major width × height (0 = no data). proj: the view's projectionMatrix.
   * normViewFromNormDepth: inverse of depthInfo.normDepthBufferFromNormView (a column-major 4×4), or null if identity.
   * viewMatrix: the view's transform.matrix (view → reference space). WebXR depth is the distance from the camera
   * plane, not along the ray (W3C WebXR Depth Sensing Module), the same convention as backproject().
   */
  function backprojectView({ values, width, height, proj, normViewFromNormDepth = null, viewMatrix = null, minRange = 0.15, maxRange = 5, stride = 1 }) {
    if (!(width > 0 && height > 0) || width * height > LIMITS.maxDepthPixels) throw new Error("depth frame size out of range");
    const pts = [];
    for (let j = 0; j < height; j += stride) for (let i = 0; i < width; i += stride) {
      const d = values[j * width + i];
      if (!(d >= minRange && d <= maxRange)) continue;
      let nx = (i + 0.5) / width, ny = (j + 0.5) / height;
      if (normViewFromNormDepth) { const q = mul4(normViewFromNormDepth, nx, ny, 0); nx = q[0]; ny = q[1]; }
      const ndcX = 2 * nx - 1, ndcY = 1 - 2 * ny;
      const x = (ndcX + proj[8]) * d / proj[0], y = (ndcY + proj[9]) * d / proj[5], z = -d;   // view space: y up, looking along −z
      if (viewMatrix) { const w = mul4(viewMatrix, x, y, z); pts.push(w[0], w[1], w[2]); } else pts.push(x, y, z);
    }
    return { points: Float64Array.from(pts), origin: viewMatrix ? [viewMatrix[12], viewMatrix[13], viewMatrix[14]] : [0, 0, 0] };
  }

  // ---------------- 2. robust plane fit ----------------
  /** RANSAC + total least squares. Plane: n·p + d = 0, |n| = 1. Returns null if no plane is found. */
  function fitPlane(P, { threshold = 0.01, iterations = 300, seed = 1, sample = 20000 } = {}) {
    const n = P.length / 3;
    if (n < 3) return null;
    const rand = rng(seed), S = [];
    if (n <= sample) for (let i = 0; i < n; i++) S.push(i);
    else for (let k = 0; k < sample; k++) S.push(Math.floor(rand() * n));
    const pt = i => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    let best = null, bestCount = -1;
    for (let it = 0; it < iterations; it++) {
      const a = pt(S[Math.floor(rand() * S.length)]), b = pt(S[Math.floor(rand() * S.length)]), c = pt(S[Math.floor(rand() * S.length)]);
      const cr = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
      if (Math.hypot(cr[0], cr[1], cr[2]) < 1e-6) continue;   // collinear or repeated sample
      const nn = norm(cr), d = -dot(nn, a);
      let cnt = 0;
      for (const i of S) if (Math.abs(nn[0] * P[3 * i] + nn[1] * P[3 * i + 1] + nn[2] * P[3 * i + 2] + d) < threshold) cnt++;
      if (cnt > bestCount) { bestCount = cnt; best = { n: nn, d }; }
    }
    if (!best) return null;
    // Refine: total least squares (smallest eigenvector of the covariance) on the inliers, three times.
    let plane = best, inl = 0;
    for (let pass = 0; pass < 3; pass++) {
      let m0 = 0, m1 = 0, m2 = 0; inl = 0;
      const sel = [];
      for (let i = 0; i < n; i++) {
        const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
        if (Math.abs(plane.n[0] * x + plane.n[1] * y + plane.n[2] * z + plane.d) < threshold) { sel.push(i); m0 += x; m1 += y; m2 += z; }
      }
      inl = sel.length; if (inl < 3) break;
      m0 /= inl; m1 /= inl; m2 /= inl;
      const C = [0, 0, 0, 0, 0, 0];
      for (const i of sel) {
        const x = P[3 * i] - m0, y = P[3 * i + 1] - m1, z = P[3 * i + 2] - m2;
        C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z;
      }
      let nn = norm(eigSym3(C)[0].vector);
      if (dot(nn, plane.n) < 0) nn = nn.map(v => -v);
      plane = { n: nn, d: -(nn[0] * m0 + nn[1] * m1 + nn[2] * m2) };
    }
    const res = [];
    for (let i = 0; i < n; i++) { const r = plane.n[0] * P[3 * i] + plane.n[1] * P[3 * i + 1] + plane.n[2] * P[3 * i + 2] + plane.d; if (Math.abs(r) < threshold) res.push(r); }
    const rms = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / Math.max(1, res.length));
    return { n: plane.n, d: plane.d, inliers: inl, inlierFraction: inl / n, rms };
  }

  // ---------------- 3–6. measure ----------------
  /**
   * Measure the pothole in a point cloud (flat [x0,y0,z0, x1,…] in metres).
   * opts.origin: the sensor position (the plane normal is pointed towards it; depth is measured away from it).
   * opts.up: an up vector, used when there is no origin. Without either: +y if the plane is nearly horizontal in y
   *          (ARKit / ARCore world space, most phone scanner exports), else +z (survey / LAS convention).
   * opts.tap: a 3D point on or near the pothole to measure; otherwise the largest pothole by volume is chosen.
   */
  function measure(points, opts = {}) {
    const first = measureOnce(points, opts);
    if (opts.flatRoad || opts.noFocus || !first.best || first.best.truncated) return first;
    // Second look: refit the road from the ring around this pothole, which follows ruts and waves that one smooth
    // surface across the whole scan cannot, then measure the same pothole again.
    const g = first.grid, dist = ringDistance(g, g.bestId), [cu, cv] = first.best.uv, B = first.basis;
    const tap = [0, 1, 2].map(i => B.origin[i] + cu * B.e1[i] + cv * B.e2[i]);
    const again = measureOnce(points, { ...opts, focus: { dist, nx: g.nx, ny: g.ny, tap } });
    return again.best && !again.best.truncated ? again : first;
  }
  /** Distance (cells) from every grid cell to the given pothole. */
  function ringDistance({ nx, ny, label }, id) {
    const d = new Int32Array(nx * ny).fill(-1); let q = []; for (let k = 0; k < d.length; k++) if (label[k] === id) { d[k] = 0; q.push(k); }
    while (q.length) {
      const next = [];
      for (const k of q) { const x = k % nx, y = (k / nx) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx; if (d[j] < 0) { d[j] = d[k] + 1; next.push(j); } } }
      q = next;
    }
    return d;
  }
  function measureOnce(points, opts = {}) {
    const { origin = null, up = null, tap = null, minDepthCm = 1.5, minAreaCm2 = 100, cropRadiusM = null, seed = 1, planeThresholdM = 0.01 } = opts;
    let P = points instanceof Float64Array || points instanceof Float32Array ? points : Float64Array.from(points || []);
    if (P.length % 3) throw new Error("points must be x,y,z triples");
    const warnings = [];
    if (cropRadiusM && tap) {   // keep the neighbourhood of the tapped point
      const out = [], r2 = cropRadiusM * cropRadiusM;
      for (let i = 0; i < P.length; i += 3) if ((P[i] - tap[0]) ** 2 + (P[i + 1] - tap[1]) ** 2 + (P[i + 2] - tap[2]) ** 2 <= r2) out.push(P[i], P[i + 1], P[i + 2]);
      P = Float64Array.from(out);
    }
    let n = P.length / 3;
    if (n > LIMITS.maxPoints) {   // even subsample, deterministic
      const k = Math.ceil(n / LIMITS.maxPoints), out = new Float64Array(Math.floor(n / k) * 3);
      for (let i = 0, j = 0; j < out.length; i += k, j += 3) { out[j] = P[3 * i]; out[j + 1] = P[3 * i + 1]; out[j + 2] = P[3 * i + 2]; }
      P = out; n = P.length / 3; warnings.push(`Subsampled to ${n} points.`);
    }
    if (n < 200) return { error: "Too few depth points to measure (need at least 200). Move closer or scan more of the road.", points: n };

    const plane = fitPlane(P, { threshold: planeThresholdM, seed });
    if (!plane || plane.inlierFraction < 0.25) return { error: "Could not find the road surface. Keep a ring of flat road around the pothole in view.", points: n };
    // Orient the normal to point up / towards the sensor.
    let N = plane.n, D = plane.d;
    const flip = () => { N = N.map(v => -v); D = -D; };
    let upUsed;
    if (origin) { if (dot(N, origin) + D < 0) flip(); upUsed = "sensor"; }
    else if (up) { if (dot(N, up) < 0) flip(); upUsed = "given"; }
    else {
      const ax = [Math.abs(N[0]), Math.abs(N[1]), Math.abs(N[2])], k = ax[1] >= ax[2] && ax[1] >= ax[0] ? 1 : ax[2] >= ax[0] ? 2 : 0;
      if (N[k] < 0) flip(); upUsed = ["+x", "+y", "+z"][k];
      if (k === 0) warnings.push("The road plane is not horizontal in y or z; assumed +x is up.");
    }
    if (up) { const t = Math.acos(Math.min(1, Math.abs(dot(N, norm(up))))) * 180 / Math.PI; if (t > 20) warnings.push(`The fitted surface is tilted ${Math.round(t)}° from level: is this the road?`); }

    // Plane basis. e1 follows the viewing direction when the sensor position is known (so "length" reads along it).
    let c0 = [0, 0, 0];
    for (let i = 0; i < n; i++) { c0[0] += P[3 * i]; c0[1] += P[3 * i + 1]; c0[2] += P[3 * i + 2]; }
    c0 = c0.map(v => v / n);
    const onPlane = p => { const s = dot(N, p) + D; return [p[0] - s * N[0], p[1] - s * N[1], p[2] - s * N[2]]; };
    const C = onPlane(c0);
    let e1 = null;
    if (origin) { const o = onPlane(origin); e1 = norm([C[0] - o[0], C[1] - o[1], C[2] - o[2]]); }
    if (!e1 || !(Math.hypot(...e1) > 0.5)) { const a = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; const s = dot(a, N); e1 = norm([a[0] - s * N[0], a[1] - s * N[1], a[2] - s * N[2]]); }
    const e2 = cross(N, e1);

    // Project into the plane frame; ignore points far above the road (kerbs, vehicles, feet) or impossibly deep.
    const U = new Float64Array(n), V = new Float64Array(n), H = new Float64Array(n), use = new Uint8Array(n);
    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity, nUse = 0, above = 0;
    for (let i = 0; i < n; i++) {
      const x = P[3 * i] - C[0], y = P[3 * i + 1] - C[1], z = P[3 * i + 2] - C[2];
      const h = N[0] * x + N[1] * y + N[2] * z;
      if (h > 0.3 || h < -0.5) continue;
      if (h > 0.03) above++;
      U[i] = e1[0] * x + e1[1] * y + e1[2] * z; V[i] = e2[0] * x + e2[1] * y + e2[2] * z; H[i] = h; use[i] = 1; nUse++;
      if (U[i] < umin) umin = U[i]; if (U[i] > umax) umax = U[i]; if (V[i] < vmin) vmin = V[i]; if (V[i] > vmax) vmax = V[i];
    }
    if (above > 0.15 * nUse) warnings.push("Many points sit above the fitted surface: the fit may have found the pothole floor or a raised slab, not the road.");

    // Cell size from point density, clamped to 0.5–5 cm, grown if the grid would be too big.
    const spacing = Math.sqrt(Math.max(1e-6, (umax - umin) * (vmax - vmin)) / Math.max(1, nUse));
    let cell = opts.cellM || Math.min(0.05, Math.max(0.005, Math.round(2 * spacing * 1000) / 1000));
    while (Math.ceil((umax - umin) / cell + 1) * Math.ceil((vmax - vmin) / cell + 1) > LIMITS.maxCells) cell *= 1.25;
    const nx = Math.ceil((umax - umin) / cell) + 1, ny = Math.ceil((vmax - vmin) / cell) + 1, NC = nx * ny;
    const cellOf = (u, v) => { const ix = Math.floor((u - umin) / cell), iy = Math.floor((v - vmin) / cell); return ix < 0 || iy < 0 || ix >= nx || iy >= ny ? -1 : iy * nx + ix; };

    // Median depth per cell (counting sort of points by cell).
    const cnt = new Int32Array(NC + 1), ci = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) if (use[i]) { ci[i] = cellOf(U[i], V[i]); cnt[ci[i] + 1]++; }
    for (let k = 0; k < NC; k++) cnt[k + 1] += cnt[k];
    const order = new Int32Array(cnt[NC]), fill = cnt.slice(0, NC);
    for (let i = 0; i < n; i++) if (ci[i] >= 0) order[fill[ci[i]]++] = i;
    const val = new Float32Array(NC).fill(NaN), npts = new Int32Array(NC);
    for (let k = 0; k < NC; k++) {
      const a = cnt[k], b = cnt[k + 1]; npts[k] = b - a; if (b === a) continue;
      const hs = []; for (let j = a; j < b; j++) hs.push(-H[order[j]]);   // depth below the road, metres
      val[k] = median(hs);
    }

    // A road is rarely a flat plane: it is crowned, sags or is rutted. Refit its shape from the cells around the
    // pothole (never from the pothole itself) and measure depth below that surface instead of below the plane.
    const road = opts.flatRoad ? null : fitRoadSurface(val, nx, ny, cell, opts.focus && opts.focus.nx === nx && opts.focus.ny === ny ? opts.focus.dist : null);
    if (road) for (let k = 0; k < NC; k++) if (val[k] === val[k]) val[k] -= road.at(k % nx, (k / nx) | 0);

    // Noise of a cell value, from the road (MAD of cells near the surface), then hysteresis thresholds.
    const near = []; for (let k = 0; k < NC; k++) if (val[k] === val[k] && Math.abs(val[k]) < 0.02) near.push(val[k]);
    const m0 = median(near), sigma = 1.4826 * median(near.map(v => Math.abs(v - m0))) || 0.002;
    const hi = Math.max(minDepthCm / 100, 4 * sigma), lo = Math.min(hi * 0.6, Math.max(0.004, 2 * sigma));

    // Label cells deeper than `lo` (8-connected); keep components that reach `hi` somewhere.
    const label = new Int32Array(NC).fill(-1), comps = [];
    const nb8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (let k0 = 0; k0 < NC; k0++) {
      if (label[k0] !== -1 || !(val[k0] >= lo)) continue;
      const id = comps.length, stack = [k0], cells = []; let deep = false; label[k0] = id;
      while (stack.length) {
        const k = stack.pop(); cells.push(k); if (val[k] >= hi) deep = true;
        const x = k % nx, y = (k / nx) | 0;
        for (const [dx, dy] of nb8) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx; if (label[j] === -1 && val[j] >= lo) { label[j] = id; stack.push(j); } }
      }
      comps.push({ id, cells, deep, filled: [] });
    }
    for (const c of comps) if (!c.deep) { for (const k of c.cells) label[k] = -2; c.cells = []; }

    // No-data cells: those connected to the grid border are outside the scan; enclosed gaps are filled when most of
    // their data neighbours belong to one pothole (the sensor's blind spot under the near rim, missing pixels).
    const empty = k => val[k] !== val[k];
    const outside = new Uint8Array(NC), q = [];
    for (let x = 0; x < nx; x++) for (const y of [0, ny - 1]) { const k = y * nx + x; if (empty(k) && !outside[k]) { outside[k] = 1; q.push(k); } }
    for (let y = 0; y < ny; y++) for (const x of [0, nx - 1]) { const k = y * nx + x; if (empty(k) && !outside[k]) { outside[k] = 1; q.push(k); } }
    while (q.length) {
      const k = q.pop(), x = k % nx, y = (k / nx) | 0;
      for (const [dx, dy] of nb8.slice(0, 4)) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx; if (empty(j) && !outside[j]) { outside[j] = 1; q.push(j); } }
    }
    const seen = new Uint8Array(NC), gapVal = new Float32Array(NC).fill(NaN);
    for (let k0 = 0; k0 < NC; k0++) {
      if (!empty(k0) || outside[k0] || seen[k0]) continue;
      const gap = [], st = [k0], votes = new Map(); let dataNb = 0; seen[k0] = 1;
      while (st.length) {
        const k = st.pop(); gap.push(k);
        const x = k % nx, y = (k / nx) | 0;
        for (const [dx, dy] of nb8) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx;
          if (empty(j)) { if (!outside[j] && !seen[j]) { seen[j] = 1; st.push(j); } }
          else { dataNb++; if (label[j] >= 0) votes.set(label[j], (votes.get(label[j]) || 0) + 1); }
        }
      }
      let bestL = -1, bestV = 0; for (const [l, v] of votes) if (v > bestV) { bestL = l; bestV = v; }
      if (bestL < 0 || bestV < 0.3 * dataNb) continue;
      // Fill inward from the pothole's own cells (mean of already-known neighbours, repeated).
      let todo = gap.slice();
      for (let pass = 0; pass < 200 && todo.length; pass++) {
        const next = [], upd = [];
        for (const k of todo) {
          const x = k % nx, y = (k / nx) | 0; let s = 0, c = 0;
          for (const [dx, dy] of nb8) {
            const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx;
            if (label[j] === bestL) { const v = empty(j) ? gapVal[j] : val[j]; if (v === v) { s += v; c++; } }
          }
          if (c) upd.push([k, s / c]); else next.push(k);
        }
        for (const [k, v] of upd) { gapVal[k] = v; label[k] = bestL; comps[bestL].filled.push(k); }
        if (!upd.length) break;
        todo = next;
      }
    }

    // Describe each pothole.
    const touchesOutside = k => { const x = k % nx, y = (k / nx) | 0; if (x === 0 || y === 0 || x === nx - 1 || y === ny - 1) return true; for (const [dx, dy] of nb8.slice(0, 4)) if (outside[(y + dy) * nx + x + dx]) return true; return false; };
    const cand = [];
    for (const c of comps) {
      if (!c.cells.length) continue;
      const all = c.cells.concat(c.filled), area = all.length * cell * cell;
      if (area * 1e4 < minAreaCm2) continue;
      let vol = 0, su = 0, sv = 0, edge = 0, boundary = 0;
      const ds = [];
      for (const k of all) {
        const v = empty(k) ? gapVal[k] : val[k]; vol += Math.max(0, v) * cell * cell;
        const x = k % nx, y = (k / nx) | 0; su += umin + (x + 0.5) * cell; sv += vmin + (y + 0.5) * cell;
        let isB = false; for (const [dx, dy] of nb8.slice(0, 4)) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny || label[yy * nx + xx] !== c.id) isB = true; }
        if (isB) { boundary++; if (touchesOutside(k)) edge++; }
      }
      for (const k of c.cells) ds.push(val[k]);
      const deepest = percentile(smoothed(c.cells, val, label, c.id, nx, ny), 0.99);
      const steep = rimSlope(all, k => (empty(k) ? gapVal[k] : val[k]), label, c.id, nx, ny, cell);
      const errM = depthError(c, val, label, nx, ny, cell, sigma);
      const rect = orientedRect(all.map(k => [umin + ((k % nx) + 0.5) * cell, vmin + (((k / nx) | 0) + 0.5) * cell]), cell);
      const cu = su / all.length, cv = sv / all.length;
      const centre = [C[0] + cu * e1[0] + cv * e2[0], C[1] + cu * e1[1] + cv * e2[1], C[2] + cu * e1[2] + cv * e2[2]];
      const kg = vol * MATERIAL.compaction * MATERIAL.coldMixTPerM3 * 1000;
      cand.push({
        id: c.id, cells: all.length, widthCm: Math.round(rect.width * 100), lengthCm: Math.round(rect.length * 100), areaCm2: Math.round(area * 1e4),
        maxDepthCm: +(deepest * 100).toFixed(1), depthErrCm: +(errM * 100).toFixed(1), meanDepthCm: +(ds.reduce((a, b) => a + b, 0) / ds.length * 100).toFixed(1),
        volumeL: +(vol * 1000).toFixed(2), coldMixKg: +kg.toFixed(1), coverage: +(c.cells.length / all.length).toFixed(2),
        rimSlope: +steep.toFixed(2), truncated: boundary > 0 && edge / boundary > 0.05, centre: centre.map(v => +v.toFixed(4)), uv: [cu, cv], rect,
        distanceM: origin ? +Math.hypot(centre[0] - origin[0], centre[1] - origin[1], centre[2] - origin[2]).toFixed(2) : null,
      });
    }
    // A pothole has a broken edge. A long shallow dip in the road does not, so it is not offered as one.
    const dips = cand.filter(c => c.rimSlope < MIN_RIM_SLOPE * (c.truncated ? 2 : 1)); if (dips.length) for (let i = cand.length - 1; i >= 0; i--) if (dips.includes(cand[i])) cand.splice(i, 1);
    let best = null; const focus = opts.focus ? opts.focus.tap : null;
    if (focus) {
      const tp = [focus[0] - C[0], focus[1] - C[1], focus[2] - C[2]], tu = dot(e1, tp), tv = dot(e2, tp);
      const nearC = cand.map(c => [c, Math.hypot(c.uv[0] - tu, c.uv[1] - tv)]).filter(x => x[1] < 0.15).sort((a, b) => a[1] - b[1])[0]; best = nearC ? nearC[0] : null;
    }
    if (!best && tap) {
      const tp = [tap[0] - C[0], tap[1] - C[1], tap[2] - C[2]], tu = dot(e1, tp), tv = dot(e2, tp), k = cellOf(tu, tv);
      best = cand.find(c => k >= 0 && label[k] === c.id) || null;
      if (!best) { const nearC = cand.map(c => [c, Math.hypot(c.uv[0] - tu, c.uv[1] - tv)]).filter(x => x[1] < 0.3).sort((a, b) => a[1] - b[1])[0]; best = nearC ? nearC[0] : null; }
      if (!best && cand.length) warnings.push("Nothing deep enough where you aimed; showing the largest depression instead.");
    }
    if (!best && !cand.length && dips.length) warnings.push(dips.some(d => d.truncated)
      ? "The road dips at the edge of the scan. If the pothole is there, centre it and scan again."
      : "The road dips here, but with no broken edge, so it is not counted as a pothole.");
    if (!best) best = cand.slice().sort((a, b) => b.volumeL - a.volumeL)[0] || null;
    if (best && best.truncated) warnings.push("The pothole runs off the edge of the scan: size and volume are lower bounds. Step back or scan wider.");
    if (best && best.coverage < 0.8) warnings.push(`Only ${Math.round(best.coverage * 100)}% of the pothole had depth data; the rest is filled in from its neighbours.`);
    if (plane.rms > 0.006) warnings.push(`The road surface is rough or noisy (${(plane.rms * 1000).toFixed(1)} mm RMS); shallow depths are uncertain.`);
    return {
      plane: { normal: N.map(v => +v.toFixed(5)), d: +D.toFixed(5), inliers: plane.inliers, inlierFraction: +plane.inlierFraction.toFixed(3), rmsMm: +(plane.rms * 1000).toFixed(2), up: upUsed },
      best, candidates: cand, severity: best ? Scan.band(best) : "none",
      grid: { nx, ny, cell, umin, vmin, value: val, gap: gapVal, label, bestId: best ? best.id : -1 },
      basis: { origin: C, e1, e2, normal: N },   // grid u runs along e1, v along e2 (for drawing and for placing the result in 3D)
      quality: { points: n, used: nUse, cellCm: +(cell * 100).toFixed(2), noiseMm: +(sigma * 1000).toFixed(2), thresholdsCm: [+(lo * 100).toFixed(2), +(hi * 100).toFixed(2)] },
      warnings,
    };
  }

  /** Rectangle along the region's principal axes (PCA of the cell centres). For near-round shapes the axes are
   * ill-defined, so the minimum-area rectangle is used instead. Each side grows by one cell (cells have extent). */
  // ---------------- road shape ----------------
  /**
   * Smooth road surface through a grid of depths-below-plane: z = a + bu + cv + du² + euv + fv², fitted by weighted
   * least squares and refitted while cells that lie off the surface (potholes, stones, kerbs) are left out, along with
   * a margin around them. With `dist` (cells from one pothole) nearby road counts most: the weight falls to 1/e at 20 cm. Returns null when too little road is visible, and then the flat plane stands.
   */
  function fitRoadSurface(val, nx, ny, cell, dist = null) {
    const NC = nx * ny, S = Math.max(nx, ny) / 2, X = k => ((k % nx) - nx / 2) / S, Y = k => (((k / nx) | 0) - ny / 2) / S;
    const all = [], clear = 0.04 / cell;   // stay 4 cm clear of the pothole's edge, whose shallow lip is not road
    for (let k = 0; k < NC; k++) if (val[k] === val[k] && Math.abs(val[k]) < 0.15 && !(dist && dist[k] <= clear)) all.push(k);
    if (all.length < 120) return null;
    const basis = (x, y) => [1, x, y, x * x, x * y, y * y];
    const at = (c, k) => { const b = basis(X(k), Y(k)); let z = 0; for (let i = 0; i < 6; i++) z += c[i] * b[i]; return z; };
    const margin = Math.max(1, Math.round(0.02 / cell));
    let coef = null, keep = all.filter(k => Math.abs(val[k]) < 0.015), res = new Float32Array(NC), sig = 0.003;
    for (let pass = 0; pass < 8; pass++) {
      if (keep.length < Math.max(100, 0.2 * all.length)) return null;
      const c = solveLS(keep, k => basis(X(k), Y(k)), k => val[k], 6, dist ? k => Math.exp(-dist[k] * cell / 0.2) : null); if (!c) return null;
      coef = c;
      for (const k of all) res[k] = val[k] - at(coef, k);
      const m = median(keep.map(k => res[k])); sig = Math.max(0.001, 1.4826 * median(keep.map(k => Math.abs(res[k] - m))));
      const lim = Math.max(0.004, 3 * sig), off = new Uint8Array(NC);
      // A lone noisy cell is dropped by itself; a cell whose neighbours are off too takes its margin with it.
      for (const k of all) if (Math.abs(res[k]) > lim) {
        off[k] |= 1; const x = k % nx, y = (k / nx) | 0; let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx; if (val[j] === val[j] && Math.abs(val[j] - at(coef, j)) > lim) n++; }
        if (n >= 5) for (let dy = -margin; dy <= margin; dy++) for (let dx = -margin; dx <= margin; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < nx && yy < ny) off[yy * nx + xx] |= 2; }
      }
      const next = all.filter(k => !off[k]);
      if (next.length === keep.length && pass > 2) break;
      keep = next;
    }
    return { coef, sigma: sig, at: (ix, iy) => at(coef, iy * nx + ix) };
  }
  /** Least squares by normal equations; f(k) gives the row, z(k) the value. */
  function solveLS(keys, f, z, n, w = null) {
    const A = Array.from({ length: n }, () => new Float64Array(n + 1));
    for (const k of keys) { const b = f(k), v = z(k), q = w ? w(k) : 1; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += q * b[i] * b[j]; A[i][n] += q * b[i] * v; } }
    for (let i = 0; i < n; i++) A[i][i] += 1e-6 * A[0][0];
    for (let i = 0; i < n; i++) {
      let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      [A[i], A[p]] = [A[p], A[i]];
      for (let j = 0; j < n; j++) if (j !== i) { const m = A[j][i] / A[i][i]; for (let q = i; q <= n; q++) A[j][q] -= m * A[i][q]; }
    }
    return A.map((row, i) => row[n] / row[i]);
  }
  const MIN_RIM_SLOPE = 0.1;   // 1 cm of depth in 10 cm: gentler than that is a dip in the road, not a pothole
  /** Steepness of a pothole's sides: depth change per metre across 4 cm. The larger of the 75th percentile over all
   *  its cells (bowls) and the median along its edge (flat floors with steep walls). */
  function rimSlope(cells, depth, label, id, nx, ny, cell) {
    const b = Math.max(1, Math.round(0.02 / cell)), out = [], rim = [];
    const at = (x, y) => { if (x < 0 || y < 0 || x >= nx || y >= ny) return NaN; const k = y * nx + x, v = depth(k); return label[k] === id ? v : v === v ? Math.max(0, v) : NaN; };
    for (const k of cells) {
      const x = k % nx, y = (k / nx) | 0; let gx = 0, gy = 0, n = 0;
      for (let o = -1; o <= 1; o++) { gx += (at(x + b, y + o) - at(x - b, y + o)); gy += (at(x + o, y + b) - at(x + o, y - b)); n++; }
      const g = Math.hypot(gx, gy) / n / (2 * b * cell); if (g !== g) continue;
      out.push(g); if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => label[(y + dy) * nx + x + dx] !== id)) rim.push(g);
    }
    return out.length ? Math.max(percentile(out, 0.75), rim.length > 7 ? median(rim) : 0) : 1;
  }
  /** Each cell's value as the median of its 3 × 3 neighbours in the same pothole, so one bad cell cannot set the depth. */
  function smoothed(cells, val, label, id, nx, ny) {
    return cells.map(k => {
      const x = k % nx, y = (k / nx) | 0, a = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const j = yy * nx + xx; if (label[j] === id && val[j] === val[j]) a.push(val[j]); }
      return median(a);
    });
  }
  /**
   * How far the depth could be off, in metres: how uneven the road is just outside the pothole (up to 15 cm from its
   * edge), plus the sensor's own error, taken as 1 cm (published phone LiDAR tests). A guide, not a guarantee.
   */
  function depthError(c, val, label, nx, ny, cell, sigma) {
    const R = Math.max(2, Math.round(0.15 / cell)), sectors = Array.from({ length: 8 }, () => []);
    let sx = 0, sy = 0; for (const k of c.cells) { sx += k % nx; sy += (k / nx) | 0; } sx /= c.cells.length; sy /= c.cells.length;
    let x0 = nx, x1 = 0, y0 = ny, y1 = 0; for (const k of c.cells) { const x = k % nx, y = (k / nx) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (let y = Math.max(0, y0 - R); y <= Math.min(ny - 1, y1 + R); y++) for (let x = Math.max(0, x0 - R); x <= Math.min(nx - 1, x1 + R); x++) {
      const k = y * nx + x; if (label[k] >= 0 || val[k] !== val[k] || Math.abs(val[k]) > 0.05) continue;
      sectors[Math.min(7, Math.floor((Math.atan2(y - sy, x - sx) + Math.PI) / (2 * Math.PI) * 8))].push(val[k]);
    }
    const ring = sectors.filter(a => a.length > 5).map(median), un = ring.length ? Math.sqrt(ring.reduce((s, v) => s + v * v, 0) / ring.length) : 0.01;
    return Math.sqrt(0.01 * 0.01 + un * un + sigma * sigma) * (ring.length < 5 ? 1.5 : 1);
  }

  function orientedRect(pts, cell = 0) {
    if (pts.length < 3) return minAreaRect(pts, cell);
    let mx = 0, my = 0; for (const p of pts) { mx += p[0]; my += p[1]; } mx /= pts.length; my /= pts.length;
    let sxx = 0, sxy = 0, syy = 0; for (const p of pts) { const x = p[0] - mx, y = p[1] - my; sxx += x * x; sxy += x * y; syy += y * y; }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det)), l1 = tr / 2 + disc, l2 = tr / 2 - disc;
    if (!(l1 > 0) || l2 / l1 > 0.95) return minAreaRect(pts, cell);
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(ang), uy = Math.sin(ang);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const h of pts) { const a = h[0] * ux + h[1] * uy, b = -h[0] * uy + h[1] * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    a0 -= cell / 2; a1 += cell / 2; b0 -= cell / 2; b1 += cell / 2;
    const corner = (a, b) => [a * ux - b * uy, a * uy + b * ux], w = a1 - a0, h = b1 - b0;
    return { width: Math.min(w, h), length: Math.max(w, h), angle: ang, corners: [corner(a0, b0), corner(a1, b0), corner(a1, b1), corner(a0, b1)], method: "pca" };
  }

  /** Minimum-area rectangle around cell centres (rotating calipers over the convex hull); each side grows by one cell. */
  function minAreaRect(pts, cell = 0) {
    const hull = convexHull(pts);
    if (hull.length < 3) {
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const a = Math.max(...xs) - Math.min(...xs) + cell, b = Math.max(...ys) - Math.min(...ys) + cell;
      return { width: Math.min(a, b), length: Math.max(a, b), angle: 0, corners: [] };
    }
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i], q = hull[(i + 1) % hull.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 1e-12) continue;
      const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const h of hull) { const a = h[0] * ux + h[1] * uy, b = -h[0] * uy + h[1] * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
      const A = (a1 - a0 + cell) * (b1 - b0 + cell);
      if (!best || A < best.A) best = { A, ux, uy, a0: a0 - cell / 2, a1: a1 + cell / 2, b0: b0 - cell / 2, b1: b1 + cell / 2 };
    }
    const { ux, uy, a0, a1, b0, b1 } = best, w = a1 - a0, h = b1 - b0;
    const corner = (a, b) => [a * ux - b * uy, a * uy + b * ux];
    return { width: Math.min(w, h), length: Math.max(w, h), angle: Math.atan2(uy, ux), corners: [corner(a0, b0), corner(a1, b0), corner(a1, b1), corner(a0, b1)], method: "min-area" };
  }
  function convexHull(pts) {   // Andrew's monotone chain
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const q of p) { while (lower.length >= 2 && cr(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cr(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }

  /** Measure straight from a depth map (camera at the origin). tapPixel {x, y} picks the pothole under that pixel. */
  function measureDepthMap(dm, opts = {}) {
    let bp = backproject({ ...dm, minConfidence: opts.minConfidence ?? 2 });
    let relaxed = false;
    if (dm.confidence && bp.points.length / 3 < 2000 && (opts.minConfidence ?? 2) > 1) { bp = backproject({ ...dm, minConfidence: 1 }); relaxed = true; }
    let tap = opts.tap || null;
    if (!tap && dm.tapPixel) {   // the nearest valid pixel to the tap
      const tx = Math.round(dm.tapPixel.x), ty = Math.round(dm.tapPixel.y); let bd = Infinity;
      for (let j = 0; j < bp.pixels.length; j++) {
        const u = bp.pixels[j] % dm.width, v = (bp.pixels[j] / dm.width) | 0, d2 = (u - tx) ** 2 + (v - ty) ** 2;
        if (d2 < bd && d2 <= 36) { bd = d2; tap = [bp.points[3 * j], bp.points[3 * j + 1], bp.points[3 * j + 2]]; }
      }
    }
    const r = measure(bp.points, { ...opts, origin: [0, 0, 0], tap });
    r.droppedLowConfidence = bp.droppedLowConfidence;
    if (relaxed && r.warnings) r.warnings.push("Few high-confidence depth pixels; medium-confidence pixels were used too.");
    return r;
  }

  // ---------------- file formats ----------------
  const td = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
  function asBytes(input) {
    if (typeof input === "string") return null;
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (input && input.buffer instanceof ArrayBuffer) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new Error("expected text or bytes");
  }
  const sizeOf = input => (typeof input === "string" ? input.length : asBytes(input).byteLength);

  /** PLY point cloud (ASCII, or binary little/big endian with the vertex element first). Faces and colours are ignored. */
  function parsePLY(input, { maxBytes = LIMITS.maxBytes, maxVertices = LIMITS.maxVertices } = {}) {
    if (sizeOf(input) > maxBytes) throw new Error(`file is larger than ${Math.round(maxBytes / 1e6)} MB`);
    const bytes = asBytes(input);
    let headText, bodyStart;
    if (bytes) {
      let end = -1;
      for (let i = 0; i < Math.min(bytes.length, 65536) - 10; i++) if (bytes[i] === 0x65 && String.fromCharCode(...bytes.subarray(i, i + 10)) === "end_header") { end = i + 10; break; }
      if (end < 0) throw new Error("not a PLY file (no end_header)");
      while (end < bytes.length && (bytes[end] === 0x0d || bytes[end] === 0x0a)) { const lf = bytes[end] === 0x0a; end++; if (lf) break; }
      headText = String.fromCharCode(...bytes.subarray(0, end)); bodyStart = end;
    } else {
      const m = /end_header\r?\n/.exec(input); if (!m) throw new Error("not a PLY file (no end_header)");
      headText = input.slice(0, m.index + m[0].length); bodyStart = m.index + m[0].length;
    }
    const lines = headText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines[0] !== "ply") throw new Error("not a PLY file");
    const fmt = (lines.find(l => l.startsWith("format ")) || "").split(/\s+/)[1];
    if (!["ascii", "binary_little_endian", "binary_big_endian"].includes(fmt)) throw new Error("unknown PLY format");
    const elements = [];
    for (const l of lines) {
      const t = l.split(/\s+/);
      if (t[0] === "element") elements.push({ name: t[1], count: +t[2], props: [] });
      else if (t[0] === "property" && elements.length) elements[elements.length - 1].props.push(t[1] === "list" ? { list: true, ct: t[2], it: t[3], name: t[4] } : { type: t[1], name: t[2] });
    }
    const vi = elements.findIndex(e => e.name === "vertex");
    if (vi < 0) throw new Error("PLY has no vertex element");
    const vert = elements[vi], nv = vert.count;
    if (!(nv >= 0) || nv > maxVertices) throw new Error(`PLY has ${nv} vertices; the limit is ${maxVertices}`);
    const ix = ["x", "y", "z"].map(a => vert.props.findIndex(p => p.name === a));
    if (ix.some(i => i < 0)) throw new Error("PLY vertices have no x, y, z");
    const out = new Float64Array(nv * 3);
    if (fmt === "ascii") {
      const body = bytes ? (td ? td.decode(bytes.subarray(bodyStart)) : String.fromCharCode(...bytes.subarray(bodyStart))) : input.slice(bodyStart);
      const rows = body.split(/\r?\n/);
      let r = 0;
      for (let e = 0; e < vi; e++) r += elements[e].count;   // one line per item in ASCII PLY
      for (let k = 0; k < nv; k++, r++) {
        const tok = (rows[r] || "").trim().split(/\s+/); let p = 0; const vals = [];
        for (const pr of vert.props) { if (pr.list) { const c = +tok[p++]; p += c; vals.push(NaN); } else vals.push(+tok[p++]); }
        for (let a = 0; a < 3; a++) { const v = vals[ix[a]]; if (!Number.isFinite(v)) throw new Error(`bad PLY vertex on line ${k + 1}`); out[3 * k + a] = v; }
      }
    } else {
      const le = fmt === "binary_little_endian", dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const SZ = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
      const rd = (t, o) => { switch (t) {
        case "char": case "int8": return dv.getInt8(o); case "uchar": case "uint8": return dv.getUint8(o);
        case "short": case "int16": return dv.getInt16(o, le); case "ushort": case "uint16": return dv.getUint16(o, le);
        case "int": case "int32": return dv.getInt32(o, le); case "uint": case "uint32": return dv.getUint32(o, le);
        case "float": case "float32": return dv.getFloat32(o, le); case "double": case "float64": return dv.getFloat64(o, le);
        default: throw new Error("unknown PLY type " + t); } };
      let off = bodyStart;
      for (let e = 0; e < vi; e++) { if (elements[e].props.some(p => p.list)) throw new Error("binary PLY with list elements before the vertices is not supported"); off += elements[e].count * elements[e].props.reduce((s, p) => s + SZ[p.type], 0); }
      if (vert.props.some(p => p.list)) throw new Error("binary PLY vertices with list properties are not supported");
      const offs = []; let stride = 0; for (const p of vert.props) { if (!SZ[p.type]) throw new Error("unknown PLY type " + p.type); offs.push(stride); stride += SZ[p.type]; }
      if (off + nv * stride > bytes.byteLength) throw new Error("PLY file is truncated");
      for (let k = 0; k < nv; k++) for (let a = 0; a < 3; a++) out[3 * k + a] = rd(vert.props[ix[a]].type, off + k * stride + offs[ix[a]]);
    }
    return { points: out, count: nv, format: "ply-" + fmt };
  }

  /** OBJ: the `v x y z` lines (any colour values after them are ignored). */
  function parseOBJ(input, { maxBytes = LIMITS.maxBytes, maxVertices = LIMITS.maxVertices } = {}) {
    if (sizeOf(input) > maxBytes) throw new Error(`file is larger than ${Math.round(maxBytes / 1e6)} MB`);
    const text = typeof input === "string" ? input : td.decode(asBytes(input));
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      if (line.charCodeAt(0) !== 118 || (line[1] !== " " && line[1] !== "\t")) continue;   // "v "
      const t = line.trim().split(/\s+/), x = +t[1], y = +t[2], z = +t[3];
      if (![x, y, z].every(Number.isFinite)) throw new Error("bad OBJ vertex: " + line.slice(0, 40));
      if (out.length / 3 >= maxVertices) throw new Error(`OBJ has more than ${maxVertices} vertices`);
      out.push(x, y, z);
    }
    if (!out.length) throw new Error("no vertices (v lines) in the OBJ file");
    return { points: Float64Array.from(out), count: out.length / 3, format: "obj" };
  }

  // Compact JSON depth format ("fallguard-depth", version 1), written by ios/FallGuardDepth:
  //   { format, version, kind: "depthmap", width, height, intrinsics: {fx, fy, cx, cy} (depth-map pixels),
  //     depth: {encoding: "float32le-base64", data} (metres along the optical axis), confidence?: {encoding: "uint8-base64", data},
  //     tapPixel?: {x, y} }
  //   or { format, version, kind: "points", points: {encoding: "float32le-base64", data} (x,y,z metres), up?, origin?, tap? }
  //   plus optional location {lat, lon}, source, device, frames, capturedAt and measurement (what the phone computed).
  const b64dec = s => { const bin = typeof atob === "function" ? atob(s) : Buffer.from(s, "base64").toString("binary"); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const b64enc = u => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return typeof btoa === "function" ? btoa(s) : Buffer.from(s, "binary").toString("base64"); };
  function f32(field, max) {
    if (Array.isArray(field)) { if (field.length > max) throw new Error("array too long"); return Float32Array.from(field, Number); }
    if (!field || field.encoding !== "float32le-base64" || typeof field.data !== "string") throw new Error("expected {encoding: 'float32le-base64', data}");
    if (field.data.length > max * 4 * 1.4 + 8) throw new Error("data too long");
    const u = b64dec(field.data), dv = new DataView(u.buffer), n = u.length >> 2, out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = dv.getFloat32(4 * i, true);
    return out;
  }
  const vec3 = a => (Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? a.map(Number) : null);
  function parseDepthJSON(input, { maxBytes = LIMITS.maxBytes } = {}) {
    if (typeof input === "string" && input.length > maxBytes) throw new Error("file too large");
    const o = typeof input === "string" ? JSON.parse(input) : input;
    if (!o || o.format !== "fallguard-depth" || o.version !== 1) throw new Error("not a fallguard-depth v1 file");
    const loc = o.location && Number.isFinite(o.location.lat) && Number.isFinite(o.location.lon) && Math.abs(o.location.lat) <= 90 && Math.abs(o.location.lon) <= 180 ? { lat: o.location.lat, lon: o.location.lon } : null;
    const meta = { location: loc, source: typeof o.source === "string" ? o.source.slice(0, 40) : null, device: typeof o.device === "string" ? o.device.slice(0, 60) : null, frames: Number.isFinite(o.frames) ? o.frames : null, measurement: o.measurement && typeof o.measurement === "object" ? o.measurement : null };
    if (o.kind === "points") {
      const points = f32(o.points, LIMITS.maxVertices * 3);
      if (points.length % 3) throw new Error("points length must be a multiple of 3");
      return { kind: "points", points, up: vec3(o.up), origin: vec3(o.origin), tap: vec3(o.tap), ...meta };
    }
    if (o.kind !== "depthmap") throw new Error("kind must be depthmap or points");
    const width = o.width | 0, height = o.height | 0;
    if (!(width > 0 && height > 0 && width * height <= LIMITS.maxDepthPixels)) throw new Error("bad width/height");
    const k = o.intrinsics || {}, depth = f32(o.depth, width * height);
    if (depth.length !== width * height) throw new Error("depth has the wrong length");
    let confidence = null;
    if (o.confidence) { if (o.confidence.encoding !== "uint8-base64") throw new Error("confidence must be uint8-base64"); confidence = b64dec(o.confidence.data); if (confidence.length !== width * height) throw new Error("confidence has the wrong length"); }
    const tapPixel = o.tapPixel && Number.isFinite(o.tapPixel.x) && Number.isFinite(o.tapPixel.y) ? { x: o.tapPixel.x, y: o.tapPixel.y } : null;
    return { kind: "depthmap", width, height, fx: +k.fx, fy: +k.fy, cx: +k.cx, cy: +k.cy, depth, confidence, tapPixel, ...meta };
  }
  function toDepthJSON(dm, extra = {}) {
    const f = new Uint8Array(new Float32Array(dm.depth).buffer);
    return JSON.stringify({ format: "fallguard-depth", version: 1, kind: "depthmap", width: dm.width, height: dm.height,
      intrinsics: { fx: dm.fx, fy: dm.fy, cx: dm.cx, cy: dm.cy }, depth: { encoding: "float32le-base64", data: b64enc(f) },
      ...(dm.confidence ? { confidence: { encoding: "uint8-base64", data: b64enc(Uint8Array.from(dm.confidence)) } } : {}),
      ...(dm.tapPixel ? { tapPixel: dm.tapPixel } : {}), ...extra });
  }
  function toPLY(points) {
    const n = points.length / 3, rows = [];
    for (let i = 0; i < n; i++) rows.push(`${points[3 * i].toFixed(5)} ${points[3 * i + 1].toFixed(5)} ${points[3 * i + 2].toFixed(5)}`);
    return `ply\nformat ascii 1.0\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nend_header\n${rows.join("\n")}\n`;
  }

  /** Read a file by name: .ply, .obj or .json (fallguard-depth). Returns { kind, … } ready for measureLoaded(). */
  function parseFile(name, content) {
    const ext = String(name).toLowerCase().split(".").pop();
    if (ext === "ply") return { kind: "points", ...parsePLY(content) };
    if (ext === "obj") return { kind: "points", ...parseOBJ(content) };
    if (ext === "json") return parseDepthJSON(typeof content === "string" ? content : td.decode(asBytes(content)));
    throw new Error("use a .ply, .obj or .json file");
  }
  function measureLoaded(d, opts = {}) {
    if (d.kind === "depthmap") return measureDepthMap(d, opts);
    return measure(d.points, { up: d.up || undefined, origin: d.origin || undefined, tap: d.tap || undefined, cropRadiusM: d.tap ? 2.5 : null, ...opts });
  }

  // ---------------- SIMULATED scans for tests and the demo button ----------------
  /**
   * SIMULATED depth map of a road with pothole(s), as a LiDAR phone would see it: phone `heightM` above the road,
   * pitched `pitchDeg` down, rolled `rollDeg`; the road has a cross slope and a grade; Gaussian noise, outlier
   * spikes (mostly flagged low confidence) and missing pixels. Rays are marched against the height field, so the
   * near wall's blind spot is real. Returns the map, the intrinsics and the true size of each hole.
   * Uneven roads and sensors: crownX and sagZ curve the road across and along (1/m, height = −crownX·X² − sagZ·Z²),
   * waveM is the height of long, gentle waves (rutting, settled patches) and waveLenM their length, and warpM is a slow
   * depth error across the sensor's image.
   * holes: [{ x (lateral m), z (forward m along the road from below the phone), rx, rz (semi-axes m), depthCm,
   *          profile: "bowl" (depth·(1 − e²)) | "flat" (vertical walls) | "cone" (straight sides to one deep point), rotDeg }]
   */
  function syntheticDepthMap({ width = 256, height = 192, hfovDeg = 60, heightM = 1.0, pitchDeg = 65, rollDeg = 0, slopeX = 0, slopeZ = 0,
    holes = null, crownX = 0, sagZ = 0, waveM = 0, waveLenM = 1.6, warpM = 0, noiseM = 0.004, outlierFrac = 0.01, missingFrac = 0.03, seed = 7 } = {}) {
    const rand = rng(seed), gauss = () => { let u = 0, v = 0; while (u === 0) u = rand(); v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const th = pitchDeg * Math.PI / 180, ro = rollDeg * Math.PI / 180;
    const fx = 0.5 * width / Math.tan(hfovDeg * Math.PI / 360), fy = fx, cx = width / 2, cy = height / 2;
    const fwd = [0, -Math.sin(th), Math.cos(th)], dn0 = [0, -Math.cos(th), -Math.sin(th)], rt0 = [1, 0, 0];
    const rt = rt0.map((v, i) => Math.cos(ro) * v + Math.sin(ro) * dn0[i]), dn = dn0.map((v, i) => -Math.sin(ro) * rt0[i] + Math.cos(ro) * v);
    holes = holes || [{ x: 0, z: heightM / Math.tan(th), rx: 0.25, rz: 0.3, depthCm: 6, profile: "bowl" }];
    const depAt = (X, Z) => {
      let m = 0;
      for (const h of holes) {
        const a = (h.rotDeg || 0) * Math.PI / 180, dx = X - h.x, dz = Z - h.z, lx = dx * Math.cos(a) + dz * Math.sin(a), lz = -dx * Math.sin(a) + dz * Math.cos(a);
        const e = (lx / h.rx) ** 2 + (lz / h.rz) ** 2;
        if (e < 1) m = Math.max(m, h.depthCm / 100 * (h.profile === "flat" ? 1 : h.profile === "cone" ? 1 - Math.sqrt(e) : 1 - e * e));
      }
      return m;
    };
    const uneven = crownX || sagZ || waveM, w1 = rand() * 6.283, w2 = rand() * 6.283, kw = 2 * Math.PI / waveLenM;
    const surf = (X, Z) => slopeX * X + slopeZ * Z + (uneven ? -crownX * X * X - sagZ * Z * Z + waveM * Math.sin(kw * X + w1) * Math.cos(0.7 * kw * Z + w2) : 0);
    const depth = new Float32Array(width * height), confidence = new Uint8Array(width * height);
    for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) {
      const i = v * width + u, a = (u + 0.5 - cx) / fx, b = (v + 0.5 - cy) / fy;
      const dir = [a * rt[0] + b * dn[0] + fwd[0], a * rt[1] + b * dn[1] + fwd[1], a * rt[2] + b * dn[2] + fwd[2]];
      const den = slopeX * dir[0] + slopeZ * dir[2] - dir[1];   // ray y(t) = h + t·dir.y meets y = sX·X + sZ·Z
      if (den <= 1e-6) { depth[i] = 0; continue; }
      let t = (heightM - (uneven ? 0.12 : 0)) / den;   // start above an uneven surface and march down to it
      const below = t => { const X = t * dir[0], Z = t * dir[2]; return heightM + t * dir[1] <= surf(X, Z) - depAt(X, Z); };
      if (!below(t)) {
        const dt = 0.002 / Math.hypot(...dir); let t1 = t, hit = false;
        for (let k = 0; k < 400; k++) { t1 += dt; if (below(t1)) { hit = true; break; } }
        if (hit) { let lo = t1 - dt, hi = t1; for (let k = 0; k < 20; k++) { const mid = (lo + hi) / 2; if (below(mid)) hi = mid; else lo = mid; } t = hi; }
      }
      if (warpM) t += warpM * Math.sin(2.2 * u / width * Math.PI + w1) * Math.sin(1.7 * v / height * Math.PI + w2);
      let d = t + gauss() * noiseM, c = 2;
      const r = rand();
      if (r < outlierFrac) { d = t + (rand() - 0.5) * 0.6; c = rand() < 0.7 ? 0 : 1; }
      else if (r < outlierFrac + missingFrac) { d = 0; c = 0; }
      else if (r < outlierFrac + missingFrac + 0.05) c = 1;
      depth[i] = d; confidence[i] = c;
    }
    const truth = holes.map(h => ({
      widthCm: 2 * Math.min(h.rx, h.rz) * 100, lengthCm: 2 * Math.max(h.rx, h.rz) * 100, maxDepthCm: h.depthCm, areaCm2: Math.PI * h.rx * h.rz * 1e4,
      volumeL: (h.profile === "flat" ? Math.PI : h.profile === "cone" ? Math.PI / 3 : 2 * Math.PI / 3) * h.rx * h.rz * h.depthCm / 100 * 1000,
    }));
    // True road normal in camera coordinates (x right, y down, z forward).
    const nw = norm([-slopeX, 1, -slopeZ]), normalCam = [dot(nw, rt), dot(nw, dn), dot(nw, fwd)];
    return { simulated: true, width, height, fx, fy, cx, cy, depth, confidence, truth, normalCam };
  }
  /** SIMULATED point cloud in a y-up world frame (as a scanner app would export it), from syntheticDepthMap. */
  function syntheticCloud(opts = {}) {
    const dm = syntheticDepthMap(opts), bp = backproject({ ...dm, minConfidence: 0 }), p = bp.points;
    const th = (opts.pitchDeg ?? 65) * Math.PI / 180, h = opts.heightM ?? 1.0, out = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 3) {   // camera (right, down, forward) → world (x right, y up, z forward), no roll
      const x = p[i], y = p[i + 1], z = p[i + 2];
      out[i] = x; out[i + 1] = h - y * Math.cos(th) - z * Math.sin(th); out[i + 2] = -y * Math.sin(th) + z * Math.cos(th);
    }
    return { simulated: true, points: out, truth: dm.truth };
  }

  return { MATERIAL, LIMITS, backproject, backprojectView, fitPlane, measure, measureDepthMap, orientedRect, minAreaRect, convexHull, eigSym3,
    parsePLY, parseOBJ, parseDepthJSON, toDepthJSON, toPLY, parseFile, measureLoaded, syntheticDepthMap, syntheticCloud, rng };
});
