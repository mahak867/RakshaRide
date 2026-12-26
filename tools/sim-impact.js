// Impact model: minutes from crash to arrival at a trauma-capable hospital on NH-16 (Cuttack–Khordha).
// Writes results/IMPACT.md and results/impact.json.
// Run: node tools/sim-impact.js [--n 20000] [--seed 20261215]
//
// THIS IS A MODEL, NOT A MEASUREMENT OF OUTCOMES. Every input below is an assumption with a stated source or the
// words "assumption, no source". The point is to show which links of the chain Fall Guard shortens and by how much
// under stated inputs, and how the answer moves when an input moves (the sensitivity tables).
//
// Four arms are run on the SAME simulated crashes (common random numbers), so differences between arms come from the
// arm, not from sampling noise:
//   A  today: a witness finds the crash and calls 112/108 (or bystanders drive the victim), the caller is located by
//      voice, the ambulance takes the victim to the nearest facility, and a critical patient who lands in a facility
//      that cannot treat them is transferred.
//   B  A + Fall Guard phone alert (GPS pin, trauma-aware destination from lib/triage.js).
//   C  B + the ESP32 crash unit, which alerts when the phone is smashed or not detecting.
//   D  C + the bystander web page (3-tap report from a QR or link, GPS pin, trauma destination shown).
// Each arm only ADDS pathways to the one before it; for each crash the victim takes whichever pathway reaches
// definitive care first. That is an optimistic composition (it assumes the systems do not get in each other's way).
const fs = require("fs"), path = require("path");
const T = require("../lib/triage.js");

const ROOT = path.join(__dirname, "..");
const HOSPITALS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "hospitals.json"), "utf8")).hospitals;
const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "odisha-real.json"), "utf8"));

// Detector latencies come from the repo's own simulated evaluation (tools/evaluate.js → results/results.json).
function detectorLatencies() {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(ROOT, "results", "results.json"), "utf8"));
    return { phoneMs: r.phone.crash.latencyMs, unitMs: r.unit["crash, phone broken"].latencyMs, from: "results/results.json" };
  } catch { return { phoneMs: 3200, unitMs: 4500, from: "fallback (results/results.json missing)" }; }
}

// ---- corridor: NH-16 from Cuttack to Khordha ----
// Listed NH-16 blackspots from data/odisha-real.json (approximate place centres) plus three hand-placed points
// (Cuttack, Phulnakhara, Khordha) that are approximate to about 1–2 km. Ordered north to south.
const HAND = { cuttack: { name: "Cuttack (NH-16, approximate)", lat: 20.455, lon: 85.865 }, phulnakhara: { name: "Phulnakhara (approximate)", lat: 20.383, lon: 85.845 }, khordha: { name: "Khordha (NH-16, approximate)", lat: 20.182, lon: 85.62 } };
function corridor() {
  const bs = REAL.blackspots.filter(b => b.road === "NH-16" && b.lat != null && b.lat > 20.15 && b.lat < 20.5);
  const uniq = [];
  for (const b of bs) if (!uniq.some(u => u.lat === b.lat && u.lon === b.lon)) uniq.push({ name: b.name, lat: b.lat, lon: b.lon });
  // Order along the road, Cuttack end first: the road runs south, then west through Bhubaneswar, then south-west to
  // Khordha, so lat + lon falls monotonically along it.
  uniq.sort((a, b) => (b.lat + b.lon) - (a.lat + a.lon));
  return [HAND.cuttack, HAND.phulnakhara, ...uniq, HAND.khordha];
}
const ROUTE = corridor();
const SEGS = []; let ROUTE_KM = 0;
for (let i = 1; i < ROUTE.length; i++) { const km = T.haversineKm(ROUTE[i - 1], ROUTE[i]); SEGS.push({ a: ROUTE[i - 1], b: ROUTE[i], km, start: ROUTE_KM }); ROUTE_KM += km; }
function pointAt(u) {   // u in [0,1): a point a fraction u along the corridor
  const d = u * ROUTE_KM, s = SEGS.find(s => d < s.start + s.km) || SEGS[SEGS.length - 1], f = s.km ? (d - s.start) / s.km : 0;
  return { lat: s.a.lat + f * (s.b.lat - s.a.lat), lon: s.a.lon + f * (s.b.lon - s.a.lon), km: d };
}

