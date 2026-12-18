const test = require("node:test");
const assert = require("node:assert");
const V = require("../lib/voicecancel.js");

test("classify: OK phrases in English, Hindi and Odia", () => {
  assert.equal(V.classify("I'm OK", "en"), "ok");
  assert.equal(V.classify("i am okay!", "en"), "ok");
  assert.equal(V.classify("मैं ठीक हूँ", "hi"), "ok");
  assert.equal(V.classify("theek hoon", "hi"), "ok");
  assert.equal(V.classify("ମୁଁ ଠିକ୍ ଅଛି", "or"), "ok");
  assert.equal(V.classify("I'm fine", "or"), "ok");   // English always accepted
});

test("classify: negation and calls for help win over OK", () => {
  assert.equal(V.classify("I'm not OK", "en"), "help");
  assert.equal(V.classify("help me", "en"), "help");
  assert.equal(V.classify("बचाओ", "hi"), "help");
  assert.equal(V.classify("ठीक नहीं", "hi"), "help");
  assert.equal(V.classify("ସାହାଯ୍ୟ", "or"), "help");
});

test("classify: the phone's own prompt is an echo, not a cancel", () => {
  assert.equal(V.classify("Tap I'm OK to cancel", "en"), "echo");
  assert.equal(V.classify("Sending SOS in 12 seconds", "en"), "echo");
  assert.equal(V.classify("token broker", "en"), null);   // "ok" must be a whole word
  assert.equal(V.classify("", "en"), null);
});

test("two OKs at least 1 s apart within 15 s cancel; one does not", () => {
  const l = V.create({ lang: "en" });
  assert.equal(l.hear("I'm OK", 1000).action, "once");
  assert.equal(l.hear("I'm OK", 1500).action, "once");    // too soon: same utterance heard twice
  assert.equal(l.hear("I'm OK", 2600).action, "cancel");
  assert.equal(l.hear("I'm OK", 3000).action, null);      // finished
});

test("OKs more than 15 s apart start over", () => {
  const l = V.create();
  assert.equal(l.hear("okay", 0).action, "once");
  assert.equal(l.hear("okay", 16000).action, "once");
  assert.equal(l.hear("okay", 17500).action, "cancel");
});

test("a call for help ends voice cancel for this countdown", () => {
  const l = V.create({ lang: "hi" });
  assert.equal(l.hear("ठीक हूँ", 0).action, "once");
  assert.equal(l.hear("bachao", 2000).action, "help");
  assert.equal(l.hear("ठीक हूँ", 4000).action, null);
  assert.equal(l.finished, true);
});

test("nothing counts while the phone is speaking or just after", () => {
  const l = V.create();
  l.speaking(0, true);
  assert.equal(l.hear("I'm OK", 500).action, null);
  l.speaking(2000, false);
  assert.equal(l.hear("I'm OK", 2400).action, null);       // within 700 ms of the prompt ending
  assert.equal(l.hear("I'm OK", 2800).action, "once");
});

test("every language has OK and help phrases", () => {
  for (const code of ["en", "hi", "or", "ta", "te", "bn"]) {
    assert.ok(V.OK[code].length > 0, code);
    assert.ok(V.HELP[code].length > 0, code);
  }
});
