/*
 * RakshaRide V2V over ESP-NOW: the beacon each crash unit broadcasts about 10 times a second, and the small pieces of
 * firmware logic around it. hardware/crash-unit/v2v_logic.h is the C++ the unit runs; this file is its line-by-line
 * JavaScript port, and tests/v2v.test.js checks that both print exactly the same on the same input
 * (hardware/test/v2v_replay.cpp). Keep the two in step. The approach logic itself (time and distance of closest
 * approach, warning levels) is lib/approach.js, ported to the same header.
 *
 * Beacon v2, 27 bytes, little-endian, broadcast to FF:FF:FF:FF:FF:FF:
 *   0 'R'  1 version 2  2-5 id (random, changed every 10 min)  6-9 lat x 1e7  10-13 lon x 1e7
 *   14-15 speed x 10 km/h  16-17 heading x 10 deg  18 kind T|C|B|A  19 flags: 1 hard braking, 2 indicator left,
 *   4 indicator right, 8 parked  20 deceleration x 10 m/s^2  21 lean deg (+ right)  22 hop count  23-24 sequence
 *   25-26 CRC-16/CCITT-FALSE of bytes 0-24
 * Flags come from the sender's own sensors (Motion below): hard braking = longitudinal deceleration >= 0.4 g for
 * 300 ms; indicator = a wired indicator if fitted, else a lean of 8 deg or more held 0.5 s above 15 km/h (which also
 * happens in curves); parked = phone speed under 1 km/h for 60 s or more.
 * Relay (optional, one hop): a unit re-broadcasts beacons it heard directly (hop 0) with hop 1, once per id and
 * sequence, at most 20 a second. Every receiver de-duplicates by id and sequence.
 * Nothing here has run on a board. Only vehicles with a unit send beacons.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./approach.js"));
  else root.RRV2V = factory(root.RRApproach);
})(typeof self !== "undefined" ? self : this, function (AP) {
  const LEN = 27, KINDS = "TCBA", R_EARTH = 6371000, DEG = Math.PI / 180, G0 = 9.80665;

  function crc16(b, n) {   // CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF
    let c = 0xffff;
    for (let i = 0; i < n; i++) { c ^= b[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
    return c;
  }
  const clamp = (x, lo, hi) => x < lo ? lo : x > hi ? hi : x;
  const rnd = x => Math.floor(x + 0.5);
  // b: { id, lat, lon, kmh, hdg, kind, brake, ind 'L'|'R'|'', parked, decel (m/s^2), lean (deg), hop, seq } -> 27 bytes
  function encode(b) {
    const u = new Uint8Array(LEN), d = new DataView(u.buffer);
    let h = b.hdg % 360; if (h < 0) h += 360;
    u[0] = 0x52; u[1] = 2; d.setUint32(2, b.id >>> 0, true);
    d.setInt32(6, clamp(rnd(b.lat * 1e7), -900000000, 900000000), true); d.setInt32(10, clamp(rnd(b.lon * 1e7), -1800000000, 1800000000), true);
    d.setUint16(14, clamp(rnd(b.kmh * 10), 0, 65535), true); d.setUint16(16, rnd(h * 10) % 3600, true);
    u[18] = KINDS.includes(b.kind) && b.kind ? b.kind.charCodeAt(0) : 67;
    u[19] = (b.brake ? 1 : 0) | (b.ind === "L" ? 2 : 0) | (b.ind === "R" ? 4 : 0) | (b.parked ? 8 : 0);
    u[20] = clamp(rnd((b.decel || 0) * 10), 0, 255); d.setInt8(21, clamp(rnd(b.lean || 0), -127, 127));
    u[22] = clamp(b.hop | 0, 0, 255); d.setUint16(23, (b.seq | 0) & 0xffff, true);
    d.setUint16(25, crc16(u, 25), true);
    return u;
  }
  // -> { v: 2, id, lat, lon, kmh, hdg, kind, brake, ind, parked, decel, lean, hop, seq } or null (wrong length, tag, version or CRC)
  function decode(u) {
    if (!u || u.length !== LEN || u[0] !== 0x52 || u[1] !== 2) return null;
    const d = new DataView(u.buffer, u.byteOffset, LEN);
    if (d.getUint16(25, true) !== crc16(u, 25)) return null;
    const f = u[19], k = String.fromCharCode(u[18]);
    return { v: 2, id: d.getUint32(2, true), lat: d.getInt32(6, true) / 1e7, lon: d.getInt32(10, true) / 1e7, kmh: d.getUint16(14, true) / 10,
      hdg: d.getUint16(16, true) / 10, kind: KINDS.includes(k) ? k : "C", brake: !!(f & 1), ind: f & 2 ? "L" : f & 4 ? "R" : "",
      parked: !!(f & 8), decel: u[20] / 10, lean: d.getInt8(21), hop: u[22], seq: d.getUint16(23, true) };
  }
  // local metres (x east, y north) of a point from an origin; fine within a few km
  function toLocal(lat0, lon0, lat, lon) { return [(lon - lon0) * DEG * R_EARTH * Math.cos(lat0 * DEG), (lat - lat0) * DEG * R_EARTH]; }

  // The sender's own flags from its MPU6050 (100 Hz) and the phone's speed. Axes: the board axis that points forward
  // (fwdAxis 0..2, fwdSign) and the roll sign are mount settings, checked on the bench.
  const MDEF = { fwdAxis: 0, fwdSign: 1, rollSign: 1, gravTauS: 3, dynG: 0.15, decelAlpha: 0.2, brakeOnG: 0.4, brakeOnMs: 300, brakeOffG: 0.25, brakeOffMs: 500,
    brakeMinKmh: 5, biasTauS: 30, biasMaxDps: 5, leanLeakS: 4, leanIndDeg: 8, leanOffDeg: 4, leanIndMs: 500, leanMinKmh: 15, parkedKmh: 1, parkedMs: 60000 };
  class Motion {
    constructor(cfg = {}) {
      this.c = Object.assign({}, MDEF, cfg);
      this.has = false; this.last = 0; this.grav = [0, 0, 1]; this.dlp = 0; this.onMs = 0; this.offMs = 0; this.brake = false;
      this.bias = 0; this.lean = 0; this.sideMs = 0; this.side = 0; this.leanInd = ""; this.wired = ""; this.wiredOn = false; this.stillMs = 0; this.parked = false;
    }
    setIndicator(ind) { this.wiredOn = true; this.wired = ind || ""; }   // a wired indicator, when fitted, replaces the lean
    get ind() { return this.wiredOn ? this.wired : this.leanInd; }
    get decel() { return this.brake ? Math.max(0, this.dlp) * G0 : 0; }
    step(now, ax, ay, az, gx, gy, gz, kmh) {   // accel in g, gyro in deg/s, kmh < 0 = unknown
      const c = this.c, a = [ax, ay, az], g = [gx, gy, gz];
      if (!this.has) { this.has = true; this.last = now; this.grav = [ax, ay, az]; return; }
      let dt = (now - this.last) / 1000; this.last = now;
      if (dt < 0) dt = 0; if (dt > 0.1) dt = 0.1;
      const dx = a[0] - this.grav[0], dy = a[1] - this.grav[1], dz = a[2] - this.grav[2];
      if (Math.sqrt(dx * dx + dy * dy + dz * dz) < c.dynG) { const k = dt / c.gravTauS; for (let i = 0; i < 3; i++) this.grav[i] += k * (a[i] - this.grav[i]); }
      const decelG = -(a[c.fwdAxis] - this.grav[c.fwdAxis]) * c.fwdSign;
      this.dlp += c.decelAlpha * (decelG - this.dlp);
      const ms = dt * 1000;
      if (!this.brake) {
        this.onMs = this.dlp >= c.brakeOnG && (kmh < 0 || kmh >= c.brakeMinKmh) ? this.onMs + ms : 0;
        if (this.onMs >= c.brakeOnMs) { this.brake = true; this.offMs = 0; }
      } else {
        this.offMs = this.dlp < c.brakeOffG ? this.offMs + ms : 0;
        if (this.offMs >= c.brakeOffMs) { this.brake = false; this.onMs = 0; }
      }
      const w = g[c.fwdAxis] * c.rollSign;   // roll rate, + = leaning right
      if (Math.abs(w - this.bias) < c.biasMaxDps) this.bias += dt / c.biasTauS * (w - this.bias);
      this.lean = this.lean * (1 - dt / c.leanLeakS) + (w - this.bias) * dt;
      const s = kmh >= c.leanMinKmh ? (this.lean >= c.leanIndDeg ? 1 : this.lean <= -c.leanIndDeg ? -1 : 0) : 0;
      if (s !== 0 && s === this.side) this.sideMs += ms; else { this.side = s; this.sideMs = s !== 0 ? ms : 0; }
      if (this.side !== 0 && this.sideMs >= c.leanIndMs) this.leanInd = this.side > 0 ? "R" : "L";
      else if (Math.abs(this.lean) < c.leanOffDeg || kmh < c.leanMinKmh) this.leanInd = "";
      this.stillMs = kmh >= 0 && kmh < c.parkedKmh ? this.stillMs + ms : 0;
      this.parked = this.stillMs >= c.parkedMs;
    }
  }

  // De-duplication and the optional one-hop relay. accept() -> { fresh, relay }.
  const RDEF = { ring: 64, ratePerS: 20, burst: 10, on: true };
  class Relay {
    constructor(cfg = {}) { this.c = Object.assign({}, RDEF, cfg); this.ids = new Array(this.c.ring).fill(0); this.seqs = new Array(this.c.ring).fill(-1); this.pos = 0; this.tokens = this.c.burst * 1000; this.last = 0; this.started = false; }
    accept(now, id, seq, hop, ownId) {
      if (!this.started) { this.started = true; this.last = now; }
      const el = now - this.last; this.last = now;
      this.tokens = Math.min(this.c.burst * 1000, this.tokens + (el > 0 ? (el < 100000 ? el : 100000) : 0) * this.c.ratePerS);
      if (id === ownId) return { fresh: false, relay: false };
      for (let i = 0; i < this.c.ring; i++) if (this.ids[i] === id && this.seqs[i] === seq) return { fresh: false, relay: false };
      this.ids[this.pos] = id; this.seqs[this.pos] = seq; this.pos = (this.pos + 1) % this.c.ring;
      let relay = false;
      if (this.c.on && hop === 0 && this.tokens >= 1000) { this.tokens -= 1000; relay = true; }
      return { fresh: true, relay };
    }
  }

  // The unit's own position: the phone's "S,<kmh>,<lat>,<lon>,<epoch_s>" once a second, heading from successive fixes
  // (2 m apart or more), carried forward with speed and heading between fixes for at most 2 s.
  class Own {
    constructor() { this.has = false; this.at = 0; this.lat = 0; this.lon = 0; this.kmh = 0; this.hdg = 0; this.hLat = 0; this.hLon = 0; this.hHas = false; }
    onPhoneMessage(now, m) {
      if (m[0] !== "S" || m[1] !== ",") return;
      const p = m.slice(2).split(","), k = parseFloat(p[0]), la = parseFloat(p[1]), lo = parseFloat(p[2]);
      if (isNaN(k) || isNaN(la) || isNaN(lo) || (la === 0 && lo === 0)) return;
      this.kmh = k; this.lat = la; this.lon = lo; this.at = now; this.has = true;
      if (!this.hHas) { this.hLat = la; this.hLon = lo; this.hHas = true; return; }
      const d = toLocal(this.hLat, this.hLon, la, lo);
      if (Math.sqrt(d[0] * d[0] + d[1] * d[1]) >= 2) {
        let h = Math.atan2(d[0], d[1]) / DEG; if (h < 0) h += 360;
        this.hdg = h; this.hLat = la; this.hLon = lo;
      }
    }
    fresh(now) { return this.has && now - this.at < 3000; }
    position(now) {   // [lat, lon]
      let s = (now - this.at) / 1000; if (s < 0) s = 0; if (s > 2) s = 2;
      const m = this.kmh / 3.6 * s;
      return [this.lat + m * Math.cos(this.hdg * DEG) / R_EARTH / DEG, this.lon + m * Math.sin(this.hdg * DEG) / (R_EARTH * Math.cos(this.lat * DEG)) / DEG];
    }
  }

  // ---------------- replay (tests/v2v.test.js): the same script through this file and hardware/test/v2v_replay.cpp ----------------
  const hex = u => Array.from(u, x => x.toString(16).padStart(2, "0")).join("");
  const dline = b => b ? `D ${b.id} ${rnd(b.lat * 1e7)} ${rnd(b.lon * 1e7)} ${rnd(b.kmh * 10)} ${rnd(b.hdg * 10)} ${b.kind} ${(b.brake ? 1 : 0) | (b.ind === "L" ? 2 : 0) | (b.ind === "R" ? 4 : 0) | (b.parked ? 8 : 0)} ${rnd(b.decel * 10)} ${b.lean} ${b.hop} ${b.seq}` : "D bad";
  function replayRun(script, opts) {
    const tr = AP.create(opts), mo = new Motion(), re = new Relay(), own = new Own(), out = [];
    let mPrev = "";
    for (const line of script.split("\n")) {
      const t = line.trim().split(/\s+/), k = t[0];
      if (k === "b") tr.hear({ id: +t[2], x: +t[3], y: +t[4], kmh: +t[5], hdg: +t[6], kind: t[7], v: +t[8], brake: t[9] === "1", decel: +t[10], ind: t[11] === "-" ? "" : t[11], parked: t[12] === "1" }, +t[1]);
      else if (k === "k") out.push(`${t[1]} ${AP.message(tr.tick({ x: +t[2], y: +t[3], kmh: +t[4], hdg: +t[5] }, +t[1]))}`);
      else if (k === "e") {
        const u = encode({ id: +t[1], lat: +t[2], lon: +t[3], kmh: +t[4], hdg: +t[5], kind: t[6], brake: t[7] === "1", ind: t[8] === "-" ? "" : t[8], parked: t[9] === "1", decel: +t[10], lean: +t[11], hop: +t[12], seq: +t[13] });
        out.push(`E ${hex(u)}`); out.push(dline(decode(u)));
      } else if (k === "x") out.push(dline(decode(Uint8Array.from((t[1].match(/../g) || []).map(h => parseInt(h, 16))))));
      else if (k === "m") {
        mo.step(+t[1], +t[2], +t[3], +t[4], +t[5], +t[6], +t[7], +t[8]);
        const s = `${mo.brake ? 1 : 0} ${rnd(mo.decel * 10)} ${mo.ind || "-"} ${mo.parked ? 1 : 0}`;
        if (s !== mPrev) { out.push(`${t[1]} M ${s} ${rnd(mo.lean)}`); mPrev = s; }
      } else if (k === "r") { const a = re.accept(+t[1], +t[2], +t[3], +t[4], +t[5]); out.push(`${t[1]} R ${a.fresh ? 1 : 0} ${a.relay ? 1 : 0}`); }
      else if (k === "s") own.onPhoneMessage(+t[1], t[2]);
      else if (k === "o") { const p = own.position(+t[1]); out.push(`${t[1]} O ${rnd(p[0] * 1e7)} ${rnd(p[1] * 1e7)} ${rnd(own.hdg * 10)} ${own.fresh(+t[1]) ? 1 : 0}`); }
    }
    return out;
  }
  // A simulated ESP-NOW pass (lib/approach.js syntheticPass) as a replay script, timed as runPass times it.
  function passScript(pass, mode = {}) {
    const L = [];
    for (const x of pass.ticks) {
      const ms = Math.round(x.t * 1000), b = x.beacon, esp = pass.channel === "espnow", now = esp ? ms + 10 : ms;
      if (b) {
        const v2 = b.v === 2 && !mode.oldBeacons;
        L.push(`b ${esp ? ms + x.arriveMs : ms} ${b.id} ${b.x} ${b.y} ${b.kmh} ${b.hdg} ${b.kind} ${v2 ? 2 : 0} ${v2 && b.brake ? 1 : 0} ${v2 ? b.decel : 0} ${v2 && b.ind ? b.ind : "-"} ${v2 && b.parked ? 1 : 0}`);
      }
      L.push(`k ${now} ${x.own.x} ${x.own.y} ${x.own.kmh} ${x.own.hdg}`);
    }
    return L.join("\n") + "\n";
  }
  return { LEN, crc16, encode, decode, toLocal, Motion, Relay, Own, replayRun, passScript, MOTION_DEFAULTS: MDEF, RELAY_DEFAULTS: RDEF };
});
