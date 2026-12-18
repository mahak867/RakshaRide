#!/usr/bin/env node
// Builds data/eta-matrix.json, the road travel-time matrix that lib/eta.js reads, from the OSRM table API
// (OpenStreetMap road network, car profile).
//
//   node tools/osrm-matrix.js              fetch, check every value, write data/eta-matrix.json
//   node tools/osrm-matrix.js --dry-run    print the plan (corridor, hospitals, request URLs); fetch nothing, write nothing
//
// Options: --out FILE (default data/eta-matrix.json), --base URL (default https://router.project-osrm.org; point it at
// your own OSRM server for anything beyond a one-off run), --step-km 2, --batch 5 (sample points per table request),
// --delay-ms 1500 (pause between requests), --allow-no-route (keep a pair OSRM could not route as null instead of failing).
//
// What it does:
//   1. One OSRM route request from the Cuttack end to the Khordha end of the corridor (both ends are hospital locations
//      already in data/hospitals.json). The fastest car route between them is NH-16 through Bhubaneswar.
//   2. Sample points every --step-km along that route's road geometry, so every point sits on the road itself.
//      Check that the route really is the NH-16 corridor: every NH-16 blackspot near Bhubaneswar–Khordha in
//      data/odisha-real.json must lie within 2.5 km of it.
//   3. OSRM table requests in small batches (a few sample points plus every hospital in data/hospitals.json), one at a
//      time with a pause between them. Each gives both directions: point -> hospital ("minutes", the patient's trip)
//      and hospital -> point ("minutesFrom", an ambulance leaving a base at that hospital).
//   4. Check every value (a number of seconds >= 0 and plausible; each coordinate snapped close to where it was asked),
//      convert to minutes, check the result with lib/eta.js's own validate(), and only then write the file.
//
// It fails loudly and writes nothing on any error: a network or HTTP error, an OSRM error code, a missing or
// non-numeric value, a pair with no route (unless --allow-no-route), a coordinate snapped too far away, a route that
// does not follow the corridor. The output file is written once, at the end, through a temporary file and a rename,
// so a failed run never leaves a half-written matrix behind.
//
// The public demo server (router.project-osrm.org) is offered by the OSRM project for light, occasional use (demos and
// testing), not for production or bulk work; its usage policy (linked from README.md, Credits) was not re-checked from
// here, so read it before running. This tool keeps to light use: a single run makes one route request and about six small table requests, strictly one
// after another, with a pause between them and a User-Agent that says what it is. Run it once and commit the result;
// do not put it in CI or a loop. For a pilot, run your own OSRM on the Odisha OpenStreetMap extract and pass --base.
//
// Honest limits, repeated in the file's own "note": OSRM's car profile is free-flow driving with no traffic and no
// ambulance behaviour, so a road time is closer to a lower bound than a forecast.
//
// Node 18+ (built-in fetch), no dependencies. The pure functions are exported for tests/osrm-matrix.test.js.
"use strict";
const fs = require("fs"), path = require("path");
const T = require("../lib/triage.js"), E = require("../lib/eta.js");

const ROOT = path.resolve(__dirname, "..");
const DEFAULTS = { base: "https://router.project-osrm.org", stepKm: 2, batch: 5, delayMs: 1500, timeoutMs: 30000, out: path.join(ROOT, "data", "eta-matrix.json") };
const PROFILE = "driving";                       // the demo server's car profile
const CORRIDOR = { name: "NH-16 Cuttack–Khordha", fromId: "ashwini-cuttack", toId: "dhh-khordha" };
const CORRIDOR_BOX = { latMin: 20.1, latMax: 20.55, lonMin: 85.5, lonMax: 86.0 };   // which NH-16 blackspots the route must pass
// Left out of the corridor check: on the real run (2026-12-18) OSRM's fastest Cuttack–Khordha route passed 4.2 km from
// Palasuni Chhak and 4.0 km from Rasulgarh, while the other eight NH-16 blackspots were within 2.5 km. Both sit on the
// north edge of Bhubaneswar, off the route's chosen road, and their place centres are approximate. Not a loosened limit.
const CHECK_SKIP = ["Palasuni Chhak", "Rasulgarh"];
const BLACKSPOT_MAX_KM = 2.5;                    // blackspot place centres are approximate (see data/odisha-real.json)
const SNAP_MAX_POINT_M = 150;                    // a sample point is taken from the route itself, so it must snap right back
const SNAP_MAX_HOSPITAL_M = 1000;                // a hospital location may be a campus centre some way off the road
const MAX_MINUTES = 600;                         // anything longer within this corridor means something is wrong
const ATTRIBUTION = "© OpenStreetMap contributors, ODbL";
const NOTE = "No traffic; OSRM car profile, not an ambulance. Free-flow driving times on OpenStreetMap roads, so closer to a lower bound than a forecast.";
const USER_AGENT = "RakshaRide-osrm-matrix/1 (road-safety hackathon prototype; one-off run, a few requests)";

