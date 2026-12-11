/*
 * RakshaRide API logic, shared by the Node server (server/server.js) and the in-browser demo
 * backend (public/static-backend.js, used for the GitHub Pages live demo). No Node or browser APIs here.
 *
 *   const core = createCore({ hospitals, seedEvents, db, save, broadcast, randomBytes });
 *   const r = core.handle(method, pathname, query, body, clientKey);   // -> { status, json } | { status, text, type, headers } | { status, dataUrl }
 *
 * Responsible design, built in:
 *  - rate limits per client on every write (stops a script flooding hospitals with fake crashes)
 *  - the public QR page never shows the rider's phone number
 *  - live tracking links stop working 6 h after the crash
 *  - retention: photos are deleted after 30 days, location tracks are cut to the crash point after 24 h
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./triage.js"));
  else root.RRCore = factory(root.GHTriage);
})(typeof self !== "undefined" ? self : this, function (T) {
  const SEV = new Set(["critical", "serious", "minor"]);
  const num = (v, lo, hi) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  const DAY = 86400e3, TRACK_TTL = 6 * 3600e3;
  const LIMITS = {   // writes per client per 10 minutes
    incident: 6, report: 6, hazard: 20, profile: 10, nearmiss: 60, track: 1200, sms: 30, ack: 120,
  };

  function createCore({ hospitals, seedEvents = () => [], db, save = () => {}, broadcast = () => {}, randomBytes, now = () => Date.now() }) {
    db.incidents ||= []; db.events ||= []; db.profiles ||= {};
    const hex = n => Array.from(randomBytes(n), b => b.toString(16).padStart(2, "0")).join("");
    const b64url = n => { const s = Array.from(randomBytes(n), b => String.fromCharCode(b)).join(""); return (typeof btoa === "function" ? btoa(s) : Buffer.from(s, "binary").toString("base64")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
    const allEvents = () => seedEvents().concat(db.events);
    let riskCells = T.buildRiskMap(allEvents());
    const refreshRisk = () => { riskCells = T.buildRiskMap(allEvents()); };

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

    // ---- retention ----
    function purge() {
      const t = now(); let changed = false;
      for (const i of db.incidents) {
        if (i.track && i.track.length > 1 && t - i.t > DAY) { i.track = i.track.slice(0, 1); changed = true; }
        if (i.hasPhoto && t - i.t > 30 * DAY) { delete (db.photos || {})[i.id]; i.hasPhoto = false; changed = true; }
      }
      for (const h of db.hazards || []) if (h.hasPhoto && t - h.t > 30 * DAY) { delete (db.photos || {})["hz-" + h.id]; h.hasPhoto = false; changed = true; }
      if (changed) save();
      return changed;
    }

    function createIncident(p) {
      const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
      if (lat == null || lon == null) throw new Error("lat/lon required");
      const severity = SEV.has(p.severity) ? p.severity : "serious";
      const tNow = now(), t = num(p.t, 1e12, 1e13) ?? tNow;
      const dup = db.incidents.find(i => i.riderId && i.riderId === p.riderId && Math.abs(i.t - t) < 120000);
      if (dup) return { incident: dup, duplicate: true };   // app, SMS and crash unit can all arrive for one crash
      const triage = T.rankHospitals({ lat, lon }, hospitals, severity);
      const riderId = typeof p.riderId === "string" ? p.riderId.slice(0, 20) : null;
      const profile = riderId ? db.profiles[riderId] : null;
      const via = ["sms", "bystander", "device"].includes(p.via) ? p.via : "app";
      const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
      const det = p.detector && typeof p.detector === "object" ? {
        peakG: num(p.detector.peakG, 0, 200), tiltDeg: num(p.detector.tiltDeg, 0, 180), speedBeforeKmh: num(p.detector.speedBeforeKmh, 0, 300),
        score: num(p.detector.score, 0, 1), source: clip(p.detector.source, 20) } : null;
      const incident = {
        id: hex(4), t, receivedAt: tNow, lat, lon, severity, via,
        injured: num(p.injured, 1, 20), notes: clip(p.notes, 200), hasPhoto: false, riderId,
        blood: clip(p.blood, 8) || profile?.blood || null, detector: det,
        patient: profile ? { name: profile.name, age: profile.age, blood: profile.blood, conditions: profile.conditions } : null,
        plan: triage.plan, hospitalId: triage.target?.id || null, hospitalName: triage.target?.name || null,
        etaMin: triage.target?.etaMin ?? null, reason: triage.reason, status: "alerted", acks: [],
        token: b64url(9), track: [{ lat, lon, at: tNow }],
        timeline: [{ at: t, what: "crash detected" }, { at: tNow, what: `alert received via ${{ sms: "SMS", bystander: "bystander report", device: "crash unit" }[via] || "app"}; ${triage.target?.name || "hospital"} pre-alerted` }],
      };
      db.incidents.unshift(incident);
      db.incidents.length > 2000 && db.incidents.splice(2000);
      db.events.push({ lat, lon, kind: "crash", source: via, t: incident.t });
      refreshRisk(); save();
      broadcast("incident", incident);
      return { incident, triage: triage.ranked.slice(0, 4) };
    }

    function iradCsv() {
      const rows = [["source_id", "datetime_ist", "latitude", "longitude", "severity_app", "vehicle_type", "detected_by", "peak_g", "speed_before_kmh", "hospital", "plan", "alert_to_accept_min", "status"]];
      for (const i of db.incidents) {
        const acc = i.acks[0] ? ((i.acks[0].at - i.receivedAt) / 60000).toFixed(1) : "";
        rows.push([i.id, new Date(i.t + 19800e3).toISOString().replace("Z", "+05:30"), i.lat, i.lon, i.severity, "two_wheeler",
          { sms: "app_sms", device: "crash_unit", bystander: "bystander" }[i.via] || "app", i.detector?.peakG ?? "", i.detector?.speedBeforeKmh ?? "", i.hospitalName, i.plan, acc, i.status]);
      }
      for (const e of db.events.filter(e => e.kind === "hard_brake")) rows.push(["nm-" + e.t, new Date(e.t + 19800e3).toISOString().replace("Z", "+05:30"), e.lat, e.lon, "near_miss", "two_wheeler", "app", "", "", "", "", "", ""]);
      return rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\n");
    }

    // Body size limits per route, for the server to enforce while reading.
    const bodyLimit = (method, path) => (method === "POST" && /^\/api\/(reports|hazards)$/.test(path) ? 900e3 : 64e3);

    function handle(method, path, q = {}, b = {}, client = null) {
      const m = (verb, p) => method === verb && path === p;
      const ok = (json, status = 200) => ({ status, json });
      const err = (status, error) => ({ status, json: { error } });
      b = b && typeof b === "object" ? b : {};

      if (m("GET", "/api/health")) return ok({ ok: true, incidents: db.incidents.length });
      if (m("GET", "/api/hospitals")) {
        const lat = num(q.lat, -90, 90), lon = num(q.lon, -180, 180);
        if (lat == null || lon == null) return ok({ hospitals });
        return ok(T.rankHospitals({ lat, lon }, hospitals, SEV.has(q.severity) ? q.severity : "serious"));
      }
      if (m("POST", "/api/incidents")) {
        if (limited("incident", client)) return tooMany;
        try { const r = createIncident(b); return ok(r, r.duplicate ? 200 : 201); } catch (e) { return err(400, e.message); }
      }
      if (m("GET", "/api/incidents")) return ok({ incidents: db.incidents.slice(0, 100) });
      let x;
      if (method === "GET" && (x = /^\/api\/incidents\/([\w-]+)$/.exec(path))) { const i = db.incidents.find(i => i.id === x[1]); return i ? ok(i) : err(404, "not found"); }
      if (method === "POST" && (x = /^\/api\/incidents\/([\w-]+)\/(ack|arrived|close|bystander)$/.exec(path))) {
        if (limited("ack", client)) return tooMany;
        const inc = db.incidents.find(i => i.id === x[1]);
        if (!inc) return err(404, "not found");
        const by = String(b.by || "hospital").slice(0, 60), t = now();
        if (x[2] === "ack") { inc.status = "accepted"; inc.acks.push({ by, at: t }); inc.timeline.push({ at: t, what: `accepted by ${by}` }); }
        else if (x[2] === "arrived") { inc.status = "arrived"; inc.timeline.push({ at: t, what: "patient arrived at hospital" }); }
        else if (x[2] === "bystander") { inc.bystanders = (inc.bystanders || 0) + 1; inc.timeline.push({ at: t, what: "a bystander is helping on scene (anonymous)" }); }
        else { inc.status = "closed"; inc.timeline.push({ at: t, what: "closed" }); }
        save(); broadcast("update", inc);
        return ok(inc);
      }
      // Live tracking link: no app, no login. The token is unguessable and stops working 6 h after the crash.
      if ((x = /^\/api\/track\/([\w-]{8,20})$/.exec(path))) {
        const inc = db.incidents.find(i => i.token === x[1] && now() - i.t < TRACK_TTL);
        if (!inc) return err(404, "link expired or unknown");
        if (method === "POST") {
          if (limited("track", client)) return tooMany;
          const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
          if (lat == null || lon == null) return err(400, "lat/lon required");
          inc.track.push({ lat, lon, at: now() }); inc.track = inc.track.slice(-200); inc.lat = lat; inc.lon = lon; save(); broadcast("update", inc);
          return ok({ ok: true });
        }
        const { id, t, lat, lon, severity, status, hospitalName, etaMin, plan, timeline, blood, bystanders } = inc;
        return ok({ id, t, lat, lon, severity, status, hospitalName, etaMin, plan, timeline, blood, bystanders: bystanders || 0 });
      }
      // iRAD/e-DAR-style export so CoERS / the state dashboard can load app-detected crashes and near-misses.
      if (m("GET", "/api/export/irad.csv")) return { status: 200, type: "text/csv", text: iradCsv(), headers: { "Content-Disposition": "attachment; filename=raksharide-irad-export.csv" } };
      // One-tap bystander report: no app, no login, no name.
      if (m("POST", "/api/reports")) {
        if (limited("report", client)) return tooMany;
        const injured = Math.min(20, Math.max(1, parseInt(b.injured, 10) || 1));
        const critical = b.conscious === false || b.bleeding === true || injured >= 3;
        const notes = [b.conscious === false ? "unconscious" : null, b.bleeding ? "heavy bleeding" : null, b.vehicle ? String(b.vehicle).slice(0, 30) : null].filter(Boolean).join(", ");
        let r; try { r = createIncident({ lat: b.lat, lon: b.lon, severity: critical ? "critical" : "serious", via: "bystander", injured, notes }); }
        catch (e) { return err(400, e.message); }
        const inc = r.incident;
        if (typeof b.photo === "string" && JPEG.test(b.photo) && b.photo.length < 800e3) {
          (db.photos ||= {})[inc.id] = b.photo; inc.hasPhoto = true; save(); broadcast("update", inc);
        }
        return ok({ code: inc.id.slice(0, 6).toUpperCase(), token: inc.token, hospitalName: inc.hospitalName, etaMin: inc.etaMin, severity: inc.severity }, 201);
      }
      // Road hazards (pothole scans): stored with an annotated photo; added to the risk map with a small weight.
      if (m("POST", "/api/hazards")) {
        if (limited("hazard", client)) return tooMany;
        const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
        if (lat == null || lon == null) return err(400, "lat/lon required");
        const n = (v, hi) => (v == null ? null : num(v, 0, hi));
        const hz = { id: hex(4), kind: "pothole", lat, lon, t: now(), widthCm: n(b.widthCm, 2000), lengthCm: n(b.lengthCm, 2000), depthCm: n(b.depthCm, 100),
          severity: ["low", "medium", "high"].includes(b.severity) ? b.severity : "low", mode: b.mode === "depth-model" ? "depth-model" : "manual", hasPhoto: false };
        if (typeof b.photo === "string" && JPEG.test(b.photo) && b.photo.length < 800e3) { (db.photos ||= {})["hz-" + hz.id] = b.photo; hz.hasPhoto = true; }
        (db.hazards ||= []).unshift(hz); db.hazards.length > 5000 && db.hazards.splice(5000);
        db.events.push({ lat, lon, kind: "pothole", source: "scan", t: hz.t, severity: hz.severity }); refreshRisk(); save();
        return ok(hz, 201);
      }
      if (m("GET", "/api/hazards")) return ok({ hazards: (db.hazards || []).slice(0, 500) });
      if (method === "GET" && (x = /^\/api\/hazards\/([\w-]+)\/photo$/.exec(path))) { const d = db.photos?.["hz-" + x[1]]; return d ? { status: 200, dataUrl: d } : err(404, "no photo"); }
      if (method === "GET" && (x = /^\/api\/incidents\/([\w-]+)\/photo$/.exec(path))) { const d = db.photos?.[x[1]]; return d ? { status: 200, dataUrl: d } : err(404, "no photo"); }
      // SMS gateway webhook (an Android SMS forwarder, MSG91 or Twilio inbound): { from, body }
      if (m("POST", "/api/sms-inbound")) {
        if (limited("sms", client)) return tooMany;
        const p = T.decodeSms(b.body);
        if (!p) return err(422, "not a GHC1 message");
        try { return ok(createIncident(p), 201); } catch (e) { return err(400, e.message); }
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
        return ok({ cells, note: "Base layer: officially listed Odisha blackspots (locations approximate). Live crashes, near-misses and pothole scans are added as they arrive." });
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
        save(); broadcast("update", inc);
        return ok({ linked: true, hospitalName: inc.hospitalName, etaMin: inc.etaMin });
      }
      if (method === "GET" && (x = /^\/api\/profile\/([a-z0-9]{6,16})$/.exec(path))) {
        const p = db.profiles[x[1]];
        // The QR page is public, so it shows only what helps a bystander or medic: no phone number.
        return p ? ok({ name: p.name, age: p.age, blood: p.blood, conditions: p.conditions, lang: p.lang }) : err(404, "not found");
      }
      return err(404, "no such endpoint");
    }

    return { handle, bodyLimit, purge, createIncident, db, LIMITS };
  }

  return { createCore, LIMITS };
});
