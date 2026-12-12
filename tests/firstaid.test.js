const test = require("node:test"), assert = require("node:assert");
const F = require("../lib/firstaid.js");
const LANGS = Object.keys(F.LANGS);

test("six languages: English, Hindi, Odia, Tamil, Telugu, Bengali", () => {
  assert.deepStrictEqual(LANGS.sort(), ["bn", "en", "hi", "or", "ta", "te"]);
  for (const l of LANGS) assert.match(F.LANGS[l].voice, new RegExp(`^${l}-IN$`));
});

test("every language has every key, every step and the same number of lines, rights and placeholders", () => {
  for (const l of LANGS) assert.deepStrictEqual(F.missingKeys(l), [], l);
  for (const l of LANGS) for (const k of Object.keys(F.STRINGS[l].steps)) assert.ok(F.FLOW[k], `${l}: unused step text ${k}`);
  for (const l of LANGS) for (const id of Object.keys(F.FLOW)) {
    const s = F.step(l, id);
    assert.ok(s && s.t && s.b.length, `${l}.${id}`);
    if (l !== "en") assert.notStrictEqual(s, F.step("en", id), `${l}.${id} falls back to English`);
    assert.equal(s.b.length, F.step("en", id).b.length, `${l}.${id} lines`);
    assert.equal(!!s.q, F.FLOW[id].kind === "ask", `${l}.${id}: only yes/no steps carry a question`);
  }
  for (const l of LANGS) assert.equal(F.STRINGS[l].ui.rights.length, F.LAW_CITES.rights.length, l);
});

test("translations other than English are flagged for review, and the flag text exists", () => {
  assert.deepStrictEqual([...F.NEEDS_REVIEW].sort(), ["bn", "hi", "or", "ta", "te"]);
  for (const l of F.NEEDS_REVIEW) assert.ok(F.STRINGS[l].ui.reviewNote.length > 20, l);
  assert.equal(F.STRINGS.en.ui.reviewNote, "");
});

test("the flow is closed and every step can be reached from the start", () => {
  const ids = new Set(Object.keys(F.FLOW)), seen = new Set(), todo = [F.START];
  while (todo.length) {
    const id = todo.pop(); if (seen.has(id)) continue; seen.add(id);
    const n = F.FLOW[id]; assert.ok(n, id);
    const next = [n.next, n.yes, n.no, ...(n.alt || []).map(a => a.to)].filter(Boolean);
    for (const x of next) { assert.ok(ids.has(x), `${id} -> ${x}`); todo.push(x); }
    if (n.kind === "ask") assert.ok(n.yes && n.no, id);
    if (n.kind !== "end" && n.kind !== "cpr") assert.ok(n.next || (n.yes && n.no), id + " has a way on");
  }
  assert.deepStrictEqual([...seen].sort(), [...ids].sort());
  // Not breathing leads to CPR through the helmet step; breathing leads to the spine/airway step.
  assert.equal(F.FLOW.breath.no, "helmet"); assert.equal(F.FLOW.helmet.next, "cpr"); assert.equal(F.FLOW.breath.yes, "recovery");
  for (const a of [...F.FLOW.cpr.alt, ...F.FLOW.recovery.alt]) assert.ok(F.STRINGS.en.ui[a.label], a.label);
});

test("helmet guidance: leave it on unless CPR is needed; two people take it off", () => {
  const en = F.STRINGS.en.steps;
  assert.match(en.awake.b.join(" "), /Leave the helmet on/);
  assert.match(en.recovery.b.join(" "), /Leave the helmet on/);
  assert.match(en.breath.b.join(" "), /do not take the helmet off/);
  assert.match(en.helmet.b.join(" "), /two people/);
  assert.match(en.recovery.b.join(" "), /Do not roll an injured person into the recovery position/);
});

test("CPR metronome rate is within 100–120 per minute and the scheduler keeps it", () => {
  assert.ok(F.CPR_BPM >= F.CPR_RATE.min && F.CPR_BPM <= F.CPR_RATE.max);
  assert.equal(F.CPR_RATE.min, 100); assert.equal(F.CPR_RATE.max, 120);
  const ms = F.beatIntervalMs(); assert.ok(ms >= 500 && ms <= 600, String(ms));
  // drive the scheduler like the page does (every 25 ms, 120 ms look-ahead) for one minute
  let next = 0.1, beats = [];
  for (let now = 0; now < 60; now += 0.025) { const r = F.scheduleBeats(now, now + 0.12, next); beats = beats.concat(r.beats); next = r.next; }
  const inMinute = beats.filter(b => b < 60).length;
  assert.ok(inMinute >= F.CPR_RATE.min && inMinute <= F.CPR_RATE.max, String(inMinute));
  for (let i = 1; i < beats.length; i++) assert.ok(Math.abs(beats[i] - beats[i - 1] - 60 / F.CPR_BPM) < 1e-9);
  // a sleeping tab does not fire a burst of catch-up beats
  const r = F.scheduleBeats(100, 100.12, 10); assert.ok(r.beats.length <= 1);
  assert.equal(F.SWAP_EVERY_MS, 120000);
});

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";

