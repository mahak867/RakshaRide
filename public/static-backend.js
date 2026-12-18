/*
 * RakshaRide live demo backend (GitHub Pages build only; the Node server does not load this file).
 * It runs the same API code as the server (lib/core.js) inside the browser:
 *  - fetch("api/...") is answered from lib/core.js, with data kept in this browser's localStorage
 *  - EventSource("api/stream") gets the same live events; other open tabs get them through BroadcastChannel,
 *    so the rider app in one tab and the hospital dashboard in another work together as they do with the server
 *  - <img src="api/..."> and <a href="api/..."> (photos, eDAR (formerly iRAD) CSV export) are served from the same store
 * Nothing leaves the device. "Reset demo" in the banner clears it.
 * Loaded by tools/build-static.js after demo-data.js, lib/triage.js, lib/wearable.js, lib/handover.js, lib/requests.js, lib/blackbox.js,
 * lib/feeds.js, lib/eta.js, lib/ambulance.js, lib/nemsis.js, lib/sign.js, lib/helpers.js and lib/core.js. demo-data.js carries data/eta-matrix.json only if the team generated it.
 */
(function () {
  const KEY = "raksharide-demo-db-v1";
  const BASE = new URL("./", document.baseURI).pathname;               // "/raksharide/" on GitHub Pages
  const apiPath = url => { const u = new URL(url, location.href); return u.origin === location.origin && u.pathname.startsWith(BASE + "api/") ? u : null; };
  const empty = () => ({ incidents: [], events: [], profiles: {}, hazards: [], photos: {} });
  const read = () => { try { return Object.assign(empty(), JSON.parse(localStorage.getItem(KEY)) || {}); } catch { return empty(); } };

  const db = read();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch {   // storage full: drop the oldest photos (the demo keeps at most a few MB)
      const ids = Object.keys(db.photos || {});
      for (const id of ids.slice(0, Math.ceil(ids.length / 2) || 1)) { delete db.photos[id]; for (const x of db.incidents.concat(db.hazards || [])) if (x.id === id || "hz-" + x.id === id) x.hasPhoto = false; }
      try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
    }
  }
  const streams = new Set();
  const deliver = (type, data) => { for (const s of streams) s._emit(type, data); };
  const chan = "BroadcastChannel" in window ? new BroadcastChannel("raksharide-demo") : null;
  // The store snapshot travels with the message: in Chromium another tab can receive the message before it
  // can see the localStorage write, so reading localStorage there would sometimes give stale data.
  function broadcast(type, data) { deliver(type, data); chan && chan.postMessage({ type, data, db: JSON.stringify(db) }); }
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  const D = window.RR_DEMO_DATA;
  // demoTiming: the judge demo's "Phone dies after impact" may shorten the 30 s silence window of an impact record
  // (lib/core.js, never below 5 s, labelled DEMO timing on the desk). The Node server leaves it off.
  const make = () => RRCore.createCore({ hospitals: D.hospitals, seedEvents: () => D.seedEvents, db, save, broadcast, randomBytes: random, etaMatrix: D.etaMatrix || null, demoTiming: true });
  let core = make();
  core.purge();
  // Hospital request deadlines (lib/requests.js). One tab at a time runs them (a lease in localStorage), so two
  // open tabs do not both escalate and ring the desk twice; another tab takes over if that one closes.
  const TAB = Math.random().toString(36).slice(2), LEASE = "raksharide-demo-tick";
  setInterval(() => {
    let l = null; try { l = JSON.parse(localStorage.getItem(LEASE)); } catch {}
    if (l && l.id !== TAB && Date.now() - l.at < 6000) return;
    try { localStorage.setItem(LEASE, JSON.stringify({ id: TAB, at: Date.now() })); } catch {}
    core.tick && core.tick();
  }, 2000);
  // Another tab changed the store: reload it, rebuild the risk map, pass the event on to this tab's streams.
  function reloadFromStorage(snapshot) {
    let fresh; try { fresh = snapshot ? Object.assign(empty(), JSON.parse(snapshot)) : read(); } catch { fresh = read(); } for (const k of Object.keys(db)) delete db[k]; Object.assign(db, fresh);
    core = make();
  }
  // "sync" carries only the store: provisional impact records are held, never shown, so no page gets an event for them.
  if (chan) chan.onmessage = e => { reloadFromStorage(e.data.type === "reset" ? JSON.stringify(empty()) : e.data.db); e.data.type !== "reset" && e.data.type !== "sync" && deliver(e.data.type, e.data.data); };

  function call(method, u, body) {
    let b = {};
    if (typeof body === "string" && body) { try { b = JSON.parse(body); } catch { return { status: 400, json: { error: "bad json" } }; } }
    const path = "/" + u.pathname.slice(BASE.length), r = core.handle(method, path, Object.fromEntries(u.searchParams), b, null);
    // Impact records (POST /api/provisional, heartbeats, withdraw) change the store without an event. The tab that
    // runs the deadlines (tick, below) may be another one, so it must see each record and each heartbeat at once.
    // Nearby-helper opt-ins (POST /api/helpers, renew, withdraw) are the same: no event, but the tab that raises the next
    // alert must know them. Reading the inbox changes nothing, so it is not synced.
    if (method === "POST" && (path.startsWith("/api/provisional") || (path.startsWith("/api/helpers") && !path.endsWith("/inbox"))) && r.status < 300) { save(); chan && chan.postMessage({ type: "sync", db: JSON.stringify(db) }); }
    return r;
  }
  const toResponse = r => r.dataUrl ? fetchNative(r.dataUrl).then(x => x.blob()).then(bl => new Response(bl, { status: r.status, headers: { "Content-Type": "image/jpeg" } }))
    : r.text != null ? new Response(r.text, { status: r.status, headers: { "Content-Type": r.type || "text/plain", ...(r.headers || {}) } })
    : new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });

  const fetchNative = window.fetch.bind(window);
  window.fetch = async function (input, init = {}) {
    const url = typeof input === "string" ? input : input.url, u = apiPath(url);
    if (!u) return fetchNative(input, init);
    const method = (init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
    await new Promise(r => setTimeout(r, 60));                           // a little latency, like a real network
    return toResponse(call(method, u, init.body));
  };

  const NativeES = window.EventSource;
  window.EventSource = function (url, opts) {
    if (!apiPath(url)) return new NativeES(url, opts);
    const l = {}, es = {
      readyState: 1, url, onmessage: null, onerror: null, onopen: null,
      addEventListener: (t, f) => (l[t] ||= []).push(f), removeEventListener: (t, f) => { l[t] = (l[t] || []).filter(x => x !== f); },
      close() { es.readyState = 2; streams.delete(es); },
      _emit(type, data) { const ev = new MessageEvent(type, { data: JSON.stringify(data) }); (l[type] || []).forEach(f => f(ev)); type === "message" && es.onmessage && es.onmessage(ev); },
    };
    streams.add(es); setTimeout(() => es.onopen && es.onopen(new Event("open")), 0);
    return es;
  };

  // Photos and the CSV export are plain links and images, which do not go through fetch.
  function fixImg(img) {
    const src = img.getAttribute("src"), u = src && apiPath(src);
    if (!u) return;
    const r = call("GET", u);
    img.setAttribute("src", r.dataUrl || "data:image/gif;base64,R0lGODlhAQABAAAAACw=");
  }
  // Pages build innerHTML with <img src="api/...">: rewrite before the browser starts loading it.
  const inner = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  Object.defineProperty(Element.prototype, "innerHTML", { configurable: true, get() { return inner.get.call(this); },
    set(html) { inner.set.call(this, typeof html === "string" && html.includes('src="api/') ? html.replace(/src="(api\/[^"]+)"/g, (all, src) => { const u = apiPath(src), r = u && call("GET", u); return r && r.dataUrl ? `src="${r.dataUrl}"` : 'src="data:image/gif;base64,R0lGODlhAQABAAAAACw="'; }) : html); } });
  new MutationObserver(ms => { for (const m of ms) {
    if (m.type === "attributes") m.target.tagName === "IMG" && fixImg(m.target);
    else for (const n of m.addedNodes) if (n.nodeType === 1) { n.tagName === "IMG" ? fixImg(n) : n.querySelectorAll && n.querySelectorAll("img[src]").forEach(fixImg); }
  } }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("a[href]"), u = a && apiPath(a.getAttribute("href"));
    if (!u) return;
    e.preventDefault();
    const r = call("GET", u);
    if (r.status !== 200) return alert(r.json?.error || "not found");
    const blobUrl = r.dataUrl || URL.createObjectURL(new Blob([r.text], { type: r.type }));
    if (r.text != null) { const d = document.createElement("a"); d.href = blobUrl; d.download = (/filename=([^;]+)/.exec(r.headers?.["Content-Disposition"] || "") || [, "export.csv"])[1]; d.click(); }
    else { const w = window.open(); w ? (w.document.body.innerHTML = `<img src="${blobUrl}" style="max-width:100%">`) : (location.href = blobUrl); }
  }, true);

  // Banner so nobody mistakes the demo for a live service.
  function banner() {
    if (document.getElementById("rr-demo-banner") || /[?&]embed=1/.test(location.search) || window.top !== window) return;
    const d = document.createElement("div"); d.id = "rr-demo-banner";
    d.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:9999;max-width:calc(100% - 16px);font:12px/1.35 system-ui,sans-serif;background:#1d2230ee;color:#e8ebf2;border:1px solid #3a4256;border-radius:8px;padding:6px 10px;display:flex;gap:10px;align-items:center";
    d.innerHTML = `<span><b>Live demo</b>: runs fully in your browser, no data leaves this device. Open the <a href="hospital.html" target="_blank" style="color:#ffb45e">hospital dashboard</a> in another tab to see alerts arrive.</span>` +
      `<button style="font:inherit;background:#2b3245;color:inherit;border:1px solid #4a536b;border-radius:6px;padding:2px 8px;cursor:pointer">Reset demo</button>` +
      `<button aria-label="hide" style="font:inherit;background:none;color:inherit;border:0;cursor:pointer">✕</button>`;
    const [reset, hide] = d.querySelectorAll("button");
    reset.onclick = () => { if (!confirm("Clear all demo data in this browser?")) return; localStorage.removeItem(KEY); chan && chan.postMessage({ type: "reset" }); location.reload(); };
    hide.onclick = () => d.remove();
    document.body.appendChild(d);
  }
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", banner) : banner();
  window.RRDemo = { db: () => db, reset: () => { localStorage.removeItem(KEY); } };
})();
