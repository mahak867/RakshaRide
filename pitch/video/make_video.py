import sys, os, subprocess, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scene3d
from PIL import Image, ImageDraw, ImageFont

# Rebuild: python3 pitch/video/make_video.py out.mp4, with RR_SCREENS pointing at the live-demo screenshots (CI branch screens-main).
SRC = os.environ.get("RR_SCREENS", "screens")
OUT = sys.argv[1]
W, H, FPS = 1920, 1080, 25
FADE = 10  # frames
F = "/usr/share/fonts/opentype/inter/"
fx = lambda n, s: ImageFont.truetype(F + n, s)
MONO = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 22)
BG, INK, ORANGE, MUTED, DARK = (243, 239, 230), (18, 18, 18), (226, 74, 0), (74, 71, 64), (18, 18, 18)

# (image or None, label, headline, body, seconds, kind)
S = [
  (None, "ROAD SAFETY HACKATHON 2027 · THEME 03", "Fall Guard", "Ride. If you fall, help finds you.\nCrash detection, hospital handover and bystander help for two-wheeler riders.", 5, "dark"),
  (None, "THE PROBLEM", "A rider falls at night.\nNo one sees it.", "Riders don't only die on impact. They die waiting for help to find them.", 4, "dark"),
  (None, "3D", "", "", 30, "clip"),
  ("01-rider-app.png", "01 · THE RIDER'S PHONE", "Start a ride. Fall Guard watches for crashes.", "Detection arms above 15 km/h. A phone that falls from its holder can still start the countdown; the rider cancels it.", 4, "phone"),
  ("02-road-bump-detection.png", "02 · POTHOLE, NOT A CRASH", "A pothole hit is not a crash.", "It is logged as a road hazard for other riders to confirm. No SOS goes out.", 4, "phone"),
  ("03-crash-countdown.png", "03 · CRASH DETECTED", "A fall at speed starts a 20-second countdown.", "If the rider is fine, one tap cancels. If not, the alert goes out on its own.", 5, "phone"),
  ("29-phone-silent-alert.png", "03 · IF THE PHONE DIES", "The phone goes silent after the impact.", "It sent a record the moment it felt the hit. After 30 s of silence the server raises the alert itself.", 6, "wide"),
  ("04-sos-sent-hospitals-contacted.png", "04 · SOS SENT", "The nearest trauma hospital is asked first.", "Two backup hospitals are asked too. The first to accept takes the patient.", 5, "phone"),
  ("33-hospital-skipped.png", "04 · ROUTE", "A hospital with its CT or ICU down is skipped.", "The next trauma-capable hospital by road time is asked, and the reason is shown.", 6, "phone"),
  ("05-hospital-desk-requests.png", "05 · HOSPITAL DESK", "The hospital sees the alert live.", "Location, arrival time and a golden-hour clock, with Accept or Decline.", 5, "wide"),
  ("06-hospital-desk-atmist-blackbox.png", "05 · HANDOVER", "A full handover before the patient arrives.", "ATMIST summary, blood group, ETA, and the g-force and speed before the crash.", 5, "wide"),
  ("07-hospital-desk-accepted.png", "05 · ACCEPTED", "One tap to accept the patient.", "The rider, the family and the other hospitals are told at once.", 4, "wide"),
  ("08-family-tracking.png", "06 · FAMILY", "The family follows along.", "A live link shows time since the crash and which hospital accepted.", 4, "phone"),
  ("34-call-112.png", "07 · IF OUR SERVER IS DOWN", "One tap calls or texts 112.", "The text carries GPS and a code to read out to the operator.", 3, "phone"),
  ("35-bluetooth-carryout.png", "07 · NO SIGNAL AT ALL", "A passer-by reads the bike's crash unit.", "Over Bluetooth, from the report page; it uploads once their phone has signal. Shown with a simulated unit, not yet on hardware.", 5, "phone"),
  ("11-bystander-first-aid-start.png", "08 · BYSTANDER FIRST AID", "Anyone at the scene gets step-by-step help.", "No app and no name. Safety first, then first aid, with the rider's blood group on screen.", 5, "phone"),
  ("32-nearby-helper.png", "08 · NEARBY HELPERS", "Opted-in helpers near the crash are pinged.", "Anyone trained in first aid, or willing to stop, can opt in. Demo data.", 3, "phone"),
  (None, "ROAD SAFETY IMPACT · SIMULATED MODEL, NOT AN OUTCOME", "More critical riders reach\ntrauma care within the hour.", "NH-16 model: 39.6% to 72.1% within 60 min, about 34 min sooner. A 90-day pilot on NH-16 measures crash-to-alert and crash-to-hospital time.", 6, "dark"),
  (None, "WHERE IT FAILS", "Tested on recorded falls\nand short real rides.", "Public motorcycle falls: the bike unit catches 4 of 4 (its rule was built on them), the phone 0. E-scooter falls, 25 km/h assumed: unit 12 of 13 tip-overs, but 0 of 12 upright collisions. On our own rides, jolts up to 5.6 g raised no alarm, but only because there was no GPS speed: the app couldn't judge them.", 6, "dark"),
  (None, "TRY IT", "Fall Guard", "Live demo: mahak867.github.io/FallGuard\nCode: github.com/mahak867/FallGuard", 5, "dark"),
]

def wrap(d, text, font, width):
    lines = []
    for para in text.split("\n"):
        cur = ""
        for w in para.split():
            t = (cur + " " + w).strip()
            if d.textlength(t, font=font) <= width: cur = t
            else: lines.append(cur); cur = w
        lines.append(cur)
    return lines

