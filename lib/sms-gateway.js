/* Incoming-SMS webhooks from "SMS Gateway for Android" (capcom6/android-sms-gateway, free and open source): a spare
 * Android phone with a SIM receives the crash unit's (or the rider phone's) SOS text and POSTs it to the server.
 * Server-only (Node's crypto); the in-browser demo backend does not take webhooks. Setup: docs/sms-gateway.md.
 *
 * Payload (event "sms:received"), as given in the app's webhook docs (https://docs.sms-gate.app/features/webhooks/,
 * read 17 Dec 2026; not yet checked against a real phone):
 *   { deviceId, event: "sms:received", id, webhookId,
 *     payload: { messageId, message, sender, recipient, simNumber, receivedAt } }
 * Signing, from the same page: X-Signature = hex HMAC-SHA256(signing key, raw body + X-Timestamp), X-Timestamp = Unix
 * seconds (UTC). The page recommends refusing timestamps more than 5 minutes off.
 *
 *   const v = RRSmsGateway.verifier({ key, allowedSenders })
 *   v(raw, headers, nowMs) -> { ok: true, sms: { text, sender, messageId, eventId, receivedAt } } | { ok: false, status, error }
 *   (status 200 with ignored: true for a correctly signed event other than sms:received, or from a sender not on the
 *   allowed list, so the app does not retry it)
 */
const crypto = require("crypto");

const WINDOW_S = 300;
const header = (h, k) => { if (!h) return undefined; for (const x of Object.keys(h)) if (x.toLowerCase() === k) return Array.isArray(h[x]) ? h[x][0] : h[x]; return undefined; };
// Compare phone numbers by their last 10 digits (an Indian mobile number), so +91 98..., 098... and 98... match.
const digits = s => String(s == null ? "" : s).replace(/\D/g, "");
const phoneKey = s => digits(s).slice(-10);

function sign(key, raw, ts) { return crypto.createHmac("sha256", String(key)).update(String(raw) + String(ts)).digest("hex"); }

function sameHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !/^[0-9a-fA-F]{64}$/.test(a) || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a.toLowerCase(), "hex"), Buffer.from(b.toLowerCase(), "hex"));
}

function verifier({ key, allowedSenders } = {}) {
  const allow = allowedSenders ? new Set(String(allowedSenders).split(",").map(phoneKey).filter(k => k.length >= 6)) : null;
  return function verify(raw, headers, nowMs = Date.now()) {
    if (!key) return { ok: false, status: 503, error: "SMS gateway not configured on this server (set RR_SMS_GATEWAY_KEY)" };
    const sig = header(headers, "x-signature"), ts = header(headers, "x-timestamp");
    if (typeof sig !== "string" || typeof ts !== "string" || !/^\d{9,11}$/.test(ts)) return { ok: false, status: 401, error: "missing or malformed X-Signature / X-Timestamp" };
    if (Math.abs(nowMs / 1000 - Number(ts)) > WINDOW_S) return { ok: false, status: 401, error: "timestamp more than 5 minutes from the server clock" };
    if (!sameHex(sig, sign(key, raw, ts))) return { ok: false, status: 401, error: "bad signature" };
    let b; try { b = JSON.parse(raw); } catch { return { ok: false, status: 400, error: "bad json" }; }
    if (!b || typeof b !== "object") return { ok: false, status: 400, error: "bad json" };
    if (b.event !== "sms:received") return { ok: false, status: 200, ignored: true, error: `event ${String(b.event).slice(0, 30)} ignored` };
    const p = b.payload;
    if (!p || typeof p !== "object" || typeof p.message !== "string" || typeof p.sender !== "string") return { ok: false, status: 400, error: "payload.message and payload.sender required" };
    if (p.message.length > 1600) return { ok: false, status: 413, error: "message too long" };
    // A text from a number not on the list is dropped but answered 200, since the app retries anything else.
    if (allow && !allow.has(phoneKey(p.sender))) return { ok: false, status: 200, ignored: true, error: "sender not on RR_SMS_ALLOWED_SENDERS" };
    const clip = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
    return { ok: true, sms: { text: p.message, sender: phoneKey(p.sender), messageId: clip(p.messageId, 80), eventId: clip(b.id, 80), receivedAt: clip(p.receivedAt, 40) } };
  };
}

module.exports = { verifier, sign, phoneKey, WINDOW_S };
