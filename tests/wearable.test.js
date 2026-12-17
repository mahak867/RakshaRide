const test = require("node:test"), assert = require("node:assert"), crypto = require("crypto");
const W = require("../lib/wearable.js"), H = require("../lib/handover.js");
const { createCore } = require("../lib/core.js");
const hospitals = require("../data/hospitals.json").hospitals;

// ---------------- Heart Rate Measurement packets (GATT 0x2A37) ----------------
test("wearable: parses 8-bit and 16-bit heart rate values", () => {
  assert.deepEqual(W.parseHeartRate([0x00, 72]), { bpm: 72, format: 8, contactSupported: false, contact: null, energyKJ: null, rrRaw: [], rr: [] });
  const r16 = W.parseHeartRate([0x01, 0x2c, 0x01]);   // 300 as UINT16 little-endian
  assert.equal(r16.bpm, 300); assert.equal(r16.format, 16);
  const r16small = W.parseHeartRate(Uint8Array.from([0x01, 0x48, 0x00]));
  assert.equal(r16small.bpm, 72, "16-bit format is allowed for values under 256");
  // DataView and ArrayBuffer work too (what Web Bluetooth hands the page)
  const buf = Uint8Array.from([0x00, 0x99, 0x00, 0x00]).buffer;
  assert.equal(W.parseHeartRate(new DataView(buf, 0, 2)).bpm, 153);
  assert.equal(W.parseHeartRate(buf).bpm, 153);
});

test("wearable: sensor contact bits (not supported / supported + no contact / supported + contact)", () => {
  assert.equal(W.parseHeartRate([0x00, 80]).contact, null);
  assert.equal(W.parseHeartRate([0x02, 80]).contact, null, "bit 1 without the support bit means nothing");
  assert.equal(W.parseHeartRate([0x04, 80]).contact, false);
  assert.equal(W.parseHeartRate([0x06, 80]).contact, true);
  assert.equal(W.parseHeartRate([0x06, 80]).contactSupported, true);
});

test("wearable: energy expended and RR intervals in 1/1024 s, in every flag combination", () => {
  const e = W.parseHeartRate([0x08, 90, 0x10, 0x27]);   // 10000 kJ
  assert.equal(e.energyKJ, 10000); assert.deepEqual(e.rr, []);
  const rr = W.parseHeartRate([0x10, 60, 0x00, 0x04, 0x00, 0x02]);   // 1024 -> 1 s, 512 -> 0.5 s
  assert.deepEqual(rr.rrRaw, [1024, 512]); assert.deepEqual(rr.rr, [1, 0.5]);
  const all = W.parseHeartRate([0x1f, 0x2c, 0x01, 0xe8, 0x03, 0x33, 0x03]);   // 16-bit 300 bpm, contact, 1000 kJ, RR 819/1024
  assert.equal(all.bpm, 300); assert.equal(all.contact, true); assert.equal(all.energyKJ, 1000); assert.deepEqual(all.rrRaw, [819]); assert.equal(all.rr[0], 0.7998);
  // round trip through the encoder for all 32 flag combinations of the defined bits
  for (let f = 0; f < 32; f++) {
    const wide = !!(f & 1), contact = f & 4 ? !!(f & 2) : null, energyKJ = f & 8 ? 1234 : null, rrs = f & 16 ? [0.75, 0.8] : [];
    const p = W.parseHeartRate(W.encodeHeartRate({ bpm: 101, contact, energyKJ, rr: rrs, wide }));
    assert.equal(p.bpm, 101, "flags " + f); assert.equal(p.format, wide ? 16 : 8); assert.equal(p.contact, contact); assert.equal(p.energyKJ, energyKJ);
    assert.deepEqual(p.rrRaw, rrs.map(s => Math.round(s * 1024)));
  }
  // an odd trailing byte is not an RR interval; truncated packets are refused
  assert.deepEqual(W.parseHeartRate([0x10, 60, 0x00, 0x04, 0x07]).rrRaw, [1024]);
  assert.equal(W.parseHeartRate([0x01, 0x48]), null);
  assert.equal(W.parseHeartRate([0x08, 90, 0x10]), null);
  assert.equal(W.parseHeartRate([0x00]), null);
  assert.equal(W.parseHeartRate(null), null);
});

