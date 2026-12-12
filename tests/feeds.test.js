const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto"), fs = require("fs"), os = require("os"), path = require("path");
const { createCore } = require("../lib/core.js");
const F = require("../lib/feeds.js"), B = require("../lib/bump.js");
const hospitals = require("../data/hospitals.json").hospitals;

const T0 = Date.parse("2026-12-10T06:00:00Z");
function make() {
  const clock = { t: T0 }, db = {};
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t });
  return { core, clock, db };
}
let devN = 0;
const bump = (core, at, extra = {}, client = null) => core.handle("POST", "/api/hazards", {}, { lat: at[0], lon: at[1], kind: "pothole", severity: "high", peakG: 2.6, speedKmh: 38,
  mode: "motion", source: "phone", deviceId: "dev-feed" + String(++devN).padStart(4, "0"), ...extra }, client).json;
const confirm = (core, at, extra = {}, n = 3) => { let r; for (let i = 0; i < n; i++) r = bump(core, at, extra); return r.cluster; };
const status = (core, id, to, extra = {}) => core.handle("POST", `/api/hazards/clusters/${id}/status`, {}, { status: to, ...extra });
const get = (core, p, q = {}, client = null) => core.handle("GET", p, q, {}, client);
const cifs = (core, q) => JSON.parse(get(core, "/api/feeds/waze-cifs.json", q).text);

// A strict little XML reader: one root, balanced tags, quoted attributes, and every & an entity. Throws if not well-formed.
function parseXml(src) {
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  const unesc = s => { if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(s)) throw new Error("bare & in " + JSON.stringify(s.slice(0, 60))); return s.replace(/&(\w+);/g, (_, e) => ENT[e]); };
  let s = src.replace(/^\uFEFF?<\?xml[^?]*\?>\s*/, "");
  if (/<\?|<!DOCTYPE/i.test(s)) throw new Error("unexpected declaration");
  const root = { children: [] }, stack = [root];
  for (const tok of s.match(/<!--[\s\S]*?-->|<[^>]*>|[^<]+/g) || []) {
    if (tok.startsWith("<!--")) continue;
    if (!tok.startsWith("<")) { const t = unesc(tok); if (t.trim() && stack.length === 1) throw new Error("text outside the root"); stack.at(-1).text = (stack.at(-1).text || "") + t; continue; }
    let m;
    if ((m = /^<\/([A-Za-z_][\w.:-]*)\s*>$/.exec(tok))) { const top = stack.pop(); if (!top || top.name !== m[1]) throw new Error(`</${m[1]}> closes <${top && top.name}>`); continue; }
    m = /^<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*="[^"<]*")*)\s*(\/?)>$/.exec(tok);
    if (!m) throw new Error("bad tag " + tok.slice(0, 80));
    const attrs = {};
    for (const [, k, v] of m[2].matchAll(/([A-Za-z_][\w.:-]*)="([^"]*)"/g)) { if (k in attrs) throw new Error("duplicate attribute " + k); attrs[k] = unesc(v); }
    const el = { name: m[1], attrs, children: [] };
    if (stack.length === 1 && root.children.length) throw new Error("second root element");
    stack.at(-1).children.push(el);
    if (!m[3]) stack.push(el);
  }
  if (stack.length !== 1 || root.children.length !== 1) throw new Error("unclosed element " + (stack.at(-1).name || ""));
  return root.children[0];
}
const all = (el, name) => el.children.flatMap(c => (c.name === name ? [c] : []).concat(all(c, name)));
const child = (el, name) => el.children.find(c => c.name === name);
const text = el => (el ? el.text || "" : "");

test("feeds: only confirmed, still-open hazards; reported-only and closed ones are left out", () => {
  const { core } = make();
  const confirmed = confirm(core, [20.30, 85.84]);
  const single = bump(core, [20.31, 85.85]).cluster;                       // one reporter: reported only
  const rejected = confirm(core, [20.32, 85.86]); status(core, rejected.id, "rejected", { note: "Duplicate of another report" });
  const claimed = confirm(core, [20.33, 85.87]); status(core, claimed.id, "sent"); status(core, claimed.id, "fixed_claimed");
  const fixed = confirm(core, [20.34, 85.88]);
  for (let i = 0; i < 5; i++) core.handle("POST", "/api/hazards/passes", {}, { deviceId: "dev-pass" + i + "xx", points: [{ lat: 20.3398, lon: 85.88, speedKmh: 30 }, { lat: 20.3402, lon: 85.88, speedKmh: 30 }] });
  assert.equal(core.hazards.view(fixed.id).status, "verified_fixed");
  const authority = bump(core, [20.35, 85.89]).cluster; status(core, authority.id, "sent");   // taken up by the road authority
  const ids = cifs(core).incidents.map(i => i.id).sort();
  assert.deepEqual(ids, ["RR-" + authority.id, "RR-" + claimed.id, "RR-" + confirmed.id].sort());
  assert.ok(!ids.includes("RR-" + single.id) && !ids.includes("RR-" + rejected.id) && !ids.includes("RR-" + fixed.id));
  const g = parseXml(get(core, "/api/feeds/hazards.gpx").text);
  assert.equal(all(g, "wpt").length, 3);
  assert.match(all(g, "desc").map(text).join(" "), /repair claimed, not yet verified by riders/);
  const s = get(core, "/api/feeds").json;
  assert.equal(s.hazards, 3); assert.equal(s.notInFeeds, 3); assert.equal(s.demoExcluded, 0);
});

