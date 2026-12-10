// Builds pitch/RakshaRide-pitch.mp4: slides + live app recordings + narration + burned-in captions.
// Needs: the server running (PORT, default 8099), Playwright + Chromium, ffmpeg, and Piper TTS
// (pip install piper-tts) with a voice model path in PIPER_VOICE.
//   PORT=8099 node server/server.js &   PIPER_VOICE=/path/en_GB-alba-medium.onnx node tools/make-pitch-video.js
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");

const ROOT = path.resolve(__dirname, ".."), BASE = `http://127.0.0.1:${process.env.PORT || 8099}`;
const WORK = process.env.WORK || path.join(require("os").tmpdir(), "raksharide-video");
const VOICE = process.env.PIPER_VOICE;
const W = 1920, H = 1080;
fs.mkdirSync(WORK, { recursive: true });

// Each segment: narration + either a slide or an app recording script.
const SEGMENTS = [
  { slide: 1, say: "This is RakshaRide. Ride, and if you fall, help finds you." },
  { slide: 2, say: "In 2024, India lost one lakh seventy-seven thousand people on its roads. Almost half were on two-wheelers, and most died in rural areas. In Odisha, about eighteen people die on the road every single day, and the number is rising." },
  { slide: 3, say: "Many victims don't die on impact. They die waiting. In one highway drill, a 112 control room took thirty-seven minutes just to locate the caller. Three in four bystanders hesitate to help, because they fear the police and the hospital." },
  { slide: 4, say: "RakshaRide closes the golden hour with one chain of four links. Detect the crash. Alert, even without a data signal. Route the victim to the right trauma bed. And turn every crash into prevention. Plus, a one-tap page for bystanders, because most victims never installed anything." },
  { slide: 5, say: "Here it is, working today." },
  { app: "rider", say: "The rider's phone runs a two-stage crash detector. A pothole hit is rejected, because the bike stays upright. A real fall at speed starts a twenty-second, I'm OK, countdown. If nobody cancels, the alert goes out, with an SMS fallback when there's no data." },
  { app: "hospital", say: "The nearest trauma-capable hospital, not just the nearest hospital, is pre-alerted with the patient's blood group, the ambulance E.T.A., and a golden-hour clock. The family gets a live tracking link. No app, no login." },
  { app: "bystander", say: "Most victims won't have our app. So anyone at the scene can open a one-tap page. No app, no login, no name. Location, injuries and a photo go straight to the hospital, with a short code to read out to 112, and a reminder that the law protects them, and the Rahveer scheme rewards them." },
  { app: "scan", say: "Every crash, near-miss and road hazard feeds a risk map. The road scanner puts a true-scale grid on the camera view, and measures a pothole's size and depth on the phone. Riders hear a speed warning before blackspots, and road authorities get an iRAD-ready export." },
  { slide: 6, say: "We don't replace the system. We connect it: 112 and 108, the cashless treatment scheme, the Good Samaritan law, and the iRAD data that IIT Madras already designed. It works offline, and costs nothing per rider." },
  { slide: 7, say: "Eighteen automated tests, including three hundred randomised sensor traces, with zero mix-ups between crashes, potholes, dropped phones and hard braking. What's not proven yet: real falls and real roads. That is exactly what a pilot measures." },
  { slide: 8, say: "Our ask: a ninety-day pilot on NH-16 between Cuttack and Khordha, with one trauma centre, measuring time from crash to hospital alert. RakshaRide. Because the golden hour should not be spent searching." },
];

function tts(text, out) {
  if (!VOICE) throw new Error("Set PIPER_VOICE to a Piper .onnx voice");
  execFileSync("python3", ["-m", "piper", "-m", VOICE, "-f", out, "--length_scale", "1.05", "--sentence_silence", "0.25"], { input: text });
  return +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString();
}

