/* Device-signed messages: SHA-256 and HMAC-SHA256 in plain JavaScript, plus the message format the rider app signs
 * and lib/core.js checks. Synchronous and dependency-free, so the same code runs on the Node server, inside the
 * in-browser demo backend (public/static-backend.js) and on the phone (WebCrypto's HMAC is async only).
 * tests/sign.test.js checks it against Node's crypto module.
 *
 *   RRSign.sha256Hex("abc")                       -> "ba7816bf..."
 *   RRSign.hmacHex(keyB64url, message)            -> 64 hex characters
 *   RRSign.headers({ deviceId, key, method, path, body, time, nonce })  -> the four X-RR-* request headers
 *   RRSign.check(headers, { method, path, raw, keyOf, seen, now })      -> { ok, deviceId } | { status, error }
 *
 * What is signed (version 1): "RR-SIG-1\n" + METHOD + "\n" + path + "\n" + time + "\n" + nonce + "\n" + raw body.
 * The raw body bytes are signed, not a re-serialised object, so any client (the phone, later the crash unit's
 * firmware) can sign exactly what it sends. A message is refused when its time is more than 5 minutes from the
 * server's clock or its nonce was already used by that device in the last 5 minutes (replay guard).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRSign = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const RULES = { version: 1, windowMs: 5 * 60e3, nonce: /^[A-Za-z0-9_-]{16,64}$/, device: /^d-[0-9a-f]{16}$/, sig: /^[0-9a-f]{64}$/ };
  const H = ["x-rr-device", "x-rr-time", "x-rr-nonce", "x-rr-signature"];

  function utf8(s) {
    if (typeof TextEncoder === "function") return new TextEncoder().encode(s);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; } }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  }
  const bytes = m => (typeof m === "string" ? utf8(m) : m instanceof Uint8Array ? m : Uint8Array.from(m));

  // ---------------- SHA-256 (FIPS 180-4) ----------------
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256(msg) {
    const m = bytes(msg), len = m.length, total = ((len + 9 + 63) >> 6) << 6, p = new Uint8Array(total);
    p.set(m); p[len] = 0x80;
    const bits = len * 8, dv = new DataView(p.buffer);
    dv.setUint32(total - 8, Math.floor(bits / 0x100000000)); dv.setUint32(total - 4, bits >>> 0);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = (w[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
      }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]);
    return out;
  }
  const hex = b => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
  const sha256Hex = m => hex(sha256(m));

  function hmac(key, msg) {
    let k = bytes(key);
    if (k.length > 64) k = sha256(k);
    const ip = new Uint8Array(64), op = new Uint8Array(64);
    for (let i = 0; i < 64; i++) { ip[i] = (k[i] || 0) ^ 0x36; op[i] = (k[i] || 0) ^ 0x5c; }
    const m = bytes(msg), inner = new Uint8Array(64 + m.length); inner.set(ip); inner.set(m, 64);
    const ih = sha256(inner), outer = new Uint8Array(96); outer.set(op); outer.set(ih, 64);
    return sha256(outer);
  }

  // base64url without padding (keys are sent and stored this way)
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  function b64urlDecode(s) {
    if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s)) return null;
    const out = []; let acc = 0, n = 0;
    for (const ch of s) { acc = (acc << 6) | B64.indexOf(ch); n += 6; if (n >= 8) { n -= 8; out.push((acc >> n) & 255); } }
    return Uint8Array.from(out);
  }
  function b64urlEncode(b) {
    let s = "", acc = 0, n = 0;
    for (const x of b) { acc = (acc << 8) | x; n += 8; while (n >= 6) { n -= 6; s += B64[(acc >> n) & 63]; } acc &= (1 << n) - 1; }
    return n ? s + B64[(acc << (6 - n)) & 63] : s;
  }
  const hmacHex = (keyB64url, msg) => hex(hmac(b64urlDecode(keyB64url) || new Uint8Array(0), msg));

  // Equal-length strings compared without an early exit.
  function same(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }

  const message = (method, path, time, nonce, raw) => `RR-SIG-${RULES.version}\n${String(method).toUpperCase()}\n${path}\n${time}\n${nonce}\n${raw || ""}`;

  // Headers for one signed request. time and nonce are passed in by the caller (the phone uses its clock and a
  // random nonce), so this stays a pure function.
  function headers({ deviceId, key, method, path, body = "", time, nonce }) {
    return { "X-RR-Device": deviceId, "X-RR-Time": String(time), "X-RR-Nonce": nonce, "X-RR-Signature": hmacHex(key, message(method, path, time, nonce, body)) };
  }

  // Pick the signature headers out of a plain object, a Fetch Headers object or Node's req.headers.
  function pick(h) {
    if (!h) return null;
    const get = typeof h.get === "function" ? k => h.get(k) : k => { for (const x of Object.keys(h)) if (x.toLowerCase() === k) return h[x]; return undefined; };
    const v = H.map(get);
    if (v.every(x => x == null)) return null;
    return { deviceId: v[0], time: v[1], nonce: v[2], sig: v[3] };
  }

  // Server-side check. keyOf(deviceId) -> key or null; seen: a Map the caller keeps (deviceId|nonce -> time).
  function check(sig, { method, path, raw, keyOf, seen, now }) {
    if (!sig) return { status: 401, error: "not signed" };
    const { deviceId, time, nonce } = sig, t = Number(time);
    if (typeof deviceId !== "string" || !RULES.device.test(deviceId) || typeof nonce !== "string" || !RULES.nonce.test(nonce) || typeof sig.sig !== "string" || !RULES.sig.test(sig.sig) || !Number.isFinite(t))
      return { status: 401, error: "malformed signature headers" };
    const key = keyOf(deviceId);
    if (!key) return { status: 401, error: "unknown device: register again", reregister: true };
    if (Math.abs(now - t) > RULES.windowMs) return { status: 401, error: "signature time is more than 5 minutes from the server's clock", serverTime: now };
    if (!same(hmacHex(key, message(method, path, t, nonce, raw)), sig.sig)) return { status: 401, error: "bad signature" };
    for (const [k, at] of seen) if (now - at > RULES.windowMs) seen.delete(k);
    const id = deviceId + "|" + nonce;
    if (seen.has(id)) return { status: 409, error: "replayed message (nonce already used in the last 5 minutes)" };
    seen.set(id, now);
    return { ok: true, deviceId };
  }

  return { RULES, utf8, sha256, sha256Hex, hmac, hmacHex, hex, b64urlDecode, b64urlEncode, same, message, headers, pick, check };
});
