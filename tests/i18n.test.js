const test = require("node:test"), assert = require("node:assert");
const I = require("../lib/i18n.js"), FA = require("../lib/firstaid.js");

test("i18n: every language has every English key, with the same {placeholders}", () => {
  for (const code of Object.keys(I.LANGS)) {
    assert.deepEqual(I.missingKeys(code), [], `${code} is missing keys`);
    for (const k of Object.keys(I.STRINGS.en)) assert.deepEqual(I.placeholders(I.STRINGS[code][k]).sort(), I.placeholders(I.STRINGS.en[k]).sort(), `${code} ${k}`);
  }
});
test("i18n: same languages and speech voices as the first-aid cards", () => {
  for (const [code, l] of Object.entries(I.LANGS)) assert.equal(FA.LANGS[code] && FA.LANGS[code].voice, l.voice, code);
});
test("i18n: unknown key or language falls back to English, then the key", () => {
  assert.equal(I.t("xx", "call112"), I.STRINGS.en.call112);
  assert.equal(I.t("hi", "no.such.key"), "no.such.key");
});
