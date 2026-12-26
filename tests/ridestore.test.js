// Rides kept on the phone while recording (lib/ride-store.js), and the 300 m cut before a ride is sent.
const test = require("node:test"), assert = require("node:assert");
const L = require("../lib/ride-log.js"), S = require("../lib/ride-store.js");

const recorder = () => new L.RideRecorder({ mount: "pocket", device: "test" });
function ride(rec, from, seconds) {   // north at 40 km/h
  for (let i = 0; i < seconds * 50; i++) { const t = from * 1000 + i * 20; if (i % 50 === 0) rec.gps(20.2 + (t / 1000) * (40 / 3.6) / 111320, 85.8, 40 / 3.6); rec.motion(t, 0.1, 9.8, 0.2); }
}

test("a ride saved piece by piece is the same file as the recorder's own", async () => {
  const s = new S.RideStore(S.memoryDb()), rec = recorder(), id = await s.begin(rec);
  ride(rec, 0, 6); await s.flush(); ride(rec, 6, 6); await s.flush(); await s.flush(); ride(rec, 12, 3);
  const info = await s.finish("done");
  assert.strictEqual(info.id, id); assert.strictEqual(await s.csv(id), rec.toCSV());
  assert.deepStrictEqual((await s.list()).map(r => [r.done, r.samples]), [[true, rec.rows.length]]);
});

test("a page closed mid-ride keeps everything up to the last save", async () => {
  const db = S.memoryDb(), rec = recorder(), s = new S.RideStore(db), id = await s.begin(rec);
  ride(rec, 0, 10); await s.flush(); const saved = rec.rows.length; ride(rec, 10, 4);
  assert.deepStrictEqual(await s.list(), [], "the ride being recorded is not listed as finished");
  const later = new S.RideStore(db), [r] = await later.list();   // the page is opened again
  assert.strictEqual(r.done, false); assert.strictEqual(r.samples, saved);
  assert.strictEqual(L.parseCSV(await later.csv(id)).rows.length, saved);
});

test("saves that overlap neither repeat nor lose samples", async () => {
  const m = S.memoryDb(), slow = { ...m, put: async (...a) => { await new Promise(r => setTimeout(r, 3)); return m.put(...a); } };
  const s = new S.RideStore(slow), rec = recorder(), begun = s.begin(rec), waits = [];
  for (let k = 0; k < 6; k++) { ride(rec, k * 2, 2); waits.push(s.flush()); }
  await Promise.all(waits); await s.finish(); assert.strictEqual(await s.csv(await begun), rec.toCSV());
});

test("a failed save is retried with the same samples next time", async () => {
  const m = S.memoryDb(); let full = false;
  const s = new S.RideStore({ ...m, put: (...a) => full ? Promise.reject(new Error("quota")) : m.put(...a) }), rec = recorder(), id = await s.begin(rec);
  ride(rec, 0, 3); full = true; await assert.rejects(s.flush()); full = false; ride(rec, 3, 3);
  await s.finish(); assert.strictEqual(await s.csv(id), rec.toCSV());
});

test("an empty ride is not kept, and delete removes every piece", async () => {
  const m = S.memoryDb(), s = new S.RideStore(m); await s.begin(recorder()); assert.strictEqual(await s.finish(), null);
  const rec = recorder(), id = await s.begin(rec); ride(rec, 0, 2); await s.flush(); ride(rec, 2, 2); await s.finish(); await s.remove(id);
  assert.deepStrictEqual([await m.all("rides"), await m.all("chunks")], [[], []]); await assert.rejects(s.csv(id));
});

test("the 300 m cut removes both ends, and refuses a ride too short for it", () => {
  const rec = recorder(); ride(rec, 0, 180); const cut = L.trimRide(rec.toCSV(), 300), rows = L.parseCSV(cut.text).rows.filter(r => r.lat != null);
  assert.ok((rows[0].lat - 20.2) * 111320 >= 295 && Math.abs(cut.totalM - cut.keptM - 600) <= 1);
  assert.strictEqual(L.parseCSV(cut.text).meta.mount, "pocket");
  const short = recorder(); ride(short, 0, 30); assert.throws(() => L.trimRide(short.toCSV(), 300), /too short/);
});

test("pages opened inside another app are recognised, normal browsers are not", () => {
  assert.ok(S.inAppBrowser("Mozilla/5.0 (Linux; Android 14; Pixel; wv) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 Instagram 361.0"));
  assert.ok(!S.inAppBrowser("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"));
  assert.strictEqual(S.fileName({ started: "2026-12-26T10:05:00.000Z", mount: "holder" }), "ride-2026-12-26-10-05-holder.csv");
});
