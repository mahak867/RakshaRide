// The GitHub Pages live demo backend (public/static-backend.js) in two simulated browser tabs (two vm contexts that
// share one localStorage and one BroadcastChannel), as in the judge demo: the rider app in one frame and the hospital
// desk in the other. Checks that impact records, heartbeats and the "phone went silent" alert work across tabs, with
// the same endpoints and deadlines as the Node server, and the demo-only 5 s silence window.
const test = require("node:test"), assert = require("node:assert"), vm = require("vm"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const LIBS = ["triage", "wearable", "handover", "requests", "blackbox", "feeds", "eta", "ambulance", "nemsis", "sign", "helpers", "core"].map(n => path.join(ROOT, "lib", n + ".js"));
const DEMO = { hospitals: require("../data/hospitals.json").hospitals, seedEvents: require("../data/seed.js")() };

function browser() {
  const store = new Map(), channels = new Set(), clock = { t: 1.8e12 };
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  class BroadcastChannel {
    constructor(name) { this.name = name; this.onmessage = null; channels.add(this); }
    postMessage(data) { const copy = JSON.parse(JSON.stringify(data)); for (const c of channels) if (c !== this && c.name === this.name) setImmediate(() => c.onmessage && c.onmessage({ data: copy })); }
    close() { channels.delete(this); }
  }
  function tab(name) {
    const intervals = [];
    class Element { get innerHTML() { return this._h || ""; } set innerHTML(v) { this._h = v; } }
    const document = { baseURI: "http://demo.test/raksharide/index.html", readyState: "complete", addEventListener() {}, getElementById: () => null,
      createElement: () => new Element(), body: { appendChild() {} }, documentElement: new Element() };
    const g = { console, URL, Response, MessageEvent, Event, TextEncoder, btoa, atob, setTimeout, clearTimeout, setImmediate, document, localStorage, BroadcastChannel, Element,
      location: new URL("http://demo.test/raksharide/index.html?embed=1"), crypto: require("crypto").webcrypto,
      MutationObserver: class { observe() {} }, fetch: async () => { throw new Error("no network in this test"); }, EventSource: function () {},
      setInterval: (fn, ms) => intervals.push({ fn, ms }), alert() {}, confirm: () => true };
    const ctx = vm.createContext(g);
    vm.runInContext("var window = this, self = this; Date.now = () => __clock.t;", Object.assign(ctx, { __clock: clock }));
    ctx.RR_DEMO_DATA = JSON.parse(JSON.stringify(DEMO));
    for (const f of [...LIBS, path.join(ROOT, "public", "static-backend.js")]) vm.runInContext(fs.readFileSync(f, "utf8"), ctx, { filename: f });
    const api = (p, b) => ctx.fetch("api/" + p, b ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) } : {}).then(async r => ({ status: r.status, json: await r.json() }));
    return { name, ctx, api, tick: () => intervals.find(i => i.ms === 2000).fn(), db: () => ctx.RRDemo.db() };
  }
  const settle = async () => { for (let k = 0; k < 4; k++) await new Promise(r => setImmediate(r)); };
  return { tab, clock, settle, store };
}
const HERE = { lat: 20.2997, lon: 85.8626 };

