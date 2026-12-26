/*
 * Rides kept on the phone while they are being recorded.
 *
 * The recorder used to hold a ride in memory only, so a closed tab, a phone call or a switch to a maps app could
 * lose all of it. This writes the new samples to the browser's own database (IndexedDB) every few seconds, so at
 * most the last few seconds are lost, and a ride that was cut off shows up in the list the next time the page opens.
 * Nothing is uploaded: a ride leaves the phone only when the rider shares or downloads it.
 *
 * Two tables: "rides" (one record per ride) and "chunks" (CSV lines, key "<ride id>/<number>").
 * The database is passed in as a small adapter, so the same code runs on IndexedDB and on the in-memory test store.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRRideStore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const FLUSH_MS = 5000;
  const chunkKey = (id, n) => `${id}/${String(n).padStart(6, "0")}`;

  class RideStore {
    constructor(db) { this.db = db; this.open = null; this.busy = Promise.resolve(); }

    /** Start keeping a recorder's samples. Returns the saved ride's id. */
    begin(rec) {
      const id = `${rec.meta.started}-${Math.random().toString(36).slice(2, 7)}`;
      this.open = { rec, sent: 0, info: { id, head: rec.header(), started: rec.meta.started, mount: rec.meta.mount || "", bench: !!rec.meta.bench, chunks: 0, samples: 0, seconds: 0, done: false, summary: "" } };
      return this.flush().then(() => id);
    }

    /** Save the samples that arrived since the last call. Calls queue up, so chunks never overlap or change order. */
    flush() {
      const o = this.open; if (!o) return Promise.resolve();
      const run = async () => {
        const to = o.rec.rows.length, next = { ...o.info, samples: to, seconds: o.rec.seconds };
        if (to > o.sent) { await this.db.put("chunks", chunkKey(next.id, next.chunks), o.rec.lines(o.sent, to)); next.chunks++; }
        await this.db.put("rides", next.id, next);   // after the chunk: a crash in between hides a chunk, never points at a missing one
        o.info = next; o.sent = to;
      };
      return this.busy = this.busy.catch(() => {}).then(run);
    }

    /** The ride ended normally. A ride with no samples is not kept. */
    async finish(summary = "") {
      const o = this.open; if (!o) return null;
      await this.flush(); this.open = null;
      if (!o.info.samples) { await this.remove(o.info.id); return null; }
      o.info = { ...o.info, done: true, summary }; await this.db.put("rides", o.info.id, o.info);
      return o.info;
    }

    /** Saved rides, newest first, without the one being recorded now. */
    async list() {
      const live = this.open && this.open.info.id;
      return (await this.db.all("rides")).filter(r => r.id !== live && r.samples > 0).sort((a, b) => a.started < b.started ? 1 : -1);
    }

    /** The whole ride as the same CSV the recorder makes. */
    async csv(id) {
      const info = await this.db.get("rides", id); if (!info) throw new Error("that ride is no longer on this phone");
      const parts = []; for (let i = 0; i < info.chunks; i++) parts.push(await this.db.get("chunks", chunkKey(id, i)) || "");
      return info.head + parts.join("");
    }

    async remove(id) {
      const info = await this.db.get("rides", id); await this.db.del("rides", id);
      for (let i = 0; info && i < info.chunks; i++) await this.db.del("chunks", chunkKey(id, i));
    }
  }

  /** In-memory adapter: tests, and a browser that refuses storage (the ride then lives as long as the page). */
  function memoryDb() {
    const t = { rides: new Map(), chunks: new Map() };
    return { put: async (s, k, v) => { t[s].set(k, v); }, get: async (s, k) => t[s].get(k), all: async s => [...t[s].values()], del: async (s, k) => { t[s].delete(k); } };
  }

  function openIdb(name = "fallguard-rides") {
    return new Promise((ok, no) => {
      if (typeof indexedDB === "undefined") return no(new Error("no IndexedDB"));
      const q = indexedDB.open(name, 1);
      q.onupgradeneeded = () => { q.result.createObjectStore("rides"); q.result.createObjectStore("chunks"); };
      q.onerror = () => no(q.error); q.onblocked = () => no(new Error("blocked"));
      q.onsuccess = () => {
        const d = q.result, tx = (s, mode, f) => new Promise((res, rej) => { const t = d.transaction(s, mode), r = f(t.objectStore(s)); t.oncomplete = () => res(r.result); t.onerror = t.onabort = () => rej(t.error || new Error("storage failed")); });
        ok({ put: (s, k, v) => tx(s, "readwrite", o => o.put(v, k)), get: (s, k) => tx(s, "readonly", o => o.get(k)), all: s => tx(s, "readonly", o => o.getAll()), del: (s, k) => tx(s, "readwrite", o => o.delete(k)) });
      };
    });
  }

  const fileName = r => `${r.bench ? "bench" : "ride"}-${r.started.slice(0, 16).replace(/[:T]/g, "-")}-${r.mount || "phone"}.csv`;
  /** Browsers built into other apps (Instagram, Facebook, LINE, other Android web views) often block downloads. */
  const inAppBrowser = ua => /Instagram|FBAN|FBAV|\bLine\/|Snapchat|; wv\)/.test(ua || "");

  return { RideStore, memoryDb, openIdb, fileName, inAppBrowser, FLUSH_MS };
});
