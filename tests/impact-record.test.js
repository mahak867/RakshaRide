// The rider app's impact-record client (lib/impact-record.js) against the real API rules (lib/core.js), with a
// fake clock and fake timers: the record, its heartbeats, "I'm OK", the SOS that replaces it, and a phone that dies.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const { createCore, PROVISIONAL_RULES } = require("../lib/core.js");
const { ImpactRecord, body } = require("../lib/impact-record.js");
const hospitals = require("../data/hospitals.json").hospitals;

function rig({ demoTiming = false, offline = false } = {}) {
  const clock = { t: 1.8e12 }, db = {}, sent = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t, demoTiming });
  const timers = new Map(); let seq = 0;
  const fetch = async (url, o = {}) => {
    if (offline) throw new TypeError("Failed to fetch");
    const b = o.body ? JSON.parse(o.body) : {}; sent.push({ url, body: b });
    const r = core.handle(o.method || "GET", "/" + url, {}, b, "rider-phone");
    return { status: r.status, ok: r.status < 300, json: async () => r.json };
  };
  const rec = new ImpactRecord({ fetch, now: () => clock.t, setInterval: (fn, ms) => (timers.set(++seq, { fn, ms }), seq), clearInterval: h => timers.delete(h) });
  // Advance the clock in 1 s steps, firing heartbeat timers on time and running the server's 2 s deadline sweep.
  async function advance(ms, { sweep = true } = {}) {
    for (let s = 0; s < ms; s += 1000) {
      clock.t += 1000;
      for (const tm of [...timers.values()]) { tm.left = (tm.left ?? tm.ms) - 1000; if (tm.left <= 0) { tm.left = tm.ms; await tm.fn(); } }
      if (sweep && (clock.t / 1000) % 2 === 0) core.tick();
    }
  }
  return { clock, db, core, rec, sent, timers, advance, fetch };
}
const HERE = { lat: 20.2997, lon: 85.8626 };

test("impact record: the body carries place, time, peak g and speed only, rounded", () => {
  const b = body({ ...HERE, t: 1.8e12 + 0.4, peakG: 9.137, speedKmh: 54.6, riderId: "r-123", name: "A Rider", blood: "O+" });
  assert.deepEqual(Object.keys(b).sort(), ["lat", "lon", "peakG", "speedKmh", "t"]);
  assert.equal(b.peakG, 9.1); assert.equal(b.speedKmh, 55);
  assert.deepEqual(Object.keys(body({ ...HERE, demo: true, demoSilentSec: 5 })).sort(), ["demo", "demoSilentSec", "lat", "lon"]);
});

test("impact record: heartbeats keep it held and shown to nobody; the countdown's SOS replaces it", async () => {
  const { rec, db, core, advance, sent } = rig();
  const r = await rec.open({ ...HERE, t: 1.8e12, peakG: 9.1, speedKmh: 55 });
  assert.equal(r.state, "held"); assert.equal(rec.state, "held"); assert.equal(r.beatEverySec, PROVISIONAL_RULES.beatEverySec);
  assert.equal(await rec.open({ ...HERE }), r, "a second impact while one is open sends nothing new");
  await advance(36e3);   // the stillness check plus the 20 s countdown, and longer than the 30 s silence window
  assert.ok(rec.beats >= 7, "a heartbeat every 5 s: " + rec.beats);
  assert.equal(db.incidents.length, 0, "a held record never becomes an alert while the phone keeps beating");
  const ref = await rec.ref(); assert.deepEqual(ref, { id: r.id, key: r.key });
  const sos = core.handle("POST", "/api/incidents", {}, { ...HERE, severity: "critical", detector: { peakG: 9.1, speedBeforeKmh: 55 }, provisional: ref }).json;
  rec.done(true);
  assert.equal(db.provisional.length, 0, "the SOS replaced the record");
  assert.match(sos.incident.timeline[1].what, /impact record received from the phone/);
  await advance(120e3);
  assert.equal(db.incidents.length, 1, "no second alert from the replaced record");
  assert.equal(db.provisionalStats.superseded, 1);
  assert.ok(sent.every(s => !("riderId" in s.body) && !("blood" in s.body) && !("name" in s.body)), "nothing personal in any record or heartbeat");
});

test("impact record: I'm OK withdraws it and the server keeps nothing", async () => {
  const { rec, db, advance } = rig();
  await rec.open({ ...HERE, peakG: 6, speedKmh: 30 });
  await advance(7e3);
  const w = await rec.withdraw();
  assert.equal(w.state, "withdrawn"); assert.equal(rec.state, "none"); assert.equal(db.provisional.length, 0);
  await advance(120e3);
  assert.equal(db.incidents.length, 0);
});