// ---------------- rolling buffer and the SOS snapshot ----------------
const T0 = Date.UTC(2026, 11, 12, 5, 12);   // 10:42 IST
function filled(bpmAt, seconds = 150, opts = {}) {
  const clock = { t: T0 }, v = new W.Vitals({ now: () => clock.t });
  for (let s = 1; s <= seconds; s++) { clock.t = T0 + s * 1000; const b = bpmAt(s); v.push(b == null ? { bpm: 0, contact: false } : { bpm: b, contact: true }); if (opts.impactAt === s) v.markImpact(); }
  return { v, clock };
}

test("wearable buffer: keeps 2 minutes, stats over 60 s, drops no-contact and out-of-range readings", () => {
  const { v, clock } = filled(s => (s <= 90 ? 70 : 100 + (s - 90)), 150);
  assert.equal(v.samples.length, 120, "window is 2 minutes");
  const st = v.stats();
  assert.equal(st.n, 60); assert.equal(st.min, 101); assert.equal(st.max, 160);
  assert.equal(v.trend(), "rising");
  assert.equal(v.push({ bpm: 0, contact: false }), false);
  assert.equal(v.push({ bpm: 300 }), false, "300 bpm is not counted");
  assert.equal(v.push({ bpm: 15 }), false);
  assert.equal(v.latest().bpm, 160); assert.equal(v.contact, null);
  clock.t += 5000; v.push({ bpm: 120, contact: true }); assert.equal(v.latest().bpm, 120); assert.equal(v.contact, true);
});

test("wearable snapshot: before and after impact, one sample a second, capped, null when stale", () => {
  const { v, clock } = filled(s => (s < 100 ? 80 : 130), 140, { impactAt: 100 });
  const snap = v.snapshot({ source: "ble-hr", device: "Strap <b>X</b>\u0007" });
  assert.equal(snap.v, 1); assert.equal(snap.source, "ble-hr"); assert.equal(snap.device, "Strap bX/b");
  assert.equal(snap.hrNow, 130); assert.equal(snap.hrAt, clock.t);
  assert.equal(snap.preImpactHr, 80); assert.equal(snap.postImpactHr, 130);
  assert.equal(snap.hrMin, 80); assert.equal(snap.hrMax, 130);
  assert.ok(snap.samples.length <= W.RULES.maxSamples && snap.samples.length >= 119);
  assert.deepEqual(snap.samples[snap.samples.length - 1], [0, 130]);
  assert.ok(snap.samples.every(s => s[0] <= 0 && s[0] >= -120));
  assert.equal(JSON.stringify(snap).length < 2500, true, "small enough for an SOS");
  assert.equal(v.snapshot({ source: "bogus" }).source, "ble-hr");
  clock.t += 3 * 60e3;
  assert.equal(v.snapshot(), null, "no reading for over 2 minutes: nothing to send");
});

// ---------------- simulated band ----------------
test("simulated wearable: rest -> ride -> impact spike -> after, repeatable, built from real packets", () => {
  const tr = W.simulatedTrace({ seed: 3, seconds: 140, rideFromSec: 20, impactSec: 80 });
  assert.deepEqual(tr, W.simulatedTrace({ seed: 3, seconds: 140, rideFromSec: 20, impactSec: 80 }), "seeded");
  const avg = (a, b) => { const xs = tr.filter(([s]) => s >= a && s <= b).map(r => r[1]); return xs.reduce((x, y) => x + y, 0) / xs.length; };
  assert.ok(Math.abs(avg(10, 19) - 72) < 6, "resting about 72");
  assert.ok(avg(60, 79) > 88 && avg(60, 79) < 104, "riding about 96");
  assert.ok(Math.max(...tr.filter(([s]) => s >= 80 && s <= 100).map(r => r[1])) >= 125, "spike after the impact");
  assert.ok(tr.every(([, b]) => b >= 20 && b <= 250));
  const off = W.simulatedTrace({ seed: 3, seconds: 100, impactSec: 80, strapOffSec: 90 });
  assert.ok(off.filter(([s]) => s >= 90).every(([, b]) => b === null), "strap off: no readings");
  const band = new W.SimulatedBand({ seed: 1 }), r = band.next(1);
  assert.equal(r.contact, true); assert.equal(r.rr.length, 1);
});