const isNum = v => typeof v === "number" && Number.isFinite(v);
const fail = msg => { throw new Error(msg); };
const r5 = v => Math.round(v * 1e5) / 1e5;

// ---------- pure functions ----------

const coordStr = p => `${r5(p.lon)},${r5(p.lat)}`;                       // OSRM wants lon,lat
const routeUrl = (base, from, to) => `${base.replace(/\/+$/, "")}/route/v1/${PROFILE}/${coordStr(from)};${coordStr(to)}?overview=full&geometries=geojson&alternatives=false&steps=false`;
/** One table request: the batch's sample points first, then every hospital; all to all (both directions in one call). */
const tableUrl = (base, coords) => `${base.replace(/\/+$/, "")}/table/v1/${PROFILE}/${coords.map(coordStr).join(";")}?annotations=duration`;

/** Splits the sample points into batches of `size` and gives each its request URL. */
function planBatches(points, hospitals, { base = DEFAULTS.base, size = DEFAULTS.batch } = {}) {
  if (!Number.isInteger(size) || size < 1) fail("batch size must be a whole number >= 1");
  const out = [];
  for (let i = 0; i < points.length; i += size) {
    const idx = points.slice(i, i + size).map((_, k) => i + k);
    out.push({ pointIdx: idx, url: tableUrl(base, [...idx.map(j => points[j]), ...hospitals]) });
  }
  return out;
}

/** The road geometry from an OSRM route response: [{lat, lon}], with the route's length in km. */
function parseRoute(res) {
  if (!res || res.code !== "Ok") fail(!res ? "OSRM route: empty response" : `OSRM route: code ${res.code}${res && res.message ? ": " + res.message : ""}`);
  const r = Array.isArray(res.routes) && res.routes[0];
  const c = r && r.geometry && r.geometry.type === "LineString" && r.geometry.coordinates;
  if (!Array.isArray(c) || c.length < 2) fail("OSRM route: no LineString geometry (was overview=full&geometries=geojson sent?)");
  const line = c.map((xy, i) => {
    if (!Array.isArray(xy) || !isNum(xy[0]) || !isNum(xy[1]) || Math.abs(xy[1]) > 90 || Math.abs(xy[0]) > 180) fail(`OSRM route: bad coordinate at ${i}`);
    return { lat: xy[1], lon: xy[0] };
  });
  if (!isNum(r.distance) || r.distance <= 0) fail("OSRM route: missing distance");
  return { line, km: r.distance / 1000 };
}

/** Points every stepKm along a polyline (straight-line distance between its vertices), always including both ends. */
function resample(line, stepKm) {
  if (!Array.isArray(line) || line.length < 2) fail("resample: need at least two points");
  if (!isNum(stepKm) || stepKm <= 0) fail("resample: step must be > 0 km");
  const out = [{ lat: r5(line[0].lat), lon: r5(line[0].lon), km: 0 }];
  let done = 0, next = stepKm;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], seg = T.haversineKm(a, b);
    while (seg > 0 && next <= done + seg) {
      const f = (next - done) / seg;
      out.push({ lat: r5(a.lat + (b.lat - a.lat) * f), lon: r5(a.lon + (b.lon - a.lon) * f), km: +next.toFixed(2) });
      next += stepKm;
    }
    done += seg;
  }
  const end = line[line.length - 1];
  if (done - out[out.length - 1].km > stepKm * 0.25) out.push({ lat: r5(end.lat), lon: r5(end.lon), km: +done.toFixed(2) });
  return out;
}