// Geography per crash site, using the repo's own ETA rule (T.etaMin: straight line × 1.35 at 45 km/h) and hospital
// list. Precomputed on a 1 km grid along the corridor so the simulation is fast.
// What lib/triage.js asks for a critical patient: trauma level 1–2 and no data caveat ruling it out (docs/hospitals.md).
const CAPABLE = h => T.capableFor(h, "critical").ok;
// RR_IMPACT_ROAD=1 (tools/sim-impact-road.js): use OSRM road times from data/eta-matrix.json through lib/eta.js, the
// same road model the app uses, instead of straight line × 1.35. Sites further than 1.5 km from a matrix point fall
// back to the estimate; ROAD_STATS counts them.
const ROAD = process.env.RR_IMPACT_ROAD === "1" ? (() => { const E = require("../lib/eta.js"); return { E, model: E.create(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "eta-matrix.json"), "utf8"))) }; })() : null;
const ROAD_STATS = { road: 0, estimate: 0 };
const etaTo = (site, h) => { if (!ROAD) return T.etaMin(T.haversineKm(site, h)); const r = ROAD.E.to(ROAD.model, site, h); ROAD_STATS[r.source === "road" ? "road" : "estimate"]++; return r.minutes; };
function geoAt(site) {
  const rows = HOSPITALS.filter(h => h.lat != null).map(h => ({ h, eta: etaTo(site, h) })).sort((a, b) => a.eta - b.eta);
  const capable = rows.filter(r => CAPABLE(r.h));
  const tri = T.rankHospitals(site, HOSPITALS.filter(h => h.lat != null), "critical", ROAD ? { eta: ROAD.E.provider(ROAD.model) } : {});
  const capRanked = tri.ranked.filter(r => r.capable).sort((a, b) => a.etaMin - b.etaMin);
  const backup = capRanked.find(r => r.id !== tri.target.id) || tri.target;
  return {
    nearestEta: rows[0].eta, nearestName: rows[0].h.name, nearestCapable: CAPABLE(rows[0].h),
    capableEta: capable[0].eta, capableName: capable[0].h.name,
    appPlan: tri.plan, appEta: tri.target.etaMin, appName: tri.target.name, appCapable: CAPABLE(tri.target),
    backupEta: backup.etaMin, backupName: backup.name,
  };
}
const GEO_STEP_KM = 1;
const GEO = []; for (let d = 0; d <= ROUTE_KM + GEO_STEP_KM; d += GEO_STEP_KM) GEO.push(geoAt(pointAt(Math.min(d / ROUTE_KM, 0.999999))));
const geoFor = u => GEO[Math.min(GEO.length - 1, Math.round(u * ROUTE_KM / GEO_STEP_KM))];