// ---------------- server: validation, storage, live updates ----------------
function make(clock) {
  const db = {}, events = [];
  const core = createCore({ hospitals, db, randomBytes: n => crypto.randomBytes(n), broadcast: (type, d) => events.push({ type, d }), now: () => clock.t });
  return { core, db, events };
}
const goodVitals = (t, over = {}) => ({ v: 1, source: "ble-hr", device: "HR strap", t, hrNow: 128, hrAt: t - 1000, hrMin: 80, hrMax: 131, hrMean: 104,
  impactAt: t - 25000, preImpactHr: 82, postImpactHr: 126, trend: "rising", contact: true, samples: Array.from({ length: 120 }, (_, k) => [k - 119, k < 95 ? 82 : 128]), ...over });

test("core: an SOS stores cleaned vitals; bad vitals are dropped, the alert still goes out", () => {
  const clock = { t: T0 + 60e3 }, { core } = make(clock);
  const sos = (p) => core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", ...p });
  const r = sos({ riderId: "w1", vitals: goodVitals(clock.t) });
  assert.equal(r.status, 201);
  const v = r.json.incident.vitals;
  assert.equal(v.hrNow, 128); assert.equal(v.samples.length, 120); assert.deepEqual(v.live, []); assert.equal(v.dropped, 0);
  // samples: bad rows dropped and the rest capped at 120
  const many = sos({ riderId: "w2", vitals: goodVitals(clock.t, { samples: Array.from({ length: 300 }, (_, k) => [-(k % 600), 90]).concat([[5, 90], [-1, 400], "x"]) }) }).json.incident.vitals;
  assert.equal(many.samples.length, 120); assert.equal(many.dropped, 183);
  for (const bad of [{ hrNow: 400 }, { hrNow: 10 }, { source: "fitbit-cloud" }, { v: 2 }, { t: "now" }, { t: clock.t + 3600e3 }, { samples: new Array(601).fill([0, 80]) }, { samples: "x" }]) {
    const inc = sos({ riderId: "b" + Math.random().toString(36).slice(2, 8), vitals: goodVitals(clock.t, bad) });
    assert.equal(inc.status, 201, JSON.stringify(bad)); assert.equal(inc.json.incident.vitals, undefined, JSON.stringify(bad));
  }
  assert.equal(sos({ riderId: "w3", vitals: "nonsense" }).json.incident.vitals, undefined);
  const odd = sos({ riderId: "w4", vitals: goodVitals(clock.t, { device: "x".repeat(500), trend: "<script>", contact: "yes", evil: 1 }) }).json.incident.vitals;
  assert.equal(odd.device.length, 40); assert.equal(odd.trend, null); assert.equal(odd.contact, null); assert.equal(odd.evil, undefined);
});

test("core: tracking route takes heart-rate updates with the location, validated, broadcast, no extra track points", () => {
  const clock = { t: T0 + 60e3 }, { core, events } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, severity: "serious", vitals: goodVitals(clock.t) }).json.incident;
  const post = b => core.handle("POST", `/api/track/${inc.token}`, {}, { lat: 20.3, lon: 85.84, ...b });
  events.length = 0;
  clock.t += 5000; assert.equal(post({ hr: 131, t: clock.t - 500 }).status, 200);
  assert.deepEqual(inc.vitals.live, [[clock.t - 500, 131]]); assert.equal(inc.vitals.hrNow, 131);
  assert.equal(inc.track.length, 1, "same place: no new track point");
  assert.equal(events[0].type, "update"); assert.equal(events[0].d.vitals.hrNow, 131);
  assert.equal(post({ hr: 300 }).status, 400); assert.equal(post({ hr: "fast" }).status, 400); assert.equal(post({ hr: 0 }).status, 400);
  clock.t += 5000; post({ hr: 133, t: 5 });   // implausible device time: server time is used
  assert.deepEqual(inc.vitals.live[1], [clock.t, 133]);
  clock.t += 5000; post({ lat: 20.31, hr: 129, contact: false });
  assert.equal(inc.track.length, 2, "moved: the point is kept"); assert.equal(inc.vitals.contact, false);
  assert.equal(post({}).status, 200, "a plain location update still works");
  for (let k = 0; k < 400; k++) { clock.t += 1000; post({ hr: 100 + (k % 50) }); }
  assert.equal(inc.vitals.live.length, W.RULES.maxLive, "live series capped");
  // an alert sent without a wearable can start sharing later
  const plain = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, riderId: "late" }).json.incident;
  core.handle("POST", `/api/track/${plain.token}`, {}, { lat: 20.3, lon: 85.84, hr: 97, source: "simulated", device: "Demo band" });
  assert.equal(plain.vitals.source, "simulated"); assert.equal(plain.vitals.hrNow, 97); assert.equal(plain.vitals.lateStart, true);
  assert.match(plain.timeline[plain.timeline.length - 1].what, /wearable heart rate now shared/);
});

