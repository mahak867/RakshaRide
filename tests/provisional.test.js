const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const make = (clock, extra = {}) => { const db = {}; return { db, core: createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), now: () => clock.t, ...extra }) }; };

test("provisional: a phone that goes silent after an impact becomes an alert after 30 s", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/provisional", {}, { lat: 20.3, lon: 85.84, peakG: 9 }).json;
  assert.equal(r.state, "held");
  clock.t += 5e3; assert.equal(core.handle("POST", `/api/provisional/${r.id}/beat`, {}, { key: r.key }).status, 200);
  assert.equal(core.handle("POST", `/api/provisional/${r.id}/beat`, {}, { key: "wrong" }).status, 403);
  clock.t += 20e3; assert.equal(core.tick().length, 0, "still beating within 30 s");
  assert.equal(db.incidents.length, 0, "a held record is never shown");
  clock.t += 11e3; const out = core.tick();
  assert.equal(out.length, 1); assert.equal(db.incidents.length, 1); assert.equal(db.incidents[0].via, "provisional");
  const late = core.handle("POST", `/api/provisional/${r.id}/withdraw`, {}, { key: r.key }).json;
  assert.equal(late.state, "promoted"); assert.ok(db.incidents[0].riderOk.late, "late I'm OK is passed on, alert stays open");
});

test("provisional: I'm OK withdraws it and nothing is kept", () => {
  const clock = { t: 1.8e12 }, { core, db } = make(clock);
  const r = core.handle("POST", "/api/provisional", {}, { lat: 20.3, lon: 85.84 }).json;
  assert.equal(core.handle("POST", `/api/provisional/${r.id}/withdraw`, {}, { key: r.key }).json.state, "withdrawn");
  clock.t += 120e3; assert.equal(core.tick().length, 0); assert.equal(db.provisional.length, 0); assert.equal(db.incidents.length, 0);
});

test("desk tokens: alerts need a desk link when tokens are set, open in the demo when not", () => {
  const clock = { t: 1.8e12 };
  const open = make(clock).core; assert.equal(open.handle("GET", "/api/desk/whoami").json.required, false);
  const { core } = make(clock, { deskTokens: { "s3cret-control": "*" } });
  assert.equal(core.handle("GET", "/api/desk/whoami").json.required, true);
  assert.equal(core.handle("GET", "/api/desk/whoami", {}, {}, null, { headers: { authorization: "Bearer s3cret-control" } }).json.role, "control");
  assert.equal(core.handle("GET", "/api/desk/whoami", {}, {}, null, { headers: { authorization: "Bearer nope" } }).json.role, null);
});
