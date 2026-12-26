const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const LS = require("../lib/lastseen.js"), T = require("../lib/triage.js"), { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const at = (o = {}) => LS.estimate({ lat: 20.3, lon: 85.84, speedKmh: 54, impactAt: 1e12, placeAt: 1e12, ...o });

test("search stretch: GPS error + ride since the fix + slide, rounded up", () => {
  const e = at();   // 54 km/h = 15 m/s: 20 + 30 + 225 / (2 × 0.3 × 9.81) = 88.2 m
  assert.deepEqual([e.eachWayM, e.parts, e.settled], [90, { gpsM: 20, rideM: 30, slideM: 38 }, false]);
  assert.equal(at({ speedKmh: 0 }).eachWayM, 20);
});
test("search stretch: never shrinks when the speed rises, and has a ceiling", () => {
  let last = 0; for (let k = 0; k <= 300; k += 5) { const m = at({ speedKmh: k }).eachWayM; assert.ok(m >= last); last = m; }
  assert.equal(at({ speedKmh: 150 }).eachWayM, last);
});
test("search stretch: a place sent after everything has stopped leaves only the GPS error", () => {
  assert.equal(at({ placeAt: 1e12 + 5e3 }).settled, false, "5 s after a 54 km/h impact it may still be moving");
  const e = at({ placeAt: 1e12 + 10e3 }); assert.deepEqual([e.settled, e.eachWayM], [true, 20]);
});
test("search stretch: no speed gives no invented number; no place gives nothing", () => {
  for (const speedKmh of [null, undefined, NaN, -3, "50"]) { const e = at({ speedKmh }); assert.equal(e.eachWayM, null); assert.match(LS.words(e, 1e12).short, /Speed unknown/); }
  for (const bad of [null, {}, { lat: 91, lon: 0 }, { lat: "20", lon: 85 }]) assert.equal(LS.estimate(bad), null);
  assert.equal(LS.words(null), null);
});
test("search stretch: the words carry place, age, stretch and the limits", () => {
  const w = LS.words(at(), 1e12 + 45e3);
  assert.match(w.short, /20\.30000, 85\.84000, sent 45 s ago\. Search about 90 m of road each way/);
  assert.match(w.why, /20 m GPS error \+ 30 m ridden .* \+ 38 m sliding/); assert.match(w.limits, /estimate/); assert.match(w.limits, /rode on/);
});

const make = clock => { const db = {}; return { db, core: createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t }) }; };
test("search stretch: a silent alert keeps when its place was last sent; the rider's own SOS ends the search", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/provisional", {}, { lat: 20.3, lon: 85.84, peakG: 9, speedKmh: 54, t: clock.t }).json;
  clock.t += 5e3; core.handle("POST", `/api/provisional/${r.id}/beat`, {}, { key: r.key, lat: 20.3003, lon: 85.84 });
  clock.t += 5e3; core.handle("POST", `/api/provisional/${r.id}/beat`, {}, { key: r.key });   // alive, but no new place
  clock.t += 31e3; const inc = core.tick()[0];
  assert.equal(inc.silent.placeAt, 1.8e12 + 5e3); assert.equal(inc.silent.lastBeatAt, 1.8e12 + 10e3);
  const e = LS.forIncident(inc); assert.deepEqual([e.lat, e.eachWayM, e.placeAt], [20.3003, 90, 1.8e12 + 5e3]);
  core.handle("POST", "/api/incidents", {}, { lat: 20.3004, lon: 85.84, t: 1.8e12, severity: "serious", provisional: { id: r.id, key: r.key } });
  assert.ok(db.incidents[0].silent.mergedAt); assert.equal(LS.forIncident(db.incidents[0]), null);
});
test("search stretch: only for silent alerts, and an alert stored before placeAt existed still works", () => {
  assert.equal(LS.forIncident({ lat: 20, lon: 85, detector: { speedBeforeKmh: 50 } }), null); assert.equal(LS.forIncident(null), null);
  assert.equal(LS.forIncident({ lat: 20, lon: 85, silent: { impactAt: 1e12 }, detector: { speedBeforeKmh: 54 } }).eachWayM, 90);
});
test("search stretch: scored on SIMULATED crashes, the file in results/ is what the tool prints", () => {
  const S = require("../tools/search-area.js"), rows = S.run();
  assert.ok(rows[0].inside >= 0.95, "expected conditions: " + rows[0].inside);
  assert.ok(rows.at(-1).inside < rows[0].inside, "the bad case is worse, and is shown");
  assert.equal(require("fs").readFileSync(require("path").join(__dirname, "../results/SEARCH-AREA.md"), "utf8"), S.report(rows));
});

test("hospital contact: every number is 'never called' until someone really calls it", () => {
  for (const h of hospitals) {
    const c = T.contactOf(h), p = h.contactCheck.phone;
    assert.equal(c.called, false, h.id);
    if (p.value) { assert.ok(c.text.includes(p.value) && /own page/.test(c.text) && /Nobody has called/.test(c.text), c.text); }
    else assert.match(c.text, /No number checked yet.*108 or 112/);
  }
  assert.match(T.contactOf({}).text, /No number checked yet/); assert.match(T.contactOf(null).text, /No number checked yet/);
  const called = T.contactOf({ contactCheck: { phone: { value: "0674-1", checked: "2026-12-22", calledOn: "2027-01-05" } } });
  assert.deepEqual([called.called, /answered when called on 2027-01-05/.test(called.text)], [true, true]);
});
