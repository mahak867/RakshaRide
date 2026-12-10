# RakshaRide

**Detect the crash. Alert without signal. Route to a trauma bed. Arm the bystander. Fix the road.**
Road Safety Hackathon 2027 (PanIIT × CoERS, IIT Madras). Leads with Challenge 3 (emergency care) and also covers Challenge 2 (two-wheeler riders) and Challenge 1 (safer speeds).

## Run it
```bash
npm start            # http://localhost:8080  (Node 18+, no dependencies)
npm test             # 13 tests, including 300 randomised sensor traces
```
- `/` is the rider app. Use **Simulate crash**, **Pothole hit**, **Phone dropped** and **Hard brake** to replay sensor traces through the real detector. Tick **force offline** to see the SMS fallback.
- `/hospital.html` is the hospital pre-alert desk (live, Server-Sent Events).
- `/help.html?id=…` is the helmet QR page for bystanders (English, Hindi, Odia).
- `/map.html` is the blackspot risk map.

## How it works
| Piece | File | What it does |
|---|---|---|
| Crash detector | `lib/detector.js` | Stage 1 flags an impact of 4 g or more, but only if the rider was moving above 15 km/h. Stage 2 confirms a crash only if the phone tilts 50° or more and stays still within 6 s. That rejects dropped phones, potholes and hard stops. Hard braking (≥0.55 g) is logged as a near-miss. |
| SOS | `public/index.html` | Starts a 20 s "I'm OK" countdown, then sends over data. With no data it sends a 160-character SMS code (`GHC1|lat,lon|…`), queues the report and re-sends it when back online. It also offers one-tap 108. |
| Hospital choice | `lib/triage.js` | A critical patient goes to the nearest hospital with trauma level 1–2. If that is more than 30 min further than the nearest hospital, the plan is "stabilise at the nearest, then transfer". A hospital in the cashless scheme wins a near-tie. |
| Backend | `server/server.js` | Handles incidents, the SMS-gateway webhook, hospital accept/close, rider profiles (the public view never shows the phone number), near-misses and speed advice. It removes duplicates when the app and the SMS both arrive. |
| Prevention loop | `lib/triage.js` | Builds ~550 m risk cells weighted like iRAD severity classes (fatal 10, grievous 4, minor 1, near-miss 0.25). In a high-risk cell the advisory is 40 km/h, in a medium cell 50. A voice warning plays above advisory + 5 km/h. |

## Honest status
- Hospital attributes (trauma level, cashless scheme, ICU beds) and all historical blackspot events are **illustrative or synthetic**. Before a pilot, replace them with the Odisha health directory, the empanelled list for the cashless scheme, and iRAD/e-DAR exports.
- The detector thresholds are a rule-based v0, tested on synthetic traces. Next step: record real rides and drops, then tune or train a small model.
- The Odia text is a draft and needs review by a native speaker and a clinician.
- ETAs use straight-line distance × 1.35 at 45 km/h. Next step: OSRM road routing.

## Added after rival research (see RESEARCH.md)
- **Live tracking link** (`/track.html?t=…`): needs no app or login, and expires after 6 h. It can be shared on WhatsApp or by SMS.
- **Golden-hour clock and event timeline** on the hospital desk, with Accept → Arrived → Close steps.
- **ERSS 112 first**, 108 as backup, plus a **spoken summary for the operator** (location and blood group).
- **Bystander "I'm helping"** with no name needed, plus information on the **Rahveer ₹25,000** award and MV Act s.134A.
- **iRAD-style CSV export** (`/api/export/irad.csv`) so CoERS or the Odisha dashboard can load app-detected crashes and near-misses.

## Bystander report and crash unit
- **`/report.html` — anyone at the scene, with no app and no name.**
  - **What they send:** location from GPS, how many are hurt, whether the person is awake, whether there is heavy bleeding, and an optional photo (shrunk on the phone to about 100 KB).
  - **What happens:** it takes the same hospital pre-alert, live link and timeline route as the rider app.
  - **What they get back:** a 6-character code and a script to read out to 112, plus their legal protection and the Rahveer ₹25,000 award.
  - **Why:** in a highway drill, a 112 control room took 37 minutes to locate a caller.
  - Print it as a QR code on highway signboards, at toll plazas and on dhabas.
- **`hardware/` — ESP32 + MPU6050 crash unit (about ₹500).**
  - It runs the same two-stage detector on a sensor mounted on the bike frame.
  - It pairs with the rider app over Web Bluetooth.
  - If the phone is thrown or broken, it sounds a siren, and with an optional SIM800L it sends the SMS itself.
  - See `hardware/README.md`.

## Pothole scan (`/scan.html`)
- **How it measures:**
  - The camera view gets a true-scale green **25 cm road grid**. It is calculated from the phone's tilt sensor and an assumed holding height (adjustable).
  - **Depth Anything V2** (via transformers.js) runs in the browser and gives relative depth.
  - Fitting that depth to the known road plane turns it into centimetres (`lib/scan.js`). The grid cells the pothole covers light up, with width, length and approximate depth.
- **Fallbacks:** if the model can't load, drag a box around the pothole and it is measured from the grid. Size is about ±15% and depth about ±50%.
- **What a submission does:** it goes into the risk map with a low weight, so potholes are a minor hazard layer. Potholes cause about 1.3% of road deaths, so this is not the main pitch.
- **Sample scenes:** the three Tamil Nadu scenes are **computer-generated**, not photographs, and labelled as such. Replace them with real photos (stand at the road edge, phone at chest height, tilted down about 45°), and tape-measure a few potholes to report real accuracy.

## Pitch video and deck

- **Video:** `pitch/RakshaRide-pitch.mp4` (about 3 minutes, captions burned in; the captions are also in `pitch/RakshaRide-pitch.srt`). It covers the rider crash alert, the hospital desk, the bystander report and the pothole scan. The ESP32 crash unit is not shown in the video; the phone's own sensors are used instead.
- **Deck:** open `pitch/deck.html` in a browser. Use the arrow keys to move between slides, or add `?s=N` to the address to show slide N on its own.
- **To rebuild the video:** you need Node 18 or newer, Playwright with Chromium, ffmpeg, and Piper TTS with a voice model (we used `en_GB-alba-medium`). Start the server, then run:

```bash
PORT=8099 GHC_STORE=/tmp/pitch-store.json node server/server.js &
PORT=8099 WORK=/tmp/pitch-work PIPER_VOICE=/path/to/en_GB-alba-medium.onnx node tools/make-pitch-video.js
```

## Data: what is real and what is assumed

- **Real:** 17 Odisha hospitals and 13 of the 16 listed Odisha blackspots, with coordinates from OpenStreetMap Nominatim (`data/odisha-real.json`, `tools/geocode.py`).
- **Trauma levels:** sourced only for SCB Cuttack and MKCG Berhampur. For the other hospitals the level is assumed from the hospital type.
- **Cashless empanelment:** not verified for any hospital, so `cashless` is set to false for all of them.
- **Missing coordinates:** one hospital (GMCH Puri) and three blackspots.
- **Pothole scenes:** the sample images on the scan page are computer-generated, not real photos.
