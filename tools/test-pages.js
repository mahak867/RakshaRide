#!/usr/bin/env node
// End-to-end check of the GitHub Pages build: serves _site/ under /fallguard/ from a plain static host (no API),
// drives it in Chromium and fails on any page error. Usage: node tools/build-static.js && node tools/test-pages.js
const http = require("http"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const SITE = path.resolve(process.env.PAGES_SITE || path.join(__dirname, "..", "_site")), PORT = Number(process.env.PAGES_PORT) || 8099, T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".pdf": "application/pdf" };
const srv = http.createServer((q, s) => {   // a dumb static host like GitHub Pages: no /api at all
  let p = decodeURIComponent(new URL(q.url, "http://x").pathname);
  if (!p.startsWith("/fallguard/")) { s.writeHead(404); return s.end(); }
  p = p.slice("/fallguard".length); if (p.endsWith("/")) p += "index.html";
  const f = path.join(SITE, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end("404"); }
  s.writeHead(200, { "Content-Type": T[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s);
}).listen(PORT);
const ok = (c, m) => { if (!c) { console.log("FAIL", m); process.exitCode = 1; } else console.log("ok  ", m); };
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ geolocation: { latitude: 20.2961, longitude: 85.8245 }, permissions: ["geolocation"], acceptDownloads: true });
  const errs = []; ctx.on("page", p => { p.on("pageerror", e => errs.push(p.url() + " " + e.message)); p.on("console", m => m.type() === "error" && errs.push(p.url() + " console " + m.text())); });
  ctx.on("response", r => r.status() === 404 && errs.push("404 " + r.url())); ctx.on("requestfailed", r => /\/api\//.test(r.url()) && errs.push("network api " + r.url()));
  const B = `http://localhost:${PORT}/fallguard/`;
  const hosp = await ctx.newPage(); await hosp.goto(B + "hospital.html"); await hosp.waitForTimeout(500);
  const rider = await ctx.newPage(); await rider.goto(B); await rider.waitForTimeout(800);
  ok(await rider.locator("#rr-demo-banner").isVisible(), "demo banner shown");
  const r = await rider.evaluate(() => fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.30, lon: 85.84, severity: "critical", t: Date.now() }) }).then(async x => ({ s: x.status, j: await x.json() })));
  ok(r.s === 201 && r.j.incident.hospitalName, "SOS answered in-browser: " + r.j.incident.hospitalName);
  ok(Array.isArray(r.j.incident.requests) && r.j.incident.requests.length === 3, "SOS asks the primary and 2 backup hospitals in-browser");
  await hosp.waitForTimeout(400);
  ok((await hosp.content()).includes(r.j.incident.id.slice(0, 4)) || (await hosp.locator("body").innerText()).includes(r.j.incident.hospitalName), "hospital tab got the alert live (BroadcastChannel)");
  const track = await ctx.newPage(); await track.goto(B + "track.html?t=" + r.j.incident.token); await track.waitForTimeout(700);
  ok(/arrive|hospital|alert/i.test(await track.locator("body").innerText()), "tracking page loads the incident");
  ok(/Hospitals contacted/i.test(await track.locator("body").innerText()), "tracking page lists the hospitals contacted");
  // bystander report with photo
  const rep = await rider.evaluate(() => fetch("api/reports", { method: "POST", body: JSON.stringify({ lat: 20.29, lon: 85.83, injured: 2, conscious: false, photo: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==" }) }).then(x => x.json()));
  ok(rep.severity === "critical", "bystander report triaged critical");
  await hosp.waitForSelector("img[src^='data:image/jpeg']", { timeout: 5000 }).catch(() => {});
  const img = await hosp.locator("img[src^='data:image/jpeg']").count();
  ok(img >= 1, "report photo shown on dashboard via data URL (" + img + ")");
  const [dl] = await Promise.all([hosp.waitForEvent("download", { timeout: 3000 }), hosp.click("a[href='api/export/edar.csv']")]);
  const csv = fs.readFileSync(await dl.path(), "utf8"); ok(csv.split("\n").length >= 3 && csv.includes("bystander") && csv.includes("Good Samaritan") && csv.split("\n")[0].endsWith("Seatbelt/ Helmet,Source of Information,Mode of Transport"), "eDAR (formerly iRAD) CSV export downloads with the form-wording columns (" + dl.suggestedFilename() + ")");
  ok(/^source_id,/.test(await hosp.evaluate(() => fetch("api/export/irad.csv").then(r => r.text()))), "the old irad.csv export address still answers");
  // sim crash unit card
  await rider.click("#simBtn"); await rider.waitForTimeout(1500); ok(/connected|simulat|ready|armed/i.test(await rider.locator("#unitState").innerText()), "simulated crash unit connects: " + (await rider.locator("#unitState").innerText()).slice(0, 60));
  const map = await ctx.newPage(); await map.goto(B + "map.html"); await map.waitForTimeout(2500);
  ok(await map.locator(".leaflet-interactive").count() > 3, "risk map draws blackspots");
  // road authority desk: 3 phones confirm a pothole, a status change reaches a second desk tab, the GeoJSON layer downloads
  const desk = await ctx.newPage(); await desk.goto(B + "authority.html"); await desk.waitForTimeout(600);
  const desk2 = await ctx.newPage(); await desk2.goto(B + "authority.html"); await desk2.waitForTimeout(600);
  const hz = await rider.evaluate(async () => { let j; for (const deviceId of ["pages-test-a", "pages-test-b", "pages-test-c"]) j = await fetch("api/hazards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.2702, lon: 85.8105, kind: "pothole", severity: "high", peakG: 2.6, speedKmh: 38, mode: "motion", source: "phone", deviceId, t: Date.now() }) }).then(x => x.json()); return j.cluster; });
  ok(hz && hz.status === "confirmed" && hz.reporters === 3, "3 phones confirm a pothole in-browser: " + (hz ? hz.id + " " + hz.status : "none"));
  const row = "#r-" + (hz && hz.id), stOf = pg => pg.locator(row + " .st").first().innerText().catch(() => "");
  await desk.waitForSelector(row, { timeout: 5000 }).catch(() => {});
  ok(/confirmed/i.test(await stOf(desk)), "road desk lists it live, confirmed");
  await desk.click(row + " button[data-to='sent']");
  await desk2.waitForFunction(s => /sent/i.test((document.querySelector(s + " .st") || {}).textContent || ""), row, { timeout: 5000 }).catch(() => {});
  ok(/sent/i.test(await stOf(desk2)), "status change reaches the other desk tab live: " + (await stOf(desk2)).trim());
  const [gj] = await Promise.all([desk.waitForEvent("download", { timeout: 3000 }), desk.click("#expGeo")]);
  const fc = JSON.parse(fs.readFileSync(await gj.path(), "utf8"));
  ok(fc.type === "FeatureCollection" && fc.features.some(f => f.id === hz.id && f.properties.status === "sent"), "GeoJSON work-order layer downloads (" + gj.suggestedFilename() + ")");
  // navigation add-on: live counts, and the GPX and Waze CIFS files made in the browser
  const nav = await ctx.newPage(); await nav.goto(B + "nav.html");
  await nav.waitForFunction(() => /\d/.test(document.getElementById("nHaz").textContent), null, { timeout: 5000 }).catch(() => {});
  ok(+(await nav.locator("#nHaz").innerText()) >= 1, "navigation add-on counts the confirmed hazard: " + (await nav.locator("#byKind").innerText()).slice(0, 60));
  const [gpxDl] = await Promise.all([nav.waitForEvent("download", { timeout: 3000 }), nav.click("#dlGpx")]);
  const gpxText = fs.readFileSync(await gpxDl.path(), "utf8");
  ok(gpxDl.suggestedFilename() === "fallguard-hazards.gpx" && /<gpx version="1\.1"/.test(gpxText) && gpxText.includes(hz.id), "GPX for navigation apps downloads (" + gpxDl.suggestedFilename() + ")");
  const [cifsDl] = await Promise.all([nav.waitForEvent("download", { timeout: 3000 }), nav.click("#dlCifs")]);
  const cifs = JSON.parse(fs.readFileSync(await cifsDl.path(), "utf8"));
  ok(cifs.incidents.some(i => i.id === "RR-" + hz.id && i.subtype === "HAZARD_ON_ROAD_POT_HOLE"), "Waze CIFS feed downloads with the pothole (" + cifsDl.suggestedFilename() + ")");
  await map.reload(); await map.waitForTimeout(1500);
  ok(/^1 open work order\b/.test(await map.locator("#hzNote").innerText()), "risk map shows the hazard layer: " + (await map.locator("#hzNote").innerText()).slice(0, 60));
  for (const p of ["nav.html", "scan.html", "report.html", "help.html", "helper.html", "sos.html", "pitch/deck.html"]) { const pg = await ctx.newPage(); const resp = await pg.goto(B + p); ok(resp.status() === 200, p + " loads"); await pg.waitForTimeout(300); }
  // rides are kept on the phone: a page closed mid-ride loses only the last seconds, and the file downloads afterwards
  const SHOTS = process.env.SHOTS || (process.env.CI ? "screens" : ""); if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const rides = await ctx.newPage(); await rides.goto(B); await rides.waitForTimeout(600);
  ok(/No rides saved yet/.test(await rides.locator("#rideList").innerText()), "saved rides: empty list says so");
  await rides.check("#recOn"); await rides.click("#startBtn");
  await rides.evaluate(() => new Promise(done => { let i = 0; const h = setInterval(() => { window.dispatchEvent(new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: 0.1, y: 9.8, z: 0.2 }, acceleration: { x: 0, y: 0, z: 0 }, interval: 20 })); if (++i > 340) { clearInterval(h); done(); } }, 20); }));
  await rides.reload(); await rides.waitForFunction(() => document.querySelector("#rideList .ride"), null, { timeout: 5000 }).catch(() => {});
  ok(/cut off after .* samples/.test(await rides.locator("#rideList").innerText()), "saved rides: the page closed mid-ride and the ride is still there: " + (await rides.locator("#rideList").innerText()).slice(0, 80).replace(/\s+/g, " "));
  await rides.click("#rideList button:has-text('Download')"); await rides.waitForTimeout(200);
  ok(/too short to cut/.test(await rides.locator("#rideMsg").innerText()), "saved rides: a short ride is not sent with its ends showing unless the rider says so");
  await rides.uncheck("#trimEnds"); const [rideDl] = await Promise.all([rides.waitForEvent("download", { timeout: 3000 }), rides.click("#rideList button:has-text('Download')")]);
  const rideCsv = fs.readFileSync(await rideDl.path(), "utf8");
  ok(/^# Fall Guard ride log v1/.test(rideCsv) && rideCsv.split("\n").length > 150, "saved rides: " + rideDl.suggestedFilename() + " downloads with " + (rideCsv.split("\n").length - 3) + " samples");
  for (const [w, n] of [[360, "phone"], [1280, "desktop"]]) { await rides.setViewportSize({ width: w, height: 900 }); ok(await rides.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "saved rides: no sideways scroll on " + n); if (SHOTS) await rides.locator("#fieldCard").screenshot({ path: path.join(SHOTS, `saved-rides-${n}.png`) }); }
  await rides.click("#rideList button:has-text('Delete')"); await rides.click("#rideList button:has-text('Tap again')"); await rides.waitForTimeout(400);
  ok(/No rides saved yet/.test(await rides.locator("#rideList").innerText()), "saved rides: delete needs a second tap and clears the ride"); await rides.close();
  // a ride with no GPS speed (location refused, or fixes that carry no speed) must not look protected
  const motion = (pg, ms) => pg.evaluate(ms => new Promise(done => { const t0 = Date.now(), h = setInterval(() => { window.dispatchEvent(new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: 0.1, y: 9.8, z: 0.2 }, acceleration: { x: 0, y: 0, z: 0 }, interval: 20 })); if (Date.now() - t0 > ms) { clearInterval(h); done(); } }, 20); }), ms);
  const noGps = await b.newContext({ permissions: [], viewport: { width: 360, height: 780 } }), ng = await noGps.newPage(); await ng.goto(B); await ng.waitForTimeout(600);
  ok(!(await ng.locator("#gpsBanner").isVisible()), "GPS warning: hidden before a ride"); await ng.click("#startBtn"); await motion(ng, 1500);
  ok(/NOT working/.test(await ng.locator("#pkDet").innerText()), "GPS warning: the ride screen says so when location is blocked: " + (await ng.locator("#pkDet").innerText()));
  ok(!(await ng.locator("#rr-demo-banner").isVisible()), "ride screen: the live-demo note does not cover the SOS and exit buttons");
  if (SHOTS) await ng.screenshot({ path: path.join(SHOTS, "gps-warning-ride-screen.png") });
  await ng.evaluate(() => { exitPocket(); scrollTo(0, 0); }); await ng.waitForTimeout(200);
  ok(/Location is blocked/.test(await ng.locator("#gpsBanner").innerText()) && await ng.locator("#gpsBanner").isVisible(), "GPS warning: the main screen says why");
  ok(await ng.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "GPS warning: no sideways scroll on a 360 px phone");
  if (SHOTS) { await ng.screenshot({ path: path.join(SHOTS, "gps-warning-phone.png"), fullPage: false }); await ng.setViewportSize({ width: 1280, height: 800 }); await ng.screenshot({ path: path.join(SHOTS, "gps-warning-desktop.png") }); }
  await ng.click("#stopBtn"); ok(!(await ng.locator("#gpsBanner").isVisible()), "GPS warning: gone when the ride ends"); await noGps.close();
  const ns = await ctx.newPage(); await ns.goto(B); await ns.waitForTimeout(600); await ns.click("#startBtn"); await motion(ns, 1500);
  ok(!/NOT working/.test(await ns.locator("#pkDet").innerText()), "GPS warning: a first fix gets 15 s"); await motion(ns, 15500);
  ok(/No GPS speed/.test(await ns.locator("#pkDet").innerText()), "GPS warning: shown when fixes carry no speed"); await ns.close();
  // SideSight: a simulated left-side rider lights the left zone, a parked bike lights nothing
  const truck = await ctx.newPage(); await truck.goto(B + "truck.html?scenario=left_alongside&seed=101&autoplay=1");
  await truck.waitForFunction(() => /\bl[12]\b/.test(document.getElementById("zL").className), null, { timeout: 8000 }).catch(() => {});
  ok(/\bl[12]\b/.test(await truck.locator("#zL").getAttribute("class")), "truck cab display flags the simulated rider on the left: " + (await truck.locator("#zL").innerText()).replace(/\s+/g, " "));
  ok(/blind spot/.test(await truck.locator("#riderMsg").innerText()), "rider's phone preview shows the blind-spot warning");
  await truck.goto(B + "truck.html?scenario=parked_kerb&seed=101&autoplay=1"); await truck.waitForTimeout(7500);
  ok((await truck.locator(".zone.l1, .zone.l2").count()) === 0, "truck cab display ignores a parked bike on the kerb");
  const help = await ctx.newPage(); await help.goto(B + "help.html?id=x#rr1&b=O%2B&l=hi"); await help.waitForTimeout(500);
  ok((await help.locator("#stepTitle").innerText()).trim().length > 0 && (await help.locator("#lang").inputValue()) === "hi", "bystander page opens in the QR's language");
  ok((await help.locator("#sms112").getAttribute("href") || "").startsWith("sms:112"), "one-tap SMS to 112 is ready");
  const first = await help.locator("#stepTitle").innerText(); await help.click("#yes"); await help.waitForTimeout(200);
  ok((await help.locator("#stepTitle").innerText()) !== first, "first aid steps advance on Yes");
  // judge demo: the rider app and the hospital desk side by side in two frames, with the 5-step guide
  const demo = await ctx.newPage(); const demoResp = await demo.goto(B + "demo.html"); await demo.waitForTimeout(1500);
  ok(demoResp.status() === 200 && (await demo.locator("#riderFrame").getAttribute("src")) === "index.html" && (await demo.locator("#hospFrame").getAttribute("src")) === "hospital.html", "judge demo loads with both frames");
  ok(await demo.frameLocator("#riderFrame").locator('button[data-trace="crash"]').count() === 1 && await demo.frameLocator("#hospFrame").locator("#rows").count() === 1, "judge demo frames show the rider app and the hospital desk");
  ok(await demo.locator("#guide > li").count() === 5 && /SIMULATED/.test(await demo.locator(".sim-note").innerText()), "judge demo shows the 5-step guide and the SIMULATED note");
  // Nearby helpers, SIMULATED: the demo control opts in 4 helpers around the demo location (3 within 2 km); an SOS there
  // notifies those 3 with the distance only; "I'm going" gives one of them the place; the desk sees only the counts.
  await demo.click("#helpAdd");
  await demo.waitForFunction(() => /SIMULATED helpers opted in/.test(document.getElementById("helpLive").textContent), null, { timeout: 8000 }).catch(() => {});
  ok(/^4 SIMULATED helpers opted in/.test(await demo.locator("#helpLive").innerText()), "judge demo opts in 4 SIMULATED helpers: " + (await demo.locator("#helpLive").innerText()).slice(0, 60));
  const spot = await demo.evaluate(() => document.getElementById("riderFrame").contentDocument.getElementById("demoLoc").value.split(",").map(Number));
  const hsos = await demo.evaluate(([lat, lon]) => document.getElementById("hospFrame").contentWindow.fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat, lon, severity: "serious", t: Date.now() }) }).then(r => r.json()), spot);
  const hh = hsos.incident && hsos.incident.helpers;
  ok(hh && hh.notified === 3 && hh.simulated === 3 && hh.going === 0, "an SOS at the demo location notifies the 3 SIMULATED helpers within 2 km: " + JSON.stringify(hh));
  await demo.frameLocator("#hospFrame").locator("#rows").getByText(/Nearby helpers: notified 3, going 0/).first().waitFor({ timeout: 5000 }).catch(() => {});
  ok(/Nearby helpers: notified 3, going 0/.test(await demo.frameLocator("#hospFrame").locator("#rows").innerText()), "hospital desk shows how many helpers were notified");
  await demo.click("#helpGo");
  await demo.waitForFunction(() => /tapped I'm going/.test(document.getElementById("helpLive").textContent), null, { timeout: 8000 }).catch(() => {});
  await demo.frameLocator("#hospFrame").locator("#rows").getByText(/going 1/).first().waitFor({ timeout: 5000 }).catch(() => {});
  ok(/Nearby helpers: notified 3, going 1/.test(await demo.frameLocator("#hospFrame").locator("#rows").innerText()), "the desk count moves to going 1 after the simulated helper taps I'm going");
  await demo.click("#helpView");
  await demo.frameLocator("#riderFrame").locator(".notice").first().waitFor({ timeout: 8000 }).catch(() => {});
  const helperText = await demo.frameLocator("#riderFrame").locator("main").innerText().catch(() => "");
  ok(/SIMULATED helper/.test(helperText) && /km from you/.test(helperText) && await demo.frameLocator("#riderFrame").locator('.notice a[href^="https://www.google.com/maps/dir/"]').count() >= 1, "helper's screen (SIMULATED) shows the distance and, after I'm going, the directions link");
  ok(!helperText.includes(hsos.incident.id) && !helperText.includes(hsos.incident.token), "helper's screen shows neither the alert id nor the tracking token");
  await demo.click('button[data-left="index.html"]'); await demo.waitForTimeout(1500);
  // "Phone dies after impact": the rider frame sends its impact record and goes dark; the server (here the in-browser
  // backend) raises the alert itself after the demo's 5 s silence window, and the desk frame shows it.
  await demo.click("#dieBtn");
  await demo.waitForFunction(() => /received alert/.test(document.getElementById("dieLive").textContent), null, { timeout: 30000 }).catch(() => {});
  const dieText = await demo.locator("#dieLive").innerText();
  ok(/received alert \w+/.test(dieText) && /phone went silent after impact/.test(dieText), "phone dies after impact: the desk gets the server-raised alert: " + dieText.slice(0, 110));
  const deadNote = await demo.frameLocator("#riderFrame").locator("#deadNote").innerText().catch(() => "");
  ok(await demo.frameLocator("#riderFrame").locator("#deadPhone").isVisible() && /demo: 5 s instead of 30 s/.test(deadNote), "rider frame shows the SIMULATED dead phone and labels the demo timing: " + deadNote.slice(0, 90));
  await demo.frameLocator("#hospFrame").locator("#rows").getByText("phone went silent after impact").first().waitFor({ timeout: 5000 }).catch(() => {});
  ok(/phone went silent after impact/.test(await demo.frameLocator("#hospFrame").locator("#rows").innerText()), "hospital desk frame lists the alert as 'phone went silent after impact'");
  // the desk in its demo frame fits the frame: nothing cut off on the right (the alert table stacks at narrow widths)
  const deskFit = await demo.evaluate(() => { const d = document.getElementById("hospFrame").contentDocument.documentElement, r = d.querySelector("#rows > tr[id]"); return { sw: d.scrollWidth, cw: d.clientWidth, right: r ? Math.round(r.getBoundingClientRect().right) : null }; });
  ok(deskFit.sw <= deskFit.cw + 1 && deskFit.right != null && deskFit.right <= deskFit.cw + 1, `hospital desk fits its demo frame: content ${deskFit.sw} px, frame ${deskFit.cw} px, alert row ends at ${deskFit.right} px`);
  // where to search (lib/lastseen.js): in the opened handover of that alert, and still inside the frame
  const deskF = demo.frameLocator("#hospFrame"), silentId = (/received alert (\w[\w-]*)/.exec(dieText) || [])[1];
  await deskF.locator(`[data-toggle="${silentId}"]`).click();
  const search = await deskF.locator(`[data-search="${silentId}"]`).innerText().catch(() => "");
  ok(/WHERE TO SEARCH/i.test(search) && /Search about \d+ m of road each way/.test(search) && /estimate/.test(search), "desk shows the last place and the stretch to search: " + search.replace(/\s+/g, " ").slice(0, 150));
  ok(/Hospital phone/i.test(await deskF.locator("[data-contact]").first().innerText()) && !/answered when called/.test(await deskF.locator("[data-contact]").first().innerText()), "desk says nobody has called the hospital's number yet");
  const openFit = await demo.evaluate(() => { const d = document.getElementById("hospFrame").contentDocument.documentElement; return [d.scrollWidth, d.clientWidth]; });
  ok(openFit[0] <= openFit[1] + 1, `desk with the search stretch open fits its frame: ${openFit[0]} of ${openFit[1]} px`);
  // PM-RAHAT police step: arrival, treatment ID raised, 48 h flag, police answer (the desk's own record)
  await deskF.locator("body").evaluate((_, id) => fetch(`api/incidents/${id}/arrived`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), silentId);
  await deskF.locator('[data-act="tms"][data-step="raised"]').click();
  await deskF.locator('[data-tms="waiting"]').waitFor({ timeout: 5000 }).catch(() => {});
  const pol = await deskF.locator('[data-tms="waiting"]').innerText().catch(() => "");
  ok(/Police answer · (24 h 00|23 h 59) min left/i.test(pol) && /Please answer on TMS by/.test(pol) && /no link to TMS/.test(pol), "desk follows the police answer after the treatment ID is raised: " + pol.replace(/\s+/g, " ").slice(0, 120));
  await deskF.locator('[data-step="life_threatening"]').click(); await demo.waitForTimeout(300);
  ok(/(48 h 00|47 h 59) min left/i.test(await deskF.locator('[data-tms="waiting"]').innerText()), "life-threatening gives the police 48 h in all");
  const polFit = await demo.evaluate(() => { const d = document.getElementById("hospFrame").contentDocument.documentElement; return [d.scrollWidth, d.clientWidth]; });
  ok(polFit[0] <= polFit[1] + 1, `desk with the police step open fits its frame: ${polFit[0]} of ${polFit[1]} px`);
  if (SHOTS) { await deskF.locator(".rahatbox").first().screenshot({ path: path.join(SHOTS, "police-step.png") }); await deskF.locator(`#rows > tr[id]`).first().screenshot({ path: path.join(SHOTS, "police-step-row.png") }).catch(() => {}); }
  await deskF.locator('[data-step="confirmed"]').click(); await demo.waitForTimeout(300);
  ok(await deskF.locator('[data-tms="confirmed"]').count() === 1, "desk records that the police confirmed");
  // "Show crash record": what the desk received for that alert, read from the desk's own feed
  await demo.click("#recBtn");
  await demo.waitForSelector("#recBody dl", { timeout: 5000 }).catch(() => {});
  const recText = await demo.locator("#recBody").innerText();
  const silentInc = await demo.evaluate(() => document.getElementById("hospFrame").contentWindow.fetch("api/incidents").then(r => r.json()).then(j => j.incidents.find(i => i.silent)));
  ok(silentInc && recText.includes(silentInc.id) && recText.includes(silentInc.detector.peakG + " g") && recText.includes(silentInc.hospitalName), "crash record shows the desk's own data for the silent alert: " + (silentInc ? silentInc.id : "none"));
  ok(/the phone went silent after the impact/.test(recText) && /ATMIST/.test(recText) && /DEMO timing: 5 s/.test(recText), "crash record names the server as the sender, the ATMIST handover and the demo timing");
  ok((await demo.locator("#recBtn").getAttribute("aria-expanded")) === "true" && (await demo.locator("#dieLive").getAttribute("aria-live")) === "polite", "demo controls are accessible (aria-expanded, aria-live)");
  await demo.frameLocator("#riderFrame").locator("#deadRevive").click().catch(() => {});
  // Helmet use: one tap on the rider app before the ride goes with the SOS into the ATMIST handover; a bystander's
  // answer on the report page goes in too; the eDAR (formerly iRAD) export carries both, with who reported it.
  // Check-in route (lib/detector.js): a sideways jolt, then a stop with no fall, asks "Are you OK?" with a 60 s countdown
  // instead of the crash countdown; I'm OK clears it and nothing is sent.
  const ck = await ctx.newPage(); await ck.goto(B); await ck.waitForTimeout(800);
  await ck.evaluate(() => onEvent({ type: "checkin", route: "checkin", t: 1, confirmedAt: 10001, joltG: 3.1, speedBeforeKmh: 40, stoppedS: 10 }));
  await ck.waitForSelector("#overlay.on", { timeout: 3000 }).catch(() => {});
  const ckS = await ck.evaluate(() => ({ on: document.getElementById("overlay").classList.contains("on"), title: document.getElementById("ovTitle").textContent, n: +document.getElementById("count").textContent, text: document.getElementById("ovText").textContent }));
  ok(ckS.on && /Are you OK\?/i.test(ckS.title) && ckS.n >= 55 && /nobody answers/i.test(ckS.text), "rider app: a check-in asks \"Are you OK?\" with a 60 s countdown, not \"Crash detected\": " + JSON.stringify({ on: ckS.on, title: ckS.title, n: ckS.n, text: ckS.text.slice(0, 50) }));
  await ck.click("#okBtn"); await ck.waitForTimeout(300);
  ok(!(await ck.locator("#overlay").getAttribute("class") || "").includes("on"), "rider app: I'm OK closes the check-in");
  await ck.close();
  // The one real recording (two phone drops): replayed through the detector on the page, both rejected, no countdown
  const rd = await ctx.newPage(); await rd.goto(B); await rd.waitForTimeout(500); await rd.click("#realDrop");
  await rd.waitForFunction(() => /Alerts raised/.test(document.getElementById("realDropOut").textContent), null, { timeout: 20000 }).catch(() => {});
  const rdS = await rd.evaluate(() => ({ text: document.getElementById("realDropOut").textContent, overlay: document.getElementById("overlay").classList.contains("on"), free: !document.getElementById("realDrop").disabled }));
  ok(/30 g/.test(rdS.text) && /28\.9 g/.test(rdS.text) && /Alerts raised: 0/.test(rdS.text) && !rdS.overlay && rdS.free, "rider app: the real phone-drop recording replays with two rejected drops and no alert: " + rdS.text);
  await rd.close();
  const hp = await ctx.newPage(); await hp.goto(B); await hp.waitForTimeout(800);
  await hp.selectOption("#demoLoc", "20.0890,85.8236");   // away from the judge demo's silent alert above, which an SOS nearby would join
  await hp.click("#helmetNo");
  ok((await hp.locator("#helmetNo").getAttribute("aria-pressed")) === "true" && (await hp.locator("#helmetYes").getAttribute("aria-pressed")) === "false", "rider app: one tap answers \"Helmet on for this ride?\"");
  await hp.click('button[data-trace="crash"]'); await hp.waitForSelector("#overlay.on", { timeout: 15000 }).catch(() => {});
  await hp.click("#nowBtn").catch(() => {});
  await hp.waitForSelector("#resultBody a[href*='track.html?t=']", { timeout: 8000 }).catch(() => {});
  const hTok = await hp.evaluate(() => { const a = document.querySelector("#resultBody a[href*='track.html?t=']"); return a ? new URL(a.href).searchParams.get("t") : null; });
  const hInc = await hp.evaluate(t => fetch("api/incidents").then(r => r.json()).then(j => j.incidents.find(i => i.token === t)), hTok);
  ok(hInc && /no helmet \(per rider\)/.test(hInc.handover.mechanism.text) && /no helmet\(rider\)/.test(hInc.handover.short), "the SOS carries the rider's helmet answer into the ATMIST handover: " + (hInc ? hInc.handover.short.slice(0, 90) : "none"));
  const rp = await ctx.newPage(); await rp.goto(B + "report.html"); await rp.waitForTimeout(800);
  // Assisted carry-out over Bluetooth: the button shows only where the browser has Web Bluetooth (Playwright's
  // Chromium may or may not expose navigator.bluetooth), and never when it is absent.
  const hasBt = await rp.evaluate(() => !!(navigator.bluetooth && typeof navigator.bluetooth.requestDevice === "function"));
  ok((await rp.locator("#bleBtn").isVisible()) === hasBt, "Bluetooth carry-out button " + (hasBt ? "shown: this Chromium has navigator.bluetooth" : "hidden: this Chromium has no navigator.bluetooth"));
  const nb = await ctx.newPage(); await nb.addInitScript(() => Object.defineProperty(Navigator.prototype, "bluetooth", { configurable: true, get: () => undefined }));
  await nb.goto(B + "report.html"); await nb.waitForTimeout(500);
  ok(!(await nb.locator("#bleBtn").isVisible()) && !(await nb.locator("#bleCard").isVisible()), "Bluetooth carry-out button hidden when navigator.bluetooth is absent"); await nb.close();
  ok(/helmet/i.test(await rp.locator('h2[data-k="rep.helmet"]').innerText()) && /tell/i.test(await rp.locator('.choice[data-q="helmet"] button[data-v=""]').innerText()), "report page asks whether the rider wears a helmet, with Can't tell");
  await rp.click('.choice[data-q="helmet"] button[data-v="true"]');
  await rp.waitForFunction(() => !document.getElementById("send").disabled, null, { timeout: 5000 }).catch(() => {});
  await rp.click("#send"); await rp.waitForSelector("#done:not([hidden])", { timeout: 5000 }).catch(() => {});
  const rTok = await rp.evaluate(() => (document.getElementById("track").getAttribute("href") || "").split("t=")[1] || null);
  const rInc = await rp.evaluate(t => fetch("api/incidents").then(r => r.json()).then(j => j.incidents.find(i => i.token === t)), rTok);
  ok(rInc && rInc.helmet === true && rInc.helmetBy === "bystander" && /helmet worn \(per bystander\)/.test(rInc.handover.mechanism.text), "a bystander's helmet answer reaches the handover: " + (rInc ? rInc.handover.mechanism.text.slice(-60) : "none"));
  const hCsv = (await rp.evaluate(() => fetch("api/export/edar.csv").then(r => r.text()))).trim().split("\n"), hHead = hCsv[0].split(",");
  const hCol = (id, k) => { const row = hCsv.find(l => l.startsWith(id + ",")); return row ? row.split(",").at(hHead.indexOf(k) - hHead.length) : null; };   // counted from the end: earlier cells may hold quoted commas
  ok(hInc && rInc && hCol(hInc.id, "Seatbelt/ Helmet") === "No" && hCol(rInc.id, "Seatbelt/ Helmet") === "Yes" && hCol(rInc.id, "Source of Information") === "Good Samaritan", "eDAR export: Seatbelt/ Helmet and Source of Information in the form's wording");
  // 112 fallback on the rider's SOS result: one-tap Call 112, a location SMS to 112, a script to read out; nothing auto-dialled
  ok((await hp.locator("#fb112 #fbCall").getAttribute("href")) === "tel:112" && /^sms:112[?&]body=/.test(await hp.locator("#fb112 #fbSms112").getAttribute("href") || "")
    && /Location -?\d+\.\d{5}, -?\d+\.\d{5}\./.test(await hp.locator("#fbScript").innerText()), "SOS result: Call 112, SMS 112 with the location and the read-out script: " + (await hp.locator("#fbScript").innerText().catch(() => "")).slice(0, 90));
  const off = await ctx.newPage(); await off.goto(B); await off.waitForTimeout(800);
  await off.check("#offline"); await off.click('button[data-trace="crash"]'); await off.waitForSelector("#overlay.on", { timeout: 15000 }).catch(() => {});
  await off.click("#nowBtn").catch(() => {}); await off.waitForSelector("#fb112", { timeout: 8000 }).catch(() => {});
  const offSms = decodeURIComponent((await off.locator("#fbSms112").getAttribute("href").catch(() => "")) || "");
  ok(/SMS \(offline\)/.test(await off.locator("#resultBody").innerText()) && (await off.locator("#fbCall").getAttribute("href")) === "tel:112" && /ROAD CRASH/.test(offSms) && /maps\.google\.com\/\?q=/.test(offSms), "no-data SOS: the 112 fallback offers Call 112 and a location SMS to 112");
  await off.evaluate(() => { localStorage.ghcQueue = "[]"; }); await off.close();   // the queued offline SOS must not be sent later in this run
  ok((await rp.locator("#call112").getAttribute("href")) === "tel:112" && /112/.test(await rp.locator("#call112").innerText()), "bystander report page has a Call 112 link");
  ok(hInc && rInc && hCol(hInc.id, "helmet_use") === "not_worn" && hCol(hInc.id, "helmet_reported_by") === "rider" && hCol(rInc.id, "helmet_use") === "worn" && hCol(rInc.id, "helmet_reported_by") === "bystander", "iRAD-style export carries helmet use and who reported it");
  // A real opt-in on the helper page (this browser's location), then an SOS 1 km away from another tab
  const hq = await ctx.newPage(); await hq.goto(B + "helper.html"); await hq.waitForTimeout(500);
  await hq.click("#optIn");
  await hq.waitForFunction(() => /until/.test(document.getElementById("state").textContent), null, { timeout: 8000 }).catch(() => {});
  ok(/You are a nearby helper until/.test(await hq.locator("#state").innerText()), "helper page opts in: " + (await hq.locator("#state").innerText()));
  await rider.evaluate(() => fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.2961 + 1000 / 110574, lon: 85.8245, severity: "critical", t: Date.now() }) }));
  await hq.waitForSelector(".notice [data-go]", { timeout: 20000 }).catch(() => {});
  ok(/Road crash about \d\.\d km from you/.test(await hq.locator("#notices").innerText()) && await hq.locator('.notice a[href^="https://www.google.com/maps/dir/"]').count() === 0, "the notice reaches the helper's tab with the distance and no place yet");
  await hq.click(".notice [data-go]");
  await hq.waitForSelector('.notice a[href^="https://www.google.com/maps/dir/"]', { timeout: 8000 }).catch(() => {});
  ok(await hq.locator('.notice a[href^="https://www.google.com/maps/dir/"]').count() === 1 && /134A/.test(await hq.locator(".notice .law").first().innerText()), "I'm going gives the directions link; the Good Samaritan note (s.134A) is on the notice");
  await hq.selectOption("#lang", "hi"); await hq.waitForTimeout(200);
  ok((await hq.locator("h1").innerText()).trim() === "पास के मददगार बनें", "helper page switches language");
  await hq.click("#optOut"); await hq.waitForTimeout(400);
  ok(await hq.locator("#optIn").isVisible(), "helper page stops alerts on Stop");
  // Routing explanations and re-routing in-browser: an SOS at Capital Hospital (caveat: trauma centre not open, news
  // report) skips it with why; the destination's desk then marks CT unavailable and the alert moves on.
  const cap = await rider.evaluate(() => fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.2601, lon: 85.8228, severity: "critical", t: Date.now() }) }).then(x => x.json()));
  ok(cap.incident && cap.incident.skipped.some(x => x.id === "capital-hospital-bhubaneswar" && x.codes.includes("caveat")), "SOS lists the nearer hospital passed over, with its data caveat");
  await hosp.waitForTimeout(400);
  ok(await hosp.locator(`[data-route="${cap.incident.id}"] [data-skipped]`).count() === 1, "desk shows the skipped hospitals for the alert");
  await hosp.selectOption("#hosp", cap.incident.hospitalId); await hosp.waitForTimeout(300);
  ok(await hosp.locator("[data-caps] [data-cap]").count() === 3, "desk status offers CT / ICU / theatre not available");
  const moved = await hosp.evaluate(id => fetch(`api/hospitals/${id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "accepting", unavailable: ["ct"] }) }).then(x => x.json()), cap.incident.hospitalId);
  ok(moved.rerouted.some(x => x.id === cap.incident.id && x.to), "marking CT unavailable moves the alert to the next capable hospital");
  await hosp.waitForTimeout(400); await hosp.selectOption("#hosp", ""); await hosp.waitForTimeout(300);
  ok(/Moved from .* marked CT unavailable/.test(await hosp.locator(`[data-route="${cap.incident.id}"]`).innerText()), "desk shows the move and why");
  await hosp.evaluate(id => fetch(`api/hospitals/${id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "accepting" }) }), cap.incident.hospitalId);
  // results page: seven sections read from the results/ files shipped with the build, each marked SIMULATED
  const resP = await ctx.newPage(); await resP.goto(B + "results.html");
  await resP.waitForSelector("#out[data-ready]", { timeout: 8000 }).catch(() => {});
  ok(await resP.locator(".card.res").count() === 7 && await resP.locator(".card.res .simban").count() === 7 && await resP.locator("#out .n[data-src]").count() > 200, "results page draws 7 sections from results/ files, each marked SIMULATED (" + await resP.locator("#out .n[data-src]").count() + " sourced values)");
  ok(await resP.locator("#stress tr.fail").count() >= 2 && await resP.locator('.card.res .src a[href*="/results/"]').count() === 7, "results page shows the failing hard cases and links each source file");
  await resP.selectOption("#lang", "hi"); await resP.waitForTimeout(200);
  ok((await resP.locator("#heldout h2").innerText()).trim() === "अलग रखे गए ट्रेस पर दुर्घटना पहचान", "results page switches language");
  await resP.close();
  ok(await rider.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !!r)), "service worker registered under subpath");
  const seen = errs.filter(e => !/favicon|leaflet|tile|Permissions|camera|getUserMedia|NotAllowed|NotFound/i.test(e));
  ok(seen.length === 0, "no page errors" + (seen.length ? ": " + seen.join(" | ") : ""));
  await b.close(); srv.close();
})();
