// Hospital data (data/hospitals.json) and the PM-RAHAT rule of hospital choice (lib/triage.js, lib/requests.js).
const test = require("node:test"), assert = require("node:assert");
const T = require("../lib/triage.js"), RQ = require("../lib/requests.js");
const H = require("../data/hospitals.json").hospitals;

const URL_RE = /^https:\/\/[^\s]+$/, DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// A hospital whose drive-time estimate from (0, 0) is `min` minutes (etaMin = round(km × 1.35 / 45 × 60)).
const at = (id, min, level, designated, extra = {}) => ({ id, name: id.toUpperCase(), lat: 0, lon: min / 1.8 / 111.195, traumaLevel: level,
  pmRahat: designated === undefined ? undefined : { designated }, ...extra });
const pick = (hs, sev = "critical") => T.rankHospitals({ lat: 0, lon: 0 }, hs, sev);

test("data: the 16 hospitals, no unverified cashless flag left", () => {
  assert.equal(H.length, 16);
  assert.equal(new Set(H.map(h => h.id)).size, 16);
  for (const h of H) { assert.ok(!("cashless" in h) && !("cashlessVerified" in h), h.id); }
});

test("data: every trauma level has a source URL and a check date, and says how it is known", () => {
  for (const h of H) {
    assert.ok([1, 2, 3].includes(h.traumaLevel), h.id);
    assert.ok(["official", "reported", "assumed"].includes(h.traumaLevelStatus), h.id);
    assert.match(h.traumaLevelSource, URL_RE, h.id);
    assert.match(h.traumaLevelChecked, DATE_RE, h.id);
    assert.ok(typeof h.traumaLevelBasis === "string" && h.traumaLevelBasis.length > 20, h.id);
    if (h.traumaLevelStatus === "assumed") assert.match(h.traumaLevelBasis, /^Assumed/, `${h.id}: an assumed level must say so`);
  }
});

test("data: every PM-RAHAT status has a source, or an explicit unverified marker with the URLs tried", () => {
  for (const h of H) {
    const r = h.pmRahat;
    assert.ok(r && typeof r === "object", h.id);
    assert.ok([true, false, null].includes(r.designated), h.id);
    assert.match(r.source, URL_RE, h.id);
    assert.match(r.checked, DATE_RE, h.id);
    assert.ok(typeof r.basis === "string" && r.basis.length > 20, h.id);
    if (r.designated === null) {
      assert.equal(r.status, "unverified", h.id);
      assert.ok(Array.isArray(r.tried) && r.tried.length && r.tried.every(u => URL_RE.test(u)), `${h.id}: list the official lists tried`);
    } else assert.notEqual(r.status, "unverified", `${h.id}: a known status needs a source type`);
  }
});

test("PM-RAHAT: a designated trauma centre wins when it is at most 5 min further for a critical patient", () => {
  const r = pick([at("near", 10, 1, null), at("des", 14, 2, true)]);
  assert.equal(r.target.id, "des"); assert.equal(r.plan, "direct"); assert.equal(r.choice, "nearest_designated_trauma");
  assert.match(r.reason, /nearest PM-RAHAT-designated trauma centre/);
  assert.match(r.reason, /NEAR is about 10 min \(estimate\) but its PM-RAHAT status is unverified/);
});

test("PM-RAHAT: payment never sends a critical patient more than 5 min further", () => {
  const r = pick([at("near", 10, 1, false), at("des", 17, 1, true)]);
  assert.equal(r.target.id, "near"); assert.equal(r.choice, "nearest_trauma");
  assert.match(r.reason, /not PM-RAHAT designated/);
});

test("PM-RAHAT: the bound is 10 min for a serious patient", () => {
  assert.equal(pick([at("near", 10, 2, null), at("des", 19, 3, true)], "serious").target.id, "des");
  assert.equal(pick([at("near", 10, 2, null), at("des", 22, 3, true)], "serious").target.id, "near");
});

test("PM-RAHAT: a designated hospital that cannot meet the trauma need is never preferred", () => {
  const r = pick([at("des3", 2, 3, true), at("tc", 6, 1, null)]);
  assert.equal(r.target.id, "tc"); assert.equal(r.choice, "nearest_trauma");
});

test("PM-RAHAT: unknown status counts as not designated, but is never excluded", () => {
  const unknown = pick([at("u", 8, 1, null), at("missing", 12, 1, undefined)]);
  assert.equal(unknown.target.id, "u"); assert.match(unknown.reason, /PM-RAHAT designated: unverified/);
  assert.equal(unknown.ranked.length, 2);
  assert.equal(pick([at("only", 20, 1, null)]).target.id, "only");
  // unknown and "not designated" are treated alike for the preference
  assert.equal(pick([at("a", 10, 1, null), at("b", 12, 1, false)]).target.id, "a");
  assert.equal(pick([at("a", 10, 1, false), at("b", 12, 1, null)]).target.id, "a");
});

test("PM-RAHAT: payment does not change the plan or break the 30-minute stabilise limit", () => {
  // nearest is a level-3 hospital; the trauma centres are 28 min (unverified) and 32 min (designated) away
  const r = pick([at("chc", 0, 3, null), at("tc", 28, 1, null), at("des", 32, 1, true)]);
  assert.equal(r.plan, "direct"); assert.equal(r.target.id, "tc");
  // trauma centre over 30 min further: stabilise at the nearest even when it is not designated
  const s = pick([at("chc", 0, 3, null), at("des", 35, 1, true)]);
  assert.equal(s.plan, "stabilise_then_transfer"); assert.equal(s.target.id, "chc"); assert.match(s.reason, /unverified/);
});