test("core: the family tracking page gets no heart-rate readings, only that a wearable is connected", () => {
  const clock = { t: T0 + 60e3 }, { core } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, vitals: goodVitals(clock.t) }).json.incident;
  core.handle("POST", `/api/track/${inc.token}`, {}, { lat: 20.3, lon: 85.84, hr: 140 });
  const fam = core.handle("GET", `/api/track/${inc.token}`).json;
  assert.equal(fam.wearable, true); assert.equal(fam.vitals, undefined); assert.equal(fam.handover, undefined);
  const s = JSON.stringify(fam);
  for (const k of ["140", "128", "hrNow", "bpm", "samples"]) assert.ok(!s.includes(k), k);
  const none = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, riderId: "nw" }).json.incident;
  assert.equal(core.handle("GET", `/api/track/${none.token}`).json.wearable, false);
});

test("core: retention cuts the heart-rate series after 24 h, keeping the summary", () => {
  const clock = { t: T0 + 60e3 }, { core, db } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, vitals: goodVitals(clock.t) }).json.incident;
  core.handle("POST", `/api/track/${inc.token}`, {}, { lat: 20.3, lon: 85.84, hr: 120 });
  clock.t += 25 * 3600e3; core.purge();
  const v = db.incidents[0].vitals;
  assert.deepEqual(v.samples, []); assert.deepEqual(v.live, []); assert.equal(v.trimmed, true);
  assert.equal(v.hrMax, 131); assert.equal(v.preImpactHr, 82);
});

// ---------------- handover: Signs text and the activation "check" notes ----------------
const base = (over = {}) => ({ id: "abc12345", t: T0, receivedAt: T0 + 20e3, lat: 20.3, lon: 85.84, severity: "serious", via: "app", status: "alerted",
  acks: [], timeline: [], track: [{ lat: 20.3, lon: 85.84, at: T0 }], hospitalName: "AIIMS Bhubaneswar", etaMin: 14, plan: "direct", ...over });
const stored = (over = {}) => W.clean(goodVitals(T0, { hrAt: T0, ...over }), T0);

