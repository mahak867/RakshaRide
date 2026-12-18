// tools/osrm-matrix.js, without a network: every OSRM response here is a HAND-MADE FAKE (a test fixture with made-up
// seconds), never real OSRM output, and nothing here may be copied into data/eta-matrix.json.
const test = require("node:test"), assert = require("node:assert"), path = require("path"), fs = require("fs"), os = require("os");
const { execFileSync } = require("child_process");
const M = require("../tools/osrm-matrix.js"), E = require("../lib/eta.js"), T = require("../lib/triage.js");
const hospitals = require("../data/hospitals.json").hospitals.map(h => ({ id: h.id, name: h.name, lat: h.lat, lon: h.lon }));
const blackspots = require("../data/odisha-real.json").blackspots;
const TOOL = path.join(__dirname, "..", "tools", "osrm-matrix.js");

// FAKE OSRM table response: 2 sample points then 2 hospitals, all to all, durations in seconds (made up).
const FAKE_TABLE = {
  _fixture: "made-up numbers for tests/osrm-matrix.test.js; not OSRM output",
  code: "Ok",
  durations: [
    [0, 300, 600, 1200],      // point 0 -> point 0, point 1, hospital A, hospital B
    [300, 0, 900, 60],        // point 1 -> ...
    [660, 960, 0, 1500],      // hospital A -> point 0, point 1, ...
    [1230, 90, 1500, 0],      // hospital B -> ...
  ],
  sources: [{ distance: 3 }, { distance: 12 }, { distance: 250 }, { distance: 40 }],
  destinations: [{ distance: 3 }, { distance: 12 }, { distance: 250 }, { distance: 40 }],
};
const clone = o => JSON.parse(JSON.stringify(o));

test("osrm-matrix: one table response becomes minutes (point -> hospital) and minutesFrom (hospital -> point)", () => {
  const t = M.parseTable(FAKE_TABLE, 2, 2, { hospitalIds: ["a", "b"] });
  assert.deepEqual(t.minutes, [[10, 20], [15, 1]]);
  assert.deepEqual(t.minutesFrom, [[11, 20.5], [16, 1.5]]);
  assert.deepEqual(t.hospitalSnapM, [250, 40]);
});

