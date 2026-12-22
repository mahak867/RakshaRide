import sys, re, numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
model, voices, script, out = sys.argv[1:5]
voice = sys.argv[5] if len(sys.argv) > 5 else "af_heart"
k = Kokoro(model, voices)
rows = []
for line in open(script, encoding="utf8"):
    m = re.match(r"\|\s*(\d+):(\d+)[–-](\d+):(\d+)\s*\|[^|]*\|\s*(.+?)\s*\|\s*$", line)
    if m:
        a = int(m[1])*60+int(m[2]); b = int(m[3])*60+int(m[4]); rows.append((a, b, m[5]))
SR = 24000; total = np.zeros(int(120*SR), dtype=np.float32)
for a, b, text in rows:
    text = text.replace('"', '')
    slot = b - a - 0.35
    speed = 1.0
    for _ in range(6):
        y, sr = k.create(text, voice=voice, speed=speed, lang="en-us")
        dur = len(y)/sr
        if dur <= slot or speed >= 1.35: break
        speed = min(1.35, speed * dur/slot * 1.02)
    start = int((a + 0.2)*SR); y = y[: max(0, len(total)-start)]
    total[start:start+len(y)] += y
    print(f"{a:>3}-{b:<3} speed {speed:.2f} dur {dur:.2f}/{b-a}s  {text[:50]}", flush=True)
sf.write(out, total, SR)