test("handover: Signs carries the wearable reading, labelled as not clinically verified", () => {
  const i = base({ vitals: stored() });
  const h = H.build(i, { now: T0 + 5000 });
  assert.equal(h.signs.text, "conscious: unknown; breathing: unknown; HR 128 bpm from rider's wearable (HR strap) at 10:42 IST, not clinically verified; other vital signs: none received");
  assert.deepEqual(h.signs.heartRate, { bpm: 128, at: T0, ageSec: 5, source: "ble-hr", device: "HR strap", simulated: false, verified: false });
  assert.match(h.short, /S:unknown HR128\(wearable\)/); assert.ok(h.short.length <= 300);
  assert.match(h.speak, /Heart rate 128 from the rider's wearable, not clinically verified\./);
  assert.ok(H.activate(i).missing.includes("vital signs other than the wearable's heart rate"));
  // stale reading: says so
  assert.match(H.build(i, { now: T0 + 4 * 60e3 }).signs.text, /at 10:42 IST, not clinically verified; no new reading for 4 min;/);
  // live updates replace the snapshot's reading
  i.vitals.live.push([T0 + 60e3, 117]);
  assert.match(H.build(i, { now: T0 + 61e3 }).signs.text, /HR 117 bpm from rider's wearable \(HR strap\) at 10:43 IST/);
  // simulated data is never passed off as real
  const sim = H.build(base({ vitals: stored({ source: "simulated", device: "Demo band" }) }), { now: T0 });
  assert.match(sim.signs.text, /HR 128 bpm from a SIMULATED wearable \(demo data\)/); assert.match(sim.short, /HR128\(sim\)/);
  // no wearable: unchanged wording
  assert.equal(H.build(base(), { now: T0 }).signs.text, "conscious: unknown; breathing: unknown; vital signs: none received");
});

test("handover: wearable readings never change the tier; they only add check notes", () => {
  const impactAt = T0 - 25e3;
  // sustained high rate after the impact
  const hi = base({ vitals: stored({ impactAt: T0 - 45e3, samples: Array.from({ length: 60 }, (_, k) => [k - 59, k < 20 ? 85 : 132]) }) });
  const a = H.activate(hi, { now: T0 + 2000 });
  assert.equal(a.tier, "routine", "same tier as without the wearable");
  assert.deepEqual(a.checks.map(c => c.id), ["hr_sustained_high"]);
  assert.equal(a.checks[0].tier, "check"); assert.match(a.checks[0].basis, /No field-triage criterion uses heart rate alone.*"Heart rate >SBP"/);
  assert.match(a.checks[0].text, /Measure blood pressure on arrival/);
  assert.equal(H.activate(base(), { now: T0 }).tier, a.tier);
  // readings stopped right after the impact and have not come back
  const lost = base({ vitals: stored({ impactAt, hrAt: impactAt + 8000, hrNow: 140, samples: Array.from({ length: 40 }, (_, k) => [k - 57, 90]) }) });
  const b = H.activate(lost, { now: T0 + 30e3 });
  assert.deepEqual(b.checks.map(c => c.id), ["hr_lost_after_impact"]);
  assert.match(b.checks[0].text, /cannot tell which/);
  // a band that never worked before the impact is not "lost after impact"
  assert.deepEqual(H.activate(base({ vitals: stored({ impactAt, samples: [[-1, 128]] }) }), { now: T0 + 60e3 }).checks, []);
  // normal readings: no checks
  assert.deepEqual(H.activate(base({ vitals: stored({ impactAt, hrNow: 88, samples: Array.from({ length: 60 }, (_, k) => [k - 59, 88]) }) }), { now: T0 + 1000 }).checks, []);
  // a sustained low rate
  const lo = H.activate(base({ vitals: stored({ impactAt: T0 - 45e3, hrNow: 48, samples: Array.from({ length: 60 }, (_, k) => [k - 59, k < 20 ? 80 : 48]) }) }), { now: T0 + 1000 });
  assert.deepEqual(lo.checks.map(c => c.id), ["hr_sustained_low"]);
  // a raised suggestion would be written to the timeline: a check never raises it
  const clock = { t: T0 + 60e3 }, { core } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, vitals: goodVitals(clock.t) }).json.incident;
  const tier0 = inc.activation.tier, lines = inc.timeline.length;
  for (let k = 0; k < 10; k++) { clock.t += 5000; core.handle("POST", `/api/track/${inc.token}`, {}, { lat: 20.3, lon: 85.84, hr: 170 }); }
  assert.equal(inc.activation.tier, tier0); assert.equal(inc.timeline.length, lines);
  assert.ok(inc.activation.checks.some(c => c.id === "hr_sustained_high"));
});