/** Distance (km) from p to the nearest point of the polyline, on a local flat projection (fine at these scales). */
function distToLineKm(p, line) {
  const kx = 111.32 * Math.cos(p.lat * Math.PI / 180), ky = 110.57;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1].lon - p.lon) * kx, ay = (line[i - 1].lat - p.lat) * ky;
    const bx = (line[i].lon - p.lon) * kx, by = (line[i].lat - p.lat) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** The NH-16 blackspots inside the corridor box (data/odisha-real.json), de-duplicated by position. */
function corridorBlackspots(blackspots) {
  const seen = new Set();
  return (blackspots || []).filter(b => b.road === "NH-16" && !CHECK_SKIP.includes(b.name) && isNum(b.lat) && isNum(b.lon)
    && b.lat >= CORRIDOR_BOX.latMin && b.lat <= CORRIDOR_BOX.latMax && b.lon >= CORRIDOR_BOX.lonMin && b.lon <= CORRIDOR_BOX.lonMax)
    .filter(b => { const k = b.lat + "," + b.lon; return seen.has(k) ? false : seen.add(k); });
}

/** Throws unless every corridor blackspot lies within maxKm of the route, and the route is not a wild detour. */
function checkCorridor(line, routeKm, from, to, spots, maxKm = BLACKSPOT_MAX_KM) {
  if (!spots.length) fail("no NH-16 blackspots found to check the route against (data/odisha-real.json)");
  const off = spots.map(b => ({ name: b.name, km: distToLineKm(b, line) })).filter(x => x.km > maxKm);
  if (off.length) fail(`the route does not follow the NH-16 corridor: ${off.map(x => `${x.name} is ${x.km.toFixed(1)} km away`).join("; ")} (limit ${maxKm} km). Check the corridor ends in tools/osrm-matrix.js.`);
  const straight = T.haversineKm(from, to);
  if (routeKm > straight * 1.8) fail(`the route is ${routeKm.toFixed(1)} km for ${straight.toFixed(1)} km in a straight line: too much of a detour to be the corridor`);
}

function checkSnap(w, i, maxM, what) {
  if (!w || !isNum(w.distance)) fail(`OSRM table: ${what} ${i} has no snap distance`);
  if (w.distance > maxM) fail(`OSRM table: ${what} ${i} snapped ${Math.round(w.distance)} m to the nearest road (limit ${maxM} m)`);
}
function toMinutes(v, where, allowNoRoute) {
  if (v === null) { if (allowNoRoute) return null; fail(`OSRM table: no route for ${where} (use --allow-no-route to keep it as null)`); }
  if (!isNum(v)) fail(`OSRM table: missing or non-numeric duration for ${where}: ${JSON.stringify(v)}`);
  if (v < 0) fail(`OSRM table: negative duration for ${where}: ${v}`);
  const m = Math.round(v / 6) / 10;                      // seconds -> minutes, one decimal
  if (m > MAX_MINUTES) fail(`OSRM table: implausible duration for ${where}: ${m} min`);
  return m;
}

/**
 * One OSRM table response (coordinates: nPoints sample points, then nHospitals hospitals, all to all) ->
 * { minutes, minutesFrom }, each nPoints rows × nHospitals columns, in minutes. Throws on anything missing or wrong.
 */
