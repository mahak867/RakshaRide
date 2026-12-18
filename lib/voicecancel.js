/* Voice cancel for the crash countdown: the rider says "I'm OK" twice to cancel, hands-free.
 * Pure logic (window.RRVoiceCancel in a page, require() in Node). The page feeds it what the browser's speech
 * recognition heard; this file decides. It never sends anything itself.
 *
 * Rules, chosen to fail towards sending the SOS:
 *  - Two separate "I'm OK" phrases, at least 1 s apart and within 15 s, are needed. One is not enough.
 *  - A negation ("not OK", "नहीं ठीक") or a call for help ("help", "bachao", "बचाओ") stops voice cancel for this
 *    countdown: the SOS goes ahead unless the rider taps I'm OK.
 *  - Anything heard while the phone is speaking its own prompt, or that sounds like the prompt ("tap", "seconds",
 *    "SOS"), is ignored, so the phone cannot cancel itself.
 * Phrases other than English were machine-drafted (NEEDS_REVIEW), like lib/i18n.js. Only Chrome and Edge (desktop and
 * Android) have speech recognition; Safari's is partial and Firefox has none, so the button stays the main way.
 * Not tested with a real rider, wind noise or a helmet on. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRVoiceCancel = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const NEEDS_REVIEW = ["hi", "or", "ta", "te", "bn"];
  // Lower-cased, punctuation removed before matching. English is always accepted too (riders mix languages).
  const OK = {
    en: ["i'm ok", "im ok", "i am ok", "i'm okay", "im okay", "i am okay", "i'm fine", "im fine", "i am fine", "okay", "ok"],
    hi: ["मैं ठीक हूँ", "मैं ठीक हूं", "ठीक हूँ", "ठीक हूं", "ठीक है", "main theek hoon", "theek hoon", "thik hoon", "theek hai"],
    or: ["ମୁଁ ଠିକ୍ ଅଛି", "ଠିକ୍ ଅଛି", "ଠିକ ଅଛି", "mu thik achhi", "thik achhi", "thik achi"],
    ta: ["நான் நலமாக இருக்கிறேன்", "நலமாக இருக்கிறேன்", "சரி", "naan nalama irukken", "nalama irukken"],
    te: ["నేను బాగున్నాను", "బాగున్నాను", "సరే", "nenu bagunnanu", "bagunnanu"],
    bn: ["আমি ঠিক আছি", "ঠিক আছি", "ami thik achi", "thik achi"],
  };
  const HELP = {
    en: ["help", "not ok", "not okay", "not fine", "ambulance", "hurt", "bleeding", "can't move", "cant move"],
    hi: ["बचाओ", "मदद", "ठीक नहीं", "नहीं ठीक", "bachao", "madad", "theek nahi", "thik nahi"],
    or: ["ବଞ୍ଚାଅ", "ସାହାଯ୍ୟ", "ଠିକ୍ ନାହିଁ", "ଠିକ ନାହିଁ", "banchao", "sahajya", "thik nahin"],
    ta: ["உதவி", "காப்பாற்று", "நலமில்லை", "udhavi", "kaappaathu"],
    te: ["సహాయం", "కాపాడండి", "బాగాలేను", "sahayam", "kaapadandi"],
    bn: ["বাঁচাও", "সাহায্য", "ঠিক নেই", "bachao", "sahajjo"],
  };
  // Words of the phone's own spoken prompt (lib/i18n.js "cd.say*"): a transcript containing one is an echo.
  const ECHO = ["tap", "seconds", "sos", "sending", "crash detected", "दबाएँ", "सेकंड", "ଦବାନ୍ତୁ", "ସେକେଣ୍ଡ"];
  const TWO_WITHIN_MS = 15000, MIN_GAP_MS = 1000, AFTER_SPEECH_MS = 700;

  const norm = s => String(s || "").toLowerCase().normalize("NFC").replace(/[.,!?;:"“”'’`()\-–—।]/g, m => (m === "'" || m === "’" ? "'" : " ")).replace(/\s+/g, " ").trim();
  const has = (text, phrase) => {   // whole-word match for Latin script, substring for Indic scripts
    const p = norm(phrase);
    if (/^[a-z' ]+$/.test(p)) return new RegExp(`(^| )${p.replace(/[']/g, "'?")}( |$)`).test(text.replace(/'/g, "'"));
    return text.includes(p);
  };
  const list = (table, lang) => (table[lang] || []).concat(lang === "en" ? [] : table.en);

  /** What one transcript says: "ok", "help", "echo" or null. Help wins over OK ("I'm not OK" is help). */
  function classify(transcript, lang = "en") {
    const t = norm(transcript);
    if (!t) return null;
    if (list(HELP, lang).some(p => has(t, p))) return "help";
    if (ECHO.some(p => has(t, p))) return "echo";
    if (list(OK, lang).some(p => has(t, p))) return "ok";
    return null;
  }

  /** One countdown's listener state. hear() returns { action: "once" | "cancel" | "help" | null }. */
  function create({ lang = "en" } = {}) {
    let firstAt = null, done = false, speakingUntil = 0;
    return {
      /** Call when the phone starts or ends speaking its prompt (now = ms). */
      speaking(now, isSpeaking) { speakingUntil = isSpeaking ? Infinity : now + AFTER_SPEECH_MS; },
      hear(transcript, now) {
        if (done) return { action: null, reason: "finished" };
        if (now < speakingUntil) return { action: null, reason: "phone speaking" };
        const c = classify(transcript, lang);
        if (c === "help") { done = true; return { action: "help" }; }
        if (c !== "ok") return { action: null, reason: c || "no match" };
        if (firstAt !== null && now - firstAt >= MIN_GAP_MS && now - firstAt <= TWO_WITHIN_MS) { done = true; return { action: "cancel" }; }
        if (firstAt === null || now - firstAt > TWO_WITHIN_MS) firstAt = now;
        return { action: "once" };
      },
      get finished() { return done; },
    };
  }

  return { NEEDS_REVIEW, OK, HELP, ECHO, TWO_WITHIN_MS, MIN_GAP_MS, AFTER_SPEECH_MS, classify, create };
});
