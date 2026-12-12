# RakshaRide

**Detect the crash. Alert even without mobile data. Send the victim to a hospital that can treat them. Let any bystander raise the alarm.**

Road Safety Hackathon 2027 (PanIIT × CoERS, IIT Madras). **Theme 03: Emergency Care that Saves Crash Victims.** It mainly protects **two-wheeler riders**, who are also the focus of Theme 02.

| | |
|---|---|
| **Live demo (try it, no install)** | **[https://mahak867.github.io/RakshaRide/](https://mahak867.github.io/RakshaRide/)**: the full app runs in your browser. Open the [hospital desk](https://mahak867.github.io/RakshaRide/hospital.html) in a second tab to watch alerts arrive. |
| Demo video (2 min) | [`pitch/RakshaRide-demo.mp4`](pitch/RakshaRide-demo.mp4) · captions [`.srt`](pitch/RakshaRide-demo.srt) |
| Pitch deck | [`pitch/deck.html`](pitch/deck.html) (open in a browser; arrow keys) · [`pitch/RakshaRide-deck.pdf`](pitch/RakshaRide-deck.pdf) |
| Results | [`results/RESULTS.md`](results/RESULTS.md) · field-test protocol [`TESTING.md`](TESTING.md) |
| Responsible design (privacy, misuse) | [`RESPONSIBLE.md`](RESPONSIBLE.md) |
| Research and evidence | [`RESEARCH.md`](RESEARCH.md) · prior art and past winners [`research/prior-art.md`](research/prior-art.md) |
| Hardware (ESP32 crash unit) | [`hardware/README.md`](hardware/README.md) |

---

## 1. Theme and problem
**Problem.** When a two-wheeler rider crashes on an Indian highway, the minutes that decide survival are lost before any treatment starts:
- nobody raises the alarm, or a 112 control room cannot work out where the crash is;
- the victim reaches the wrong hospital, one with no trauma care.

The victim is often alone or unconscious. Strangers nearby are afraid to get involved, and rural stretches often have no mobile data.

**Who gets hurt, where, when.**
- **Who:** two-wheeler riders, who made up 46.2% of India's road deaths in 2024. Most are 18 to 45, the age group with 66.1% of deaths.
- **Where:** rural roads and highways, which had 70.8% of deaths.
- **Night and early morning,** when fewer people are around to help.
- **Odisha** recorded 6,483 road deaths in 2025, about 18 a day. Its rural 108 ambulance target is 35 minutes, and 45 to 60 minutes in the KBK districts.

**Evidence.**
- **Crashes are getting deadlier:** severity rose from 21.6 to 36.3 deaths per 100 accidents between 2005 and 2024 (organiser's brief, MoRTH).
- **Locating the crash is slow:** in a highway drill, a 112 control room took **37 minutes to locate the caller** (ThePrint, "India's missing minutes").
- **Most victims arrive late:** only about 21% reached hospital within the golden hour in one 2025 hospital study. Most arrive by taxi, auto or police vehicle (BMJ Global Health 2019).
- **Bystanders hold back:** **74% would not help** (SaveLIFE Foundation), and 84% do not know the law protects them.
- Sources and more figures are in [`RESEARCH.md`](RESEARCH.md).

## 2. Solution overview
RakshaRide is a phone web app (no install, it works offline) plus an optional ₹500 bike unit. Each part has its own user:

| Who | What they use | What it does |
|---|---|---|
| **Rider** | Rider app `/` | Detects a crash with the phone's motion sensors and runs a 20 s "I'm OK" countdown. It then alerts the right hospital. With no data, it sends a 160-character SMS code instead. It also warns before listed blackspots. |
| **Rider, on the ride** | Ride mode (Start ride) and the SOS screen `/sos.html` | A dark pocket screen that keeps the screen on, learns how the phone sits, warns if it keeps sliding or falls out, and ignores stray touches. If the screen turns off, it says that detection on the phone has stopped and for how long. The SOS screen puts Call 112, Call 108, call my contact, share my location and the nearest trauma hospital on one page, offline. |
| **Bike** (optional) | ESP32 crash unit, about ₹500 | Reads the *bike's* tilt. If the phone is broken in the crash, it sounds a siren and sends the SOS itself. |
| **Any bystander** | `/report.html`, or a QR code on the helmet or a signboard | Anyone at the scene can report in 3 taps, with no app and no name. They get a code to read out to 112, plus their legal protection under MV Act s.134A and the ₹25,000 Rahveer award. |
| **Hospital / 108 desk** | `/hospital.html` | Live pre-alert with location, severity, blood group, a golden-hour clock and a live-tracking link. A **Requests** inbox: accept or decline (with a reason) each request before its 90 s deadline, and set the hospital to accepting or diverting. Steps: Accept → Arrived → Close. |
| **CoERS / State** | `/map.html`, `/api/export/irad.csv` | A blackspot risk map, plus an iRAD-style export that feeds Odisha's road-safety dashboard. |
| **Riders in other navigation apps** | `/nav.html` | Confirmed, still-open road hazards as GPX (OsmAnd, Organic Maps), KML (Google My Maps, Google Earth), a Waze CIFS feed for a road authority in Waze for Cities, and a speed-breaker review list for OpenStreetMap mappers. We found no way for a third party to add hazards to Google Maps itself. What each app accepts: [`docs/navigation-addon.md`](docs/navigation-addon.md). |

Also included: a camera **pothole scan** (`/scan.html`). It gives approximate depth with a 25 cm ground grid, using a depth model that runs in the browser. It is a minor hazard layer, not the core of the project. On phones with real depth it measures in metres instead: size, depth and volume from a LiDAR iPhone Pro / iPad Pro (a small iOS module in `ios/RakshaRideDepth`, or a PLY/OBJ export from a scanner app), or live through WebXR depth in Chrome on ARCore Android phones ([prior-art 2.11](research/prior-art.md#211-depth-sensor-lidar--time-of-flight-pothole-measurement)).

**What is new compared with today:**
- **Phone crash detection exists, but it is built for cars, needs a premium phone, and stops at the 112 call** (Google Pixel, Apple). Indian helmet and two-wheeler alerts mostly text family. RakshaRide works on any phone or a ₹625 bike unit, and sends the patient to a **hospital that can treat them**, which means trauma level 1 or 2 for a critical case, with a pre-alert to that hospital.
- **It still works with no data,** using a compact SMS code that the server decodes.
- **Bystanders without the app can report too,** so a victim who never installed it still gets help.
- **A ₹500 open-hardware unit** gives a fallback when the phone dies in the crash.
- **The output is data the state already uses** (iRAD format, the Odisha dashboard).

## 3. How it works
```
 phone sensors ─┐                       ┌─> hospital desk (live, SSE) ──> Accept / Arrived / Close
 ESP32 unit ────┼─> two-stage detector ─┤
 (BLE)          │   + 20 s countdown    ├─> live tracking link (no login, expires in 6 h)
 bystander  ────┘                       ├─> trauma-aware hospital choice (lib/triage.js)
 web report         data ──> /api/incidents   └─> iRAD-style CSV, risk map
                    no data ─> SMS "GHC1|lat,lon|t|S|blood|id" ─> SMS gateway ─> /api/sms-inbound
```
| Piece | File | Approach |
|---|---|---|
| Crash detector | `lib/detector.js` | **Stage 1:** an impact of 4 g or more while moving above 15 km/h. **Stage 2:** within 6 s, the phone tilts 50° or more and stays still for 2.5 s. This rejects potholes, drops and hard braking. Hard braking (0.55 g or more) is logged as a near-miss. |
| Crash unit | `hardware/crash-unit/` | The same two stages on an MPU6050 mounted on the frame, with an ESP32 and BLE to the app. After 15 s with no phone answer it sounds a siren and sends the SOS by SIM800L SMS or Wi-Fi. The logic lives in `crash_logic.h`, which is tested on a laptop and matched exactly by `lib/unit-sim.js`. |
| Hospital requests | `lib/requests.js` | Each alert is sent to the top-ranked suitable hospital and 2 backups, each with a 90 s deadline (fan-out, deadline and reach are data). The first to accept gets the patient: if it is a backup, the destination and ETA switch to it, and the others are told "covered elsewhere". Declines need a reason (no trauma bay, no surgeon, no ICU bed, no blood of that group, other). No answer in time, or all declined: the next 2 on the ranked list are asked; when the list runs out the rider app and the family page say "no hospital confirmed: call 108 / 112". Hospitals set to *diverting* are skipped. The old one-button Accept counts as the primary accepting. Every request and answer goes into the timeline and the desk metrics (time to first acceptance, declines by reason, escalations). **This is a demo protocol:** desks are not authenticated, and a real deployment needs each hospital onboarded with a verified contact channel. |
| Crash black box | `lib/blackbox.js` | The rider app keeps the last 15 s of motion at 10 rows a second (peak g in each tenth of a second, GPS speed, tilt from the riding position), freezes it when a crash is confirmed and sends it with the SOS (about 3 KB). The server validates and caps it (150 rows), the desk draws it in the ATMIST card, and it supplies the speed before impact when the detector sent none. Phone sensor data only, not a measurement of the rider's body. |
| Wearable heart rate | `lib/wearable.js`, `public/index.html`, `public/hospital.html`, `ios/RakshaRideWatch/` | A Bluetooth heart-rate strap or a watch in "broadcast heart rate" mode connects to the rider app (Web Bluetooth, Chrome/Edge; not iPhone). An SOS carries the last 2 minutes; live readings follow with the location while the alert is open. The desk shows them in the ATMIST Signs row as the rider's own device reading, not clinically verified; they never change the trauma-team suggestion, only add "check" notes. Apple Watch needs the native companion (HealthKit workout session, optional fall-detection entitlement), which is written but never built. A labelled simulated band runs the demo. Device matrix and privacy: [`docs/wearables.md`](docs/wearables.md). |
| Ride mode | `lib/ridemode.js`, `public/index.html` | Pocket calibration (3 s at rest), a "phone not secured" check (repeated slides to a new orientation while moving), a drop guard (free fall then landing; it prompts "phone dropped?" only when GPS says the phone is still moving and never stops an SOS), a pause tracker for screen-off gaps, and the countdown's siren, vibration and voice cues. Browser limits and the native path: [`docs/native-ride-mode.md`](docs/native-ride-mode.md). |
| SOS screen | `public/sos.html`, `public/manifest.webmanifest` | One glanceable page, cached offline. On Android, long-press the installed app icon for "SOS screen", "Call 112" and "Start ride". A page cannot dial by itself, so every call is one tap. |
| Hospital choice | `lib/triage.js`, `lib/requests.js` | Distance × 1.35 at 45 km/h. A critical patient goes to trauma level 1 or 2, unless that is more than 30 min further than the nearest hospital, in which case the plan is "stabilise, then transfer". A PM-RAHAT-designated hospital is preferred only if it is at most 5 min (critical) or 10 min (other) further; unknown status is never excluded. Trauma levels and PM-RAHAT status, with sources and what is unverified: [docs/hospitals.md](docs/hospitals.md). |
| API rules | `lib/core.js` | One module for every endpoint: incidents, SMS inbound, bystander reports, tracking, the risk grid, profiles and the iRAD CSV. Rate limits per device, input cleaning, and retention (photos 30 days, tracks 24 h). If the app, the SMS and the crash unit all report one crash, it keeps one. |
| Server | `server/server.js` | Node 18 with no dependencies and a JSON store. Serves the app, runs `lib/core.js` and streams alerts to hospitals (SSE). |
| Live demo | `public/static-backend.js`, `tools/build-static.js` | The GitHub Pages build runs the same `lib/core.js` inside the browser (localStorage, tabs linked by BroadcastChannel), so judges can try everything without a server. |
| Field test | `lib/ride-log.js`, `tools/replay-rides.js` | The app records real rides (and the crash unit streams raw data over USB with `D,1`). Replaying them through the detector measures false alarms per 100 km. See [`TESTING.md`](TESTING.md). |
| Offline | `public/sw.js` | A service worker keeps the app, the detector and the hospital list working with no data. |
| Pothole scan | `lib/scan.js`, `public/scan.html` | Depth Anything V2 (transformers.js) gives relative depth. It is fitted to the road plane worked out from the phone's tilt and holding height, which gives centimetres on a true-scale grid. |
| Depth-sensor scan | `lib/pointcloud.js`, `public/scan.html`, `ios/RakshaRideDepth/` | Metric depth (ARKit LiDAR, WebXR / ARCore depth, or an imported PLY/OBJ): seeded RANSAC road plane, depth below it, segmentation, then width, length, depth, volume and a cold-mix quantity for the authority's work order. The iOS module and the live Android mode are not yet run on a device. |

## 4. Setup and run
**Software** (Node 18+, no `npm install` needed):
```bash
npm start
```
Then open http://localhost:8080.
```bash
npm test
```
`npm test` runs 158 tests: the detector, triage, server and API rules (rate limits, retention, input cleaning), pothole scan, road bumps, navigation-app feeds, wearable heart rate, first aid, ride logs, ride mode (on simulated traces), and the crash-unit C++/JS match (the last one needs `g++`).
```bash
node tools/evaluate.js
```
This regenerates `results/RESULTS.md`.

- `/` is the rider app.
  - In **Demo controls**, *Simulate crash*, *Pothole hit*, *Phone dropped* and *Hard brake* replay sensor traces through the real detector.
  - Tick *force offline* to see the SMS fallback.
  - In **Crash unit**, *Use simulated unit* runs the firmware logic. Tick *phone broken* to watch the unit send the SOS itself.
- **Start ride** opens the pocket screen. Hold the bottom bar (or two fingers anywhere) to leave it; hold the red area 2 s for a manual SOS with a 10 s countdown.
- `/sos.html` is the emergency call screen.
- `/hospital.html` is the hospital pre-alert desk. Open it in a second window.
- `/report.html` is the bystander report (English and Hindi).
- `/help.html?id=…` is the helmet QR page (English, Hindi, Odia).
- `/map.html` is the risk map. `/nav.html` is the navigation add-on (hazard feeds for other apps). `/scan.html` is the pothole scan. `/track.html?t=…` is the live tracking page.
- Card **06 Field test** in the rider app records a ride log for [`TESTING.md`](TESTING.md).

**Live demo build.** `node tools/build-static.js` writes `_site/`, a static copy that needs no server. `node tools/test-pages.js` checks it in Chromium. The `pages` workflow publishes it on every push to `main` (one-time setup: Settings → Pages → Source: GitHub Actions). On a real deployment behind a proxy, set `RR_TRUST_PROXY=1` so rate limits see the rider's address.

**Hardware.** Follow [`hardware/README.md`](hardware/README.md) for parts, wiring, flashing and the bench test. `hardware/compile-all.sh` builds the firmware with `arduino-cli`, and CI compiles it for ESP32 cores 3.3.10 and 4.0.0.

**Rebuild the demo video.** This needs Playwright with Chromium, ffmpeg, and Piper TTS with a voice such as `en_GB-alba-medium`:
```bash
PORT=8099 GHC_STORE=/tmp/s.json node server/server.js &
PORT=8099 WORK=/tmp/v PIPER_VOICE=/path/en_GB-alba-medium.onnx node tools/make-demo-video.js
```

## 5. Data and components
**Data**
| Data | Source | Status |
|---|---|---|
| 17 Odisha hospitals | Public hospital information (found through web search; spot-checks still needed). Coordinates from Wikidata and OpenStreetMap Nominatim (`tools/geocode.py`) | Real names and places. **Trauma level is sourced only for SCB Cuttack and MKCG Berhampur**; the others are assumed from hospital type. **Cashless status is not verified** (all set to "no"). GMCH Puri has no coordinates yet. |
| 16 listed Odisha blackspots | Odisha State Transport Authority accident-prone spots around Bhubaneswar and Khordha, as reported by Sambad English (data from about 2019–20) | 13 placed on the map at **approximate place centres**, not exact junctions; 3 not yet located. The list needs refreshing from iRAD. |
| Sensor traces | `syntheticTrace()` in `lib/detector.js` | **Synthetic.** No real crash recordings yet. |
| Pothole sample scenes | Computer-generated, labelled as such on the image | **Not real photos.** |
| Depth model | Depth Anything V2 Small (Apache-2.0), loaded via transformers.js | Third-party model. |

Fonts are Inter and JetBrains Mono (OFL). Maps use Leaflet with © OpenStreetMap contributors. Nothing else is third-party, and there are no npm dependencies.

**Components (crash unit, optional).** The base unit costs about **₹625**: ESP32 DevKit ₹350, MPU6050 ₹120, buzzer ₹20, buck converter ₹80, enclosure ₹50. A SIM800L SMS module adds about ₹450. The full list is in [`hardware/README.md`](hardware/README.md#parts).

**Running cost.** The server runs on a ₹500/month VPS. An SMS gateway costs about ₹0.15 per SOS. Riders and bystanders pay nothing.

## 6. Results
The full tables are in [`results/RESULTS.md`](results/RESULTS.md). All of these results are on **synthetic data**:

| Test | Result |
|---|---|
| Phone detector, 800 synthetic traces at 20–80 km/h | 200/200 crashes caught. 0/600 false alarms on potholes, drops and hard braking. Impact → confirmed in 3.2 s. |
| Crash unit logic, 1,000 synthetic scenarios | 200/200 crashes caught, 0/600 false alarms. With the phone broken, the unit sent the SOS itself in 200/200 runs. |
| Firmware | Compiles for ESP32 Arduino cores 3.3.10 and 4.0.0 (plain 88% of flash; Wi-Fi build uses the Huge APP partition). The C++ logic gives identical output to the JS simulator. |
| Pothole depth (generated depth maps, 3–12 cm) | Mean error 0.4–0.5 cm. It rises to 1.3 cm if the phone is held 20 cm higher than assumed. 0/30 false potholes on a flat road. |
| Depth-sensor scan (simulated 256 × 192 depth maps, 192 potholes) | Mean depth error 0.0–0.5 cm, size 0.5–2.6 cm, volume 0.8–7.4 %; 0/30 false potholes. Simulated sensor noise only; phone LiDAR is about ±1 cm in published tests ([prior-art 2.11](research/prior-art.md#211-depth-sensor-lidar--time-of-flight-pothole-measurement)). |
| SOS SMS | 113 characters, within the 160 limit. |
| Crash → hospital alert | About 23 s (3 s to confirm, plus the 20 s rider countdown) plus network time. |

**Where it fails, or is not yet shown:**
- **No real crash data.** Thresholds could be too strict for low-speed slides in rain, or too loose on rough roads. False alarms per 100 km on real rides are not yet measured: the recorder and replay tool are ready ([`TESTING.md`](TESTING.md)), and results will go in `results/RIDES.md`.
- **Screen off:** a web page gets no motion readings while the screen is off or another app is in front (a browser rule), so the phone cannot detect a crash then. Ride mode keeps the screen on where the browser allows it and reports any gap; the frame unit keeps watching on its own. A native app would close this gap ([`docs/native-ride-mode.md`](docs/native-ride-mode.md)). Ride mode has been tested only on simulated traces and a stubbed page, not yet on a phone.
- **Night:** crash detection is unaffected, because it uses no camera. The pothole scan needs daylight and fails on water-filled potholes.
- **Rural:**
  - The SMS path has not been tested with a live gateway.
  - ETA is straight-line × 1.35, which underestimates on winding roads.
  - Hospital trauma and cashless data are mostly unverified.
- **Hardware:** the unit has not yet been run on a board. Without a phone it has no GPS, so it cannot send a location (a NEO-6M module is the next step).
- **Hospital requests:** the accept / decline protocol runs between the app's own pages only. Desks are not authenticated and no hospital has been onboarded; the hospital list has no verified phone numbers, so the rider app offers directions and 108 / 112 but no call button for the hospital.
- **Bystander page:** there are rate limits per device and duplicate merging ([`RESPONSIBLE.md`](RESPONSIBLE.md)), but no phone verification, so a determined attacker with many devices could still send fake reports. Hospitals see how each alert arrived.

### Real data so far
Kept apart from the synthetic table above; the status of each source is in the "Real data" section of [`results/RESULTS.md`](results/RESULTS.md).
- **Public fall data** (Boubezoul et al., *Data in Brief* 2019, stunt falls with an IMU on a motorcycle): **not obtained yet**. It could not be downloaded from our build machine and its licence is not yet confirmed, so there are no numbers from it. `tools/eval-public.js` runs it through both detectors, unchanged, once the files are in place ([`results/PUBLIC-DATA.md`](results/PUBLIC-DATA.md)).
- **Our own rides, room tests, crash-unit bench tests and the "missing minutes" drill:** none received yet. `tools/import-results.js` turns the returned files into `results/RIDES.md`, `BENCH.md` and `DRILL.md`, keeping bench and room tests out of the riding km.

## 7. Demo and pitch
- **Live demo:** [https://mahak867.github.io/RakshaRide/](https://mahak867.github.io/RakshaRide/). Everything runs in your browser; nothing is sent anywhere.
- **Demo video (2 min, captioned):** [`pitch/RakshaRide-demo.mp4`](pitch/RakshaRide-demo.mp4). It runs 20 s on the problem, 70 s on the product working, and 30 s on impact and next steps. Everything shown runs from this repository.
- **Pitch deck:** [`pitch/deck.html`](pitch/deck.html) (PDF: [`pitch/RakshaRide-deck.pdf`](pitch/RakshaRide-deck.pdf)).
- **Idea submission text:** [`SUBMISSION.md`](SUBMISSION.md).

## 8. Team
| Name | Role | Built |
|---|---|---|
| Mahak Fahad Koradan ([@mahak867](https://github.com/mahak867)) | Team leader | App, server, detector, crash unit firmware |
| Roshini Ramkrishnan | Member | *(to be filled in)* |

Team name on Unstop: **RakshaRide** (2 members).

## License
MIT for our code. Third-party parts keep their own licences: Depth Anything V2 (Apache-2.0), Inter and JetBrains Mono (OFL), Leaflet (BSD-2), OpenStreetMap data (ODbL).