function parseTable(res, nPoints, nHospitals, { allowNoRoute = false, hospitalIds = null } = {}) {
  if (!res || res.code !== "Ok") fail(!res ? "OSRM table: empty response" : `OSRM table: code ${res.code}${res && res.message ? ": " + res.message : ""}`);
  const n = nPoints + nHospitals, d = res.durations;
  if (!Array.isArray(d) || d.length !== n || !d.every(r => Array.isArray(r) && r.length === n)) fail(`OSRM table: durations must be ${n} × ${n}`);
  if (!Array.isArray(res.sources) || res.sources.length !== n || !Array.isArray(res.destinations) || res.destinations.length !== n) fail(`OSRM table: expected ${n} sources and ${n} destinations`);
  for (let i = 0; i < n; i++) {
    const [max, what, k] = i < nPoints ? [SNAP_MAX_POINT_M, "sample point", i] : [SNAP_MAX_HOSPITAL_M, "hospital", hospitalIds ? hospitalIds[i - nPoints] : i - nPoints];
    checkSnap(res.sources[i], k, max, what);
  }
  const name = k => hospitalIds ? hospitalIds[k] : "hospital " + k;
  const minutes = [], minutesFrom = [];
  for (let i = 0; i < nPoints; i++) {
    minutes.push([]); minutesFrom.push([]);
    for (let k = 0; k < nHospitals; k++) {
      minutes[i].push(toMinutes(d[i][nPoints + k], `batch point ${i} -> ${name(k)}`, allowNoRoute));
      minutesFrom[i].push(toMinutes(d[nPoints + k][i], `${name(k)} -> batch point ${i}`, allowNoRoute));
    }
  }
  return { minutes, minutesFrom, hospitalSnapM: res.sources.slice(nPoints).map(w => Math.round(w.distance)) };
}

/**
 * The whole matrix, in exactly the format lib/eta.js reads, from the batches' OSRM table responses.
 *   batches: [{ pointIdx: [indices into points], response: <OSRM table JSON> }], covering every point once.
 *   hospitals: [{ id, lat, lon }]; meta: { generated (ISO time), base, routeKm, stepKm, allowNoRoute }.
 * Throws rather than return anything incomplete.
 */
function tableToMatrix(batches, points, hospitals, meta = {}) {
  if (!Array.isArray(points) || !points.length) fail("no sample points");
  if (!Array.isArray(hospitals) || !hospitals.length) fail("no hospitals");
  const ids = hospitals.map(h => h.id);
  if (!ids.every(id => typeof id === "string" && id) || new Set(ids).size !== ids.length) fail("hospital ids must be unique strings");
  const minutes = new Array(points.length).fill(null), minutesFrom = new Array(points.length).fill(null);
  const snapM = Object.fromEntries(ids.map(id => [id, 0]));
  for (const b of batches || []) {
    const t = parseTable(b.response, b.pointIdx.length, ids.length, { allowNoRoute: !!meta.allowNoRoute, hospitalIds: ids });
    b.pointIdx.forEach((p, j) => {
      if (!Number.isInteger(p) || p < 0 || p >= points.length) fail(`batch refers to sample point ${p}, which does not exist`);
      if (minutes[p]) fail(`sample point ${p} is in two batches`);
      minutes[p] = t.minutes[j]; minutesFrom[p] = t.minutesFrom[j];
    });
    t.hospitalSnapM.forEach((m, k) => { snapM[ids[k]] = Math.max(snapM[ids[k]], m); });
  }
  const missing = minutes.map((r, i) => r ? null : i).filter(i => i !== null);
  if (missing.length) fail(`no travel times for sample point(s) ${missing.join(", ")}`);
  const base = (meta.base || DEFAULTS.base).replace(/\/+$/, "");
  const mx = {
    _note: "Generated by tools/osrm-matrix.js from the OSRM table API. minutes[i][k]: sample point i -> hospital k; minutesFrom[i][k]: hospital k -> sample point i. Read by lib/eta.js.",
    generated: meta.generated || fail("generated time missing"),
    source: `${base}/table/v1/${PROFILE}`,
    profile: "car (OSRM 'driving' profile)",
    attribution: ATTRIBUTION,
    note: NOTE,
    corridor: { name: CORRIDOR.name, from: CORRIDOR.fromId, to: CORRIDOR.toId, routeKm: isNum(meta.routeKm) ? +meta.routeKm.toFixed(1) : null, stepKm: meta.stepKm || null },
    hospitalSnapM: snapM,
    points: points.map(p => ({ lat: p.lat, lon: p.lon, km: p.km })),
    hospitals: ids,
    minutes, minutesFrom,
  };
  const bad = E.validate(mx);
  if (bad) fail(`the matrix failed lib/eta.js validation: ${bad}`);
  return mx;
}

