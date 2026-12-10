// RakshaRide backend: zero-dependency Node (>=18).
// Serves the PWA, takes SOS reports (app or SMS gateway), picks the hospital, streams pre-alerts
// to hospital dashboards (Server-Sent Events), and maintains the blackspot risk map.
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const T = require("../lib/triage.js");
const seedEvents = require("../data/seed.js");

const ROOT = path.resolve(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const STORE = process.env.GHC_STORE || path.join(ROOT, "data", "store.json");
const HOSPITALS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "hospitals.json"), "utf8")).hospitals;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

function load() {
  try { return JSON.parse(fs.readFileSync(STORE, "utf8")); } catch { return { incidents: [], events: [], profiles: {} }; }
}
const db = load();
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFile(STORE, JSON.stringify(db), () => {}), 200); };
const allEvents = () => seedEvents().concat(db.events);
let riskCells = T.buildRiskMap(allEvents());
const refreshRisk = () => { riskCells = T.buildRiskMap(allEvents()); };

const clients = new Set();
function broadcast(type, data) { const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); }

function send(res, code, body) { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); }
function readBody(req, max = 64e3) {
  return new Promise((resolve, reject) => {
    let s = ""; req.on("data", d => { s += d; if (s.length > max) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error("bad json")); } });
  });
}
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const SEV = new Set(["critical", "serious", "minor"]);

function createIncident(p) {
  const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
  if (lat == null || lon == null) throw new Error("lat/lon required");
  const severity = SEV.has(p.severity) ? p.severity : "serious";
  const dup = db.incidents.find(i => i.riderId && i.riderId === p.riderId && Math.abs(i.t - (p.t || Date.now())) < 120000);
  if (dup) return { incident: dup, duplicate: true };   // app and SMS fallback can both arrive
  const triage = T.rankHospitals({ lat, lon }, HOSPITALS, severity);
  const profile = p.riderId ? db.profiles[p.riderId] : null;
  const incident = {
    id: crypto.randomUUID().slice(0, 8), t: Number(p.t) || Date.now(), receivedAt: Date.now(), lat, lon, severity,
    via: ["sms", "bystander", "device"].includes(p.via) ? p.via : "app", injured: p.injured || null, notes: p.notes || null, hasPhoto: false, riderId: p.riderId || null,
    blood: p.blood || profile?.blood || null, detector: p.detector || null,
    patient: profile ? { name: profile.name, age: profile.age, blood: profile.blood, conditions: profile.conditions } : null,
    plan: triage.plan, hospitalId: triage.target?.id || null, hospitalName: triage.target?.name || null,
    etaMin: triage.target?.etaMin ?? null, reason: triage.reason, status: "alerted", acks: [],
    token: crypto.randomBytes(9).toString("base64url"), track: [{ lat, lon, at: Date.now() }],
    timeline: [{ at: Number(p.t) || Date.now(), what: "crash detected" }, { at: Date.now(), what: `alert received via ${{ sms: "SMS", bystander: "bystander report", device: "crash unit" }[p.via] || "app"}; ${triage.target?.name || "hospital"} pre-alerted` }],
  };
  db.incidents.unshift(incident);
  db.events.push({ lat, lon, kind: "crash", source: "app", t: incident.t });
  refreshRisk(); save();
  broadcast("incident", incident);
  return { incident, triage: triage.ranked.slice(0, 4) };
}

