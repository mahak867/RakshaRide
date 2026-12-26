/*
 * Fall Guard SideSight: warns a truck or bus driver that a two-wheeler is in a blind spot, and warns the rider.
 *
 * Why: two-wheeler riders are about 45% of India's road deaths (MoRTH, Road Accidents in India 2022 and 2023), and a
 * truck was the "perpetrating" vehicle in about 20% of all road deaths in 2022 (ITF Safe Rates report, citing MoRTH).
 * India's draft blind-spot standard for trucks and buses, AIS-186 (BSIS), is written for BICYCLES only and, like
 * UN R151, only has to work up to 30 km/h on new vehicles. Motorcycles, highway lane changes and the trucks already on
 * the road are not covered. Sources: research/blindspot.md.
 *
 * How it works (two independent ways to see a rider, so it still helps when only the truck is fitted):
 *  1. Radio: the rider's Fall Guard crash unit (or an Android phone) sends a Bluetooth LE advertisement every 100 ms
 *     with a random ID that changes every 10 minutes, the rider's speed and a flag. Receivers on the truck (left
 *     mirror, right mirror, rear) measure the signal strength (RSSI). The truck's steel body blocks 2.4 GHz, so the
 *     receiver on the rider's side hears a much stronger signal than the others: we compare receivers to pick a
 *     ZONE, we do not try to compute a distance (RSSI is too noisy for metres: +-6 dB allowed by the Bluetooth spec,
 *     up to 15 dB between advertising channels, about 19 dB of body blocking; arXiv 2006.09099).
 *  2. Sensor: a waterproof ultrasonic sensor (JSN-SR04T, 0.25-4.5 m) on the truck's flank or rear. It sees riders who
 *     carry nothing, but it also sees poles and kerbs, so on its own it only gives a "caution" and only at low speed.
 *
 * Warnings are staged like UN R151 / AIS-186: level 1 "caution" (a light) when someone is in a zone, level 2
 * "warning" (light and buzzer) when the driver signals or starts to turn towards that side, or moves off with someone
 * in front, or reverses with someone behind. The truck also broadcasts the rider's ID back, and the rider's unit buzzes
 * and the rider's phone shows "You are in a truck's blind spot".
 *
 * Noise handling: median of the last 3 readings per receiver, then an exponential average; a zone is entered only
 * when the best receiver is above its threshold AND beats the next by a margin in 3 of the last 5 ticks (100 ms each),
 * and left only after 3 ticks below a lower exit threshold (hysteresis). A rider whose own unit says 0 km/h beside a
 * truck doing more than 15 km/h is a parked bike: ignored. The ultrasonic echo must persist 0.6 s while the truck is
 * moving, so a pole that sweeps past the beam does not count.
 *
 * BlindSpotCore (below) is a line-by-line port of hardware/truck-unit/blindspot_logic.h, which runs on the truck's
 * ESP32. All arithmetic on non-integers is rounded to 32-bit floats as on the ESP32, so tests/blindspot.test.js can
 * check that the compiled C++ and this file print exactly the same. Keep the two in step.
 *
 * Everything measured so far is on SIMULATED passes (syntheticPass below, a log-distance radio model with shadowing,
 * fading, packet loss and truck-body blocking). The thresholds must be re-tuned on the bench with tape-measured
 * positions (docs/blindspot.md) before anyone trusts the numbers.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRBlindSpot = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const f = Math.fround;

  const BS_DEFAULTS = {
    tickMs: 100,          // the caller ticks the core every 100 ms
    staleMs: 1200,        // a receiver that has not heard a rider for this long no longer counts
    alpha: 0.35,          // exponential average of the median-of-3 RSSI
    marginDb: 4,          // to enter, the best receiver must beat the next one by this much
    switchDb: 6,          // a rider in a zone leaves it if another receiver beats this one by this much
    mOfN: 3,              // ... in 3 of the last 5 ticks
    exitTicks: 3,         // leave a zone after 3 ticks below the exit threshold
    parkedKmh: 3, parkedTruckKmh: 15,   // rider says < 3 km/h while the truck does > 15 km/h: a parked bike
    sonarMinCm: 20,       // closer than this is the truck's own body or water on the sensor
    sonarFreshMs: 500,    // an ultrasonic reading older than this does not count
    sonarHoldMs: 600,     // while moving, the echo must persist this long (a pole sweeps past the beam faster)
    sensorMaxKmh: 30,     // sensor-only caution only up to this speed (kerbs, poles and guard rails at speed)
    movingOffKmh: 5,      // below this, someone in front is a moving-off warning (UN R159 / AIS-187 idea)
    frontMaxKmh: 15, rearMaxKmh: 10,
  };
  // Receivers (nodes). name: where it is mounted; zone: L left, R right, F front-near, B behind (several receivers can
  // share a zone, e.g. the left mirror and the left rear corner); enter/exit in dBm; depth: ultrasonic range in cm
  // (0 = no ultrasonic sensor on this receiver). Thresholds were set on simulated passes and must be re-tuned on the bench.
  // The left side gets three receivers because in India a left turn cuts across riders filtering on the left.
  const NODES_DEFAULT = [
    { name: "LF", zone: "L", enter: -71, exit: -76, depth: 0 },     // left mirror
    { name: "LM", zone: "L", enter: -71, exit: -76, depth: 300 },   // middle of the left flank, ultrasonic pointing left
    { name: "LR", zone: "L", enter: -71, exit: -76, depth: 0 },     // left rear corner
    { name: "RF", zone: "R", enter: -71, exit: -76, depth: 0 },     // right mirror
    { name: "RR", zone: "R", enter: -71, exit: -76, depth: 0 },     // right rear corner
    { name: "F", zone: "F", enter: -68, exit: -75, depth: 200 },    // front bumper, ultrasonic pointing ahead
    { name: "B", zone: "B", enter: -70, exit: -77, depth: 300 },    // rear, ultrasonic pointing back
  ];
  const MAX_RIDERS = 8, MAX_NODES = 8, HIST = 5, ZONES = "LRFB";
  const IND = { none: 0, L: 1, R: 2 };
  const SRC = ["none", "radio", "sensor", "both"];

  class BlindSpotCore {
    // emit(event): {t, zone, level, src, n} each time a zone's level, source or rider count changes
    constructor(emit, nodes = NODES_DEFAULT, cfg = {}) {
      this.emit = emit; this.c = { ...BS_DEFAULTS, ...cfg };
      for (const k in this.c) this.c[k] = f(this.c[k]);
      this.nodes = nodes.slice(0, MAX_NODES).map(n => ({ name: n.name || n.zone, z: ZONES.indexOf(n.zone), enter: f(n.enter), exit: f(n.exit), depth: n.depth | 0 }));
      this.nN = this.nodes.length;
      this.has = [false, false, false, false];
      for (const n of this.nodes) if (n.z >= 0) this.has[n.z] = true;
      this.riders = [];
      for (let i = 0; i < MAX_RIDERS; i++) this.riders.push(this.blankRider());
      this.son = this.nodes.map(() => ({ cm: [0, 0, 0], n: 0, pos: 0, lastT: 0, present: false, since: 0 }));
      this.out = [0, 1, 2, 3].map(() => ({ level: 0, src: 0, n: 0 }));
      this.kmh = f(-1); this.ind = 0; this.reverse = false;
    }
    blankRider() {
      const r = { used: false, id: 0, lastT: 0, spd: f(-1), zone: -1, out: 0, hist: [-1, -1, -1, -1, -1], hp: 0, node: [] };
      for (let k = 0; k < MAX_NODES; k++) r.node.push({ raw: [0, 0, 0], n: 0, pos: 0, ema: f(0), has: false, lastT: 0 });
      return r;
    }
    nodeIndex(name) { for (let k = 0; k < this.nN; k++) if (this.nodes[k].name === name) return k; return -1; }

    // truck state: speed in km/h (< 0 unknown), indicator 0 none / 1 left / 2 right, reversing
    setTruck(kmh, ind, reverse) { this.kmh = f(kmh); this.ind = ind | 0; this.reverse = !!reverse; }

    // one Bluetooth packet heard by receiver k: rider id (uint32), rssi (integer dBm), rider speed (km/h, < 0 unknown)
    observe(t, k, id, rssi, spd) {
      if (k < 0 || k >= this.nN || this.nodes[k].z < 0) return;
      id = id >>> 0; rssi = rssi | 0;
      let s = -1;
      for (let i = 0; i < MAX_RIDERS; i++) if (this.riders[i].used && this.riders[i].id === id) { s = i; break; }
      if (s < 0) {
        for (let i = 0; i < MAX_RIDERS; i++) if (!this.riders[i].used) { s = i; break; }
        if (s < 0) { s = 0; for (let i = 1; i < MAX_RIDERS; i++) if (this.riders[i].lastT < this.riders[s].lastT) s = i; }
        this.riders[s] = this.blankRider(); this.riders[s].used = true; this.riders[s].id = id;
      }
      const r = this.riders[s], e = r.node[k];
      if (e.has && t - e.lastT > this.c.staleMs) { e.n = 0; e.pos = 0; e.has = false; }
      e.raw[e.pos] = rssi; e.pos = (e.pos + 1) % 3; if (e.n < 3) e.n++;
      let med;
      if (e.n === 1) med = f(e.raw[0]);
      else if (e.n === 2) med = f(f(e.raw[0] + e.raw[1]) / f(2));
      else { const a = e.raw[0], b = e.raw[1], c = e.raw[2]; med = f(Math.max(Math.min(a, b), Math.min(Math.max(a, b), c))); }
      if (!e.has) { e.ema = med; e.has = true; } else e.ema = f(e.ema + f(this.c.alpha * f(med - e.ema)));
      e.lastT = t; r.lastT = t; r.spd = f(spd);
    }

    // one ultrasonic reading at receiver k: distance in cm, 0 = no echo
    sonar(t, k, cm) {
      if (k < 0 || k >= this.nN || !this.nodes[k].depth) return;
      const s = this.son[k], c = this.c;
      s.cm[s.pos] = cm | 0; s.pos = (s.pos + 1) % 3; if (s.n < 3) s.n++;
      let hits = 0;
      for (let i = 0; i < s.n; i++) if (s.cm[i] > c.sonarMinCm && s.cm[i] < this.nodes[k].depth) hits++;
      const present = s.n >= 2 && hits >= 2;
      if (present && !s.present) s.since = t;
      s.present = present; s.lastT = t;
    }

    tick(t) {
      const c = this.c, v = this.kmh < f(0) ? f(0) : this.kmh;
      const sc = [f(0), f(0), f(0), f(0)], ok = [false, false, false, false], en = [f(0), f(0), f(0), f(0)], ex = [f(0), f(0), f(0), f(0)];
      for (let i = 0; i < MAX_RIDERS; i++) {
        const r = this.riders[i];
        if (!r.used) continue;
        if (t - r.lastT > c.staleMs) { this.riders[i] = this.blankRider(); continue; }
        // each zone's score: the strongest of its receivers that heard this rider recently
        for (let z = 0; z < 4; z++) ok[z] = false;
        for (let k = 0; k < this.nN; k++) {
          const e = r.node[k], z = this.nodes[k].z;
          if (!e.has || t - e.lastT > c.staleMs) continue;
          if (!ok[z] || e.ema > sc[z]) { ok[z] = true; sc[z] = e.ema; en[z] = this.nodes[k].enter; ex[z] = this.nodes[k].exit; }
        }
        let best = -1, second = -1;
        for (let z = 0; z < 4; z++) {
          if (!ok[z]) continue;
          if (best < 0 || sc[z] > sc[best]) { second = best; best = z; }
          else if (second < 0 || sc[z] > sc[second]) second = z;
        }
        const parked = r.spd >= f(0) && r.spd < c.parkedKmh && v > c.parkedTruckKmh;
        if (r.zone >= 0) {
          const z = r.zone;
          let stay = ok[z] && sc[z] >= ex[z] && !parked;
          if (stay && best >= 0 && best !== z && f(sc[best] - sc[z]) >= c.switchDb) stay = false;
          if (stay) r.out = 0; else r.out++;
          if (parked || r.out >= c.exitTicks) { r.zone = -1; r.out = 0; for (let h = 0; h < HIST; h++) r.hist[h] = -1; }
        }
        let cand = -1;
        if (!parked && best >= 0 && sc[best] >= en[best] && (second < 0 || f(sc[best] - sc[second]) >= c.marginDb)) cand = best;
        r.hist[r.hp] = cand; r.hp = (r.hp + 1) % HIST;
        if (r.zone < 0 && cand >= 0) {
          let m = 0;
          for (let h = 0; h < HIST; h++) if (r.hist[h] === cand) m++;
          if (m >= c.mOfN) { r.zone = cand; r.out = 0; }
        }
      }
      for (let z = 0; z < 4; z++) {
        if (!this.has[z]) continue;
        let n = 0, sensor = false;
        for (let i = 0; i < MAX_RIDERS; i++) if (this.riders[i].used && this.riders[i].zone === z) n++;
        for (let k = 0; k < this.nN; k++) {
          const s = this.son[k];
          if (this.nodes[k].z === z && this.nodes[k].depth && s.present && t - s.lastT <= c.sonarFreshMs && (v <= c.movingOffKmh || t - s.since >= c.sonarHoldMs)) sensor = true;
        }
        const lvl = this.level(z, n > 0, sensor, v);
        const src = lvl > 0 ? (n > 0 ? 1 : 0) + (sensor ? 2 : 0) : 0, nn = lvl > 0 ? n : 0;
        const o = this.out[z];
        if (o.level !== lvl || o.src !== src || o.n !== nn) {
          o.level = lvl; o.src = src; o.n = nn;
          if (this.emit) this.emit({ t, zone: ZONES[z], level: lvl, src, n: nn });
        }
      }
    }

    level(z, radio, sensor, v) {
      const c = this.c;
      const seen = radio || (sensor && v <= c.sensorMaxKmh);
      if (!seen) return 0;
      if (z === 0 || z === 1) return this.ind === z + 1 ? 2 : 1;
      if (z === 2) return v < c.movingOffKmh ? 2 : v <= c.frontMaxKmh ? 1 : 0;
      return this.reverse ? 2 : v <= c.rearMaxKmh ? 1 : 0;
    }

    // riders to warn back (the truck broadcasts these IDs): [{id, zone, level}]
    riderWarnings() {
      const out = [];
      for (let i = 0; i < MAX_RIDERS; i++) {
        const r = this.riders[i];
        if (!r.used || r.zone < 0) continue;
        const lvl = this.out[r.zone].level;
        if (lvl > 0) out.push({ id: r.id, zone: ZONES[r.zone], level: lvl });
      }
      return out;
    }
    state() { const o = []; for (let z = 0; z < 4; z++) if (this.has[z]) o.push({ zone: ZONES[z], ...this.out[z] }); return o; }
  }

  // ======================================================================================================
  // Over-the-air formats (Bluetooth LE legacy advertising, so the ESP32 DevKit v1's Bluetooth 4.2 can do it).
  // Manufacturer-specific data with company ID 0xFFFF (the Bluetooth SIG's value for testing; a product would need
  // its own ID). Rider beacon payload, 6 bytes: id (4, little-endian), speed km/h (255 = unknown), flags
  // (bit 0: SOS active; bits 4-7: version 1). Truck warning payload, 7 bytes: 'W', 'R', id (4), zone<<4 | level
  // (a different length, so the two can never be confused).
  // ======================================================================================================
  const COMPANY = 0xffff, VERSION = 1;
  function beaconPayload(id, kmh, sos) {
    const b = [id & 255, (id >>> 8) & 255, (id >>> 16) & 255, (id >>> 24) & 255];
    b.push(kmh < 0 || kmh == null ? 255 : Math.max(0, Math.min(254, Math.round(kmh))));
    b.push((VERSION << 4) | (sos ? 1 : 0));
    return [COMPANY & 255, COMPANY >> 8, ...b];
  }
  function parseBeacon(bytes) {   // manufacturer data including the 2-byte company ID
    if (!bytes || bytes.length !== 8 || bytes[0] !== 0xff || bytes[1] !== 0xff) return null;
    if ((bytes[7] >> 4) !== VERSION) return null;
    return { id: (bytes[2] | bytes[3] << 8 | bytes[4] << 16 | bytes[5] << 24) >>> 0, kmh: bytes[6] === 255 ? -1 : bytes[6], sos: !!(bytes[7] & 1) };
  }
  function warningPayload(id, zone, level) {
    return [0xff, 0xff, 0x57, 0x52, id & 255, (id >>> 8) & 255, (id >>> 16) & 255, (id >>> 24) & 255, (ZONES.indexOf(zone) << 4) | (level & 15)];
  }
  function parseWarning(bytes) {
    if (!bytes || bytes.length !== 9 || bytes[0] !== 0xff || bytes[1] !== 0xff || bytes[2] !== 0x57 || bytes[3] !== 0x52) return null;
    const z = bytes[8] >> 4, level = bytes[8] & 15;
    if (z > 3 || level < 1 || level > 2) return null;
    return { id: (bytes[4] | bytes[5] << 8 | bytes[6] << 16 | bytes[7] << 24) >>> 0, zone: ZONES[z], level };
  }
  // Messages on the units' serial/BLE text links.
  //   truck unit -> cab phone:  Z,<zone>,<level>,<src 0-3>,<riders>
  //   rider unit -> rider phone: B,<zone>,<level>   (B,-,0 when no truck warning has been heard for 1.5 s)
  //   cab phone -> truck unit:  S,<kmh>   I,<0|L|R>   V,<0|1> (reversing)
  function zoneMessage(ev) { return `Z,${ev.zone},${ev.level},${ev.src},${ev.n}`; }
  function parseMessage(m) {
    const p = String(m).trim().split(",");
    if (p[0] === "Z" && p.length === 5 && ZONES.includes(p[1])) return { kind: "zone", zone: p[1], level: +p[2], src: SRC[+p[3]] || "none", n: +p[4] };
    if (p[0] === "B" && p.length === 3) return { kind: "rider", zone: ZONES.includes(p[1]) ? p[1] : null, level: +p[2] || 0 };
    return null;
  }
  const ZONE_TEXT = { L: "left side", R: "right side", F: "just in front", B: "right behind" };
  function riderText(zone, level) {
    if (!zone || !level) return "";
    return level >= 2 ? `Truck turning or moving: you are in its blind spot (${ZONE_TEXT[zone]}). Drop back.`
      : `You are in a truck's blind spot (${ZONE_TEXT[zone]}). The driver may not see you.`;
  }

  // ======================================================================================================
  // Simulator (JavaScript only). Coordinates relative to the truck: x forward (0 = front bumper, -L = rear),
  // y to the left. India drives on the left, so a left turn cuts across riders filtering on the left.
  // ======================================================================================================
  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  const TRUCK = { length: 10, width: 2.5 };
  // Where each receiver and its ultrasonic sensor sit on a 10 m rigid truck (simulation only).
  // z is the height in metres (the rider's unit sits about 0.8 m up on the frame). The rear-corner receivers sit 1.5 m
  // forward of the rear, so the body shields them from a rider directly behind.
  const RX = { LF: { x: -0.6, y: 1.35, z: 2.2 }, LM: { x: -5, y: 1.3, z: 1.0 }, LR: { x: -8.5, y: 1.3, z: 1.0 }, RF: { x: -0.6, y: -1.35, z: 2.2 },
    RR: { x: -8.5, y: -1.3, z: 1.0 }, F: { x: 0.05, y: 0, z: 0.6 }, B: { x: -10.05, y: 0, z: 1.0 } };
  const SONAR = { LM: { x: -5, y: 1.25, dir: 1 }, F: { x: 0, y: 0, dir: 2 }, B: { x: -10, y: 0, dir: 0 } };

  // Which zone is a point in? Side zones: up to 4 m out from the flank (the rest of the truck's own lane and the
  // next lane, where a lane change goes), from 1 m behind the rear to 2 m ahead of the front bumper (the corner by
  // the cab's front wheel, which a driver sitting on the right cannot see). Around each edge is a buffer ("L?") where
  // either answer is accepted: signal strength cannot tell 4.0 m from 4.8 m.
  function truthZone(x, y) {
    const hw = TRUCK.width / 2, L = TRUCK.length;
    const inX = x >= -L - 1 && x <= 2, nearX = x >= -L - 3 && x <= 4;
    if (inX && y > hw && y <= hw + 4) return "L";
    if (inX && y < -hw && y >= -hw - 4) return "R";
    if (Math.abs(y) <= hw && x > 0.5 && x <= 2.5) return "F";
    if (Math.abs(y) <= 1.5 && x < -L - 1 && x >= -L - 4) return "B";
    if (nearX && y > hw && y <= hw + 5.5) return "L?";
    if (nearX && y < -hw && y >= -hw - 5.5) return "R?";
    if (Math.abs(y) <= 2.5 && ((x > 0 && x <= 3.5) || (x < -L && x >= -L - 5))) return x > 0 ? "F?" : "B?";
    return null;
  }
  // Does the line from (x1,y1) to (x2,y2) pass through the truck's body (shrunk slightly so a receiver on the skin is not blocked by itself)?
  function blocked(x1, y1, x2, y2) {
    const minX = -TRUCK.length + 0.15, maxX = -0.15, minY = -TRUCK.width / 2 + 0.15, maxY = TRUCK.width / 2 - 0.15;
    let t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1;
    for (const [p, q] of [[-dx, x1 - minX], [dx, maxX - x1], [-dy, y1 - minY], [dy, maxY - y1]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
    return t0 < t1;
  }

  const SCENARIOS = {
    // a rider filters past on the left (the classic left-turn crash), the driver indicates left half-way
    left_filter_turn: { truckKmh: [18, 12], rider: { from: [-16, 2.3], to: [4, 2.3] }, durS: 12, indicate: [5, 12, "L"], expect: "L" },
    // a rider pulls up alongside on the left at a junction while the truck waits to turn left
    left_alongside: { truckKmh: [8, 4], rider: { from: [-8, 2.0], to: [-6, 2.0] }, durS: 10, indicate: [3, 10, "L"], expect: "L" },
    // a rider overtakes on the right on a highway, the driver changes lane to the right
    right_overtake: { truckKmh: [45, 45], rider: { from: [-15, -2.6], to: [5, -2.6] }, durS: 10, indicate: [4, 8, "R"], expect: "R" },
    // a rider keeps pace in the next lane on the left (inside the zone: caution, and a warning if the driver indicates)
    next_lane: { truckKmh: [40, 40], rider: { from: [-11, 4.9], to: [-1, 4.9] }, durS: 12, indicate: [8, 12, "L"], expect: "L" },
    // a rider follows close behind at a crawl
    behind_crawl: { truckKmh: [6, 6], rider: { from: [-12.5, 0.2], to: [-12.3, 0.2] }, durS: 10, expect: "B" },
    // truck stopped at a signal, a rider stops right in front of the cab, then the truck moves off
    front_moving_off: { truckKmh: [0, 0, 4], rider: { from: [1.4, 0.3], to: [1.4, 0.3] }, durS: 10, expect: "F" },
    // a rider with no unit pulls up on the left at low speed: only the ultrasonic sensor can see them
    no_beacon_left: { truckKmh: [8, 4], rider: { from: [-6.6, 2.0], to: [-5.4, 2.0], beacon: false }, durS: 10, indicate: [5, 10, "L"], expect: "L" },
    // must NOT warn: a rider two lanes over on the left
    far_lane: { truckKmh: [40, 40], rider: { from: [-11, 8.6], to: [-1, 8.6] }, durS: 12, indicate: [8, 12, "L"], expect: null },
    // must NOT warn on the left: a rider overtaking on the right while the driver indicates left
    wrong_side: { truckKmh: [15, 10], rider: { from: [-14, -2.4], to: [2, -2.4] }, durS: 10, indicate: [3, 10, "L"], expect: "R" },
    // must NOT warn: a parked bike with its unit on, on the left kerb, as the truck drives past
    parked_kerb: { truckKmh: [30, 30], rider: { from: [10, 2.6], to: [10, 2.6], world: true, kmh: 0 }, durS: 7, expect: null },
    // must NOT warn: a pole on the left kerb as the truck passes at 25 km/h
    pole: { truckKmh: [25, 25], rider: { from: [12, 2.2], to: [12, 2.2], world: true, beacon: false, kmh: 0 }, durS: 5, expect: null },
  };

  /*
   * One simulated pass. Returns {events: [...] sorted by t, truth: [{t, zone}] every tick, meta}.
   * events: {t, type: "ble", node, id, rssi, kmh} | {t, type: "sonar", node, cm} | {t, type: "truck", kmh, ind, reverse} | {t, type: "tick"}
   * Radio model (all assumptions, to be replaced by bench data): RSSI at 1 m -59 dBm (ESP32 at 0 dBm, typical),
   * path-loss exponent 2.2, slow shadowing (sigma 3 dB, correlated), a fixed offset per advertising channel
   * (up to +-5 dB), fast fading (sigma 2.5 dB, plus a 15% chance of an 8-15 dB fade), 20 dB through the truck's steel
   * body, 4 dB when the rider's body is between the unit and the receiver, 10% packet loss, receiver floor -95 dBm.
   */
  function syntheticPass(name, seed = 1, opts = {}) {
    const sc = SCENARIOS[name]; if (!sc) throw new Error("unknown scenario " + name);
    const r = rng(seed * 7919 + name.length * 131), nodes = opts.nodes || NODES_DEFAULT;
    const durMs = sc.durS * 1000, ev = [], truth = [];
    const id = (Math.floor(r() * 0xffffffff) >>> 0) || 1;
    const beacon = sc.rider.beacon !== false, jit = () => (r() - 0.5) * 0.4;
    const off = {}, shadow = {};
    for (const n of nodes) { off[n.name] = [0, 1, 2].map(() => (r() - 0.5) * 10); shadow[n.name] = 0; }
    const yJ = jit(), xJ = jit();
    const truckKmhAt = s => { const k = sc.truckKmh, u = s / sc.durS * (k.length - 1), i = Math.min(k.length - 2, Math.floor(u)); return k[i] + (k[i + 1] - k[i]) * (u - i); };
    let worldX = 0;   // truck front, along the road
    const riderAt = s => {
      const u = s / sc.durS, x = sc.rider.from[0] + (sc.rider.to[0] - sc.rider.from[0]) * u + xJ, y = sc.rider.from[1] + (sc.rider.to[1] - sc.rider.from[1]) * u + yJ;
      return sc.rider.world ? { x: x - worldX, y } : { x, y };
    };
    const riderKmh = (s, tk) => sc.rider.kmh != null ? sc.rider.kmh : Math.max(0, tk + ((sc.rider.to[0] - sc.rider.from[0]) / sc.durS) * 3.6);
    let lastTruck = "";
    for (let t = 0; t <= durMs; t += 20) {
      const s = t / 1000, tk = truckKmhAt(s);
      if (t > 0) worldX += tk / 3.6 * 0.02;
      const p = riderAt(s);
      const ind = sc.indicate && s >= sc.indicate[0] && s < sc.indicate[1] ? IND[sc.indicate[2]] : 0;
      const key = `${Math.round(tk)},${ind}`;
      if (t % 100 === 0 && key !== lastTruck) { ev.push({ t, type: "truck", kmh: Math.round(tk), ind, reverse: false }); lastTruck = key; }
      if (beacon && t % 100 === 0) {
        for (const n of nodes) {
          if (r() < 0.1) continue;
          const rx = RX[n.name], d = Math.max(0.3, Math.hypot(p.x - rx.x, p.y - rx.y, rx.z - 0.8));
          shadow[n.name] = 0.8 * shadow[n.name] + 0.6 * gauss(r) * 3;
          let rssi = -59 - 22 * Math.log10(d) + shadow[n.name] + off[n.name][Math.floor(r() * 3)] + gauss(r) * 2.5;
          if (r() < 0.15) rssi -= 8 + r() * 7;
          if (blocked(p.x, p.y, rx.x, rx.y)) rssi -= 20;
          if (rx.x > p.x + 0.3) rssi -= 4;
          rssi = Math.round(rssi);
          if (rssi < -95) continue;
          ev.push({ t: t + Math.floor(r() * 20), type: "ble", node: n.name, id, rssi, kmh: Math.round(riderKmh(s, tk)) });
        }
      }
      if (t % 60 === 0) for (const n of nodes) {
        if (!n.depth) continue;
        const so = SONAR[n.name]; if (!so) continue; let cm = 0;
        const dx = p.x - so.x, dy = p.y - so.y;
        if (so.dir === 1 || so.dir === -1) {
          const lat = dy * so.dir;
          if (lat > 0.1 && lat < 4.5 && Math.abs(dx) <= 0.3 + lat * 0.47) cm = Math.round(lat * 100 + gauss(r) * 3);
        } else { const fw = so.dir === 0 ? -dx : dx; if (fw > 0.1 && fw < 4.5 && Math.abs(dy) <= 0.3 + fw * 0.47) cm = Math.round(fw * 100 + gauss(r) * 3); }
        if (cm && r() < 0.12) cm = 0;          // missed echo (a rider's curved surfaces reflect poorly)
        if (!cm && r() < 0.01) cm = Math.round(30 + r() * 400);   // a stray echo
        ev.push({ t: t + 5, type: "sonar", node: n.name, cm });
      }
      if (t % 100 === 0) {
        ev.push({ t: t + 99, type: "tick" });
        truth.push({ t: t + 99, zone: truthZone(p.x, p.y), ind, kmh: tk, x: +p.x.toFixed(2), y: +p.y.toFixed(2) });
      }
    }
    ev.sort((a, b) => a.t - b.t || (a.type === "tick") - (b.type === "tick"));
    return { events: ev, truth, meta: { simulated: true, scenario: name, seed, riderId: id, beacon, durMs } };
  }

  // Runs a pass through a core; returns the zone state after every tick and all emitted events.
  function runPass(pass, nodes = NODES_DEFAULT, cfg = {}) {
    const emitted = [], core = new BlindSpotCore(e => emitted.push(e), nodes, cfg), states = [];
    for (const e of pass.events) {
      if (e.type === "truck") core.setTruck(e.kmh, e.ind, e.reverse);
      else if (e.type === "ble") core.observe(e.t, core.nodeIndex(e.node), e.id, e.rssi, e.kmh);
      else if (e.type === "sonar") core.sonar(e.t, core.nodeIndex(e.node), e.cm);
      else if (e.type === "tick") { core.tick(e.t); states.push({ t: e.t, zones: core.state(), warn: core.riderWarnings() }); }
    }
    return { emitted, states };
  }

  // Scenario text for the C++ replay (hardware/test/blindspot_replay.cpp):
  //   n <name> <zone> <enter> <exit> <depthCm>   receiver config (first lines)
  //   v <ms> <kmh> <ind> <rev>            truck state
  //   b <ms> <node> <id> <rssi> <kmh>     Bluetooth packet
  //   s <ms> <node> <cm>                  ultrasonic reading
  //   k <ms>                              tick
  function replayScript(pass, nodes = NODES_DEFAULT) {
    const L = nodes.map(n => `n ${n.name} ${n.zone} ${n.enter} ${n.exit} ${n.depth}`);
    const ix = z => nodes.findIndex(n => n.name === z);
    for (const e of pass.events) {
      if (e.type === "truck") L.push(`v ${e.t} ${e.kmh} ${e.ind} ${e.reverse ? 1 : 0}`);
      else if (e.type === "ble") L.push(`b ${e.t} ${ix(e.node)} ${e.id} ${e.rssi} ${e.kmh}`);
      else if (e.type === "sonar") L.push(`s ${e.t} ${ix(e.node)} ${e.cm}`);
      else L.push(`k ${e.t}`);
    }
    return L.join("\n") + "\n";
  }
  // What the replay prints: "<ms> Z <zone> <level> <src> <n>" per emitted event and "<ms> W <id> <zone> <level>" per warning after each tick.
  function replayOutput(pass, nodes = NODES_DEFAULT) {
    const lines = [], core = new BlindSpotCore(e => lines.push(`${e.t} Z ${e.zone} ${e.level} ${e.src} ${e.n}`), nodes);
    for (const e of pass.events) {
      if (e.type === "truck") core.setTruck(e.kmh, e.ind, e.reverse);
      else if (e.type === "ble") core.observe(e.t, core.nodeIndex(e.node), e.id, e.rssi, e.kmh);
      else if (e.type === "sonar") core.sonar(e.t, core.nodeIndex(e.node), e.cm);
      else { core.tick(e.t); for (const w of core.riderWarnings()) lines.push(`${e.t} W ${w.id} ${w.zone} ${w.level}`); }
    }
    return lines.join("\n") + (lines.length ? "\n" : "");
  }

  return { BlindSpotCore, BS_DEFAULTS, NODES_DEFAULT, ZONES, RX, SONAR, TRUCK, SCENARIOS, syntheticPass, runPass, replayScript, replayOutput, truthZone, blocked,
    beaconPayload, parseBeacon, warningPayload, parseWarning, zoneMessage, parseMessage, riderText, ZONE_TEXT, SRC, IND, rng, f };
});
