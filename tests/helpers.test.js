// Nearby helpers (lib/helpers.js and its endpoints in lib/core.js): opt-in, 2 km radius, 5-helper cap, hourly limit,
// 12 h expiry, distance-only notices, exact place only after "I'm going", desk counts, and no helper place on any
// public route. Also the Node server endpoints.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto"), os = require("os"), path = require("path");
const HP = require("../lib/helpers.js");
const { createCore, LIMITS } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const R = HP.RULES, CRASH = { lat: 20.2997, lon: 85.8626 };
// A point `m` metres north of the crash (lat only, so the distance is easy to check).
const north = m => ({ lat: CRASH.lat + m / 110574, lon: CRASH.lon });

function make(clock, opts = {}) {
  const db = {}, events = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push({ type, d }), now: () => clock.t, ...opts });
  const post = (p, b, c = null) => core.handle("POST", p, {}, b, c);
  const optIn = (at, extra = {}) => post("/api/helpers", { ...at, ...extra });
  const inbox = h => post(`/api/helpers/${h.id}/inbox`, { key: h.key });
  return { core, db, events, post, optIn, inbox };
}

test("helpers: an opt-in keeps only a place snapped to the grid, the training flag and an end time", () => {
  const s = HP.snap(20.29971, 85.86261);
  assert.ok(Math.abs(s.lat - 20.29971) <= R.gridDeg / 2 && Math.abs(s.lon - 85.86261) <= R.gridDeg / 2, "within half a cell");
  assert.deepEqual(HP.snap(20.2991, 85.8601), HP.snap(20.2999, 85.8639), "two points in one cell give the same place");
  const c = HP.clean({ lat: 20.3, lon: 85.86, trained: true, name: "x", phone: "999" });
  assert.deepEqual(Object.keys(c).sort(), ["lat", "lon", "trained", "ttlMs"]);
  assert.equal(c.ttlMs, R.ttlMs);
  assert.equal(HP.clean({ lat: 20.3, lon: 85.86, hours: 48 }).ttlMs, 12 * 3600e3, "never more than 12 h");
  assert.equal(HP.clean({ lat: 20.3, lon: 85.86, hours: 0.1 }).ttlMs, 3600e3, "at least 1 h");
  assert.equal(HP.clean({ lat: 20.3, lon: 85.86, trained: "yes" }).trained, false, "only true counts as trained");
  assert.ok(HP.clean({ lat: "x", lon: 85 }).error);
  assert.equal(HP.shownM(1234), 1200); assert.equal(HP.shownM(20), 100);
});

test("helpers: match takes live helpers within 2 km, nearest first, real before SIMULATED, at most 5", () => {
  const t = 1.8e12, h = (m, extra = {}) => ({ id: "h" + m, ...north(m), at: t, expiresAt: t + 3600e3, notices: [], ...extra });
  const list = [h(1900), h(300), h(2600), h(800, { simulated: true }), h(1200), h(500), h(1500), h(1000, { expiresAt: t - 1 })];
  const m = HP.match(list, { id: "a1", ...CRASH }, t);
  assert.deepEqual(m.map(x => x.helper.id), ["h300", "h500", "h1200", "h1500", "h1900"], "2.6 km and expired left out; real first; cap 5");
  assert.ok(m.every(x => x.distanceM <= R.radiusM));
  assert.deepEqual(HP.match(list, { id: "a1", ...CRASH }, t, { realOk: false }).map(x => x.helper.id), ["h800"], "a TEST alert reaches only SIMULATED helpers");
  assert.deepEqual(HP.match(list, { id: "a1", ...CRASH }, t, { simulatedOk: false, realOk: false }), []);
});

