// Ride mode logic (lib/ridemode.js). Every trace here is SIMULATED: synthetic accelerometer samples at 50 Hz with
// random noise, not recordings from a real phone. They check the rules do what they say, not real-world accuracy.
const test = require("node:test"), assert = require("node:assert");
const { Calibrator, SecureMonitor, DropGuard, PauseTracker, countdownCue, riderOkMessage, fmtDuration, angleDeg } = require("../lib/ridemode.js");
const { CrashDetector } = require("../lib/detector.js");
const G = 9.81, HZ = 50, DT = 1000 / HZ;

// Deterministic noise so a failure can be reproduced.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const unit = v => { const m = Math.hypot(...v); return v.map(x => x / m); };
// A simulated trace builder: segments of { ms, dir (gravity direction), speed, noise, a (fixed vector) }.
function trace(segments, seed = 1) {
  const r = rng(seed), out = []; let t = 0;
  for (const seg of segments) {
    for (let k = 0; k < seg.ms / DT; k++) {
      const n = seg.noise ?? 0.4, base = seg.a || unit(seg.dir || [0, 1, 0]).map(x => x * G);
      out.push({ t: Math.round(t), ax: base[0] + (r() - 0.5) * 2 * n, ay: base[1] + (r() - 0.5) * 2 * n, az: base[2] + (r() - 0.5) * 2 * n, speed: typeof seg.speed === "function" ? seg.speed(k * DT) : seg.speed ?? null });
      t += DT;
    }
  }
  return out;
}
const feed = (obj, samples) => samples.map(s => obj.push(s)).filter(Boolean);

test("calibration: a phone resting 3 s learns its gravity vector (simulated)", () => {
  const dir = unit([0.2, 0.9, 0.35]), c = new Calibrator();
  const res = feed(c, trace([{ ms: 3200, dir, noise: 0.3 }]));
  assert.equal(res.length, 1); assert.ok(res[0].ok, JSON.stringify(res[0]));
  assert.ok(angleDeg(res[0].gravity, dir) < 2, "learned direction matches"); assert.ok(Math.abs(res[0].g - 1) < 0.05);
});
test("calibration: a phone still in the hand or being put away is refused, then can retry (simulated)", () => {
  const c = new Calibrator();
  const bad = feed(c, trace([{ ms: 3200, dir: [0, 1, 0], noise: 3 }]));
  assert.equal(bad[0].ok, false); assert.match(bad[0].reason, /moved/);
  c.reset();
  assert.equal(feed(c, trace([{ ms: 3200, dir: [0, 1, 0], noise: 0.2 }], 7))[0].ok, true);
});
test("calibration: too few readings (sensor blocked or throttled) is refused", () => {
  const c = new Calibrator(); let r = null;
  for (let t = 0; t <= 3200; t += 400) r = c.push({ t, ax: 0, ay: G, az: 0 }) || r;
  assert.equal(r.ok, false); assert.match(r.reason, /too few/);
});

test("securedness: 5 minutes of riding with road vibration and pothole jolts gives no warning (simulated)", () => {
  const m = new SecureMonitor({ reference: [0, G, 0] }), segs = [];
  for (let i = 0; i < 30; i++) segs.push({ ms: 9800, dir: [0.05, 1, 0.1], speed: 12, noise: 2.5 }, { ms: 200, a: [25, 45, 20], speed: 12, noise: 2 });
  assert.deepEqual(feed(m, trace(segs, 3)), []);
});
test("securedness: a phone that keeps sliding while moving warns 'not secured' (simulated)", () => {
  const m = new SecureMonitor({ reference: [0, G, 0] });
  const ev = feed(m, trace([
    { ms: 20000, dir: [0, 1, 0], speed: 11, noise: 1.5 },
    { ms: 20000, dir: [0.8, 0.6, 0], speed: 11, noise: 1.5 },    // slid ~53°
    { ms: 20000, dir: [0.1, 0.3, 0.95], speed: 11, noise: 1.5 },  // and again
    { ms: 20000, dir: [-0.7, 0.7, 0.1], speed: 11, noise: 1.5 },  // and again, all within 2 minutes
  ], 5));
  assert.deepEqual(ev.map(e => e.type), ["shift", "shift", "unsecured"]);
  assert.equal(ev[2].shifts, 3);
});
test("securedness: re-orienting the phone while parked or walking is not a warning", () => {
  const m = new SecureMonitor({ reference: [0, G, 0] });
  const segs = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [1, 1, 0]].map(dir => ({ ms: 5000, dir, speed: 0.8, noise: 0.5 }));
  assert.deepEqual(feed(m, trace(segs, 9)), []);
});
test("securedness: with no calibration the first rest becomes the reference", () => {
  const m = new SecureMonitor();
  feed(m, trace([{ ms: 3000, dir: [0.3, 0.9, 0.2], speed: 10 }], 11));
  assert.ok(m.ref && angleDeg(m.ref, [0.3, 0.9, 0.2]) < 3);
});