async function api(req, res, url) {
  const q = Object.fromEntries(url.searchParams);
  const m = (verb, p) => req.method === verb && url.pathname === p;

  if (m("GET", "/api/health")) return send(res, 200, { ok: true, incidents: db.incidents.length });
  if (m("GET", "/api/hospitals")) {
    const lat = num(q.lat, -90, 90), lon = num(q.lon, -180, 180);
    if (lat == null || lon == null) return send(res, 200, { hospitals: HOSPITALS });
    return send(res, 200, T.rankHospitals({ lat, lon }, HOSPITALS, SEV.has(q.severity) ? q.severity : "serious"));
  }
  if (m("POST", "/api/incidents")) {
    try { const r = createIncident(await readBody(req)); return send(res, r.duplicate ? 200 : 201, r); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (m("GET", "/api/incidents")) return send(res, 200, { incidents: db.incidents.slice(0, 100) });
  const one = /^\/api\/incidents\/([\w-]+)$/.exec(url.pathname);
  if (req.method === "GET" && one) { const i = db.incidents.find(x => x.id === one[1]); return i ? send(res, 200, i) : send(res, 404, { error: "not found" }); }
  const ack = /^\/api\/incidents\/([\w-]+)\/(ack|arrived|close|bystander)$/.exec(url.pathname);
  if (req.method === "POST" && ack) {
    const inc = db.incidents.find(i => i.id === ack[1]);
    if (!inc) return send(res, 404, { error: "not found" });
    const b = await readBody(req).catch(() => ({}));
    const by = String(b.by || "hospital").slice(0, 60);
    if (ack[2] === "ack") { inc.status = "accepted"; inc.acks.push({ by, at: Date.now() }); inc.timeline.push({ at: Date.now(), what: `accepted by ${by}` }); }
    else if (ack[2] === "arrived") { inc.status = "arrived"; inc.timeline.push({ at: Date.now(), what: "patient arrived at hospital" }); }
    else if (ack[2] === "bystander") { inc.bystanders = (inc.bystanders || 0) + 1; inc.timeline.push({ at: Date.now(), what: "a bystander is helping on scene (anonymous)" }); }
    else { inc.status = "closed"; inc.timeline.push({ at: Date.now(), what: "closed" }); }
    save(); broadcast("update", inc);
    return send(res, 200, inc);
  }
  // Live tracking link: no app, no login. The token is unguessable and stops working 6 h after the crash.
  const tr = /^\/api\/track\/([\w-]{8,20})$/.exec(url.pathname);
  if (tr) {
    const inc = db.incidents.find(i => i.token === tr[1] && Date.now() - i.t < 6 * 3600e3);
    if (!inc) return send(res, 404, { error: "link expired or unknown" });
    if (req.method === "POST") {
      const b = await readBody(req).catch(() => ({}));
      const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
      if (lat == null || lon == null) return send(res, 400, { error: "lat/lon required" });
      inc.track.push({ lat, lon, at: Date.now() }); inc.track = inc.track.slice(-200); inc.lat = lat; inc.lon = lon; save(); broadcast("update", inc);
      return send(res, 200, { ok: true });
    }
    const { id, t, lat, lon, severity, status, hospitalName, etaMin, plan, timeline, blood, bystanders } = inc;
    return send(res, 200, { id, t, lat, lon, severity, status, hospitalName, etaMin, plan, timeline, blood, bystanders: bystanders || 0 });
  }
  // iRAD/e-DAR-style export so CoERS / the state dashboard can ingest app-detected crashes and near-misses.
  if (m("GET", "/api/export/irad.csv")) {
    const rows = [["source_id", "datetime_ist", "latitude", "longitude", "severity_app", "vehicle_type", "detected_by", "peak_g", "speed_before_kmh", "hospital", "plan", "alert_to_accept_min", "status"]];
    for (const i of db.incidents) {
      const acc = i.acks[0] ? ((i.acks[0].at - i.receivedAt) / 60000).toFixed(1) : "";
      rows.push([i.id, new Date(i.t + 19800e3).toISOString().replace("Z", "+05:30"), i.lat, i.lon, i.severity, "two_wheeler", i.via === "sms" ? "app_sms" : "app", i.detector?.peakG ?? "", i.detector?.speedBeforeKmh ?? "", i.hospitalName, i.plan, acc, i.status]);
    }
    for (const e of db.events.filter(e => e.kind === "hard_brake")) rows.push(["nm-" + e.t, new Date(e.t + 19800e3).toISOString().replace("Z", "+05:30"), e.lat, e.lon, "near_miss", "two_wheeler", "app", "", "", "", "", "", ""]);
    const csv = rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\n");
    res.writeHead(200, { "Content-Type": "text/csv", "Content-Disposition": "attachment; filename=raksharide-irad-export.csv" });
    return res.end(csv);
  }
  // One-tap bystander report: no app, no login, no name. Location + optional photo + quick triage questions.
  if (m("POST", "/api/reports")) {
    let b; try { b = await readBody(req, 900e3); } catch (e) { return send(res, 413, { error: "photo too large" }); }
    const injured = Math.min(20, Math.max(1, parseInt(b.injured, 10) || 1));
    const critical = b.conscious === false || b.bleeding === true || injured >= 3;
    const notes = [b.conscious === false ? "unconscious" : null, b.bleeding ? "heavy bleeding" : null, b.vehicle ? String(b.vehicle).slice(0, 30) : null].filter(Boolean).join(", ");
    let r; try { r = createIncident({ lat: b.lat, lon: b.lon, severity: critical ? "critical" : "serious", via: "bystander", injured, notes, t: Date.now() }); }
    catch (e) { return send(res, 400, { error: e.message }); }
    const inc = r.incident;
    if (typeof b.photo === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.photo) && b.photo.length < 800e3) {
      (db.photos ||= {})[inc.id] = b.photo; inc.hasPhoto = true; save(); broadcast("update", inc);
    }
    return send(res, 201, { code: inc.id.slice(0, 6).toUpperCase(), token: inc.token, hospitalName: inc.hospitalName, etaMin: inc.etaMin, severity: inc.severity });
  }
  // Road hazards (pothole scans). Stored with an annotated photo; added to the risk map with a small weight.
  if (m("POST", "/api/hazards")) {
    let b; try { b = await readBody(req, 900e3); } catch { return send(res, 413, { error: "photo too large" }); }
    const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
    if (lat == null || lon == null) return send(res, 400, { error: "lat/lon required" });
    const n = (v, hi) => (v == null ? null : num(v, 0, hi));
    const hz = { id: crypto.randomBytes(4).toString("hex"), kind: "pothole", lat, lon, t: Date.now(),
      widthCm: n(b.widthCm, 2000), lengthCm: n(b.lengthCm, 2000), depthCm: n(b.depthCm, 100),
      severity: ["low", "medium", "high"].includes(b.severity) ? b.severity : "low", mode: b.mode === "depth-model" ? "depth-model" : "manual", hasPhoto: false };
    if (typeof b.photo === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.photo) && b.photo.length < 800e3) { (db.photos ||= {})["hz-" + hz.id] = b.photo; hz.hasPhoto = true; }
    (db.hazards ||= []).unshift(hz);
    db.events.push({ lat, lon, kind: "pothole", source: "scan", t: hz.t, severity: hz.severity }); refreshRisk(); save();
    return send(res, 201, hz);
  }
  if (m("GET", "/api/hazards")) return send(res, 200, { hazards: (db.hazards || []).slice(0, 500) });
  const hp = /^\/api\/hazards\/([\w-]+)\/photo$/.exec(url.pathname);
  if (req.method === "GET" && hp) {
    const d = db.photos?.["hz-" + hp[1]]; if (!d) return send(res, 404, { error: "no photo" });
    res.writeHead(200, { "Content-Type": "image/jpeg" }); return res.end(Buffer.from(d.split(",")[1], "base64"));
  }
  const ph = /^\/api\/incidents\/([\w-]+)\/photo$/.exec(url.pathname);
  if (req.method === "GET" && ph) {
    const d = db.photos?.[ph[1]]; if (!d) return send(res, 404, { error: "no photo" });
    res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" }); return res.end(Buffer.from(d.split(",")[1], "base64"));
  }
  // SMS gateway webhook (e.g. an Android SMS forwarder or MSG91/Twilio inbound): { from, body }
  if (m("POST", "/api/sms-inbound")) {
    const b = await readBody(req).catch(() => ({}));
    const p = T.decodeSms(b.body);
    if (!p) return send(res, 422, { error: "not a GHC1 message" });
    try { return send(res, 201, createIncident(p)); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (m("POST", "/api/near-miss")) {
    const b = await readBody(req).catch(() => ({}));
    const lat = num(b.lat, -90, 90), lon = num(b.lon, -180, 180);
    if (lat == null || lon == null) return send(res, 400, { error: "lat/lon required" });
    db.events.push({ lat, lon, kind: "hard_brake", source: "app", t: Date.now() }); refreshRisk(); save();
    return send(res, 201, { ok: true });
  }
  if (m("GET", "/api/risk")) {
    const lat = num(q.lat, -90, 90), lon = num(q.lon, -180, 180);
    if (lat == null || lon == null) return send(res, 400, { error: "lat/lon required" });
    return send(res, 200, T.speedAdvice(riskCells, lat, lon, Number(q.speed) || 0));
  }
  if (m("GET", "/api/blackspots")) {
    const cells = Object.values(riskCells).map(c => ({ ...c, band: T.band(c.score) })).sort((a, b) => b.score - a.score);
    return send(res, 200, { cells, note: "Base layer: officially listed Odisha blackspots (locations approximate). Live crashes, near-misses and pothole scans are added as they arrive." });
  }
  if (m("POST", "/api/profile")) {
    const b = await readBody(req).catch(() => ({}));
    const id = /^[a-z0-9]{6,16}$/.test(b.id || "") ? b.id : crypto.randomBytes(5).toString("hex");
    const clip = v => (v == null ? null : String(v).slice(0, 80));
    db.profiles[id] = { name: clip(b.name), age: clip(b.age), blood: clip(b.blood), conditions: clip(b.conditions), contact: clip(b.contact), lang: clip(b.lang) };
    save(); return send(res, 200, { id, profile: db.profiles[id] });
  }
  // Bystander who scanned the helmet QR says "I'm helping": attach to the rider's latest open incident, no name taken.
  const help = /^\/api\/profile\/([a-z0-9]{6,16})\/helping$/.exec(url.pathname);
  if (req.method === "POST" && help) {
    const inc = db.incidents.find(i => i.riderId === help[1] && i.status !== "closed" && Date.now() - i.t < 6 * 3600e3);
    if (!inc) return send(res, 200, { linked: false });
    inc.bystanders = (inc.bystanders || 0) + 1; inc.timeline.push({ at: Date.now(), what: "a bystander is helping on scene (anonymous)" });
    save(); broadcast("update", inc);
    return send(res, 200, { linked: true, hospitalName: inc.hospitalName, etaMin: inc.etaMin });
  }
  const prof = /^\/api\/profile\/([a-z0-9]{6,16})$/.exec(url.pathname);
  if (req.method === "GET" && prof) {
    const p = db.profiles[prof[1]];
    // The QR page is public, so it shows only what helps a bystander or medic: no phone number.
    return p ? send(res, 200, { name: p.name, age: p.age, blood: p.blood, conditions: p.conditions, lang: p.lang }) : send(res, 404, { error: "not found" });
  }
  if (m("GET", "/api/stream")) {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(": hi\n\n"); clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 20000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  send(res, 404, { error: "no such endpoint" });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = rel.startsWith("/lib/") ? path.join(ROOT, rel) : path.join(PUBLIC, rel);
  const base = rel.startsWith("/lib/") ? path.join(ROOT, "lib") : PUBLIC;
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/")) api(req, res, url).catch(e => send(res, 500, { error: e.message }));
    else serveStatic(req, res, url);
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  createServer().listen(port, () => console.log(`RakshaRide on http://localhost:${port}  (rider app /, hospital /hospital.html, map /map.html)`));
}
module.exports = { createServer, db };