test("helpers: no more than 3 notices an hour per helper, and no second notice for the same crash", () => {
  const t = 1.8e12, helper = { id: "h", ...north(300), at: t, expiresAt: t + 12 * 3600e3, notices: [] };
  const far = k => ({ lat: CRASH.lat + (k % 2 ? 1 : -1) * 0.0012 * k, lon: CRASH.lon + 0.007 * k });   // spots > 500 m apart, all within 2 km
  let got = 0;
  for (let k = 0; k < 5; k++) {
    const a = { id: "a" + k, ...far(k) };
    if (HP.match([helper], a, t + k * 1000).length) { got++; helper.notices.unshift({ id: "n" + k, alertId: a.id, at: t + k * 1000, lat: a.lat, lon: a.lon }); }
  }
  assert.equal(got, R.perHelperPerHour);
  const fresh = { id: "g", ...north(300), at: t, expiresAt: t + 12 * 3600e3, notices: [{ id: "n", alertId: "x", at: t, ...CRASH }] };
  assert.equal(HP.match([fresh], { id: "y", lat: CRASH.lat + 0.002, lon: CRASH.lon }, t + 60e3).length, 0, "220 m from the last one, a minute later: same crash");
  assert.equal(HP.match([fresh], { id: "y", lat: CRASH.lat + 0.002, lon: CRASH.lon }, t + 2 * 3600e3).length, 1, "two hours later it is a new crash");
  const all = [{ at: t, expiresAt: t + 5 }, { at: t, expiresAt: t + 50 }];
  assert.equal(HP.purge(all, t + 10), 1); assert.equal(all.length, 1);
});