// ---- inputs ----
// ln-normal given a median and a 90th percentile: value = median × exp(sigma × z), sigma = ln(p90/median) / 1.2816.
const LN = (median, p90) => ({ median, p90 });
const SOURCES = {
  morth2022: "MoRTH, Road Accidents in India 2022, as reported by Deccan Herald (2 Nov 2023): 20.4% of accidents between 18:00 and 21:00; the six hours from midnight to 06:00 had the fewest. https://www.deccanherald.com/india/in-2022-most-accidents-reported-from-6-pm-9-pm-2753697",
  plevin: "Plevin RE, Kaufman R, Fraade-Blanar L, Bulger EM. Evaluating the potential benefits of advanced automatic crash notification. Prehosp Disaster Med 2017;32(2):156–164 (US FARS: median crash-to-notification 2 min urban, 3 min rural; 8% of rural fatalities over 30 min; two CIREN victims not found until the next morning). https://www.cambridge.org/core/product/CD911B9D16847D697EFC3D3AA1740798/core-reader",
  drill: "ThePrint, \"After the crash, before the hospital: India's missing minutes\": a 112 control room took 37 minutes to locate the caller in a SaveLIFE highway drill (one drill, one observation). https://theprint.in/feature/around-town/after-the-crash-before-the-hospital-indias-missing-minutes-of-emergency-care/3081593/",
  soni: "Soni KD et al. Do the care process and survival chances differ in patients arriving to a level 1 Indian trauma center, during-hours and after-hours? J Emerg Trauma Shock 2019;12(2):128–134 (AIIMS Delhi, n=4,692: 45.8% arrived by ambulance, 25.6% private car, 15.5% police, 12.7% taxi/auto; 49.1% referred). https://pmc.ncbi.nlm.nih.gov/articles/PMC6557059",
  mathew: "Mathew A et al. Prehospital care for road traffic injury victims. J Emerg Trauma Shock 2024;17(3):166–171 (Thrissur, n=920: 10.3% arrived by ambulance, 53.2% by auto-rickshaw, 30.8% by car). https://pmc.ncbi.nlm.nih.gov/articles/PMC11563236",
  dharap: "Dharap SB, Kamath S, Kumar V. Does prehospital time affect survival of major trauma patients where there is no prehospital care? J Postgrad Med 2017;63(3):169–175 (Mumbai, n=1,181: 70% transferred; median injury-to-tertiary-care 5.10 h for transferred vs 1.52 h prehospital time for direct admissions). https://pmc.ncbi.nlm.nih.gov/articles/PMC5525481",
  statesman: "The Statesman, 19 Feb 2024: Odisha's 108 service reports an average response time of less than 20 minutes, down from 30. https://www.thestatesman.com/india/emergency-medical-ambulance-response-time-in-odisha-one-of-the-lowest-in-country-1503270991.html",
  research108: "RESEARCH.md (Odisha Assembly replies, not re-checked): rural 108 target 35 min, 45–60 min in KBK districts.",
  grsp: "SaveLIFE Foundation survey via GRSP: 74% of bystanders unlikely to help an injured crash victim. https://www.grsproadsafety.org/survey-in-india-reveals-that-3-out-of-4-bystanders-would-not-help-an-injured-road-crash-victim/",
  ecall: "European Commission: 112 eCall \"can speed up emergency response times by 40% in urban areas and 50% in the countryside\" (an estimate, not a measurement). https://transport.ec.europa.eu/transport-themes/smart-mobility/road/its-directive-and-action-plan/interoperable-eu-wide-ecall_en",
  repo: "This repository: lib/triage.js (ETA = straight line × 1.35 at 45 km/h; trauma level 1–2 for a critical patient), data/hospitals.json (16 hospitals; trauma levels partly assumed; dated caveats for facilities reported not working), results/results.json (simulated detector latency).",
};
const DEFAULTS = {
  nightShare: { v: 0.30, range: [0.15, 0.45], src: "morth2022", note: "share of crashes 18:00–06:00. MoRTH 2022 puts 20.4% in 18:00–21:00 alone, so 18:00–06:00 is above that; 0.30 is our assumption" },
  unwitnessedNight: { v: 0.30, range: [0, 0.6], src: "plevin", note: "share of night crashes nobody sees happen. Assumption; no Indian figure found. US rural data: 8% of fatalities notified after 30 min" },
  unwitnessedDay: { v: 0.05, range: [0, 0.15], src: "plevin", note: "share of day crashes nobody sees happen. Assumption" },
  discoverWitnessed: { v: LN(2, 5), src: "plevin", note: "minutes from crash to a witness calling. US median 2–3 min" },
  discoverUnwitnessed: { v: LN(30, 120), src: "plevin", note: "minutes until a passer-by finds an unwitnessed crash. Assumption; US cases found next morning exist" },
  locateVoice: { v: LN(5, 25), src: "drill", note: "minutes for 112/108 to place a voice caller on the map. Assumption; the 37-min drill sits at the 95th percentile of this choice" },
  privateTransport: { v: 0.5, range: [0.1, 0.9], src: "soni", note: "share of witnessed crashes where bystanders drive the victim instead of waiting for an ambulance. 54% non-ambulance arrivals at AIIMS Delhi (Soni 2019), 90% at Thrissur (Mathew 2024)" },
  privateLoad: { v: [3, 10], src: null, note: "minutes to load the victim into a car or auto. Assumption, no source (uniform)" },
  ambulanceResponse: { v: LN(18, 35), src: "statesman", note: "minutes from a located call to the ambulance at the scene. Odisha 108 average under 20 min (Statesman 2024); 35 min rural target as p90 (RESEARCH.md, not re-checked)" },
  onScene: { v: [5, 15], src: null, note: "minutes on scene before leaving. Assumption, no source (uniform)" },
  firstNotCapable: { v: 0.5, range: [0.2, 0.7], src: "dharap", note: "today, share of critical victims whose first facility cannot give trauma care. Proxy: 49.1% referred (Soni 2019), 70% transferred (Dharap 2017), both measured at tertiary centres" },
  transferDoor: { v: LN(60, 180), src: "dharap", note: "minutes at the first facility before a transfer leaves. Assumption; Dharap 2017 found transferred patients reached tertiary care a median 5.10 h after injury vs 1.52 h for direct" },
  adoption: { v: 1.0, range: [0.05, 1], src: null, note: "share of riders carrying Fall Guard (and, in C, the unit). 1.0 = the effect per equipped rider" },
  phoneSurvives: { v: 0.8, range: [0.5, 0.95], src: null, note: "phone works after the crash. Assumption, no source" },
  phoneDetects: { v: 0.8, range: [0.5, 1], src: null, note: "phone is in ride mode with the screen on and the detector confirms the crash. Assumption: simulated recall is 100% (results/RESULTS.md) but real-world recall and screen-off gaps are unmeasured" },
  dataCoverage: { v: 0.85, range: [0.5, 1], src: null, note: "mobile data at the crash site; otherwise the SMS code is used. Assumption, no source" },
  smsDelay: { v: [0.5, 3], src: null, note: "minutes for the SMS fallback to reach the server. Assumption; not tested on a live gateway" },
  unitDetects: { v: 0.85, range: [0.5, 1], src: null, note: "crash unit confirms the crash. Assumption: simulated recall 100%, never run on a board" },
  gsmCoverage: { v: 0.9, range: [0.6, 1], src: null, note: "GSM signal for the unit's SMS module. Assumption, no source" },
  falseAlarmShare: { v: 0.3, range: [0, 0.8], src: null, note: "share of device alerts that are false. Assumption: the dispatcher verifies an alert by call-back before dispatch with this probability" },
  verifyDelay: { v: LN(3, 8), src: null, note: "minutes for a call-back check before dispatch. Assumption, no source" },
  alertDispatch: { v: LN(2, 5), src: null, note: "minutes from a GPS-pinned alert to an ambulance being sent. Assumption, no source" },
  primaryDeclines: { v: 0.15, range: [0, 0.5], src: null, note: "the chosen trauma hospital declines; the next capable one on lib/triage.js's list takes the patient. Assumption" },
  bystanderUsesPage: { v: 0.2, range: [0.05, 0.4], src: "grsp", note: "a witness uses the 3-tap web report. Assumption; 74% say they are unlikely to help (SaveLIFE), which caps willingness near 26%" },
  reportTime: { v: [1, 3], src: null, note: "minutes to open the page and send 3 taps. Assumption (uniform)" },
  followsTraumaAdvice: { v: 0.5, range: [0, 1], src: null, note: "bystanders driving the victim go to the trauma hospital the page names. Assumption" },
};
const defaults = () => Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, d.v]));