test("feeds: demo (synthetic) hazards are excluded by default and clearly marked when asked for", () => {
  const { core } = make();
  confirm(core, [20.30, 85.84]);
  const demo = confirm(core, [20.31, 85.85], { demo: true });
  assert.equal(cifs(core).incidents.length, 1);
  assert.equal(get(core, "/api/feeds").json.demoExcluded, 1);
  const withDemo = cifs(core, { includeSynthetic: "1" }).incidents;
  assert.equal(withDemo.length, 2);
  const d = withDemo.find(i => i.id === "DEMO-" + demo.id);
  assert.ok(d, "demo incident has a DEMO- id"); assert.match(d.description, /^DEMO /);
  const g = parseXml(get(core, "/api/feeds/hazards.gpx", { includeSynthetic: "true" }).text);
  const w = all(g, "wpt").find(x => /DEMO/.test(text(child(x, "name"))));
  assert.ok(w); assert.match(text(child(w, "desc")), /Computer-generated demo data, not a real hazard/);
  const k = parseXml(get(core, "/api/feeds/hazards.kml", { includeSynthetic: "1" }).text);
  const pm = all(k, "Placemark").find(p => p.attrs.id === demo.id);
  assert.equal(text(all(pm, "Data").find(x => x.attrs.name === "synthetic").children[0]), "true");
});

test("feeds: Waze CIFS JSON has the spec's shape, required fields, types and time format", () => {
  const { core } = make();
  confirm(core, [20.30, 85.84], { heading: 90 });                               // felt going east only
  confirm(core, [20.31, 85.85], { kind: "debris", mode: "manual", source: "person" });
  confirm(core, [20.32, 85.86], { kind: "waterlogging", mode: "manual" });
  confirm(core, [20.33, 85.87], { kind: "open_manhole", mode: "manual" });
  const sb = confirm(core, [20.34, 85.88], { kind: "speed_breaker" });
  const c = confirm(core, [20.35, 85.89]); status(core, c.id, "sent", { road: "NH-16 service road" });
  const r = get(core, "/api/feeds/waze-cifs.json");
  assert.equal(r.status, 200); assert.match(r.type, /^application\/json/);
  const feed = JSON.parse(r.text);
  assert.deepEqual(Object.keys(feed), ["incidents"], "the root holds only the incidents array");
  const SUB = { HAZARD: Object.values(F.CIFS_SUBTYPE) };
  const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/;
  assert.equal(feed.incidents.length, 5, "speed breakers are not Waze incidents");
  assert.ok(!feed.incidents.some(i => i.id.endsWith(sb.id)));
  assert.equal(new Set(feed.incidents.map(i => i.id)).size, 5, "ids are unique");
  for (const i of feed.incidents) {
    for (const k of ["id", "type", "polyline", "street", "starttime"]) assert.ok(k in i, "required: " + k);
    assert.equal(i.type, "HAZARD"); assert.ok(SUB.HAZARD.includes(i.subtype), i.subtype);
    assert.ok(i.subtype.startsWith("HAZARD_"), "subtype matches the type");
    assert.match(i.polyline, /^-?\d+(\.\d+)? -?\d+(\.\d+)?( -?\d+(\.\d+)? -?\d+(\.\d+)?)*$/);
    assert.ok(["BOTH_DIRECTIONS", "ONE_DIRECTION"].includes(i.direction));
    if (i.polyline.split(" ").length === 2) assert.equal(i.direction, "BOTH_DIRECTIONS", "a single point needs a direction and cannot be one-way");
    for (const k of ["starttime", "endtime", "creationtime", "updatetime"]) assert.match(i[k], TIME, k);
    assert.ok(i.starttime.endsWith("+05:30"), "local (IST) time with offset");
    assert.ok(Date.parse(i.endtime) > Date.parse(i.starttime));
    assert.ok(i.description.length <= 40, "description under 40 characters: " + i.description);
  }
  const ph = feed.incidents.find(i => i.subtype === "HAZARD_ON_ROAD_POT_HOLE" && i.direction === "ONE_DIRECTION");
  assert.ok(ph, "a pothole felt only going east is one-directional");
  const [lat0, lon0, lat1, lon1] = ph.polyline.split(" ").map(Number);
  assert.ok(lon1 > lon0 && Math.abs(lat1 - lat0) < 1e-6, "polyline runs in the direction of traffic (east)");
  assert.equal(feed.incidents.find(i => i.id === "RR-" + c.id).street, "NH-16 service road");
  assert.deepEqual(feed.incidents.map(i => i.subtype).sort(), ["HAZARD_ON_ROAD", "HAZARD_ON_ROAD_OBJECT", "HAZARD_ON_ROAD_POT_HOLE", "HAZARD_ON_ROAD_POT_HOLE", "HAZARD_WEATHER_FLOOD"]);
  // endtime: a rolling week, in whole days
  assert.equal(feed.incidents[0].endtime, "2026-12-17T23:59:59+05:30");
});