test("sms: links use &body= on iOS and ?body= elsewhere, with the body URL-encoded", () => {
  assert.equal(F.platform(IOS), "ios"); assert.equal(F.platform(IPAD, 5), "ios"); assert.equal(F.platform(IPAD, 0), "other"); assert.equal(F.platform(ANDROID), "other");
  assert.equal(F.smsHref("112", "a b&c?", "ios"), "sms:112&body=a%20b%26c%3F");
  assert.equal(F.smsHref("112", "a b&c?", "other"), "sms:112?body=a%20b%26c%3F");
  assert.equal(F.smsHref("+91 98765-43210", "x", "other"), "sms:+919876543210?body=x");
  const pos = { lat: 20.29612, lon: 85.82449, acc: 12.4 };
  const href = F.smsHref("112", F.sms112Body({ pos, blood: "O+", conditions: "Diabetes" }), F.platform(ANDROID));
  const body = decodeURIComponent(href.split("?body=")[1]);
  assert.match(body, /ROAD CRASH/); assert.match(body, /20\.29612,85\.82449/); assert.match(body, /https:\/\/maps\.google\.com\/\?q=20\.29612,85\.82449/);
  assert.match(body, /Blood group O\+/); assert.match(body, /Conditions: Diabetes/); assert.match(body, /Time \d\d:\d\d \d\d-\d\d-\d{4}/);
});

test("SMS bodies stay within a sensible length", () => {
  const pos = { lat: -12.345678, lon: 123.456789, acc: 1500 };
  for (const make of [F.sms112Body, F.smsContactBody]) {
    const plain = make({ pos, blood: "AB-", conditions: "x".repeat(500) }), pi = F.smsInfo(plain);
    assert.equal(pi.encoding, "gsm7"); assert.ok(pi.segments <= 2, plain.length + " chars"); assert.ok(plain.length <= 306);
    const hindi = make({ pos, blood: "B+", conditions: "मधुमेह, पेनिसिलिन से एलर्जी, मिर्गी की दवा, पहले सिर में चोट, उच्च रक्तचाप, अस्थमा".repeat(3) }), hi = F.smsInfo(hindi);
    assert.equal(hi.encoding, "ucs2"); assert.ok(hi.segments <= F.MAX_SEGMENTS.ucs2, hindi.length + " chars");
    const none = make({}); assert.match(none, /no GPS/); assert.doesNotMatch(none, /undefined|null|NaN/);
    assert.doesNotMatch(make({ blood: "Z+" }), /Blood group/);
  }
  assert.equal(F.smsInfo("a".repeat(160)).segments, 1); assert.equal(F.smsInfo("a".repeat(161)).segments, 2);
  assert.equal(F.smsInfo("[".repeat(80)).units, 160);
  assert.equal(F.smsInfo("अ".repeat(70)).segments, 1); assert.equal(F.smsInfo("अ".repeat(71)).segments, 2);
});