// ---- RNG: mulberry32, seeded ----
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function normal(r) { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }

// One crash = a fixed set of uniform and normal draws. Parameters are applied to them at evaluation time, so a change
// in one parameter changes only the crashes it touches (common random numbers across arms and sensitivity runs).
const U_KEYS = ["site", "night", "witnessed", "private", "load", "onScene", "notCapable", "phoneOk", "phoneDet", "data", "sms", "unitDet", "gsm", "verify", "declines", "page", "report", "follow", "adopt"];
const Z_KEYS = ["discW", "discU", "locate", "resp", "door", "verifyT", "dispatch", "resp2"];
function drawCrashes(n, seed) {
  const r = rng(seed), out = new Array(n);
  for (let i = 0; i < n; i++) {
    const c = { u: {}, z: {} };
    for (const k of U_KEYS) c.u[k] = r();
    for (const k of Z_KEYS) c.z[k] = normal(r);
    out[i] = c;
  }
  return out;
}
// Coverage draws for tools/sim-coverage.js come from a SEPARATE stream (seed XOR 0xC0FE), so adding them leaves every
// draw above, and so every published number, unchanged.
const COV_KEYS = ["site", "tap", "g2", "pass", "reach"];
function drawCoverage(n, seed) {
  const r = rng((seed ^ 0xC0FE) >>> 0), out = new Array(n);
  for (let i = 0; i < n; i++) { const k = {}; for (const key of COV_KEYS) k[key] = r(); out[i] = k; }
  return out;
}
// Site state from one uniform: "dead" (no voice/SMS) with probability noVoice; otherwise "voice" (voice/SMS, no usable
// data) with probability noDataWhereVoice; otherwise "full". Raising either input only ever makes a site worse.
function siteState(x, P) {
  if (x < P.noVoice) return "dead";
  return (x - P.noVoice) / (1 - P.noVoice) < P.noDataWhereVoice ? "voice" : "full";
}
const ln = (p, z) => p.median * Math.exp(Math.log(p.p90 / p.median) / 1.2816 * z);
const uni = (range, u) => range[0] + (range[1] - range[0]) * u;

/** Minutes from crash to arrival at a trauma-capable hospital, per arm, for one crash.
 *  k: optional coverage draws (drawCoverage) for the no-signal model in tools/sim-coverage.js. Without k this is the
 *  published model, unchanged: phone, unit and witness each have their own independent signal draw. */