def text_block(d, x, y, label, head, body, width, dark, big=False):
    fg = (243, 239, 230) if dark else INK
    sub = (190, 184, 172) if dark else MUTED
    d.text((x, y), label, font=MONO, fill=ORANGE); y += 56
    hf = fx("Inter-ExtraBold.otf", 120 if big else 62)
    for ln in wrap(d, head, hf, width):
        d.text((x, y), ln, font=hf, fill=fg); y += int(hf.size * 1.12)
    y += 26
    bf = fx("Inter-Medium.otf", 40 if big else 32)
    for ln in wrap(d, body, bf, width):
        d.text((x, y), ln, font=bf, fill=sub); y += int(bf.size * 1.4)

def hazard(d, y, h):
    d.rectangle((0, y, W, y + h), fill=(255, 196, 0))
    for x in range(-h, W + h, 44):
        d.polygon([(x, y + h), (x + 22, y + h), (x + 22 + h, y), (x + h, y)], fill=INK)

def base(i, seg):
    img, label, head, body, sec, kind = seg
    dark = kind == "dark"
    c = Image.new("RGB", (W, H), DARK if dark else BG); d = ImageDraw.Draw(c)
    if dark:
        text_block(d, 140, 300 if i else 320, label, head, body, 1500, True, big=True)
    else:
        text_block(d, 110, 230, label, head, body, 700, False)
        d.text((110, H - 90), "Fall Guard · live demo", font=MONO, fill=MUTED)
    hazard(d, H - 18, 18)
    return c

def prep(seg):
    img, kind = seg[0], seg[5]
    if not img: return None
    im = Image.open(os.path.join(SRC, img)).convert("RGB")
    if img[:2] in ("05", "07"): im = im.crop((340, 0, 2390, im.height))
    if img[:2] == "33": im = im.crop((1060, 0, 1600, im.height))
    if img[:2] == "06": im = im.crop((340, 1780, 2390, min(im.height, 6400)))
    if kind == "phone":
        vw, vh = 450, 930
    else:
        vw, vh = 1040, 900
    im = im.resize((vw, round(im.height * vw / im.width)), Image.LANCZOS)
    if kind == "wide" and im.height < vh: vh = im.height
    if img.startswith("14"): im = im.crop((0, 0, vw, min(im.height, vh * 2)))
    return im, vw, vh

def ease(a): a = min(max(a, 0.0), 1.0); return 0.5 - 0.5 * math.cos(math.pi * a)

def frame(b, p, t, sec, kind):
    c = b.copy()
    if not p: return c
    im, vw, vh = p
    x0 = 860 + (1000 - vw) // 2 if kind == "phone" else 820
    y0 = (H - 18 - vh) // 2
    travel = im.height - vh
    if travel > 0:
        a = min(max((t - 1.0) / max(sec - 2.0, 0.1), 0), 1)
        off = int(travel * (0.5 - 0.5 * math.cos(math.pi * a)))
    else: off = 0
    view = im.crop((0, off, vw, off + vh))
    bw = 14 if kind == "phone" else 6
    r = 40 if kind == "phone" else 6
    # Keyframes, eased: the screen slides in from the right (0 -> 0.6 s), then pushes in slowly for the rest of the scene.
    lay = Image.new("RGBA", (vw + 2 * bw, vh + 2 * bw), (0, 0, 0, 0))
    ImageDraw.Draw(lay).rounded_rectangle((0, 0, vw + 2 * bw - 1, vh + 2 * bw - 1), radius=r, fill=INK + (255,))
    lay.paste(view, (bw, bw))
    k_in = ease(t / 0.6)
    zoom = 1.0 + (0.07 if kind == "phone" else 0.0) * ease((t - 0.5) / 1.1)   # push in over ~1 s, then hold (holds compress well)
    zw, zh = round(lay.width * zoom), round(lay.height * zoom)
    if zoom != 1.0: lay = lay.resize((zw, zh), Image.BILINEAR)
    cx, cy = x0 + vw // 2 + int(140 * (1 - k_in)), y0 + vh // 2
    px, py = cx - zw // 2, max(4, min(H - 22 - zh, cy - zh // 2))
    c.paste(lay, (px, py), lay)
    return c

ff = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-shortest",
    "-c:v", "libx264", "-preset", os.environ.get("PRESET", "medium"), "-crf", os.environ.get("CRF", "25"), "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", OUT], stdin=subprocess.PIPE)
prev, total = None, 0
for i, seg in enumerate(S):
    sec, kind = seg[4], seg[5]
    if kind != "clip": b, p = base(i, seg), prep(seg)
    n = int(sec * FPS)
    for k in range(n):
        fr = scene3d.render(k / FPS) if kind == "clip" else frame(b, p, k / FPS, sec, kind)
        fade = FADE * 2 if kind == "clip" or S[i - 1][5] == "clip" else FADE   # longer, eased cross-fade into and out of the 3D
        if prev is not None and k < fade: fr = Image.blend(prev, fr, ease((k + 1) / fade))
        if i == len(S) - 1 and k >= n - FADE: fr = Image.blend(fr, Image.new("RGB", (W, H), DARK), (k - (n - FADE) + 1) / FADE)
        ff.stdin.write(fr.tobytes()); last = fr
    prev = last; total += sec
    print(f"{i+1}/{len(S)} {seg[1]} {sec}s", flush=True)
ff.stdin.close(); ff.wait()
print("total", total, "s")