test("helpers API: opt in, an SOS 1 km away notifies with distance only, I'm going gives the place, the desk sees counts", () => {
  const clock = { t: 1.8e12 }, { core, db, events, post, optIn, inbox } = make(clock);
  const a = optIn({ ...north(1000), trained: true }).json, b = optIn(north(400)).json, far = optIn(north(3500)).json;
  assert.ok(a.id && a.key && a.expiresAt === clock.t + R.ttlMs && a.trained === true && a.radiusM === 2000);
  assert.ok(Math.abs(a.approx.lat - north(1000).lat) <= R.gridDeg / 2, "the server answers with the snapped place");
  const stored = db.helpers.find(h => h.id === a.id);
  assert.equal(stored.key, undefined, "the key is kept only as a hash"); assert.ok(stored.keyHash);

  const sos = post("/api/incidents", { ...CRASH, severity: "critical", riderId: "rider01", t: clock.t }).json.incident;
  assert.deepEqual([sos.helpers.notified, sos.helpers.going, sos.helpers.simulated], [2, 0, 0]);
  assert.ok(events.some(e => e.type === "helpers" && Object.keys(e.d).join() === "at"), "the stream nudge carries no helper data");
  assert.match(sos.timeline.map(e => e.what).join("|"), /2 opted-in nearby helpers notified/);
  assert.equal(inbox(far).json.notices.length, 0, "3.5 km away: no notice");

  const n = inbox(a).json.notices[0];
  assert.equal(n.state, "open"); assert.equal(n.kind, "sos"); assert.equal(n.severity, "critical");
  assert.ok(Math.abs(n.distanceM - 1000) <= 300 && n.distanceM % 100 === 0, "about 1 km, rounded to 100 m: " + n.distanceM);
  for (const k of ["lat", "lon", "directions", "alertId", "riderId", "token", "patient"]) assert.equal(n[k], undefined, "notice must not carry " + k);
  assert.ok(!JSON.stringify(n).includes(sos.id) && !JSON.stringify(n).includes(sos.token), "neither the alert id nor the tracking token");
  assert.equal(n.firstAid, "help.html"); assert.match(n.law.cite, /134A/);

  assert.equal(post(`/api/helpers/${a.id}/going`, { key: "wrong", notice: n.id }).status, 403);
  const go = post(`/api/helpers/${a.id}/going`, { key: a.key, notice: n.id });
  assert.equal(go.status, 200); assert.equal(go.json.state, "going");
  assert.equal(go.json.lat, CRASH.lat); assert.match(go.json.directions, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=20\.2997,85\.8626$/);
  post(`/api/helpers/${a.id}/going`, { key: a.key, notice: n.id });   // a second tap counts once
  const inc = db.incidents.find(i => i.id === sos.id);
  assert.deepEqual(HP.summary(inc), { notified: 2, going: 1, simulated: 0 });
  assert.match(inc.timeline.at(-1).what, /helper \(says they are trained in first aid\) is going to the scene \(anonymous/);

  // no helper place on a public or desk route
  const pub = JSON.stringify([core.handle("GET", `/api/track/${sos.token}`).json, core.handle("GET", "/api/incidents").json, core.handle("GET", "/api/helpers").json]);
  for (const h of db.helpers) assert.ok(!pub.includes(String(h.lat)) && !pub.includes(h.id), "helper place or id leaked");
  assert.equal(core.handle("GET", `/api/helpers/${a.id}/inbox`).status, 404, "inbox is POST with the key only");
});

test("helpers API: bystander reports notify unless they are the same crash as an alert on the desk; TEST alerts reach no real helper", () => {
  const clock = { t: 1.8e12 }, { db, post, optIn, inbox } = make(clock);
  const h = optIn(north(600)).json;
  const rep = post("/api/reports", { ...CRASH, injured: 1 }).json;
  assert.equal(inbox(h).json.notices.length, 1); assert.equal(inbox(h).json.notices[0].kind, "bystander");
  const repInc = db.incidents.find(i => i.token === rep.token);
  assert.equal(repInc.helpers.notified, 1);
  // a second report 200 m away: probably the same crash, the helper is not called twice
  post("/api/reports", { lat: CRASH.lat + 0.0018, lon: CRASH.lon, injured: 1 });
  assert.equal(inbox(h).json.notices.length, 1);
  // bench test alert (demo: true): no real helper
  const h2 = optIn(north(-15000)).json, at = { lat: CRASH.lat - 15000 / 110574 + 0.002, lon: CRASH.lon };
  post("/api/incidents", { ...at, severity: "serious", demo: true });
  assert.equal(inbox(h2).json.notices.length, 0, "a TEST alert does not call a real helper");
});

test("helpers API: SIMULATED helpers are labelled, come after real ones, and can be turned off", () => {
  const clock = { t: 1.8e12 }, { db, post, optIn, inbox } = make(clock);
  const sims = [300, 600, 900, 1200, 1500].map(m => optIn({ ...north(m), simulated: true }).json);
  const real = optIn(north(1700)).json;   // the farthest of all, still inside 2 km after snapping
  const sos = post("/api/incidents", { ...CRASH, severity: "serious" }).json.incident;
  assert.deepEqual([sos.helpers.notified, sos.helpers.simulated], [5, 4], "the real helper takes one of the 5 places first");
  assert.equal(inbox(real).json.notices.length, 1);
  assert.equal(inbox(sims[4]).json.notices.length, 0, "the farthest simulated helper is left out by the cap");
  assert.equal(inbox(sims[0]).json.notices[0].simulated, true);
  assert.match(db.incidents[0].timeline.map(e => e.what).join("|"), /4 of them SIMULATED/);
  const off = make(clock, { simulatedHelpers: false });
  assert.equal(off.optIn({ ...north(300), simulated: true }).status, 403);
});

test("helpers API: opt-in ends after 12 h, can be renewed, moved or withdrawn; going is refused once the alert closes", () => {
  const clock = { t: 1.8e12 }, { core, db, post, optIn, inbox } = make(clock);
  const h = optIn({ ...north(500), hours: 2 }).json;
  assert.equal(h.expiresAt, clock.t + 2 * 3600e3);
  const sos = post("/api/incidents", { ...CRASH, severity: "serious" }).json.incident;
  const n = inbox(h).json.notices[0];
  core.handle("POST", `/api/incidents/${sos.id}/close`, {}, {});
  assert.equal(post(`/api/helpers/${h.id}/going`, { key: h.key, notice: n.id }).status, 409);
  assert.equal(inbox(h).json.notices[0].state, "closed");
  const moved = post(`/api/helpers/${h.id}`, { key: h.key, ...north(1500), hours: 12 }).json;
  assert.equal(moved.expiresAt, clock.t + 12 * 3600e3);
  assert.ok(Math.abs(moved.approx.lat - north(1500).lat) <= R.gridDeg / 2);
  clock.t += 12 * 3600e3 + 1;
  assert.equal(inbox(h).status, 404, "ended after 12 h");
  core.purge();
  assert.equal(db.helpers.length, 0, "purge deletes ended opt-ins");
  const w = optIn(north(100)).json;
  assert.deepEqual(post(`/api/helpers/${w.id}/withdraw`, { key: w.key }).json, { withdrawn: true });
  assert.equal(db.helpers.length, 0);
  assert.equal(inbox(w).status, 404);
});

test("helpers API: opt-ins are rate limited per client", () => {
  const clock = { t: 1.8e12 }, { optIn } = make(clock);
  for (let i = 0; i < LIMITS.helper; i++) assert.equal(optIn(north(100 * i), {}).status, 201);
  const c = "9.9.9.9", m = make(clock);
  for (let i = 0; i < LIMITS.helper; i++) m.core.handle("POST", "/api/helpers", {}, north(100), c);
  assert.equal(m.core.handle("POST", "/api/helpers", {}, north(100), c).status, 429);
});

test("helpers on the Node server: opt in, SOS, inbox, going over HTTP", async () => {
  process.env.GHC_STORE = path.join(os.tmpdir(), `ghc-helpers-${process.pid}.json`);
  const { createServer } = require("../server/server.js");
  const srv = createServer().listen(0), base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, body) => fetch(base + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    const rules = await j("/api/helpers");
    assert.equal(rules.body.rules.radiusM, 2000); assert.equal(rules.body.rules.maxPerAlert, 5); assert.equal(rules.body.rules.ttlHours, 12);
    const spot = { lat: 21.4 + Math.random() / 10, lon: 86.7 };   // away from the other server test's crashes
    const h = (await j("/api/helpers", { lat: spot.lat + 0.005, lon: spot.lon, trained: true })).body;
    assert.ok(h.id && h.key);
    const sos = await j("/api/incidents", { ...spot, severity: "critical", t: Date.now() });
    assert.equal(sos.status, 201); assert.equal(sos.body.incident.helpers.notified, 1);
    const box = await j(`/api/helpers/${h.id}/inbox`, { key: h.key });
    assert.equal(box.status, 200); assert.equal(box.body.notices.length, 1); assert.equal(box.body.notices[0].lat, undefined);
    const go = await j(`/api/helpers/${h.id}/going`, { key: h.key, notice: box.body.notices[0].id });
    assert.equal(go.body.state, "going"); assert.equal(go.body.lat, spot.lat);
    const desk = (await j(`/api/incidents/${sos.body.incident.id}`)).body;
    assert.deepEqual([desk.helpers.notified, desk.helpers.going], [1, 1]);
    assert.equal((await j(`/api/helpers/${h.id}/withdraw`, { key: h.key })).body.withdrawn, true);
  } finally { srv.close(); }
});

