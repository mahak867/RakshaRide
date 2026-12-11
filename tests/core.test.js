const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const { createCore, LIMITS } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;

function make(clock) {
  const db = {}, events = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push(type), now: () => clock.t });
  return { core, db, events };
}

test("core: rate limit per client, other clients unaffected, window slides", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const post = c => core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious" }, c).status;
  for (let i = 0; i < LIMITS.incident; i++) assert.equal(post("1.2.3.4"), 201);
  assert.equal(post("1.2.3.4"), 429, "7th fake crash in 10 min is refused");
  assert.equal(post("5.6.7.8"), 201, "another phone can still report");
  assert.equal(post(null), 201, "no client key (local demo) is not limited");
  clock.t += 601e3;
  assert.equal(post("1.2.3.4"), 201, "allowed again after the window");
});

test("core: retention purges photos after 30 days and tracks after 24 h", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/reports", { }, { lat: 20.3, lon: 85.84, photo: "data:image/jpeg;base64,AAAA" }).json;
  const inc = db.incidents[0];
  assert.equal(inc.hasPhoto, true);
  for (let k = 0; k < 5; k++) core.handle("POST", `/api/track/${r.token}`, {}, { lat: 20.3 + k / 1000, lon: 85.84 });
  assert.equal(inc.track.length, 6);
  assert.equal(core.handle("GET", `/api/incidents/${inc.id}/photo`).status, 200);
  clock.t += 25 * 3600e3; core.purge();
  assert.equal(inc.track.length, 1, "track cut to the crash point after 24 h");
  assert.equal(inc.hasPhoto, true);
  assert.equal(core.handle("GET", `/api/track/${r.token}`).status, 404, "tracking link expired");
  clock.t += 30 * 86400e3; core.purge();
  assert.equal(inc.hasPhoto, false);
  assert.equal(core.handle("GET", `/api/incidents/${inc.id}/photo`).status, 404, "photo deleted after 30 days");
});

test("core: input is cleaned (bad time, long text, odd detector fields)", () => {
  const clock = { t: 1.8e12 }, { core } = make(clock);
  const r = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, t: 5, notes: "x".repeat(5000), detector: { peakG: "9", tiltDeg: 1e9, evil: "<script>" } }).json.incident;
  assert.equal(r.t, clock.t); assert.equal(r.notes.length, 200);
  assert.deepEqual(Object.keys(r.detector).sort(), ["peakG", "score", "source", "speedBeforeKmh", "tiltDeg"]);
  assert.equal(r.detector.peakG, 9); assert.equal(r.detector.tiltDeg, null);
  const csv = core.handle("GET", "/api/export/irad.csv");
  assert.match(csv.text.split("\n")[1], /,app,9,/);
  assert.equal(core.handle("POST", "/api/incidents", {}, "nonsense").status, 400);
});
