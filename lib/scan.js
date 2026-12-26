/* Pothole scan geometry. Pure functions, used by public/scan.html and tested in tests/scan.test.js.
 *
 * Camera model: the phone is held at height h (m) above the road, pitched down by θ (from the phone's tilt sensor),
 * with vertical / horizontal fields of view vfov / hfov. A pixel's ray hits the flat road at a known point, so we can
 *   1. draw a true-scale ground grid (25 cm cells) over the photo, and
 *   2. measure a pothole's width and length in cm.
 *
 * Depth: a monocular depth model (Depth Anything) gives disparity only up to an unknown scale and shift:
 *   D_pred = s · (1 / z) + t,  z = distance along the camera axis.
 * For the flat road, 1/z is known from the geometry: 1/z_plane = (sinθ + v'·cosθ) / h, where v' is the pixel's
 * normalised row. Fitting s and t on road pixels calibrates the model to metres. A pixel that looks farther than
 * the road plane lies below the surface by  depth = h · (z_pred / z_plane − 1).
 *
 * The road itself is read from the picture, not assumed. The disparity of any flat surface is a straight ramp across
 * the image, whatever the phone's tilt, so a ramp is fitted to the road pixels: its direction gives the phone's
 * sideways tilt and its steepness gives s. A gentle curve on top follows the model's own distortion and a crowned road.
 * Depth is measured against that fitted road, which is refitted from the 45 cm around the pothole. A patch counts only
 * if it is deeper than the depth map's own noise, has a broken edge, and lies fully inside the picture.
 * Accuracy is limited by the model and by the height/tilt assumptions, so results are shown as approximate. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GHScan = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const rad = d => d * Math.PI / 180;

  function camera({ W, H, heightM = 1.3, pitchDeg = 50, vfovDeg = 60, hfovDeg = null, rollDeg = 0 }) {
    const tv = Math.tan(rad(vfovDeg) / 2);
    const th = hfovDeg ? Math.tan(rad(hfovDeg) / 2) : tv * W / H;
    return { W, H, h: heightM, th, tv, sin: Math.sin(rad(pitchDeg)), cos: Math.cos(rad(pitchDeg)), rs: Math.sin(rad(rollDeg)), rc: Math.cos(rad(rollDeg)) };
  }

  /** Pixel → point on the road plane. Returns null if the ray does not hit the road ahead. */
  function pixelToGround(c, x, y) {
    const u0 = (2 * x / c.W - 1) * c.th, v0 = (2 * y / c.H - 1) * c.tv;
    const u = u0 * c.rc - v0 * c.rs, v = u0 * c.rs + v0 * c.rc;   // undo the phone's sideways tilt
    const down = c.sin + v * c.cos;                 // ∝ 1/z on the plane
    if (down <= 1e-4) return null;
    const z = c.h / down;                           // distance along the camera axis
    return { X: z * u, Z: z * (c.cos - v * c.sin), z, invZ: down / c.h };
  }

  /** Road point (X lateral m, Z forward m) → pixel, or null if behind / out of view. */
  function groundToPixel(c, X, Z) {
    const z = Z * c.cos + c.h * c.sin, yc = c.h * c.cos - Z * c.sin;
    if (z <= 1e-3) return null;
    const u = X / z, v = yc / z;
    return { x: ((u * c.rc + v * c.rs) / c.th + 1) * c.W / 2, y: ((v * c.rc - u * c.rs) / c.tv + 1) * c.H / 2 };
  }

  /** Grid lines (pixel polylines) every `step` m, from `near` to `far` ahead and ±`half` sideways. */
  function gridLines(c, { step = 0.25, near = 0.5, far = 4, half = 1.5 } = {}) {
    const lines = [];
    for (let Z = near; Z <= far + 1e-9; Z += step) lines.push([groundToPixel(c, -half, Z), groundToPixel(c, half, Z)]);
    for (let X = -half; X <= half + 1e-9; X += step) {
      const pts = []; for (let Z = near; Z <= far + 1e-9; Z += step / 2) pts.push(groundToPixel(c, X, Z));
      lines.push(pts);
    }
    return lines.map(l => l.filter(Boolean)).filter(l => l.length > 1);
  }

  /** Least squares: rows f(i) (n values), targets z(i). */
  function solveLS(idx, f, z, n) {
    const A = Array.from({ length: n }, () => new Float64Array(n + 1));
    for (const i of idx) { const b = f(i), v = z(i); for (let a = 0; a < n; a++) { for (let c = 0; c < n; c++) A[a][c] += b[a] * b[c]; A[a][n] += b[a] * v; } }
    for (let a = 1; a < n; a++) A[a][a] += 1e-7 * idx.length;
    for (let i = 0; i < n; i++) {
      let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      [A[i], A[p]] = [A[p], A[i]];
      for (let j = 0; j < n; j++) if (j !== i) { const m = A[j][i] / A[i][i]; for (let q = i; q <= n; q++) A[j][q] -= m * A[i][q]; }
    }
    return A.map((row, i) => row[n] / row[i]);
  }

  /**
   * Find the pothole in a disparity map.
   * disp: Float32Array/array (w*h, row-major, larger = closer) at analysis resolution w×h; cam must use W=w, H=h.
   * strict: false gives the rules as they were before 26 Dec 2026, for tools/eval-potholes.js.
   * tap: optional {x, y} in analysis pixels to pick the component the user tapped.
   */
  function analyze(disp, cam, { tap = null, minDepthCm = 1.5, near = 0.4, far = 5, half = 2.2, strict = true } = {}) {
    const { W: w, H: h } = cam, N = w * h;
    const U = i => (2 * ((i % w) + 0.5) / w - 1) * cam.th, V = i => (2 * (((i / w) | 0) + 0.5) / h - 1) * cam.tv;
    const g = new Array(N);
    const locate = c => {
      const road = [];
      for (let i = 0; i < N; i++) {
        const p = pixelToGround(c, (i % w) + 0.5, ((i / w) | 0) + 0.5); g[i] = p;
        if (p && p.Z >= near && p.Z <= far && Math.abs(p.X) <= half) road.push(i);
      }
      return road;
    };
    let road = locate(cam);
    if (road.length < 50) return { error: "Point the camera at the road ahead (not the sky)." };

    // Robust fits: fit, drop what lies off the road (the pothole, kerbs, objects), refit. First the straight ramp.
    const med = a => { const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };
    const fit = (f, n, start, passes) => {
      let idx = start, c = null;
      for (let pass = 0; pass < passes; pass++) {
        const next = solveLS(idx, f, i => disp[i], n); if (!next) return null; c = next;
        const res = i => { const b = f(i); let z = 0; for (let a = 0; a < n; a++) z += c[a] * b[a]; return disp[i] - z; };
        const lim = 2.5 * 1.4826 * med(road.map(i => Math.abs(res(i)))) + 1e-9;
        idx = road.filter(i => Math.abs(res(i)) <= lim);
        if (idx.length < 40) return null;
      }
      return { c, idx };
    };
    const ramp = i => [1, U(i), V(i)];
    let lin = fit(ramp, 3, road, 6);
    if (!lin) return { error: "Road not visible enough to calibrate." };
    const [, gu, gv] = lin.c, slope = Math.hypot(gu, gv), rollDeg = Math.atan2(gu, gv) * 180 / Math.PI;
    if (gv <= 0 || slope < 1e-9) return { error: "Depth model output does not match a road surface; try again from a steadier angle." };
    if (Math.abs(rollDeg) > 25) return { error: "The phone looks tilted sideways. Hold it level and scan again." };
    cam = { ...cam, rs: Math.sin(rad(rollDeg)), rc: Math.cos(rad(rollDeg)) };
    road = locate(cam);   // the same road, now with the sideways tilt undone
    if (road.length < 50) return { error: "Point the camera at the road ahead (not the sky)." };
    const s = slope * cam.h / cam.cos, t = lin.c[0] - s * cam.sin / cam.h;
    const curve = i => { const u = U(i), v = V(i); return [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v]; };
    const inRoad = new Uint8Array(N); for (const i of road) inRoad[i] = 1;
    const wide = fit(curve, 10, lin.idx.filter(i => g[i]), 6) || { c: [...lin.c, 0, 0, 0, 0, 0, 0, 0] };
    const first = segment(wide.c);
    if (!first.best) return result(first);
    // Second look: refit the road from the 45 cm around this pothole, never from the pothole itself.
    const inHole = i => first.lab[i] === first.best.id, c0 = first.best.centre, reach = 0.45 + Math.max(first.best.widthCm, first.best.lengthCm) / 200;
    const rim = dilate(first.lab, first.best.id, 3), ring = road.filter(i => !rim[i] && Math.hypot(g[i].X - c0.X, g[i].Z - c0.Z) < reach);
    const small = i => curve(i).slice(0, 6);
    const near6 = ring.length > 150 ? fitOn(ring, small, 6) : null;
    if (!near6) return result(first);
    const again = segment([...near6, 0, 0, 0, 0], c0, reach);
    return result(again.best && road.some(i => inHole(i) && again.lab[i] === again.best.id) ? again : first);

    function fitOn(set, f, n) {
      let idx = set, c = null;
      for (let pass = 0; pass < 4; pass++) {
        c = solveLS(idx, f, i => disp[i], n); if (!c) return null;
        const res = i => { const b = f(i); let z = 0; for (let a = 0; a < n; a++) z += c[a] * b[a]; return Math.abs(disp[i] - z); };
        const lim = 3 * 1.4826 * med(set.map(res)) + 1e-9; idx = set.filter(i => res(i) <= lim); if (idx.length < 60) return null;
      }
      return c;
    }
    function dilate(lab, id, n) {
      let m = new Uint8Array(N); for (let i = 0; i < N; i++) if (lab[i] === id) m[i] = 1;
      for (let k = 0; k < n; k++) { const o = m.slice(); for (let i = 0; i < N; i++) if (m[i]) { const x = i % w; if (x) o[i - 1] = 1; if (x < w - 1) o[i + 1] = 1; if (i >= w) o[i - w] = 1; if (i < N - w) o[i + w] = 1; } m = o; }
      return m;
    }
    function result(q) { return { fit: { s, t }, rollDeg: +rollDeg.toFixed(1), depth: q.depth, labels: q.lab, candidates: q.cands, best: q.best, cutOff: q.cut > 0 && !q.best, severity: q.best ? band(q.best) : "none" }; }

    function segment(coef, about = null, within = 0) {
    // Per-pixel depth below the fitted road (cm).
    const depth = new Float32Array(N), signed = [];
    for (const i of road) {
      if (about && Math.hypot(g[i].X - about.X, g[i].Z - about.Z) > within) continue;
      const b = curve(i); let flat = -t; for (let a = 0; a < 10; a++) flat += coef[a] * b[a];
      const dv = disp[i] - t; if (dv <= 1e-6 || flat <= 1e-6) continue;
      const d = cam.h * (flat / dv - 1) * 100; signed.push(Math.abs(d)); depth[i] = Math.max(0, d);
    }
    // Noise of the depth map on plain road sets how deep a patch must be before it counts.
    const sigma = 1.4826 * med(signed), least = Math.max(minDepthCm, Math.min(4, 3.5 * sigma)), edge = Math.min(least * 0.6, Math.max(0.5, 2 * sigma));   // grow out to the shallow lip

    // Connected components of "below the surface" pixels.
    const lab = new Int32Array(N).fill(-1), comps = [];
    for (const i0 of road) {
      if (lab[i0] !== -1 || depth[i0] < least) continue;
      const id = comps.length, stack = [i0], px = []; lab[i0] = id;
      while (stack.length) {
        const i = stack.pop(); px.push(i);
        const x = i % w, y = (i / w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx; if (lab[j] === -1 && inRoad[j] && depth[j] >= edge) { lab[j] = id; stack.push(j); }
        }
      }
      comps.push(px);
    }
    const describe = (px, id) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, bx0 = w, by0 = h, bx1 = 0, by1 = 0, area = 0;
      const ds = [];
      for (const i of px) {
        const p = g[i]; minX = Math.min(minX, p.X); maxX = Math.max(maxX, p.X); minZ = Math.min(minZ, p.Z); maxZ = Math.max(maxZ, p.Z);
        const x = i % w, y = (i / w) | 0; bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
        ds.push(depth[i]);
        // ground footprint of one pixel ≈ (z·2·th/w) × (dZ per row)
        const q = g[i + w]; area += (p.z * 2 * cam.th / w) * (q ? Math.abs(q.Z - p.Z) : 0);
      }
      ds.sort((a, b) => a - b);
      // How steep its sides are, in cm of depth per cm of road: a pothole has a broken edge, a dip does not.
      const st = []; for (const i of px) {
        const x = i % w; if (x < 2 || x > w - 3 || i < 2 * w || i >= N - 2 * w || !g[i - 2] || !g[i + 2] || !g[i - 2 * w] || !g[i + 2 * w]) continue;
        st.push(Math.hypot((depth[i + 2] - depth[i - 2]) / (g[i + 2].X - g[i - 2].X || 1), (depth[i + 2 * w] - depth[i - 2 * w]) / (g[i + 2 * w].Z - g[i - 2 * w].Z || 1)) / 100);
      }
      return {
        id, pixels: px.length, rimSlope: st.length ? +st.sort((a, b) => a - b)[Math.floor(st.length * 0.75)].toFixed(2) : 1, centre: { X: (minX + maxX) / 2, Z: (minZ + maxZ) / 2 }, widthCm: Math.round((maxX - minX) * 100), lengthCm: Math.round((maxZ - minZ) * 100),
        areaCm2: Math.round(area * 1e4), maxDepthCm: +ds[Math.floor(ds.length * 0.9)].toFixed(1), meanDepthCm: +(ds.reduce((a, b) => a + b, 0) / ds.length).toFixed(1),
        distanceM: +((minZ + maxZ) / 2).toFixed(2), bbox: [bx0, by0, bx1, by1],
      };
    };
    const minPx = Math.max(12, N * 0.0015);
    let cands = comps.map(describe).filter(c => c.pixels >= minPx && c.rimSlope >= 0.12 && (!strict || c.rimSlope >= 0.17 || c.pixels >= N * 0.003));   // a faint patch must also be large
    // One that touches the edge of the picture counts only if it is clearly a hole: the model is least reliable there.
    for (const c of cands) c.truncated = c.bbox[0] < 2 || c.bbox[1] < 2 || c.bbox[2] > w - 3 || c.bbox[3] > h - 3;
    const all = cands.length; cands = cands.filter(c => !c.truncated || (c.rimSlope >= 0.3 && Math.min(c.widthCm, c.lengthCm) >= 20 && (!strict || c.maxDepthCm >= 5)));
    const cut = all - cands.length;
    let best = null;
    if (about) best = cands.slice().sort((a, b) => Math.hypot(a.centre.X - about.X, a.centre.Z - about.Z) - Math.hypot(b.centre.X - about.X, b.centre.Z - about.Z))[0] || null;
    else if (tap) { const l = lab[Math.round(tap.y) * w + Math.round(tap.x)]; best = cands.find(c => c.id === l) || null; }
    if (!best) best = cands.sort((a, b) => b.areaCm2 * b.meanDepthCm - a.areaCm2 * a.meanDepthCm)[0] || null;
    return { depth, lab, cands, best, cut };
    }
  }

  /** Our severity bands (not an official standard). */
  function band(p) {
    if (p.maxDepthCm >= 7.5 || (p.maxDepthCm >= 5 && p.widthCm >= 60)) return "high";
    if (p.maxDepthCm >= 4 || p.widthCm >= 40) return "medium";
    return "low";
  }

  /** Measurements for a user-drawn box (manual mode, no depth model). */
  function measureBox(cam, [x0, y0, x1, y1]) {
    const pts = [[x0, y1], [x1, y1], [x0, y0], [x1, y0]].map(([x, y]) => pixelToGround(cam, x, y));
    if (pts.some(p => !p)) return null;
    const Xs = pts.map(p => p.X), Zs = pts.map(p => p.Z);
    return { widthCm: Math.round((Math.max(...Xs) - Math.min(...Xs)) * 100), lengthCm: Math.round((Math.max(...Zs) - Math.min(...Zs)) * 100), distanceM: +((Math.max(...Zs) + Math.min(...Zs)) / 2).toFixed(2) };
  }

  /** Synthetic disparity for tests and the offline demo: flat road + an elliptical pothole. */
  function syntheticDisparity(cam, { cx = 0, cz = 1.6, rx = 0.25, rz = 0.3, depthCm = 6, s = 2.5, t = 0.15, noise = 0 } = {}) {
    const { W: w, H: h } = cam, d = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = pixelToGround(cam, x + 0.5, y + 0.5);
      if (!p) { d[y * w + x] = t + 0.01; continue; }
      const e = ((p.X - cx) / rx) ** 2 + ((p.Z - cz) / rz) ** 2;
      const dep = e < 1 ? depthCm / 100 * (1 - e * 0.6) : 0;            // bowl shape
      const z = p.z * (1 + dep / cam.h);
      d[y * w + x] = s / z + t + (noise ? (Math.random() - 0.5) * noise : 0);
    }
    return d;
  }

  return { camera, pixelToGround, groundToPixel, gridLines, analyze, measureBox, band, syntheticDisparity };
});
