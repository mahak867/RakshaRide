// Builds pitch/RakshaRide-demo.mp4 (2 minutes or less, as the hackathon asks):
//   0:00–0:20  the problem, at a real blackspot (pitch/scene.html, OpenStreetMap)
//   0:20–1:30  the product working: rider crash, hospital desk, crash unit with a broken phone, bystander report
//   1:30–2:00  impact and what happens next
// Everything shown runs from this repository. Narration by Piper TTS, captions burned in (and saved as .srt).
// Needs: the server running (PORT, default 8099), Playwright + Chromium, ffmpeg, Piper TTS (pip install piper-tts)
// and a voice model in PIPER_VOICE.
//   PORT=8099 GHC_STORE=/tmp/s.json node server/server.js &
//   PORT=8099 PIPER_VOICE=/path/en_GB-alba-medium.onnx node tools/make-demo-video.js        (DRY=1: narration timing only)
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");

const ROOT = path.resolve(__dirname, ".."), BASE = `http://127.0.0.1:${process.env.PORT || 8099}`;
const WORK = process.env.WORK || path.join(require("os").tmpdir(), "raksharide-video");
const VOICE = process.env.PIPER_VOICE, LIMIT = 120;
const W = 1920, H = 1080;
fs.mkdirSync(WORK, { recursive: true });

const SEGMENTS = [
  { app: "scene", minDur: 17, say: "Eleven forty at night, on NH sixteen at Rasulgarh, a listed blackspot. A rider falls, and no one sees it. In one highway drill, one one two took thirty seven minutes just to find the caller. Riders don't only die on impact. They die waiting." },
  { app: "rider", minDur: 16, say: "RakshaRide runs on the rider's phone. A pothole hit is ignored. A real fall at speed starts a twenty second countdown. If the rider doesn't cancel, the alert goes out, as an SMS code when there's no data." },
  { app: "hospital", say: "The nearest hospital that can actually treat the patient is alerted, with blood group, arrival time, and a golden hour clock. The family gets a live tracking link." },
  { app: "unit", minDur: 31, say: "If the phone is smashed in the fall, a five hundred rupee unit on the bike takes over. It runs the same logic as our ESP32 firmware. It confirms the fall, gives the rider fifteen seconds to cancel, then sounds a siren and sends the SOS itself, straight to the hospital desk." },
  { app: "bystander", say: "And if the victim has no app at all, anyone at the scene can report in three taps. No app, no name. They get a code to read out to one one two." },
  { app: "map", say: "Every alert and near miss also feeds the blackspot map, and exports to Odisha's road safety dashboard. On simulated data, it caught two hundred out of two hundred crashes, with no false alarms." },
  { slide: 10, say: "Next, a ninety day pilot on NH sixteen, with one trauma centre and the one oh eight desk, measuring the time from crash to hospital. RakshaRide. Because the golden hour shouldn't be spent searching." },
];

function tts(text, out) {
  if (!VOICE) throw new Error("Set PIPER_VOICE to a Piper .onnx voice");
  execFileSync("python3", ["-m", "piper", "-m", VOICE, "-f", out, "--length_scale", "1.0", "--sentence_silence", "0.2"], { input: text, stdio: ["pipe", "ignore", "ignore"] });
  return +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString();
}

