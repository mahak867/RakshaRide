// Assisted carry-out over Bluetooth (lib/carryout.js, POST /api/carryout in lib/core.js, firmware USE_CARRYOUT):
// the crash unit's record read by a passer-by's phone, kept in the browser and uploaded when online.
// No Bluetooth here: the read is faked with the same bytes the firmware would serve. Not tested on hardware.
const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const C = require("../lib/carryout.js"), T = require("../lib/triage.js");
const { createCore, LIMITS } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;
const INO = fs.readFileSync(path.join(__dirname, "..", "hardware", "crash-unit", "crash-unit.ino"), "utf8");

// The firmware builds the code with rr::formatSosSms (sms_code.h), which tests/sms-gateway.test.js checks is
// byte-for-byte the same as lib/triage.js encodeSms; so the JS encoder stands in for the unit here.
const unitCode = ({ lat = 20.29971, lon = 85.86262, epoch = 1796918134, sev = "C", unit = "unit-001" } = {}) =>
  T.encodeSms({ lat, lon, t: epoch * 1000, severity: sev === "C" ? "critical" : "serious", blood: null, riderId: unit });
const bytes = s => new DataView(new TextEncoder().encode(s).buffer);
const memStore = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

function make(clock) {
  const db = {};
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: () => {}, now: () => clock.t });
  const post = (p, b, c = null) => core.handle("POST", p, {}, b, c);
  return { core, db, post };
}

test("carry-out: the firmware advertises the same service and record UUIDs as the page asks for", () => {
  const def = name => (new RegExp(`#define ${name} "([0-9a-f-]+)"`).exec(INO) || [])[1];
  assert.equal(def("CARRY_SVC_UUID"), C.SERVICE_UUID);
  assert.equal(def("CARRY_REC_UUID"), C.RECORD_UUID);
  assert.notEqual(C.SERVICE_UUID, def("SVC_UUID"), "a service of its own, not the rider app's");
  for (const u of [C.SERVICE_UUID, C.RECORD_UUID]) assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "a full 128-bit UUID in lower case (Web Bluetooth needs that)");
  assert.match(INO, /BLEDevice::init\("RakshaRide-Unit"\)/); assert.match(INO, /BLE\.begin\("RakshaRide-Unit"\)/);
  assert.ok("RakshaRide-Unit".startsWith(C.NAME_PREFIX));
  assert.match(INO, /#define USE_CARRYOUT 1/, "on by default; hardware/compile-all.sh also builds it off");
  assert.match(INO, /CARRY_MAX_MIN = \d+/, "advertising has a time limit");
  assert.deepEqual(C.requestOptions(), { filters: [{ services: [C.SERVICE_UUID] }], optionalServices: [C.SERVICE_UUID] }, "the chooser offers only units offering a record");
});

