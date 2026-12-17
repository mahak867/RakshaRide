// SMS SOS code (GHC2 with CRC-16, GHC1 still read), firmware parity, and the signed SMS gateway webhook
// (lib/sms-gateway.js + POST /api/sms-gateway). Webhook payloads here are hand-written from the app's docs, not
// captured from a real phone.
const test = require("node:test"), assert = require("node:assert"), os = require("os"), path = require("path"), fs = require("fs");
const crypto = require("crypto"), { execFileSync, spawnSync } = require("child_process");
const KEY = "test-signing-key-123";
process.env.GHC_STORE = path.join(os.tmpdir(), `rr-sms-${process.pid}.json`);
process.env.RR_SMS_GATEWAY_KEY = KEY;
const T = require("../lib/triage.js");
const G = require("../lib/sms-gateway.js");
const { createCore } = require("../lib/core.js");
const HOSPITALS = require("../data/hospitals.json").hospitals;

const sos = (o = {}) => ({ lat: 20.30051, lon: 85.84401, t: Date.now(), severity: "critical", blood: "B+", riderId: "a1b2c3d4e5", ...o });
const hook = (message, o = {}) => JSON.stringify({ deviceId: "ffffffffceb0b1db0000018e937c815b", event: "sms:received", id: o.id || crypto.randomBytes(8).toString("hex"),
  payload: { messageId: o.messageId || crypto.randomBytes(6).toString("hex"), message, sender: o.sender || "+919876543210", recipient: null, simNumber: 1,
    receivedAt: "2026-12-17T10:00:00.000+05:30" }, webhookId: "LreFUt-Z3sSq0JufY9uWB", ...(o.event ? { event: o.event } : {}) });
const signed = (raw, key = KEY, ts = Math.floor(Date.now() / 1000)) => ({ "Content-Type": "application/json", "X-Timestamp": String(ts), "X-Signature": G.sign(key, raw, ts) });

// ---------------- the code ----------------
test("GHC2: CRC-16/CCITT-FALSE check value, round trip, at most 160 GSM-7 characters", () => {
  assert.equal(T.crc16("123456789"), "29B1");
  const s = T.encodeSms(sos({ t: 1765000000000 }));
  assert.match(s, /^GHC2\|20\.30051,85\.84401\|1765000000\|C\|B\+\|a1b2c3d4e5\|[0-9A-F]{4} SOS road crash\. Map: https:\/\/maps\.google\.com\/\?q=20\.30051,85\.84401$/);
  const c = T.checkSms(s);
  assert.equal(c.ok, true); assert.equal(c.version, 2); assert.equal(c.checked, true);
  assert.deepEqual(c.sos, { lat: 20.30051, lon: 85.84401, t: 1765000000000, severity: "critical", blood: "B+", riderId: "a1b2c3d4e5", via: "sms" });
  // longest fields: the pipes count twice in GSM-7 (escape + character)
  const long = T.encodeSms({ lat: -89.99999, lon: -179.99999, t: 9999999999000, severity: "minor", blood: "AB-", riderId: "x".repeat(40) });
  assert.ok(T.smsSeptets(long) <= 160, T.smsSeptets(long)); assert.equal(T.checkSms(long).ok, true);
  // a field that would break the code is cleaned
  const odd = T.checkSms(T.encodeSms(sos({ blood: "B | +", riderId: "a b|c" })));
  assert.equal(odd.sos.blood, "B+"); assert.equal(odd.sos.riderId, "abc");
  assert.equal(T.checkSms(T.encodeSms(sos({ blood: null, riderId: null }))).sos.riderId, null);
});

