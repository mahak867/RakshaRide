# Fills missing lat/lon in data/odisha-real.json with OpenStreetMap Nominatim (1 request/second, per its usage policy).
# Each filled point records geocodeMethod + the exact query, so it can be checked.
import json, time, urllib.request, urllib.parse, sys
P = "data/odisha-real.json"; d = json.load(open(P))
UA = {"User-Agent": "RakshaRide-hackathon-prototype/0.1"}
def q(text):
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": text, "format": "json", "limit": 1, "countrycodes": "in"})
    time.sleep(1.1)
    try: r = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20))
    except Exception as e: print("  err", e); return None
    return r[0] if r else None
HQ = {"kims-bhubaneswar": ["KIMS Hospital Bhubaneswar", "Kalinga Institute of Medical Sciences Bhubaneswar"],
      "apollo-bhubaneswar": ["Apollo Hospitals Bhubaneswar"], "amri-bhubaneswar": ["AMRI Hospital Bhubaneswar"],
      "manipal-bhubaneswar": ["Manipal Hospital Bhubaneswar"], "ashwini-cuttack": ["Ashwini Hospital Cuttack"],
      "dhh-khordha": ["District Headquarters Hospital Khordha", "Khordha hospital"], "dhh-puri": ["District Headquarters Hospital Puri", "Puri District Hospital"],
      "gmch-puri": ["Government Medical College Puri", "Shri Jagannath Medical College Puri"], "dhh-jajpur": ["District Headquarters Hospital Jajpur", "Jajpur hospital"],
      "dhh-bhadrak": ["District Headquarters Hospital Bhadrak", "Bhadrak hospital"], "dhh-ganjam": ["District Headquarters Hospital Chhatrapur", "Chhatrapur hospital"]}
for h in d["hospitals"]:
    if h.get("lat") is not None: continue
    for t in HQ.get(h["id"], [h["name"]]):
        r = q(t + ", Odisha")
        if r:
            h["lat"], h["lon"] = round(float(r["lat"]), 4), round(float(r["lon"]), 4)
            h["geocodeMethod"] = f"Nominatim: '{t}, Odisha' -> {r.get('display_name','')[:90]}"; print("H", h["id"], h["lat"], h["lon"], "|", r.get("display_name","")[:70]); break
    else: print("H", h["id"], "NOT FOUND")
BQ = {"Bhandaripokhari": "Bhandaripokhari, Bhadrak", "Pipili bypass": "Pipili, Puri", "Asura Chhak": "Asurali, Bhadrak"}
for b in d["blackspots"]:
    if b.get("lat") is not None: continue
    name = b["name"].split(" / ")[0].split(" to ")[0]
    cands = [BQ.get(name.split(",")[0], None), name + ", Bhubaneswar" if "Bhadrak" not in name and "Pipili" not in name else None, name]
    for t in [c for c in cands if c]:
        r = q(t + ", Odisha")
        if r:
            b["lat"], b["lon"] = round(float(r["lat"]), 4), round(float(r["lon"]), 4)
            b["geocodeMethod"] = f"Nominatim: '{t}, Odisha' (approximate: place centre, not the exact junction)"; print("B", b["name"][:40], b["lat"], b["lon"], "|", r.get("display_name","")[:60]); break
    else: print("B", b["name"][:40], "NOT FOUND")
json.dump(d, open(P, "w"), indent=1, ensure_ascii=False)