test("feeds: GPX and KML are well-formed XML and escape text", () => {
  const { core } = make();
  const c = confirm(core, [20.30, 85.84]);
  status(core, c.id, "sent", { road: `Old <Road> & "Cuttack" 'Link'` });
  const gpx = get(core, "/api/feeds/hazards.gpx", { base: "https://example.org/rr" });
  assert.match(gpx.type, /^application\/gpx\+xml/); assert.match(gpx.headers["Content-Disposition"], /filename=raksharide-hazards\.gpx/);
  assert.ok(!gpx.text.includes("<Road>"), "raw markup never reaches the file");
  const g = parseXml(gpx.text);
  assert.equal(g.name, "gpx"); assert.equal(g.attrs.version, "1.1"); assert.equal(g.attrs.xmlns, "http://www.topografix.com/GPX/1/1");
  const [w] = all(g, "wpt");
  assert.equal(+w.attrs.lat, c.lat); assert.equal(+w.attrs.lon, c.lon);
  assert.match(text(child(w, "desc")), /Road: Old <Road> & "Cuttack" 'Link'\./, "round-trips after unescaping");
  assert.equal(text(child(w, "sym")), "Danger Area"); assert.equal(text(child(w, "type")), "Pothole");
  // GPX 1.1 puts wpt children in a fixed order
  const order = ["ele", "time", "name", "cmt", "desc", "src", "link", "sym", "type", "extensions"], seen = w.children.map(x => order.indexOf(x.name));
  assert.ok(seen.every((v, i) => v >= 0 && (i === 0 || v > seen[i - 1])), "wpt children in schema order: " + w.children.map(x => x.name));
  assert.equal(text(child(child(g, "metadata"), "link") && child(child(child(g, "metadata"), "link"), "text")), "RakshaRide navigation add-on");
  const kml = get(core, "/api/feeds/hazards.kml");
  assert.match(kml.type, /^application\/vnd\.google-earth\.kml\+xml/);
  const k = parseXml(kml.text);
  assert.equal(k.name, "kml"); assert.equal(k.attrs.xmlns, "http://www.opengis.net/kml/2.2");
  const pm = all(k, "Placemark")[0];
  assert.equal(text(child(pm, "styleUrl")), "#sev-high");
  assert.ok(all(k, "Style").some(s => s.attrs.id === "sev-high"));
  assert.equal(text(all(pm, "coordinates")[0]), `${c.lon},${c.lat},0`, "KML is lon,lat");
  assert.match(text(child(pm, "description")), /Old <Road> & "Cuttack"/);
});

