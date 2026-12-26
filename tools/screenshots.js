#!/usr/bin/env node
// Screenshots of the live demo for the README and the team: serves _site/ like tools/test-pages.js, walks through
// each feature on a phone-sized screen (the hospital and road desks on a laptop-sized one) and saves PNGs to
// screens/ (or the folder given). Usage: node tools/build-static.js && node tools/screenshots.js [outDir]
// Every step is independent: a step that fails is logged and the rest still run.
const http = require("http"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const SITE = path.resolve(process.env.PAGES_SITE || path.join(__dirname, "..", "_site")), OUT = path.resolve(process.argv[2] || path.join(__dirname, "..", "screens"));
const PORT = Number(process.env.PAGES_PORT) || 8098;
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".pdf": "application/pdf" };
const srv = http.createServer((q, s) => {
  let p = decodeURIComponent(new URL(q.url, "http://x").pathname);
  if (!p.startsWith("/fallguard/")) { s.writeHead(404); return s.end(); }
  p = p.slice("/fallguard".length); if (p.endsWith("/")) p += "index.html";
  const f = path.join(SITE, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end("404"); }
  s.writeHead(200, { "Content-Type": T[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s);
}).listen(PORT);
const B = `http://localhost:${PORT}/fallguard/`, PHONE = { width: 390, height: 844 }, DESK = { width: 1366, height: 900 };
const wait = ms => new Promise(r => setTimeout(r, ms));
let n = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "-", e.message.split("\n")[0]); }
}
const shot = async (target, file, opts = {}) => { n++; const p = path.join(OUT, file); await target.screenshot({ path: p, ...opts }); };
const card = (page, sel) => page.locator(sel).locator("xpath=ancestor-or-self::div[contains(@class,'card')][1]");