test("osrm-matrix: any error, missing value or far snap is refused, never written as a number", () => {
  const bad = (edit, re, opts) => { const r = clone(FAKE_TABLE); edit(r); assert.throws(() => M.parseTable(r, 2, 2, opts), re); };
  bad(r => { r.code = "TooBig"; r.message = "Too many table coordinates"; }, /code TooBig: Too many/);
  bad(r => { r.durations.pop(); }, /4 × 4/);
  bad(r => { r.durations[0][2] = undefined; }, /missing or non-numeric duration for batch point 0 -> hospital 0/);
  bad(r => { r.durations[3][1] = "90"; }, /non-numeric duration for hospital 1 -> batch point 1/);
  bad(r => { r.durations[1][3] = -5; }, /negative/);
  bad(r => { r.durations[1][2] = 999999; }, /implausible/);
  bad(r => { r.durations[0][3] = null; }, /no route for batch point 0 -> hospital 1 \(use --allow-no-route/);
  bad(r => { r.sources[1].distance = 400; }, /sample point 1 snapped 400 m/);
  bad(r => { r.sources[2].distance = 5000; }, /hospital a snapped 5000 m/, { hospitalIds: ["a", "b"] });
  bad(r => { delete r.sources[0].distance; }, /no snap distance/);
  bad(r => { r.destinations = []; }, /expected 4 sources and 4 destinations/);
  assert.throws(() => M.parseTable(null, 2, 2), /empty response/);
  // with --allow-no-route a pair OSRM could not route stays null (lib/eta.js then uses the estimate for it)
  const r = clone(FAKE_TABLE); r.durations[0][3] = null;
  assert.equal(M.parseTable(r, 2, 2, { allowNoRoute: true }).minutes[0][1], null);
});

test("osrm-matrix: batches assemble into exactly the format lib/eta.js reads, with source and licence metadata", () => {
  const points = [{ lat: 20.3, lon: 85.86, km: 0 }, { lat: 20.29, lon: 85.84, km: 2 }];
  const hs = [{ id: "aiims-bhubaneswar", lat: 20.2311, lon: 85.7751 }, { id: "scb-cuttack", lat: 20.4739, lon: 85.8915 }];
  const mx = M.tableToMatrix([{ pointIdx: [0, 1], response: FAKE_TABLE }], points, hs, { generated: "2026-12-17T10:00:00.000Z", routeKm: 50.6, stepKm: 2 });
  assert.equal(E.validate(mx), null);
  assert.deepEqual(mx.hospitals, ["aiims-bhubaneswar", "scb-cuttack"]);
  assert.deepEqual(mx.minutes, [[10, 20], [15, 1]]); assert.deepEqual(mx.minutesFrom, [[11, 20.5], [16, 1.5]]);
  assert.equal(mx.source, "https://router.project-osrm.org/table/v1/driving");
  assert.equal(mx.attribution, "© OpenStreetMap contributors, ODbL");
  assert.match(mx.note, /No traffic; OSRM car profile, not an ambulance/);
  assert.match(mx.profile, /car/); assert.equal(mx.generated, "2026-12-17T10:00:00.000Z");
  assert.equal(mx.corridor.name, "NH-16 Cuttack–Khordha");
  // and lib/eta.js gives a road time from it
  const e = E.to(E.create(mx), points[0], hs[0]);
  assert.deepEqual([e.source, e.minutes], ["road", 10]);
  // two batches, in any order, fill the right rows
  const one = i => { const r = clone(FAKE_TABLE); r.durations = [[0, r.durations[i][2], r.durations[i][3]], [r.durations[2][i], 0, 1500], [r.durations[3][i], 1500, 0]]; r.sources = r.destinations = [r.sources[i], r.sources[2], r.sources[3]]; return r; };
  const split = M.tableToMatrix([{ pointIdx: [1], response: one(1) }, { pointIdx: [0], response: one(0) }], points, hs, { generated: "x" });
  assert.deepEqual(split.minutes, mx.minutes); assert.deepEqual(split.minutesFrom, mx.minutesFrom);
  // incomplete or inconsistent input writes nothing
  assert.throws(() => M.tableToMatrix([{ pointIdx: [0], response: one(0) }], points, hs, { generated: "x" }), /no travel times for sample point\(s\) 1/);
  assert.throws(() => M.tableToMatrix([{ pointIdx: [0], response: one(0) }, { pointIdx: [0], response: one(0) }], points, hs, { generated: "x" }), /in two batches/);
  assert.throws(() => M.tableToMatrix([{ pointIdx: [0, 1], response: FAKE_TABLE }], points, hs, {}), /generated time missing/);
});

test("osrm-matrix: sample points every 2 km along the road, batches and request URLs", () => {
  const line = [{ lat: 20, lon: 85 }, { lat: 20.1, lon: 85 }];              // ~11.1 km due north
  const pts = M.resample(line, 2);
  assert.deepEqual(pts.map(p => p.km), [0, 2, 4, 6, 8, 10, 11.12]);
  for (let i = 1; i < pts.length - 1; i++) assert.ok(Math.abs(T.haversineKm(pts[i - 1], pts[i]) - 2) < 0.01);
  assert.equal(M.resample(line, 11.5).length, 2);                          // start and end only
  const b = M.planBatches(pts, hospitals.slice(0, 2), { size: 3 });
  assert.deepEqual(b.map(x => x.pointIdx), [[0, 1, 2], [3, 4, 5], [6]]);
  assert.equal(b[2].url, `https://router.project-osrm.org/table/v1/driving/${pts[6].lon},${pts[6].lat};85.7751,20.2311;85.8915,20.4739?annotations=duration`);
  assert.match(M.routeUrl("http://localhost:5000/", hospitals[0], hospitals[1]), /^http:\/\/localhost:5000\/route\/v1\/driving\/85\.7751,20\.2311;85\.8915,20\.4739\?overview=full&geometries=geojson/);
  assert.throws(() => M.planBatches(pts, hospitals, { size: 0 }), /batch size/);
  assert.throws(() => M.parseArgs(["--step-km", "-1"]), /positive/);
  assert.throws(() => M.parseArgs(["--base", "router.project-osrm.org"]), /http/);
});

test("osrm-matrix: the route must follow the NH-16 corridor past the blackspots", () => {
  const spots = M.corridorBlackspots(blackspots);
  assert.equal(spots.length, 8);                                          // Acharya Vihar appears twice; Palasuni Chhak and Rasulgarh are skipped, see CHECK_SKIP
  assert.ok(spots.every(b => b.road === "NH-16"));
  const from = hospitals.find(h => h.id === "ashwini-cuttack"), to = hospitals.find(h => h.id === "dhh-khordha");
  const along = M.previewLine(from, to, spots);
  assert.doesNotThrow(() => M.checkCorridor(along, 52, from, to, spots));
  assert.throws(() => M.checkCorridor([from, to], 41, from, to, spots), /does not follow the NH-16 corridor: /);
  assert.throws(() => M.checkCorridor(along, 120, from, to, spots), /too much of a detour/);
  assert.throws(() => M.parseRoute({ code: "NoRoute", message: "Impossible route" }), /NoRoute: Impossible/);
  assert.throws(() => M.parseRoute({ code: "Ok", routes: [{ distance: 1, geometry: "encodedpolyline" }] }), /no LineString/);
});

// A FAKE OSRM server for the whole run: the route is the straight-line chain through the blackspots and the table
// durations are straight-line distance at a made-up 40 km/h. Only shape matters here, not the numbers.
function fakeFetch({ breakTable = -1, status = 200 } = {}) {
  const calls = [];
  const f = async url => {
    calls.push(url);
    const u = new URL(url), coords = u.pathname.split("/").pop().split(";").map(s => s.split(",").map(Number)).map(([lon, lat]) => ({ lat, lon }));
    let body;
    if (u.pathname.includes("/route/")) {
      const line = M.previewLine(coords[0], coords[1], M.corridorBlackspots(blackspots));
      let km = 0; for (let i = 1; i < line.length; i++) km += T.haversineKm(line[i - 1], line[i]);
      body = { code: "Ok", routes: [{ distance: km * 1000, duration: km * 90, geometry: { type: "LineString", coordinates: line.map(p => [p.lon, p.lat]) } }] };
    } else {
      const n = calls.filter(c => c.includes("/table/")).length - 1;
      body = { code: "Ok", durations: coords.map(a => coords.map(b => Math.round(T.haversineKm(a, b) / 40 * 3600))),
        sources: coords.map(() => ({ distance: 2 })), destinations: coords.map(() => ({ distance: 2 })) };
      if (n === breakTable) body.durations[0][body.durations.length - 1] = null;
    }
    return { ok: status === 200, status, text: async () => JSON.stringify(status === 200 ? body : { message: "slow down" }) };
  };
  f.calls = calls;
  return f;
}
const quiet = { log: () => {}, sleep: async () => {}, now: () => new Date("2026-12-17T10:00:00Z") };

test("osrm-matrix: a full run (fake server) writes one valid matrix; any failure writes nothing", async () => {
  const writes = [], fetch = fakeFetch();
  const mx = await M.run(["--out", "/nowhere/eta-matrix.json"], { ...quiet, fetch, writeFile: (f, s) => writes.push([f, s]) });
  assert.equal(writes.length, 1); assert.equal(writes[0][0], require("path").resolve("/nowhere/eta-matrix.json"));
  const written = JSON.parse(writes[0][1]);
  assert.equal(E.validate(written), null);
  assert.equal(written.hospitals.length, hospitals.length); assert.equal(written.points.length, mx.points.length);
  assert.ok(written.points.length >= 20 && written.points.length <= 35, written.points.length);
  assert.equal(written.generated, "2026-12-17T10:00:00.000Z");
  assert.ok(fetch.calls[0].includes("/route/v1/driving/85.8494,20.4738;85.6065,20.1889"));
  assert.equal(fetch.calls.length, 1 + Math.ceil(written.points.length / 5));
  // a crash at a corridor blackspot now gets a road time from this (fake) matrix
  assert.equal(E.to(E.create(written), { lat: 20.2661, lon: 85.7832 }, hospitals[0]).source, "road");

  for (const io of [{ fetch: fakeFetch({ breakTable: 3 }) }, { fetch: fakeFetch({ status: 429 }) }, { fetch: async () => { throw new Error("ENOTFOUND"); } }]) {
    const w = [];
    await assert.rejects(M.run([], { ...quiet, ...io, writeFile: (...a) => w.push(a) }), /no route|HTTP 429.*rate limited|request failed \(ENOTFOUND\)/);
    assert.equal(w.length, 0);
  }
});

test("osrm-matrix: --dry-run fetches nothing and writes nothing", async () => {
  const lines = [], w = [];
  const plan = await M.run(["--dry-run"], { ...quiet, log: s => lines.push(s), fetch: async () => { throw new Error("dry run fetched"); }, writeFile: (...a) => w.push(a) });
  assert.equal(w.length, 0);
  assert.match(lines.join("\n"), /DRY RUN: nothing is fetched/);
  assert.match(lines.join("\n"), /router\.project-osrm\.org\/route\/v1\/driving/);
  assert.equal(plan.batches.length, Math.ceil(plan.points.length / 5));
  // and from the command line, with a real output path that must stay absent
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "osrm-")), "eta-matrix.json");
  const text = execFileSync(process.execPath, [TOOL, "--dry-run", "--out", out], { encoding: "utf8" });
  assert.match(text, /Table requests: \d+/); assert.equal(fs.existsSync(out), false);
});