test("GHC2: any single changed character in the code is caught by the checksum", () => {
  const s = T.encodeSms(sos({ t: 1765000000000 })), end = s.indexOf(" ") - 5;   // up to the "|" before the CRC
  let caught = 0, tried = 0;
  for (let i = 5; i < end; i++) {
    const ch = s[i]; if (!/[0-9A-Za-z]/.test(ch)) continue;
    const alt = /[0-9]/.test(ch) ? String((+ch + 3) % 10) : ch === "C" ? "S" : ch === "B" ? "A" : ch === "a" ? "b" : "z";
    const bad = s.slice(0, i) + alt + s.slice(i + 1); tried++;
    const c = T.checkSms(bad);
    if (!c.ok && c.error === "checksum") caught++;
  }
  assert.ok(tried > 30); assert.equal(caught, tried);
  assert.equal(T.checkSms(s.replace(/\|[0-9A-F]{4} /, "| ")).ok, false);   // CRC cut off
  assert.equal(T.checkSms(s.replace(/\|([0-9A-F]{4}) /, "| ")).error, "no_code");
  assert.equal(T.checkSms(s.replace(/\|[0-9A-F]{4} /, " ")).error, "missing_checksum");
  assert.equal(T.decodeSms(s.replace(/\|[0-9A-F]{4} /, "|0000 ")), null);
});

test("GHC1 (older firmware, no checksum) is still read; bad places and plain texts are not", () => {
  const v1 = "GHC1|20.29630,85.82450|1765000000|S|-|unit-001 https://maps.google.com/?q=20.29630,85.82450";
  const c = T.checkSms(v1);
  assert.equal(c.ok, true); assert.equal(c.version, 1); assert.equal(c.checked, false); assert.equal(c.sos.riderId, "unit-001");
  assert.equal(T.checkSms("hello, your recharge is due").error, "no_code");
  assert.equal(T.checkSms("GHC1|95.00000,85.00000|1765000000|S|-|u1 x").error, "range");
  assert.equal(T.checkSms("GHC1|0.00000,0.00000|0|S|-|u1 x").error, "range");   // no GPS fix yet
  assert.equal(T.decodeSms(null), null);
});

// ---------------- firmware parity ----------------
const gxx = spawnSync("g++", ["--version"]).status === 0;
test("C++ sms_code.h and lib/triage.js write exactly the same SMS", { skip: !gxx && "g++ not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-sms-")), bin = path.join(dir, "sms_replay");
  execFileSync("g++", ["-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-I", path.join(__dirname, "../hardware/crash-unit"),
    path.join(__dirname, "../hardware/test/sms_replay.cpp"), "-o", bin]);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const cases = [["20.300512", "85.844013", "1765000000", "C", "B+", "a1b2c3d4e5"], ["20.1", "85.1", "0", "S", "-", "unit-001"],
    ["-89.999999", "-179.999999", "4294967295", "M", "AB-", "abcdefghijklmnopqrst"]];
  for (let k = 0; k < 200; k++) cases.push([(19 + rnd() * 3).toFixed(6), (84 + rnd() * 3).toFixed(6), String(1.7e9 + Math.floor(rnd() * 1e8)),
    "CSM"[k % 3], ["-", "O+", "A-", "AB+"][k % 4], ["-", "unit-001", "r" + k.toString(36) + "x9"][k % 3]]);
  const cc = execFileSync(bin, { input: cases.map(c => c.join(" ")).join("\n") + "\n" }).toString().trim().split("\n");
  const js = cases.map(([lat, lon, ep, sev, blood, rider]) => T.encodeSms({ lat: +lat, lon: +lon, t: +ep * 1000, severity: { C: "critical", S: "serious", M: "minor" }[sev], blood: blood === "-" ? null : blood, riderId: rider === "-" ? null : rider }));
  assert.deepStrictEqual(cc, js);
  for (const s of cc) { assert.ok(T.smsSeptets(s) <= 160); assert.equal(T.checkSms(s).ok, true, s); }
  fs.rmSync(dir, { recursive: true, force: true });
});

