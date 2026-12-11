#!/usr/bin/env node
// End-to-end check of the GitHub Pages build: serves _site/ under /raksharide/ from a plain static host (no API),
// drives it in Chromium and fails on any page error. Usage: node tools/build-static.js && node tools/test-pages.js
const http = require("http"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const SITE = path.resolve(__dirname, "..", "_site"), T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".pdf": "application/pdf" };
const srv = http.createServer((q, s) => {   // a dumb static host like GitHub Pages: no /api at all
  let p = decodeURIComponent(new URL(q.url, "http://x").pathname);
  if (!p.startsWith("/raksharide/")) { s.writeHead(404); return s.end(); }
  p = p.slice("/raksharide".length); if (p.endsWith("/")) p += "index.html";
  const f = path.join(SITE, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end("404"); }
  s.writeHead(200, { "Content-Type": T[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s);
}).listen(8099);
const ok = (c, m) => { if (!c) { console.log("FAIL", m); process.exitCode = 1; } else console.log("ok  ", m); };
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ geolocation: { latitude: 20.2961, longitude: 85.8245 }, permissions: ["geolocation"], acceptDownloads: true });
  const errs = []; ctx.on("page", p => { p.on("pageerror", e => errs.push(p.url() + " " + e.message)); p.on("console", m => m.type() === "error" && errs.push(p.url() + " console " + m.text())); });
  ctx.on("response", r => r.status() === 404 && errs.push("404 " + r.url())); ctx.on("requestfailed", r => /\/api\//.test(r.url()) && errs.push("network api " + r.url()));
  const B = "http://localhost:8099/raksharide/";
  const hosp = await ctx.newPage(); await hosp.goto(B + "hospital.html"); await hosp.waitForTimeout(500);
  const rider = await ctx.newPage(); await rider.goto(B); await rider.waitForTimeout(800);
  ok(await rider.locator("#rr-demo-banner").isVisible(), "demo banner shown");
  const r = await rider.evaluate(() => fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.30, lon: 85.84, severity: "critical", t: Date.now() }) }).then(async x => ({ s: x.status, j: await x.json() })));
  ok(r.s === 201 && r.j.incident.hospitalName, "SOS answered in-browser: " + r.j.incident.hospitalName);
  await hosp.waitForTimeout(400);
  ok((await hosp.content()).includes(r.j.incident.id.slice(0, 4)) || (await hosp.locator("body").innerText()).includes(r.j.incident.hospitalName), "hospital tab got the alert live (BroadcastChannel)");
  const track = await ctx.newPage(); await track.goto(B + "track.html?t=" + r.j.incident.token); await track.waitForTimeout(700);
  ok(/arrive|hospital|alert/i.test(await track.locator("body").innerText()), "tracking page loads the incident");
  // bystander report with photo
  const rep = await rider.evaluate(() => fetch("api/reports", { method: "POST", body: JSON.stringify({ lat: 20.29, lon: 85.83, injured: 2, conscious: false, photo: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==" }) }).then(x => x.json()));
  ok(rep.severity === "critical", "bystander report triaged critical");
  await hosp.waitForSelector("img[src^='data:image/jpeg']", { timeout: 5000 }).catch(() => {});
  const img = await hosp.locator("img[src^='data:image/jpeg']").count();
  ok(img >= 1, "report photo shown on dashboard via data URL (" + img + ")");
  const [dl] = await Promise.all([hosp.waitForEvent("download", { timeout: 3000 }), hosp.click("a[href='api/export/irad.csv']")]);
  const csv = fs.readFileSync(await dl.path(), "utf8"); ok(csv.split("\n").length >= 3 && csv.includes("bystander"), "iRAD CSV export downloads (" + dl.suggestedFilename() + ")");
  // sim crash unit card
  await rider.click("#simBtn"); await rider.waitForTimeout(1500); ok(/connected|simulat|ready|armed/i.test(await rider.locator("#unitState").innerText()), "simulated crash unit connects: " + (await rider.locator("#unitState").innerText()).slice(0, 60));
  const map = await ctx.newPage(); await map.goto(B + "map.html"); await map.waitForTimeout(2500);
  ok(await map.locator(".leaflet-interactive").count() > 3, "risk map draws blackspots");
  for (const p of ["scan.html", "report.html", "help.html", "pitch/deck.html"]) { const pg = await ctx.newPage(); const resp = await pg.goto(B + p); ok(resp.status() === 200, p + " loads"); await pg.waitForTimeout(300); }
  ok(await rider.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !!r)), "service worker registered under subpath");
  const seen = errs.filter(e => !/favicon|leaflet|tile|Permissions|camera|getUserMedia|NotAllowed|NotFound/i.test(e));
  ok(seen.length === 0, "no page errors" + (seen.length ? ": " + seen.join(" | ") : ""));
  await b.close(); srv.close();
})();
