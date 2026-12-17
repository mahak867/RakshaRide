/* The rider app's side of the provisional impact record (the server side is /api/provisional in lib/core.js).
 *
 *   const rec = new RRImpactRecord.ImpactRecord({ fetch, getPos: () => pos });
 *   rec.open({ lat, lon, peakG, speedKmh, t })   // detector stage 1 (impact while moving): send the small record
 *   rec.withdraw(Date.now())                     // "I'm OK" or "not a crash": the server deletes it
 *   const ref = await rec.ref();                 // the countdown ended: { id, key } goes into the SOS body
 *   rec.done()                                   // the SOS was sent (or could not be): stop the heartbeats
 *
 * What it sends: place, time, peak g and speed, and the rider's own "helmet on?" answer for this ride if they gave
 * one (true / false only), nothing that identifies the rider (no rider id, no name, no blood group). While it is
 * open it sends a heartbeat every few seconds (the server says how often, 5 s today) with the latest position. If
 * the heartbeats stop (the phone broke in the crash or lost its signal), the server raises the alert itself after
 * 30 s, marked "phone went silent after impact". Every network error is swallowed: a record that cannot be sent
 * never blocks the countdown, the SOS or the SMS fallback.
 *
 * silence() is for the judge demo only ("Phone dies after impact"): the heartbeats stop and nothing is withdrawn,
 * exactly what a phone that died would do.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRImpactRecord = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const finite = v => typeof v === "number" && Number.isFinite(v);
  const round = (v, d) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  // The body of POST /api/provisional: only these fields, rounded, so nothing else of the rider's can slip in.
  function body(info) {
    const b = { lat: round(info.lat, 6), lon: round(info.lon, 6), t: finite(info.t) ? Math.round(info.t) : undefined, peakG: round(info.peakG, 1), speedKmh: round(info.speedKmh, 0) };
    if (info.demo === true) b.demo = true;                                   // bench test: the alert, if any, is marked TEST
    if (typeof info.helmet === "boolean") b.helmet = info.helmet;            // the rider's answer at ride start; unknown is left out
    if (finite(info.demoSilentSec)) b.demoSilentSec = info.demoSilentSec;   // judge demo only; the Node server ignores it
    for (const k of Object.keys(b)) if (b[k] == null) delete b[k];
    return b;
  }

  class ImpactRecord {
    constructor({ fetch, base = "", getPos = () => null, setInterval: si, clearInterval: ci, now = () => Date.now(), onPromoted = () => {}, log = () => {} } = {}) {
      this.f = fetch; this.base = base; this.getPos = getPos; this.now = now; this.onPromoted = onPromoted; this.log = log;
      this.si = si || ((fn, ms) => setInterval(fn, ms)); this.ci = ci || (h => clearInterval(h));
      this.state = "none"; this.rec = null; this.opening = null; this.timer = null; this.beats = 0; this.info = null;
    }
    get isOpen() { return this.state === "sending" || this.state === "held"; }
    async post(path, b) {
      const r = await this.f(this.base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
      let j = null; try { j = await r.json(); } catch {}
      return { status: r.status, ok: r.ok, json: j };
    }
    // Send the record, once per impact. Returns the server's answer ({ id, key, state, beatEverySec, silentAfterSec, ... }) or null.
    open(info) {
      if (this.isOpen) return this.opening;
      if (!info || !finite(info.lat) || !finite(info.lon)) { this.state = "none"; return Promise.resolve(null); }
      this.state = "sending"; this.rec = null; this.beats = 0; this.info = body(info);
      const opening = this.opening = this.post("api/provisional", this.info).then(r => {
        const got = r.status === 201 && r.json && r.json.id;
        if (this.opening !== opening) {   // closed while it was on the way: the SOS went without it, so drop it
          if (got && this.dropLate === opening) this.post(`api/provisional/${r.json.id}/withdraw`, { key: r.json.key }).catch(() => {});
          return null;
        }
        if (!got) { this.state = "failed"; this.log(`impact record not accepted (${r.status})`); return null; }
        this.rec = r.json; this.state = "held";
        this.timer = this.si(() => this.beat(), Math.max(1, r.json.beatEverySec || 5) * 1000);
        return r.json;
      }).catch(() => { if (this.opening === opening) this.state = "failed"; return null; });
      return opening;
    }
    stopBeats() { if (this.timer != null) this.ci(this.timer); this.timer = null; }
    // One heartbeat, with the latest position when there is one.
    async beat() {
      if (this.state !== "held" || !this.rec) return null;
      const p = this.getPos() || {}, b = { key: this.rec.key };
      if (finite(p.lat) && finite(p.lon)) { b.lat = round(p.lat, 6); b.lon = round(p.lon, 6); }
      try {
        const r = await this.post(`api/provisional/${this.rec.id}/beat`, b);
        if (r.ok && r.json && r.json.state === "promoted") { this.state = "promoted"; this.stopBeats(); this.onPromoted(r.json); }
        else if (r.ok) this.beats++;
        else if (r.status === 404 || r.status === 403) { this.state = "lost"; this.stopBeats(); }
        return r.json;
      } catch { return null; }   // no signal: the next heartbeat may get through; if none does, the server raises the alert
    }
    // "I'm OK" (or the detector decided it was not a crash). Returns { state }: "withdrawn" (deleted on the server),
    // "promoted" (the server had already raised the alert: the desk is told the rider says OK, it calls back), or
    // "none" / "failed" when there was no record or the server could not be reached.
    async withdraw(at = this.now()) {
      const opening = this.opening;
      if (this.state === "sending") await opening;
      this.stopBeats();
      const rec = this.rec; this.opening = null; this.rec = null;
      if (!rec) { const s = this.state === "failed" ? "failed" : "none"; this.state = "none"; return { state: s }; }
      try {
        const r = await this.post(`api/provisional/${rec.id}/withdraw`, { key: rec.key, at });
        this.state = "none";
        return r.ok && r.json ? r.json : { state: "failed", status: r.status };
      } catch { this.state = "none"; return { state: "failed" }; }
    }
    // For the SOS body: { id, key } so the server replaces the record (or merges into the alert it raised from it).
    // Waits up to timeoutMs for a record still on its way, so a slow network never holds the SOS back for long.
    async ref(timeoutMs = 1500) {
      if (this.state === "sending") await Promise.race([this.opening, new Promise(r => setTimeout(r, timeoutMs))]);
      return this.rec ? { id: this.rec.id, key: this.rec.key } : null;
    }
    // The SOS went out (or could not): no more heartbeats. If it never reached the server, the silence raises the alert
    // there. delivered = the SOS reached the server: a record still on its way is then withdrawn when it lands.
    done(delivered = true) {
      if (this.state === "sending" && delivered) this.dropLate = this.opening;
      this.stopBeats(); this.opening = null; this.rec = null; this.state = "none";
    }
    // Judge demo: the phone "dies" right after the impact. Heartbeats stop; nothing is withdrawn or sent.
    silence() { this.stopBeats(); this.state = "silent"; }
  }
  return { ImpactRecord, body };
});