test("firmware sends the GHC2 text built by sms_code.h", () => {
  const ino = fs.readFileSync(path.join(__dirname, "../hardware/crash-unit/crash-unit.ino"), "utf8");
  assert.match(ino, /#include "sms_code\.h"/); assert.match(ino, /rr::formatSosSms\(/); assert.doesNotMatch(ino, /"GHC1\|/);
});

// ---------------- the webhook signature ----------------
test("webhook verifier: signature, clock window, other events, sender list", () => {
  const v = G.verifier({ key: KEY }), raw = hook(T.encodeSms(sos())), now = Date.now();
  const good = v(raw, signed(raw), now);
  assert.equal(good.ok, true); assert.equal(good.sms.sender, "9876543210"); assert.match(good.sms.text, /^GHC2\|/);
  assert.equal(v(raw, signed(raw, "wrong-key"), now).status, 401);
  assert.equal(v(raw + " ", signed(raw), now).status, 401, "body changed after signing");
  assert.equal(v(raw, signed(raw, KEY, Math.floor(now / 1000) - 600), now).status, 401, "10 minutes old");
  assert.equal(v(raw, { "X-Timestamp": String(Math.floor(now / 1000)) }, now).status, 401, "no signature");
  const other = hook("x", { event: "sms:sent" });
  assert.equal(v(other, signed(other), now).ignored, true);
  assert.equal(G.verifier({})(raw, signed(raw), now).status, 503, "no key: closed");
  const only = G.verifier({ key: KEY, allowedSenders: "+91 98765 43210, 09000000001" });
  assert.equal(only(raw, signed(raw), now).ok, true);
  const stranger = hook(T.encodeSms(sos()), { sender: "+919111111111" });
  assert.equal(only(stranger, signed(stranger), now).ignored, true);
  assert.match(only(stranger, signed(stranger), now).error, /RR_SMS_ALLOWED_SENDERS/);
});

// ---------------- the endpoint ----------------
test("POST /api/sms-gateway: valid, wrong secret, corrupted checksum, duplicates, plain text", async () => {
  const { createServer, db } = require("../server/server.js");
  const srv = createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (raw, headers) => { const r = await fetch(base + "/api/sms-gateway", { method: "POST", headers, body: raw }); return { status: r.status, body: await r.json() }; };
  const j = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    // 1. a valid signed SOS raises an alert through the normal path (hospital chosen, via SMS)
    const raw1 = hook(T.encodeSms(sos({ riderId: "unit-777" })), { messageId: "m-1", id: "e-1" });
    const a = await post(raw1, signed(raw1));
    assert.equal(a.status, 201, JSON.stringify(a.body)); assert.equal(a.body.accepted, true); assert.equal(a.body.checked, true); assert.ok(a.body.hospitalName);
    const inc = db.incidents.find(i => i.id === a.body.incidentId);
    assert.equal(inc.via, "sms"); assert.equal(inc.severity, "critical"); assert.equal(inc.blood, "B+");
    assert.ok(inc.timeline.some(x => /SMS gateway phone \(checksum ok\)/.test(x.what)));

    // 2. the app delivers the same webhook again: same alert, nothing new
    const again = await post(raw1, signed(raw1));
    assert.equal(again.status, 200); assert.equal(again.body.duplicate, true); assert.equal(again.body.incidentId, inc.id);
    // 3. the unit resends the SMS (new message id): createIncident's own rule (same rider id within 2 min)
    const raw3 = hook(T.encodeSms(sos({ riderId: "unit-777" })));
    const resend = await post(raw3, signed(raw3));
    assert.equal(resend.body.duplicate, true); assert.equal(resend.body.incidentId, inc.id);
    const n = db.incidents.length;

    // 4. wrong secret / no signature / corrupted checksum: refused, nothing raised
    const raw4 = hook(T.encodeSms(sos({ lat: 20.4, riderId: "unit-888" })));
    assert.equal((await post(raw4, signed(raw4, "not-the-key"))).status, 401);
    assert.equal((await post(raw4, { "Content-Type": "application/json" })).status, 401);
    const bad = T.encodeSms(sos({ lat: 20.4, riderId: "unit-888" })).replace("20.40000", "20.41000");
    const raw5 = hook(bad); const c = await post(raw5, signed(raw5));
    assert.equal(c.status, 200, "answered 2xx so the app does not retry it"); assert.equal(c.body.accepted, false); assert.equal(c.body.rejected, "checksum");
    // 5. an ordinary text to the gateway SIM: answered 200 (no retry), nothing raised
    const raw6 = hook("Dear customer, your pack expires today");
    const plain = await post(raw6, signed(raw6));
    assert.equal(plain.status, 200); assert.equal(plain.body.accepted, false); assert.equal(plain.body.rejected, "no_code");
    assert.equal(db.incidents.length, n);

    // 6. the rider's online SOS arrived first; the crash unit's SMS for the same crash (unit id, 200 m away) adds a line
    const t = Date.now();
    const online = await j("/api/incidents", { lat: 20.2000, lon: 85.7000, severity: "serious", t, riderId: "phone-rider-1" });
    assert.equal(online.status, 201);
    const raw7 = hook(T.encodeSms({ lat: 20.2015, lon: 85.7008, t: t + 20e3, severity: "serious", riderId: "unit-001" }));
    const same = await post(raw7, signed(raw7));
    assert.equal(same.status, 200); assert.equal(same.body.duplicate, true); assert.equal(same.body.incidentId, online.body.incident.id);
    assert.ok(db.incidents.find(i => i.id === online.body.incident.id).timeline.some(x => /also arrived by SMS/.test(x.what)));
    assert.equal(db.incidents.length, n + 1);

    // 7. the old open webhook now also refuses a corrupted GHC2 code and reads GHC1
    assert.equal((await j("/api/sms-inbound", { from: "+91", body: bad })).status, 422);
    assert.equal((await j("/api/sms-inbound", { from: "+91", body: "GHC1|20.60000,85.60000|0|S|-|unit-002 x" })).status, 201);
    assert.equal((await fetch(base + "/api/sms-gateway")).status, 405);
  } finally { srv.close(); fs.rmSync(process.env.GHC_STORE, { force: true }); }
});