async function recordApp(kind, seconds, out) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, recordVideo: { dir: WORK, size: { width: W, height: H } },
    geolocation: { latitude: 20.2997, longitude: 85.8626, accuracy: 9 }, permissions: ["geolocation"],
  });
  // Lay pages out as if 1440 px wide, then zoom to fill the 1920 x 1080 frame.
  await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.zoom = "1.3333"; }));
  const p = await ctx.newPage(), t0 = Date.now(), wait = ms => p.waitForTimeout(ms);
  const smooth = y => p.evaluate(y => window.scrollTo({ top: y, behavior: "smooth" }), y);
  if (kind === "rider") {
    await p.goto(BASE + "/"); await p.evaluate(() => localStorage.clear());
    await p.goto(BASE + "/"); await p.fill("#p_name", "Ravi Kumar"); await p.fill("#p_age", "24"); await p.selectOption("#p_blood", "B+"); await p.fill("#p_contact", "9000000000");
    await p.click("#saveProfile"); await wait(300); await smooth(0); await wait(900);
    await p.click("[data-trace=pothole]"); await wait(5200);
    await p.click("[data-trace=crash]"); await p.waitForSelector("#overlay.on", { timeout: 20000 }); await wait(4500);
    await p.click("#nowBtn"); await p.waitForSelector("#result:not([hidden])"); await wait(500);
    await p.evaluate(() => document.getElementById("result").scrollIntoView({ behavior: "smooth", block: "center" }));
  } else if (kind === "hospital") {
    await p.goto(BASE + "/hospital.html"); await wait(2500);
    await p.click("[data-act=ack] >> nth=0").catch(() => {}); await wait(3000);
    const tok = await p.evaluate(async () => (await (await fetch("/api/incidents")).json()).incidents[0].token);
    await p.goto(`${BASE}/track.html?t=${tok}`);
  } else if (kind === "bystander") {
    // phone-sized page inside a framed stage (same origin, so the frame inherits the geolocation permission)
    await p.goto(BASE + "/app.css");
    await p.setContent(`<html><body style="margin:0;background:#f3efe6;display:flex;align-items:center;justify-content:center;gap:70px;height:100vh;font-family:sans-serif">
      <iframe id="f" src="${BASE}/report.html" allow="geolocation" style="width:390px;height:760px;border:10px solid #121212;border-radius:34px;background:#fff;box-shadow:16px 16px 0 rgba(18,18,18,.15)"></iframe>
      <div style="max-width:520px"><div style="font:700 18px monospace;letter-spacing:.18em;color:#b23500">ANYONE AT THE SCENE</div>
      <div style="font:800 64px/1 sans-serif;letter-spacing:-.03em;margin:14px 0">No app.<br>No login.<br>No name.</div>
      <div style="font:500 22px/1.4 sans-serif;color:#4a4740">QR on highway signs, toll plazas and dhabas opens this page.</div></div></body></html>`);
    const f = p.frameLocator("#f"); await wait(2000);
    await f.locator("[data-q=injured] [data-v='2']").click(); await wait(900);
    await f.locator("[data-q=conscious] [data-v='false']").click(); await wait(900);
    await f.locator("[data-q=bleeding] [data-v='true']").click(); await wait(1200);
    await f.locator("#send").click(); await wait(2500);
  } else if (kind === "scan") {
    await p.goto(BASE + "/scan.html"); await wait(1200);
    await p.click("[data-scene=nh16]"); await p.waitForSelector("#out:not([hidden])", { timeout: 20000 }); await wait(2500);
    await smooth(900); await wait(2500);
    await p.goto(BASE + "/map.html"); await wait(1500);
  }
  const left = seconds * 1000 - (Date.now() - t0);
  if (left > 0) await wait(left);
  const v = p.video(); await ctx.close(); await browser.close();
  fs.renameSync(await v.path(), out);
}

function srtTime(s) { const ms = Math.round(s * 1000), h = Math.floor(ms / 3600e3), m = Math.floor(ms / 60e3) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; }
// Split narration into caption chunks of ~9 words, timed in proportion to length.
function captions(text, start, dur) {
  const words = text.split(/\s+/), chunks = [];
  for (let i = 0; i < words.length; i += 9) chunks.push(words.slice(i, i + 9).join(" "));
  const total = chunks.reduce((a, c) => a + c.length, 0); let t = start; const out = [];
  for (const c of chunks) { const d = dur * c.length / total; out.push([t, t + d, c]); t += d; }
  return out;
}

(async () => {
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: W, height: H } });
  const parts = [], subs = []; let clock = 0;
  for (const [i, seg] of SEGMENTS.entries()) {
    const wav = path.join(WORK, `n${i}.wav`), dur = tts(seg.say, wav) + 0.6, vid = path.join(WORK, `v${i}.mp4`);
    if (seg.slide) {
      const png = path.join(WORK, `s${i}.png`);
      await page.goto(`file://${ROOT}/pitch/deck.html?s=${seg.slide}`); await page.waitForTimeout(250); await page.screenshot({ path: png });
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-loop", "1", "-t", String(dur), "-i", png, "-i", wav, "-af", "apad", "-t", String(dur),
        "-vf", `scale=${W}:${H},zoompan=z='min(1+0.0004*on,1.04)':d=1:s=${W}x${H}:fps=30`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-ar", "44100", vid]);
    } else {
      const raw = path.join(WORK, `r${i}.webm`); await recordApp(seg.app, dur + 0.5, raw);
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", raw, "-i", wav, "-af", "apad", "-t", String(dur),
        "-vf", `scale=${W}:${H},fps=30`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "44100", vid]);
    }
    subs.push(...captions(seg.say, clock + 0.1, dur - 0.6)); clock += dur; parts.push(vid);
    console.log(`segment ${i + 1}/${SEGMENTS.length}: ${seg.slide ? "slide " + seg.slide : seg.app} ${dur.toFixed(1)} s`);
  }
  await browser.close();
  const list = path.join(WORK, "list.txt"); fs.writeFileSync(list, parts.map(p => `file '${p}'`).join("\n"));
  const srt = path.join(ROOT, "pitch", "RakshaRide-pitch.srt");
  fs.writeFileSync(srt, subs.map(([a, b, t], k) => `${k + 1}\n${srtTime(a)} --> ${srtTime(b)}\n${t}\n`).join("\n"));
  const joined = path.join(WORK, "joined.mp4");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined]);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", joined,
    "-vf", `subtitles=${srt}:force_style='FontName=Inter,FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&HC0121212,BorderStyle=4,Outline=0,Shadow=0,MarginV=14,Alignment=2'`,
    "-c:v", "libx264", "-crf", "23", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", path.join(ROOT, "pitch", "RakshaRide-pitch.mp4")]);
  console.log(`done: pitch/RakshaRide-pitch.mp4 (${clock.toFixed(0)} s)`);
})().catch(e => { console.error(e); process.exit(1); });