test("live demo backend: a phone that dies after the impact reaches the hospital desk tab (demo: 5 s instead of 30 s)", async () => {
  const B = browser(), rider = B.tab("rider"), desk = B.tab("desk");
  desk.tick();   // the desk tab holds the deadline lease, so the rider tab's own timer stays idle
  const r = await rider.api("provisional", { ...HERE, peakG: 9.4, speedKmh: 52, demoSilentSec: 5 });
  assert.equal(r.status, 201); assert.equal(r.json.silentAfterSec, 5); assert.equal(r.json.demoTiming, true); assert.equal(r.json.realSilentAfterSec, 30);
  await B.settle();
  assert.equal(desk.db().provisional.length, 1, "the desk tab sees the held record at once (sync, no event)");
  assert.equal(desk.db().incidents.length, 0, "a held record is shown to nobody");
  B.clock.t += 3e3; assert.equal((await rider.api(`provisional/${r.json.id}/beat`, { key: r.json.key })).status, 200); await B.settle();
  B.clock.t += 4e3; desk.tick(); await B.settle();
  assert.equal(desk.db().incidents.length, 0, "the heartbeat from the rider tab reached the desk tab: 4 s since it, no alert yet");
  B.clock.t += 2e3; rider.tick(); desk.tick(); await B.settle();   // the phone went silent: 6 s since the last heartbeat
  const inc = desk.db().incidents[0];
  assert.ok(inc, "the desk tab's deadline sweep raised the alert");
  assert.equal(inc.via, "provisional"); assert.equal(inc.notes, "phone went silent after impact"); assert.equal(inc.silent.provisionalId, r.json.id);
  assert.equal(inc.silent.demoSilentSec, 5); assert.ok(inc.timeline.some(e => /DEMO timing: 5 s/.test(e.what)));
  assert.match(inc.silent.keyHash, /^[0-9a-f]{64}$/, "lib/sign.js is loaded on the live demo, so only a hash of the key is kept");
  assert.equal(rider.db().incidents[0].id, inc.id, "and the rider tab got the same alert");
  const list = await rider.api("incidents");
  assert.equal(list.json.incidents[0].id, inc.id, "GET api/incidents (what the desk and the crash record read) has it");
  // The rider's own SOS later (phone back to life) joins that alert instead of making a second one.
  const sos = await rider.api("incidents", { ...HERE, severity: "critical", provisional: { id: r.json.id, key: r.json.key } });
  assert.equal(sos.json.merged, true); assert.equal(sos.json.incident.id, inc.id);
});

test("live demo backend: I'm OK in the rider tab deletes the record in every tab; the real 30 s window is the default", async () => {
  const B = browser(), rider = B.tab("rider"), desk = B.tab("desk");
  desk.tick();
  const r = await rider.api("provisional", { ...HERE, peakG: 7 });
  assert.equal(r.json.silentAfterSec, 30, "without demoSilentSec the record uses the real window");
  await B.settle(); assert.equal(desk.db().provisional.length, 1);
  assert.equal((await rider.api(`provisional/${r.json.id}/withdraw`, { key: r.json.key })).json.state, "withdrawn");
  await B.settle(); assert.equal(desk.db().provisional.length, 0);
  B.clock.t += 120e3; desk.tick(); await B.settle();
  assert.equal(desk.db().incidents.length, 0);
});

test("live demo backend: the countdown's SOS replaces the record across tabs (no second alert later)", async () => {
  const B = browser(), rider = B.tab("rider"), desk = B.tab("desk");
  desk.tick();
  const r = await rider.api("provisional", { ...HERE, peakG: 9, speedKmh: 50 });
  await B.settle();
  B.clock.t += 20e3;
  const sos = await rider.api("incidents", { ...HERE, severity: "critical", detector: { peakG: 9, speedBeforeKmh: 50 }, provisional: { id: r.json.id, key: r.json.key } });
  assert.equal(sos.status, 201); await B.settle();
  assert.equal(desk.db().provisional.length, 0);
  B.clock.t += 120e3; desk.tick(); await B.settle();
  assert.equal(desk.db().incidents.length, 1);
});

test("live demo backend: a helper who opted in in one tab gets a distance-only notice of the rider tab's SOS", async () => {
  const B = browser(), rider = B.tab("rider"), helper = B.tab("helper");
  const h = await helper.api("helpers", { lat: HERE.lat + 0.008, lon: HERE.lon, simulated: true });
  assert.equal(h.status, 201); assert.equal(h.json.simulated, true);
  await B.settle();
  const sos = await rider.api("incidents", { ...HERE, severity: "serious" });
  assert.equal(sos.json.incident.helpers.notified, 1); assert.equal(sos.json.incident.helpers.simulated, 1);
  await B.settle();
  const box = await helper.api(`helpers/${h.json.id}/inbox`, { key: h.json.key });
  assert.equal(box.json.notices.length, 1); assert.equal(box.json.notices[0].lat, undefined, "no place before I'm going");
  const go = await helper.api(`helpers/${h.json.id}/going`, { key: h.json.key, notice: box.json.notices[0].id });
  assert.equal(go.json.state, "going"); assert.equal(go.json.lat, HERE.lat);
  await B.settle();
  assert.equal(rider.db().incidents[0].helpers.going, 1, "the rider tab's store has the count (never the helper's place)");
  assert.ok(!JSON.stringify(rider.db().incidents).includes(String(h.json.approx.lat)));
});