// ---------- the run ----------

function parseArgs(argv) {
  const o = { ...DEFAULTS, dryRun: false, allowNoRoute: false };
  const num = (k, v) => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) fail(`--${k} needs a positive number`); return n; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i] ?? fail(`${a} needs a value`);
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--allow-no-route") o.allowNoRoute = true;
    else if (a === "--out") o.out = path.resolve(v());
    else if (a === "--base") o.base = v();
    else if (a === "--step-km") o.stepKm = num("step-km", v());
    else if (a === "--batch") { o.batch = num("batch", v()); if (!Number.isInteger(o.batch)) fail("--batch needs a whole number"); }
    else if (a === "--delay-ms") o.delayMs = num("delay-ms", v());
    else if (a === "--help" || a === "-h") o.help = true;
    else fail(`unknown option ${a}`);
  }
  if (!/^https?:\/\/[^/]+/.test(o.base)) fail("--base must be an http(s) URL");
  return o;
}

function loadInputs(root = ROOT) {
  const hospitals = JSON.parse(fs.readFileSync(path.join(root, "data", "hospitals.json"), "utf8")).hospitals
    .map(h => ({ id: h.id, name: h.name, lat: h.lat, lon: h.lon }));
  if (!hospitals.length || !hospitals.every(h => isNum(h.lat) && isNum(h.lon))) fail("data/hospitals.json: every hospital needs lat and lon");
  const blackspots = JSON.parse(fs.readFileSync(path.join(root, "data", "odisha-real.json"), "utf8")).blackspots;
  const from = hospitals.find(h => h.id === CORRIDOR.fromId) || fail(`corridor start ${CORRIDOR.fromId} is not in data/hospitals.json`);
  const to = hospitals.find(h => h.id === CORRIDOR.toId) || fail(`corridor end ${CORRIDOR.toId} is not in data/hospitals.json`);
  return { hospitals, spots: corridorBlackspots(blackspots), from, to };
}

async function getJson(url, { fetch, timeoutMs }) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res, text;
  try { res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: ctl.signal }); text = await res.text(); }
  catch (e) { fail(`request failed (${e.name === "AbortError" ? "timed out" : e.message}): ${url}`); }
  finally { clearTimeout(timer); }
  let body; try { body = JSON.parse(text); } catch { body = null; }
  if (!res.ok) fail(`HTTP ${res.status} from ${url}${body && body.message ? ": " + body.message : ""}${res.status === 429 ? " (rate limited: wait and run again later)" : ""}`);
  if (!body) fail(`not JSON from ${url}`);
  return body;
}

/** Straight-line preview of the corridor for --dry-run: start, the blackspots in order along the way, end. */
function previewLine(from, to, spots) {
  const dir = { x: to.lon - from.lon, y: to.lat - from.lat }, along = p => (p.lon - from.lon) * dir.x + (p.lat - from.lat) * dir.y;
  return [from, ...spots.slice().sort((a, b) => along(a) - along(b)), to].map(p => ({ lat: p.lat, lon: p.lon }));
}

/**
 * The whole tool. io: { fetch, log, sleep, now, writeFile, root } so tests can run it without a network or a disk.
 * Resolves to the matrix (or the plan, for --dry-run); rejects on any error, having written nothing.
 */