async function recordApp(kind, seconds, out) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, recordVideo: { dir: WORK, size: { width: W, height: H } },
    geolocation: { latitude: 20.2997, longitude: 85.8626, accuracy: 9 }, permissions: ["geolocation"],
  });
  // Single app pages: lay out as if 1440 px wide, then zoom to fill the 1920 x 1080 frame.
  if (["rider", "hospital", "map"].includes(kind))
    await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { if (window === window.top) document.documentElement.style.zoom = "1.3333"; }));
  const p = await ctx.newPage(), t0 = Date.now(), wait = ms => p.waitForTimeout(ms);
  const smooth = y => p.evaluate(y => window.scrollTo({ top: y, behavior: "smooth" }), y);
  // Pages hosted on the app's origin, so frames inherit the geolocation permission.
  const stage = async html => { await p.goto(BASE + "/app.css"); await p.setContent(`<html><body style="margin:0;background:#f3efe6;height:100vh;font-family:Inter,sans-serif">${html}</body></html>`); };
  const label = t => `<div style="font:700 17px monospace;letter-spacing:.16em;color:#b23500;text-transform:uppercase;margin:0 0 8px">${t}</div>`;

  if (kind === "scene") {
    await p.goto(`file://${ROOT}/pitch/scene.html`);
  } else if (kind === "rider") {
    await p.goto(BASE + "/"); await p.evaluate(() => localStorage.clear());
    await p.goto(BASE + "/"); await p.fill("#p_name", "Ravi Kumar"); await p.fill("#p_age", "24"); await p.selectOption("#p_blood", "B+"); await p.fill("#p_contact", "9000000000");
    await p.click("#saveProfile"); await wait(300);
    await p.evaluate(() => document.querySelector('[data-n="02"]').closest(".card").scrollIntoView({ behavior: "smooth", block: "start" })); await wait(900);
    await p.click("[data-trace=pothole]"); await wait(4200);
    await p.click("[data-trace=crash]"); await p.waitForSelector("#overlay.on", { timeout: 20000 }); await wait(3500);
    await p.click("#nowBtn"); await p.waitForSelector("#result:not([hidden])"); await wait(300);
    await p.evaluate(() => document.getElementById("result").scrollIntoView({ behavior: "smooth", block: "center" }));
  } else if (kind === "hospital") {
    await p.goto(BASE + "/hospital.html"); await wait(2200);
    await p.click("[data-act=ack] >> nth=0").catch(() => {}); await wait(2600);
    const tok = await p.evaluate(async () => (await (await fetch("/api/incidents")).json()).incidents[0].token);
    await p.goto(`${BASE}/track.html?t=${tok}`);
  } else if (kind === "unit") {
    await stage(`<div style="display:flex;gap:24px;padding:22px 24px;height:100vh;box-sizing:border-box">
      <div style="flex:1;display:flex;flex-direction:column">${label("Rider's phone · crash unit card · phone broken")}<iframe id="r" src="${BASE}/" allow="geolocation" style="flex:1;border:4px solid #121212;background:#fff"></iframe></div>
      <div style="flex:1;display:flex;flex-direction:column">${label("Hospital desk · live")}<iframe id="h" src="${BASE}/hospital.html" style="flex:1;border:4px solid #121212;background:#fff"></iframe></div></div>`);
    const r = p.frameLocator("#r"); await wait(1500);
    await p.frame({ url: /\/$/ }).evaluate(() => document.getElementById("unitCard").scrollIntoView({ block: "end" }));
    await r.locator("#simBtn").click(); await wait(2600);          // the phone tells the unit its speed and location
    await r.locator("#phoneBroken").check(); await wait(1200);     // then the phone goes silent
    await r.locator("[data-unit=crash]").click();
  } else if (kind === "bystander") {
    await stage(`<div style="display:flex;align-items:center;justify-content:center;gap:70px;height:100vh">
      <iframe id="f" src="${BASE}/report.html" allow="geolocation" style="width:390px;height:760px;border:10px solid #121212;border-radius:34px;background:#fff;box-shadow:16px 16px 0 rgba(18,18,18,.15)"></iframe>
      <div style="max-width:520px">${label("Anyone at the scene")}
      <div style="font:800 64px/1 Inter,sans-serif;letter-spacing:-.03em;margin:14px 0">No app.<br>No login.<br>No name.</div>
      <div style="font:500 22px/1.4 Inter,sans-serif;color:#4a4740">A QR code on the helmet, highway signs, toll plazas and dhabas opens this page.</div></div></div>`);
    const f = p.frameLocator("#f"); await wait(1500);
    await f.locator("[data-q=injured] [data-v='2']").click(); await wait(800);
    await f.locator("[data-q=conscious] [data-v='false']").click(); await wait(800);
    await f.locator("[data-q=bleeding] [data-v='true']").click(); await wait(1000);
    await f.locator("#send").click();
  } else if (kind === "map") {
    await p.goto(BASE + "/map.html"); await wait(6000);
    await p.goto(BASE + "/api/export/irad.csv").catch(() => {});
  }
  const left = seconds * 1000 - (Date.now() - t0);
  if (left > 0) await wait(left);
  const v = p.video(); await ctx.close(); await browser.close();
  fs.renameSync(await v.path(), out);
}

