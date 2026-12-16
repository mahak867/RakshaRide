const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const S = require("../lib/sign.js");

test("sign: SHA-256 matches the FIPS test vectors and Node's crypto", () => {
  assert.equal(S.sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(S.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(S.sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"), "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  for (let n = 0; n < 300; n += 7) {   // every padding case around the 55/56/64-byte block edges
    const b = crypto.randomBytes(n);
    assert.equal(S.sha256Hex(new Uint8Array(b)), crypto.createHash("sha256").update(b).digest("hex"), "length " + n);
  }
  const text = "ଦୁର୍ଘଟଣା 🚑 दुर्घटना accident";   // UTF-8, including a surrogate pair
  assert.equal(S.sha256Hex(text), crypto.createHash("sha256").update(text, "utf8").digest("hex"));
});

test("sign: HMAC-SHA256 matches RFC 4231 and Node's crypto; base64url round trip", () => {
  assert.equal(S.hex(S.hmac(new Uint8Array(20).fill(0x0b), "Hi There")), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
  assert.equal(S.hex(S.hmac("Jefe", "what do ya want for nothing?")), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
  const long = new Uint8Array(131).fill(0xaa);   // key longer than the block: hashed first
  assert.equal(S.hex(S.hmac(long, "Test Using Larger Than Block-Size Key - Hash Key First")), "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
  for (let i = 0; i < 40; i++) {
    const key = crypto.randomBytes(32), msg = crypto.randomBytes(i * 13).toString("base64");
    const k64 = key.toString("base64url");
    assert.deepEqual(S.b64urlDecode(k64), new Uint8Array(key));
    assert.equal(S.b64urlEncode(new Uint8Array(key)), k64);
    assert.equal(S.hmacHex(k64, msg), crypto.createHmac("sha256", key).update(msg).digest("hex"));
  }
  assert.equal(S.b64urlDecode("not base64!"), null);
});

test("sign: headers verify; tampering, wrong key, old time and replays are refused", () => {
  const key = crypto.randomBytes(32).toString("base64url"), deviceId = "d-0123456789abcdef", now = 1.8e12;
  const body = JSON.stringify({ lat: 20.3, lon: 85.8, t: now });
  const h = S.headers({ deviceId, key, method: "post", path: "/api/incidents", body, time: now - 1000, nonce: "n0nce-n0nce-n0nce-1" });
  assert.deepEqual(Object.keys(h), ["X-RR-Device", "X-RR-Time", "X-RR-Nonce", "X-RR-Signature"]);
  const seen = new Map(), keyOf = id => (id === deviceId ? key : null);
  const ctx = (o = {}) => ({ method: "POST", path: "/api/incidents", raw: body, keyOf, seen, now, ...o });
  const sig = S.pick(h);
  assert.deepEqual(S.pick({ "x-rr-device": deviceId, "x-rr-time": "1", "x-rr-nonce": "n", "x-rr-signature": "s" }).deviceId, deviceId);   // Node's lower-case headers
  assert.equal(S.pick({ "Content-Type": "application/json" }), null);

  assert.equal(S.check(sig, ctx({ raw: body.replace("20.3", "20.4") })).error, "bad signature", "body changed in transit");
  assert.equal(S.check(sig, ctx({ path: "/api/provisional" })).error, "bad signature", "same signature on another route");
  assert.equal(S.check(sig, ctx({ keyOf: () => crypto.randomBytes(32).toString("base64url") })).error, "bad signature");
  assert.equal(S.check(sig, ctx({ keyOf: () => null })).reregister, true);
  assert.equal(S.check({ ...sig, nonce: "short" }, ctx()).status, 401);
  const old = S.check(sig, ctx({ now: now + 5 * 60e3 + 1 }));
  assert.equal(old.status, 401); assert.match(old.error, /5 minutes/); assert.equal(old.serverTime, now + 5 * 60e3 + 1);
  assert.equal(seen.size, 0, "refused messages do not use up the nonce");

  assert.deepEqual(S.check(sig, ctx()), { ok: true, deviceId });
  const again = S.check(sig, ctx({ now: now + 60e3 }));
  assert.equal(again.status, 409); assert.match(again.error, /replayed/);
  // after the window the nonce is forgotten, but the time check refuses the old message anyway
  assert.equal(S.check(sig, ctx({ now: now + 6 * 60e3 })).status, 401);
  const fresh = S.headers({ deviceId, key, method: "POST", path: "/api/incidents", body, time: now + 6 * 60e3, nonce: "n0nce-n0nce-n0nce-2" });
  assert.equal(S.check(S.pick(fresh), ctx({ now: now + 6 * 60e3 })).ok, true);
  assert.equal(seen.size, 1, "nonces older than the window are pruned");
});
