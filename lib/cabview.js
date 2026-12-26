// SideSight cab view: a 3D chase-camera picture of the truck, the road, the blind-spot zones and the rider,
// drawn on a plain 2D canvas (no WebGL, no libraries). World axes match lib/blindspot.js: x forward
// (0 = front bumper), y to the left (India drives on the left), z up, metres.
// The picture only shows what the scenario or the truck unit reports: there is no made-up traffic.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRCabView = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const COL = {
    sky0: "#0b0d12", sky1: "#1a1f29", road: "#22262e", roadFar: "#15181e", line: "#c9ccd3", kerb: "#3a3f49",
    truck: "#e8e6e1", truckSide: "#b9b6ae", truckTop: "#f6f4ef", cab: "#f2efe8", glass: "#2b3442", wheel: "#0e0f12",
    rider: "#3b82f6", riderLit: "#ffffff", parked: "#8a8f99", pole: "#8a8f99",
    caution: "#f5c400", warning: "#ff4f00", idle: "rgba(255,255,255,.05)", text: "#e9e7e2", mute: "#8b909a",
  };
  // Zone footprints on the ground, [x0, y0, x1, y1] in metres: the same boxes the old top view drew.
  const ZONES = { L: [-11, 1.25, 2, 5.25], R: [-11, -5.25, 2, -1.25], F: [0.5, -1.25, 2.5, 1.25], B: [-14, -1.5, -11, 1.5] };
  const LANES = [-5.6, -1.9, 1.9, 5.6];      // dashed lane lines
  const EDGES = [-9.4, 9.4];                 // solid road edges

  // A high chase camera behind the truck and a little to its left, so both flanks and the left blind spot
  // (the one that catches filtering riders on a left turn) stay in view.
  function camera(W, H, opts) {
    const o = opts || {};
    const cam = { x: o.camX != null ? o.camX : -26, y: o.camY != null ? o.camY : 2.2, z: o.camZ != null ? o.camZ : 11,
      pitch: o.pitch != null ? o.pitch : 0.40, f: o.focal || W * 0.85, cx: W / 2 };
    const tx = o.lookX != null ? o.lookX : -3, ty = o.lookY != null ? o.lookY : 0.6;
    cam.yaw = Math.atan2(ty - cam.y, tx - cam.x);           // positive = turned to the left
    cam.cy = 0;
    const aim = project(cam, tx, ty, 0);
    cam.cy = H * (o.aimY != null ? o.aimY : 0.66) - (aim ? aim[1] : 0);   // the look-at point lands at that share of the height
    return cam;
  }
  // World point -> screen [sx, sy, depth], or null when behind the camera.
  function project(cam, x, y, z) {
    const dx = x - cam.x, dy = y - cam.y, cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw);
    const fwd = dx * cyw + dy * syw, right = dx * syw - dy * cyw, up = z - cam.z;
    const c = Math.cos(cam.pitch), s = Math.sin(cam.pitch);
    const depth = fwd * c - up * s, vert = fwd * s + up * c;
    if (depth < 0.3) return null;
    return [cam.cx + right * cam.f / depth, cam.cy - vert * cam.f / depth, depth];
  }

  function poly(ctx, cam, pts, fill, stroke, lw) {
    const p = pts.map(q => project(cam, q[0], q[1], q[2] || 0));
    if (p.some(v => !v)) return false;
    ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
    return true;
  }

  // A box as 6 faces; returns faces with their centre depth so the caller can sort everything together.
  function boxFaces(cam, x0, y0, z0, x1, y1, z1, colours) {
    const top = colours.top || colours.side, side = colours.side, end = colours.end || side;
    const F = [
      { pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], n: [0, 0, 1], c: top },
      { pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], n: [0, -1, 0], c: side },
      { pts: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], n: [0, 1, 0], c: side },
      { pts: [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], n: [-1, 0, 0], c: end },
      { pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], n: [1, 0, 0], c: colours.front || end },
    ];
    const out = [];
    for (const f of F) {
      const cx = f.pts.reduce((a, p) => a + p[0], 0) / 4, cy = f.pts.reduce((a, p) => a + p[1], 0) / 4, cz = f.pts.reduce((a, p) => a + p[2], 0) / 4;
      const toCam = [cam.x - cx, cam.y - cy, cam.z - cz];
      if (toCam[0] * f.n[0] + toCam[1] * f.n[1] + toCam[2] * f.n[2] <= 0) continue;   // facing away
      const d = Math.hypot(toCam[0], toCam[1], toCam[2]);
      out.push({ d, draw: ctx => poly(ctx, cam, f.pts, shade(f.c, f.n), "rgba(0,0,0,.35)", 1) });
    }
    return out;
  }
  // Simple light from the upper left-front.
  function shade(hex, n) {
    const k = 0.72 + 0.28 * Math.max(0, n[2] * 0.8 + n[1] * 0.35 + n[0] * 0.2);
    const v = parseInt(hex.slice(1), 16), r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
  }

  function truckParts(cam) {
    const t = { side: COL.truckSide, top: COL.truckTop, end: COL.truck };
    const parts = [];
    parts.push(...boxFaces(cam, -10, -1.25, 1.05, -2.25, 1.25, 3.9, t));                       // trailer box
    parts.push(...boxFaces(cam, -10.1, -1.2, 0.55, -0.2, 1.2, 1.05, { side: "#3a3d44", top: "#3a3d44" }));   // chassis
    parts.push(...boxFaces(cam, -2.1, -1.2, 0.9, 0, 1.2, 2.55, { side: COL.cab, top: COL.cab, front: COL.cab }));   // cab lower
    parts.push(...boxFaces(cam, -2.1, -1.15, 2.55, -0.45, 1.15, 3.35, { side: COL.glass, top: COL.cab, front: COL.glass }));   // cab glass
    for (const x of [-9, -7.6, -1.2]) for (const y of [-1.3, 1.05])
      parts.push(...boxFaces(cam, x - 0.5, y, 0, x + 0.5, y + 0.25, 1.0, { side: COL.wheel, top: COL.wheel }));
    return parts;
  }

  function bikeParts(cam, x, y, colour, withRider, pole) {
    if (pole) return boxFaces(cam, x - 0.12, y - 0.12, 0, x + 0.12, y + 0.12, 3.2, { side: COL.pole, top: COL.pole });
    const c = { side: colour, top: colour };
    const parts = [
      ...boxFaces(cam, x - 0.95, y - 0.09, 0, x - 0.55, y + 0.09, 0.62, { side: COL.wheel, top: COL.wheel }),   // rear wheel
      ...boxFaces(cam, x + 0.55, y - 0.09, 0, x + 0.95, y + 0.09, 0.62, { side: COL.wheel, top: COL.wheel }),   // front wheel
      ...boxFaces(cam, x - 0.75, y - 0.22, 0.45, x + 0.7, y + 0.22, 0.95, c),                                  // body and tank
    ];
    if (withRider) {
      parts.push(...boxFaces(cam, x - 0.35, y - 0.24, 0.95, x + 0.1, y + 0.24, 1.65, c));                     // torso
      parts.push(...boxFaces(cam, x - 0.2, y - 0.16, 1.65, x + 0.12, y + 0.16, 1.95, { side: "#f2f2f2", top: "#ffffff" }));   // helmet
    }
    return parts;
  }

  function levelColour(l, alpha) {
    if (l === 2) return `rgba(255,79,0,${alpha})`;
    if (l === 1) return `rgba(245,196,0,${alpha})`;
    return COL.idle;
  }

  // state: { zones: {L,R,F,B: level 0-2}, rider: {x, y, kind: "rider"|"nounit"|"parked"|"pole"} | null,
  //          kmh, ind (0 none, 1 left, 2 right), dist (metres driven, scrolls the lane dashes), t (ms),
  //          receivers: {name: {x,y,z}}, sim (bool), caption }
  function render(ctx, W, H, state, opts) {
    const s = state || {}, z = s.zones || {}, cam = camera(W, H, opts), pulse = 0.55 + 0.45 * Math.sin((s.t || 0) / 140);
    // sky and far road
    let g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, COL.sky0); g.addColorStop(0.5, COL.sky1); g.addColorStop(1, COL.sky0);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // road surface
    poly(ctx, cam, [[-26, EDGES[0] - 1.5], [140, EDGES[0] - 1.5], [140, EDGES[1] + 1.5], [-26, EDGES[1] + 1.5]], COL.road);
    // lane dashes scroll backwards as the truck moves
    const off = ((s.dist || 0) % 9 + 9) % 9;
    for (const y of LANES) for (let x = -27 - off + 9; x < 140; x += 9) poly(ctx, cam, [[x, y - 0.07], [x + 4, y - 0.07], [x + 4, y + 0.07], [x, y + 0.07]], COL.line);
    for (const y of EDGES) poly(ctx, cam, [[-26, y - 0.1], [140, y - 0.1], [140, y + 0.1], [-26, y + 0.1]], COL.line);
    for (const y of EDGES) { const k = y > 0 ? 1 : -1; poly(ctx, cam, [[-26, y + 0.1 * k], [140, y + 0.1 * k], [140, y + 1.5 * k], [-26, y + 1.5 * k]], COL.kerb); }
    // distance fade towards the horizon
    const hz = cam.cy - cam.f * Math.tan(cam.pitch);   // where the flat road meets the sky
    g = ctx.createLinearGradient(0, hz - 2, 0, hz + H * 0.18);
    g.addColorStop(0, "rgba(11,13,18,1)"); g.addColorStop(1, "rgba(11,13,18,0)");
    if (hz + H * 0.18 > 0) { ctx.fillStyle = g; ctx.fillRect(0, 0, W, hz + H * 0.18); }

    // blind-spot zones on the ground, lit by level
    for (const [name, [x0, y0, x1, y1]] of Object.entries(ZONES)) {
      const l = z[name] || 0, a = l ? (l === 2 ? 0.30 + 0.25 * pulse : 0.32) : 0;
      poly(ctx, cam, [[x0, y0, 0.02], [x1, y0, 0.02], [x1, y1, 0.02], [x0, y1, 0.02]], l ? levelColour(l, a) : COL.idle,
        l ? levelColour(l, 0.95) : "rgba(255,255,255,.16)", l ? 2.5 : 1);
      if (l) {   // a low glowing wall on the outer edge makes a lit zone readable from the cab angle
        const outer = name === "L" ? [[x0, y1], [x1, y1]] : name === "R" ? [[x0, y0], [x1, y0]] : name === "F" ? [[x1, y0], [x1, y1]] : [[x0, y0], [x0, y1]];
        poly(ctx, cam, [[outer[0][0], outer[0][1], 0], [outer[1][0], outer[1][1], 0], [outer[1][0], outer[1][1], 0.9], [outer[0][0], outer[0][1], 0.9]], levelColour(l, 0.18 + 0.2 * pulse));
      }
    }

    // the truck's own path for the next 30 m: straight, or bending the way the driver is indicating
    const bend = s.ind === 1 ? 1 : s.ind === 2 ? -1 : 0;
    for (let i = 0; i < 15; i++) {
      const a = i * 2, b = a + 2, ya = bend * 7 * (a / 30) ** 2, yb = bend * 7 * (b / 30) ** 2;
      poly(ctx, cam, [[a, ya - 1.1, 0.03], [b, yb - 1.1, 0.03], [b, yb + 1.1, 0.03], [a, ya + 1.1, 0.03]], `rgba(90,150,255,${0.22 * (1 - i / 16)})`);
    }

    // ultrasonic beams (faint) from the flank and rear sensors
    for (const [n, p] of Object.entries(s.receivers || {})) {
      if (!/^(LM|LR|B)$/.test(n)) continue;
      const far = 4.5, half = 0.9;
      const tip1 = n === "B" ? [p.x - far, p.y - half] : [p.x - half, p.y + far], tip2 = n === "B" ? [p.x - far, p.y + half] : [p.x + half, p.y + far];
      poly(ctx, cam, [[p.x, p.y, 0.05], [tip1[0], tip1[1], 0.05], [tip2[0], tip2[1], 0.05]], "rgba(120,170,255,.06)", "rgba(120,170,255,.18)", 1);
    }

    // solid objects, painter's order
    const parts = truckParts(cam);
    const r = s.rider;
    if (r) {
      const lit = (z.L || z.R || z.F || z.B) && r.kind !== "parked" && r.kind !== "pole";
      const colour = r.kind === "parked" ? COL.parked : r.kind === "nounit" ? "#7c8aa0" : lit ? COL.riderLit : COL.rider;
      if (lit) {
        const ring = [];
        for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; ring.push([r.x + Math.cos(a) * 1.6, r.y + Math.sin(a) * 0.9, 0.03]); }
        const lv = Math.max(z.L || 0, z.R || 0, z.F || 0, z.B || 0);
        poly(ctx, cam, ring, levelColour(lv, 0.35 + 0.3 * pulse), levelColour(lv, 1), 2);
      }
      parts.push(...bikeParts(cam, r.x, r.y, colour, r.kind !== "parked" && r.kind !== "pole", r.kind === "pole"));
    }
    parts.sort((a, b) => b.d - a.d).forEach(p => p.draw(ctx));

    // receivers on the truck
    for (const p of Object.values(s.receivers || {})) {
      const q = project(cam, p.x, p.y, p.z); if (!q) continue;
      ctx.fillStyle = COL.caution; ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(2, 60 / q[2]), 0, 7); ctx.fill();
    }
    // indicator lamps at the cab corners
    if (s.ind) {
      const y = s.ind === 1 ? 1.22 : -1.22, q = project(cam, -0.1, y, 1.2), q2 = project(cam, -10, y, 1.2);
      ctx.fillStyle = `rgba(255,170,0,${pulse > 0.5 ? 1 : 0.25})`;
      for (const v of [q, q2]) if (v) { ctx.beginPath(); ctx.arc(v[0], v[1], Math.max(3, 90 / v[2]), 0, 7); ctx.fill(); }
    }
    // label above the rider
    if (r) {
      const q = project(cam, r.x, r.y, r.kind === "pole" ? 3.6 : 2.4);
      if (q) {
        const label = { rider: "Rider · Fall Guard unit", nounit: "Rider · no unit", parked: "Parked bike", pole: "Pole" }[r.kind] || "Rider";
        ctx.font = "600 13px ui-monospace, monospace"; const w = ctx.measureText(label).width + 14;
        ctx.fillStyle = "rgba(11,13,18,.82)"; ctx.fillRect(q[0] - w / 2, q[1] - 24, w, 20);
        ctx.fillStyle = COL.text; ctx.textAlign = "center"; ctx.fillText(label, q[0], q[1] - 10); ctx.textAlign = "left";
      }
    }
    hud(ctx, W, H, s, pulse);
  }

  function hud(ctx, W, H, s, pulse) {
    const z = s.zones || {};
    // speed
    ctx.fillStyle = COL.text; ctx.font = "800 44px system-ui, sans-serif"; ctx.fillText(s.kmh == null ? "--" : String(Math.round(s.kmh)), 22, 56);
    ctx.fillStyle = COL.mute; ctx.font = "600 12px ui-monospace, monospace"; ctx.fillText("KM/H", 24, 74);
    // indicator arrows
    const arrow = (x, dirLeft, on) => {
      ctx.fillStyle = on ? `rgba(255,170,0,${pulse > 0.5 ? 1 : 0.35})` : "rgba(255,255,255,.14)";
      ctx.beginPath();
      if (dirLeft) { ctx.moveTo(x, 44); ctx.lineTo(x + 16, 32); ctx.lineTo(x + 16, 56); }
      else { ctx.moveTo(x + 16, 44); ctx.lineTo(x, 32); ctx.lineTo(x, 56); }
      ctx.fill();
    };
    arrow(110, true, s.ind === 1); arrow(136, false, s.ind === 2);
    // badge
    if (s.sim !== false) {
      ctx.font = "700 12px ui-monospace, monospace"; const w = ctx.measureText("SIMULATED").width + 16;
      ctx.fillStyle = "#121212"; ctx.fillRect(W - w - 16, 16, w, 24); ctx.strokeStyle = COL.caution; ctx.strokeRect(W - w - 16, 16, w, 24);
      ctx.fillStyle = COL.caution; ctx.fillText("SIMULATED", W - w - 8, 33);
    } else {
      ctx.font = "700 12px ui-monospace, monospace"; ctx.fillStyle = "#22c55e"; ctx.fillText("● LIVE", W - 76, 33);
    }
    // the strongest alert, as a banner across the top
    let top = null;
    for (const k of ["L", "R", "F", "B"]) if ((z[k] || 0) > (top ? z[top] : 0)) top = k;
    if (top) {
      const l = z[top], name = { L: "LEFT SIDE", R: "RIGHT SIDE", F: "JUST IN FRONT", B: "RIGHT BEHIND" }[top];
      const msg = (l === 2 ? "WARNING · rider in blind spot · " : "Caution · rider near · ") + name;
      ctx.font = "800 18px system-ui, sans-serif"; const w = ctx.measureText(msg).width + 36;
      ctx.fillStyle = l === 2 ? COL.warning : COL.caution; ctx.fillRect((W - w) / 2, 18, w, 36);
      ctx.fillStyle = l === 2 ? "#fff" : "#121212"; ctx.fillText(msg, (W - w) / 2 + 18, 42);
    }
    // top-down inset of the zones, like a mirror check at a glance
    const mw = 120, mh = 150, mx = W - mw - 16, my = H - mh - 34, k = 5.2, ox = mx + mw / 2, oy = my + mh * 0.36;
    const P = (x, y) => [ox - y * k, oy - x * k];   // forward is up
    ctx.fillStyle = "rgba(11,13,18,.94)"; ctx.fillRect(mx, my, mw, mh);
    ctx.strokeStyle = "rgba(255,255,255,.18)"; ctx.lineWidth = 1; ctx.strokeRect(mx, my, mw, mh);
    for (const [name, [x0, y0, x1, y1]] of Object.entries(ZONES)) {
      const l = z[name] || 0, a = P(x1, y1), b = P(x0, y0);
      ctx.fillStyle = l ? levelColour(l, 0.75) : "rgba(255,255,255,.07)"; ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    }
    const t0 = P(0, 1.25), t1 = P(-10, -1.25); ctx.fillStyle = COL.truck; ctx.fillRect(t0[0], t0[1], t1[0] - t0[0], t1[1] - t0[1]);
    if (s.rider) {
      const q = P(Math.max(-16, Math.min(6, s.rider.x)), Math.max(-10, Math.min(10, s.rider.y)));
      ctx.fillStyle = s.rider.kind === "parked" || s.rider.kind === "pole" ? COL.parked : "#60a5fa";
      ctx.beginPath(); ctx.arc(q[0], q[1], 4, 0, 7); ctx.fill();
    }
    ctx.fillStyle = COL.mute; ctx.font = "600 10px ui-monospace, monospace"; ctx.fillText("TOP VIEW", mx + 8, my + 14);

    // caption line
    if (s.caption) { ctx.fillStyle = COL.mute; ctx.font = "12px ui-monospace, monospace"; ctx.fillText(s.caption, 22, H - 16); }
  }

  return { render, project, camera, ZONES, LANES };
});