// A phone slipping out of a pocket at 40 km/h: ~0.4 s of free fall (~0.8 m), a hard landing, then either it rides on
// inside the vehicle (GPS speed stays) or it stops on the road (GPS speed drops).
const fallTrace = (after, { fallMs = 400, speed = 11 } = {}) => trace([
  { ms: 4000, dir: [0, 1, 0.1], speed, noise: 1.5 },
  { ms: fallMs, a: [0.3, 0.6, 0.2], speed, noise: 0.3 },
  { ms: 100, a: [50, 40, 30], speed, noise: 1 },          // landing jolt ~6.7 g
  ...after,
], 13);
test("drop guard: phone falls but keeps travelling with the bike -> 'moving' prompt, and no crash (simulated)", () => {
  const tr = fallTrace([{ ms: 8000, dir: [0.9, 0.2, 0.3], speed: 11, noise: 1.5 }]);
  const ev = feed(new DropGuard(), tr);
  assert.equal(ev.length, 1); assert.equal(ev[0].verdict, "moving");
  assert.ok(ev[0].fallMs >= 380 && ev[0].fallMs <= 420 && ev[0].heightM > 0.6 && ev[0].heightM < 0.9, JSON.stringify(ev[0]));
  assert.ok(!feed(new CrashDetector(), tr).some(e => e.type === "crash"), "the crash detector rejects it too");
});
test("drop guard: phone falls and stops -> 'stopped' (never a suppression: the crash countdown still runs) (simulated)", () => {
  const tr = fallTrace([{ ms: 600, a: [8, 6, 5], speed: 6, noise: 3 }, { ms: 8000, dir: [1, 0.05, 0.1], speed: 0, noise: 0.2 }]);
  const ev = feed(new DropGuard(), tr);
  assert.equal(ev.length, 1); assert.equal(ev[0].verdict, "stopped");
  const det = new CrashDetector(), guard = new DropGuard(); let crash = null, fall = null;
  // Since 19 Dec the detector itself sees the free fall and asks first: an "Are you OK?" check-in (SOS if unanswered).
  for (const x of tr) { guard.push(x); const e = det.push(x); if (e && (e.type === "crash" || (e.type === "checkin" && e.route === "drop"))) { crash = e; fall = guard.fallBefore(x.t); } }
  assert.ok(crash, "this still raises the countdown (a check-in), never nothing");
  assert.ok(fall && fall.fallMs >= 380, "the countdown can say the phone fell first");
  assert.equal(guard.fallBefore(tr[tr.length - 1].t + 20000), null, "an old fall is not mentioned");
});
test("drop guard: a phone knocked off a table while parked -> 'parked'", () => {
  const ev = feed(new DropGuard(), fallTrace([{ ms: 8000, dir: [1, 0, 0], speed: 0 }], { speed: 0 }));
  assert.deepEqual(ev.map(e => e.verdict), ["parked"]);
});
test("drop guard: pothole jolts and short airborne dips over a speed breaker are not falls (simulated)", () => {
  const ev = feed(new DropGuard(), trace([
    { ms: 3000, dir: [0, 1, 0], speed: 11, noise: 2 },
    { ms: 150, a: [30, 50, 20], speed: 11 },                // pothole, no free fall
    { ms: 3000, dir: [0, 1, 0], speed: 11, noise: 2 },
    { ms: 100, a: [0.5, 1.5, 0.5], speed: 6, noise: 0.3 },  // 100 ms light dip
    { ms: 100, a: [20, 30, 10], speed: 6 },
    { ms: 8000, dir: [0, 1, 0], speed: 6, noise: 2 },
  ], 17));
  assert.deepEqual(ev, []);
});
test("drop guard: a free fall with no landing jolt (phone caught) is ignored", () => {
  const ev = feed(new DropGuard(), trace([{ ms: 3000, dir: [0, 1, 0], speed: 11 }, { ms: 300, a: [0.2, 0.3, 0.1], speed: 11, noise: 0.2 }, { ms: 8000, dir: [0, 1, 0], speed: 11, noise: 0.5 }], 19));
  assert.deepEqual(ev, []);
});
test("drop guard + detector, randomised: 200 simulated rides, the guard never turns a crash into 'moving'", () => {
  for (let i = 0; i < 200; i++) {
    const r = rng(100 + i), v = 5 + r() * 15, fall = 200 + r() * 500;
    const tr = trace([
      { ms: 4000, dir: [0, 1, 0.1], speed: v, noise: 1.5 }, { ms: fall, a: [0.4, 0.5, 0.3], speed: v, noise: 0.4 },
      { ms: 120, a: [55, 35, 25], speed: v * 0.6 }, { ms: 500, a: [7, 5, 6], speed: v * 0.3, noise: 3 },
      { ms: 8000, dir: [1, 0.1, 0.1], speed: 0, noise: 0.3 }], 200 + i);
    const d = feed(new DropGuard(), tr).find(e => e.type === "drop");
    assert.ok(feed(new CrashDetector(), tr).some(e => e.type === "crash" || (e.type === "checkin" && e.route === "drop")), `ride ${i}: crash or drop check-in raised`);
    assert.notEqual(d && d.verdict, "moving", `ride ${i}`);
  }
});

