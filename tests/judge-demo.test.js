// Rider app and judge demo wiring for the provisional impact record. The pages themselves are driven in Chromium by
// tools/test-pages.js (CI); these checks run anywhere: the inline scripts parse, the hooks are wired where the
// README says, the demo controls are labelled and accessible, and the real 30 s default is unchanged.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const { PROVISIONAL_RULES } = require("../lib/core.js");
const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const scripts = html => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

test("rider app, judge demo and hospital desk: inline scripts parse", () => {
  for (const f of ["public/index.html", "public/demo.html", "public/hospital.html"]) for (const s of scripts(read(f))) assert.doesNotThrow(() => new Function(s), f);
});

test("rider app sends the impact record at stage 1, withdraws it on I'm OK, and the SOS replaces it", () => {
  const html = read("public/index.html");
  assert.match(html, /<script src="lib\/impact-record\.js"><\/script>/);
  assert.match(html, /e\.type === "candidate"\)[^\n]*recordImpact\(e\.peakG, Math\.round\(e\.speedBefore \* 3\.6\)\)/, "detector stage 1 sends it");
  assert.match(html, /e\.type === "rejected"\)[^\n]*withdrawImpact\("not a crash"\)/, "not a crash withdraws it");
  assert.match(html, /k === "K"\)[^\n]*recordImpact\(/, "the crash unit's impact message sends it too");
  assert.match(html, /\$\("okBtn"\)\.onclick = \(\) => \{[\s\S]{0,200}withdrawImpact\("I'm OK"\)/, "I'm OK withdraws it");
  assert.match(html, /const ref = await impact\.ref\(\); if \(ref\) p\.provisional = ref;/, "the SOS names the record");
  assert.match(html, /impact\.done\(!!res\)/, "heartbeats stop once the SOS was tried");
  assert.match(html, /if \(\$\("offline"\)\.checked \|\| !navigator\.onLine\)/, "never sent with force offline");
  assert.match(read("public/sw.js"), /"lib\/impact-record\.js"/, "cached for offline use");
});

test("judge demo: Phone dies after impact and Show crash record are labelled, accessible and read real alert data", () => {
  const html = read("public/demo.html");
  assert.match(html, /<button type="button" class="red" id="dieBtn" aria-describedby="dieNote">Phone dies after impact<\/button>/);
  assert.match(html, /<button type="button" class="ghost" id="recBtn" aria-expanded="false" aria-controls="crashRecord">Show crash record<\/button>/);
  assert.match(html, /id="dieLive" role="status" aria-live="polite"/);
  assert.match(html, /demo: 5 s instead of 30 s/, "the shortened window is labelled on screen");
  assert.match(html, /const DEMO_SILENT_SEC = 5;/);
  assert.match(html, /api\("api\/incidents"\)/, "the crash record is read from the desk's own feed");
  assert.match(html, /SIMULATED demo data/);
  assert.match(html, /<section class="card record" id="crashRecord" hidden aria-labelledby="recH">/);
  assert.equal((html.match(/<li id="g\d">/g) || []).length, 5, "the 5-step guide is unchanged");
  const idx = read("public/index.html");
  assert.match(idx, /id="deadPhone" role="status" aria-live="assertive" hidden/);
  assert.match(idx, /SIMULATED · PHONE DEAD AFTER THE IMPACT/);
});

test("the real silence window stays 30 s; demo timing is off unless a backend turns it on", () => {
  assert.equal(PROVISIONAL_RULES.silentMs, 30e3); assert.equal(PROVISIONAL_RULES.maxHoldMs, 90e3); assert.equal(PROVISIONAL_RULES.beatEverySec, 5);
  assert.doesNotMatch(read("server/server.js"), /demoTiming/, "the Node server never shortens it");
  assert.match(read("public/static-backend.js"), /demoTiming: true/, "only the in-browser live demo may");
});

// The desk's Decline once sent no reason at all (a dangling else bound to the wrong if), so every decline was refused
// by the server ("a decline needs a reason"). Run the page's own respond() against a stub fetch.
test("hospital desk: Decline sends the picked reason, Accept sends only the ticked resources", async () => {
  const html = read("public/hospital.html"), m = html.match(/async function respond\(id, decision\) \{[\s\S]*?\n\}/);
  assert.ok(m, "respond() found in hospital.html");
  const sent = [], form = { a1: { reason: "no_icu_bed", note: "", traumaBay: true, icuBed: false, blood: true } };
  const fetch = async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: true }; };
  const respond = new Function("$", "form", "by", "fetch", "alert", m[0] + "; return respond;")(() => ({ value: "h1" }), form, () => "Dr A", fetch, () => {});
  await respond("a1", "decline");
  assert.deepEqual(sent[0].body, { hospitalId: "h1", decision: "decline", note: "", by: "Dr A", reason: "no_icu_bed" });
  await respond("a1", "accept");
  assert.deepEqual(sent[1].body, { hospitalId: "h1", decision: "accept", note: "", by: "Dr A", traumaBay: true, blood: true });
  assert.equal(sent[1].url, "api/incidents/a1/respond");
});