function evaluate(c, P, lat, k) {
  const g = geoFor(c.u.site), u = c.u, z = c.z;
  const night = u.night < P.nightShare;
  const witnessed = u.witnessed >= (night ? P.unwitnessedNight : P.unwitnessedDay);
  const site = k ? siteState(k.site, P) : null;
  // With a passing-traffic rate, an unwitnessed crash waits for the first passer-by who stops (exponential wait).
  const disc = witnessed ? ln(P.discoverWitnessed, z.discW)
    : k && P.passersPerHour ? -Math.log(1 - k.pass) / P.passersPerHour * 60 : ln(P.discoverUnwitnessed, z.discU);
  // In a dead zone the witness (or the passer-by) must first get to a place with signal before a voice call.
  const callAt = disc + (site === "dead" ? uni(P.reachSignal, k.reach) : 0);
  // today's destination: the nearest facility; if it cannot treat a critical patient (geography, or with probability
  // firstNotCapable a facility not on our list), a transfer follows.
  const transfer = !g.nearestCapable || u.notCapable < P.firstNotCapable;
  const toCareToday = transfer ? g.nearestEta + ln(P.transferDoor, z.door) + g.capableEta : g.capableEta;
  const onScene = uni(P.onScene, u.onScene);
  const isPrivate = witnessed && u.private < P.privateTransport;
  const privateLoad = uni(P.privateLoad, u.load);

  // Arm A
  const A = isPrivate ? disc + privateLoad + toCareToday
    : callAt + ln(P.locateVoice, z.locate) + ln(P.ambulanceResponse, z.resp) + onScene + toCareToday;

  // A GPS-pinned device alert at time t: verify (sometimes), dispatch, respond, go straight to the trauma hospital
  // lib/triage.js chose (or its backup if it declines). "stabilise_then_transfer" plans keep their transfer.
  const declines = u.declines < P.primaryDeclines;
  const appLeg = (declines ? g.backupEta : g.appEta) + (g.appPlan === "stabilise_then_transfer" ? ln(P.transferDoor, z.door) + g.capableEta : 0);
  const verify = u.verify < P.falseAlarmShare ? ln(P.verifyDelay, z.verifyT) : 0;
  const atScene = t => t + verify + ln(P.alertDispatch, z.dispatch) + ln(P.ambulanceResponse, z.resp);
  // If bystanders are driving the victim, an ambulance sent on an alert only helps if it reaches the scene before
  // they leave; otherwise the victim has already gone to the nearest facility.
  const leaves = isPrivate ? disc + privateLoad : Infinity;
  const pinned = t => (atScene(t) < leaves ? atScene(t) + onScene + appLeg : Infinity);
  const adopted = u.adopt < P.adoption;

  // Arm B: phone alert
  const phoneOn = adopted && u.phoneOk < P.phoneSurvives && u.phoneDet < P.phoneDetects;
  let phoneAlert = phoneOn, send;
  if (!k) send = u.data < P.dataCoverage ? 0.1 : uni(P.smsDelay, u.sms);
  // No-signal model: data sends at once; with voice/SMS only, the app opens an sms: link that someone has to tap
  // (public/index.html); in a dead zone nothing leaves the phone.
  else if (site === "full") send = 0.1;
  else if (site === "voice" && k.tap < P.smsTapped) send = uni(P.smsDelay, u.sms);
  else phoneAlert = false;
  const phoneT = lat.phoneMs / 60000 + 20 / 60 + send;   // confirm + 20 s countdown + network or SMS
  const B = Math.min(A, phoneAlert ? pinned(phoneT) : Infinity);

  // Arm C: crash unit when the phone could not alert (its SMS module; the unit reuses the phone's last position)
  // No-signal model: the unit's SIM800L needs a 2G network at the site, and, as the firmware is built
  // (hardware/crash-unit/crash_logic.h), it stays silent once a live phone has answered "A", even if that phone then
  // has no data. unitBackupNoData models the proposed change (not built): the phone hands the SOS back to the unit.
  const unitSignal = k ? site !== "dead" && k.g2 < P.unit2g : u.gsm < P.gsmCoverage;
  const unitFree = k ? !phoneOn || (P.unitBackupNoData && !phoneAlert) : !phoneAlert;
  const unitAlert = adopted && unitFree && u.unitDet < P.unitDetects && unitSignal;
  const unitT = lat.unitMs / 60000 + 15 / 60 + uni(P.smsDelay, u.sms) + (k && phoneOn ? 20 / 60 : 0);   // confirm + 15 s siren window + SMS (+ the phone's 20 s countdown when it hands back)
  const C = Math.min(B, unitAlert ? pinned(unitT) : Infinity);

  // Arm D: a witness uses the web report (GPS pin from their phone, trauma hospital shown). Open to any witness.
  let D = C, rep = null;
  if (witnessed && u.page < P.bystanderUsesPage && (!k || site === "full")) {   // the page needs mobile data
    rep = disc + uni(P.reportTime, u.report);
    D = Math.min(D, pinned(rep));
    if (isPrivate && u.follow < P.followsTraumaAdvice) D = Math.min(D, rep + privateLoad + g.capableEta);
  }
  const r = { A, B, C, D, night, witnessed, isPrivate, transfer };
  // Minutes until an alert LEAVES THE SITE on each path (null: that path sends nothing from the site).
  if (k) Object.assign(r, { site, out: { phone: phoneAlert ? phoneT : null, unit: unitAlert ? unitT : null, page: rep, call: isPrivate ? null : callAt } });
  return r;
}

const ARMS = ["A", "B", "C", "D"];
const ARM_NAME = { A: "A. Today (witness, voice call, nearest facility, transfer)", B: "B. + Fall Guard phone alert", C: "C. + ESP32 crash unit", D: "D. + bystander web report" };
function quant(sorted, q) { const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); }
function summarise(vals) {
  const s = Float64Array.from(vals).sort();
  return { n: s.length, median: +quant(s, 0.5).toFixed(1), p90: +quant(s, 0.9).toFixed(1), within60: +(s.filter(v => v <= 60).length / s.length).toFixed(4) };
}

/** Run the model. Returns per-arm summaries and a few breakdowns. */
function simulate(params = {}, { n = 20000, seed = 20261215, crashes } = {}) {
  const P = { ...defaults(), ...params }, lat = detectorLatencies();
  const cs = crashes || drawCrashes(n, seed);
  const vals = { A: [], B: [], C: [], D: [] }, night = { A: [], D: [] }, unw = { A: [], D: [] };
  let nNight = 0, nUnw = 0, nPrivate = 0, nTransfer = 0;
  for (const c of cs) {
    const r = evaluate(c, P, lat);
    for (const a of ARMS) vals[a].push(r[a]);
    if (r.night) { nNight++; night.A.push(r.A); night.D.push(r.D); }
    if (!r.witnessed) { nUnw++; unw.A.push(r.A); unw.D.push(r.D); }
    if (r.isPrivate) nPrivate++;
    if (r.transfer) nTransfer++;
  }
  const arms = Object.fromEntries(ARMS.map(a => [a, summarise(vals[a])]));
  return {
    params: P, n: cs.length, seed, latencies: lat, arms,
    mix: { night: nNight / cs.length, unwitnessed: nUnw / cs.length, privateTransport: nPrivate / cs.length, transferToday: nTransfer / cs.length },
    unwitnessed: nUnw ? { A: summarise(unw.A), D: summarise(unw.D) } : null,
    night: nNight ? { A: summarise(night.A), D: summarise(night.D) } : null,
  };
}

