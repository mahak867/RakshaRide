/* Offline shell: the rider app, detector and hospital list keep working with no data connection. */
const V = "ghc-v2", CORE = ["/", "/index.html", "/help.html", "/app.css", "/lib/detector.js", "/lib/triage.js", "/manifest.webmanifest", "/icon.svg", "/track.html", "/report.html", "/scan.html", "/lib/scan.js", "/lib/unit-sim.js"];
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then(r => r || caches.match("/index.html"))));
});
