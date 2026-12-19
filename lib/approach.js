/*
 * RakshaRide Approach: pre-crash warnings for the RIDER about vehicles closing in (from behind, head-on in the
 * rider's lane, stopped ahead, or crossing at a junction). This is the pre-accident half of RakshaRide; crash
 * detection, the SOS and the hospital handover are the post-accident half.
 *
 * What it can see, honestly: only vehicles that carry a RakshaRide beacon (another rider's unit or phone, or a truck
 * fitted with the SideSight unit, which would also broadcast). Each beacon advertises, every 100 ms, a rotating ID,
 * its GPS position, speed, heading and vehicle kind, like the Basic Safety Message of V2X (SAE J2735), over Bluetooth
 * LE instead of DSRC/C-V2X. Vehicles with no beacon are invisible to it. A phone browser cannot scan BLE adverts, so
 * the rider's crash unit (ESP32) scans and sends "A,..." lines to the phone; that firmware port is NOT written yet.
 *
 * Method: for each vehicle heard, relative position comes from the two GPS fixes (smoothed, and carried forward with
 * the advertised velocity between beacons so a lost packet or the smoothing does not make it lag behind), relative
 * velocity from the advertised speeds and headings (steadier than differencing noisy fixes). For a vehicle on the same
 * road (same or opposite direction) the miss distance is its sideways offset, measured across the road direction taken
 * from BOTH headings, and averaged over about 6 s with each sample weighted by how much it can be trusted: compass
 * noise of a degree or two moves a far vehicle's sideways offset by metres, so far samples count less (Round 3).
 * The time and distance of closest
 * approach (CPA) decide the level: 1 "caution" when the CPA is within 6 s and closer than 3.5 m, 2 "warning" when
 * within 3 s and closer than 2.0 m. A junction crossing uses the time each vehicle needs to reach the crossing point.
 * Hysteresis: a level is raised after 3 of the last 3 ticks agree and held for 1 s.
 *
 * Every number in results/APPROACH.md is from SIMULATED passes (syntheticPass below): GPS error with a shared part
 * (both phones see the same satellites) and a separate part per phone, 10% packet loss. Lane-level separation is the
 * weak point: relative GPS error of 1-2 m is comparable to half a lane.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRApproach = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const DEF = {
    tickMs: 100, staleMs: 800, alpha: 0.4,
    latTau: 6,                  // seconds of memory for the sideways offset: both vehicles hold their lanes, GPS error wanders
    latGpsM: 1.4,               // relative GPS error between the two phones (m, 1 sd) assumed for weighting offset samples
    latHdgDeg: 1.4,             // error of the road direction from two compass headings averaged (deg, 1 sd)
    cautionS: 6, warnS: 3, cautionM: 3.5, warnM: 2.0,
    minClosingMs: 1.5,          // ignore anything closing slower than this (5.4 km/h)
    crossWindowS: 1.6,          // junction: both reach the crossing point within this many seconds of each other
    mOfN: 3, holdMs: 1000,
  };
  const KIND = { T: "truck or bus", C: "car", B: "two-wheeler", A: "ambulance" };
  const rad = d => d * Math.PI / 180;
  const vel = (kmh, hdg) => [kmh / 3.6 * Math.sin(rad(hdg)), kmh / 3.6 * Math.cos(rad(hdg))];   // x east, y north

  function create(opts = {}) {
    const P = Object.assign({}, DEF, opts);
    const tracks = new Map();
    function hear(b, now) {   // b: { id, x, y, kmh, hdg, kind }
      let t = tracks.get(b.id);
      if (!t) { t = { x: b.x, y: b.y, hist: [], level: 0, levelUntil: 0 }; tracks.set(b.id, t); }
      else {
        const v = vel(t.kmh, t.hdg), dt = (now - t.seen) / 1000;   // predict with its advertised velocity, then blend the fix in
        t.x += v[0] * dt; t.y += v[1] * dt;
        t.x += P.alpha * (b.x - t.x); t.y += P.alpha * (b.y - t.y);
      }
      Object.assign(t, { kmh: b.kmh, hdg: b.hdg, kind: b.kind || "C", seen: now });
    }
    function assess(own, t, now) {
      const vp = vel(t.kmh, t.hdg), ago = now == null ? 0 : (now - t.seen) / 1000;   // carried forward to now
      const p = [t.x + vp[0] * ago - own.x, t.y + vp[1] * ago - own.y];
      const vo = vel(own.kmh, own.hdg), vt = vel(t.kmh, t.hdg), v = [vt[0] - vo[0], vt[1] - vo[1]];
      const vv = v[0] * v[0] + v[1] * v[1];
      // where the vehicle is relative to the rider: ahead / behind / left / right
      // road direction: average the two headings when they are parallel or opposite (halves the compass noise)
      const d0 = ((t.hdg - own.hdg) % 360 + 540) % 360 - 180;
      const road = Math.abs(d0) < 25 ? own.hdg + d0 / 2 : Math.abs(d0) > 155 ? own.hdg + (d0 > 0 ? d0 - 180 : d0 + 180) / 2 : own.hdg;
      const h = rad(road), fwd = p[0] * Math.sin(h) + p[1] * Math.cos(h), right = p[0] * Math.cos(h) - p[1] * Math.sin(h);
      const dir = Math.abs(fwd) >= Math.abs(right) ? (fwd >= 0 ? "F" : "B") : (right >= 0 ? "R" : "L");
      let dh = Math.abs(((t.hdg - own.hdg) % 360 + 540) % 360 - 180);
      let level = 0, tcpa = Infinity, dcpa = Math.hypot(p[0], p[1]);
      if (dh > 50 && dh < 130 && t.kmh > 3 && own.kmh > 3) {
        // junction: intersect the two paths
        const a = vo, b = vt, den = a[0] * b[1] - a[1] * b[0];
        if (Math.abs(den) > 1e-6) {
          const s = (p[0] * b[1] - p[1] * b[0]) / den, u = (p[0] * a[1] - p[1] * a[0]) / den;   // own reaches at s, it at u
          if (s > 0 && u > 0) {
            tcpa = Math.min(s, u);
            if (Math.abs(s - u) < P.crossWindowS) level = Math.max(s, u) < P.warnS ? 2 : Math.max(s, u) < P.cautionS ? 1 : 0;
          }
        }
      } else if (vv > P.minClosingMs ** 2) {
        tcpa = -(p[0] * v[0] + p[1] * v[1]) / vv;
        if (tcpa > 0) {
          dcpa = Math.hypot(p[0] + v[0] * tcpa, p[1] + v[1] * tcpa);
          if (dh < 25 || dh > 155) {   // same or opposite direction: the miss distance is the sideways offset, averaged
            // weight = 1 / expected variance of this sample: GPS error plus heading error times range; older samples fade
            const rg = Math.hypot(p[0], p[1]) * rad(P.latHdgDeg), w = 1 / (P.latGpsM ** 2 + rg * rg);
            const fade = Math.exp(-P.tickMs / 1000 / P.latTau);
            t.sw = (t.sw || 0) * fade + w; t.swx = (t.swx || 0) * fade + w * right; t.lat = t.swx / t.sw;
            dcpa = Math.abs(t.lat);
          }
          if (tcpa < P.warnS && dcpa < P.warnM) level = 2;
          else if (tcpa < P.cautionS && dcpa < P.cautionM) level = 1;
        }
      }
      return { level, tcpa, dcpa, dir };
    }
    function tick(own, now) {
      let best = null;
      for (const [id, t] of tracks) {
        if (now - t.seen > P.staleMs) { if (now - t.seen > 5000) tracks.delete(id); continue; }
        const a = assess(own, t, now);
        t.hist.push(a.level); if (t.hist.length > 3) t.hist.shift();
        const agreed = [2, 1].find(L => t.hist.filter(x => x >= L).length >= P.mOfN) || 0;
        if (agreed >= t.level || now > t.levelUntil) { if (agreed > 0) t.levelUntil = now + P.holdMs; t.level = agreed; }
        const ev = { id, level: t.level, tcpa: a.tcpa, dir: a.dir, kind: t.kind };
        if (ev.level && (!best || ev.level > best.level || (ev.level === best.level && ev.tcpa < best.tcpa))) best = ev;
      }
      return best || { level: 0 };
    }
    return { hear, tick, tracks };
  }

  // Unit -> phone line: A,<dir F|B|L|R|->,<level 0-2>,<tenths of a second to closest approach>,<kind T|C|B|A>
  function message(ev) { return ev && ev.level ? `A,${ev.dir},${ev.level},${Math.min(99, Math.round(ev.tcpa * 10))},${ev.kind}` : "A,-,0,0,-"; }
  function parse(m) {
    const p = String(m).trim().split(",");
    if (p[0] !== "A" || p.length !== 5) return null;
    return { dir: "FBLR".includes(p[1]) && p[1] ? p[1] : null, level: +p[2] || 0, tcpa: (+p[3] || 0) / 10, kind: KIND[p[4]] ? p[4] : null };
  }
  const DIR_TEXT = { F: "ahead", B: "behind you", L: "on your left", R: "on your right" };
  function riderText(ev) {
    if (!ev || !ev.level || !ev.dir) return "";
    const what = KIND[ev.kind] || "vehicle", s = Math.max(1, Math.round(ev.tcpa));
    if (ev.level >= 2) return ev.dir === "B" ? `${cap(what)} closing fast behind you, about ${s} s. Hold your line, keep left.`
      : ev.dir === "F" ? `${cap(what)} ahead in your path, about ${s} s. Slow down now.` : `${cap(what)} ${DIR_TEXT[ev.dir]} on a crossing path, about ${s} s. Slow down.`;
    return `${cap(what)} ${DIR_TEXT[ev.dir]}, closing. Stay alert.`;
  }
  const cap = s => s[0].toUpperCase() + s.slice(1);

  // ======================================================================================================
  // Simulator. Local metres, rider starts at (0,0) heading north (0 deg). India drives on the left.
  // ======================================================================================================
  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  // hazard: true when a warning is wanted (level 2 at least 1.5 s before the closest approach)
  const SCEN = {
    rear_fast_truck:     { hazard: true,  own: 35, o: { x: 0.4, y: -90, kmh: 75, hdg: 0, kind: "T" }, secs: 14 },
    rear_fast_car:       { hazard: true,  own: 30, o: { x: -0.3, y: -70, kmh: 70, hdg: 0, kind: "C" }, secs: 12 },
    stopped_ahead:       { hazard: true,  own: 40, o: { x: 0.2, y: 70, kmh: 0, hdg: 0, kind: "T" }, secs: 10 },
    oncoming_in_lane:    { hazard: true,  own: 40, o: { x: 0.5, y: 160, kmh: 60, hdg: 180, kind: "C" }, secs: 12 },
    junction_cross:      { hazard: true,  own: 35, o: { x: -60, y: 50, kmh: 42, hdg: 90, kind: "C" }, secs: 9 },
    overtake_next_lane:  { hazard: false, own: 35, o: { x: 3.6, y: -60, kmh: 65, hdg: 0, kind: "C" }, secs: 14 },
    oncoming_other_lane: { hazard: false, own: 40, o: { x: 3.6, y: 160, kmh: 60, hdg: 180, kind: "T" }, secs: 12 },
    junction_clear:      { hazard: false, own: 35, o: { x: -60, y: 50, kmh: 20, hdg: 90, kind: "C" }, secs: 9 },
    following_same:      { hazard: false, own: 40, o: { x: 0.2, y: -15, kmh: 40, hdg: 0, kind: "C" }, secs: 20 },
    parked_roadside:     { hazard: false, own: 35, o: { x: -3.2, y: 60, kmh: 0, hdg: 0, kind: "T" }, secs: 10 },
  };
  function syntheticPass(name, seed, gps = {}) {
    const sc = SCEN[name], r = rng(seed), G = Object.assign({ shared: 2.0, own: 1.0, tau: 8, loss: 0.1 }, gps), dt = 0.1;
    const a = Math.exp(-dt / G.tau), k = Math.sqrt(1 - a * a);
    let cs = [gauss(r) * G.shared, gauss(r) * G.shared], e1 = [gauss(r) * G.own, gauss(r) * G.own], e2 = [gauss(r) * G.own, gauss(r) * G.own];
    const jit = 1 + (r() - 0.5) * 0.2, o = Object.assign({}, sc.o, { kmh: sc.o.kmh * jit, x: sc.o.x + (r() - 0.5) * 0.4 });
    const ticks = [];
    for (let i = 0; i < sc.secs / dt; i++) {
      const t = i * dt, own = { x: 0, y: sc.own / 3.6 * t }, ov = vel(o.kmh, o.hdg);
      const them = { x: o.x + ov[0] * t, y: o.y + ov[1] * t };
      for (const e of [cs, e1, e2]) { const s = e === cs ? G.shared : G.own; e[0] = a * e[0] + k * s * gauss(r); e[1] = a * e[1] + k * s * gauss(r); }
      const dist = Math.hypot(them.x - own.x, them.y - own.y);
      ticks.push({ t, dist, own: { x: own.x + cs[0] + e1[0], y: own.y + cs[1] + e1[1], kmh: sc.own + gauss(r) * 0.5, hdg: gauss(r) * 2 },
        beacon: r() < G.loss ? null : { id: 1, x: them.x + cs[0] + e2[0], y: them.y + cs[1] + e2[1], kmh: Math.max(0, o.kmh + gauss(r) * 0.5), hdg: o.hdg + gauss(r) * 2, kind: o.kind } });
    }
    // true time of closest approach (for lead time)
    let iMin = 0; ticks.forEach((x, i) => { if (x.dist < ticks[iMin].dist) iMin = i; });
    return { ticks, tClosest: ticks[iMin].t, minDist: ticks[iMin].dist, hazard: sc.hazard };
  }
  function runPass(pass, opts) {
    const c = create(opts); let firstWarn = null, firstCaution = null, warnTicks = 0;
    for (const x of pass.ticks) {
      const now = Math.round(x.t * 1000);
      if (x.beacon) c.hear(x.beacon, now);
      const ev = c.tick(x.own, now);
      if (ev.level >= 1 && firstCaution == null) firstCaution = x.t;
      if (ev.level >= 2) { warnTicks++; if (firstWarn == null) firstWarn = x.t; }
    }
    return { firstWarn, firstCaution, warnTicks, lead: firstWarn == null ? null : pass.tClosest - firstWarn };
  }
  return { create, message, parse, riderText, SCEN, syntheticPass, runPass, DEFAULTS: DEF, KIND };
});