test("SMS gateway rate limits and fails closed without a key", () => {
  let clock = Date.now();
  const mk = smsVerify => createCore({ hospitals: HOSPITALS, db: {}, randomBytes: n => crypto.randomBytes(n), now: () => clock, simulatedFleet: false, simulatedHelpers: false, smsVerify });
  assert.equal(mk(null).smsGateway("{}", {}, "1.2.3.4").status, 503);
  const core = mk(G.verifier({ key: KEY }));
  const sendOne = (k, sender = "+919876543210", client = "1.2.3.4") => {
    const raw = hook(T.encodeSms(sos({ lat: 20 + k * 0.05, riderId: "u" + k })), { sender });
    return core.smsGateway(raw, signed(raw, KEY, Math.floor(clock / 1000)), client).status;
  };
  // one sender phone: 6 SOS codes per 10 minutes
  const codes = Array.from({ length: 7 }, (_, k) => sendOne(k));
  assert.deepEqual(codes.slice(0, 6), [201, 201, 201, 201, 201, 201]); assert.equal(codes[6], 429);
  // unsigned or wrongly signed requests: 30 per 10 minutes from one address
  const core2 = mk(G.verifier({ key: KEY }));
  const st = Array.from({ length: 31 }, () => core2.smsGateway("{}", signed("{}", "bad"), "5.6.7.8").status);
  assert.equal(st[0], 401); assert.equal(st[30], 429);
  // texts flooding the gateway SIM do not use up the gateway's budget: a real SOS from another phone still gets in
  for (let k = 0; k < 40; k++) { const raw = hook("spam " + k, { sender: "+91900000" + String(k).padStart(4, "0") }); assert.equal(core2.smsGateway(raw, signed(raw, KEY, Math.floor(clock / 1000)), "9.9.9.9").status, 200); }
  const real = hook(T.encodeSms(sos({ riderId: "u-real" })));
  assert.equal(core2.smsGateway(real, signed(real, KEY, Math.floor(clock / 1000)), "9.9.9.9").status, 201);
  clock += 11 * 60e3;
  assert.equal(sendOne(20), 201, "window slides");
});
