import sys, re, ast
src = open("make_video.py").read()
S = ast.literal_eval(src[src.index("S = [") + 4: src.index("\n]\n", src.index("S = [")) + 2])
CLIP = [(0, 3.5, "3D visualisation, simulated: riding at 40 km/h, crash detection armed."),
        (3.5, 7.5, "Before the crash: unit-to-unit beacons over ESP-NOW show a truck closing from behind. The rider is warned in time and keeps left. (Only vehicles with a RakshaRide unit.)"),
        (7.5, 10, "Some falls still happen: the bike slides out on gravel."),
        (10, 14, "The lean route confirms the crash in about 3 seconds."),
        (14, 19.6, "20-second countdown: siren, vibration, spoken prompt. Tap or say \"I'm OK\" twice to cancel. No answer, so the SOS goes out."),
        (19.6, 26, "SOS sent: the nearest trauma hospital accepts, the handover and before-arrival list are ready, family gets a live link, and a simulated 108 unit is routed."),
        (26, 30, "For the road authority: a pothole scan gives its size and fill volume, about 11 litres and 29 kg of cold mix here (demo data).")]
ts = lambda x: "%02d:%02d:%02d,%03d" % (x // 3600, x % 3600 // 60, x % 60, round(x * 1000) % 1000)
out, t, n = [], 0.0, 1
for img, label, head, body, sec, kind in S:
    if kind == "clip":
        for a, b, txt in CLIP: out.append(f"{n}\n{ts(t + a)} --> {ts(t + b)}\n{txt}\n"); n += 1
    else:
        out.append(f"{n}\n{ts(t)} --> {ts(t + sec)}\n{head.replace(chr(10), ' ')}\n{body.replace(chr(10), ' ')}\n"); n += 1
    t += sec
open(sys.argv[1], "w").write("\n".join(out)); print("srt", t, "s")
