"""Low-poly 3D visualisation of the RakshaRide crash chain, rendered in software (numpy + PIL, no GPU, no Blender).

render(t) -> PIL.Image (1920x1080) for 0 <= t < DUR. Used by make_video.py; run alone to write stills:
    python3 scene3d.py stills <dir>      # a few frames for checking
    python3 scene3d.py video <out.mp4>   # the sequence on its own

Everything here is a VISUALISATION, labelled so on every frame. The steps follow what the code does:
lean route (lib/detector.js: the phone turns ~60 deg from its riding attitude, then lies still), ~3.2 s to confirm
(results/results.json, simulated traces), the 20 s countdown with tap or voice "I'm OK" (public/index.html,
lib/voicecancel.js), the SOS to the nearest trauma-capable hospital by road time with 2 backups (lib/triage.js,
lib/requests.js), the ATMIST handover and before-arrival list (lib/handover.js), the live tracking link for family,
and the SIMULATED 108 unit (lib/ambulance.js). Places, names and times on screen are demo data.
"""
import math, sys, os, random
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1920, 1080
SS = 1.5                       # supersampling for the 3D layer
RW, RH = int(W * SS), int(H * SS)
DUR = 30.0
SHIFT = 4.0        # the pre-crash part comes first; scene time s = t - SHIFT
F = "/usr/share/fonts/opentype/inter/"
def fx(n, s): return ImageFont.truetype(F + n, s)
MONO = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 22)
MONO_S = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 18)
ORANGE, INK = (255, 82, 0), (18, 18, 18)

def ease(a): a = min(max(a, 0.0), 1.0); return 0.5 - 0.5 * math.cos(math.pi * a)
def lerp(a, b, u): return a + (b - a) * u
def v3(*a): return np.array(a, dtype=float)

# ---------------- geometry ----------------
def rot_x(a): c, s = math.cos(a), math.sin(a); return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
def rot_y(a): c, s = math.cos(a), math.sin(a); return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
def rot_z(a): c, s = math.cos(a), math.sin(a); return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])

class Face:
    __slots__ = ("v", "c", "emit", "bias", "cull")
    def __init__(self, v, c, emit=False, bias=0.0, cull=True): self.v, self.c, self.emit, self.bias, self.cull = v, c, emit, bias, cull

def box(c, s, col, emit=False, bias=0.0):
    cx, cy, cz = c; sx, sy, sz = s[0] / 2, s[1] / 2, s[2] / 2
    p = np.array([[cx + dx * sx, cy + dy * sy, cz + dz * sz] for dx in (-1, 1) for dy in (-1, 1) for dz in (-1, 1)])
    # vertex index = (dx>0)*4 + (dy>0)*2 + (dz>0); faces wound counter-clockwise seen from outside
    q = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return [Face(p[list(f)], col, emit, bias) for f in q]

