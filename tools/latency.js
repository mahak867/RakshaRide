// End-to-end latency and burst throughput of the real server, over HTTP on localhost.
// Writes results/LATENCY.md and results/latency.json.
// Run: node tools/latency.js [--runs 30] [--bursts 50,200,500]
//
// THIS MEASURES THE SERVER ONLY. Everything runs on one machine over the loopback interface: there is no mobile
// network, no SMS gateway and no person at the hospital desk. Real-world alert time = these numbers + the phone's
// network round trips (or the SMS gateway's delivery time) + how long a person at the desk takes to press Accept
// + up to 5 s for the rider app's next poll of the tracking link (public/index.html polls every 5 s).
//
// The flow timed in each run is the one the apps use, with no shortcuts:
//   1. the rider app posts an SOS:          POST /api/incidents            (public/index.html)
//   2. the hospital desk hears it live:     GET  /api/stream, "incident"   (public/hospital.html, Server-Sent Events)
//   3. the desk presses Accept:             POST /api/incidents/:id/respond { hospitalId, decision: "accept" }
//   4. the rider's tracking view sees it:   GET  /api/track/:token -> requests.state === "confirmed"
// The server is started in-process on an ephemeral port with a temporary data file, as tests/server.test.js does.
// Rate limits: the server does not limit requests from this machine (server/server.js clientKey; the same rule the
// tests rely on), so 30 runs and the bursts go through. A remote phone is limited to 6 SOS per 10 minutes, so a
// burst of N alerts stands for N different phones. If RR_LIMIT_LOCAL=1 is set the tool stops rather than work around it.
const fs = require("fs"), os = require("os"), path = require("path");
const { performance } = require("perf_hooks");

const ROOT = path.join(__dirname, "..");
// Odisha road deaths, as already cited in the repo (README.md, SUBMISSION.md, RESEARCH.md source table).
const ODISHA = { deathsPerYear: 6483, year: 2025, source: "Odisha Assembly replies, as cited in README.md, SUBMISSION.md and RESEARCH.md; the RESEARCH.md source table marks it not re-checked, with no link" };

const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]; };
const stats = xs => ({ n: xs.length, p50: pct(xs, 50), p90: pct(xs, 90), max: xs.length ? Math.max(...xs) : null, mean: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null });
const r2 = x => (x == null ? null : Math.round(x * 100) / 100);

function machine() {
  const c = os.cpus();
  return { cpu: c[0] ? c[0].model.trim() : "unknown", cpus: c.length, node: process.version, os: `${os.platform()} ${os.release()}`, memGB: Math.round(os.totalmem() / 2 ** 30) };
}

// Small seeded PRNG so the crash points are the same on every run of the tool.
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// A point near NH-16 between Cuttack (20.455, 85.865) and Khordha (20.182, 85.62), about ±500 m off the line.
const crashPoint = rand => { const f = rand(); return { lat: 20.455 + (20.182 - 20.455) * f + (rand() - 0.5) * 0.009, lon: 85.865 + (85.62 - 85.865) * f + (rand() - 0.5) * 0.009 }; };

// The desk's live stream: one connection, events parsed as they arrive and handed to whoever waits for that incident.
function openDesk(base) {
  const ctl = new AbortController(), seen = new Map(), waiting = new Map();
  let ready;
  const opened = new Promise(r => { ready = r; });
  const deliver = (type, data, at) => {
    if (type !== "incident" && type !== "update") return;
    let inc; try { inc = JSON.parse(data); } catch { return; }
    const key = type + "|" + inc.id;
    if (!seen.has(key)) seen.set(key, { at, inc });
    const w = waiting.get(key); if (w) { waiting.delete(key); w({ at, inc }); }
  };
  const done = (async () => {
    const res = await fetch(base + "/api/stream", { signal: ctl.signal });
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", first = true;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const at = performance.now();
        buf += dec.decode(value, { stream: true });
        if (first) { first = false; ready(); }
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          let type = "message", data = "";
          for (const line of block.split("\n")) { if (line.startsWith("event: ")) type = line.slice(7); else if (line.startsWith("data: ")) data += line.slice(6); }
          if (data) deliver(type, data, at);
        }
      }
    } catch (e) { if (e.name !== "AbortError") throw e; }
  })().catch(e => { if (e.name !== "AbortError") throw e; });
  return {
    opened,
    // resolves with { at, inc } when the desk has heard `type` for incident `id` (or already had)
    hear(type, id, pred) {
      const key = type + "|" + id, got = seen.get(key);
      if (got && (!pred || pred(got.inc))) return Promise.resolve(got);
      return new Promise(r => waiting.set(key, r));
    },
    forget(id) { seen.delete("incident|" + id); seen.delete("update|" + id); },
    close: async () => { ctl.abort(); await done; },
  };
}