test("PM-RAHAT: a designated nearest trauma centre says so", () => {
  const r = pick([at("des", 5, 1, true), at("other", 6, 1, null)]);
  assert.equal(r.target.id, "des"); assert.equal(r.choice, "nearest_trauma_designated");
  assert.match(r.reason, /free treatment up to ₹1.5 lakh for 7 days/);
});

test("requests: a designated backup is asked before a nearer unverified one only within the bound", () => {
  const R = RQ.rules();
  const near = pick([at("p", 5, 1, true), at("b1", 7, 1, null), at("b2", 10, 1, true), at("b3", 20, 1, true)]);
  assert.deepEqual(RQ.order(near, R), ["p", "b2", "b1", "b3"]);
  const far = pick([at("p", 5, 1, true), at("b1", 7, 1, null), at("b2", 13, 1, true)]);
  assert.deepEqual(RQ.order(far, R), ["p", "b1", "b2"]);
});

test("PM-RAHAT 24-hour clock: first hospitalisation within 24 h of the crash (guidelines cl. 2.4)", () => {
  const t0 = 1.8e12, h = 3600e3;
  assert.deepEqual(T.rahatClock(t0, t0 + 2 * h), { state: "open", leftMin: 22 * 60, at: null });
  assert.equal(T.rahatClock(t0, t0 + 25 * h).state, "over");
  assert.equal(T.rahatClock(t0, t0 + 30 * h, t0 + 3 * h).state, "met");
  assert.equal(T.rahatClock(t0, t0 + 30 * h, t0 + 25 * h).state, "missed");
  assert.equal(T.RAHAT.freeLine, "Free treatment up to ₹1.5 lakh for 7 days at designated hospitals (PM-RAHAT)");
});

test("PM-RAHAT police step: 24 h to answer, 48 h if life-threatening, and a line for the station without the patient's name", () => {
  const t0 = 1.8e12, h = 3600e3, tms = { at: t0, lifeThreatening: false, answer: null };
  assert.equal(T.policeClock(null, t0).state, "none");
  assert.deepEqual(T.policeClock(tms, t0 + 2 * h), { state: "waiting", dueAt: t0 + 24 * h, leftMin: 22 * 60 });
  assert.equal(T.policeClock(tms, t0 + 24 * h).state, "timed_out");
  assert.equal(T.policeClock({ ...tms, lifeThreatening: true }, t0 + 30 * h).leftMin, 18 * 60);
  assert.equal(T.policeClock({ ...tms, answer: { ok: true, at: t0 + h } }, t0 + 90 * h).state, "confirmed");
  assert.equal(T.policeClock({ ...tms, answer: { ok: false, at: t0 + h } }, t0).state, "not_confirmed");
  const line = T.policeLine({ id: "ab12", t: t0, lat: 20.3, lon: 85.8, hospitalName: "Test Hospital", name: "Asha", blood: "O+", tms }, t => "T" + (t - t0) / h);
  assert.match(line, /two-wheeler, T0 at 20\.30000, 85\.80000\. Patient at Test Hospital\. Fall Guard alert ab12\. .*by T24\.$/);
  assert.doesNotMatch(line, /Asha|O\+/);
});

test("real data: a critical crash near Khordha goes to the nearest designated trauma centre and the incident says so", () => {
  const r = T.rankHospitals({ lat: 20.19, lon: 85.63 }, H, "critical");
  assert.ok(r.target.traumaLevel <= 2);
  assert.equal(r.target.pmRahatDesignated, T.rahatOf(H.find(h => h.id === r.target.id)));
  assert.match(r.reason, /PM-RAHAT/);
});

test("incident: the destination's PM-RAHAT status travels with the alert, to the family view and after a switch", () => {
  const crypto = require("crypto"), { createCore } = require("../lib/core.js");
  const clock = { t: 1.8e12 }, db = {};
  const core = createCore({ hospitals: H, db, randomBytes: n => crypto.randomBytes(n), broadcast: () => {}, now: () => clock.t });
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.24, lon: 85.78, severity: "critical", t: clock.t }).json.incident;   // next to AIIMS
  assert.equal(inc.hospitalId, "aiims-bhubaneswar"); assert.deepEqual(inc.pmRahat, { designated: true, hospitalId: "aiims-bhubaneswar" });
  assert.equal(inc.choice, "nearest_trauma_designated");
  const track = core.handle("GET", `/api/track/${inc.token}`, {}, {}).json;
  assert.equal(track.pmRahatDesignated, true);
  // a backup (status unverified) accepts: the destination and its PM-RAHAT status switch with it
  const b = inc.requests.find(r => r.role === "backup" && r.pmRahatDesignated === null);
  core.handle("POST", `/api/incidents/${inc.id}/respond`, {}, { hospitalId: b.hospitalId, decision: "accept" });
  assert.equal(inc.hospitalId, b.hospitalId); assert.equal(inc.pmRahat.designated, null);
  assert.match(inc.reason, /PM-RAHAT designated: unverified/);
});

test("data: every contactCheck fact has an official source and a date, or says not checked; phone stays off the call button", () => {
  for (const h of H) {
    const c = h.contactCheck;
    assert.ok(c && c.usedForCallButton === false, h.id);
    for (const k of ["phone", "emergency24x7", "ct", "bloodBank"]) {
      const f = c[k];
      assert.ok(f, `${h.id}.${k}`);
      if (f.value === null) assert.equal(f.status, "not checked", `${h.id}.${k}`);
      else { assert.ok(URL_RE.test(f.source), `${h.id}.${k} source`); assert.match(f.checked, /^\d{4}-\d{2}-\d{2}$/); }
    }
    assert.equal(h.phone, null, `${h.id}: phone stays empty until a number is confirmed as a 24x7 casualty line`);
  }
});