def prism_x(c, r, w, n, col):   # a wheel: n-gon prism along x
    cx, cy, cz = c; out = []
    ring = [(cy + r * math.cos(2 * math.pi * k / n), cz + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    L = [v3(cx - w / 2, y, z) for y, z in ring]; R = [v3(cx + w / 2, y, z) for y, z in ring]
    out.append(Face(np.array(L[::-1]), col)); out.append(Face(np.array(R), col))
    for k in range(n):
        j = (k + 1) % n; out.append(Face(np.array([L[k], L[j], R[j], R[k]]), col))
    return out

def octa(c, r, col):
    cx, cy, cz = c; P = [v3(cx + r, cy, cz), v3(cx - r, cy, cz), v3(cx, cy + r, cz), v3(cx, cy - r * 0.6, cz), v3(cx, cy, cz + r), v3(cx, cy, cz - r)]
    tri = [(0, 2, 4), (4, 2, 1), (1, 2, 5), (5, 2, 0), (4, 3, 0), (1, 3, 4), (5, 3, 1), (0, 3, 5)]
    return [Face(np.array([P[a], P[b], P[d]]), col) for a, b, d in tri]

def xform(faces, R, t, pivot=None):
    pv = np.zeros(3) if pivot is None else pivot
    return [Face((f.v - pv) @ R.T + pv + t, f.c, f.emit, f.bias, f.cull) for f in faces]

# ---------------- world ----------------
CRASH_Z = 120.0
random.seed(7)
GROUND = []   # (verts, col) drawn in order, no depth sort (all flat, camera always above)
def gquad(x0, x1, z0, z1, col, y=0.0): GROUND.append((np.array([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], float), col))
for z in range(-60, 520, 40):
    gquad(-120, -9, z, z + 40, (58, 66, 44)); gquad(9, 120, z, z + 40, (58, 66, 44))
    gquad(-9, -7.5, z, z + 40, (96, 88, 74)); gquad(7.5, 9, z, z + 40, (96, 88, 74))
    gquad(-7.5, 7.5, z, z + 40, (56, 57, 62))
for z in range(-60, 520, 8):
    gquad(-0.12, 0.12, z, z + 4, (225, 222, 210)); gquad(-3.85, -3.7, z, z + 3, (190, 188, 180)); gquad(3.7, 3.85, z, z + 3, (190, 188, 180))
for z in range(-60, 520, 40):
    gquad(-7.3, -7.15, z, z + 40, (230, 200, 60)); gquad(7.15, 7.3, z, z + 40, (230, 200, 60))

PX, PZ = 4.6, CRASH_Z - 40   # a pothole on the rider's side, for the road-authority shot
PRX, PRZ = 0.24, 0.31        # half width / half length in m (48 x 62 cm)
def ellipse_pts(cx, cz, rx, rz, n=28, y=0.012): return np.array([[cx + rx * math.cos(2 * math.pi * k / n), y, cz + rz * math.sin(2 * math.pi * k / n)] for k in range(n)])
GROUND.append((ellipse_pts(PX, PZ, PRX * 1.12, PRZ * 1.12), (78, 74, 70)))
GROUND.append((ellipse_pts(PX, PZ, PRX, PRZ, y=0.014), (34, 33, 36)))
GROUND.append((ellipse_pts(PX + 0.03, PZ - 0.04, PRX * 0.55, PRZ * 0.55, y=0.016), (22, 22, 26)))
STATIC = []
PAL = [(200, 170, 140), (170, 150, 130), (215, 200, 170), (150, 160, 170), (190, 120, 90), (210, 190, 120), (160, 120, 110), (225, 215, 200)]
HOSP_Z = CRASH_Z + 230
for side in (-1, 1):
    z = -60
    while z < 520:
        w = random.uniform(8, 16); d = random.uniform(8, 14); h = random.uniform(4, 14)
        if side == 1 and abs(z - HOSP_Z) < 30: z += 30; continue
        x = side * (14 + d / 2 + random.uniform(0, 4))
        col = random.choice(PAL); STATIC += box((x, h / 2, z + w / 2), (d, h, w), col)
        if random.random() < 0.6:   # shop sign band
            STATIC += box((x - side * (d / 2 + 0.06), 3.2, z + w / 2), (0.1, 1.0, w * 0.8), random.choice([(220, 60, 50), (40, 110, 190), (250, 190, 40), (40, 150, 90)]), bias=-0.4)
        z += w + random.uniform(1, 5)
    for z in range(-50, 520, 30):   # street lights
        x = side * 9.6
        STATIC += box((x, 4, z), (0.18, 8, 0.18), (70, 72, 78))
        STATIC += box((x - side * 0.9, 8, z), (1.9, 0.15, 0.25), (70, 72, 78))
        STATIC += box((x - side * 1.7, 7.85, z), (0.5, 0.12, 0.35), (255, 236, 170), emit=True)
    for z in range(-40, 520, 23):   # trees
        x = side * random.uniform(10.5, 12.5)
        STATIC += box((x, 1.2, z), (0.35, 2.4, 0.35), (90, 64, 40)) + octa((x, 3.4, z), 1.8, (52, 96, 52))
# hospital
HX = 34
STATIC += box((HX, 9, HOSP_Z), (22, 18, 40), (236, 236, 232)) + box((HX - 11.1, 13, HOSP_Z), (0.2, 5, 5), (230, 40, 40), bias=-0.6)
STATIC += box((HX - 11.15, 13, HOSP_Z), (0.2, 1.5, 5), (255, 255, 255), bias=-0.9) + box((HX - 11.15, 13, HOSP_Z), (0.2, 5, 1.5), (255, 255, 255), bias=-0.9)
STATIC += box((HX - 13, 2, HOSP_Z - 12), (4, 4, 10), (210, 210, 205))

def bike_parts():
    P = []
    P += prism_x((0, 0.32, 0.68), 0.32, 0.12, 12, (28, 28, 30)) + prism_x((0, 0.32, -0.68), 0.32, 0.12, 12, (28, 28, 30))
    P += box((0, 0.62, 0.05), (0.26, 0.32, 1.05), (210, 60, 30)) + box((0, 0.86, 0.25), (0.34, 0.22, 0.45), (230, 80, 40))
    P += box((0, 0.86, -0.32), (0.3, 0.1, 0.6), (30, 30, 32)) + box((0, 1.05, 0.62), (0.75, 0.05, 0.05), (40, 40, 44))
    P += box((0, 0.88, 0.8), (0.16, 0.16, 0.08), (255, 250, 210), emit=True)
    P += box((0, 1.04, 0.56), (0.1, 0.16, 0.06), (20, 20, 24))   # the phone in its mount
    return P

def rider_parts():
    P = []
    P += box((0.14, 0.62, -0.05), (0.14, 0.14, 0.62), (40, 50, 80)) + box((-0.14, 0.62, -0.05), (0.14, 0.14, 0.62), (40, 50, 80))
    P += box((0, 1.25, -0.2), (0.42, 0.62, 0.26), (40, 90, 160))
    P += box((0.24, 1.25, 0.2), (0.1, 0.1, 0.62), (40, 90, 160)) + box((-0.24, 1.25, 0.2), (0.1, 0.1, 0.62), (40, 90, 160))
    P += box((0, 1.72, -0.1), (0.3, 0.3, 0.32), (245, 245, 245)) + box((0, 1.72, 0.07), (0.24, 0.12, 0.02), (30, 40, 60), bias=-0.2)
    return P
BIKE, RIDER = bike_parts(), rider_parts()

def truck_parts():
    return box((0, 1.6, 2.6), (2.4, 2.6, 1.8), (240, 160, 40)) + box((0, 2.0, -1.4), (2.5, 3.2, 6.2), (90, 120, 160)) + \
        [f for z in (2.4, -0.4, -3.4) for x in (-1.1, 1.1) for f in prism_x((x, 0.5, z), 0.5, 0.3, 10, (25, 25, 25))]
TRUCK = truck_parts()
def amb_parts(blink):
    P = box((0, 1.25, -0.4), (2.0, 2.1, 4.2), (246, 246, 246)) + box((0, 0.95, 2.1), (2.0, 1.4, 1.0), (246, 246, 246))
    P += box((0, 1.0, -0.4), (2.04, 0.3, 4.24), (210, 30, 30), bias=-0.3)
    P += box((-0.5, 2.38, 1.3), (0.4, 0.16, 0.3), (60, 120, 255) if blink else (40, 50, 90), emit=blink) + box((0.5, 2.38, 1.3), (0.4, 0.16, 0.3), (255, 40, 40) if not blink else (90, 40, 40), emit=not blink)
    P += box((0, 1.2, 2.62), (1.8, 0.6, 0.04), (120, 170, 210), bias=-0.2)
    P += [f for z in (1.5, -1.6) for x in (-0.95, 0.95) for f in prism_x((x, 0.4, z), 0.4, 0.25, 10, (25, 25, 25))]
    return P

# ---------------- animation ----------------
V = 11.1           # 40 km/h
T_LEAN = 6.0       # the slide starts (scene time)
BX = 5.4           # kerb-side lane after the rider keeps left (the 3D layer is mirrored, so +x shows on the left)
def lane(t): return 2.0 + (BX - 2.0) * ease((t - 0.6) / 1.6)
def bike_state(t):
    """bike position z, roll (rad), and rider transform."""
    if t < T_LEAN:
        return dict(z=CRASH_Z - V * (T_LEAN - t), x=lane(t), roll=0.08 * math.sin(t * 1.3), yaw=0.0, rider=None)
    u = t - T_LEAN
    a = 4.5                                     # sliding deceleration m/s^2
    ts = V / a
    d = V * min(u, ts) - 0.5 * a * min(u, ts) ** 2
    roll = -min(u / 0.7, 1.0) * 1.45
    yaw = min(u / ts, 1) * 0.5
    st = dict(z=CRASH_Z + d, x=BX + 0.35 * d * 0.12, roll=roll, yaw=yaw)
    # rider leaves the bike 0.4 s in and slides further, turning over once
    if u < 0.4: st["rider"] = None
    else:
        r = u - 0.4; ar = 3.6; tr = (V * 0.95) / ar
        dr = V * 0.95 * min(r, tr) - 0.5 * ar * min(r, tr) ** 2
        st["rider"] = dict(z=CRASH_Z + V * 0.4 - 0.5 * a * 0.16 + dr, x=BX + 1.2 * min(r / tr, 1), roll=-1.45 - 3.1 * ease(r / tr), yaw=0.8 * ease(r / tr))
    return st

def truck_z(t):   # rear truck: 75 km/h against the rider's 40, level with the rider at t = 3.4
    u = t - 3.4   # after passing it pulls away (and is gone before the fall)
    return bike_state(min(t, T_LEAN - 0.01))["z"] + (75 - 40) / 3.6 * u + (10 * u * u if u > 0 else 0)

def amb_z(t):  # the simulated 108 comes from the hospital end, 16 -> 22 s
    u = ease((t - 15.6) / 5.4); return lerp(HOSP_Z - 10, CRASH_Z + 22, u)

def dyn_faces(t):
    st = bike_state(t); out = []
    R = rot_y(st["yaw"]) @ rot_z(st["roll"])
    pos = v3(st["x"], 0.18 * abs(math.sin(st["roll"])), st["z"])
    out += xform(BIKE, R, pos)
    if st["rider"] is None: out += xform(RIDER, R, pos)
    else:
        r = st["rider"]; Rr = rot_y(r["yaw"]) @ rot_z(r["roll"]) @ rot_x(-0.25)
        out += xform(RIDER, Rr, v3(r["x"], 0.25, r["z"]), pivot=v3(0, 0.9, 0))
    if t < 9.0: out += xform(TRUCK, rot_y(math.pi), v3(-3.6, 0, CRASH_Z + 40 - 16 * t))
    if t < 8.0: out += xform(TRUCK, np.eye(3), v3(1.9, 0, truck_z(t)))   # the truck closing from behind (pre-crash)
    if t > 15.4: out += xform(amb_parts(int(t * 6) % 2 == 0), rot_y(math.pi), v3(-2.0 if t < 20 else lerp(-2.0, 3.6, ease((t - 20) / 1.5)), 0, amb_z(t)))
    return out

# ---------------- camera ----------------
def cam(t):
    st = bike_state(min(t, 9.5)); bz = st["z"]
    bx = st["x"]
    if -0.5 <= t < 3.5:  # pre-crash: from ahead of the rider, looking back at the truck closing in
        eye = v3(bx - 3.0, 2.3, bz + 9); look = v3(bx - 1.6, 1.0, bz - 18)
    elif t < 6.0:        # chase
        eye = v3(bx - 3.5 + 0.4 * math.sin(t * 0.5), 2.6, bz - 7.5); look = v3(bx - 0.2, 1.0, bz + 6)
    elif t < 10.0:       # the slide, slowing orbit
        u = ease((t - 6) / 4); eye = v3(lerp(BX - 3.5, BX - 8.5, u), lerp(2.6, 3.2, u), lerp(bz - 7.5, CRASH_Z + 22, u)); look = v3(BX + 0.6, 0.4, lerp(bz + 6, CRASH_Z + 9, u))
    elif t < 15.6:       # rider down (behind the phone card)
        eye = v3(BX - 7.5, 1.6, CRASH_Z + 18); look = v3(BX + 1.0, 0.3, CRASH_Z + 10)
    elif t < 20.0:       # high view: the route from the hospital
        u = ease((t - 15.6) / 1.2); eye = v3(lerp(BX - 7.5, -70, u), lerp(1.6, 95, u), lerp(CRASH_Z + 18, CRASH_Z + 40, u)); look = v3(lerp(BX + 1.0, 6, u), 0, lerp(CRASH_Z + 10, CRASH_Z + 120, u))
    elif t >= 22.0:      # the pothole scan: drop from the road onto the pothole
        u = ease((t - 22.0) / 1.4)
        eye = v3(lerp(PX - 6, PX - 0.9, u), lerp(4.5, 1.6, u), lerp(PZ - 14, PZ - 1.5, u)); look = v3(PX, 0, PZ)
    else:                # ground level as the ambulance arrives
        u = ease((t - 20) / 0.8); eye = v3(lerp(-70, BX - 8.5, u), lerp(95, 2.2, u), lerp(CRASH_Z + 40, CRASH_Z + 2, u)); look = v3(lerp(6, BX - 1.0, u), lerp(0, 1.0, u), lerp(CRASH_Z + 120, CRASH_Z + 16, u))
    return eye, look

def basis(eye, look):
    f = look - eye; f /= np.linalg.norm(f)
    r = np.cross(np.array([0.0, 1.0, 0.0]), f); r /= np.linalg.norm(r)
    u = np.cross(f, r); return np.stack([r, u, f])

NEAR = 0.15
def clip_near(P):
    out = []
    n = len(P)
    for i in range(n):
        a, b = P[i], P[(i + 1) % n]
        ain, bin_ = a[2] >= NEAR, b[2] >= NEAR
        if ain: out.append(a)
        if ain != bin_:
            s = (NEAR - a[2]) / (b[2] - a[2]); out.append(a + s * (b - a))
    return np.array(out) if len(out) >= 3 else None

LIGHT = np.array([-0.45, 0.75, -0.35]); LIGHT /= np.linalg.norm(LIGHT)
SKY_TOP, SKY_HOR = np.array([28, 36, 78.0]), np.array([236, 140, 92.0])
FOG = np.array([150, 110, 110.0])
_sky = None
def sky():
    global _sky
    if _sky is None:
        g = np.linspace(0, 1, RH)[:, None] ** 1.4
        col = SKY_TOP[None, :] * (1 - g) + SKY_HOR[None, :] * g
        _sky = Image.fromarray(np.repeat(col[:, None, :], RW, axis=1).astype(np.uint8))
    return _sky.copy()

def render3d(t, fovdeg=58):
    eye, look = cam(t); B = basis(eye, look); fpx = (RW / 2) / math.tan(math.radians(fovdeg) / 2)
    img = sky(); d = ImageDraw.Draw(img)
    def proj(P):
        return [(RW / 2 + fpx * p[0] / p[2], RH / 2 - fpx * p[1] / p[2]) for p in P]
    def fog(col, dist):
        k = 1 - math.exp(-dist / 260.0); return tuple(int(c) for c in np.asarray(col, float) * (1 - k) + FOG * k)
    for P, col in GROUND:
        C = (P - eye) @ B.T
        C = clip_near(C)
        if C is None: continue
        dist = np.linalg.norm(P.mean(0) - eye)
        if dist > 320: continue
        d.polygon(proj(C), fill=fog(col, dist))
    # crash marker and route on the ground in the map view
    if 15.6 < t:
        fb0 = bike_state(30.0); pts = [v3(fb0["x"], 0.05, fb0["z"])] + [v3(-2.0, 0.05, z) for z in np.linspace(CRASH_Z + 14, HOSP_Z - 10, 30)] + [v3(HX - 12, 0.05, HOSP_Z - 10)]
        C = [((p - eye) @ B.T) for p in pts]; C = [c for c in C if c[2] > NEAR]
        if len(C) > 1: d.line(proj(C), fill=(255, 120, 0), width=int(10 * SS))
        pulse = 0.5 + 0.5 * math.sin(t * 8)
        fb = bike_state(30.0); c0 = (v3(fb["x"], 0.05, fb["z"]) - eye) @ B.T
        if c0[2] > NEAR:
            (sx, sy), = proj([c0]); rr = (14 + 18 * pulse) * SS * (60 / max(c0[2], 20)) * 2
            d.ellipse((sx - rr, sy - rr * 0.5, sx + rr, sy + rr * 0.5), outline=(255, 50, 30), width=int(5 * SS))
    if t >= 22.0:   # 25 cm measuring grid around the pothole, faded in
        a = ease((t - 23.0) / 0.8)
        if a > 0:
            col = tuple(int(lerp(c0, c1, a)) for c0, c1 in zip((56, 57, 62), (255, 196, 0)))
            for k in range(-3, 4):
                for P in ([v3(PX - 0.75, 0.02, PZ + k * 0.25), v3(PX + 0.75, 0.02, PZ + k * 0.25)], [v3(PX + k * 0.25, 0.02, PZ - 0.75), v3(PX + k * 0.25, 0.02, PZ + 0.75)]):
                    C = [(q - eye) @ B.T for q in P]
                    if min(c[2] for c in C) > NEAR: d.line(proj(C), fill=col, width=int(2 * SS))
            E = [(q - eye) @ B.T for q in ellipse_pts(PX, PZ, PRX, PRZ, n=40, y=0.03)]
            if min(c[2] for c in E) > NEAR: d.line(proj(E + E[:1]), fill=(255, 82, 0), width=int(4 * SS))
    faces = STATIC + dyn_faces(t)
    items = []
    for f in faces:
        cen = f.v.mean(0); dist = np.linalg.norm(cen - eye)
        if dist > 320: continue
        if f.cull:
            n = np.cross(f.v[1] - f.v[0], f.v[2] - f.v[0]); nn = np.linalg.norm(n)
            if nn == 0: continue
            n = n / nn
            if np.dot(n, eye - cen) <= 0: continue
        else: n = None
        C = (f.v - eye) @ B.T
        if C[:, 2].max() < NEAR: continue
        items.append((dist + f.bias, f, C, n, dist))
    items.sort(key=lambda x: -x[0])
    for _, f, C, n, dist in items:
        C = clip_near(C) if C[:, 2].min() < NEAR else C
        if C is None: continue
        if f.emit: col = f.c
        else:
            sh = 0.5 + 0.55 * max(0.0, float(np.dot(n, LIGHT))) if n is not None else 0.8
            col = tuple(min(255, c * sh) for c in f.c)
        d.polygon(proj(C), fill=fog(col, dist))
    if -0.5 <= t < 3.5:   # ESP-NOW beacons: rings spreading from each unit about 10 times a second, and the link between them
        st = bike_state(t); ends = []
        for P in (v3(st["x"], 1.3, st["z"]), v3(1.9, 2.4, truck_z(t))):
            c0 = (P - eye) @ B.T
            if c0[2] <= NEAR: continue
            (sx, sy), = proj([c0]); ends.append((sx, sy)); sc = fpx / c0[2]
            for k in range(3):
                ph = ((t * 2.0 + k / 3) % 1.0); rr = (0.3 + 3.0 * ph) * sc
                d.ellipse((sx - rr, sy - rr * 0.45, sx + rr, sy + rr * 0.45), outline=(80, 200, 255), width=max(2, int(4 * SS * (1 - ph))))
        if len(ends) == 2:
            (x0, y0), (x1, y1) = ends
            for k in range(0, 20, 2):
                a0, a1 = k / 20, (k + 1) / 20
                d.line((lerp(x0, x1, a0), lerp(y0, y1, a0), lerp(x0, x1, a1), lerp(y0, y1, a1)), fill=(80, 200, 255), width=int(4 * SS))
    return img.resize((W, H), Image.LANCZOS).transpose(Image.FLIP_LEFT_RIGHT)   # mirrored: India keeps left

# ---------------- 2D overlays ----------------
def phone(c, x, y, scale, screen_fn):
    pw, ph = int(430 * scale), int(900 * scale)
    d = ImageDraw.Draw(c)
    d.rounded_rectangle((x - 14, y - 14, x + pw + 14, y + ph + 14), radius=int(56 * scale), fill=(14, 14, 16))
    base = max(scale, 0.9); bw_, bh_ = int(430 * base), int(900 * base)   # draw at full size, then scale (keyframed pop-ins)
    scr = Image.new("RGB", (bw_, bh_), (255, 82, 0)); screen_fn(scr, ImageDraw.Draw(scr), bw_, bh_)
    if (bw_, bh_) != (pw, ph): scr = scr.resize((pw, ph), Image.LANCZOS)
    m = Image.new("L", (pw, ph), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, pw, ph), radius=int(44 * scale), fill=255)
    c.paste(scr, (x, y), m)
    d.rounded_rectangle((x + pw // 2 - 50, y + 10, x + pw // 2 + 50, y + 34), radius=12, fill=(14, 14, 16))

def countdown_screen(n, voice_line):
    def fn(s, d, pw, ph):
        d.rectangle((0, 0, pw, 26), fill=(245, 196, 0))
        for xx in range(-26, pw + 26, 34): d.polygon([(xx, 26), (xx + 17, 26), (xx + 43, 0), (xx + 26, 0)], fill=INK)
        d.text((pw / 2, 190), "C R A S H   D E T E C T E D", font=fx("Inter-ExtraBold.otf", 26), fill="white", anchor="mm")
        d.text((pw / 2, 330), str(n), font=fx("Inter-ExtraBold.otf", 190), fill="white", anchor="mm")
        for i, line in enumerate(["Then the alert goes to the nearest", "trauma hospital's desk with your", "location, with one-tap Call 112."]):
            d.text((pw / 2, 470 + i * 30), line, font=fx("Inter-Medium.otf", 21), fill="white", anchor="mm")
        d.text((pw / 2, 590), voice_line, font=fx("Inter-Bold.otf", 21), fill="white", anchor="mm")
        d.rectangle((28, 640, pw - 28, 715), fill="white"); d.text((pw / 2, 677), "I'M OK — CANCEL", font=fx("Inter-ExtraBold.otf", 28), fill=INK, anchor="mm")
        d.rectangle((28, 740, pw - 28, 815), fill=INK); d.text((pw / 2, 777), "SEND NOW", font=fx("Inter-ExtraBold.otf", 28), fill="white", anchor="mm")
    return fn

def sent_screen(s, d, pw, ph):
    s.paste((246, 243, 236), (0, 0, pw, ph))
    d.rectangle((0, 0, pw, 80), fill=INK); d.text((24, 52), "RAKSHA RIDE", font=fx("Inter-ExtraBold.otf", 22), fill="white", anchor="lm")
    d.text((24, 110), "SOS sent", font=fx("Inter-ExtraBold.otf", 40), fill=INK, anchor="lm")
    rows = [("CALL 112", (255, 82, 0), "white"), ("108 AMBULANCE", (255, 82, 0), "white"), ("LIVE TRACKING LINK", INK, "white"), ("SHARE ON WHATSAPP", (255, 255, 255), INK)]
    for i, (txt, bg, fg) in enumerate(rows):
        y = 160 + i * 74; d.rectangle((24, y, pw - 24, y + 56), fill=bg, outline=INK, width=2); d.text((44, y + 28), txt, font=fx("Inter-Bold.otf", 21), fill=fg, anchor="lm")
    d.text((24, 470), "Hospitals contacted", font=fx("Inter-Bold.otf", 24), fill=INK, anchor="lm")
    for i, (h, st) in enumerate([("Hi-Tech Medical", "ACCEPTED"), ("AMRI (backup)", "TOLD"), ("Apollo (backup)", "TOLD")]):
        y = 510 + i * 54; d.text((24, y), h, font=fx("Inter-Medium.otf", 20), fill=INK, anchor="lm")
        d.rectangle((pw - 150, y - 16, pw - 24, y + 16), outline=INK, width=2, fill=(40, 150, 90) if st == "ACCEPTED" else None)
        d.text((pw - 87, y), st, font=MONO_S, fill="white" if st == "ACCEPTED" else INK, anchor="mm")
    d.text((24, 700), "Sent via data · GPS 20.2299, 85.8158", font=fx("Inter-Medium.otf", 17), fill=(90, 86, 80), anchor="lm")
    d.text((24, 730), "Demo data", font=fx("Inter-Medium.otf", 17), fill=(90, 86, 80), anchor="lm")

def card(c, x, y, w, title, lines, accent=(255, 82, 0), alpha=1.0):
    h = 58 + 34 * len(lines)
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    d.rounded_rectangle((0, 0, w - 1, h - 1), radius=18, fill=(250, 248, 242, int(240 * alpha)))
    d.rounded_rectangle((0, 0, 12, h - 1), radius=6, fill=accent + (int(255 * alpha),))
    d.text((30, 30), title, font=fx("Inter-ExtraBold.otf", 24), fill=(18, 18, 18, int(255 * alpha)), anchor="lm")
    for i, l in enumerate(lines): d.text((30, 70 + 34 * i), l, font=fx("Inter-Medium.otf", 21), fill=(60, 56, 50, int(255 * alpha)), anchor="lm")
    c.paste(layer, (x, y), layer)

def caption(c, step, text, sub=None):
    d = ImageDraw.Draw(c)
    d.rectangle((0, H - 150, W, H), fill=(18, 18, 18))
    d.text((110, H - 112), step, font=MONO, fill=(255, 120, 40), anchor="lm")
    d.text((110, H - 70), text, font=fx("Inter-ExtraBold.otf", 38), fill="white", anchor="lm")
    if sub: d.text((W - 110, H - 70), sub, font=fx("Inter-Medium.otf", 22), fill=(200, 196, 188), anchor="rm")

def badge(c):
    d = ImageDraw.Draw(c)
    txt = "3D VISUALISATION · SIMULATED · NOT REAL FOOTAGE"
    w = d.textlength(txt, font=MONO) + 40
    d.rectangle((60, 50, 60 + w, 96), fill=(18, 18, 18)); d.text((80, 73), txt, font=MONO, fill=(255, 196, 0), anchor="lm")

def tilt_gauge(c, x, y, ang, still, confirmed):
    d = ImageDraw.Draw(c)
    d.rounded_rectangle((x, y, x + 420, y + 230), radius=18, fill=(18, 18, 18))
    d.text((x + 24, y + 30), "PHONE IN THE MOUNT", font=MONO_S, fill=(255, 196, 0), anchor="lm")
    cx, cy, r = x + 110, y + 140, 70
    d.arc((cx - r, cy - r, cx + r, cy + r), 180, 360, fill=(120, 116, 110), width=6)
    a = math.radians(-90 + ang); d.line((cx, cy, cx + r * math.sin(math.radians(ang)), cy - r * math.cos(math.radians(ang))), fill=(255, 82, 0), width=8)
    d.text((cx, cy + 30), f"tilt {int(ang)}°", font=fx("Inter-Bold.otf", 22), fill="white", anchor="mm")
    d.text((x + 210, y + 90), "lean ≥ 60°  " + ("✓" if ang >= 60 else "…"), font=fx("Inter-Bold.otf", 22), fill="white", anchor="lm")
    d.text((x + 210, y + 130), "then still  " + ("✓" if still else "…"), font=fx("Inter-Bold.otf", 22), fill="white", anchor="lm")
    d.text((x + 210, y + 175), "CRASH" if confirmed else "checking", font=fx("Inter-ExtraBold.otf", 30), fill=(255, 82, 0) if confirmed else (200, 196, 188), anchor="lm")

def ride_screen(sec):
    def fn(s, d, pw, ph):
        s.paste((246, 243, 236), (0, 0, pw, ph))
        d.rectangle((0, 0, pw, 80), fill=INK); d.text((24, 52), "RAKSHA RIDE", font=fx("Inter-ExtraBold.otf", 22), fill="white", anchor="lm")
        d.rectangle((18, 100, pw - 18, 290), fill=(255, 82, 0))
        lines = ["⚠ Truck or bus closing", f"fast behind you, about {sec} s.", "Hold your line, keep left."]
        for i, l in enumerate(lines): d.text((36, 140 + i * 44), l, font=fx("Inter-ExtraBold.otf", 24), fill="white", anchor="lm")
        d.text((24, 340), "Riding · 40 km/h", font=fx("Inter-ExtraBold.otf", 34), fill=INK, anchor="lm")
        d.text((24, 390), "Crash detection armed", font=fx("Inter-Bold.otf", 22), fill=(40, 150, 90), anchor="lm")
        d.text((24, 430), "Buzz + spoken warning", font=fx("Inter-Medium.otf", 20), fill=(90, 86, 80), anchor="lm")
        d.text((24, ph - 40), "Pre-crash warning (lib/approach.js)", font=fx("Inter-Medium.otf", 17), fill=(90, 86, 80), anchor="lm")
    return fn

def render(t): return render_scene(t - SHIFT)

def render_scene(t):
    c = render3d(t)
    if t < -0.5:
        caption(c, "01 · RIDING, 40 KM/H · NH-16, BHUBANESWAR", "Phone in its mount, crash detection armed", "detection arms above 15 km/h")
    elif t < 3.5:
        if 0.2 <= t < 3.1:
            pop = 0.82 + 0.18 * ease((t - 0.2) / 0.5)
            phone(c, int(110 + 194 * (1 - pop)), int(120 + 405 * (1 - pop)), 0.9 * pop, ride_screen(max(1, round(3.4 - t))))
            if int(t * 6) % 2 == 0: ImageDraw.Draw(c).rounded_rectangle((84, 94, 110 + 387 + 26, 120 + 810 + 26), radius=60, outline=(255, 82, 0), width=6)
        card(c, 560, 140, 720, "Unit to unit over ESP-NOW", ["Each bike or truck unit sends ~10 beacons a second", "Position, speed, heading, plus braking, indicator, parked", "Truck at 75 km/h, closest approach under 3 s: warn"], (80, 160, 220))
        caption(c, "02 · BEFORE THE CRASH: A TRUCK CLOSES FROM BEHIND", "The rider is warned in time and keeps left", "only vehicles with a RakshaRide beacon")
    elif t < 6.0:
        caption(c, "03 · SOME FALLS STILL HAPPEN", "Gravel on the bend: the bike slides out", "then the post-crash chain starts")
    elif t < 10.0:
        st = bike_state(t); ang = min(90, abs(math.degrees(st["roll"])))
        still = t > 8.6; conf = t > 9.2
        tilt_gauge(c, W - 540, 140, ang, still, conf)
        caption(c, "03 · A LOW-SIDE SLIDE, NO HARD HIT", "The lean route confirms the crash in about 3 s", "lean, then still (lib/detector.js)")
    elif t < 15.6:
        c = c.filter(ImageFilter.GaussianBlur(5)); c = Image.blend(c, Image.new("RGB", (W, H), (0, 0, 0)), 0.35)
        u = (t - 10.0) / 5.0
        n = max(0, 20 - int(u * 20))
        if t < 15.0:
            vl = "Say “I'm OK” twice to cancel" if u < 0.55 else "No answer, no tap…"
            pop = 0.82 + 0.18 * ease((t - 10.0) / 0.5)   # keyframed pop-in of the phone, eased
            phone(c, int(1180 + 194 * (1 - pop)), int(80 + 405 * (1 - pop)), 0.9 * pop, countdown_screen(n, vl))
            d = ImageDraw.Draw(c)
            for k in range(3):   # siren and vibration
                rr = 30 + ((t * 2 + k / 3) % 1) * 90
                d.arc((1180 + 194 - 230 - rr, 470 - rr, 1180 + 194 - 230 + rr, 470 + rr), 120, 240, fill=(255, 196, 0), width=5)
            card(c, 140, 200, 820, "What the phone does now", ["Siren, vibration and a spoken prompt", "20 s to cancel: tap, or say “I'm OK” twice", "Help or “not OK” lets the SOS go ahead", "Its impact record is already on the server"])
            d.text((140, 520), "Countdown shown 4× faster than real time", font=fx("Inter-Medium.otf", 22), fill=(230, 226, 218))
        else:
            pop = 0.9 + 0.1 * ease((t - 15.0) / 0.4)
            phone(c, int(1180 + 194 * (1 - pop)), int(80 + 405 * (1 - pop)), 0.9 * pop, sent_screen)
        caption(c, "04 · 20-SECOND COUNTDOWN", "The rider doesn't answer, so the SOS goes out", "screen redrawn from the app")
    elif t >= 22.0:
        a = ease((t - 23.6) / 0.6)
        if a > 0:
            card(c, 1080, 160, 720, "Pothole · camera scan", ["62 × 48 cm, 7 cm deep (demo data)", "Fill ≈ 11 L  =  π/6 × width × length × depth", "Cold mix ≈ 29 kg · goes on the work-order CSV"], (245, 196, 0), a)
        caption(c, "06 · AND FOR THE ROAD AUTHORITY", "Every pothole report comes with its fill quantity", "a depth-sensor scan measures it; a camera scan estimates")
    else:
        u = t - 15.6
        cards = [
            (0.2, "Hospital desk · alert live", ["Nearest trauma level 1–2 by road time", "Asked first; 2 backups asked together"], (255, 82, 0)),
            (1.2, "Accepted · handover ready", ["ATMIST: low-side slide ~40 km/h, no response", "Blood B+ (self-reported) · ETA by road"], (40, 150, 90)),
            (2.2, "Before arrival", ["Trauma bay and team, ready by 22:41", "Group and cross-match on arrival"], (40, 110, 190)),
            (3.2, "Family · live tracking link", ["Time since crash, which hospital accepted"], (120, 80, 200)),
        ]
        if t < 20.2:
            for k, (t0, title, lines, acc) in enumerate(cards):
                a = min(max((u - t0) / 0.5, 0), 1)
                if a > 0: card(c, int(W - 760 + 80 * (1 - a)), 140 + k * 170, 680, title, lines, acc, a)
        caption(c, "05 · SOS SENT · HOSPITAL ACCEPTS · AMBULANCE ROUTED", "Help is routed to the rider, not just called",
                "108 unit here is SIMULATED (demo fleet)")
    badge(c)
    return c

if __name__ == "__main__":
    mode, arg = sys.argv[1], sys.argv[2]
    if mode == "stills":
        os.makedirs(arg, exist_ok=True)
        for t in [5.5, 11.2, 16.0, 19.3, 25.5, 28.5]:
            render(t).save(os.path.join(arg, f"3d-{t:04.1f}.jpg"), quality=85); print("still", t, flush=True)
    else:
        import subprocess
        ff = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", "25", "-i", "-",
                               "-c:v", "libx264", "-crf", "23", "-pix_fmt", "yuv420p", arg], stdin=subprocess.PIPE)
        for k in range(int(DUR * 25)): ff.stdin.write(render(k / 25).tobytes())
        ff.stdin.close(); ff.wait()