if (process.argv[2] === "--from-log") {   // rebuild the PNGs from a saved job log read on stdin
  const out = path.resolve(process.argv[3] || "screens"), parts = {}; fs.mkdirSync(out, { recursive: true });
  for (const line of fs.readFileSync(0, "utf8").split("\n")) { const m = /@@([\w.-]+\.png)@@([A-Za-z0-9+/=]+)/.exec(line); if (m) (parts[m[1]] ||= []).push(m[2]); }
  for (const [f, p] of Object.entries(parts)) fs.writeFileSync(path.join(out, f), Buffer.from(p.join(""), "base64"));
  console.log(Object.keys(parts).length + " pictures written to " + out); process.exit(0);
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: PHONE, deviceScaleFactor: 2, geolocation: { latitude: 20.2961, longitude: 85.8245 }, permissions: ["geolocation"], hasTouch: true, timezoneId: "Asia/Kolkata" });
  ctx.on("page", p => p.on("dialog", d => d.dismiss().catch(() => {})));
  // The live-demo banner would cover part of each picture: hide it (the pages say "demo" elsewhere too).
  await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "#rr-demo-banner{display:none!important}"; document.head.appendChild(st); }));

  // The hospital desk is open first, so it receives the alert live, like a real desk would.
  const desk = await ctx.newPage(); await desk.setViewportSize(DESK); await desk.goto(B + "hospital.html"); await wait(800);
  const rider = await ctx.newPage(); await rider.goto(B); await wait(1000);
  let token = null, hospitalId = null;

  await step("rider app", () => shot(rider, "01-rider-app.png"));
  // Simulated heart-rate band (labelled as simulated on every screen), started before the crash so the SOS carries it.
  await step("wearable heart rate (simulated band)", async () => {
    await rider.locator("#wearSimBtn").click(); await wait(3500);
    await shot(rider.locator("#wearCard"), "17-wearable-heart-rate.png");
  });
  await step("road bumps: simulated ride through lib/bump.js", async () => {
    await rider.locator('button[data-ride="pothole"]').click(); await wait(4000);
    await shot(card(rider, 'button[data-ride="pothole"]'), "02-road-bump-detection.png");
  });
  await step("the one real recording: two phone drops, both rejected", async () => {
    await rider.locator("#realDrop").click(); await rider.waitForFunction(() => /Alerts raised/.test(document.getElementById("realDropOut").textContent), null, { timeout: 20000 });
    await shot(card(rider, "#realDrop"), "40-real-phone-drop.png");
  });
  // Helmet question: one tap before the ride; the SOS below carries "helmet worn (per rider)" into the handover.
  await step("helmet question on the rider app", async () => {
    await rider.locator("#helmetYes").click(); await wait(300);
    await rider.locator("#helmetQ").scrollIntoViewIfNeeded();
    await shot(card(rider, "#helmetQ"), "30-helmet-question.png");
  });
  await step("crash countdown", async () => {
    await rider.locator('button[data-trace="crash"]').click();
    await rider.waitForSelector("#overlay.on", { timeout: 15000 }); await wait(1200);
    await shot(rider, "03-crash-countdown.png");
  });
  await step("SOS sent, hospitals contacted", async () => {
    await rider.locator("#nowBtn").click(); await wait(2000);
    const href = await rider.locator("#resultBody a", { hasText: "Live tracking" }).first().getAttribute("href").catch(() => null);
    token = href && new URL(href, B).searchParams.get("t");
    hospitalId = await rider.evaluate(() => fetch("api/incidents").then(r => r.json()).then(d => d.incidents[0]?.hospitalId || null));
    await rider.locator("#result").scrollIntoViewIfNeeded();
    await shot(rider.locator("#result"), "04-sos-sent-hospitals-contacted.png");
  });
  await step("hospital desk: request inbox", async () => {
    if (hospitalId) await desk.selectOption("#hosp", hospitalId).catch(() => {});
    await wait(1200); await shot(desk, "05-hospital-desk-requests.png");
  });
  await step("hospital desk: ATMIST card with black box", async () => {
    const t = desk.locator("button[data-toggle]").first(); await t.click(); await wait(800);
    await shot(desk, "06-hospital-desk-atmist-blackbox.png", { fullPage: true });
  });
  await step("hospital desk: heart rate from the rider's wearable", async () => {
    await desk.waitForSelector(".atmist .hrnow", { timeout: 8000 }).catch(() => {}); await wait(800);
    await shot(desk.locator(".atmist").first(), "18-hospital-heart-rate.png");
  });
  await step("hospital desk: PM-RAHAT status and 24-hour clock", async () => {
    await desk.waitForSelector(".atmist .rahatbox", { timeout: 5000 }); await desk.locator(".atmist .rahatbox").first().scrollIntoViewIfNeeded();
    await shot(desk.locator(".atmist .rahatbox").first(), "20-hospital-pm-rahat.png");
  });
  await step("hospital accepts, rider sees it", async () => {
    await desk.locator('button[data-act="accept-req"]').first().click(); await wait(1500);
    await shot(desk, "07-hospital-desk-accepted.png");
  });
  await step("family tracking page", async () => {
    if (!token) throw new Error("no tracking token");
    const tr = await ctx.newPage(); await tr.goto(B + "track.html?t=" + token); await wait(1500);
    await shot(tr, "08-family-tracking.png", { fullPage: true }); await tr.close();
  });
  await step("ride mode pocket screen", async () => {
    const p = await ctx.newPage(); await p.goto(B); await wait(800);
    await p.locator("#startBtn").click(); await wait(2500);
    await shot(p, "09-ride-mode-pocket-screen.png"); await p.close();
  });
  await step("SOS glance screen", async () => {
    const p = await ctx.newPage(); await p.goto(B + "sos.html"); await wait(1200);
    await shot(p, "10-sos-glance-screen.png", { fullPage: true }); await p.close();
  });
  await step("bystander first aid", async () => {
    const p = await ctx.newPage(); await p.goto(B + "help.html?id=demo#rr1&b=O%2B&c=asthma&l=en"); await wait(1200);
    await shot(p, "11-bystander-first-aid-start.png");
    // Safe → not responding → on to the breathing and helmet questions, then the CPR coach if reached.
    await p.locator("#yes").click().catch(() => {}); await wait(400);
    await p.locator("#no").click().catch(() => {}); await wait(400);
    for (let k = 0; k < 4; k++) {
      if (await p.locator("#cprGo").isVisible().catch(() => false)) break;
      const nx = p.locator("button[data-to]").first();
      if (await nx.isVisible().catch(() => false)) await nx.click(); else await p.locator("#no").click().catch(() => {});
      await wait(400);
    }
    await shot(p, "12-bystander-first-aid-steps.png");
    if (await p.locator("#cprGo").isVisible().catch(() => false)) { await p.locator("#cprGo").click(); await wait(2500); await shot(p, "13-bystander-cpr-coach.png"); }
    await p.selectOption("#lang", "ta").catch(() => {}); await wait(600);
    await shot(p, "14-bystander-tamil.png", { fullPage: true }); await p.close();
  });
  await step("depth-sensor pothole measurement (simulated scan)", async () => {
    const p = await ctx.newPage(); await p.goto(B + "scan.html"); await wait(1200);
    await p.locator("#dsSim").click(); await wait(2500);
    await shot(card(p, "#dsSim"), "15-depth-sensor-measurement.png"); await p.close();
  });
  await step("road authority desk", async () => {
    const p = await ctx.newPage(); await p.setViewportSize(DESK); await p.goto(B + "authority.html"); await wait(1000);
    await p.locator("#demo summary").click().catch(() => {}); await wait(300);   // the demo buttons sit in a closed section
    await p.locator("#dSeed").click({ timeout: 5000 }).catch(() => {}); await p.waitForSelector("#toast:not([hidden])", { timeout: 15000 }).catch(() => {}); await wait(1500);
    await p.locator("#demo summary").click().catch(() => {}); await wait(300);
    await shot(p, "16-road-authority-desk.png");
    // Riders confirm the sample rough patch too, so it appears in the navigation feeds as a line.
    await p.locator("tr.item", { hasText: "Rough patch" }).first().click().catch(() => {}); await wait(300);
    await p.locator("#demo summary").click().catch(() => {}); await wait(300);
    await p.locator("#dHit").click({ timeout: 5000 }).catch(() => {}); await wait(1200); await p.close();
  });
  await step("navigation-app add-on", async () => {
    const p = await ctx.newPage(); await p.addInitScript(() => localStorage.setItem("rrNavDemo", "1"));
    await p.setViewportSize(DESK); await p.goto(B + "nav.html"); await wait(1500);
    await shot(p, "19-navigation-addon.png", { fullPage: true }); await p.close();
  });

  await step("SideSight truck cab display", async () => {
    const p = await ctx.newPage(); await p.setViewportSize(DESK);
    await p.goto(B + "truck.html?scenario=left_filter_turn&seed=101&autoplay=1"); await wait(8500);
    await shot(p.locator("#cv"), "26-sidesight-3d-view.png");
    await shot(p, "23-sidesight-truck-cab.png", { fullPage: true });
    await p.goto(B + "truck.html?scenario=no_beacon_left&seed=101&autoplay=1"); await wait(9000);
    await shot(p, "24-sidesight-no-unit-rider.png", { fullPage: true }); await p.close();
  });
  await step("SideSight rider warning", async () => {
    const p = await ctx.newPage(); await p.goto(B); await wait(800);
    await p.evaluate(() => onUnitMessage("B,L,2")); await wait(300);
    await shot(card(p, "#bsBanner"), "25-sidesight-rider-banner.png"); await p.close();
  });

  await step("judge demo: rider app and hospital desk side by side", async () => {
    const p = await ctx.newPage(); await p.setViewportSize(DESK); await p.goto(B + "demo.html"); await wait(2000);
    await shot(p, "27-judge-demo.png", { fullPage: true }); await p.close();
  });
  // The two judge demo controls. The crash record first shows the rider's last SOS (from the crash countdown step
  // above), read from the hospital desk's own feed; then "Phone dies after impact" raises the server's own alert.
  await step("judge demo: crash record (what the hospital receives)", async () => {
    const p = await ctx.newPage(); await p.setViewportSize(DESK); await p.goto(B + "demo.html"); await wait(2000);
    await p.click("#recBtn"); await p.waitForSelector("#recBody dl", { timeout: 5000 }); await wait(600);
    await shot(p.locator("#crashRecord"), "28-crash-record.png");
    await p.click("#dieBtn");
    await p.waitForFunction(() => /received alert/.test(document.getElementById("dieLive").textContent), null, { timeout: 30000 });
    await wait(1200);
    await p.evaluate(() => {   // the desk frame scrolled down (never sideways) to the server-raised alert's row
      const w = document.getElementById("hospFrame").contentWindow, r = [...w.document.querySelectorAll("#rows tr")].find(t => /phone went silent after impact/.test(t.textContent));
      if (r) w.scrollTo(0, r.getBoundingClientRect().top + w.scrollY - 70);
    });
    await p.evaluate(() => {   // page at the top (both frames in view), the guide scrolled to the live status line
      window.scrollTo(0, 0); const g = document.querySelector(".guide"), l = document.getElementById("dieLive");
      g.scrollTop += Math.max(0, l.getBoundingClientRect().bottom - g.getBoundingClientRect().bottom + 16);
    });
    await shot(p, "29-phone-silent-alert.png");
    // the same alert on a full-width desk and at phone width: where to search (lib/lastseen.js)
    const d = await ctx.newPage(); await d.setViewportSize(DESK); await d.goto(B + "hospital.html"); await wait(1200);
    await d.evaluate(() => [...document.querySelectorAll("#rows tr[id]")].find(t => /phone went silent after impact/.test(t.textContent)).querySelector("[data-toggle]").click());
    await d.waitForSelector("[data-search]", { timeout: 5000 }); await d.locator("[data-search]").scrollIntoViewIfNeeded(); await wait(300);
    await shot(d.locator(".atmist").first(), "30a-search-stretch.png");
    await d.setViewportSize({ width: 390, height: 844 }); await wait(400); await shot(d.locator("[data-search]"), "30b-search-stretch-phone.png"); await d.close();
    await p.frameLocator("#riderFrame").locator("#deadRevive").click().catch(() => {}); await p.close();
  });

  // Bystander report page with the helmet question answered (not sent: a picture of the form only).
  await step("bystander report: helmet question", async () => {
    const p = await ctx.newPage(); await p.goto(B + "report.html"); await wait(1200);
    await p.locator('.choice[data-q="helmet"] button[data-v="false"]').click(); await wait(200);
    await shot(p, "31-report-helmet-question.png", { fullPage: true }); await p.close();
  });

  // Nearby helper: a SIMULATED helper (labelled so on the screen) about 1 km from an SOS, after tapping I'm going.
  await step("nearby helper (simulated)", async () => {
    const p = await ctx.newPage(); await p.goto(B + "index.html"); await wait(800);
    const P = { lat: 20.2961, lon: 85.8245 };
    const h = await p.evaluate(at => fetch("api/helpers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...at, trained: true, simulated: true }) }).then(r => r.json()), P);
    await p.evaluate(h => localStorage.setItem("rrSimHelpers", JSON.stringify([{ id: h.id, key: h.key, expiresAt: h.expiresAt }])), h);
    await p.evaluate(at => fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: at.lat + 1100 / 110574, lon: at.lon, severity: "critical", t: Date.now() }) }), P);
    await p.goto(B + "helper.html?sim=1"); await p.waitForSelector(".notice [data-go]", { timeout: 10000 });
    await p.locator(".notice [data-go]").first().click();
    await p.waitForSelector('.notice a[href^="https://www.google.com/maps/dir/"]', { timeout: 8000 }); await wait(500);
    await p.addStyleTag({ content: "header{position:static!important}" });   // a sticky header would show mid-picture in a full-page shot
    await shot(p, "32-nearby-helper.png", { fullPage: true }); await p.close();
  });

  // Hospital choice explained: an SOS beside Capital Hospital (dated caveat: its trauma centre not open, news report of
  // 30 Oct 2025) lists the nearer hospitals passed over and why; the destination's desk then marks CT unavailable and
  // the alert moves to the next capable hospital. Desk row on a laptop-sized screen.
  await step("hospital skipped and re-routed (desk)", async () => {
    const p = await ctx.newPage(); await p.setViewportSize(DESK); await p.goto(B + "hospital.html"); await wait(800);
    await p.selectOption("#hosp", "");   // all hospitals: an earlier step saved one desk's choice
    await p.addStyleTag({ content: "header{position:static!important}" });   // the sticky header would cover the row
    const inc = await p.evaluate(() => fetch("api/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 20.2601, lon: 85.8228, severity: "critical", t: Date.now() }) }).then(r => r.json()).then(d => d.incident));
    const post = st => p.evaluate(([id, st]) => fetch(`api/hospitals/${id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(st) }), [inc.hospitalId, st]);
    await post({ mode: "accepting", unavailable: ["ct"], by: "ED desk" }); await wait(1200);
    await p.waitForSelector(`#r${inc.id} [data-route]`, { timeout: 10000 });
    const row = p.locator(`#r${inc.id}`); await row.scrollIntoViewIfNeeded();
    await shot(row, "33-hospital-skipped.png");
    await post({ mode: "accepting" }); await p.close();
  });

  // 112 fallback with no data: the SOS went into an SMS, and the result offers Call 112, a location SMS to 112 and to the
  // emergency contact (a sample number, set only for this picture), and the script to read out. Nothing is dialled.
  await step("112 fallback on the no-data SOS result", async () => {
    const p = await ctx.newPage(); await p.goto(B); await wait(500);
    const saved = await p.evaluate(() => { const old = localStorage.ghcProfile || null; localStorage.ghcProfile = JSON.stringify({ ...JSON.parse(old || "{}"), blood: "B+", contact: "+91 90000 00000" }); return old; });
    await p.reload(); await wait(800);
    await p.check("#offline"); await p.locator('button[data-trace="crash"]').click();
    await p.waitForSelector("#overlay.on", { timeout: 15000 }); await p.locator("#nowBtn").click();
    await p.waitForSelector("#fb112", { timeout: 8000 }); await p.locator("#result").scrollIntoViewIfNeeded(); await wait(400);
    await shot(p.locator("#result"), "34-call-112.png");
    await p.evaluate(old => { localStorage.ghcQueue = "[]"; if (old) localStorage.ghcProfile = old; else localStorage.removeItem("ghcProfile"); }, saved);
    await p.close();
  });

  // Assisted carry-out over Bluetooth. navigator.bluetooth is a STUB here (no unit, no radio): a device named
  // "SIMULATED stub" serves the code the firmware would, so the page's own read, decode, keep and upload code runs.
  await step("bluetooth carry-out (stubbed Web Bluetooth)", async () => {
    const p = await ctx.newPage(), epoch = Math.round(Date.now() / 1000) - 6 * 60;
    await p.addInitScript(code => {
      const value = new DataView(new TextEncoder().encode(code).buffer);
      const dev = { name: "FallGuard-Unit (SIMULATED stub)", gatt: { connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => ({ readValue: async () => value }) }) }), disconnect() {} } };
      Object.defineProperty(Navigator.prototype, "bluetooth", { configurable: true, get: () => ({ requestDevice: async () => dev }) });
    }, `GHC1|20.29610,85.82450|${epoch}|S|-|unit-001 https://maps.google.com/?q=20.29610,85.82450`);
    await p.goto(B + "report.html"); await wait(1000);
    await p.locator("#bleBtn").click(); await p.waitForSelector("#bleList .rec", { timeout: 5000 });
    await p.waitForFunction(() => /Sent|Already/.test(document.getElementById("bleList").innerText), null, { timeout: 8000 }).catch(() => {});
    await wait(500); await p.locator("#bleCard").scrollIntoViewIfNeeded();
    await shot(p.locator("#bleCard"), "35-bluetooth-carryout.png"); await p.close();
  });

  // Pre-crash approach warning. The crash unit's scanning firmware is not written, so the test sends the page the line
  // the unit would send ("A,B,2,23,T": a truck closing behind, 2.3 s to closest approach). lib/approach.js makes the words.
  await step("pre-crash approach warning (simulated unit line)", async () => {
    const p = await ctx.newPage(); await p.goto(B); await wait(800);
    await p.evaluate(() => { window.speechSynthesis && (window.speechSynthesis.speak = () => {}); onUnitMessage("A,B,2,23,T"); });
    await wait(300); await shot(p, "37-approach-warning.png"); await p.close();
  });

  // Voice cancel in the countdown. SpeechRecognition is a STUB here (no microphone in CI): the test hands the page's
  // own handler the words a recogniser would return, so lib/voicecancel.js and the page logic run; real speech does not.
  await step("voice cancel in the countdown (stubbed speech recognition)", async () => {
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      class StubRec { start() { window.__rec = this; } stop() {} abort() {} }
      window.SpeechRecognition = StubRec;
      window.__say = text => { const alt = [{ transcript: text }]; alt.isFinal = true; window.__rec && window.__rec.onresult({ resultIndex: 0, results: [alt] }); };
    });
    await p.goto(B); await wait(500);
    const saved = await p.evaluate(() => { const old = localStorage.ghcProfile || null; localStorage.ghcProfile = JSON.stringify({ ...JSON.parse(old || "{}"), voiceCancel: true }); return old; });
    await p.reload(); await wait(800);
    await p.locator('button[data-trace="crash"]').click(); await p.waitForSelector("#overlay.on", { timeout: 15000 });
    for (let k = 0; k < 12; k++) {   // the page ignores what it hears while it speaks its own prompt, so try until it counts
      await p.evaluate(() => window.__say("I'm OK"));
      if (/once more/.test(await p.locator("#vcNote").innerText())) break;
      await wait(1000);
    }
    await wait(300); await shot(p.locator("#overlay"), "36-voice-cancel.png");
    for (let k = 0; k < 12 && await p.locator("#overlay.on").count(); k++) { await wait(1100); await p.evaluate(() => window.__say("I'm OK")); }
    await p.evaluate(old => { if (old) localStorage.ghcProfile = old; else localStorage.removeItem("ghcProfile"); }, saved);
    await p.close();
  });

  // Phone bench mode (indoor test): pretend 40 km/h, then replay a shake and a still phone as motion events,
  // so the real detector path runs without a ride. Last, because its TEST alert would show on the desk.
  await step("phone bench mode", async () => {
    const p = await ctx.newPage(); await p.goto(B); await wait(800);
    await p.check("#benchMode"); await wait(300);
    await shot(card(p, "#benchMode"), "21-bench-mode.png");
    await p.locator("#startBtn").click(); await wait(500);
    await p.evaluate(async () => {
      const fire = (x, y, z) => { const e = new Event("devicemotion"); e.accelerationIncludingGravity = { x, y, z }; window.dispatchEvent(e); };
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 125; i++) { fire(0.2, 9.8, 0.3); await sleep(20); }
      for (let i = 0; i < 20; i++) { fire(25 * Math.sin(i), 9.8 + 40 * Math.cos(i), 12); await sleep(20); }
      for (let i = 0; i < 200; i++) { fire(0.1, 0.2, 9.8); await sleep(20); }
    });
    await p.waitForSelector("#overlay.on", { timeout: 8000 }); await wait(800);
    await shot(p, "22-bench-mode-countdown.png");
    await p.locator("#okBtn").click().catch(() => {}); await p.close();
  });

  // "How well it works": the results page, top of the page and the hard-cases table (laptop-sized screen).
  await step("results page", async () => {
    const p = await ctx.newPage(); await p.setViewportSize(DESK); await p.goto(B + "results.html");
    await p.waitForSelector("#out[data-ready]", { timeout: 8000 }); await wait(400);
    await shot(p, "results-page.png");
    await shot(p.locator("#stress"), "results-page-2.png"); await p.close();
  });

  await b.close(); srv.close();
  // SCREENS_LOG=1 also prints each picture as base64 between markers, for places where CI artifacts cannot be
  // downloaded but the job log can: rebuild with  grep '^@@' log | node tools/screenshots.js --from-log outDir
  if (process.env.SCREENS_LOG) for (const f of fs.readdirSync(OUT).filter(f => f.endsWith(".png")).sort()) {
    const b64 = fs.readFileSync(path.join(OUT, f)).toString("base64");
    for (let i = 0; i < b64.length; i += 6000) console.log(`@@${f}@@${b64.slice(i, i + 6000)}`);
  }
  console.log(`${n} screenshots in ${OUT}${failed ? `, ${failed} steps failed` : ""}`);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
