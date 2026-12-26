/* Offline shell: the rider app, detector and hospital list keep working with no data connection. */
const V = "ghc-v18", CORE = ["./", "index.html", "phone-drop.json", "sos.html", "help.html", "app.css", "lib/detector.js", "lib/triage.js", "manifest.webmanifest", "icon.svg", "track.html", "report.html", "scan.html", "lib/scan.js", "lib/pointcloud.js", "lib/unit-sim.js", "lib/bump.js", "lib/firstaid.js", "lib/call112.js", "lib/handover.js", "lib/requests.js", "lib/blackbox.js", "lib/ridemode.js", "lib/wearable.js", "nav.html", "lib/feeds.js", "lib/ride-log.js", "lib/ride-store.js", "lib/impact-record.js", "lib/i18n.js", "lib/voicecancel.js", "lib/approach.js", "lib/carryout.js"]
const BASE = new URL("./", self.registration.scope).pathname;   // "/" on the Node server, "/fallguard/" on GitHub Pages
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith(BASE + "api/")) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then(r => r || caches.match(e.request, { ignoreSearch: true })).then(r => r || caches.match("index.html"))));
});
