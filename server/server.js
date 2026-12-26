// Fall Guard backend: zero-dependency Node (>=18).
// Serves the PWA, takes SOS reports (app or SMS gateway), picks the hospital, streams pre-alerts
// to hospital dashboards (Server-Sent Events), and maintains the blackspot risk map.
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { createCore } = require("../lib/core.js");
const smsGatewayLib = require("../lib/sms-gateway.js");
const seedEvents = require("../data/seed.js");
const RESULT_FILES = require("../lib/results-view.js").FILES;

const ROOT = path.resolve(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const STORE = process.env.GHC_STORE || path.join(ROOT, "data", "store.json");
const HOSPITALS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "hospitals.json"), "utf8")).hospitals;
// Road travel times from tools/osrm-matrix.js. The file is optional: without it every ETA is the straight-line
// estimate, as before. A file that does not parse is reported once and ignored (lib/eta.js also checks its shape).
const ETA_FILE = process.env.RR_ETA_MATRIX || path.join(ROOT, "data", "eta-matrix.json");
function loadEtaMatrix() {
  if (!fs.existsSync(ETA_FILE)) return null;
  try { return JSON.parse(fs.readFileSync(ETA_FILE, "utf8")); }
  catch (e) { console.warn(`ignoring ${ETA_FILE}: ${e.message}; ETAs stay straight-line estimates`); return null; }
}
const ETA_MATRIX = loadEtaMatrix();
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".md": "text/markdown; charset=utf-8" };

function load() {
  try { return JSON.parse(fs.readFileSync(STORE, "utf8")); } catch { return { incidents: [], events: [], profiles: {} }; }
}
const db = load();
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFile(STORE, JSON.stringify(db), () => {}), 200); };

const clients = new Set();
function broadcast(type, data) { const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); }

// All API rules live in lib/core.js, shared with the in-browser demo backend (GitHub Pages).
const core = createCore({ hospitals: HOSPITALS, seedEvents, db, save, broadcast, randomBytes: n => crypto.randomBytes(n), etaMatrix: ETA_MATRIX,
  simulatedFleet: process.env.RR_SIM_FLEET !== "0",    // the SIMULATED 108 fleet (lib/ambulance.js); RR_SIM_FLEET=0 turns it off
  simulatedHelpers: process.env.RR_SIM_HELPERS !== "0",   // judge-demo helpers, labelled SIMULATED (lib/helpers.js); RR_SIM_HELPERS=0 refuses them
  // Signed incoming-SMS webhook (POST /api/sms-gateway, docs/sms-gateway.md): off until RR_SMS_GATEWAY_KEY is set.
  smsVerify: process.env.RR_SMS_GATEWAY_KEY ? smsGatewayLib.verifier({ key: process.env.RR_SMS_GATEWAY_KEY, allowedSenders: process.env.RR_SMS_ALLOWED_SENDERS }) : null });
const purgeTimer = setInterval(core.purge, 3600e3); purgeTimer.unref(); core.purge();
// Hospital request deadlines (lib/requests.js): expire unanswered requests and escalate to the next hospitals.
const tickTimer = setInterval(core.tick, 2000); tickTimer.unref();

function send(res, code, body) { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); }
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let s = ""; req.setEncoding("utf8");
    req.on("data", d => { s += d; if (s.length > max) { reject(Object.assign(new Error("request too large"), { code: 413 })); req.destroy(); } });
    req.on("end", () => resolve(s)); req.on("error", reject);
  });
}
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let s = ""; req.on("data", d => { s += d; if (s.length > max) { reject(Object.assign(new Error("request too large"), { code: 413 })); req.destroy(); } });
    req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(Object.assign(new Error("bad json"), { code: 400 })); } });
  });
}
// Rate limits apply to remote clients. Requests from this machine (a local demo, the tests) are not limited
// unless RR_LIMIT_LOCAL=1. Behind a reverse proxy set RR_TRUST_PROXY=1 so the real client address is used.
function clientKey(req) {
  const ip = (process.env.RR_TRUST_PROXY === "1" && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "";
  if (process.env.RR_LIMIT_LOCAL !== "1" && /^(::1|127\.|::ffff:127\.)/.test(ip)) return null;
  return ip;
}

async function api(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/stream") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(": hi\n\n"); clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 20000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  // The SMS gateway's webhook is signed over the raw body bytes, so it is read as text and checked before parsing.
  if (url.pathname === "/api/sms-gateway") {
    if (req.method !== "POST") return send(res, 405, { error: "POST only" });
    let raw; try { raw = await readRaw(req, 16e3); } catch (e) { return send(res, e.code || 400, { error: e.message }); }
    const r = core.smsGateway(raw, req.headers, clientKey(req));
    return send(res, r.status, r.json);
  }
  let body = {};
  if (req.method === "POST") {
    try { body = await readBody(req, core.bodyLimit(req.method, url.pathname)); }
    catch (e) { return send(res, e.code || 400, { error: e.code === 413 ? "photo too large" : e.message }); }
  }
  const r = core.handle(req.method, url.pathname, Object.fromEntries(url.searchParams), body, clientKey(req));
  if (r.dataUrl) { res.writeHead(r.status, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" }); return res.end(Buffer.from(r.dataUrl.split(",")[1], "base64")); }
  if (r.text != null) {
    const h = r.headers || {};   // feeds carry ETag / Last-Modified: answer a repeat poll with 304 Not Modified
    const inm = req.headers["if-none-match"], ims = Date.parse(req.headers["if-modified-since"] || "");
    if (r.status === 200 && ((h.ETag && inm && inm.split(",").map(x => x.trim().replace(/^W\//, "")).includes(h.ETag))
      || (!inm && h["Last-Modified"] && Number.isFinite(ims) && Date.parse(h["Last-Modified"]) <= ims))) {
      res.writeHead(304, Object.fromEntries(Object.entries(h).filter(([k]) => /^(ETag|Last-Modified|Cache-Control)$/.test(k)))); return res.end();
    }
    res.writeHead(r.status, { "Content-Type": r.type || "text/plain", ...h }); return res.end(r.text);
  }
  send(res, r.status, r.json);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  // The results page reads only the files lib/results-view.js lists, straight from results/.
  if (rel.startsWith("/results/")) {
    const name = rel.slice("/results/".length);
    if (!RESULT_FILES.includes(name)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(name)] || "text/plain" });
    return fs.createReadStream(path.join(ROOT, "results", name)).pipe(res);
  }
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
  createServer().listen(port, () => {
    console.log(`Fall Guard on http://localhost:${port}  (rider app /, hospital /hospital.html, map /map.html)`);
    console.log(ETA_MATRIX ? `ETAs: road times from ${path.relative(ROOT, ETA_FILE)} where a crash is on the corridor, estimates elsewhere` : "ETAs: straight-line estimates (no data/eta-matrix.json; see tools/osrm-matrix.js)");
  });
}
module.exports = { createServer, db, core };