// One-way sensitivity: vary one input over a few values, everything else at its default, same crashes.
const SENS = {
  unwitnessedNight: [0, 0.15, 0.3, 0.45, 0.6],
  nightShare: [0.15, 0.3, 0.45],
  adoption: [0.05, 0.2, 0.5, 1],
  falseAlarmShare: [0, 0.3, 0.6, 0.8],
  ambulanceResponse: [LN(10, 20), LN(18, 35), LN(30, 60)],
  privateTransport: [0.1, 0.5, 0.9],
  firstNotCapable: [0, 0.2, 0.5, 0.7],
  phoneSurvives: [0.5, 0.8, 0.95],
  bystanderUsesPage: [0.05, 0.2, 0.4],
};
function sensitivity({ n = 20000, seed = 20261215 } = {}) {
  const crashes = drawCrashes(n, seed), out = {};
  for (const [k, vals] of Object.entries(SENS)) out[k] = vals.map(v => ({ value: v, arms: simulate({ [k]: v }, { crashes, seed }).arms }));
  return out;
}

// ---- report ----
const fmtV = v => (typeof v === "object" && v && "median" in v ? `median ${v.median}, p90 ${v.p90} min` : Array.isArray(v) ? `${v[0]}–${v[1]} min (uniform)` : String(v));
const pc = x => `${(100 * x).toFixed(1)}%`;
function report(base, sens, { n, seed }) {
  const L = [];
  L.push("# Impact model: minutes from crash to trauma care on NH-16 (Cuttack–Khordha)", "");
  L.push(`Generated by \`node tools/sim-impact.js\` (n = ${n} simulated critical crashes, seed ${seed}). Re-running with the same seed gives the same numbers.`, "");
  L.push("**This is a model, not an outcome measurement.** No patient data went into it. Every input is an assumption, each listed below with its source or marked \"no source\". It shows which links of the chain Fall Guard shortens and how the answer moves when an input moves. It does not show that anyone survived who would otherwise have died.", "");
  L.push("## What is modelled", "");
  L.push(`- **Who:** a rider with a **critical** injury (needs a trauma level 1–2 hospital, the rule in \`lib/triage.js\`), crashing at a random point on a ${ROUTE_KM.toFixed(1)} km polyline of NH-16 from Cuttack to Khordha. The polyline runs through the ${ROUTE.length - 3} listed NH-16 blackspots in \`data/odisha-real.json\` (approximate place centres) plus 3 hand-placed points (Cuttack, Phulnakhara, Khordha, about ±1–2 km).`);
  L.push("- **End point:** arrival at a trauma-capable hospital (level 1–2 in `data/hospitals.json`). Time inside the hospital, and any benefit of the pre-alert to the receiving team, is **not** modelled.");
  L.push("- **Travel times:** the repo's own rule, straight line × 1.35 at 45 km/h (`T.etaMin`), for every arm. It underestimates on winding roads and ignores traffic.");
  L.push("- **Arms** (each adds pathways to the one before; per crash the victim takes the fastest available pathway, which is optimistic for B–D):");
  for (const a of ARMS) L.push(`  - ${ARM_NAME[a]}`);
  L.push("  - A: a witness finds the crash (an unwitnessed one waits for a passer-by), then either bystanders drive the victim (no call) or a voice call to 112/108 is located, an ambulance responds, and the victim goes to the nearest facility; if that facility cannot treat a critical patient, a transfer follows.");
  L.push("  - B: if the rider's phone survives and detects the crash, a GPS-pinned alert goes out after the detector's confirmation time and the 20 s countdown (data, or the SMS fallback); after an optional call-back check, an ambulance goes to the pin and takes the victim straight to the hospital `lib/triage.js` picks (or its backup if it declines).");
  L.push("  - C: if the phone could not alert, the crash unit sends the SMS SOS 15 s after confirming.");
  L.push("  - D: a witness can send the 3-tap web report (GPS pin, no voice location); bystanders who drive the victim may follow the trauma hospital the page names.");
  L.push("");
  L.push("## Results (all inputs at their defaults)", "");
  L.push("| Arm | Median, min | 90th percentile, min | Reach trauma care within 60 min |", "|---|---|---|---|");
  for (const a of ARMS) { const s = base.arms[a]; L.push(`| ${ARM_NAME[a]} | ${s.median} | ${s.p90} | ${pc(s.within60)} |`); }
  L.push("");
  L.push(`Mix of simulated crashes: ${pc(base.mix.night)} at night, ${pc(base.mix.unwitnessed)} unwitnessed, ${pc(base.mix.privateTransport)} driven by bystanders, ${pc(base.mix.transferToday)} would need a transfer today. Detector timings come from ${base.latencies.from} (phone ${(base.latencies.phoneMs / 1000).toFixed(1)} s, crash unit with the phone broken ${(base.latencies.unitMs / 1000).toFixed(1)} s, both simulated).`, "");
  if (base.unwitnessed) L.push(`**Unwitnessed crashes only** (n = ${base.unwitnessed.A.n}): today median ${base.unwitnessed.A.median} min, p90 ${base.unwitnessed.A.p90}, ${pc(base.unwitnessed.A.within60)} within 60 min; with D, median ${base.unwitnessed.D.median}, p90 ${base.unwitnessed.D.p90}, ${pc(base.unwitnessed.D.within60)} within 60 min.`, "");
  if (base.night) L.push(`**Night crashes only** (n = ${base.night.A.n}): today median ${base.night.A.median} min, ${pc(base.night.A.within60)} within 60 min; with D, median ${base.night.D.median}, ${pc(base.night.D.within60)} within 60 min.`, "");
  const a60 = base.arms.A.within60;
  L.push(`**Calibration check, not a fit:** a 2025 article in *Health and Human Rights* says only about 20% of crash victims in India reach medical care within the golden hour (it cites a PMC article we have not opened; RESEARCH.md lists a similar 21% figure as unverified). That figure counts any medical care for all injuries, across India; ours counts trauma care for critical injuries on one corridor that passes through Bhubaneswar's hospitals. Arm A gives ${pc(a60)} within 60 min, ${a60 > 0.3 ? "well above that figure, so today's delays in this model are, if anything, too short, and the gaps between arms are not inflated by a pessimistic baseline" : a60 < 0.1 ? "well below that figure, so this model's baseline may be too pessimistic" : "in the same range as that figure"}. The inputs were not tuned to match it.`, "");
  L.push("## One-way sensitivity", "");
  L.push("Each table changes one input and keeps every other at its default, on the same simulated crashes. Cells: median minutes / share within 60 min.", "");
  const fmtCell = s => `${s.median} / ${pc(s.within60)}`;
  const label = { unwitnessedNight: "Share of night crashes unwitnessed", nightShare: "Share of crashes at night", adoption: "Rider adoption (app and unit)", falseAlarmShare: "False-alarm share of device alerts (→ call-back check)", ambulanceResponse: "Ambulance response, minutes", privateTransport: "Share of witnessed crashes driven by bystanders", firstNotCapable: "Today: share of first facilities not trauma-capable", phoneSurvives: "Phone survives the crash", bystanderUsesPage: "Witness uses the web report" };
  for (const [k, rows] of Object.entries(sens)) {
    L.push(`**${label[k] || k}** (default ${fmtV(DEFAULTS[k].v)})`, "");
    L.push(`| Value | ${ARMS.join(" | ")} |`, `|---|${ARMS.map(() => "---").join("|")}|`);
    for (const r of rows) L.push(`| ${fmtV(r.value)} | ${ARMS.map(a => fmtCell(r.arms[a])).join(" | ")} |`);
    L.push("");
  }
  L.push("## Inputs (all assumptions)", "");
  L.push("| Input | Default | Tested range | Basis |", "|---|---|---|---|");
  for (const [k, d] of Object.entries(DEFAULTS)) L.push(`| \`${k}\` | ${fmtV(d.v)} | ${d.range ? `${d.range[0]}–${d.range[1]}` : "–"} | ${d.note}${d.src ? ` [${d.src}]` : ""} |`);
  L.push("", "Sources:", "");
  for (const [k, s] of Object.entries(SOURCES)) L.push(`- **[${k}]** ${s}`);
  L.push("", "For comparison only (not an input): the European Commission estimates that automatic crash calls (eCall) speed up emergency response by 40% in urban areas and 50% in rural ones [ecall]. Bosch makes a similar \"up to half\" claim for motorcycles (RESEARCH.md).", "");
  // Numbers for the falsification notes, read from the sensitivity runs rather than typed in.
  const row = (k, v) => sens[k].find(r => JSON.stringify(r.value) === JSON.stringify(v)).arms;
  const gap = (arms, x = "B") => +(arms.A.median - arms[x].median).toFixed(1);
  const noTransfer = row("firstNotCapable", 0), allPrivate = row("privateTransport", 0.9), noUnw = row("unwitnessedNight", 0), fastAmb = row("ambulanceResponse", LN(10, 20)), lowAdopt = row("adoption", 0.2);
  L.push("## Where the minutes come from", "");
  L.push(`- **Skipping the transfer is the biggest lever, and it rests on an assumption.** At the defaults, B's median is ${gap(base.arms)} min shorter than A's. If no critical victim needed a transfer today except where the nearest listed hospital is not trauma-capable (\`firstNotCapable\` = 0), the gap is ${gap(noTransfer)} min (A ${noTransfer.A.median}, B ${noTransfer.B.median}). The 0.5 default is a proxy taken from referral shares measured at tertiary centres in Delhi and Mumbai, not from Odisha.`);
  L.push(`- **Finding unwitnessed crashes matters most for the crashes it touches, but they are a minority here.** Unwitnessed crashes are ${pc(base.mix.unwitnessed)} of the mix; for them the median falls from ${base.unwitnessed ? base.unwitnessed.A.median : "–"} to ${base.unwitnessed ? base.unwitnessed.D.median : "–"} min. With no unwitnessed night crashes at all, the A–B gap is still ${gap(noUnw)} min.`);
  L.push(`- **The crash unit (C) mostly helps the tail:** p90 ${base.arms.B.p90} → ${base.arms.C.p90} min, because it covers the crashes where the phone is smashed or not detecting.`);
  L.push(`- **The bystander page (D) adds little on top of C for equipped riders** (median ${base.arms.C.median} → ${base.arms.D.median}); its value is for riders without the app: at 20% adoption, C reaches ${pc(lowAdopt.C.within60)} within 60 min and D ${pc(lowAdopt.D.within60)}.`);
  L.push("");
  L.push("## What would make this model wrong", "");
  L.push(`- **Today's first facility is usually trauma-capable.** On this corridor most listed hospitals are level 1–2 (several levels only assumed, and private hospitals may not take 108 patients). If 108 already takes critical victims straight to a trauma centre, the median gain of B shrinks from ${gap(base.arms)} to about ${gap(noTransfer)} min.`);
  L.push(`- **Witnesses are almost always there, and callers are located fast.** With no unwitnessed night crashes the A–B median gap is ${gap(noUnw)} min; the gain then rests on the transfer and on skipping voice location.`);
  L.push(`- **Most victims are driven by bystanders.** At 90% private transport (Thrissur's share of non-ambulance arrivals), today's median is ${allPrivate.A.median} min, B's ${allPrivate.B.median} and D's ${allPrivate.D.median}. An ambulance sent on an alert only helps if it reaches the scene before the bystanders leave, so B's remaining gain comes from unwitnessed crashes and the few ambulance cases, and D's advice to the drivers (go to the trauma hospital) adds the most.`);
  L.push(`- **Ambulances are much faster or slower than assumed.** Response time sits in every arm. With a median of 10 min, A is ${fastAmb.A.median} min and B ${fastAmb.B.median} (gap ${gap(fastAmb)} min, against ${gap(base.arms)} at the default).`);
  L.push("- **Device alerts are not trusted.** Here a false alarm costs a call-back of a few minutes. If dispatchers ignore device alerts, B and C collapse to A. A pilot must measure false alarms per 100 km (TESTING.md) and how 108 treats such alerts.");
  L.push("- **The phone or unit does not detect real crashes.** Detection probabilities here are guesses; the 100% recall in results/RESULTS.md is on simulated traces.");
  L.push("- **Travel times are wrong.** Straight line × 1.35 at 45 km/h is used in every arm, so it shifts all arms; congestion in Bhubaneswar would lengthen all of them.");
  L.push("- **The composition is optimistic.** For each crash the fastest available pathway wins, as if 112, 108, the hospital desk and bystanders never got in each other's way.");
  L.push("- **The test that settles it:** the timed \"missing minutes\" drill in research/prior-art.md (voice-only caller vs Fall Guard alert, median and range), then 108 call logs and hospital arrival times from a pilot. If measured times for a link (location, dispatch, transfer) fall outside the ranges tested above, the model is wrong for that link and should be refitted.");
  return L.join("\n") + "\n";
}