test("wearable liveView: plain flags, cited range, no diagnosis words", () => {
  const v = stored({ hrNow: 128, contact: false });
  const lv = W.liveView(v, T0 + 30e3);
  assert.deepEqual(lv.flags.map(f => f.id), ["no_reading", "no_contact", "above_resting"]);
  assert.match(lv.flags[0].text, /No new reading from the rider's wearable for 30 s/);
  assert.match(lv.flags[2].text, /60-100 bpm \(American Heart Association/);
  const all = JSON.stringify(lv).toLowerCase();
  for (const w of ["tachycardia", "bradycardia", "shock", "arrhythmia", "cardiac arrest"]) assert.ok(!all.includes(w), w);
  assert.equal(W.liveView(null), null);
});

test("handover: an SOS from the Apple Watch companion names Apple Watch fall detection as the source", () => {
  const i = base({ detector: { source: "apple-watch-fall" }, vitals: stored({ source: "healthkit", device: "Apple Watch" }) });
  const h = H.build(i, { now: T0 });
  assert.match(h.mechanism.text, /detected by Apple Watch fall detection$/);
  assert.match(h.signs.text, /HR 128 bpm from rider's wearable \(Apple Watch\)/);
  assert.match(h.short, /M:2W crash speed\? watch /);
  assert.equal(H.activate(i).tier, "routine", "a fall alert alone is not a field-triage criterion here");
});

// The judge demo's crash record once read "now 129 bpm, range 70-111": the SOS's own 60 s min / max next to a latest
// value that live updates had moved on since. The range shown next to the latest reading must contain it.
test("wearable: the range shown with the latest reading always contains it (SOS snapshot, then live updates)", () => {
  const fs = require("fs"), path = require("path");
  const t0 = T0 - 200e3, clock = { t: t0 }, band = new W.SimulatedBand({ seed: 11 }), vit = new W.Vitals({ now: () => clock.t });
  for (let s = 1; s <= 90; s++) {   // rest, ride, impact at 80 s, then the SOS at 90 s (countdown shortened)
    if (s === 20) band.setPhase("ride");
    if (s === 80) { band.setPhase("impact"); vit.markImpact(clock.t + 1000); }
    clock.t += 1000; vit.push(band.next(1), clock.t);
    const snap = vit.snapshot({ source: "simulated", device: "Simulated band" });
    assert.ok(snap.hrMin <= snap.hrNow && snap.hrNow <= snap.hrMax, `snapshot at ${s} s: ${snap.hrNow} in ${snap.hrMin}-${snap.hrMax}`);
  }
  const { core } = make(clock);
  const inc = core.handle("POST", "/api/incidents", {}, { lat: 20.3, lon: 85.84, vitals: vit.snapshot({ source: "simulated", device: "Simulated band" }) }).json.incident;
  assert.ok(inc.vitals, "vitals stored");
  const sosMax = inc.vitals.hrMax;
  // live updates after the SOS: the rate keeps rising past the SOS's own maximum (as the simulated band does after a crash)
  for (let k = 1; k <= 12; k++) {
    clock.t += 5000;
    const r = core.handle("POST", `/api/track/${inc.token}`, {}, { lat: 20.3, lon: 85.84, hr: sosMax + 2 * k, t: clock.t });
    assert.ok(r.status === 200 || (r.json && r.json.ok !== false), "live update accepted");
  }
  const lv = W.liveView(inc.vitals, clock.t);
  assert.equal(lv.hr, sosMax + 24, "the latest reading is the last live update");
  assert.ok(lv.hr > lv.hrMax, "the SOS's own 60 s maximum is older than the latest reading (so it must not be shown as its range)");
  assert.ok(lv.recentN > 0 && lv.recentMin <= lv.hr && lv.hr <= lv.recentMax, `latest ${lv.hr} in ${lv.recentMin}-${lv.recentMax}`);
  assert.equal(lv.recentMax, lv.hr);
  // a live-only record (no wearable at SOS time) gets the same guarantee
  const late = W.fromLive({ source: "simulated" }, T0); W.addLive(late, { t: T0 + 1000, hr: 90 }); W.addLive(late, { t: T0 + 6000, hr: 131 });
  const lv2 = W.liveView(late, T0 + 7000);
  assert.deepEqual([lv2.hr, lv2.recentMin, lv2.recentMax, lv2.recentN, lv2.hrMin], [131, 90, 131, 2, null]);
  assert.equal(W.liveView(W.fromLive({}, T0), T0).recentN, 0);
  // the judge demo's crash record uses that range, and never pairs the latest value with the SOS's min / max
  const demo = fs.readFileSync(path.join(__dirname, "..", "public", "demo.html"), "utf8");
  assert.ok(!/now \$\{v\.hrNow[^`]*range \$\{v\.hrMin/.test(demo), "demo.html must not show 'now hrNow, range hrMin-hrMax'");
  assert.match(demo, /<script src="lib\/wearable\.js"><\/script>/);
  assert.match(demo, /lv\.recentMin/);
});
