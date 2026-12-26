/*
 * Fall Guard Approach: pre-crash warnings for the RIDER about vehicles closing in (from behind, head-on in the
 * rider's lane, stopped ahead, or crossing at a junction). This is the pre-accident half of Fall Guard; crash
 * detection, the SOS and the hospital handover are the post-accident half.
 *
 * What it can see, honestly: only vehicles that carry a Fall Guard beacon (another rider's unit or phone, or a truck
 * fitted with the SideSight unit, which would also broadcast). Each beacon advertises, every 100 ms, a rotating ID,
 * its GPS position, speed, heading and vehicle kind, like the Basic Safety Message of V2X (SAE J2735). Vehicles with no
 * beacon are invisible to it. A phone browser cannot hear beacons, so the rider's crash unit (ESP32) listens and sends
 * "A,..." lines to the phone.
 *
 * Radio (Round 4): ESP-NOW, ESP32 to ESP32 with no router, about 10 beacons a second (hardware/crash-unit/v2v_logic.h,
 * a line-by-line C++ port of this file; tests/v2v.test.js checks both print the same). The v2 beacon (lib/v2v.js) also
 * carries flags read from the sender's own sensors: hard braking with its rate, indicator (or a sustained lean) to one
 * side, and parked. Old beacons without flags are still accepted and treated exactly as in Round 3. With flags:
 *   (a) a parked vehicle is not a moving hazard: at most a level-1 caution, unless it sits squarely in the rider's path
 *       (sideways offset under parkedInPathM, e.g. a truck broken down in the lane), which still gets the full warning;
 *   (b) a vehicle ahead that is braking hard: the time to reach it assumes it keeps braking at the reported rate until
 *       it stops, so the warning comes when the brakes go on, not when its speed has already dropped;
 *   (c) same-direction traffic one lane over that is not drifting toward the rider and not signalling toward the
 *       rider's side stays at caution; an indicator toward the rider's side, with the vehicle alongside or drifting
 *       across, is a warning.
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
 * (both phones see the same satellites) and a separate part per phone; 10% packet loss (Rounds 0-3), or the ESP-NOW
 * model (Round 4: fine to 100 m, gone by 200 m, 10% lost anyway, 2-10 ms latency). Lane-level separation is the weak
 * point: relative GPS error of 1-2 m is comparable to half a lane. Nothing here has run on a board.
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
    // v2 beacons only (Round 4, tuned on seeds 1+)
    parkedMaxLevel: 1,          // (a) a parked-flagged vehicle gets at most a caution...
    parkedInPathM: 1.7,         // ...unless it sits squarely in the rider's path (a breakdown in the lane): then the full warning
    latRateAlpha: 0.15,         // smoothing of the sideways closing speed (per tick)
    latCloseMs: 0.5,            // (c) drifting toward the rider faster than this (m/s) counts as closing sideways
    nextLaneM: 2.0,             // (c) averaged sideways offset from which same-direction traffic counts as the next lane
    nextLaneMaxM: 5.5,          // ... up to here (beyond: two lanes over)
    cutInReachM: 15,            // (c) an indicator toward the rider counts when the vehicle is within this far ahead or behind
    overlapM: 6,                // ... and is a warning straight away when it is this close (alongside)
    cutInMs: 1.0,               // sideways speed assumed for the time-to-contact of a signalled lane change
  };
  const KIND = { T: "truck or bus", C: "car", B: "two-wheeler", A: "ambulance" };
  const rad = d => d * Math.PI / 180;
  const vel = (kmh, hdg) => [kmh / 3.6 * Math.sin(rad(hdg)), kmh / 3.6 * Math.cos(rad(hdg))];   // x east, y north
  // (b) seconds until the rider reaches a vehicle f metres ahead that brakes at d m/s^2 until it stops (point model)
  function brakeTime(f, vo, vt, d) {
    if (f <= 0) return 0;
    const ts = vt / d, rel = vt - vo, t1 = (rel + Math.sqrt(rel * rel + 2 * d * f)) / d;
    if (t1 <= ts) return t1;
    return vo > 0.1 ? (f + vt * vt / (2 * d)) / vo : Infinity;
  }

  function create(opts = {}) {
    const P = Object.assign({}, DEF, opts);
    const tracks = new Map();
    function hear(b, now) {   // b: { id, x, y, kmh, hdg, kind } and, from a v2 beacon, v: 2, brake, decel, ind, parked
      let t = tracks.get(b.id);
      if (!t) { t = { x: b.x, y: b.y, hist: [], level: 0, levelUntil: 0 }; tracks.set(b.id, t); }
      else {
        const v = vel(t.kmh, t.hdg), dt = (now - t.seen) / 1000;   // predict with its advertised velocity, then blend the fix in
        t.x += v[0] * dt; t.y += v[1] * dt;
        t.x += P.alpha * (b.x - t.x); t.y += P.alpha * (b.y - t.y);
      }
      Object.assign(t, { kmh: b.kmh, hdg: b.hdg, kind: b.kind || "C", seen: now });
      if (b.v === 2) Object.assign(t, { v2: true, brake: !!b.brake, decel: +b.decel || 0, ind: b.ind || "", parked: !!b.parked });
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
      let level = 0, tcpa = Infinity, dcpa = Math.hypot(p[0], p[1]), why = "";
      const same = dh < 25 || dh > 155;
      // weight = 1 / expected variance of this sample: GPS error plus heading error times range; older samples fade
      const latUpdate = () => {
        const rg = Math.hypot(p[0], p[1]) * rad(P.latHdgDeg), w = 1 / (P.latGpsM ** 2 + rg * rg);
        const fade = Math.exp(-P.tickMs / 1000 / P.latTau);
        t.sw = (t.sw || 0) * fade + w; t.swx = (t.swx || 0) * fade + w * right; t.lat = t.swx / t.sw;
      };
      if (t.v2 && same) {   // v2: keep the sideways offset (and how fast it closes) for every same-road vehicle, closing or not
        latUpdate();
        const vr = v[0] * Math.cos(h) - v[1] * Math.sin(h);
        t.latRate = t.latRate == null ? vr : t.latRate + P.latRateAlpha * (vr - t.latRate);
      }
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
          if (same) {   // same or opposite direction: the miss distance is the sideways offset, averaged
            if (!t.v2) latUpdate();
            dcpa = Math.abs(t.lat);
          }
          if (tcpa < P.warnS && dcpa < P.warnM) level = 2;
          else if (tcpa < P.cautionS && dcpa < P.cautionM) level = 1;
        }
      }
      if (t.v2 && dh < 25 && t.lat != null) {
        const u = [Math.sin(h), Math.cos(h)], al = Math.abs(t.lat), side = t.lat > 0 ? "R" : "L";
        // (b) braking hard ahead: time to reach it if it keeps braking at the reported rate
        if (t.brake && t.decel > 0 && fwd > 0) {
          const tb = brakeTime(fwd, vo[0] * u[0] + vo[1] * u[1], vt[0] * u[0] + vt[1] * u[1], t.decel);
          const lb = tb < P.warnS && al < P.warnM ? 2 : tb < P.cautionS && al < P.cautionM ? 1 : 0;
          if (lb > 0 && (lb > level || (lb === level && tb < tcpa))) { level = lb; tcpa = tb; dcpa = al; why = "b"; }
        }
        // (c) one lane over, same direction
        const closing = -Math.sign(t.lat) * t.latRate, toward = (side === "R" && t.ind === "L") || (side === "L" && t.ind === "R");
        if (toward && al < P.nextLaneMaxM && Math.abs(fwd) < P.cutInReachM) {
          const li = Math.abs(fwd) < P.overlapM || closing > P.latCloseMs ? 2 : 1;
          if (li >= level) { level = li; tcpa = al / Math.max(closing, P.cutInMs); dcpa = al; why = "i"; }
        } else if (!toward && closing <= P.latCloseMs && al >= P.nextLaneM && al < P.nextLaneMaxM && level > 1) level = 1;
      }
      if (t.v2 && t.parked && level && !(level === 2 && dcpa < P.parkedInPathM)) { level = Math.min(level, P.parkedMaxLevel); why = "p"; }   // (a)
      return { level, tcpa, dcpa, dir, why };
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
        if (a.why) ev.why = a.why;
        if (ev.level && (!best || ev.level > best.level || (ev.level === best.level && ev.tcpa < best.tcpa))) best = ev;
      }
      return best || { level: 0 };
    }
    return { hear, tick, tracks };
  }

  // Unit -> phone line: A,<dir F|B|L|R|->,<level 0-2>,<tenths of a second to closest approach>,<kind T|C|B|A>[,<why>]
  // The optional 6th field (v2 beacons only) says why: b = braking hard ahead, i = signalling into the rider's lane,
  // p = parked. Without it the line is exactly the Round 3 line.
  const WHY = "bip";
  function message(ev) {
    if (!ev || !ev.level) return "A,-,0,0,-";
    const m = `A,${ev.dir},${ev.level},${Math.min(99, Math.round(ev.tcpa * 10))},${ev.kind}`;
    return ev.why && WHY.includes(ev.why) ? `${m},${ev.why}` : m;
  }
  function parse(m) {
    const p = String(m).trim().split(",");
    if (p[0] !== "A" || (p.length !== 5 && p.length !== 6)) return null;
    const ev = { dir: "FBLR".includes(p[1]) && p[1] ? p[1] : null, level: +p[2] || 0, tcpa: (+p[3] || 0) / 10, kind: KIND[p[4]] ? p[4] : null };
    if (p.length === 6 && p[5].length === 1 && WHY.includes(p[5])) ev.why = p[5];
    return ev;
  }
  const DIR_TEXT = { F: "ahead", B: "behind you", L: "on your left", R: "on your right" };
  function riderText(ev) {
    if (!ev || !ev.level || !ev.dir) return "";
    const what = KIND[ev.kind] || "vehicle", s = Math.max(1, Math.round(ev.tcpa));
    if (ev.why === "b") return ev.level >= 2 ? `${cap(what)} ahead braking hard, about ${s} s. Brake now.` : `${cap(what)} ahead braking. Stay alert.`;
    if (ev.why === "i") return ev.level >= 2 ? `${cap(what)} ${DIR_TEXT[ev.dir]} moving into your lane. Hold back.` : `${cap(what)} ${DIR_TEXT[ev.dir]} signalling into your lane. Stay alert.`;
    if (ev.why === "p") return `Parked ${what} ${DIR_TEXT[ev.dir]}. Stay alert.`;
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
  // Round 4 adds: parked (the vehicle's own unit flags it parked: under 1 km/h for 60 s or more), brake (it brakes at
  // decel m/s^2 from `at` s until it stops), lane (it signals from indAt s and moves sideways at ms m/s from `at` s to toX).
  const SCEN = {
    rear_fast_truck:     { hazard: true,  own: 35, o: { x: 0.4, y: -90, kmh: 75, hdg: 0, kind: "T" }, secs: 14 },
    rear_fast_car:       { hazard: true,  own: 30, o: { x: -0.3, y: -70, kmh: 70, hdg: 0, kind: "C" }, secs: 12 },
    stopped_ahead:       { hazard: true,  own: 40, o: { x: 0.2, y: 70, kmh: 0, hdg: 0, kind: "T" }, secs: 10 },
    oncoming_in_lane:    { hazard: true,  own: 40, o: { x: 0.5, y: 160, kmh: 60, hdg: 180, kind: "C" }, secs: 12 },
    junction_cross:      { hazard: true,  own: 35, o: { x: -60, y: 50, kmh: 42, hdg: 90, kind: "C" }, secs: 9 },
    brake_ahead:         { hazard: true,  own: 40, o: { x: 0.3, y: 22, kmh: 40, hdg: 0, kind: "C" }, brake: { at: 3, decel: 6.0 }, secs: 10 },
    cut_in_next_lane:    { hazard: true,  own: 40, o: { x: 3.6, y: 6, kmh: 35, hdg: 0, kind: "C" }, lane: { indAt: 1.5, at: 2.5, toX: 0.2, ms: 1.2, ind: "L" }, secs: 9 },
    overtake_next_lane:  { hazard: false, own: 35, o: { x: 3.6, y: -60, kmh: 65, hdg: 0, kind: "C" }, secs: 14 },
    oncoming_other_lane: { hazard: false, own: 40, o: { x: 3.6, y: 160, kmh: 60, hdg: 180, kind: "T" }, secs: 12 },
    junction_clear:      { hazard: false, own: 35, o: { x: -60, y: 50, kmh: 20, hdg: 90, kind: "C" }, secs: 9 },
    following_same:      { hazard: false, own: 40, o: { x: 0.2, y: -15, kmh: 40, hdg: 0, kind: "C" }, secs: 20 },
    parked_roadside:     { hazard: false, own: 35, o: { x: -3.2, y: 60, kmh: 0, hdg: 0, kind: "T" }, parked: true, secs: 10 },
    broken_down_in_lane: { hazard: true,  own: 40, o: { x: 0.2, y: 70, kmh: 0, hdg: 0, kind: "T" }, parked: true, secs: 10 },
    next_lane_signals_away: { hazard: false, own: 40, o: { x: 3.6, y: 6, kmh: 35, hdg: 0, kind: "C" }, lane: { indAt: 1.5, at: 2.5, toX: 7.2, ms: 1.2, ind: "R" }, secs: 9 },
  };
  // the other vehicle's true state at time t
  function truth(sc, o, t) {
    const ov = vel(o.kmh, o.hdg);
    if (!sc.brake && !sc.lane) return { x: o.x + ov[0] * t, y: o.y + ov[1] * t, kmh: o.kmh, hdg: o.hdg, brake: false, decel: 0, ind: "" };
    const v0 = o.kmh / 3.6, u = [Math.sin(rad(o.hdg)), Math.cos(rad(o.hdg))];
    let s = v0 * t, v = v0, brake = false, decel = 0, x = o.x, hdg = o.hdg, ind = "";
    if (sc.brake) {
      const B = sc.brake, ts = v0 / B.decel, tau = Math.min(Math.max(0, t - B.at), ts);
      s = v0 * Math.min(t, B.at) + v0 * tau - B.decel * tau * tau / 2; v = v0 - B.decel * tau;
      brake = t >= B.at + 0.3 && t <= B.at + ts + 0.5; decel = B.decel;   // the sender's unit flags it after 300 ms of >= 0.4 g, clears 0.5 s after
    }
    if (sc.lane) {   // sideways (x) moves only: these scenarios drive north
      const L = sc.lane, dx = L.toX - sc.o.x, dur = Math.abs(dx) / L.ms, tau = Math.min(Math.max(0, t - L.at), dur);
      x = o.x + Math.sign(dx) * L.ms * tau;
      if (t >= L.at && t < L.at + dur) hdg = o.hdg + Math.atan2(Math.sign(dx) * L.ms, v) * 180 / Math.PI;
      if (t >= L.indAt && t < L.at + dur) ind = L.ind;
      v = Math.hypot(v, t >= L.at && t < L.at + dur ? L.ms : 0);
    }
    return { x, y: o.y + u[1] * s, kmh: v * 3.6, hdg, brake, decel, ind };
  }
  // ESP-NOW reception: fine up to 100 m, falling to nothing by 200 m, and 10% of packets lost anyway.
  function espnowRecv(d) { return 0.9 * (d <= 100 ? 1 : d >= 200 ? 0 : 0.5 * (1 + Math.cos(Math.PI * (d - 100) / 100))); }
  // gps.channel: "ble" (Rounds 0-3: 10% loss, old beacons) or "espnow" (Round 4: range-dependent loss, 2-10 ms latency,
  // v2 beacons with flags). Loss and latency then come from their own random stream, so the GPS noise model is the same.
  function syntheticPass(name, seed, gps = {}) {
    const sc = SCEN[name], r = rng(seed), G = Object.assign({ shared: 2.0, own: 1.0, tau: 8, loss: 0.1, channel: "ble" }, gps), dt = 0.1;
    const esp = G.channel === "espnow", rc = esp ? rng((seed ^ 0x5eed1e55) >>> 0) : null;
    const a = Math.exp(-dt / G.tau), k = Math.sqrt(1 - a * a);
    let cs = [gauss(r) * G.shared, gauss(r) * G.shared], e1 = [gauss(r) * G.own, gauss(r) * G.own], e2 = [gauss(r) * G.own, gauss(r) * G.own];
    const jit = 1 + (r() - 0.5) * 0.2, o = Object.assign({}, sc.o, { kmh: sc.o.kmh * jit, x: sc.o.x + (r() - 0.5) * 0.4 });
    const ticks = [];
    for (let i = 0; i < sc.secs / dt; i++) {
      const t = i * dt, own = { x: 0, y: sc.own / 3.6 * t }, them = truth(sc, o, t);
      for (const e of [cs, e1, e2]) { const s = e === cs ? G.shared : G.own; e[0] = a * e[0] + k * s * gauss(r); e[1] = a * e[1] + k * s * gauss(r); }
      const dist = Math.hypot(them.x - own.x, them.y - own.y);
      const ownMeas = { x: own.x + cs[0] + e1[0], y: own.y + cs[1] + e1[1], kmh: sc.own + gauss(r) * 0.5, hdg: gauss(r) * 2 };
      if (!esp) {
        ticks.push({ t, dist, own: ownMeas,
          beacon: r() < G.loss ? null : { id: 1, x: them.x + cs[0] + e2[0], y: them.y + cs[1] + e2[1], kmh: Math.max(0, them.kmh + gauss(r) * 0.5), hdg: them.hdg + gauss(r) * 2, kind: o.kind } });
        continue;
      }
      const kmh = Math.round(Math.max(0, them.kmh + gauss(r) * 0.5) * 10) / 10, hdg = Math.round(((them.hdg + gauss(r) * 2) % 360 + 360) % 360 * 10) / 10;
      const b = { id: 1, x: them.x + cs[0] + e2[0], y: them.y + cs[1] + e2[1], kmh, hdg, kind: o.kind, v: 2, brake: them.brake,
        decel: them.brake ? Math.round(Math.max(0, them.decel + gauss(rc) * 0.3) * 10) / 10 : 0, ind: them.ind, parked: !!sc.parked, hop: 0, seq: i };
      const got = rc() < espnowRecv(dist), lat = 2 + Math.floor(rc() * 9);
      ticks.push({ t, dist, own: ownMeas, beacon: got ? b : null, arriveMs: got ? lat : undefined });
    }
    // true time of closest approach (for lead time)
    let iMin = 0; ticks.forEach((x, i) => { if (x.dist < ticks[iMin].dist) iMin = i; });
    return { ticks, tClosest: ticks[iMin].t, minDist: ticks[iMin].dist, hazard: sc.hazard, channel: esp ? "espnow" : "ble" };
  }
  // mode.oldBeacons: drop the v2 flags (what a Round 3 unit would make of the same packets)
  function runPass(pass, opts, mode = {}) {
    const c = create(opts); let firstWarn = null, firstCaution = null, warnTicks = 0;
    for (const x of pass.ticks) {
      const ms = Math.round(x.t * 1000), b = x.beacon && mode.oldBeacons && x.beacon.v ? { id: x.beacon.id, x: x.beacon.x, y: x.beacon.y, kmh: x.beacon.kmh, hdg: x.beacon.hdg, kind: x.beacon.kind } : x.beacon;
      let now = ms;
      if (pass.channel === "espnow") {   // ESP-NOW: heard on arrival, unit ticks 10 ms after the send
        if (b) c.hear(b, ms + x.arriveMs);
        now = ms + 10;
      } else if (b) c.hear(b, now);
      const ev = c.tick(x.own, now);
      if (ev.level >= 1 && firstCaution == null) firstCaution = x.t;
      if (ev.level >= 2) { warnTicks++; if (firstWarn == null) firstWarn = x.t; }
    }
    return { firstWarn, firstCaution, warnTicks, lead: firstWarn == null ? null : pass.tClosest - firstWarn };
  }
  return { create, message, parse, riderText, SCEN, syntheticPass, runPass, espnowRecv, brakeTime, DEFAULTS: DEF, KIND };
});