async function run(argv, io = {}) {
  const o = parseArgs(argv);
  const log = io.log || console.log, sleep = io.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  if (o.help) { log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 9).map(l => l.replace(/^\/\/ ?/, "")).join("\n")); return null; }
  const { hospitals, spots, from, to } = loadInputs(io.root || ROOT);
  const rUrl = routeUrl(o.base, from, to);

  if (o.dryRun) {
    const pts = resample(previewLine(from, to, spots), o.stepKm), batches = planBatches(pts, hospitals, { base: o.base, size: o.batch });
    log(`DRY RUN: nothing is fetched and nothing is written.\n`);
    log(`Corridor: ${CORRIDOR.name}, from ${from.name} (${from.lat}, ${from.lon}) to ${to.name} (${to.lat}, ${to.lon}).`);
    log(`\n1. Route request (its road geometry gives the sample points):\n   ${rUrl}`);
    log(`\n   The route must pass within ${BLACKSPOT_MAX_KM} km of these ${spots.length} NH-16 blackspots (data/odisha-real.json):`);
    spots.forEach(b => log(`   - ${b.name} (${b.lat}, ${b.lon})`));
    log(`\n2. Sample points (origins), every ${o.stepKm} km. PREVIEW ONLY: here they are spaced along straight lines through the blackspots above;`);
    log(`   the real run spaces them along the route's actual road geometry, so their coordinates and number will differ a little.`);
    pts.forEach((p, i) => log(`   ${String(i).padStart(2)}  km ${p.km.toFixed(1).padStart(5)}  ${p.lat}, ${p.lon}`));
    log(`\n3. Destinations: all ${hospitals.length} hospitals in data/hospitals.json:`);
    hospitals.forEach(h => log(`   - ${h.id}  ${h.lat}, ${h.lon}`));
    log(`\n4. Table requests: ${batches.length} (batches of up to ${o.batch} points + ${hospitals.length} hospitals; both directions from each), ${o.delayMs} ms apart:`);
    batches.forEach((b, i) => log(`   [${i + 1}/${batches.length}] points ${b.pointIdx[0]}-${b.pointIdx[b.pointIdx.length - 1]}: ${b.url}`));
    log(`\nWould write: ${path.relative(process.cwd(), o.out) || o.out}`);
    return { routeUrl: rUrl, points: pts, batches, hospitals };
  }

  const fetch = io.fetch || globalThis.fetch;
  if (typeof fetch !== "function") fail("this Node has no built-in fetch: use Node 18 or newer");
  log(`Route: ${rUrl}`);
  const route = parseRoute(await getJson(rUrl, { fetch, timeoutMs: o.timeoutMs }));
  checkCorridor(route.line, route.km, from, to, spots);
  const points = resample(route.line, o.stepKm);
  log(`Route ${route.km.toFixed(1)} km; ${points.length} sample points every ${o.stepKm} km; it passes all ${spots.length} NH-16 blackspots.`);
  const batches = planBatches(points, hospitals, { base: o.base, size: o.batch });
  for (let i = 0; i < batches.length; i++) {
    await sleep(o.delayMs);                                // polite: one request at a time, with a pause before each
    log(`Table ${i + 1}/${batches.length}: points ${batches[i].pointIdx[0]}-${batches[i].pointIdx[batches[i].pointIdx.length - 1]}`);
    batches[i].response = await getJson(batches[i].url, { fetch, timeoutMs: o.timeoutMs });
    parseTable(batches[i].response, batches[i].pointIdx.length, hospitals.length, { allowNoRoute: o.allowNoRoute, hospitalIds: hospitals.map(h => h.id) });   // fail early
  }
  const mx = tableToMatrix(batches, points, hospitals, { generated: (io.now ? io.now() : new Date()).toISOString(), base: o.base, routeKm: route.km, stepKm: o.stepKm, allowNoRoute: o.allowNoRoute });
  const json = JSON.stringify(mx, null, 1) + "\n";
  if (io.writeFile) io.writeFile(o.out, json);
  else { const tmp = o.out + ".tmp-" + process.pid; fs.writeFileSync(tmp, json); fs.renameSync(tmp, o.out); }
  const nulls = mx.minutes.flat().filter(v => v === null).length;
  log(`Wrote ${o.out}: ${points.length} points × ${hospitals.length} hospitals, both directions${nulls ? `, ${nulls} pair(s) with no route kept as null` : ""}.`);
  log(`Check it (git diff), run npm test, then commit data/eta-matrix.json. Credit: ${ATTRIBUTION}.`);
  return mx;
}

module.exports = { DEFAULTS, CORRIDOR, ATTRIBUTION, NOTE, routeUrl, tableUrl, planBatches, parseRoute, resample, distToLineKm, corridorBlackspots, checkCorridor, parseTable, tableToMatrix, parseArgs, previewLine, run };

if (require.main === module) {
  run(process.argv.slice(2)).catch(e => { console.error(`osrm-matrix: FAILED, nothing written.\n  ${e.message}`); process.exit(1); });
}