test("helmet QR fragment round-trips and carries only the allowed fields", () => {
  const f = { blood: "O+", conditions: "Diabetes & asthma; अस्थमा", contact: "+91 98765 43210", lang: "or" };
  const h = F.encodeFragment({ ...f, name: "Asha", age: "29", id: "abc123", extra: "<script>" });
  assert.match(h, /^#rr1&/);
  assert.doesNotMatch(h, /Asha|29|abc123|script/);
  assert.deepStrictEqual(F.decodeFragment(h), { blood: "O+", conditions: "Diabetes & asthma; अस्थमा", contact: "+919876543210", lang: "or" });
  assert.deepStrictEqual(Object.keys(F.decodeFragment(h + "&name=Asha&x=1")).sort(), ["blood", "conditions", "contact", "lang"]);
  assert.deepStrictEqual(F.decodeFragment("#rr1&b=Z%2B&p=12&l=xx&c=%E0%A4"), {});            // invalid values and a bad escape are dropped
  assert.deepStrictEqual(F.decodeFragment("#other&b=O%2B"), {}); assert.deepStrictEqual(F.decodeFragment(""), {});
  assert.equal(F.encodeFragment({}), "");
  assert.equal(F.decodeFragment(F.encodeFragment({ conditions: "y".repeat(300) })).conditions.length, 80);
  assert.equal(F.decodeFragment(F.encodeFragment({ conditions: "a<b>\nc" })).conditions, "ab c");
  assert.deepStrictEqual(F.decodeFragment(F.encodeFragment({ blood: "AB-" })), { blood: "AB-" });   // the contact is optional
});

test("rider details: server first, QR fills the gaps, the phone number comes only from the QR", () => {
  const qr = { blood: "B+", conditions: "Asthma", contact: "+919999999999", lang: "hi" };
  const both = F.riderDetails({ name: "R", age: "30", blood: "O+", conditions: null, lang: "or", contact: "leak" }, qr);
  assert.equal(both.blood, "O+"); assert.equal(both.conditions, "Asthma"); assert.equal(both.contact, "+919999999999"); assert.equal(both.source, "both");
  assert.equal(F.riderDetails({ name: "R", contact: "9876543210" }, {}).contact, null);
  assert.equal(F.riderDetails(null, qr).source, "qr"); assert.equal(F.riderDetails(null, {}).source, "none");
});

test("offline and online fallbacks pick the right path", () => {
  assert.equal(F.connectivity({ online: true, fetchOk: null }), "online");
  assert.equal(F.connectivity({ online: true, fetchOk: true }), "online");
  assert.equal(F.connectivity({ online: true, fetchOk: false }), "offline");   // navigator.onLine lies on captive/weak networks
  assert.equal(F.connectivity({ online: false, fetchOk: true }), "offline");
  assert.equal(F.connectivity({}), "online");
});

test("\"I'm helping\" is queued once per rider and retried until it goes through", async () => {
  const mem = {}, storage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  const q = F.createHelpQueue(storage), t0 = 1_700_000_000_000;
  q.add("abc123", t0); q.add("abc123", t0 + 5); q.add("def456", t0);
  assert.equal(q.list().length, 2);
  let r = await q.flush(async () => { throw new Error("offline"); }, t0 + 1000);
  assert.deepStrictEqual(r, { sent: [], left: 2 });
  const calls = [];
  r = await q.flush(async id => { calls.push(id); if (id === "def456") throw new Error("429"); return { linked: true, hospitalName: "H" }; }, t0 + 2000);
  assert.deepStrictEqual(calls, ["abc123", "def456"]); assert.equal(r.sent[0].result.hospitalName, "H"); assert.equal(r.left, 1);
  r = await q.flush(async () => ({ linked: false }), t0 + F.HELP_MAX_AGE_MS + 1);   // too old to link to an incident: dropped, not sent
  assert.deepStrictEqual(r, { sent: [], left: 0 });
  const broken = F.createHelpQueue({ getItem: () => "{not json", setItem: () => { throw new Error("full"); } });
  assert.deepStrictEqual(broken.list(), []); broken.add("x123456");
});

test("language default: saved choice, then the phone's Indian language, then the rider's, then English", () => {
  assert.equal(F.pickLang({ saved: "ta", riderLang: "or", navLangs: ["hi-IN"] }), "ta");
  assert.equal(F.pickLang({ saved: "xx", riderLang: "or", navLangs: ["en-IN", "bn-IN"] }), "bn");
  assert.equal(F.pickLang({ riderLang: "or", navLangs: ["en-US"] }), "or");
  assert.equal(F.pickLang({ navLangs: ["fr-FR"] }), "en"); assert.equal(F.pickLang(), "en");
  assert.equal(F.pickLang({ navLangs: ["te_IN"] }), "te");
});

test("voice: picks a voice for the language, or none so the page stays silent", () => {
  const voices = [{ lang: "en-US" }, { lang: "hi_IN" }, { lang: "ta-LK" }, { lang: "ta-IN" }];
  assert.equal(F.pickVoice(voices, "ta").lang, "ta-IN");
  assert.equal(F.pickVoice(voices, "hi").lang, "hi_IN");
  assert.equal(F.pickVoice(voices, "or"), null); assert.equal(F.pickVoice([], "en"), null); assert.equal(F.pickVoice(undefined, "en"), null);
});

test("the 112 script follows the answers and the language", () => {
  const s = F.script("en", { loc: "20.29612, 85.82449", responsive: false, breathing: false, bleeding: true, blood: "O+" }).join(" ");
  assert.match(s, /20\.29612, 85\.82449/); assert.match(s, /not responding/); assert.match(s, /CPR has started/); assert.match(s, /heavy bleeding/); assert.match(s, /O\+/);
  assert.match(F.script("en", {}).join(" "), /nearest landmark/);
  assert.doesNotMatch(F.script("en", { responsive: true, breathing: false }).join(" "), /CPR/);
  for (const l of LANGS) assert.ok(F.script(l, { loc: "1, 2", blood: "A+" }).some(x => x.includes("1, 2")), l);
  assert.equal(F.t("xx", "call112"), "Call 112");
});

test("rights and schemes cite their sources; the call buttons are 112 and 108", () => {
  assert.equal(F.LAW_CITES.rights.length, 6);
  assert.match(F.LAW_CITES.rights[0], /s\.134A/);
  assert.match(F.LAW_CITES.rights[1], /G\.S\.R\. 594\(E\)/);
  assert.match(F.LAW_CITES.rights[2], /SaveLife Foundation/);
  assert.match(F.LAW_CITES.cashless, /S\.O\. 2015\(E\), 5 May 2025/);
  assert.match(F.STRINGS.en.ui.cashless, /₹1\.5 lakh.*7 days/);
  assert.match(F.STRINGS.en.ui.rahveer, /₹25,000.*5 times a year/);
  for (const l of LANGS) { assert.match(F.STRINGS[l].ui.call112, /112/); assert.match(F.STRINGS[l].ui.call108, /108/); assert.match(F.STRINGS[l].ui.rahveer, /25,000/); assert.match(F.STRINGS[l].ui.cashless, /1\.5/); }
  for (const g of F.SOURCES) for (const s of g.items) if (s.url) assert.match(s.url, /^https:\/\//);
});
