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
 * Accuracy is limited by the model and by the height/tilt assumptions, so results are shown as approximate. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GHScan = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const rad = d => d * Math.PI / 180;

  function camera({ W, H, heightM = 1.3, pitchDeg = 50, vfovDeg = 60, hfovDeg = null }) {
    const tv = Math.tan(rad(vfovDeg) / 2);
    const th = hfovDeg ? Math.tan(rad(hfovDeg) / 2) : tv * W / H;
    return { W, H, h: heightM, th, tv, sin: Math.sin(rad(pitchDeg)), cos: Math.cos(rad(pitchDeg)) };
  }

  /** Pixel → point on the road plane. Returns null if the ray does not hit the road ahead. */
  function pixelToGround(c, x, y) {
    const u = (2 * x / c.W - 1) * c.th, v = (2 * y / c.H - 1) * c.tv;
    const down = c.sin + v * c.cos;                 // ∝ 1/z on the plane
    if (down <= 1e-4) return null;
    const z = c.h / down;                           // distance along the camera axis
    return { X: z * u, Z: z * (c.cos - v * c.sin), z, invZ: down / c.h };
  }

  /** Road point (X lateral m, Z forward m) → pixel, or null if behind / out of view. */
  function groundToPixel(c, X, Z) {
    const z = Z * c.cos + c.h * c.sin, yc = c.h * c.cos - Z * c.sin;
    if (z <= 1e-3) return null;
    return { x: (X / z / c.th + 1) * c.W / 2, y: (yc / z / c.tv + 1) * c.H / 2 };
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

  /**
   * Find the pothole in a disparity map.
   * disp: Float32Array/array (w*h, row-major, larger = closer) at analysis resolution w×h; cam must use W=w, H=h.
   * tap: optional {x, y} in analysis pixels to pick the component the user tapped.
   */
  function analyze(disp, cam, { tap = null, minDepthCm = 1.5, near = 0.4, far = 5, half = 2.2 } = {}) {
    const { W: w, H: h } = cam, N = w * h;
    const g = new Array(N);
    const road = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = pixelToGround(cam, x + 0.5, y + 0.5), i = y * w + x;
      g[i] = p;
      if (p && p.Z >= near && p.Z <= far && Math.abs(p.X) <= half) road.push(i);
    }
    if (road.length < 50) return { error: "Point the camera at the road ahead (not the sky)." };

    // Robust least squares D = s·invZ + t: fit, drop the worst 25 % (the pothole, kerbs, objects), refit.
    let idx = road, s = 0, t = 0;
    for (let pass = 0; pass < 3; pass++) {
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const i of idx) { const xv = g[i].invZ, yv = disp[i]; n++; sx += xv; sy += yv; sxx += xv * xv; sxy += xv * yv; }
      const den = n * sxx - sx * sx; if (Math.abs(den) < 1e-12) return { error: "Road not visible enough to calibrate." };
      s = (n * sxy - sx * sy) / den; t = (sy - s * sx) / n;
      if (pass < 2) {
        const res = road.map(i => [i, Math.abs(disp[i] - (s * g[i].invZ + t))]).sort((a, b) => a[1] - b[1]);
        idx = res.slice(0, Math.floor(res.length * 0.75)).map(r => r[0]);
      }
    }
    if (s <= 0) return { error: "Depth model output does not match a road surface; try again from a steadier angle." };

    // Per-pixel depth below the road plane (cm).
    const depth = new Float32Array(N);
    const inRoad = new Uint8Array(N); for (const i of road) inRoad[i] = 1;
    for (const i of road) {
      const dv = disp[i] - t; if (dv <= 1e-6) continue;
      const zPred = s / dv, zPlane = 1 / g[i].invZ;
      depth[i] = Math.max(0, cam.h * (zPred / zPlane - 1) * 100);
    }

    // Connected components of "below the surface" pixels.
    const lab = new Int32Array(N).fill(-1), comps = [];
    for (const i0 of road) {
      if (lab[i0] !== -1 || depth[i0] < minDepthCm) continue;
      const id = comps.length, stack = [i0], px = []; lab[i0] = id;
      while (stack.length) {
        const i = stack.pop(); px.push(i);
        const x = i % w, y = (i / w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx; if (lab[j] === -1 && inRoad[j] && depth[j] >= minDepthCm) { lab[j] = id; stack.push(j); }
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
      return {
        id, pixels: px.length, widthCm: Math.round((maxX - minX) * 100), lengthCm: Math.round((maxZ - minZ) * 100),
        areaCm2: Math.round(area * 1e4), maxDepthCm: +ds[Math.floor(ds.length * 0.9)].toFixed(1), meanDepthCm: +(ds.reduce((a, b) => a + b, 0) / ds.length).toFixed(1),
        distanceM: +((minZ + maxZ) / 2).toFixed(2), bbox: [bx0, by0, bx1, by1],
      };
    };
    const minPx = Math.max(12, N * 0.0015);
    const cands = comps.map(describe).filter(c => c.pixels >= minPx);
    let best = null;
    if (tap) { const l = lab[Math.round(tap.y) * w + Math.round(tap.x)]; best = cands.find(c => c.id === l) || null; }
    if (!best) best = cands.sort((a, b) => b.areaCm2 * b.meanDepthCm - a.areaCm2 * a.meanDepthCm)[0] || null;
    return { fit: { s, t }, depth, labels: lab, candidates: cands, best, severity: best ? band(best) : "none" };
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