test("impact record: a phone that dies after the impact becomes a server alert after 30 s", async () => {
  const { rec, db, advance } = rig();
  const r = await rec.open({ ...HERE, peakG: 11, speedKmh: 48 });
  assert.equal(r.silentAfterSec, 30); assert.equal(r.demoTiming, undefined);
  await advance(5e3); rec.silence();   // one heartbeat, then nothing
  await advance(28e3);
  assert.equal(db.incidents.length, 0, "not before 30 s of silence");
  await advance(4e3);
  assert.equal(db.incidents.length, 1);
  const inc = db.incidents[0];
  assert.equal(inc.via, "provisional"); assert.equal(inc.notes, "phone went silent after impact");
  assert.equal(inc.detector.peakG, 11); assert.equal(inc.detector.speedBeforeKmh, 48);
  assert.equal(inc.silent.provisionalId, r.id); assert.equal(inc.silent.beats, 1); assert.equal(inc.silent.demoSilentSec, undefined);
  assert.notEqual(inc.silent.keyHash, r.key, "the alert keeps only a hash of the record's key");
  assert.ok(inc.hospitalName && inc.handover && inc.activation, "a full alert: hospital, ATMIST handover, trauma-team suggestion");
  assert.equal(inc.patient, null, "the record carried nothing personal");
});

test("impact record: demo timing is honoured only where the backend turns it on, never below 5 s or above 30 s", async () => {
  const real = rig();
  assert.equal((await real.rec.open({ ...HERE, demoSilentSec: 5 })).silentAfterSec, 30, "the Node server's default ignores it");
  const demo = rig({ demoTiming: true });
  const r = await demo.rec.open({ ...HERE, peakG: 9, speedKmh: 50, demoSilentSec: 5 });
  assert.equal(r.silentAfterSec, 5); assert.equal(r.demoTiming, true); assert.equal(r.realSilentAfterSec, 30);
  demo.rec.silence(); await demo.advance(6e3);
  assert.equal(demo.db.incidents.length, 1);
  assert.equal(demo.db.incidents[0].silent.demoSilentSec, 5);
  assert.ok(demo.db.incidents[0].timeline.some(e => /DEMO timing: 5 s silence window instead of 30 s/.test(e.what)), "the desk timeline labels the demo timing");
  const lo = rig({ demoTiming: true }), hi = rig({ demoTiming: true });
  assert.equal((await lo.rec.open({ ...HERE, demoSilentSec: 1 })).silentAfterSec, 5);
  assert.equal((await hi.rec.open({ ...HERE, demoSilentSec: 300 })).silentAfterSec, 30);
});

test("impact record: I'm OK after the server raised the alert is passed on and the alert stays open", async () => {
  const { rec, db, advance } = rig();
  await rec.open({ ...HERE, peakG: 9, speedKmh: 40 });
  await advance(5e3, { sweep: false }); rec.stopBeats();   // heartbeats lost (no signal), countdown still on screen
  await advance(32e3);
  assert.equal(db.incidents.length, 1);
  const w = await rec.withdraw();
  assert.equal(w.state, "promoted"); assert.equal(w.incidentId, db.incidents[0].id);
  assert.ok(db.incidents[0].riderOk.late); assert.equal(db.incidents[0].status, "alerted");
});

test("impact record: a record still on its way when the SOS goes is dropped when it lands", async () => {
  const { db, core } = rig();
  let release; const gate = new Promise(r => { release = r; });
  const slow = async (url, o) => { await gate; const r = core.handle(o.method, "/" + url, {}, JSON.parse(o.body), "p"); return { status: r.status, ok: r.status < 300, json: async () => r.json }; };
  const rec = new ImpactRecord({ fetch: slow, setInterval: () => 1, clearInterval: () => {} });
  const opening = rec.open({ ...HERE });
  assert.equal(await rec.ref(20), null, "the SOS does not wait long for a slow record");
  core.handle("POST", "/api/incidents", {}, { ...HERE, severity: "serious" });
  rec.done(true);
  release(); await opening; await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.equal(db.provisional.length, 0, "the late record was withdrawn, so it cannot raise a second alert");
});

test("impact record: no network is never an error for the rider", async () => {
  const { rec } = rig({ offline: true });
  assert.equal(await rec.open({ ...HERE }), null); assert.equal(rec.state, "failed");
  assert.equal(await rec.ref(), null);
  assert.equal((await rec.withdraw()).state, "failed");
  assert.equal(await new ImpactRecord({ fetch: async () => { throw new Error("x"); } }).open({ lat: null, lon: 1 }), null, "no position: nothing sent");
});
