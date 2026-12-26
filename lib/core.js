/*
 * Fall Guard API logic, shared by the Node server (server/server.js) and the in-browser demo
 * backend (public/static-backend.js, used for the GitHub Pages live demo). No Node or browser APIs here.
 *
 *   const core = createCore({ hospitals, seedEvents, db, save, broadcast, randomBytes });
 *   const r = core.handle(method, pathname, query, body, clientKey);   // -> { status, json } | { status, text, type, headers } | { status, dataUrl }
 *
 * Responsible design, built in:
 *  - rate limits per client on every write (stops a script flooding hospitals with fake crashes)
 *  - the public QR page never shows the rider's phone number
 *  - live tracking links stop working 6 h after the crash
 *  - retention: photos are deleted after 30 days, location tracks are cut to the crash point after 24 h, and so are
 *    wearable heart-rate series (only the summary numbers stay)
 *  - road hazards are crowd-verified: one reporter (or one network address) cannot confirm a hazard or paint the
 *    risk map, reporters are kept only as salted 24-bit hashes per hazard, and only riders can verify a repair
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./triage.js"), require("./handover.js"), require("./requests.js"), require("./blackbox.js"), require("./wearable.js"), require("./feeds.js"), require("./eta.js"), require("./ambulance.js"), require("./sign.js"), require("./nemsis.js"), require("./helpers.js"), require("./edar.js"));
  // handover.js, requests.js, blackbox.js, wearable.js, feeds.js, eta.js, ambulance.js, sign.js, nemsis.js, helpers.js and edar.js are optional in the browser:
  // without them incidents carry no handover, no hospital requests, no black box, no wearable heart rate, no road times
  // (estimates only) or no simulated ambulance, there are no navigation-app feeds or NEMSIS export, device signatures and desk links are not checked,
  // no nearby helper is notified, and the export's three eDAR form-wording columns are blank
  else root.RRCore = factory(root.GHTriage, root.RRHandover || null, root.RRRequests || null, root.RRBlackbox || null, root.RRWearable || null, root.RRFeeds || null, root.RREta || null, root.RRAmbulance || null, root.RRSign || null, root.RRNemsis || null, root.RRHelpers || null, root.RREdar || null);
})(typeof self !== "undefined" ? self : this, function (T, H, RQ, BB, W, FD, E, AMB, SG, NM, HP, ED) {
  const SEV = new Set(["critical", "serious", "minor"]);
  const num = (v, lo, hi) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  const DAY = 86400e3, TRACK_TTL = 6 * 3600e3;
  const LIMITS = {   // writes per client per 10 minutes
    incident: 6, report: 6, hazard: 20, profile: 10, nearmiss: 60, track: 1200, sms: 30, ack: 120, passes: 60, hzstatus: 60, hstatus: 60,
    provisional: 60, beat: 1200, device: 10, helper: 10, helperpoll: 600, carryout: 30,
    smssender: 6,   // SOS codes per sender phone number through the signed SMS gateway webhook
  };
  // Provisional impact records (see createCore): held, never shown, until the phone goes silent.
  const PROV = {
    silentMs: 30e3,       // no heartbeat for 30 s after an impact record: the server raises the alert itself
    maxHoldMs: 90e3,      // heartbeats but neither an SOS nor a cancel 90 s after the impact: raise it too
    beatEverySec: 5,      // the phone sends a heartbeat this often while it checks the impact and counts down
    mergeRadiusM: 500, mergeWindowMs: 5 * 60e3,   // a later SOS this close to a "went silent" alert is the same crash
    max: 1000,            // records held at once (all of them are minutes old at most)
    demoSilentMinMs: 5e3, // demo timing only (createCore({ demoTiming: true }), the in-browser live demo): a record may
                          // ask for a shorter silence window, never below 5 s and never above silentMs
  };
  const ist = t => new Date(t + 19800e3).toISOString().replace("Z", "+05:30");
  // CSV cell: quoted when needed; text that a spreadsheet would run as a formula (= + - @) is prefixed with '
  const csvCell = v => {
    if (v == null) return "";
    let s = String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCsv = rows => rows.map(r => r.map(csvCell).join(",")).join("\n");

  // ===========================================================================================================
  // Road hazards: crowd-verified clusters with an accountable repair loop.
  // Raw reports (camera scans, motion bumps from phones and the crash unit, manual reports by people) closer than
  // 15 m and of the same kind family are one hazard. As in MIT's Pothole Patrol, a hazard is confirmed only by
  // several independent detections. It is then tracked like a civic issue (FixMyStreet / SeeClickFix style, with a
  // public status, timeline and SLA): sent to the authority, acknowledged, fix claimed, and verified fixed only when
  // riders pass over the spot without a bump. Bumps after a fix claim reopen it.
  // ===========================================================================================================
  const HZ_FAMILY = { pothole: "surface", rough_patch: "surface", speed_breaker: "speed_breaker", open_manhole: "open_manhole", waterlogging: "waterlogging", debris: "debris" };
  const HZ_SEV = { low: 1, medium: 2, high: 3 };
  LIMITS.feed = 120;   // navigation-app feed downloads (GET /api/feeds/*) per client per 10 minutes
  const HZ = {
    radiusM: 15,                  // reports this close (same kind family) are one hazard ...
    roughRadiusM: 40,             // ... 40 m for rough patches, which are stretches of road (as lib/bump.js clusters them)
    confirmReporters: 3,          // confirmed by 3 independent reporters, or a camera scan plus a motion bump from 2
    netCap: 2,                    // one network address adds at most 2 independent reporters (or riders) to a hazard
    passRadiusM: 10, passMinKmh: 15,
    passesToVerify: 5, passRiders: 3,   // 5 clean passes since the last bump, from at least 3 different riders
    passCooldown: 30 * 60e3,      // one rider's passes over one hazard count once per 30 min
    ownHitWindow: 15 * 60e3,      // a rider's pass is ignored within 15 min of their own bump there (same ride)
    reopenReporters: 2,           // bumps from 2 riders after a fix claim (or a verified fix) reopen it
    rejectReopenReporters: 3,     // 3 new reporters after a rejection reopen it (not for speed breakers)
    slaDays: { high: 7, medium: 15, low: 30 },   // days from confirmation to a fix claim (demo defaults, configurable)
    riskWeight: { low: 0.5, medium: 1, high: 2 }, // risk-map weight of one confirmed hazard (a crash is 4)
    forgetAfter: 90 * DAY,        // a closed hazard drops its reporter hashes after 90 days
    staleAfter: 90 * DAY,         // an unconfirmed hazard with no new report for 90 days is deleted
  };
  // Patching quantity from a depth-sensor volume: same constants as lib/pointcloud.js MATERIAL (density from a
  // cold-mix maker's data sheet, 1.1 compaction allowance assumed). Quantities only, no price.
  const COLD_MIX = { compaction: 1.1, tPerM3: 2.4 };
  // Fill quantity for a pothole. A depth-sensor scan gives the volume itself. A camera scan gives only width, length and
  // depth, so the volume is ESTIMATED as a bowl: V = pi/6 x width x length x depth, the same bowl profile (1 - e^2) that
  // lib/pointcloud.js uses for its simulated potholes. A flat-bottomed hole holds more (pi/4 x w x l x d, 50% more) and a
  // cone-like one less (pi/12), so the true fill can differ by that much; it is shown as an estimate with its method.
  // Changed 19 Dec 2026 from pi/8, which under-counted both simulated shapes (bowl by 25%, flat by 50%). Cold mix = V x 1.1 compaction x 2.4 t/m3 (a quantity, not a price).
  function fillEstimate(e) {
    let v = e.maxVolumeL ?? null, method = v != null ? "measured (depth-sensor scan)" : null;
    if (v == null && e.maxWidthCm != null && e.maxLengthCm != null && e.maxDepthCm != null) {
      v = round(Math.PI / 6 * e.maxWidthCm * e.maxLengthCm * e.maxDepthCm / 1000, 1);
      method = "estimated: pi/6 x width x length x depth (bowl shape)";
    }
    return { maxVolumeL: v, volumeMethod: method, coldMixKgEst: v != null ? round(v / 1000 * COLD_MIX.compaction * COLD_MIX.tPerM3 * 1000) : null };
  }
  const HZ_STATUS = ["reported", "confirmed", "sent", "acknowledged", "fixed_claimed", "verified_fixed", "reopened", "rejected"];
  // Transitions a person (the road authority) can make. verified_fixed is never manual: only riders verify a repair.
  const HZ_MANUAL = {
    reported: ["confirmed", "sent", "rejected"], confirmed: ["sent", "rejected"], sent: ["acknowledged", "fixed_claimed", "rejected"],
    acknowledged: ["fixed_claimed", "rejected"], fixed_claimed: ["acknowledged"], reopened: ["sent", "acknowledged", "fixed_claimed", "rejected"],
    verified_fixed: [], rejected: ["reopened"],
  };
  const HZ_CLOSED = new Set(["verified_fixed", "rejected"]);
  const HZ_WHAT = {
    confirmed: "confirmed after an inspection", sent: "sent to the road authority as a work order", acknowledged: "acknowledged; repair scheduled",
    fixed_claimed: "repair claimed; waiting for riders to verify it", rejected: "rejected", reopened: "reopened by the road authority",
  };
  const DEVICE_ID = /^[A-Za-z0-9_-]{6,64}$/;
  const round = (x, k = 1) => Math.round(x * 10 ** k) / 10 ** k;
  const metres = (aLat, aLon, bLat, bLon) => Math.hypot((bLon - aLon) * Math.cos(aLat * Math.PI / 180) * 111320, (bLat - aLat) * 110574);
  const days = ms => { const d = round(ms / DAY); return d + (d === 1 ? " day" : " days"); };
  const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  // Report time: the device's time if plausible (reports queued offline keep it), else the time received.
  const evTime = (v, tNow) => { const t = num(v, 1e12, 1e13); return t != null && t >= tNow - 30 * DAY && t <= tNow + 120e3 ? Math.min(t, tNow) : tNow; };
  // Closest approach of segment a→b to point p, in metres (local flat projection; fine at this scale).
  function segment(p, a, b) {
    const kx = Math.cos(p.lat * Math.PI / 180) * 111320, ky = 110574;
    const ax = (a.lon - p.lon) * kx, ay = (a.lat - p.lat) * ky, dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * ky, L2 = dx * dx + dy * dy;
    const u = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    return { d: Math.hypot(ax + u * dx, ay + u * dy), u, len: Math.sqrt(L2), bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
  }
  // 24-bit keyed hash (FNV-1a + a final mix). Enough to count distinct reporters on one hazard, too short to recover
  // an IP address from (about 256 IPv4 addresses share each value), and salted per hazard so hashes do not link
  // one phone's reports across different hazards.
  function hash24(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
    return ((h >>> 0) & 0xffffff).toString(16).padStart(6, "0");
  }
  // The network a client key belongs to: the IPv4 address, or the /64 prefix of an IPv6 address (one home or phone).
  function netOf(ip) {
    const s = String(ip).trim().toLowerCase().replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/, "");
    if (!s.includes(":")) return s;
    const [h, t] = s.split("::"), a = h ? h.split(":") : [], b = t ? t.split(":") : [];
    const g = s.includes("::") ? a.concat(Array(Math.max(0, 8 - a.length - b.length)).fill("0"), b) : a;
    return g.slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(":") + "::/64";
  }
  const channelOf = r => (r.mode === "motion" ? "motion" : r.source === "person" ? "person" : "camera");
  const KIND_TEXT = { pothole: "pothole", rough_patch: "rough patch", speed_breaker: "speed breaker", open_manhole: "open manhole", waterlogging: "waterlogging", debris: "debris" };
  function describe(r) {
    if (r.mode === "motion") return `${KIND_TEXT[r.kind]} felt by a ${r.source === "unit" ? "crash unit" : "phone"}` + (r.speedKmh != null ? ` at ${Math.round(r.speedKmh)} km/h` : "") + (r.peakG != null ? `, peak ${r.peakG} g` : "");
    if (r.source === "person") return `${KIND_TEXT[r.kind]} reported by a person`;
    return `${r.mode === "depth-sensor" ? "depth-sensor" : "camera"} scan of a ${KIND_TEXT[r.kind]}` + (r.depthCm != null ? `, depth about ${r.depthCm} cm` : "");
  }

  function createHazards({ db, hex, now, save, broadcast, limited, tooMany, refreshRisk, riskLevelAt, spots }) {
    db.hazards ||= []; db.hazardClusters ||= []; db.photos ||= {};
    const ok = (json, status = 200) => ({ status, json }), err = (status, error) => ({ status, json: { error } });
    const byId = id => db.hazardClusters.find(c => c.id === id);
    const prune = (map, t, keep = 2 * 3600e3) => { for (const k of Object.keys(map)) if (t - map[k] > keep) delete map[k]; };
    // Reporter identity inside one hazard: an anonymous device id if the app sends one, else the network address.
    // Only salted 24-bit hashes are kept; with no device id the reporter hash IS the network hash (no extra bits).
    function who(c, dev, client) {
      const nh = client ? hash24(c.salt + "|n|" + netOf(client)) : "";
      return { nh, rh: dev ? hash24(c.salt + "|r|" + dev) : nh || hash24(c.salt + "|r|anonymous") };
    }

    function newCluster(r) {
      const C = db.hazardClusters;
      let id; do id = "HZ-" + hex(3).toUpperCase(); while (byId(id));
      const c = {
        id, family: HZ_FAMILY[r.kind], kind: r.kind, kinds: {}, lat: r.lat, lon: r.lon, cn: 0, n: 0, nrep: 0,
        firstSeen: r.t, lastSeen: r.t, openedAt: r.t, severity: r.severity, sev: { low: 0, medium: 0, high: 0 },
        status: "reported", statusAt: r.t, timeline: [{ at: r.t, status: "reported", by: "crowd", what: "first report: " + describe(r) }],
        ch: { camera: 0, motion: 0, person: 0 }, src: {},
        ev: { photos: [], maxDepthCm: null, maxWidthCm: null, maxLengthCm: null, maxPeakG: null, peaks: [], hits: 0, fast: 0, fastBy: [], steepBy: [], headings: [] },
        salt: hex(8), rep: {}, lastHit: {}, lastHitAt: 0, since: null, passes: { n: 0, by: {}, last: {} },
        confirmedAt: null, sentAt: null, ackAt: null, claimAt: null, verifiedAt: null, rejectedAt: null, closedAt: null,
        fixes: 0, failedFixes: 0, reopens: 0, road: null, synthetic: false,
      };
      C.unshift(c);
      if (C.length > 5000) {   // drop the oldest closed or unconfirmed hazard
        for (let i = C.length - 1; i > 0; i--) if (HZ_CLOSED.has(C[i].status) || C[i].status === "reported") { dropCluster(i); break; }
      }
      return c;
    }
    function dropCluster(i) {
      const [c] = db.hazardClusters.splice(i, 1);
      db.hazards = db.hazards.filter(h => { if (h.clusterId !== c.id) return true; delete db.photos["hz-" + h.id]; return false; });
    }

    function setStatus(c, to, at, by, note, what) {
      const from = c.status;
      c.status = to; c.statusAt = at;
      if (to === "confirmed") c.confirmedAt ??= at;
      else if (to === "sent") c.sentAt = at;
      else if (to === "acknowledged") { c.ackAt = at; if (from === "fixed_claimed") { c.claimAt = null; c.since = null; } }   // the claim is withdrawn: rework
      else if (to === "fixed_claimed") { c.claimAt = at; c.since = { at, by: [] }; }
      else if (to === "verified_fixed") { c.verifiedAt = c.closedAt = at; if (c.confirmedAt != null) c.fixes++; c.since = { at, by: [] }; }
      else if (to === "rejected") { c.rejectedAt = c.closedAt = at; c.since = { at, by: [] }; }
      else if (to === "reopened") {
        c.reopens++; c.since = null;
        if (from === "fixed_claimed" || from === "verified_fixed") c.failedFixes++;
        if (from === "fixed_claimed") c.claimAt = null;   // the claim did not hold: the SLA clock keeps running
        else { c.openedAt = c.confirmedAt = at; c.sentAt = c.ackAt = c.claimAt = c.verifiedAt = c.rejectedAt = c.closedAt = null; }   // a new repair cycle
      }
      c.timeline.push(Object.assign({ at, status: to, by, what }, note ? { note } : {}));
      if (c.timeline.length > 60) c.timeline.splice(1, c.timeline.length - 60);
    }
    const confirmRule = c => c.nrep >= HZ.confirmReporters || (c.ch.camera > 0 && c.ch.motion > 0 && c.nrep >= 2);

    // A rider passed over the spot without feeling a bump. Returns 0 (not counted), 1 (counted) or 2 (verified fixed).
    function countPass(c, rh, nh, t, heading) {
      if (HZ_CLOSED.has(c.status) || t < c.lastHitAt) return 0;
      const own = c.lastHit[rh], P = c.passes, last = P.last[rh];
      if (own != null && Math.abs(t - own) < HZ.ownHitWindow) return 0;   // the same ride that reported the bump
      if (last != null && Math.abs(t - last) < HZ.passCooldown) return 0;
      // If bumps were felt in known directions, a rider going the other way (other carriageway) proves nothing.
      if (heading != null && c.ev.headings.length && !c.ev.headings.some(h => angDiff(h, heading) <= 45)) return 0;
      if (!(rh in P.by)) {
        if (nh && Object.values(P.by).filter(x => x === nh).length >= HZ.netCap) return 0;
        P.by[rh] = nh;
      }
      P.n++; P.last[rh] = t; prune(P.last, t);
      const riders = Object.keys(P.by).length;
      if (P.n >= HZ.passesToVerify && riders >= HZ.passRiders) {
        const what = c.claimAt != null ? `verified fixed: ${P.n} clean passes by ${riders} riders since the repair claim, no bump felt`
          : c.confirmedAt != null ? `verified fixed: ${P.n} clean passes by ${riders} riders since the last bump`
          : `cleared: not felt by ${riders} riders in ${P.n} passes since the only report`;
        setStatus(c, "verified_fixed", Math.max(t, c.statusAt), "riders", null, what);
        return 2;
      }
      return 1;
    }

    // Merge one raw report into the nearest hazard of its kind family within 15 m, or start a new hazard.
    function ingest(r, dev, client) {
      const C = db.hazardClusters, fam = HZ_FAMILY[r.kind], motion = r.mode === "motion";
      let c = null, best = Infinity;
      for (const k of C) {
        if (k.family !== fam || Math.abs(k.lat - r.lat) > 0.0004) continue;
        const d = metres(k.lat, k.lon, r.lat, r.lon), lim = r.kind === "rough_patch" || k.kinds.rough_patch ? HZ.roughRadiusM : HZ.radiusM;
        if (d <= lim && d < best) { c = k; best = d; }
      }
      if (c && motion) {   // the phone and the crash unit felt the same bump: keep one
        const last = c.lastHit[who(c, dev, client).rh];
        if (last != null && Math.abs(r.t - last) < 60e3) return { c, duplicate: true };
      }
      c ||= newCluster(r);
      const { rh, nh } = who(c, dev, client), isNew = !(rh in c.rep);
      r.clusterId = c.id;
      if (isNew && !(nh && Object.values(c.rep).filter(x => x === nh).length >= HZ.netCap)) { c.rep[rh] = nh; c.nrep++; }
      const counted = rh in c.rep;   // false: a third device from one network address (one reporter counts once anyway)
      c.n++; c.firstSeen = Math.min(c.firstSeen, r.t); c.lastSeen = Math.max(c.lastSeen, r.t);
      c.kinds[r.kind] = (c.kinds[r.kind] || 0) + 1;
      c.kind = Object.keys(c.kinds).sort((a, b) => c.kinds[b] - c.kinds[a] || (b === "pothole") - (a === "pothole"))[0];
      c.sev[r.severity]++; if (HZ_SEV[r.severity] > HZ_SEV[c.severity]) c.severity = r.severity;
      c.ch[channelOf(r)]++; c.src[r.source] = (c.src[r.source] || 0) + 1;
      if (r.synthetic) c.synthetic = true;
      if (isNew && counted) { c.cn++; c.lat = round(c.lat + (r.lat - c.lat) / c.cn, 6); c.lon = round(c.lon + (r.lon - c.lon) / c.cn, 6); }   // repeats cannot drag it
      const e = c.ev;
      if (r.hasPhoto) { e.photos.unshift(r.id); e.photos.splice(6); }
      if (r.depthCm != null) e.maxDepthCm = Math.max(e.maxDepthCm ?? 0, r.depthCm);
      if (r.widthCm != null) e.maxWidthCm = Math.max(e.maxWidthCm ?? 0, r.widthCm);
      if (r.lengthCm != null) e.maxLengthCm = Math.max(e.maxLengthCm ?? 0, r.lengthCm);
      if (r.volumeL != null) e.maxVolumeL = Math.max(e.maxVolumeL ?? 0, r.volumeL);   // depth-sensor scans only
      if (r.extent && (!e.extent || r.lengthM > e.extentM)) { e.extent = r.extent; e.extentM = r.lengthM; }   // longest rough stretch felt
      let fast = false, steep = false;
      if (motion) {
        e.hits++;
        if (r.peakG != null) e.maxPeakG = Math.max(e.maxPeakG ?? 0, r.peakG);
        e.peaks.push({ g: r.peakG, v: r.speedKmh, s: r.severity, src: r.source, t: r.t }); e.peaks.splice(0, e.peaks.length - 12);
        if (r.heading != null) { e.headings.push(r.heading); e.headings.splice(0, e.headings.length - 8); }
        // Speed breakers: hit hard at speed = riders did not see it (unmarked?); a hard jolt even when slow = steep profile.
        fast = r.speedKmh != null && r.speedKmh >= 30 && r.severity !== "low";
        steep = r.severity === "high" && r.speedKmh != null && r.speedKmh <= 20;
        if (fast) { e.fast++; if (counted && !e.fastBy.includes(rh)) e.fastBy.push(rh); }
        if (steep && counted && !e.steepBy.includes(rh)) e.steepBy.push(rh);
      }
      const breaker = c.family === "speed_breaker", fixed = c.status === "fixed_claimed" || c.status === "verified_fixed";
      if (breaker && fixed && motion && !fast && !steep) countPass(c, rh, nh, r.t, r.heading);   // after marking, a gentle crossing is the goal
      else if (counted) {
        // Still there: restart the clean-pass run, and count towards reopening a claimed or closed hazard.
        c.lastHitAt = Math.max(c.lastHitAt, r.t); c.lastHit[rh] = Math.max(c.lastHit[rh] || 0, r.t); prune(c.lastHit, r.t);
        if (c.passes.n || Object.keys(c.passes.by).length) c.passes = { n: 0, by: {}, last: {} };
        if (c.since && r.t >= c.since.at && !c.since.by.includes(rh)) c.since.by.push(rh);
        const need = c.status === "rejected" ? (breaker ? Infinity : HZ.rejectReopenReporters) : fixed ? HZ.reopenReporters : Infinity;
        if (c.since && c.since.by.length >= need) {
          const k = c.since.by.length, why = c.status === "fixed_claimed" ? `bumps felt by ${k} riders after the repair was claimed: the repair did not hold`
            : c.status === "verified_fixed" ? `felt again by ${k} riders ${days(r.t - c.verifiedAt)} after the repair was verified: the repair did not last`
            : `reported again by ${k} new reporters after it was rejected`;
          setStatus(c, "reopened", Math.max(r.t, c.statusAt), "riders", null, why);
        }
      }
      if (c.confirmedAt == null && !HZ_CLOSED.has(c.status) && confirmRule(c)) {
        const at = Math.max(r.t, c.statusAt), what = `confirmed by ${c.nrep} independent reporters` + (c.ch.camera && c.ch.motion ? " (camera scan and motion)" : "");
        if (c.status === "reported") setStatus(c, "confirmed", at, "crowd", null, what);
        else { c.confirmedAt = at; c.timeline.push({ at, status: c.status, by: "crowd", what }); }
      }
      return { c, counted };
    }

    // ---- derived numbers: confidence, SLA, priority ----
    function confidence(c, t) {
      const chans = ["camera", "motion", "person"].filter(k => c.ch[k] > 0).length;
      let s = 1 - Math.exp(-c.nrep / 2);                          // 1 reporter 0.39, 2: 0.63, 3: 0.78, 5: 0.92
      if (chans > 1) s += 0.12 * (chans - 1);                     // different kinds of evidence agree
      if (c.ch.camera && c.ch.motion) s += 0.1;                   // seen and felt
      s *= 0.5 + 0.5 * Math.exp(-Math.max(0, t - c.lastSeen) / DAY / 30);   // older reports count for less
      s *= Math.max(0.2, 1 - 0.12 * c.passes.n);                  // clean passes since the last bump suggest it is gone
      return round(Math.min(1, s), 2);
    }
    function slaOf(c, t) {
      // A speed hump is not a defect: its clock starts when it is flagged (unmarked? / steep?) or sent for marking.
      const fl = flagsOf(c), start = c.family !== "speed_breaker" || fl.unmarked || fl.steep ? c.confirmedAt ?? c.sentAt : c.sentAt;
      if (start == null || c.status === "rejected") return null;
      // a flagged hump counts as high severity
      const days = HZ.slaDays[fl.unmarked || fl.steep ? "high" : c.severity], dueAt = start + days * DAY, stop = c.claimAt ?? c.verifiedAt, end = stop ?? t;
      return { days, startAt: start, dueAt, breached: end > dueAt, met: stop != null ? stop <= dueAt : null,
        overdueDays: end > dueAt ? round((end - dueAt) / DAY) : 0, leftDays: stop == null && end <= dueAt ? round((dueAt - t) / DAY) : null };
    }
    const flagsOf = c => (c.family !== "speed_breaker" ? {} : {
      unmarked: c.ev.fastBy.length >= 2 && c.ev.fast / Math.max(1, c.ev.hits) >= 0.3,   // IRC:99-2018 wants markings and an advance sign
      steep: c.ev.steepBy.length >= 2,
    });
    function nearest(c) {
      let best = null;
      for (const s of spots) { const km = T.haversineKm(c, s); if (km <= 3 && (!best || km < best.km)) best = { place: s.place || "listed blackspot", road: s.road || null, km: round(km) }; }
      return best;
    }
    // Priority = severity × confidence × days open × proximity to blackspots (and crashes), ×1.5 when the SLA is breached.
    function priorityOf(c, conf, sla, daysOpen, flags, risk) {
      if (HZ_CLOSED.has(c.status)) return 0;
      const sevW = flags.unmarked || flags.steep ? 3 : HZ_SEV[c.severity];
      let p = sevW * (0.3 + 0.7 * conf) * (1 + Math.min(daysOpen, 90) / 30) * ({ high: 2, medium: 1.5, low: 1.2 }[risk] || 1);
      if (sla && sla.breached) p *= 1.5;
      if (c.status === "fixed_claimed") p *= 0.3;   // the authority has acted; now riders verify it
      return round(p);
    }
    // Direction of travel in which riders felt it: only when 2 or more bumps agree within 45 degrees (else unknown).
    function headingOf(c) {
      const h = c.ev.headings || [];
      if (h.length < 2) return null;
      const x = h.reduce((s, d) => s + Math.cos(d * Math.PI / 180), 0), y = h.reduce((s, d) => s + Math.sin(d * Math.PI / 180), 0);
      const m = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
      return h.every(d => angDiff(d, m) <= 45) ? Math.round(m) % 360 : null;
    }
    function view(c, t = now(), detail = false) {
      const conf = confidence(c, t), sla = slaOf(c, t), daysOpen = round(Math.max(0, (c.closedAt ?? t) - c.openedAt) / DAY), flags = flagsOf(c), risk = riskLevelAt(c.lat, c.lon);
      const tl = c.timeline.slice().sort((a, b) => a.at - b.at);
      const v = {
        id: c.id, kind: c.kind, family: c.family, category: c.family === "speed_breaker" ? "speed_breaker" : "defect",
        lat: c.lat, lon: c.lon, status: c.status, statusAt: c.statusAt, severity: c.severity,
        reports: c.n, reporters: c.nrep, confidence: conf, priority: priorityOf(c, conf, sla, daysOpen, flags, risk),
        firstSeen: c.firstSeen, lastSeen: c.lastSeen, openedAt: c.openedAt, daysOpen, sla,
        confirmedAt: c.confirmedAt, sentAt: c.sentAt, ackAt: c.ackAt, claimAt: c.claimAt, verifiedAt: c.verifiedAt, rejectedAt: c.rejectedAt, closedAt: c.closedAt,
        evidence: {
          camera: c.ch.camera, motion: c.ch.motion, person: c.ch.person, phone: c.src.phone || 0, unit: c.src.unit || 0,
          photos: c.ev.photos.filter(id => db.photos["hz-" + id]), maxDepthCm: c.ev.maxDepthCm, maxWidthCm: c.ev.maxWidthCm, maxLengthCm: c.ev.maxLengthCm,
          ...fillEstimate(c.ev),
          maxPeakG: c.ev.maxPeakG, fastHits: c.ev.fast, peaks: c.ev.peaks.slice(),
        },
        flags, passes: { clean: c.passes.n, riders: Object.keys(c.passes.by).length, needed: HZ.passesToVerify, ridersNeeded: HZ.passRiders },
        fixes: c.fixes, failedFixes: c.failedFixes, reopens: c.reopens, near: nearest(c), riskLevel: risk, road: c.road, synthetic: c.synthetic,
        heading: headingOf(c), extent: c.ev.extent || null, extentM: c.ev.extentM ?? null,
        next: HZ_MANUAL[c.status].slice(), timeline: detail || tl.length <= 12 ? tl : [tl[0]].concat(tl.slice(-11)),
      };
      if (detail) v.reportList = db.hazards.filter(h => h.clusterId === c.id).slice(0, 100);
      return v;
    }
    // Risk map: only confirmed, still-open hazards (one event each, weighted by severity); a marked speed hump is not a risk.
    const riskEvents = () => db.hazardClusters
      .filter(c => c.confirmedAt != null && !HZ_CLOSED.has(c.status) && (c.family !== "speed_breaker" || flagsOf(c).unmarked || flagsOf(c).steep))
      .map(c => ({ lat: c.lat, lon: c.lon, kind: c.kind, source: "crowd-confirmed", t: c.lastSeen, severity: c.severity, weight: HZ.riskWeight[c.severity] }));

    function select(q, t) {
      const all = db.hazardClusters.map(c => view(c, t));
      const st = q.status ? String(q.status).split(",").filter(Boolean) : null;
      if (st && st.some(s => s !== "open" && s !== "closed" && s !== "all" && !HZ_STATUS.includes(s))) return { error: "unknown status" };
      const want = st && !st.includes("all") ? new Set(st.flatMap(s => (s === "open" ? HZ_STATUS.filter(x => !HZ_CLOSED.has(x)) : s === "closed" ? [...HZ_CLOSED] : [s]))) : null;
      const kinds = q.kind ? String(q.kind).split(",").filter(Boolean) : null;
      let box = null;
      if (q.bbox) {
        box = String(q.bbox).split(",").map(Number);
        if (box.length !== 4 || !box.every(Number.isFinite) || box[0] > box[2] || box[1] > box[3]) return { error: "bbox must be minLon,minLat,maxLon,maxLat" };
      }
      const minC = num(q.minConfidence, 0, 1) ?? 0;
      const rows = all.filter(v => (!want || want.has(v.status)) && (!kinds || kinds.some(k => k === v.kind || k === v.family || k === v.category))
        && (!box || (v.lon >= box[0] && v.lat >= box[1] && v.lon <= box[2] && v.lat <= box[3])) && v.confidence >= minC);
      rows.sort({ recent: (a, b) => b.lastSeen - a.lastSeen, age: (a, b) => b.daysOpen - a.daysOpen }[q.sort]
        || ((a, b) => b.priority - a.priority || b.confidence - a.confidence || b.lastSeen - a.lastSeen));
      return { all, rows };
    }
    // Desk headline numbers. Road defects, plus speed humps once flagged or sent for marking (a legal hump is not a work order).
    function kpi(all) {
      const counts = all.filter(v => v.category === "defect" || v.flags.unmarked || v.flags.steep || v.sentAt != null || v.claimAt != null || v.verifiedAt != null);
      const open = counts.filter(v => !HZ_CLOSED.has(v.status));
      const fix = counts.filter(v => v.status === "verified_fixed" && v.confirmedAt != null).map(v => (v.verifiedAt - v.confirmedAt) / DAY).sort((a, b) => a - b);
      return {
        workOrders: open.filter(v => v.status !== "reported").length, unconfirmed: open.filter(v => v.status === "reported").length,
        breached: open.filter(v => v.sla && v.sla.breached && v.status !== "fixed_claimed").length,
        awaitingVerification: counts.filter(v => v.status === "fixed_claimed").length, verified: counts.filter(v => v.status === "verified_fixed").length,
        reopened: counts.filter(v => v.status === "reopened").length, failedFixes: counts.reduce((s, v) => s + v.failedFixes, 0),
        unmarkedBreakers: all.filter(v => !HZ_CLOSED.has(v.status) && v.flags.unmarked).length, speedBreakers: all.filter(v => v.category === "speed_breaker").length,
        medianDaysToFix: fix.length ? round(fix[Math.floor((fix.length - 1) / 2)] / 2 + fix[Math.ceil((fix.length - 1) / 2)] / 2) : null,
      };
    }
    const RULES = {
      radiusM: HZ.radiusM, roughRadiusM: HZ.roughRadiusM, confirmReporters: HZ.confirmReporters, netCap: HZ.netCap, passRadiusM: HZ.passRadiusM, passMinKmh: HZ.passMinKmh,
      passesToVerify: HZ.passesToVerify, passRiders: HZ.passRiders, reopenReporters: HZ.reopenReporters, slaDays: HZ.slaDays, riskWeight: HZ.riskWeight,
      statuses: HZ_STATUS, transitions: HZ_MANUAL, kinds: Object.keys(HZ_FAMILY),
    };

    // ---- work-order export (PWD / municipal engineers): CSV and GeoJSON ----
    const WO_COLUMNS = ["id", "status", "kind", "category", "severity", "confidence", "distinct_reporters", "reports", "camera_scans", "motion_hits",
      "latitude", "longitude", "road", "area_hint", "first_seen_ist", "last_seen_ist", "days_open", "sla_days", "sla_due_ist", "sla_breached",
      "status_since_ist", "priority", "flags", "max_depth_cm", "size_cm", "volume_l", "cold_mix_kg_est", "peak_g_max", "clean_passes", "verified_fixes", "failed_fixes", "synthetic",
      "map_link", "photo_links", "desk_link", "last_note"];
    function workOrder(v, base) {
      const note = v.timeline.slice().reverse().find(e => e.note);
      return {
        id: v.id, status: v.status, kind: v.kind, category: v.category, severity: v.severity, confidence: v.confidence,
        distinct_reporters: v.reporters, reports: v.reports, camera_scans: v.evidence.camera, motion_hits: v.evidence.motion,
        latitude: v.lat, longitude: v.lon, road: v.road || "", area_hint: v.near ? `${v.near.km} km from ${v.near.place}${v.near.road ? ", " + v.near.road : ""} (listed blackspot)` : "",
        first_seen_ist: ist(v.firstSeen), last_seen_ist: ist(v.lastSeen), days_open: v.daysOpen,
        sla_days: v.sla ? v.sla.days : "", sla_due_ist: v.sla ? ist(v.sla.dueAt) : "", sla_breached: v.sla ? v.sla.breached : "",
        status_since_ist: ist(v.statusAt), priority: v.priority,
        flags: Object.keys(v.flags).filter(k => v.flags[k]).map(k => k + "?").join(" "),
        max_depth_cm: v.evidence.maxDepthCm ?? "", size_cm: v.evidence.maxWidthCm != null && v.evidence.maxLengthCm != null ? `${v.evidence.maxWidthCm}x${v.evidence.maxLengthCm}` : "",
        volume_l: v.evidence.maxVolumeL ?? "", cold_mix_kg_est: v.evidence.coldMixKgEst ?? "", volume_method: v.evidence.volumeMethod ?? "",
        peak_g_max: v.evidence.maxPeakG ?? "", clean_passes: v.passes.clean, verified_fixes: v.fixes, failed_fixes: v.failedFixes, synthetic: v.synthetic,
        map_link: `https://maps.google.com/?q=${v.lat},${v.lon}`, photo_links: v.evidence.photos.map(id => `${base}api/hazards/${id}/photo`).join(" "),
        desk_link: base ? `${base}authority.html#${v.id}` : "", last_note: note ? note.note : "",
      };
    }

    function report(b, client) {
      if (limited("hazard", client)) return tooMany;
      const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
      if (lat == null || lon == null) return err(400, "lat/lon required");
      const tNow = now(), n = (v, hi) => (v == null ? null : num(v, 0, hi)), motion = b.mode === "motion";
      const kind = HZ_FAMILY[b.kind] ? b.kind : "pothole";
      const photo = typeof b.photo === "string" && JPEG.test(b.photo) && b.photo.length < 800e3 ? b.photo : null;
      const hz = {
        id: hex(4), kind, lat, lon, t: evTime(b.t, tNow), receivedAt: tNow, widthCm: n(b.widthCm, 2000), lengthCm: n(b.lengthCm, 2000), depthCm: n(b.depthCm, 100),
        severity: HZ_SEV[b.severity] ? b.severity : kind === "open_manhole" ? "high" : "low",
        mode: motion ? "motion" : b.mode === "depth-model" || b.mode === "depth-sensor" ? b.mode : "manual", source: "person", hasPhoto: !!photo,
      };
      if (hz.mode === "depth-sensor" && b.volumeL != null) hz.volumeL = n(b.volumeL, 5000);   // LiDAR / ToF / point-cloud measurement
      if (kind === "rough_patch") {   // a rough stretch felt by a phone or crash unit: where it started and ended (lib/bump.js)
        const s = [num(b.startLat, -90, 90), num(b.startLon, -180, 180)], e = [num(b.endLat, -90, 90), num(b.endLon, -180, 180)];
        const len = s.concat(e).every(x => x != null) ? metres(s[0], s[1], e[0], e[1]) : 0;
        if (len >= 5 && len <= 2000 && metres(lat, lon, s[0], s[1]) <= 2000 && metres(lat, lon, e[0], e[1]) <= 2000) { hz.extent = [s, e]; hz.lengthM = Math.round(len); }
      }
      if (motion) Object.assign(hz, { source: b.source === "unit" ? "unit" : "phone", peakG: n(b.peakG, 50), speedKmh: n(b.speedKmh, 300), heading: n(b.heading, 360) });
      else if (photo || hz.mode === "depth-model" || hz.mode === "depth-sensor" || hz.widthCm != null || hz.lengthCm != null || hz.depthCm != null) hz.source = "scan";
      if (b.mode === "sample" || b.demo === true) hz.synthetic = true;   // computer-generated sample scene or a demo button
      const dev = typeof b.deviceId === "string" && DEVICE_ID.test(b.deviceId) ? "dev:" + b.deviceId : null;
      const r = ingest(hz, dev, client);
      if (r.duplicate) return ok({ ...hz, clusterId: r.c.id, duplicate: true, counted: true, cluster: view(r.c) });
      if (photo) db.photos["hz-" + hz.id] = photo;
      db.hazards.unshift(hz);
      if (db.hazards.length > 5000) for (const old of db.hazards.splice(5000)) delete db.photos["hz-" + old.id];
      refreshRisk(); save();
      const v = view(r.c); broadcast("hazard", v);
      return ok({ ...hz, counted: r.counted, cluster: v }, 201);
    }

    // Batched track points from the rider app: { deviceId, points: [{ lat, lon, speedKmh, t?, heading? }] }.
    // Each hazard the rider passed within 10 m at more than 15 km/h, without reporting a bump, gets a clean pass.
    function passes(b, client) {
      if (limited("passes", client)) return tooMany;
      if (!Array.isArray(b.points) || !b.points.length) return err(400, "points required");
      const tNow = now(), dev = typeof b.deviceId === "string" && DEVICE_ID.test(b.deviceId) ? "dev:" + b.deviceId : null;
      const P = b.points.slice(0, 600).map(p => (p && typeof p === "object" ? {
        lat: num(p.lat, -90, 90), lon: num(p.lon, -180, 180), v: num(p.speedKmh, 0, 300), tt: p.t != null ? evTime(p.t, tNow) : null, h: num(p.heading, 0, 360) } : null))
        .filter(p => p && p.lat != null && p.lon != null);
      if (!P.length) return err(400, "points need lat/lon");
      const pad = 0.0002, lat0 = Math.min(...P.map(p => p.lat)) - pad, lat1 = Math.max(...P.map(p => p.lat)) + pad;
      const lon0 = Math.min(...P.map(p => p.lon)) - pad, lon1 = Math.max(...P.map(p => p.lon)) + pad;
      const passed = [], verified = [], changed = [];
      for (const c of db.hazardClusters) {
        if (HZ_CLOSED.has(c.status) || c.lat < lat0 || c.lat > lat1 || c.lon < lon0 || c.lon > lon1) continue;
        let best = null;
        const consider = (d, v, t, h) => { if (d <= HZ.passRadiusM && (!best || d < best.d)) best = { d, v, t, h }; };
        for (let i = 0; i < P.length; i++) {
          const a = P[i], z = P[i + 1];
          consider(metres(c.lat, c.lon, a.lat, a.lon), a.v, a.tt ?? tNow, a.h);
          if (!z || (a.tt != null && z.tt != null && Math.abs(z.tt - a.tt) > 30e3)) continue;   // a gap in the track: do not join
          const s = segment(c, a, z);
          if (s.len > 150) continue;
          const lerp = (x, y) => (x == null || y == null ? x ?? y : x + (y - x) * s.u);
          consider(s.d, lerp(a.v, z.v), lerp(a.tt ?? tNow, z.tt ?? tNow), s.len >= 3 ? s.bearing : a.h ?? z.h);
        }
        if (!best || !(best.v > HZ.passMinKmh)) continue;
        const { rh, nh } = who(c, dev, client), res = countPass(c, rh, nh, best.t, best.h);
        if (res) { passed.push(c.id); changed.push(c); }
        if (res === 2) verified.push(c.id);
      }
      if (changed.length) { if (verified.length) refreshRisk(); save(); const t = now(); for (const c of changed) broadcast("hazard", view(c, t)); }
      return ok({ ok: true, points: P.length, passed, verified });
    }

    function setStatusApi(id, b, client) {
      if (limited("hzstatus", client)) return tooMany;
      const c = byId(id);
      if (!c) return err(404, "not found");
      const to = String(b.status || "");
      if (!HZ_STATUS.includes(to)) return err(400, "unknown status");
      if (!HZ_MANUAL[c.status].includes(to)) {
        return { status: 409, json: { error: to === "verified_fixed" ? "only riders can verify a repair: it needs clean passes over the spot" : `cannot change ${c.status} to ${to}`, allowed: HZ_MANUAL[c.status] } };
      }
      const clip = (v, k) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, k));
      const note = clip(b.note, 200), by = clip(b.by, 60) || "road authority";
      if (to === "rejected" && !note) return err(400, "a reason (note) is required to reject a hazard");
      if (b.road != null) c.road = clip(b.road, 80) || null;
      setStatus(c, to, Math.max(now(), c.statusAt), by, note, c.status === "fixed_claimed" && to === "acknowledged" ? "repair claim withdrawn; rework" : HZ_WHAT[to]);
      refreshRisk(); save();
      const v = view(c); broadcast("hazard", v);
      return ok(v);
    }

    function handle(method, path, q, b, client) {
      let x;
      if (method === "POST" && path === "/api/hazards") return report(b, client);
      if (method === "GET" && path === "/api/hazards") return ok({ hazards: (q.cluster ? db.hazards.filter(h => h.clusterId === q.cluster) : db.hazards).slice(0, 500) });
      if (method === "POST" && path === "/api/hazards/passes") return passes(b, client);
      if (method === "GET" && path === "/api/hazards/clusters") {
        const t = now(), s = select(q, t);
        if (s.error) return err(400, s.error);
        const limit = Math.max(1, Math.min(2000, parseInt(q.limit, 10) || 500));
        return ok({ clusters: s.rows.slice(0, limit), total: s.rows.length, counts: Object.fromEntries(HZ_STATUS.map(k => [k, s.all.filter(v => v.status === k).length])), kpi: kpi(s.all), rules: RULES, generatedAt: t });
      }
      if (method === "GET" && (x = /^\/api\/hazards\/clusters\/([\w-]+)$/.exec(path))) { const c = byId(x[1]); return c ? ok(view(c, now(), true)) : err(404, "not found"); }
      if (method === "POST" && (x = /^\/api\/hazards\/clusters\/([\w-]+)\/status$/.exec(path))) return setStatusApi(x[1], b, client);
      if (method === "GET" && (x = /^\/api\/hazards\/([\w-]+)\/photo$/.exec(path))) { const d = db.photos["hz-" + x[1]]; return d ? { status: 200, dataUrl: d } : err(404, "no photo"); }
      if (method === "GET" && (path === "/api/export/hazards.csv" || path === "/api/export/hazards.geojson")) {
        const t = now(), s = select(q, t);
        if (s.error) return err(400, s.error);
        const base = /^https?:\/\/[^\s"'<>]{1,200}$/.test(q.base || "") ? q.base.replace(/\/?$/, "/") : "";
        const rows = s.rows.map(v => workOrder(v, base));
        if (path.endsWith(".csv")) {
          return { status: 200, type: "text/csv", text: toCsv([WO_COLUMNS].concat(rows.map(r => WO_COLUMNS.map(k => r[k])))), headers: { "Content-Disposition": "attachment; filename=fallguard-hazards.csv" } };
        }
        const fc = {
          type: "FeatureCollection", name: "fallguard-hazards", generatedAt: ist(t),
          note: "Crowd-verified road hazards (WGS84). synthetic=true marks computer-generated demo data.",
          features: rows.map(r => {
            const { latitude, longitude, ...properties } = r;
            return { type: "Feature", id: r.id, geometry: { type: "Point", coordinates: [longitude, latitude] }, properties };
          }),
        };
        return { status: 200, type: "application/geo+json", text: JSON.stringify(fc, null, 1), headers: { "Content-Disposition": "attachment; filename=fallguard-hazards.geojson" } };
      }
      if (method === "GET" && (path === "/api/feeds" || path.startsWith("/api/feeds/"))) return feed(path, q, client);
      return null;
    }

    // ---- navigation-app feeds (lib/feeds.js): Waze CIFS, GPX, KML, OpenStreetMap review queue ----
    // Only confirmed, still-open hazards; demo data only with ?includeSynthetic=1. ETag / Last-Modified let a
    // navigation app or Waze poll cheaply (the Node server answers 304 Not Modified).
    const FEEDS = {
      "/api/feeds/waze-cifs.json": { type: "application/json; charset=utf-8", file: "fallguard-waze-cifs.json", make: (list, o) => JSON.stringify(FD.wazeCifs(list, o), null, 1) },
      "/api/feeds/hazards.gpx": { type: "application/gpx+xml; charset=utf-8", file: "fallguard-hazards.gpx", make: (list, o) => FD.gpx(list, o) },
      "/api/feeds/hazards.kml": { type: "application/vnd.google-earth.kml+xml; charset=utf-8", file: "fallguard-hazards.kml", make: (list, o) => FD.kml(list, o) },
      "/api/feeds/osm-notes.json": { type: "application/json; charset=utf-8", file: "fallguard-osm-review.json", make: (list, o) => JSON.stringify(FD.osmNotes(list, o), null, 1) },
    };
    function feed(path, q, client) {
      if (!FD) return err(503, "feeds are not available here");
      if (limited("feed", client)) return tooMany;
      const o = FD.parseQuery(q);
      if (o.error) return err(400, o.error);
      const t = now(), views = db.hazardClusters.map(c => view(c, t));
      const base = /^https?:\/\/[^\s"'<>]{1,200}$/.test(q.base || "") ? q.base.replace(/\/?$/, "/") : "";
      if (path === "/api/feeds") {
        return ok({ ...FD.summary(views, { ...o, now: t }), feeds: Object.keys(FEEDS).map(p => base + p.slice(1)), generatedAt: t });
      }
      const f = FEEDS[path];
      if (!f) return err(404, "unknown feed");
      // Last-Modified: the latest change to any hazard, so that a hazard leaving the feed (fixed, rejected) counts too
      // (and, for Waze, the start of the IST day, when the rolling endtime moves on).
      const list = FD.items(views, o);
      let lm = views.reduce((m, v) => Math.max(m, v.lastSeen || 0, v.statusAt || 0), 0);
      if (lm && path === "/api/feeds/waze-cifs.json") lm = Math.max(lm, Math.floor((t + 19800e3) / DAY) * DAY - 19800e3);
      const text = f.make(list, { now: t, base });
      const headers = { "Content-Disposition": "attachment; filename=" + f.file, "Cache-Control": "public, max-age=60", ETag: `"${hash24(text)}${hash24(text.length + "|" + text.slice(-64))}-${text.length.toString(36)}"` };
      if (lm) headers["Last-Modified"] = new Date(lm).toUTCString();
      return { status: 200, type: f.type, text, headers };
    }
    // ---- retention ----
    function purge(t) {
      let changed = false;
      for (const h of db.hazards) if (h.hasPhoto && t - h.t > 30 * DAY) { delete db.photos["hz-" + h.id]; h.hasPhoto = false; changed = true; }
      const C = db.hazardClusters;
      for (let i = C.length - 1; i >= 0; i--) {
        const c = C[i];
        if (c.status === "reported" && t - c.lastSeen > HZ.staleAfter) { dropCluster(i); changed = true; continue; }   // nobody else confirmed it
        if (HZ_CLOSED.has(c.status) && c.closedAt != null && t - c.closedAt > HZ.forgetAfter && !c.forgotten) {
          c.rep = {}; c.lastHit = {}; c.passes = { n: c.passes.n, by: {}, last: {} }; c.ev.fastBy = []; c.ev.steepBy = []; if (c.since) c.since.by = [];
          c.forgotten = true; changed = true;   // keep the counts, forget who
        }
        const k = Object.keys(c.lastHit).length + Object.keys(c.passes.last).length;
        prune(c.lastHit, t); prune(c.passes.last, t);
        if (Object.keys(c.lastHit).length + Object.keys(c.passes.last).length !== k) changed = true;
      }
      return changed;
    }

    // ---- migration: stores written before clustering existed ----
    // Old hazard reports become clusters (each counted as its own reporter: nothing else is known about them), and
    // the per-report "pothole" risk events they added are removed: confirmed clusters feed the risk map now.
    let migrated = false;
    if (db.events.some(e => e.kind === "pothole" && e.source === "scan")) { db.events = db.events.filter(e => !(e.kind === "pothole" && e.source === "scan")); migrated = true; }
    for (let i = db.hazards.length - 1; i >= 0; i--) {
      const h = db.hazards[i];
      if (!h || typeof h !== "object" || num(h.lat, -90, 90) == null || num(h.lon, -180, 180) == null) { db.hazards.splice(i, 1); migrated = true; continue; }
      if (h.clusterId && byId(h.clusterId)) continue;
      if (!HZ_FAMILY[h.kind]) h.kind = "pothole";
      if (!HZ_SEV[h.severity]) h.severity = "low";
      if (!Number.isFinite(h.t)) h.t = now();
      h.source ||= h.mode === "motion" ? "phone" : "scan";
      h.hasPhoto = !!(h.hasPhoto && db.photos["hz-" + h.id]);
      ingest(h, "legacy:" + h.id, null); migrated = true;
    }
    if (migrated) save();

    return { handle, purge, riskEvents, view: id => (byId(id) ? view(byId(id)) : null), RULES };
  }

  function createCore({ hospitals, seedEvents = () => [], db, save = () => {}, broadcast = () => {}, randomBytes, now = () => Date.now(), requests: requestRules,
    etaMatrix = null, simulatedFleet = true, deskTokens = null, requireSigned = null, demoTiming = false, simulatedHelpers = true, smsVerify = null }) {
    db.incidents ||= []; db.events ||= []; db.profiles ||= {}; db.hospitalStatus ||= {};
    db.devices ||= {}; db.provisional ||= []; db.helpers ||= []; db.provisionalStats ||= { held: 0, withdrawn: 0, superseded: 0, promoted: 0, lateCancel: 0 };
    // Road travel times (lib/eta.js) when the caller passes data/eta-matrix.json; otherwise every ETA is the
    // straight-line estimate, as before. Either way each ETA carries its source.
    const road = E && etaMatrix ? E.create(etaMatrix) : null;
    const etaTo = road ? E.provider(road) : null;
    // SIMULATED 108 fleet (lib/ambulance.js): synthetic units, kept in the store so busy units stay busy across restarts.
    const fleet = () => (db.fleet && Array.isArray(db.fleet.units) ? db.fleet : (db.fleet = AMB.createFleet(hospitals)));
    const useFleet = !!(AMB && simulatedFleet);
    // Nearby-hospital requests (lib/requests.js): deadlines and fan-out are data, overridable per deployment.
    const RR = RQ ? RQ.rules(requestRules) : null;
    const rctx = (extra = {}) => ({ R: RR, hospitals, statuses: db.hospitalStatus, t: now(), eta: etaTo, ...extra });
    const hex = n => Array.from(randomBytes(n), b => b.toString(16).padStart(2, "0")).join("");
    const b64url = n => { const s = Array.from(randomBytes(n), b => String.fromCharCode(b)).join(""); return (typeof btoa === "function" ? btoa(s) : Buffer.from(s, "binary").toString("base64")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };

    // ---- rate limiting (sliding 10-minute window per client and kind) ----
    const hits = new Map();
    function limited(kind, client) {
      if (!client) return false;
      const key = kind + "|" + client, t = now(), arr = (hits.get(key) || []).filter(x => t - x < 600e3);
      if (arr.length >= LIMITS[kind]) { hits.set(key, arr); return true; }
      arr.push(t); hits.set(key, arr);
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(x => t - x < 600e3)) hits.delete(k);
      return false;
    }
    const tooMany = { status: 429, json: { error: "too many requests from this device; if this is a real emergency call 112" } };

    // ---- hospital and authority desk links ----
    // deskTokens: { token: role } where role is a hospital id, "*" (control room: every hospital) or "authority"
    // (the road authority desk). Only SHA-256 hashes of the tokens are kept here. Without deskTokens (the in-browser
    // demo, where every byte stays in the visitor's own browser) desk routes are open, as before.
    const deskMap = deskTokens && SG ? new Map(Object.entries(deskTokens).map(([tok, role]) => [SG.sha256Hex(tok), String(role)])) : null;
    const headerOf = (h, k) => { if (!h) return undefined; if (typeof h.get === "function") return h.get(k) ?? undefined; for (const x of Object.keys(h)) if (x.toLowerCase() === k) return h[x]; return undefined; };
    // The desk a request comes from: Authorization: Bearer <token> (or X-RR-Desk) on any request; on GET only, also
    // the rr_desk cookie (images and download links cannot carry a header) and, where the caller allows it (the live
    // event stream: EventSource cannot set headers), ?desk=. Returns { role } or null.
    function deskOf(meta = {}, method = "GET", q = {}) {
      if (!deskMap) return { role: "*", open: true };
      const h = meta.headers;
      let tok = (/^Bearer\s+(\S+)$/i.exec(String(headerOf(h, "authorization") || "")) || [])[1] || headerOf(h, "x-rr-desk");
      if (!tok && method === "GET") tok = (/(?:^|;\s*)rr_desk=([^;\s]+)/.exec(String(headerOf(h, "cookie") || "")) || [])[1] || (meta.allowQueryToken ? q.desk : undefined);
      if (typeof tok !== "string" || !tok || tok.length > 200) return null;
      const role = deskMap.get(SG.sha256Hex(tok));
      return role ? { role } : null;
    }
    // A hospital desk sees an alert when its hospital is the destination or was asked to take the patient.
    const involves = (inc, hid) => inc.hospitalId === hid || (Array.isArray(inc.requests) && inc.requests.some(r => r.hospitalId === hid));
    const canSee = (desk, inc) => !!desk && (desk.role === "*" || (desk.role !== "authority" && involves(inc, desk.role)));
    const deskHospital = desk => (desk && desk.role !== "*" && desk.role !== "authority" ? desk.role : null);

    // ---- device signatures (lib/sign.js): optional HMAC-SHA256 with a per-device key, plus a replay guard ----
    const seenNonces = new Map();   // deviceId|nonce -> time; kept 5 minutes (in memory)
    function registerDevice() {
      const ids = Object.keys(db.devices);
      if (ids.length >= 20000) { ids.sort((a, b) => (db.devices[a].used || 0) - (db.devices[b].used || 0)); for (const id of ids.slice(0, 1000)) delete db.devices[id]; }
      let id; do id = "d-" + hex(8); while (db.devices[id]);
      const key = b64url(32), t = now();
      db.devices[id] = { key, at: t, used: t };
      save();
      return { deviceId: id, key, alg: "HMAC-SHA256", format: "RR-SIG-1", replayWindowSec: SG.RULES.windowMs / 1000 };
    }

    // ---- risk map: listed blackspots + live crashes and near-misses (the "base" layer, also used to rank hazards by
    // closeness to blackspots) + crowd-confirmed road hazards, one event per hazard (never each raw report) ----
    let baseCells = {}, riskCells = {};
    const refreshRisk = () => { const base = seedEvents().concat(db.events); baseCells = T.buildRiskMap(base); riskCells = T.buildRiskMap(base.concat(hz.riskEvents())); };
    const hz = createHazards({
      db, hex, now, save, broadcast, limited, tooMany, refreshRisk: () => refreshRisk(),
      riskLevelAt: (lat, lon) => T.speedAdvice(baseCells, lat, lon, 0).level, spots: seedEvents().filter(e => e.kind === "listed_blackspot"),
    });
    refreshRisk();

    // ---- retention ----
    function purge() {
      const t = now(); let changed = false;
      for (const i of db.incidents) {
        if (i.track && i.track.length > 1 && t - i.t > DAY) { i.track = i.track.slice(0, 1); changed = true; }
        if (i.hasPhoto && t - i.t > 30 * DAY) { delete (db.photos || {})[i.id]; i.hasPhoto = false; changed = true; }
        // wearable heart rate: the per-second series goes with the track; the summary numbers stay for the record
        if (i.vitals && t - i.t > DAY && ((i.vitals.samples || []).length || (i.vitals.live || []).length)) { i.vitals.samples = []; i.vitals.live = []; i.vitals.trimmed = true; changed = true; }
      }
      if (hz.purge(t)) { changed = true; refreshRisk(); }
      if (HP && HP.purge(db.helpers, t)) changed = true;   // nearby-helper opt-ins end after 12 h at most
      if (changed) save();
      return changed;
    }

    // ---- pre-arrival handover (ATMIST) and trauma-team activation suggestion (lib/handover.js) ----
    // Recomputed whenever something new is known: a bystander helping, a bystander report of the same crash, a track
    // update (ETA). A raised suggestion is written to the timeline; a lowered one is not (the desk decides that).
    const LINK = { radiusM: 500, windowMs: 60 * 60e3 };   // a bystander report this close in space and time is probably the same crash
    function refreshHandover(inc) {
      if (!H) return;
      const prev = inc.activation ? inc.activation.tier : null, t = now();
      const hosp = hospitals.find(h => h.id === inc.hospitalId), last = inc.track && inc.track[inc.track.length - 1];
      const e = hosp && last && inc.track.length > 1 ? (E ? E.to(road, last, hosp) : { minutes: T.etaMin(T.haversineKm(last, hosp)), source: "estimate" }) : null;
      const eta = e ? { min: e.minutes, from: "last tracked position", source: e.source } : null;
      inc.activation = H.activate(inc, { now: t });
      inc.handover = H.build(inc, { now: t, eta, readyAt: inc.handover ? inc.handover.readyAt : t, activation: inc.activation });
      if (prev && H.rank(inc.activation.tier) > H.rank(prev))
        inc.timeline.push({ at: t, what: `trauma activation suggestion raised to "${inc.activation.label}": ${inc.activation.reasons.filter(r => r.tier === inc.activation.tier).map(r => r.text).join("; ")}` });
    }
    const yesNo = v => (v === true || v === "true" || v === "yes" ? true : v === false || v === "false" || v === "no" ? false : null);
    // Helmet use: only a JSON true or false counts (anything else, "can't tell" included, stays unknown). The first
    // answer is kept with who gave it ("rider" at ride start, or "bystander"); a later answer from the other source
    // that disagrees is kept beside it (a bystander may see the helmet after it was taken off for CPR), never over it.
    function noteHelmet(inc, value, by, t) {
      if (typeof value !== "boolean" || !inc) return null;
      if (typeof inc.helmet !== "boolean") { inc.helmet = value; inc.helmetBy = by; return "set"; }
      if (inc.helmet !== value && inc.helmetBy !== by && !inc.helmetDisputed) { inc.helmetDisputed = { by, helmet: value, at: t }; return "disputed"; }
      return null;
    }
    function cleanScene(s) {
      return { injured: num(s.injured, 1, 20), conscious: yesNo(s.conscious), breathing: yesNo(s.breathing), bleeding: s.bleeding === true ? true : s.bleeding === false ? false : null,
        firstAid: typeof s.firstAid === "string" && s.firstAid.trim() ? s.firstAid.trim().slice(0, 120) : null, reports: 1 };
    }
    // Several reports of one crash: the worst answer wins (one "not awake" or "heavy bleeding" is enough to raise it).
    function mergeScene(a, b) {
      if (!a) return { ...b };
      const worst = (x, y, bad) => (x === bad || y === bad ? bad : x ?? y);
      return { injured: Math.max(a.injured || 0, b.injured || 0) || null, conscious: worst(a.conscious, b.conscious, false), breathing: worst(a.breathing, b.breathing, false),
        bleeding: worst(a.bleeding, b.bleeding, true), firstAid: [a.firstAid, b.firstAid].filter(Boolean).join("; ").slice(0, 200) || null, reports: (a.reports || 1) + (b.reports || 1) };
    }
    // A bystander report near an open rider alert (app, SMS or crash unit) is attached to that alert as well.
    function linkReport(rep) {
      let best = null, bestM = Infinity;
      for (const i of db.incidents) {
        if (i === rep || i.via === "bystander" || i.status === "closed" || Math.abs(i.t - rep.t) > LINK.windowMs) continue;
        const at = (i.track && i.track[0]) || i, d = metres(at.lat, at.lon, rep.lat, rep.lon);
        if (d <= LINK.radiusM && d < bestM) { best = i; bestM = d; }
      }
      if (!best) return null;
      const t = now(), s = rep.scene || {};
      rep.linkedTo = best.id;
      if (RQ) RQ.end(rep, t, "merged");   // the desks already have the rider's alert: the report's own requests are withdrawn
      if (useFleet && rep.ambulance && rep.ambulance.unitId && AMB.release(fleet(), rep.ambulance.unitId, t)) rep.ambulance.releasedAt = t;   // and its simulated ambulance
      rep.timeline.push({ at: t, what: `probably the same crash as alert ${best.id} (${Math.round(bestM)} m away)` });
      (best.linkedReports ||= []).push(rep.id);
      best.scene = mergeScene(best.scene, s);
      const hm = rep.helmetBy === "bystander" ? noteHelmet(best, rep.helmet, "bystander", t) : null;
      const said = [s.injured ? `${s.injured >= 3 ? "3+" : s.injured} injured` : null, s.conscious === false ? "not awake and talking" : s.conscious === true ? "awake and talking" : null, s.bleeding ? "heavy bleeding" : null,
        typeof rep.helmet === "boolean" && rep.helmetBy === "bystander" ? (rep.helmet ? "helmet on" : "no helmet") + (hm === "disputed" ? ` (the rider said ${best.helmet ? "helmet on" : "no helmet"})` : "") : null].filter(Boolean).join(", ");
      best.timeline.push({ at: t, what: `bystander report ${rep.id} probably of this crash (${Math.round(bestM)} m away)${said ? ": " + said : ""}` });
      refreshHandover(best);
      return best;
    }

    // ---- nearby helpers (lib/helpers.js) ----
    // People opt in with an approximate place (snapped to about 400 m) and nothing else. A new alert sends a one-way
    // notice to the nearest 5 within 2 km: distance and kind only. The SSE "helpers" event carries no data, only a
    // nudge for helper pages to fetch their own notices with their own key. Only a helper who taps "I'm going" gets
    // the exact place. Helper places never leave the server; the desk sees two counts on the alert.
    const HPR = HP ? HP.RULES : null;
    const helperById = id => db.helpers.find(h => h.id === id);
    const helperKeyOk = (h, key) => typeof key === "string" && key.length <= 64 && (SG ? SG.same(SG.sha256Hex(key), h.keyHash) : key === h.keyHash);
    const lawNote = () => {   // the Good Samaritan note of lib/firstaid.js, when it is loaded (always in Node)
      const FA = typeof module === "object" && module.exports ? require("./firstaid.js") : (typeof self !== "undefined" ? self.RRFirstAid : null);
      return FA ? { text: FA.STRINGS.en.ui.rights[0], cite: FA.LAW_CITES.rights[0] } : null;
    };
    function notifyHelpers(inc) {
      if (!HP) return 0;
      const t = now(), list = HP.match(db.helpers, inc, t, { realOk: !inc.synthetic, simulatedOk: simulatedHelpers });
      const sim = list.filter(x => x.helper.simulated).length;
      inc.helpers = { notified: list.length, going: 0, simulated: sim, radiusM: HPR.radiusM, cap: HPR.maxPerAlert, at: t };
      if (!list.length) return 0;
      for (const { helper, distanceM } of list) {
        helper.notices.unshift({ id: "n-" + hex(4), alertId: inc.id, at: t, kind: HP.KIND[inc.via] || "sos", severity: inc.severity,
          distanceM: HP.shownM(distanceM), lat: inc.lat, lon: inc.lon, simulated: !!helper.simulated, going: null });
        helper.notices.length > HPR.keepNotices && helper.notices.splice(HPR.keepNotices);
      }
      inc.timeline.push({ at: t, what: `${list.length} opted-in nearby helper${list.length === 1 ? "" : "s"} notified (within ${HPR.radiusM / 1000} km, nearest ${HPR.maxPerAlert} at most)${sim ? `, ${sim} of them SIMULATED (demo)` : ""}; they see the distance only, not who the rider is` });
      broadcast("helpers", { at: t });
      return list.length;
    }
    function helpersApi(method, path, b, client) {
      let x;
      if (method === "GET" && path === "/api/helpers") return { status: 200, json: { rules: { radiusM: HPR.radiusM, maxPerAlert: HPR.maxPerAlert, ttlHours: HPR.ttlMs / 3600e3, perHelperPerHour: HPR.perHelperPerHour, gridDeg: HPR.gridDeg }, simulatedHelpers } };
      if (method === "POST" && path === "/api/helpers") {
        if (limited("helper", client)) return tooMany;
        const c = HP.clean(b);
        if (c.error) return { status: 400, json: { error: c.error } };
        if (b.simulated === true && !simulatedHelpers) return { status: 403, json: { error: "simulated helpers are off on this server" } };
        const t = now(); HP.purge(db.helpers, t);
        if (db.helpers.length >= HPR.max) return tooMany;
        let id; do id = "h-" + hex(6); while (helperById(id));
        const key = b64url(12), h = { id, keyHash: SG ? SG.sha256Hex(key) : key, lat: c.lat, lon: c.lon, trained: c.trained, at: t, expiresAt: t + c.ttlMs, notices: [] };
        if (b.simulated === true) h.simulated = true;
        db.helpers.push(h); save();
        return { status: 201, json: { id, key, expiresAt: h.expiresAt, approx: { lat: h.lat, lon: h.lon }, trained: h.trained, simulated: !!h.simulated, radiusM: HPR.radiusM } };
      }
      if (method !== "POST" || !(x = /^\/api\/helpers\/(h-[0-9a-f]{12})(?:\/(inbox|going|withdraw))?$/.exec(path))) return null;
      if (limited(x[2] === "inbox" ? "helperpoll" : "helper", client)) return tooMany;
      const t = now(), h = helperById(x[1]);
      if (!h || !HP.live(h, t)) return { status: 404, json: { error: "opt-in ended or unknown: opt in again", ended: true } };
      if (!helperKeyOk(h, b.key)) return { status: 403, json: { error: "wrong key for this opt-in" } };
      const incOf = n => db.incidents.find(i => i.id === n.alertId);
      const me = () => ({ id: h.id, expiresAt: h.expiresAt, approx: { lat: h.lat, lon: h.lon }, trained: h.trained, simulated: !!h.simulated, radiusM: HPR.radiusM });
      if (x[2] === "withdraw") { db.helpers.splice(db.helpers.indexOf(h), 1); save(); return { status: 200, json: { withdrawn: true } }; }   // nothing about it is kept
      if (x[2] === "inbox") { const law = lawNote(); return { status: 200, json: { ...me(), notices: h.notices.map(n => HP.view(n, incOf(n), t, { law })) } }; }
      if (x[2] === "going") {
        const n = h.notices.find(n => n.id === b.notice), inc = n && incOf(n);
        if (!n) return { status: 404, json: { error: "no such notice" } };
        if (!n.going) {
          if (!HP.isOpen(n, inc, t)) return { status: 409, json: { error: "this alert is closed or more than an hour old" } };
          n.going = t; inc.helpers ||= { notified: 1, going: 0, simulated: 0 }; inc.helpers.going++;
          inc.timeline.push({ at: t, what: `a nearby ${h.simulated ? "SIMULATED " : ""}helper${h.trained ? " (says they are trained in first aid)" : ""} is going to the scene (anonymous, not verified)` });
          save(); broadcast("update", inc);
        }
        return { status: 200, json: HP.view(n, inc, t, { law: lawNote() }) };
      }
      // POST /api/helpers/:id: move or renew the opt-in ({ key, lat, lon, hours, trained })
      const c = HP.clean({ lat: b.lat ?? h.lat, lon: b.lon ?? h.lon, hours: b.hours, trained: b.trained ?? h.trained });
      if (c.error) return { status: 400, json: { error: c.error } };
      Object.assign(h, { lat: c.lat, lon: c.lon, trained: c.trained, expiresAt: t + c.ttlMs }); save();
      return { status: 200, json: me() };
    }

    function createIncident(p, internal = {}) {
      const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
      if (lat == null || lon == null) throw new Error("lat/lon required");
      const severity = SEV.has(p.severity) ? p.severity : "serious";
      const tNow = now(), t = num(p.t, 1e12, 1e13) ?? tNow;
      const dup = db.incidents.find(i => i.riderId && i.riderId === p.riderId && Math.abs(i.t - t) < 120000);
      if (dup) {   // app, SMS and crash unit can all arrive for one crash
        if (p.via !== "bystander" && noteHelmet(dup, p.helmet, "rider", tNow)) { refreshHandover(dup); save(); broadcast("update", dup); }
        return { incident: dup, duplicate: true };
      }
      // The phone's own SOS for an impact it already reported: the held record is no longer needed. If the server
      // already raised an alert from it (the phone went silent), or this SOS is near such an alert, it is the same crash.
      const own = !internal.via && p.via !== "bystander";   // a bystander's report is never the rider's own SOS
      const prov = own ? linkProvisional(p, internal.signer) : null;
      const silent = own ? (prov && prov.incident) || db.incidents.find(i => i.silent && !i.silent.mergedAt && i.status !== "closed" && Math.abs(i.t - t) <= PROV.mergeWindowMs && metres(i.lat, i.lon, lat, lon) <= PROV.mergeRadiusM) : null;
      if (silent) return mergeIntoSilent(silent, p, { lat, lon, t, tNow, signed: !!internal.signer });
      // Hospitals whose desk set "diverting" are left out of the ranking (lib/requests.js).
      // A desk's "CT / ICU / theatre not available now" makes it not capable for a patient who needs it; every nearer
      // hospital passed over is listed with why (triage.skipped), for the rider's result and the desk.
      const avail = RQ ? RQ.available(hospitals, db.hospitalStatus, tNow, RR) : { list: hospitals, skipped: [], withheld: [] };
      const triage = T.rankHospitals({ lat, lon }, avail.list, severity, { eta: etaTo, limits: RQ && RQ.limitsOf ? RQ.limitsOf(db.hospitalStatus, tNow, RR) : {}, withheld: avail.withheld || [] });
      const riderId = typeof p.riderId === "string" ? p.riderId.slice(0, 20) : null;
      const profile = riderId ? db.profiles[riderId] : null;
      const via = internal.via || (["sms", "bystander", "device"].includes(p.via) ? p.via : "app");
      const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
      let det = p.detector && typeof p.detector === "object" ? {
        peakG: num(p.detector.peakG, 0, 200), tiltDeg: num(p.detector.tiltDeg, 0, 180), speedBeforeKmh: num(p.detector.speedBeforeKmh, 0, 300),
        score: num(p.detector.score, 0, 1), source: clip(p.detector.source, 20) } : null;
      // Crash black box (lib/blackbox.js): the last 15 s of g-force and speed. It fills in the speed before the
      // impact when the detector did not send one.
      const blackbox = BB && p.blackbox ? BB.clean(p.blackbox, tNow) : null;
      // Wearable heart rate (lib/wearable.js): the rider's own band or watch, last 2 minutes. A snapshot that fails
      // validation is dropped (the alert itself still goes out).
      const vitals = W && p.vitals ? W.clean(p.vitals, tNow) : null;
      if (blackbox && blackbox.speedBeforeKmh != null && (!det || det.speedBeforeKmh == null)) {
        if (det) { det.speedBeforeKmh = blackbox.speedBeforeKmh; det.speedSource = "blackbox"; }
        else det = { peakG: null, tiltDeg: null, speedBeforeKmh: blackbox.speedBeforeKmh, score: null, source: null, speedSource: "blackbox" };
      }
      const incident = {
        id: hex(4), t, receivedAt: tNow, lat, lon, severity, via,
        injured: num(p.injured, 1, 20), notes: clip(p.notes, 200), hasPhoto: false, riderId,
        blood: clip(p.blood, 8) || profile?.blood || null, detector: det,
        patient: profile ? { name: profile.name, age: profile.age, blood: profile.blood, conditions: profile.conditions } : null,
        plan: triage.plan, hospitalId: triage.target?.id || null, hospitalName: triage.target?.name || null,
        etaMin: triage.target?.etaMin ?? null, etaSource: triage.target?.etaSource ?? null, reason: triage.reason, choice: triage.choice || null, status: "alerted", acks: [],
        skipped: (triage.skipped || []).slice(0, 8).map(x => ({ id: x.id, name: x.name, etaMin: x.etaMin, etaSource: x.etaSource, codes: x.codes, why: x.why })),
        pmRahat: triage.target ? { designated: T.rahatOf ? T.rahatOf(triage.target) : null, hospitalId: triage.target.id } : null,
        token: b64url(9), track: [{ lat, lon, at: tNow }],
        timeline: [{ at: t, what: "crash detected" }, { at: tNow, what: `alert received via ${{ sms: "SMS", bystander: "bystander report", device: "crash unit", provisional: "the server: the phone went silent after the impact" }[via] || "app"}${internal.signer ? " (signed by a registered device)" : ""}; ${triage.target?.name || "hospital"} pre-alerted` }],
      };
      if (internal.signer) incident.signed = true;
      if (internal.silent) incident.silent = internal.silent;
      if (prov && prov.record) incident.timeline.splice(1, 0, { at: prov.record.receivedAt, what: `impact record received from the phone ${Math.max(0, Math.round((tNow - prov.record.receivedAt) / 1000))} s before this alert (held, not shown, until the countdown ended)` });
      if (p.demo === true) incident.synthetic = true;   // a test or demo alert (e.g. the rider app's bench test), as for hazards
      noteHelmet(incident, p.helmet, via === "bystander" ? "bystander" : "rider", tNow);
      if (blackbox) incident.blackbox = blackbox;
      if (vitals) incident.vitals = vitals;
      if (RQ) {   // ask the primary and the backups now; said in the same timeline line, so creation stays two lines
        const sent = RQ.open(incident, triage, rctx({ t: tNow })), li = incident.timeline.length - 1;
        incident.timeline[li].what = incident.timeline[li].what.replace(/; [^;]* pre-alerted$/, "") + "; " + sent + (avail.skipped.length ? `; skipped (diverting): ${avail.skipped.join(", ")}` : "");
      }
      if (internal.scene) incident.scene = cleanScene(internal.scene);
      // The nearest free unit of the SIMULATED fleet, by road time from its base where the matrix has one.
      if (useFleet) incident.ambulance = AMB.assign(fleet(), { id: incident.id, lat, lon, toHospitalMin: incident.etaMin }, { t: tNow, from: road ? (b, s) => E.from(road, b, s) : null });
      refreshHandover(incident);
      db.incidents.unshift(incident);
      db.incidents.length > 2000 && db.incidents.splice(2000);
      // A bystander report is checked first against the rider alerts on the desk (POST /api/reports): only a report
      // that is not the same crash notifies helpers, so one crash does not call them twice.
      if (via !== "bystander") notifyHelpers(incident);
      db.events.push({ lat, lon, kind: "crash", source: via, t: incident.t });
      refreshRisk(); save();
      broadcast("incident", incident);
      return { incident, triage: triage.ranked.slice(0, 4) };
    }

    // ---- provisional impact records ----
    // At the first sign of a crash (the detector's stage 1, an impact while moving) the phone sends a small record:
    // place, time, peak g and speed, nothing personal. The server holds it and shows it to nobody. While the phone
    // checks the impact and counts down, it sends a heartbeat every 5 s. "I'm OK" (or "not a crash") withdraws it and
    // it is deleted; the finished countdown's SOS replaces it. If the heartbeats stop for 30 s (the phone was broken
    // in the crash, or lost its signal) the server raises the alert itself, marked "phone went silent after impact".
    const provById = id => db.provisional.find(r => r.id === id);
    const provHash = k => (SG ? SG.sha256Hex(k) : k);   // the alert keeps only a hash of the record's key (lib/sign.js)
    const provSilentMs = r => (Number.isFinite(r.silentMs) ? r.silentMs : PROV.silentMs);
    const provDrop = r => { const k = db.provisional.indexOf(r); if (k >= 0) db.provisional.splice(k, 1); };
    function provKeyOk(r, b, signer) {
      if (!r || typeof b.key !== "string" || !(SG ? SG.same(b.key, r.key) : b.key === r.key)) return false;
      return !r.dev || r.dev === signer;   // a record made by a signed phone takes heartbeats only from that phone
    }
    // The SOS names its impact record ({ provisional: { id, key } }): drop it, or return the alert raised from it.
    function linkProvisional(p, signer) {
      const ref = p && p.provisional && typeof p.provisional === "object" ? p.provisional : null;
      if (!ref || typeof ref.id !== "string") return null;
      const r = provById(ref.id);
      if (r && provKeyOk(r, ref, signer)) { provDrop(r); db.provisionalStats.superseded++; return { record: r }; }
      if (!r) {   // already promoted: the alert remembers which record it came from
        const inc = db.incidents.find(i => i.silent && i.silent.provisionalId === ref.id && typeof ref.key === "string" && i.silent.keyHash === provHash(ref.key));
        if (inc) return { incident: inc };
      }
      return null;
    }
    // The rider's own SOS (or an SMS, or the crash unit) arrived for an alert the server raised when the phone went silent.
    function mergeIntoSilent(inc, p, { t, tNow, signed }) {
      const via = ["sms", "device"].includes(p.via) ? p.via : "app", how = { sms: "SMS", device: "crash unit" }[via] || "app";
      const riderId = typeof p.riderId === "string" ? p.riderId.slice(0, 20) : null, profile = riderId ? db.profiles[riderId] : null;
      const rank = { minor: 0, serious: 1, critical: 2 };
      if (SEV.has(p.severity) && rank[p.severity] > rank[inc.severity]) inc.severity = p.severity;
      if (riderId && !inc.riderId) inc.riderId = riderId;
      if (profile && !inc.patient) inc.patient = { name: profile.name, age: profile.age, blood: profile.blood, conditions: profile.conditions };
      if (!inc.blood) inc.blood = (p.blood ? String(p.blood).slice(0, 8) : null) || profile?.blood || null;
      if (p.detector && typeof p.detector === "object") {
        const d = inc.detector || {};
        for (const [k, lo, hi] of [["peakG", 0, 200], ["tiltDeg", 0, 180], ["speedBeforeKmh", 0, 300], ["score", 0, 1]]) { const v = num(p.detector[k], lo, hi); if (v != null) d[k] = v; }
        inc.detector = d;
      }
      if (BB && p.blackbox && !inc.blackbox) { const bb = BB.clean(p.blackbox, tNow); if (bb) inc.blackbox = bb; }
      if (W && p.vitals && !inc.vitals) { const v = W.clean(p.vitals, tNow); if (v) inc.vitals = v; }
      noteHelmet(inc, p.helmet, "rider", tNow);
      if (signed) inc.signed = true;
      inc.silent.mergedAt = tNow; inc.silent.mergedVia = via;
      inc.notes = "phone went silent after impact; the rider's own SOS arrived later";
      inc.timeline.push({ at: tNow, what: `the rider's own SOS arrived via ${how}${signed ? " (signed by a registered device)" : ""}, ${Math.round((tNow - inc.receivedAt) / 1000)} s after the server raised this alert: same crash, details added` });
      refreshHandover(inc); save(); broadcast("update", inc);
      return { incident: inc, duplicate: true, merged: true };
    }
    function promote(r, t, why) {
      provDrop(r); db.provisionalStats.promoted++;
      const res = createIncident({ lat: r.lat, lon: r.lon, t: r.t, severity: "serious", demo: r.demo || undefined,
        detector: { peakG: r.peakG, tiltDeg: null, speedBeforeKmh: r.speedKmh, score: null, source: "phone" }, helmet: r.helmet,
        notes: "phone went silent after impact" + (r.demo ? " (TEST: bench mode)" : "") },
      { via: "provisional", signer: r.dev ? r.dev : null, silent: { provisionalId: r.id, keyHash: provHash(r.key), impactAt: r.t, lastBeatAt: r.lastBeatAt, placeAt: r.placeAt, beats: r.beats, why } });
      const inc = res.incident;
      if (Number.isFinite(r.silentMs)) inc.silent.demoSilentSec = r.silentMs / 1000;
      inc.timeline.push({ at: t, what: why === "silent"
        ? `phone went silent after impact: no heartbeat for ${Math.round((t - r.lastBeatAt) / 1000)} s and no "I'm OK"; the server raised this alert from the phone's impact record (${r.beats} heartbeat${r.beats === 1 ? "" : "s"} received)${Number.isFinite(r.silentMs) ? ` [DEMO timing: ${r.silentMs / 1000} s silence window instead of ${PROV.silentMs / 1000} s]` : ""}. Severity unknown: treat as serious, call the rider.`
        : `no SOS and no "I'm OK" ${Math.round((t - r.receivedAt) / 1000)} s after the impact although the phone kept sending heartbeats; the server raised this alert from the impact record` });
      save(); broadcast("update", inc);
      return inc;
    }
    function sweepProvisional(t) {
      const out = [];
      for (const r of db.provisional.slice()) {
        if (t - r.lastBeatAt >= provSilentMs(r)) out.push(promote(r, t, "silent"));
        else if (t - r.receivedAt >= PROV.maxHoldMs) out.push(promote(r, t, "stuck"));
      }
      return out;
    }
    function provisionalApi(method, path, b, client, signer) {
      let x;
      if (method === "POST" && path === "/api/provisional") {
        if (limited("provisional", client)) return tooMany;
        const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180), tNow = now();
        if (lat == null || lon == null) return { status: 400, json: { error: "lat/lon required" } };
        if (db.provisional.length >= PROV.max) return tooMany;
        const t = num(b.t, 1e12, 1e13), r = {
          id: "p-" + hex(6), key: b64url(12), t: t != null && Math.abs(t - tNow) < 120e3 ? Math.min(t, tNow) : tNow, receivedAt: tNow, lastBeatAt: tNow, placeAt: tNow, beats: 0,
          lat, lon, peakG: num(b.peakG, 0, 200), speedKmh: num(b.speedKmh, 0, 300), dev: signer || null };
        if (b.demo === true) r.demo = true;
        if (typeof b.helmet === "boolean") r.helmet = b.helmet;   // the rider's own answer at ride start
        // Demo timing (the judge demo's "Phone dies after impact"): honoured only where the caller turned it on.
        const ask = num(b.demoSilentSec, 0, 1e4);
        if (demoTiming && ask != null) r.silentMs = Math.min(PROV.silentMs, Math.max(PROV.demoSilentMinMs, ask * 1000));
        db.provisional.push(r); db.provisionalStats.held++; save();
        return { status: 201, json: { id: r.id, key: r.key, state: "held", beatEverySec: PROV.beatEverySec, silentAfterSec: provSilentMs(r) / 1000,
          ...(r.silentMs != null ? { demoTiming: true, realSilentAfterSec: PROV.silentMs / 1000 } : {}) } };
      }
      if (method === "POST" && (x = /^\/api\/provisional\/(p-[0-9a-f]{12})\/(beat|withdraw)$/.exec(path))) {
        if (limited("beat", client)) return tooMany;
        const r = provById(x[1]), t = now();
        if (r) {
          if (!provKeyOk(r, b, signer)) return { status: 403, json: { error: "wrong key for this impact record" } };
          if (x[2] === "beat") {
            r.lastBeatAt = t; r.beats++;
            const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
            // the same place again may be an old GPS reading sent twice, so only a new one counts as fresh (lib/lastseen.js)
            if (lat != null && lon != null) { if (lat !== r.lat || lon !== r.lon) r.placeAt = t; r.lat = lat; r.lon = lon; }
            save();   // the in-browser demo shares the store between tabs, so a heartbeat is written too
            return { status: 200, json: { state: "held", silentAfterSec: provSilentMs(r) / 1000 } };
          }
          provDrop(r); db.provisionalStats.withdrawn++; save();   // nothing about it is kept
          return { status: 200, json: { state: "withdrawn" } };
        }
        // Already turned into an alert: tell the phone, and pass a late "I'm OK" to the desk (it never closes the alert).
        const inc = db.incidents.find(i => i.silent && i.silent.provisionalId === x[1]);
        if (!inc || typeof b.key !== "string" || !(SG ? SG.same(provHash(b.key), inc.silent.keyHash) : b.key === inc.silent.keyHash)) return { status: 404, json: { error: "no such impact record" } };
        if (x[2] === "withdraw" && !inc.riderOk) {
          const at = num(b.at, 1e12, 1e13), when = at != null && at <= t && t - at < 6 * 3600e3 ? at : null;
          inc.riderOk = { at: t, cancelledAt: when, late: true }; db.provisionalStats.lateCancel++;
          inc.timeline.push({ at: t, what: `rider tapped "I'm OK" on the phone${when != null ? ` (${Math.max(0, Math.round((when - inc.silent.impactAt) / 1000))} s after the impact)` : ""}; the message arrived after the server had raised this alert. Alert left open: call the rider to confirm, then stand down` });
          refreshHandover(inc); save(); broadcast("update", inc);
        }
        return { status: 200, json: { state: "promoted", incidentId: inc.id, token: inc.token, riderOk: !!inc.riderOk } };
      }
      return null;
    }

    // Request deadlines (lib/requests.js): expire unanswered requests, escalate, flag "no hospital confirmed".
    // Driven by the caller (a timer in server/server.js and public/static-backend.js, or a test), never by
    // reading data, so time stays injectable. Returns the incidents that changed.
    function tick() {
      const promoted = sweepProvisional(now());
      if (!RQ) return promoted;
      const t = now(), changed = [];
      for (const inc of db.incidents) {
        if (!inc.dispatch || inc.dispatch.state !== "asking" || inc.status !== "alerted" || t - inc.t > TRACK_TTL) continue;
        if (RQ.sweep(inc, rctx({ t }))) changed.push(inc);
      }
      if (changed.length) { save(); for (const inc of changed) broadcast("update", inc); }
      return promoted.concat(changed);
    }

    // helmet_use: worn / not_worn / disputed (two sources disagree) / unknown; helmet_reported_by: rider, bystander or both.
    function helmetCols(i) {
      if (typeof i.helmet !== "boolean") return ["unknown", ""];
      const by = ["rider", "bystander"].includes(i.helmetBy) ? i.helmetBy : "", d = i.helmetDisputed && typeof i.helmetDisputed.helmet === "boolean" && i.helmetDisputed.helmet !== i.helmet;
      return d ? ["disputed", [by, i.helmetDisputed.by].filter(Boolean).join("+")] : [i.helmet ? "worn" : "not_worn", by];
    }
    // eDAR (formerly iRAD) export. The last three columns use the statutory form labels and options (lib/edar.js).
    const EDAR_HEADERS = ED ? ED.HEADERS : ["Seatbelt/ Helmet", "Source of Information", "Mode of Transport"];
    function edarCsv(visible = () => true) {
      const rows = [["source_id", "datetime_ist", "latitude", "longitude", "severity_app", "vehicle_type", "detected_by", "peak_g", "speed_before_kmh", "hospital", "plan", "alert_to_accept_min", "status",
        "activation_tier_suggested", "trauma_team_decision", "handover_ready_ist",
        // named after the iRAD User Manual v2.0 fields they pre-fill (docs/edar.md); police confirm every one in eDAR
        "reporting_datetime_ist", "injured_reported", "severity_of_injury_suggested", "mode_of_transport", "hospitalization_delay_min",
        // Fall Guard's own helmet columns (kept); "Seatbelt/ Helmet" below is the same answer in the form's wording
        "helmet_use", "helmet_reported_by",
        // CMV (Fifth Amendment) Rules 2022 form labels: Form-III 15(vi), Form-I 4, Form-III 15(viii) (docs/edar.md)
        ...EDAR_HEADERS]];
      for (const i of db.incidents.filter(visible)) {
        const acc = i.acks[0] ? ((i.acks[0].at - i.receivedAt) / 60000).toFixed(1) : "";
        rows.push([i.id, ist(i.t), i.lat, i.lon, i.severity, "two_wheeler",
          { sms: "app_sms", device: "crash_unit", bystander: "bystander", provisional: "app_silent_after_impact" }[i.via] || "app", i.detector?.peakG ?? "", i.detector?.speedBeforeKmh ?? "", i.hospitalName, i.plan, acc, i.status,
          i.activation?.tier ?? (H ? H.activate(i).tier : ""), i.team?.status ?? "", i.handover?.readyAt != null ? ist(i.handover.readyAt) : "",
          ist(i.receivedAt ?? i.t), i.injured ?? "", { critical: "grievous (suggested)", serious: "grievous (suggested)", minor: "minor (suggested)" }[i.severity] || "",
          i.ambulance && i.ambulance.unitId ? "ambulance (simulated unit " + i.ambulance.unitId + ")" : "", i.arrivedAt != null ? ((i.arrivedAt - i.t) / 60000).toFixed(1) : "",
          ...helmetCols(i), ...(ED ? ED.formCols(i, helmetCols(i)[0]) : ["", "", ""])]);
      }
      for (const e of db.events.filter(e => e.kind === "hard_brake")) rows.push(["nm-" + e.t, ist(e.t), e.lat, e.lon, "near_miss", "two_wheeler", "app", "", "", "", "", "", "", "", "", "", ist(e.t), "", "", "", "", "", "", "", "", ""]);
      return toCsv(rows);
    }

    // Body size limits per route, for the server to enforce while reading: 16 KB by default; an SOS may carry the
    // black box and 2 minutes of heart rate (about 10 KB at most); photo routes take a JPEG.
    const bodyLimit = (method, path) => (method === "POST" && /^\/api\/(reports|hazards)$/.test(path) ? 900e3 : method === "POST" && path === "/api/hazards/passes" ? 200e3
      : method === "POST" && path === "/api/incidents" ? 32e3 : 16e3);

    // meta (optional): { headers, raw } — the request headers (desk link, device signature) and the raw body text
    // (what a device signs). The Node server and the in-browser demo backend both pass them.
    function handle(method, path, q = {}, b = {}, client = null, meta = {}) {
      const m = (verb, p) => method === verb && path === p;
      const ok = (json, status = 200) => ({ status, json });
      const err = (status, error) => ({ status, json: { error } });
      b = b && typeof b === "object" ? b : {};
      q = q && typeof q === "object" ? q : {};
      meta = meta && typeof meta === "object" ? meta : {};
      let x;

      // Device signature: optional, but a signature that is present must be valid, fresh and not a replay.
      let signer = null;
      const sig = SG && method === "POST" ? SG.pick(meta.headers) : null;
      if (sig) {
        const t = now(), v = SG.check(sig, { method, path, raw: typeof meta.raw === "string" ? meta.raw : "", keyOf: id => (db.devices[id] ? db.devices[id].key : null), seen: seenNonces, now: t });
        if (!v.ok) return { status: v.status, json: { error: v.error, serverTime: v.serverTime, reregister: v.reregister } };
        signer = v.deviceId;
        if (t - (db.devices[signer].used || 0) > DAY) { db.devices[signer].used = t; save(); }
      } else if (requireSigned && method === "POST" && requireSigned.test(path)) return err(401, "this server accepts only alerts signed by a registered device; register at POST /api/devices");
      // Desk links: who may read alerts and act for a hospital (or the road authority).
      const desk = deskOf(meta, method, q);
      const needDesk = () => (desk ? null : err(401, "hospital desk link required: open the desk link printed by the server when it starts"));
      const needHospital = hid => needDesk() || (desk.role === "*" || desk.role === hid ? null : err(403, "this desk link is for another hospital"));

      if (m("GET", "/api/health")) return ok({ ok: true, incidents: db.incidents.length });
      if (m("GET", "/api/desk/whoami")) {
        const hid = deskHospital(desk), h = hid ? hospitals.find(x => x.id === hid) : null;
        return ok({ required: !!deskMap, role: desk ? (desk.role === "*" ? "control" : desk.role === "authority" ? "authority" : "hospital") : null, hospitalId: hid, hospitalName: h ? h.name : null });
      }
      if (m("POST", "/api/devices")) {
        if (!SG) return err(501, "signing module not loaded");
        if (limited("device", client)) return tooMany;
        return ok(registerDevice(), 201);
      }
      const pr = provisionalApi(method, path, b, client, signer);
      if (pr) return pr;
      if (m("GET", "/api/hospitals")) {
        const lat = num(q.lat, -90, 90), lon = num(q.lon, -180, 180);
        const statuses = RQ ? Object.fromEntries(hospitals.map(h => [h.id, RQ.liveStatus(db.hospitalStatus, h.id, now(), RR)]).filter(e => e[1])) : {};
        const etaInfo = road ? { kind: "road", ...road.meta, snapKm: road.snapKm } : { kind: "estimate", text: "straight-line distance × 1.35 at 45 km/h" };
        if (lat == null || lon == null) return ok({ hospitals, statuses, requestRules: RR, eta: etaInfo });
        return ok({ ...T.rankHospitals({ lat, lon }, hospitals, SEV.has(q.severity) ? q.severity : "serious", { eta: etaTo, limits: RQ.limitsOf ? RQ.limitsOf(db.hospitalStatus, now(), RR) : {} }), statuses, eta: etaInfo });
      }
      // The SIMULATED 108 fleet: which demo units are free. Never real ambulance data.
      if (m("GET", "/api/ambulances")) {
        if (!useFleet) return err(404, "simulated fleet is off");
        return ok({ simulated: true, note: AMB.RULES.note, rules: AMB.RULES, units: AMB.view(fleet(), now()) });
      }
      // A hospital desk sets its own status: { mode: accepting|diverting, traumaBay, icuBeds, blood: [groups], note, by }.
      // "diverting" takes it out of the ranking for new requests (lib/requests.js).
      if (method === "POST" && (x = /^\/api\/hospitals\/([\w-]+)\/status$/.exec(path))) {
        if (!RQ) return err(501, "hospital requests module not loaded");
        const denied = needHospital(x[1]); if (denied) return denied;
        if (limited("hstatus", client)) return tooMany;
        const h = hospitals.find(h => h.id === x[1]);
        if (!h) return err(404, "no such hospital");
        const r = RQ.cleanStatus(b, { by: b.by, t: now() });
        if (r.error) return err(400, r.error);
        db.hospitalStatus[h.id] = r.status;
        // Re-route: an alert headed here whose patient needs what the desk just marked unavailable moves on.
        const moved = [];
        if (RQ.reroute && r.status.unavailable) {
          for (const inc of db.incidents) {
            if (inc.hospitalId !== h.id || !["alerted", "accepted"].includes(inc.status)) continue;
            const need = T.neededOf(inc.severity, r.status.unavailable);
            if (!need.length) continue;
            const res = RQ.reroute(inc, h.id, need, rctx());
            if (res) { refreshHandover(inc); broadcast("update", inc); moved.push({ id: inc.id, to: res.to || null }); }
          }
        }
        save(); broadcast("hospital", { id: h.id, status: r.status });
        return ok({ id: h.id, status: r.status, rerouted: moved });
      }
      if (m("POST", "/api/incidents")) {
        if (limited("incident", client)) return tooMany;
        try { const r = createIncident(b, { signer }); return ok(r, r.duplicate ? 200 : 201); } catch (e) { return err(400, e.message); }
      }
      if (m("GET", "/api/incidents")) { const d = needDesk(); return d || ok({ incidents: db.incidents.filter(i => canSee(desk, i)).slice(0, 100) }); }
      // Hospital desk metrics, computed from stored incidents only (optionally for one hospital).
      if (m("GET", "/api/desk/metrics")) {
        if (!H) return err(501, "handover module not loaded");
        const d = needDesk(); if (d) return d;
        if (desk.role === "authority") return err(403, "this desk link is for the road authority");
        const hid = deskHospital(desk) || (typeof q.hospital === "string" && q.hospital ? q.hospital : null);
        return ok({ hospital: hid, rules: H.RULES, ...H.metrics(db.incidents.filter(i => !hid || i.hospitalId === hid)), requests: RQ ? RQ.metrics(db.incidents, hid) : null });
      }
      if (method === "GET" && (x = /^\/api\/incidents\/([\w-]+)$/.exec(path))) {
        const d = needDesk(); if (d) return d;
        const i = db.incidents.find(i => i.id === x[1]); return i && canSee(desk, i) ? ok(i) : err(404, "not found");
      }
      // A hospital desk answers a request: { hospitalId, decision: accept|decline, reason, note, traumaBay, icuBed, blood, by }
      if (method === "POST" && (x = /^\/api\/incidents\/([\w-]+)\/respond$/.exec(path))) {
        if (!RQ) return err(501, "hospital requests module not loaded");
        const hid = String(b.hospitalId || deskHospital(desk) || "");
        const denied = needHospital(hid); if (denied) return denied;
        if (limited("ack", client)) return tooMany;
        const inc = db.incidents.find(i => i.id === x[1]);
        if (!inc) return err(404, "not found");
        tick();   // deadlines first, so the answer meets the current state
        const r = RQ.respond(inc, hid, b, rctx({ by: b.by }));
        // a late answer to a covered request went into the timeline: keep it
        if (r.error) { if (r.error === "covered elsewhere") { save(); broadcast("update", inc); } return { status: r.status, json: { error: r.error, confirmed: r.confirmed ?? undefined, dispatch: inc.dispatch?.state } }; }
        refreshHandover(inc);
        save(); broadcast("update", inc);
        return ok(inc);
      }
      if (method === "POST" && (x = /^\/api\/incidents\/([\w-]+)\/(ack|arrived|close|bystander|activate|tms)$/.exec(path))) {
        const d = needDesk(); if (d) return d;
        if (limited("ack", client)) return tooMany;
        const inc = db.incidents.find(i => i.id === x[1]);
        if (!inc || !canSee(desk, inc)) return err(404, "not found");
        // Accept, arrival, close and the trauma-team decision belong to the destination hospital's desk.
        if (desk.role !== "*" && inc.hospitalId !== desk.role) return err(403, "only the destination hospital's desk can do this; answer the request instead");
        const by = String(b.by || "hospital").slice(0, 60), t = now();
        if (x[2] === "ack") {   // the one-button Accept: an accept by the current destination (lib/requests.js ackPrimary)
          const covered = RQ ? RQ.ackPrimary(inc, by, rctx({ t })) : [];
          inc.status = "accepted"; inc.acks.push({ by, at: t }); inc.timeline.push({ at: t, what: `accepted by ${by}` + (covered.length ? `; ${covered.join(", ")} told: covered elsewhere` : "") });
        }
        else if (x[2] === "arrived") { inc.status = "arrived"; inc.arrivedAt ??= t; if (RQ) RQ.end(inc, t); inc.timeline.push({ at: t, what: "patient arrived at hospital" }); }
        else if (x[2] === "bystander") { inc.bystanders = (inc.bystanders || 0) + 1; inc.timeline.push({ at: t, what: "a bystander is helping on scene (anonymous)" }); }
        else if (x[2] === "activate") {
          // The receiving team's own decision, kept apart from the rules' suggestion so both can be audited.
          const status = { activate: "activated", stand_down: "stood_down" }[b.decision];
          if (!status) return err(400, "decision must be activate or stand_down");
          const history = (inc.team?.history || []).concat({ status, by, at: t }).slice(-20);
          inc.team = { status, by, at: t, suggested: inc.activation?.tier ?? null, history };
          inc.timeline.push({ at: t, what: status === "activated" ? `trauma team activated by ${by}` : `trauma team stood down by ${by}` });
        }
        else if (x[2] === "tms") {   // PM-RAHAT police step (lib/triage.js policeClock): the desk's own record, never sent to TMS
          if (inc.arrivedAt == null) return err(409, "mark the patient arrived first; the hospital raises the treatment ID after admission");
          const step = String(b.step || ""), open = inc.tms && !inc.tms.answer;
          if (step === "raised") { if (inc.tms) return err(409, "the treatment ID is already recorded"); inc.tms = { at: t, by, lifeThreatening: false, answer: null }; }
          else if (step === "life_threatening") { if (!open) return err(409, "no treatment ID is waiting for the police"); inc.tms.lifeThreatening = !inc.tms.lifeThreatening; }
          else if (step === "confirmed" || step === "not_confirmed") { if (!open) return err(409, "no treatment ID is waiting for the police"); inc.tms.answer = { ok: step === "confirmed", at: t, by }; }
          else if (step === "undo") { if (!inc.tms) return err(409, "nothing to undo"); if (inc.tms.answer) inc.tms.answer = null; else inc.tms = null; }
          else return err(400, "step must be raised, life_threatening, confirmed, not_confirmed or undo");
          inc.timeline.push({ at: t, what: "PM-RAHAT: " + { raised: `treatment ID raised on TMS (noted by ${by})`, life_threatening: inc.tms && inc.tms.lifeThreatening ? "flagged life-threatening, police have 48 h in all" : "life-threatening flag removed, police have 24 h",
            confirmed: "police confirmed the crash on TMS", not_confirmed: "police did not confirm the crash on TMS", undo: "last PM-RAHAT entry undone" }[step] });
        } else {
          // Optional outcome on close: did the patient turn out to need the trauma team? Feeds over/under-triage.
          const need = yesNo(b.neededTraumaTeam);
          inc.status = "closed"; if (RQ) RQ.end(inc, t);
          if (need != null) inc.outcome = { neededTraumaTeam: need, by, at: t };
          inc.timeline.push({ at: t, what: need == null ? "closed" : `closed; outcome: trauma team ${need ? "was" : "was not"} needed (${by})` });
        }
        refreshHandover(inc);
        save(); broadcast("update", inc);
        return ok(inc);
      }
      // "I'm OK" from the rider after an alert went out. It never closes or cancels the alert: it adds a timeline line
      // and a flag so the desk can call back and stand down. Anyone holding the tracking token can send it (the rider's
      // phone, or family the link was shared with), so it is information for the desk, not a decision.
      if (method === "POST" && (x = /^\/api\/track\/([\w-]{8,20})\/ok$/.exec(path))) {
        const inc = db.incidents.find(i => i.token === x[1] && now() - i.t < TRACK_TTL);
        if (!inc) return err(404, "link expired or unknown");
        if (limited("track", client)) return tooMany;
        if (!inc.riderOk) {
          const t = now();
          inc.riderOk = { at: t };
          inc.timeline.push({ at: t, what: "rider says they are OK (sent from the tracking link holder); alert left open for the desk to confirm and stand down" });
          refreshHandover(inc); save(); broadcast("update", inc);
        }
        return ok({ ok: true, riderOk: inc.riderOk, status: inc.status });
      }
      // Live tracking link: no app, no login. The token is unguessable and stops working 6 h after the crash.
      if ((x = /^\/api\/track\/([\w-]{8,20})$/.exec(path))) {
        const inc = db.incidents.find(i => i.token === x[1] && now() - i.t < TRACK_TTL);
        if (!inc) return err(404, "link expired or unknown");
        if (method === "POST") {
          if (limited("track", client)) return tooMany;
          const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
          if (lat == null || lon == null) return err(400, "lat/lon required");
          // Optional wearable heart rate with the location: { hr, t?, contact?, source?, device? } (lib/wearable.js)
          let hr = null;
          if (b.hr != null) {
            if (!W) return err(501, "wearable module not loaded");
            hr = W.cleanLive(b, now());
            if (hr.error) return err(400, hr.error);
          }
          const prev = inc.track[inc.track.length - 1];
          // A heart-rate update from a phone that has not moved does not add a track point
          if (!hr || !prev || metres(prev.lat, prev.lon, lat, lon) > 5) { inc.track.push({ lat, lon, at: now() }); inc.track = inc.track.slice(-200); }
          inc.lat = lat; inc.lon = lon;
          if (hr) {
            if (!inc.vitals) {
              inc.vitals = W.fromLive(b, now());
              inc.timeline.push({ at: now(), what: `rider's wearable heart rate now shared with the desk (${W.SOURCE_TEXT[inc.vitals.source] || inc.vitals.source})` });
            }
            W.addLive(inc.vitals, hr);
          }
          refreshHandover(inc); save(); broadcast("update", inc);
          return ok({ ok: true });
        }
        // The family's view: no heart-rate readings, only whether a wearable is sharing them with the desk.
        const { id, t, lat, lon, severity, status, hospitalName, etaMin, plan, timeline, blood, bystanders, riderOk } = inc;
        return ok({ id, t, lat, lon, severity, status, hospitalName, etaMin, reason: inc.reason || null, skipped: inc.skipped || [], etaSource: inc.etaSource === "road" ? "road" : "estimate", plan, timeline: timeline.filter(e => !/^PM-RAHAT: /.test(e.what)), pmRahatDesignated: inc.pmRahat ? inc.pmRahat.designated : null, blood, bystanders: bystanders || 0, riderOk: riderOk || null, requests: RQ ? RQ.publicView(inc) : null, wearable: !!inc.vitals });
      }
      // eDAR (formerly iRAD) export so CoERS / the state dashboard can load app-detected crashes and near-misses.
      // /api/export/irad.csv is the old address, kept as an alias so existing links and scripts still work.
      if (m("GET", "/api/export/edar.csv") || m("GET", "/api/export/irad.csv")) {
        const d = needDesk(); if (d) return d;
        return { status: 200, type: "text/csv", text: edarCsv(i => canSee(desk, i)), headers: { "Content-Disposition": "attachment; filename=fallguard-edar-export.csv" } };
      }
      // The same alerts keyed by NEMSIS v3.5 element IDs (lib/nemsis.js), for EMS systems and researchers.
      if (m("GET", "/api/export/nemsis.json")) {
        if (!NM) return err(501, "NEMSIS module not loaded");
        const d = needDesk(); if (d) return d;
        return ok(NM.exportAll(db.incidents.filter(i => canSee(desk, i)), { now: now(), activate: H ? i => H.activate(i) : null }));
      }
      // One-tap bystander report: no app, no login, no name.
      if (m("POST", "/api/reports")) {
        if (limited("report", client)) return tooMany;
        const injured = Math.min(20, Math.max(1, parseInt(b.injured, 10) || 1));
        const critical = b.conscious === false || b.bleeding === true || injured >= 3;
        const notes = [b.conscious === false ? "unconscious" : null, b.bleeding ? "heavy bleeding" : null, b.vehicle ? String(b.vehicle).slice(0, 30) : null].filter(Boolean).join(", ");
        const scene = { injured, conscious: b.conscious, breathing: b.breathing, bleeding: b.bleeding, firstAid: b.firstAid };
        // helmet: true / false from the report form; "can't tell" is sent as null and stays unknown.
        let r; try { r = createIncident({ lat: b.lat, lon: b.lon, severity: critical ? "critical" : "serious", via: "bystander", injured, notes, helmet: b.helmet }, { scene }); }
        catch (e) { return err(400, e.message); }
        const inc = r.incident;
        let changed = false;
        if (typeof b.photo === "string" && JPEG.test(b.photo) && b.photo.length < 800e3) { (db.photos ||= {})[inc.id] = b.photo; inc.hasPhoto = true; changed = true; }
        const linked = linkReport(inc);
        if (linked) { changed = true; broadcast("update", linked); }
        else { notifyHelpers(inc); changed = true; }   // a report of a crash not yet on the desk notifies nearby helpers
        if (changed) { save(); broadcast("update", inc); }
        return ok({ code: inc.id.slice(0, 6).toUpperCase(), token: inc.token, hospitalName: inc.hospitalName, etaMin: inc.etaMin, etaSource: inc.etaSource === "road" ? "road" : "estimate", severity: inc.severity }, 201);
      }
      // Road hazards (camera scans, motion bumps, manual reports) → crowd-verified clusters, the authority desk and exports.
      // The road authority's status changes (work orders) need the authority's (or the control room's) desk link.
      if (deskMap && method === "POST" && /^\/api\/hazards\/clusters\/[\w-]+\/status$/.test(path) && !(desk && (desk.role === "authority" || desk.role === "*")))
        return err(desk ? 403 : 401, "road authority desk link required");
      if (HP && (path === "/api/helpers" || path.startsWith("/api/helpers/"))) { const r = helpersApi(method, path, b, client); if (r) return r; }
      const hr = hz.handle(method, path, q, b, client);
      if (hr) return hr;
      if (method === "GET" && (x = /^\/api\/incidents\/([\w-]+)\/photo$/.exec(path))) {
        const dn = needDesk(); if (dn) return dn;
        const inc = db.incidents.find(i => i.id === x[1]), d = inc && canSee(desk, inc) ? db.photos?.[x[1]] : null;
        return d ? { status: 200, dataUrl: d } : err(404, "no photo");
      }
      // Generic SMS webhook (any forwarder that cannot sign): { from, body }. Not authenticated, so anyone who finds it
      // can post a code; a deployment should use the signed POST /api/sms-gateway (docs/sms-gateway.md) instead.
      if (m("POST", "/api/sms-inbound")) {
        if (limited("sms", client)) return tooMany;
        const c = T.checkSms(b.body);
        if (!c.ok) return err(422, c.error === "checksum" ? "SMS code checksum does not match (garbled or forged)" : "not a GHC1/GHC2 message");
        try { const r = ingestSms(c, "a generic SMS webhook"); return ok(r, r.duplicate ? 200 : 201); } catch (e) { return err(400, e.message); }
      }
      // Assisted carry-out over Bluetooth (lib/carryout.js): a passer-by's phone read the crash unit's record (the same
      // GHC2 code as its SMS) near the bike and uploads it once it is online. Raised as a crash-unit alert, or merged
      // into the alert already raised for the same crash (the unit's SMS, the rider's app). Not tested on hardware.
      if (m("POST", "/api/carryout")) {
        if (limited("carryout", client)) return tooMany;
        const p = typeof b.code === "string" && b.code.length <= 200 ? T.decodeSms(b.code, { allowNoFix: true }) : null;
        if (!p) return err(422, "not a Fall Guard crash record (GHC2 code)");
        const tNow = now(), readAt = num(b.readAt, 1e12, tNow + 60e3), noFix = Math.abs(p.lat) < 1e-6 && Math.abs(p.lon) < 1e-6;
        if (noFix) {   // the unit never had a GPS fix from the rider's phone: the reading phone was next to the bike
          const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
          if (lat == null || lon == null) return err(422, "the record has no location: send the reading phone's lat/lon");
          p.lat = lat; p.lon = lon;
        }
        const noClock = !p.t;
        if (noClock) p.t = readAt || tNow;   // the unit never learned the time: the crash was before the read
        p.via = "device";
        // With no clock on the unit the 2-minute match cannot work: an open alert from the same unit in the last 6 h is this crash.
        const open = noClock && p.riderId ? db.incidents.find(i => i.riderId === p.riderId && i.status !== "closed" && tNow - i.t < TRACK_TTL) : null;
        let r; try { r = open ? { incident: open, duplicate: true } : createIncident(p); } catch (e) { return err(400, e.message); }
        const inc = r.incident;
        if (!inc.carryout) {
          inc.carryout = { readAt: readAt || null, uploadedAt: tNow, locationFrom: noFix ? "reading_phone" : "unit", timeKnown: !noClock };
          inc.timeline.push({ at: tNow, what: `crash unit's record carried out over Bluetooth by a passer-by's phone${readAt ? ` (read ${Math.max(0, Math.round((tNow - readAt) / 60000))} min before upload)` : ""}`
            + `${noFix ? "; location from the passer-by's phone, the unit had no GPS fix" : ""}${noClock ? "; crash time unknown, the unit had no clock: read time used" : ""}${r.duplicate ? "; same crash as this alert" : ""}` });
          save(); broadcast("update", inc);
        }
        // The track link goes only to the phone that raised the alert, as for a bystander report.
        return ok({ duplicate: !!r.duplicate, code: inc.id.slice(0, 6).toUpperCase(), hospitalName: inc.hospitalName, etaMin: inc.etaMin, severity: inc.severity, token: r.duplicate ? null : inc.token }, r.duplicate ? 200 : 201);
      }
      if (m("POST", "/api/near-miss")) {
        if (limited("nearmiss", client)) return tooMany;
        const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
        if (lat == null || lon == null) return err(400, "lat/lon required");
        db.events.push({ lat, lon, kind: "hard_brake", source: "app", t: now() }); refreshRisk(); save();
        return ok({ ok: true }, 201);
      }
      if (m("GET", "/api/risk")) {
        const lat = num(q.lat, -90, 90), lon = num(q.lon, -180, 180);
        if (lat == null || lon == null) return err(400, "lat/lon required");
        return ok(T.speedAdvice(riskCells, lat, lon, Number(q.speed) || 0));
      }
      if (m("GET", "/api/blackspots")) {
        const cells = Object.values(riskCells).map(c => ({ ...c, band: T.band(c.score) })).sort((a, b) => b.score - a.score);
        return ok({ cells, note: "Base layer: officially listed Odisha blackspots (locations approximate). Live crashes, near-misses and crowd-confirmed road hazards are added as they arrive." });
      }
      if (m("POST", "/api/profile")) {
        if (limited("profile", client)) return tooMany;
        const id = /^[a-z0-9]{6,16}$/.test(b.id || "") ? b.id : hex(5);
        const clip = v => (v == null ? null : String(v).slice(0, 80));
        db.profiles[id] = { name: clip(b.name), age: clip(b.age), blood: clip(b.blood), conditions: clip(b.conditions), contact: clip(b.contact), lang: clip(b.lang) };
        save(); return ok({ id, profile: db.profiles[id] });
      }
      // Bystander who scanned the helmet QR says "I'm helping": attach to the rider's latest open incident, no name taken.
      if (method === "POST" && (x = /^\/api\/profile\/([a-z0-9]{6,16})\/helping$/.exec(path))) {
        if (limited("ack", client)) return tooMany;
        const inc = db.incidents.find(i => i.riderId === x[1] && i.status !== "closed" && now() - i.t < TRACK_TTL);
        if (!inc) return ok({ linked: false });
        inc.bystanders = (inc.bystanders || 0) + 1; inc.timeline.push({ at: now(), what: "a bystander is helping on scene (anonymous)" });
        refreshHandover(inc); save(); broadcast("update", inc);
        return ok({ linked: true, hospitalName: inc.hospitalName, etaMin: inc.etaMin, pmRahatDesignated: inc.pmRahat ? inc.pmRahat.designated : null });
      }
      if (method === "GET" && (x = /^\/api\/profile\/([a-z0-9]{6,16})$/.exec(path))) {
        const p = db.profiles[x[1]];
        // The QR page is public, so it shows only what helps a bystander or medic: no phone number.
        return p ? ok({ name: p.name, age: p.age, blood: p.blood, conditions: p.conditions, lang: p.lang }) : err(404, "not found");
      }
      return err(404, "no such endpoint");
    }

    // ---- SOS codes that arrive by SMS (lib/triage.js checkSms) ----
    // The same crash can reach the desk by the app, by the phone's SMS fallback and by the crash unit's SMS. An SMS is
    // the same crash as an open alert when (1) createIncident's own rule holds (same rider id within 2 minutes; or the
    // rider's SOS for an alert the server raised when the phone went silent), or (2) an open rider alert is within
    // 500 m and 5 minutes of it and does not belong to a different registered rider. Then the alert gets a timeline line, nothing new.
    // Two ids name different riders only when both are registered rider profiles (a crash unit's own id, e.g.
    // "unit-001", is not a profile unless the team set UNIT_ID to the rider's profile id).
    const otherRider = (a, b) => !!(a && b && a !== b && db.profiles[a] && db.profiles[b]);
    function ingestSms(c, how) {
      const p = c.sos, tNow = now(), t = p.t >= 1e12 ? p.t : tNow;
      const check = c.checked ? "checksum ok" : "old GHC1 code, no checksum";
      const same = db.incidents.find(i => i.status !== "closed" && i.via !== "bystander" && Math.abs(i.t - t) <= PROV.mergeWindowMs
        && metres(i.lat, i.lon, p.lat, p.lon) <= PROV.mergeRadiusM && !otherRider(i.riderId, p.riderId)
        && !(i.silent && !i.silent.mergedAt));   // an alert raised because the phone went silent takes the SOS through createIncident
      if (same) {
        same.timeline.push({ at: tNow, what: `the same SOS also arrived by SMS through ${how} (${check}); no new alert` });
        save(); broadcast("update", same);
        return { incident: same, duplicate: true };
      }
      const r = createIncident(p);
      r.incident.timeline.push({ at: tNow, what: r.duplicate ? `the same SOS also arrived by SMS through ${how} (${check}); no new alert` : `SMS came through ${how} (${check})` });
      save(); broadcast("update", r.incident);
      return r;
    }
    // Signed incoming-SMS webhook from the SMS Gateway for Android app (lib/sms-gateway.js checks the signature).
    // Called by server/server.js with the raw body, never through handle(), so it cannot be reached unsigned.
    // The app retries any answer that is not 2xx (14 times over about 2 days, per its docs), so a correctly signed
    // webhook whose SMS cannot become an alert (a plain text, a garbled or forged code) is answered 200 with
    // accepted: false: a retry cannot fix it. Only unsigned or wrongly signed requests count against the per-address
    // limit, so texts sent to the gateway's SIM cannot use up the gateway's own budget; codes are limited per sender.
    const smsSeen = new Map();   // messageId / event id -> { at, incidentId }: the app may deliver a webhook twice
    function smsGateway(raw, headers, client) {
      const ok = (json, status = 200) => ({ status, json }), err = (status, error) => ({ status, json: { error } });
      if (!smsVerify) return err(503, "SMS gateway not configured on this server (set RR_SMS_GATEWAY_KEY)");
      const v = smsVerify(String(raw || ""), headers || {}, now());
      if (!v.ok && v.ignored) return ok({ accepted: false, ignored: true, reason: v.error });
      if (!v.ok) return limited("sms", client) ? tooMany : err(v.status, v.error);
      const { text, sender, messageId, eventId } = v.sms, tNow = now();
      for (const [k, x] of smsSeen) if (tNow - x.at > DAY) smsSeen.delete(k);
      const keys = [messageId && "m:" + messageId, eventId && "e:" + eventId].filter(Boolean);
      const seen = keys.map(k => smsSeen.get(k)).find(Boolean);
      if (seen) return ok({ accepted: true, duplicate: true, incidentId: seen.incidentId, reason: "webhook already received" });
      const c = T.checkSms(text);
      if (!c.ok) return ok({ accepted: false, rejected: c.error, reason: { no_code: "not an SOS code", checksum: "SMS code checksum does not match (garbled or forged)", missing_checksum: "GHC2 code without its checksum", range: "place out of range or no GPS fix" }[c.error] || c.error });
      if (limited("smssender", "s:" + sender)) return tooMany;   // retried later by the app, so a real SOS still arrives
      let r; try { r = ingestSms(c, "the SMS gateway phone"); } catch (e) { return ok({ accepted: false, rejected: "invalid", reason: e.message }); }
      for (const k of keys) smsSeen.set(k, { at: tNow, incidentId: r.incident.id });
      if (smsSeen.size > 2000) smsSeen.delete(smsSeen.keys().next().value);
      return ok({ accepted: true, duplicate: !!r.duplicate, incidentId: r.incident.id, hospitalName: r.incident.hospitalName, checked: c.checked }, r.duplicate ? 200 : 201);
    }

    return { handle, bodyLimit, purge, tick, createIncident, smsGateway, db, LIMITS, hazards: hz, requestRules: RR, deskOf, canSee, deskRequired: !!deskMap };
  }

  return { createCore, LIMITS, HAZARD_RULES: HZ, PROVISIONAL_RULES: PROV };
});