test("carry-out: the firmware's code is the SMS code, fits 160 characters and decodes with the shared decoder", () => {
  assert.match(INO, /bool buildCode[\s\S]{0,200}rr::formatSosSms\(/, "the Bluetooth record and the SMS share one builder");
  const s = unitCode();
  assert.ok(s.length <= 160, s.length + " characters");
  assert.ok(T.checkSms(s).ok, "checksum verifies");
  assert.deepEqual(T.decodeSms(s), { lat: 20.29971, lon: 85.86262, t: 1796918134000, severity: "critical", blood: null, riderId: "unit-001", via: "sms" });
  const none = unitCode({ lat: 0, lon: 0, epoch: 0, sev: "S" });
  assert.match(none, /^GHC2\|0\.00000,0\.00000\|0\|S\|-\|unit-001\|[0-9A-F]{4} /);
  assert.equal(T.checkSms(none).error, "range", "an SMS with no place is refused");
  assert.equal(T.decodeSms(none, { allowNoFix: true }).lat, 0, "carry-out takes it: the reading phone gives the place");
});

test("carry-out: reading bytes from the unit (NUL end, junk bytes, nothing)", () => {
  const raw = new Uint8Array([...new TextEncoder().encode("GHC1|1.00000,2.00000|5|S|-|u1"), 0, 65, 66]);
  assert.equal(C.textOf(new DataView(raw.buffer)), "GHC1|1.00000,2.00000|5|S|-|u1", "stops at the C string end");
  assert.equal(C.textOf(raw.buffer), "GHC1|1.00000,2.00000|5|S|-|u1");
  assert.equal(C.textOf(new Uint8Array([71, 200, 72])), "G H");
  assert.equal(C.textOf(new Uint8Array(400).fill(65)).length, 200, "capped");
  assert.equal(C.textOf(null), ""); assert.equal(C.textOf({}), "");
  assert.equal(C.fromRead(bytes("")).why, "empty");
  assert.equal(C.fromRead(bytes("hello")).why, "not_ghc1");
  assert.equal(C.fromRead(bytes("hello")).status, "invalid");
});

test("carry-out: a record keeps the unit's place and time, or says where they came from", () => {
  const readAt = 1796918134000 + 6 * 60e3, here = { lat: 20.3, lon: 85.81, acc: 12 };
  const r = C.fromRead(bytes(unitCode()), { readAt, here });
  assert.equal(r.status, "waiting"); assert.equal(r.locationFrom, "unit"); assert.equal(r.timeFrom, "unit");
  const d = C.describe(r);
  assert.equal(d.minutesAgo, 6); assert.equal(d.unit, "unit-001"); assert.equal(d.severity, "critical"); assert.match(d.map, /q=20\.29971,85\.86262$/);

  const nofix = C.fromRead(bytes(unitCode({ lat: 0, lon: 0, epoch: 0 })), { readAt, here });
  assert.equal(nofix.locationFrom, "this_phone"); assert.equal(nofix.decoded.lat, 20.3);
  assert.equal(nofix.timeFrom, "read_time"); assert.equal(nofix.decoded.t, readAt);
  assert.deepEqual(C.uploadBody(nofix), { code: nofix.code, readAt, lat: 20.3, lon: 85.81, locationFrom: "this_phone" });
  assert.deepEqual(C.uploadBody(r), { code: r.code, readAt }, "the unit's own place is in the code: no phone place sent");

  const blind = C.fromRead(bytes(unitCode({ lat: 0, lon: 0 })), { readAt });
  assert.equal(blind.status, "needs_location"); assert.equal(C.describe(blind).map, null);
  assert.equal(C.pending([blind]).length, 0, "not uploaded without a place");
  assert.equal(C.addLocation(blind, { lat: 20.31, lon: 85.82 }), true);
  assert.equal(blind.status, "waiting"); assert.equal(blind.locationFrom, "this_phone");
  assert.equal(C.addLocation(r, here), false, "a record with the unit's place is never moved");
});

test("carry-out: kept in this browser, one record per code, oldest uploaded dropped first", () => {
  const st = memStore(), readAt = Date.now();
  let list = C.load(st);
  assert.deepEqual(list, []);
  const a = C.fromRead(bytes(unitCode()), { readAt });
  ({ list } = C.add(list, a));
  const again = C.add(list, C.fromRead(bytes(unitCode()), { readAt: readAt + 5000 }));
  assert.equal(again.added, false); assert.equal(again.rec, a, "the first read is kept"); list = again.list;
  assert.equal(C.add(list, C.fromRead(bytes("junk"))).added, false, "invalid reads are not kept");
  C.save(st, list);
  assert.equal(C.load(st)[0].code, a.code);
  st.setItem(C.STORAGE_KEY, "{not json"); assert.deepEqual(C.load(st), []);
  let many = [];
  for (let i = 0; i < C.MAX_KEPT + 3; i++) {
    const r = C.fromRead(bytes(unitCode({ epoch: 1796918000 + i })), { readAt });
    if (i === 1) r.status = "uploaded";
    many = C.add(many, r).list;
  }
  assert.equal(many.length, C.MAX_KEPT);
  assert.ok(!many.some(r => r.decoded.t === 1796918001000), "the uploaded one went first");
  assert.ok(many.some(r => r.decoded.t === (1796918000 + C.MAX_KEPT + 2) * 1000), "the newest read is kept");
});

test("carry-out: upload waits for the network, keeps failures for the next try", async () => {
  const rec = () => C.fromRead(bytes(unitCode()), { readAt: Date.now() });
  const list = [rec()];
  let calls = 0;
  assert.equal((await C.flush(list, { online: false, post: () => { calls++; } })).changed, 0); assert.equal(calls, 0, "offline: nothing tried");
  await C.flush(list, { post: async () => { throw new Error("Failed to fetch"); } });
  assert.equal(list[0].status, "error"); assert.equal(list[0].error, "Failed to fetch");
  await C.flush(list, { post: async () => ({ status: 429, json: { error: "too many" } }) });
  assert.equal(list[0].status, "error", "rate limited: tried again later");
  await C.flush(list, { post: async (p, b) => { assert.equal(p, "api/carryout"); assert.equal(b.code, list[0].code); return { status: 201, json: { code: "AB12CD", hospitalName: "H", etaMin: 9, token: "tok" } }; } });
  assert.equal(list[0].status, "uploaded"); assert.equal(list[0].alert.code, "AB12CD"); assert.equal(list[0].alert.token, "tok");
  calls = 0; await C.flush(list, { post: async () => { calls++; } }); assert.equal(calls, 0, "never uploaded twice");
  const dup = [rec()]; await C.flush(dup, { post: async () => ({ status: 200, json: { duplicate: true, code: "XY" } }) });
  assert.equal(dup[0].status, "duplicate"); assert.equal(dup[0].alert.code, "XY");
  const bad = [rec()]; await C.flush(bad, { post: async () => ({ status: 422, json: { error: "not a RakshaRide crash record" } }) });
  assert.equal(bad[0].status, "rejected"); assert.equal(C.pending(bad).length, 0, "the server will never take it: not retried");
});

test("carry-out API: raised as a crash-unit alert, merged with the unit's SMS for the same crash", () => {
  const clock = { t: 1796918134000 + 10 * 60e3 }, m = make(clock);
  const code = unitCode({ epoch: 1796918134 });
  const r = m.post("/api/carryout", { code, readAt: clock.t - 4 * 60e3 }, "198.51.100.7");
  assert.equal(r.status, 201); assert.equal(r.json.duplicate, false); assert.ok(r.json.token, "the phone that raised it gets the track link");
  const inc = m.db.incidents[0];
  assert.equal(inc.via, "device"); assert.equal(inc.t, 1796918134000, "crash time from the unit, not the upload time"); assert.equal(inc.severity, "critical");
  assert.equal(inc.lat, 20.29971); assert.equal(inc.carryout.locationFrom, "unit");
  assert.match(inc.timeline.at(-1).what, /carried out over Bluetooth by a passer-by's phone \(read 4 min before upload\)/);
  const again = m.post("/api/carryout", { code, readAt: clock.t }, "203.0.113.9");
  assert.equal(again.status, 200); assert.equal(again.json.duplicate, true); assert.equal(again.json.code, r.json.code);
  assert.equal(again.json.token, null, "a second phone does not get the track link");
  assert.equal(m.db.incidents.length, 1); assert.equal(inc.timeline.filter(x => /carried out/.test(x.what)).length, 1, "noted once");

  // The unit's SMS reached the gateway first: the carried-out record is the same crash.
  const m2 = make(clock);
  assert.equal(m2.post("/api/sms-inbound", { from: "+91", body: code }).status, 201);
  const r2 = m2.post("/api/carryout", { code, readAt: clock.t });
  assert.equal(r2.status, 200); assert.equal(r2.json.duplicate, true); assert.equal(m2.db.incidents.length, 1);
  assert.match(m2.db.incidents[0].timeline.at(-1).what, /carried out over Bluetooth.*same crash as this alert/);
});

test("carry-out API: no GPS fix or no clock on the unit, bad codes, rate limit", () => {
  const clock = { t: 1.8e12 }, m = make(clock);
  const blind = unitCode({ lat: 0, lon: 0, epoch: 0, unit: "unit-009" });
  assert.equal(m.post("/api/carryout", { code: blind, readAt: clock.t }).status, 422, "no place at all: refused, not guessed");
  const r = m.post("/api/carryout", { code: blind, readAt: clock.t - 60e3, lat: 20.31, lon: 85.82, locationFrom: "this_phone" });
  assert.equal(r.status, 201);
  const inc = m.db.incidents[0];
  assert.equal(inc.lat, 20.31); assert.equal(inc.t, clock.t - 60e3, "read time used"); assert.equal(inc.carryout.timeKnown, false);
  assert.match(inc.timeline.at(-1).what, /location from the passer-by's phone.*crash time unknown/);
  clock.t += 30 * 60e3;   // another passer-by half an hour later: same unit, alert still open, so the same crash
  const later = m.post("/api/carryout", { code: blind, readAt: clock.t, lat: 20.3101, lon: 85.8201 });
  assert.equal(later.json.duplicate, true); assert.equal(m.db.incidents.length, 1);
  for (const code of ["", "hello", 42, "GHC1|x".repeat(50), null]) assert.equal(m.post("/api/carryout", { code }).status, 422, String(code).slice(0, 20));
  const m3 = make(clock), statuses = [];
  for (let i = 0; i < LIMITS.carryout + 1; i++) statuses.push(m3.post("/api/carryout", { code: unitCode({ epoch: 1799000000 + i * 1000, unit: "u" + i }) }, "192.0.2.5").status);
  assert.equal(statuses.filter(s => s === 201).length, LIMITS.carryout); assert.equal(statuses.at(-1), 429);
});

test("carry-out: page logic end to end against the API (read, keep, offline, upload)", async () => {
  const clock = { t: Date.now() }, m = make(clock), st = memStore();
  const epoch = Math.round((clock.t - 5 * 60e3) / 1000);
  const fakeBt = {
    async requestDevice(opts) {
      assert.deepEqual(opts.filters, [{ services: [C.SERVICE_UUID] }]);
      const dev = { name: "RakshaRide-Unit", disconnected: 0, gatt: { connect: async () => ({
        getPrimaryService: async u => { assert.equal(u, C.SERVICE_UUID); return { getCharacteristic: async c => { assert.equal(c, C.RECORD_UUID); return { readValue: async () => bytes(unitCode({ epoch })) }; } }; },
      }), disconnect: () => { dev.disconnected++; } } };
      fakeBt.dev = dev; return dev;
    },
  };
  assert.equal(C.supported({ bluetooth: fakeBt }), true);
  assert.equal(C.supported({}), false); assert.equal(C.supported(undefined), false); assert.equal(C.supported({ bluetooth: {} }), false);
  const got = await C.readUnit(fakeBt);
  assert.equal(got.name, "RakshaRide-Unit"); assert.equal(fakeBt.dev.disconnected, 1, "the unit is freed for the next reader");
  let list = C.add(C.load(st), C.fromRead(got.value, { readAt: clock.t })).list; C.save(st, list);
  const post = async (p, b) => m.post("/" + p, b);
  await C.flush(list, { online: false, post }); C.save(st, list);
  assert.equal(C.load(st)[0].status, "waiting", "kept while offline");
  list = C.load(st); await C.flush(list, { online: true, post }); C.save(st, list);
  assert.equal(C.load(st)[0].status, "uploaded"); assert.equal(m.db.incidents.length, 1); assert.equal(m.db.incidents[0].via, "device");

  const broken = { requestDevice: async () => ({ name: "x", gatt: { connect: async () => ({ getPrimaryService: async () => { throw new Error("GATT Server is disconnected"); } }), disconnect() { broken.off = true; } } }) };
  await assert.rejects(C.readUnit(broken), /disconnected/); assert.equal(broken.off, true, "disconnects after a failed read too");
});