test("feeds: a rough stretch felt by a phone becomes a line (KML, Waze polyline)", () => {
  const { core } = make();
  const ext = { kind: "rough_patch", severity: "medium", startLat: 20.3197, startLon: 85.86, endLat: 20.3203, endLon: 85.86, heading: 0 };
  const c = confirm(core, [20.32, 85.86], ext);
  const v = core.hazards.view(c.id);
  assert.deepEqual(v.extent, [[20.3197, 85.86], [20.3203, 85.86]]); assert.equal(v.extentM, 66); assert.equal(v.heading, 0);
  const k = parseXml(get(core, "/api/feeds/hazards.kml").text);
  assert.equal(text(all(all(k, "LineString")[0], "coordinates")[0]), "85.86,20.3197,0 85.86,20.3203,0");
  const i = cifs(core).incidents[0];
  assert.equal(i.polyline, "20.3197 85.86 20.3203 85.86"); assert.equal(i.direction, "ONE_DIRECTION");
  assert.match(get(core, "/api/feeds/hazards.gpx").text, /About 66 m of rough road/);
  // an implausible stretch (2 km away from the report) is ignored, not stored
  const far = bump(core, [20.40, 85.90], { kind: "rough_patch", startLat: 20.5, startLon: 85.9, endLat: 20.5005, endLon: 85.9 });
  assert.equal(far.extent, undefined); assert.equal(core.hazards.view(far.cluster.id).extent, null);
  // the bump detector's report body carries the stretch
  const body = B.toReport({ kind: "rough_patch", severity: "low", peakG: 1.2, speedKmh: 30, lat: 20.32, lon: 85.86, t: 1, startLat: 20.3197, startLon: 85.86, endLat: 20.3203, endLon: 85.86, lengthM: 66 });
  assert.equal(body.startLat, 20.3197); assert.equal(body.endLon, 85.86); assert.equal(body.lengthM, 66);
  assert.equal(B.toReport({ kind: "pothole", lat: 1, lon: 1, t: 1 }).startLat, undefined);
});

test("feeds: bbox and since filters; bad values are refused", () => {
  const { core, clock } = make();
  const a = confirm(core, [20.30, 85.84]);
  clock.t += 3 * 86400e3;
  const b = confirm(core, [20.40, 85.95]);
  assert.deepEqual(cifs(core, { bbox: "85.80,20.25,85.90,20.35" }).incidents.map(i => i.id), ["RR-" + a.id]);
  assert.deepEqual(cifs(core, { since: new Date(T0 + 86400e3).toISOString() }).incidents.map(i => i.id), ["RR-" + b.id]);
  assert.deepEqual(cifs(core, { since: String(T0 + 86400e3) }).incidents.map(i => i.id), ["RR-" + b.id], "epoch ms");
  status(core, a.id, "sent");   // a status change makes it new again for an incremental reader
  assert.equal(cifs(core, { since: new Date(T0 + 86400e3).toISOString() }).incidents.length, 2);
  assert.equal(get(core, "/api/feeds/hazards.gpx", { bbox: "1,2,3" }).status, 400);
  assert.equal(get(core, "/api/feeds/hazards.kml", { bbox: "86,20,85,21" }).status, 400, "min > max");
  assert.equal(get(core, "/api/feeds/waze-cifs.json", { since: "last tuesday" }).status, 400);
  assert.equal(get(core, "/api/feeds/nope.txt").status, 404);
  assert.equal(get(core, "/api/feeds", { bbox: "85.80,20.25,85.90,20.35" }).json.hazards, 1);
});

test("feeds: an empty feed is still valid in every format", () => {
  const { core } = make();
  assert.deepEqual(cifs(core), { incidents: [] });
  const g = parseXml(get(core, "/api/feeds/hazards.gpx").text);
  assert.equal(all(g, "wpt").length, 0); assert.ok(child(g, "metadata"));
  const k = parseXml(get(core, "/api/feeds/hazards.kml").text);
  assert.equal(all(k, "Placemark").length, 0);
  const o = JSON.parse(get(core, "/api/feeds/osm-notes.json").text);
  assert.deepEqual(o.suggestions, []); assert.match(o.about, /Nothing here is posted to OpenStreetMap automatically/);
  const s = get(core, "/api/feeds").json;
  assert.equal(s.hazards, 0); assert.equal(s.feeds.length, 4);
  assert.equal(get(core, "/api/feeds/hazards.gpx").headers["Last-Modified"], undefined);
});