async function measure({ runs = 30, bursts = [50, 200, 500], warmup = 3, log = () => {} } = {}) {
  if (process.env.RR_LIMIT_LOCAL === "1") throw new Error("RR_LIMIT_LOCAL=1 rate-limits this machine; unset it to measure (the tool does not bypass rate limits)");
  // a throwaway data file, so the measurement never touches data/store.json
  if (!process.env.GHC_STORE) process.env.GHC_STORE = path.join(os.tmpdir(), `rr-latency-${process.pid}.json`);
  const { createServer } = require("../server/server.js");
  const srv = createServer().listen(0);
  await new Promise(r => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  const get = p => fetch(base + p).then(async r => ({ status: r.status, body: await r.json() }));
  const rand = rng(20261217);
  const sos = () => ({ ...crashPoint(rand), severity: "critical", t: Date.now(), demo: true, notes: "TEST: latency measurement (tools/latency.js)" });

  const desk = openDesk(base);
  await desk.opened;
  try {
    // ---- one alert at a time, the full loop ----
    const one = async () => {
      const t0 = performance.now();
      const posted = post("/api/incidents", sos()).then(r => ({ r, at: performance.now() }));
      const { r, at: t1 } = await posted;
      if (r.status !== 201) throw new Error(`SOS refused: ${r.status} ${JSON.stringify(r.body)}`);
      const id = r.body.incident.id, token = r.body.incident.token;
      const heard = await desk.hear("incident", id);   // usually already there: the broadcast goes out before the reply
      const t2 = heard.at;
      const acc = await post(`/api/incidents/${id}/respond`, { hospitalId: heard.inc.hospitalId, decision: "accept", by: "latency test" });
      const t3 = performance.now();
      if (acc.status !== 200 || acc.body.dispatch?.state !== "confirmed") throw new Error(`accept failed: ${acc.status} ${JSON.stringify(acc.body.error || acc.body.dispatch)}`);
      const tr = await get(`/api/track/${token}`);
      const t4 = performance.now();
      if (tr.status !== 200 || tr.body.requests?.state !== "confirmed") throw new Error(`tracking view not confirmed: ${tr.status} ${tr.body.requests?.state}`);
      desk.forget(id);
      return { sosReply: t1 - t0, deskHears: t2 - t0, accept: t3 - Math.max(t1, t2), riderSees: t4 - t3, total: t4 - t0 };
    };
    for (let i = 0; i < warmup; i++) await one();
    const rows = [];
    for (let i = 0; i < runs; i++) { rows.push(await one()); await new Promise(r => setTimeout(r, 20)); }
    const flow = Object.fromEntries(["sosReply", "deskHears", "accept", "riderSees", "total"].map(k => [k, stats(rows.map(x => x[k]))]));
    log(`flow: ${runs} runs, total p50 ${r2(flow.total.p50)} ms, p90 ${r2(flow.total.p90)} ms, max ${r2(flow.total.max)} ms`);

    // ---- bursts: N SOS posts at once; each timed until the desk hears it ----
    const burstRes = [];
    for (const n of bursts) {
      await new Promise(r => setTimeout(r, 300));
      const start = performance.now();
      const one = async () => {
        const t0 = performance.now();
        const r = await post("/api/incidents", sos());
        if (r.status !== 201) return { ok: false, status: r.status };
        const h = await desk.hear("incident", r.body.incident.id);
        desk.forget(r.body.incident.id);
        return { ok: true, ms: h.at - t0, at: h.at };
      };
      const out = await Promise.all(Array.from({ length: n }, one));
      const ok = out.filter(x => x.ok), end = Math.max(...ok.map(x => x.at));
      const s = stats(ok.map(x => x.ms)), secs = (end - start) / 1000;
      burstRes.push({ n, delivered: ok.length, refused: n - ok.length, seconds: secs, perSec: ok.length / secs, p50: s.p50, p90: s.p90, max: s.max });
      log(`burst ${n}: ${ok.length} delivered in ${secs.toFixed(3)} s = ${(ok.length / secs).toFixed(0)} alerts/s, p90 ${r2(s.p90)} ms`);
    }
    return { runs, warmup, flow, bursts: burstRes, machine: machine(), at: new Date().toISOString() };
  } finally {
    await desk.close();
    await new Promise(r => srv.close(r));
  }
}

// The capacity arithmetic, from the repo's own Odisha figure and the measured throughput.
function capacity(res) {
  const hours = 365 * 24, avgPerHour = ODISHA.deathsPerYear / hours, avgPerMin = avgPerHour / 60, peakPerMin = avgPerMin * 10;
  const best = res.bursts.length ? Math.min(...res.bursts.map(b => b.perSec)) : null;   // the slowest burst: the cautious number
  const perMin = best != null ? best * 60 : null;
  return { ...ODISHA, hours, avgPerHour, avgPerMin, peakPerMin, measuredPerSec: best, measuredPerMin: perMin, headroom: perMin != null ? perMin / peakPerMin : null };
}

function render(res) {
  const f = res.flow, c = capacity(res), m = res.machine;
  const ms = x => (x == null ? "–" : x < 10 ? x.toFixed(2) : x.toFixed(1));
  const row = (label, s, what) => `| ${label} | ${ms(s.p50)} | ${ms(s.p90)} | ${ms(s.max)} | ${what} |`;
  const n0 = x => Math.round(x).toLocaleString("en-IN");
  const sig2 = x => { const k = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 1); return (Math.round(x / k) * k).toLocaleString("en-IN"); };
  return `# Alert latency and burst capacity (measured on localhost)

Generated by \`node tools/latency.js\` on ${res.at.slice(0, 10)}. Regenerate with:

\`\`\`bash
node tools/latency.js                       # 30 runs + bursts of 50, 200, 500
node tools/latency.js --runs 100 --bursts 100,1000
\`\`\`

**What this is:** the real server (\`server/server.js\`) started in-process on this machine, driven over HTTP on the loopback interface by the same calls the rider app and the hospital desk make. **What it is not:** a field measurement. There is **no mobile network, no SMS gateway and no person at the desk** in these numbers. Real-world time from crash to "hospital confirmed" adds the phone's network round trips (or SMS delivery when there is no data), the time a person at the desk takes to press Accept, and up to 5 s for the rider app's next poll of the tracking link.

Machine: ${m.cpu}, ${m.cpus} CPUs, ${m.memGB} GB RAM, ${m.os}, Node ${m.node}. One server process, one desk listening on the live stream, a temporary data file.

## The full loop, one alert at a time (${res.runs} runs after ${res.warmup} warm-up runs)

| Stage | p50 ms | p90 ms | max ms | Calls |
|---|---:|---:|---:|---|
${row("Rider's SOS answered by the server", f.sosReply, "`POST /api/incidents` (hospital ranked, 3 hospitals asked)")}
${row("Hospital desk hears the alert", f.deskHears, "`GET /api/stream` event \`incident\` (Server-Sent Events), timed from the SOS send")}
${row("Desk's Accept answered", f.accept, "`POST /api/incidents/:id/respond` \`{ decision: \"accept\" }\`, pressed the instant the alert arrived")}
${row("Rider's tracking view shows \"confirmed\"", f.riderSees, "`GET /api/track/:token` → \`requests.state === \"confirmed\"\`")}
${row("**Total: SOS sent → rider sees confirmed**", f.total, "end to end (the desk and reply stages overlap), no human delay")}

## Bursts: many crashes reported at the same moment

Each alert is timed from its own \`POST /api/incidents\` until the desk's live stream delivers it. Throughput = alerts delivered to the desk ÷ time from the first send to the last delivery.

| Alerts at once | Delivered | Seconds | Alerts/sec | p50 ms | p90 ms | max ms |
|---:|---:|---:|---:|---:|---:|---:|
${res.bursts.map(b => `| ${b.n} | ${b.delivered}${b.refused ? ` (${b.refused} refused)` : ""} | ${b.seconds.toFixed(3)} | ${n0(b.perSec)} | ${ms(b.p50)} | ${ms(b.p90)} | ${ms(b.max)} |`).join("\n")}

A remote phone may send 6 SOS per 10 minutes (\`lib/core.js\` LIMITS). The server does not rate-limit requests from its own machine (\`server/server.js\` clientKey, the rule the tests use), so a burst of N here stands for N different phones.

## What that means for Odisha

Odisha recorded **${ODISHA.deathsPerYear.toLocaleString("en-IN")} road deaths in ${ODISHA.year}** (${ODISHA.source}). Deaths undercount crashes, so this is a floor on the alert load, not a forecast.

- Average: ${ODISHA.deathsPerYear.toLocaleString("en-IN")} ÷ ${c.hours.toLocaleString("en-IN")} hours = **${c.avgPerHour.toFixed(2)} road deaths an hour**, or ${c.avgPerMin.toFixed(4)} a minute. Counted as one alert each.
- Peak, taken as 10× the average: **${c.peakPerMin.toFixed(3)} alerts a minute**.
- Measured: the slowest burst above delivered **${n0(c.measuredPerSec)} alerts/sec** = ${n0(c.measuredPerMin)} a minute.
- Headroom: ${n0(c.measuredPerMin)} ÷ ${c.peakPerMin.toFixed(3)} ≈ **${sig2(c.headroom)}×** the 10× peak.

**One small server handled ${n0(c.measuredPerSec)} alerts/sec on this machine; Odisha's ${ODISHA.year} road deaths average ${c.avgPerHour.toFixed(2)} an hour.** Even if every death came with many more injury crashes, the server's processing is not the limit. The limits in the real world are the mobile network, SMS delivery when there is no data, and how fast a person at the desk answers, which is why the app falls back to SMS and asks the primary hospital and two backups at once (\`lib/requests.js\`).

## Caveats

- Localhost only: no radio, no internet, no TLS, no reverse proxy. Each of those adds time that is not in these numbers.
- No SMS gateway: an alert that goes by SMS (\`POST /api/sms-inbound\`) waits for the operator's delivery, often seconds and sometimes minutes.
- The desk "presses Accept" the instant the alert arrives; a person takes seconds to minutes. The rider app polls the tracking link every 5 s, adding 0–5 s.
- The load generator (the rider and desk clients) runs in the same process as the server and shares its CPU, so the burst latencies include the clients' own queueing; the server on its own would likely do better, which we have not measured.
- One desk listening. Each extra desk on the live stream adds one more write per alert.
- Alerts are marked \`demo: true\` (TEST) and written to a temporary data file, never \`data/store.json\`.
- Numbers vary between machines and between runs; regenerate on the machine you want to quote.
`;
}

if (require.main === module) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const runs = Number(arg("--runs", 30)), bursts = String(arg("--bursts", "50,200,500")).split(",").map(Number).filter(n => n > 0);
  measure({ runs, bursts, log: s => console.log(s) }).then(res => {
    const out = path.join(ROOT, "results");
    const c = capacity(res);
    fs.writeFileSync(path.join(out, "LATENCY.md"), render(res));
    fs.writeFileSync(path.join(out, "latency.json"), JSON.stringify({ ...res, capacity: c }, (k, v) => (typeof v === "number" ? r2(v) : v), 1) + "\n");
    console.log(`one small server handled ${Math.round(c.measuredPerSec)} alerts/sec on this machine; Odisha's ${ODISHA.year} road deaths average ${c.avgPerHour.toFixed(2)} an hour`);
    console.log("wrote results/LATENCY.md and results/latency.json");
    process.exit(0);
  }).catch(e => { console.error(e); process.exit(1); });
}

module.exports = { measure, render, capacity, stats, pct, ODISHA };