function srtTime(s) { const ms = Math.round(s * 1000), h = Math.floor(ms / 3600e3), m = Math.floor(ms / 60e3) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; }
// Caption chunks of about 8 words, timed in proportion to their length. Spoken spellings are shown as written.
const SHOW = [[/one one two/g, "112"], [/one oh eight/g, "108"], [/NH sixteen/g, "NH-16"], [/thirty seven/g, "37"], [/twenty second/g, "20-second"], [/fifteen/g, "15"],
  [/five hundred rupee/g, "₹500"], [/two hundred out of two hundred/g, "200 out of 200"], [/ninety day/g, "90-day"], [/Eleven forty/g, "11:40"], [/golden hour clock/g, "golden-hour clock"], [/near miss/g, "near-miss"]];
function captions(text, start, dur) {
  for (const [a, b] of SHOW) text = text.replace(a, b);
  const words = text.split(/\s+/), chunks = [];
  for (let i = 0; i < words.length; i += 8) chunks.push(words.slice(i, i + 8).join(" "));
  const total = chunks.reduce((a, c) => a + c.length, 0); let t = start; const out = [];
  for (const c of chunks) { const d = dur * c.length / total; out.push([t, t + d, c]); t += d; }
  return out;
}

(async () => {
  // 1. narration first, so the total can be checked against the 2-minute limit before recording
  const plan = SEGMENTS.map((seg, i) => { const wav = path.join(WORK, `n${i}.wav`), speech = tts(seg.say, wav); return { seg, wav, speech, dur: Math.max(speech + 0.5, seg.minDur || 0) }; });
  const total = plan.reduce((a, x) => a + x.dur, 0);
  plan.forEach((x, i) => console.log(`segment ${i + 1}: ${x.seg.slide ? "slide " + x.seg.slide : x.seg.app} speech ${x.speech.toFixed(1)} s, shown ${x.dur.toFixed(1)} s`));
  console.log(`total ${total.toFixed(1)} s (limit ${LIMIT} s)`);
  if (total > LIMIT) throw new Error("too long: shorten the narration");
  if (process.env.DRY) return;

  // 2. record each segment
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: W, height: H } });
  const parts = [], subs = []; let clock = 0;
  for (const [i, { seg, wav, speech, dur }] of plan.entries()) {
    const vid = path.join(WORK, `v${i}.mp4`);
    if (seg.slide) {
      const png = path.join(WORK, `s${i}.png`);
      await page.goto(`file://${ROOT}/pitch/deck.html?s=${seg.slide}`); await page.waitForTimeout(250); await page.screenshot({ path: png });
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-loop", "1", "-t", String(dur), "-i", png, "-i", wav, "-af", "apad", "-t", String(dur),
        "-vf", `scale=${W}:${H},zoompan=z='min(1+0.0004*on,1.04)':d=1:s=${W}x${H}:fps=30`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-ar", "44100", vid]);
    } else {
      const raw = path.join(WORK, `r${i}.webm`); await recordApp(seg.app, dur + 0.4, raw);
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", raw, "-i", wav, "-af", "apad", "-t", String(dur),
        "-vf", `scale=${W}:${H},fps=30`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "44100", vid]);
    }
    subs.push(...captions(seg.say, clock + 0.1, speech)); clock += dur; parts.push(vid);
    console.log(`recorded ${i + 1}/${plan.length}`);
  }
  await browser.close();
  const list = path.join(WORK, "list.txt"); fs.writeFileSync(list, parts.map(p => `file '${p}'`).join("\n"));
  const srt = path.join(ROOT, "pitch", "RakshaRide-demo.srt");
  fs.writeFileSync(srt, subs.map(([a, b, t], k) => `${k + 1}\n${srtTime(a)} --> ${srtTime(b)}\n${t}\n`).join("\n"));
  const joined = path.join(WORK, "joined.mp4");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined]);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", joined,
    "-vf", `subtitles=${srt}:force_style='FontName=Inter,FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&HC0121212,BorderStyle=4,Outline=0,Shadow=0,MarginV=14,Alignment=2'`,
    "-c:v", "libx264", "-crf", "23", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", path.join(ROOT, "pitch", "RakshaRide-demo.mp4")]);
  console.log(`done: pitch/RakshaRide-demo.mp4 (${clock.toFixed(0)} s)`);
})().catch(e => { console.error(e); process.exit(1); });