test("pause tracker: reports each gap when the page comes back, and the running total", () => {
  const p = new PauseTracker();
  assert.equal(p.visible(1000), null, "visible without a hide is not a gap");
  p.hidden(10000); p.hidden(12000);
  assert.ok(p.paused); assert.equal(p.totalMs(16000), 6000);
  assert.deepEqual(p.visible(70000), { from: 10000, to: 70000, ms: 60000 });
  p.hidden(100000); p.visible(102500);
  assert.equal(p.totalMs(200000), 62500); assert.equal(p.paused, false);
  assert.equal(fmtDuration(62500), "1 min 03 s"); assert.equal(fmtDuration(4000), "4 s");
});

test("countdown cues: spoken prompt at the start and at 10 s with the siren muted around it, fast beeps at the end", () => {
  const cues = Array.from({ length: 21 }, (_, k) => countdownCue(20 - k, 20));
  assert.equal(cues[0].speak, true); assert.equal(cues[0].tone, "none"); assert.equal(cues[1].tone, "none");
  assert.equal(countdownCue(10, 20).speak, true); assert.equal(countdownCue(10, 20).tone, "none"); assert.equal(countdownCue(9, 20).tone, "none");
  assert.equal(countdownCue(15, 20).tone, "siren"); assert.equal(countdownCue(3, 20).tone, "fast"); assert.ok(countdownCue(3, 20).vibrate.length > 5);
  assert.equal(cues.filter(c => c.speak).length, 2);
  assert.deepEqual(countdownCue(0, 20), { speak: false, tone: "none", vibrate: null });
  assert.equal(Array.from({ length: 10 }, (_, k) => countdownCue(10 - k, 10)).filter(c => c.speak).length, 1, "a 10 s manual countdown speaks once");
  assert.ok(cues.filter(c => c.tone !== "none").length >= 15, "siren most of the time");
});

test("I'm OK message: short, says what happened, carries a map link, no medical details", () => {
  const m = riderOkMessage({ name: "Asha", kind: "cancelled", at: Date.UTC(2026, 11, 12, 6, 30), lat: 20.29971, lon: 85.86262 });
  assert.match(m, /^Asha here: my phone thought I had crashed/); assert.match(m, /I am OK/); assert.match(m, /maps\.google\.com\/\?q=20\.29971,85\.86262/);
  assert.ok(m.length < 300, m.length + " chars");
  const s = riderOkMessage({ kind: "sent", hospitalName: "SCB Medical College and Hospital, Cuttack", hospitalTold: true });
  assert.match(s, /^It's me: my phone sent a crash alert .*\(to SCB/); assert.match(s, /told the hospital/); assert.doesNotMatch(s, /maps/);
  assert.match(riderOkMessage({ kind: "sent" }), /If the hospital calls you, please tell them/, "never claims the hospital was told when it was not");
});

test("GPS check: no riding speed is said out loud, a phone standing still is not a fault", () => {
  const { gpsCheck } = require("../lib/ridemode.js"), t0 = 1e6;
  assert.equal(gpsCheck({ now: t0 + 5000, startedAt: t0 }).ok, true, "a first fix may take a few seconds");
  const none = gpsCheck({ now: t0 + 15000, startedAt: t0 }); assert.equal(none.state, "none"); assert.match(none.text, /NOT working/); assert.match(none.text, /SOS button/);
  assert.equal(gpsCheck({ now: t0 + 1000, startedAt: t0, error: 1 }).state, "denied", "a refusal is told at once");
  assert.equal(gpsCheck({ now: t0, startedAt: t0, supported: false }).ok, false);
  for (const q of [{ now: t0 + 15000, startedAt: t0 }, { now: t0 + 1000, startedAt: t0, error: 1 }]) {   // two real iPhone rides came back with no location at all
    assert.match(gpsCheck({ ...q, ios: true }).text, /Location Services.*While Using the App.*SOS button/); assert.doesNotMatch(gpsCheck(q).text, /iPhone/);
  }
  assert.equal(gpsCheck({ now: t0 + 60000, startedAt: t0, speedAt: t0 + 59000, speed: 11 }).ok, true);
  assert.equal(gpsCheck({ now: t0 + 60000, startedAt: t0, speedAt: t0 + 30000, speed: 0 }).ok, true, "quiet at a red light");
  assert.equal(gpsCheck({ now: t0 + 60000, startedAt: t0, speedAt: t0 + 30000, speed: 11 }).state, "lost");
});

test("why it matters: the same hit at riding speed starts a check, and with no speed at all it is taken for a dropped phone", () => {
  const D = require("../lib/detector.js"), hit = speed => { const d = new D.CrashDetector(); let out = [];
    for (let t = 0; t < 5000; t += 20) { const e = d.push({ t, ax: 0, ay: t === 4000 ? 60 : 9.81, az: 0, speed }); if (e) out.push(e); } return out; };
  const none = hit(null); assert.ok(none.some(e => e.type === "rejected" && /dropped phone/.test(e.reason))); assert.ok(!none.some(e => e.type === "candidate"));
  assert.ok(!hit(11).some(e => e.type === "rejected" && /dropped phone/.test(e.reason)));
});