module.exports = { ROAD_STATS, roadMode: !!ROAD, simulate, sensitivity, drawCrashes, evaluate, defaults, DEFAULTS, SOURCES, ROUTE, routeKm: () => ROUTE_KM, geoFor, LN, ARMS, summarise, detectorLatencies, drawCoverage, siteState };

if (require.main === module) {
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : null; };
  const n = arg("--n") || 20000, seed = arg("--seed") || 20261215;
  const base = simulate({}, { n, seed }), sens = sensitivity({ n, seed });
  const C = require("./sim-coverage.js"), coverage = C.coverageRun({ n, seed });
  const dir = path.join(ROOT, "results");
  fs.writeFileSync(path.join(dir, "impact.json"), JSON.stringify({ note: "model, not an outcome measurement; all inputs are assumptions (see IMPACT.md)", n, seed, route: { km: +ROUTE_KM.toFixed(1), points: ROUTE }, defaults: DEFAULTS, sources: SOURCES, base, sensitivity: sens, coverage }, null, 1) + "\n");
  fs.writeFileSync(path.join(dir, "IMPACT.md"), report(base, sens, { n, seed }) + "\n" + C.coverageSection(coverage));
  for (const a of ARMS) console.log(ARM_NAME[a].padEnd(60), JSON.stringify(base.arms[a]));
}