test("helper page, judge demo control and desk: scripts parse, every text key exists in six languages, SIMULATED is labelled", () => {
  const fs = require("fs"), read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8"), I = require("../lib/i18n.js");
  const scripts = html => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const f of ["public/helper.html", "public/help.html", "public/demo.html", "public/hospital.html"]) for (const s of scripts(read(f))) assert.doesNotThrow(() => new Function(s), f);
  const page = read("public/helper.html");
  const used = new Set([...page.matchAll(/(?:data-i18n="|T\(")(helper\.[\w.]*\w)"/g)].map(m => m[1]).concat(Object.values(HP.KIND).map(k => "helper.kind." + k)));
  assert.ok(used.size >= 20);
  for (const k of used) for (const lang of Object.keys(I.LANGS)) assert.ok(I.STRINGS[lang][k], `${lang} ${k}`);
  assert.match(page, /<script src="lib\/i18n\.js"><\/script><script src="lib\/firstaid\.js"><\/script>/, "law note comes from lib/firstaid.js");
  assert.match(page, /F\.LAW_CITES\.rights\[0\]/);
  assert.doesNotMatch(page, /name="(name|phone)"|type="tel"/, "the opt-in asks for no name or phone");
  assert.match(I.STRINGS.en["helper.privacy"], /No name, no phone number, no account/);
  assert.match(I.STRINGS.en["helper.untested"], /not been tested with real helpers/);
  const demo = read("public/demo.html");
  assert.match(demo, /<button type="button" class="ghost" id="helpAdd" aria-describedby="helpNote">Add simulated helpers<\/button>/);
  assert.match(demo, /id="helpLive" role="status" aria-live="polite"/);
  assert.match(demo, /simulated: true/, "the demo's helpers are registered as SIMULATED");
  assert.equal((demo.match(/<li id="g\d">/g) || []).length, 5, "the 5-step guide is unchanged");
  assert.match(read("public/hospital.html"), /Nearby helpers: notified \$\{\+h\.notified \|\| 0\}, going \$\{\+h\.going \|\| 0\}/);
  assert.match(read("public/help.html"), /href="helper\.html" id="helperLink"/);
  assert.match(read("tools/build-static.js"), /lib\/helpers\.js"><\/script><script src="lib\/core\.js"/, "the live demo loads lib/helpers.js before lib/core.js");
});