test("feeds: OpenStreetMap review queue lists only speed breakers with enough riders, never posts", () => {
  const { core } = make();
  confirm(core, [20.30, 85.84]);                                                    // a pothole: never an OSM suggestion
  const sb = confirm(core, [20.31, 85.85], { kind: "speed_breaker" }, 4);
  const few = bump(core, [20.32, 85.86], { kind: "speed_breaker" }).cluster; bump(core, [20.32, 85.86], { kind: "speed_breaker" });
  status(core, few.id, "confirmed");                                                // confirmed by the desk, but only 2 riders
  const demo = confirm(core, [20.33, 85.87], { kind: "speed_breaker", demo: true });
  let o = JSON.parse(get(core, "/api/feeds/osm-notes.json").text);
  assert.deepEqual(o.suggestions.map(s => s.id), [sb.id]);
  const s = o.suggestions[0];
  assert.equal(s.reporters, 4); assert.equal(s.suggestedTag, "traffic_calming=hump");
  assert.deepEqual(s.alternatives, ["traffic_calming=bump", "traffic_calming=table"]);
  assert.equal(s.openNoteUrl, `https://www.openstreetmap.org/note/new#map=19/${sb.lat}/${sb.lon}`);
  assert.match(s.viewUrl, /^https:\/\/www\.openstreetmap\.org\/\?mlat=/);
  assert.equal(JSON.parse(get(core, "/api/feeds/osm-notes.json", { includeSynthetic: "1" }).text).suggestions.length, 2);
  o = JSON.parse(get(core, "/api/feeds/osm-notes.json", { includeSynthetic: "1" }).text);
  const d = o.suggestions.find(x => x.id === demo.id);
  assert.equal(d.doNotSubmit, true); assert.equal(d.openNoteUrl, null); assert.match(d.draftNote, /^DEMO DATA/);
});

test("feeds: ETag and Last-Modified are stable for the same data; reads are rate limited", () => {
  const { core, clock } = make();
  const c = confirm(core, [20.30, 85.84]);
  const r1 = get(core, "/api/feeds/hazards.gpx"); clock.t += 60e3;
  const r2 = get(core, "/api/feeds/hazards.gpx");
  assert.equal(r1.headers.ETag, r2.headers.ETag, "same data, same ETag"); assert.equal(r1.text, r2.text);
  assert.equal(r1.headers["Last-Modified"], new Date(T0).toUTCString());
  status(core, c.id, "sent");
  const r3 = get(core, "/api/feeds/hazards.gpx");
  assert.notEqual(r3.headers.ETag, r1.headers.ETag); assert.equal(r3.headers["Last-Modified"], new Date(clock.t).toUTCString());
  status(core, c.id, "rejected", { note: "Duplicate of another report" });
  const r4 = get(core, "/api/feeds/hazards.gpx");
  assert.ok(Date.parse(r4.headers["Last-Modified"]) >= Date.parse(r3.headers["Last-Modified"]), "a hazard leaving the feed is a change too");
  const codes = []; for (let i = 0; i < 125; i++) codes.push(get(core, "/api/feeds/hazards.kml", {}, "198.51.100.7").status);
  assert.equal(codes.filter(x => x === 200).length, 120); assert.equal(codes.at(-1), 429);
  assert.equal(get(core, "/api/feeds/hazards.kml", {}, "198.51.100.8").status, 200, "another client is unaffected");
});

test("feeds over HTTP: content types, download names, 304 Not Modified", async () => {
  process.env.GHC_STORE = path.join(os.tmpdir(), `feeds-test-${process.pid}.json`);
  const { createServer } = require("../server/server.js");
  const srv = createServer().listen(0), base = `http://127.0.0.1:${srv.address().port}`;
  try {
    for (let i = 0; i < 3; i++) await fetch(base + "/api/hazards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.2702, lon: 85.8105, kind: "pothole", severity: "high", peakG: 2.6, speedKmh: 38, mode: "motion", source: "phone", deviceId: "dev-http" + i + "xx" }) });
    const r = await fetch(base + "/api/feeds/hazards.kml");
    assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /kml/); assert.match(r.headers.get("content-disposition"), /raksharide-hazards\.kml/);
    const etag = r.headers.get("etag"), lm = r.headers.get("last-modified");
    assert.ok(etag && lm); parseXml(await r.text());
    const again = await fetch(base + "/api/feeds/hazards.kml", { headers: { "If-None-Match": etag } });
    assert.equal(again.status, 304); assert.equal(again.headers.get("etag"), etag); assert.equal(await again.text(), "");
    assert.equal((await fetch(base + "/api/feeds/hazards.kml", { headers: { "If-Modified-Since": lm } })).status, 304);
    assert.equal((await fetch(base + "/api/feeds/hazards.kml", { headers: { "If-None-Match": '"other"' } })).status, 200);
    const w = await fetch(base + "/api/feeds/waze-cifs.json");
    assert.equal(w.status, 200); assert.equal((await w.json()).incidents.length, 1);
    const s = await (await fetch(base + "/api/feeds?base=" + encodeURIComponent(base + "/"))).json();
    assert.deepEqual(s.feeds, ["waze-cifs.json", "hazards.gpx", "hazards.kml", "osm-notes.json"].map(f => base + "/api/feeds/" + f));
  } finally { srv.close(); fs.rmSync(process.env.GHC_STORE, { force: true }); }
});
