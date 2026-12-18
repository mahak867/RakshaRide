# RakshaRide

**Detect the crash. Alert even without mobile data. Send the victim to a hospital that can treat them. Let any bystander raise the alarm.**

Road Safety Hackathon 2027 (PanIIT × CoERS, IIT Madras). **Theme 03: Emergency Care that Saves Crash Victims.** It mainly protects **two-wheeler riders**, who are also the focus of Theme 02.

*Theme 03 also covers how well vehicles protect the people inside them. RakshaRide does not make the bike or the helmet any safer; it only records whether the rider wore a helmet (the rider's one tap before the ride, or a bystander's answer, always with who said it) so the trauma team knows, and so eDAR (formerly iRAD) crash data carries helmet use, in the statutory "Seatbelt/ Helmet" wording.*

### Judge in 3 minutes
**[Open the judge demo](https://mahak867.github.io/RakshaRide/demo.html)**: the rider app and the hospital desk side by side in one browser tab. Everything is SIMULATED: no real SMS or hospital is contacted.
1. In the rider app (left), card **02 Demo controls**: press **Simulate crash**.
2. Let the 20 s countdown run out, or press **Send now**: the app picks a trauma hospital and asks it plus 2 backups.
3. On the hospital desk (right), the alert arrives live: open **ATMIST** for the handover and press **Accept**.
4. Open the family **tracking page** and the **bystander** report and first-aid pages from the guide.
5. Two more checks under the guide. **Phone dies after impact**: the phone sends its impact record and goes dark; the server raises the alert itself and the desk shows "phone went silent after impact" (the silence window is cut to 5 s for the demo and labelled so; the real setting is 30 s). **Show crash record**: exactly what the desk received for the current alert (place, time, peak g, speed, severity, suggested trauma response, hospital and ETA, ATMIST handover, black box), read from the desk's own feed.

### Results at a glance (best and worst, all simulated unless it says otherwise)
- **Best (synthetic):** 200/200 simulated crashes caught and 0/600 false alarms on simulated potholes, dropped phones and hard braking; impact → confirmed in 3.2 s ([RESULTS.md](results/RESULTS.md) section 1).
- **Worst (synthetic hard cases):** low-side slides caught 18% of the time; a rider rear-ended while stopped, or thrown from a bike that stays upright, 0%; a phone that falls out of its holder raises a false alarm 76% of the time, and a phone loose in a bag 12% ([STRESS.md](results/STRESS.md)).
- **Impact model, not an outcome:** median minutes from crash to trauma care on NH-16, 75.3 today → 43.2 with phone alert, crash unit and bystander report; with the assumed transfer share at 0, the phone alert's gain falls from 26.4 to 5 min ([IMPACT.md](results/IMPACT.md)).
- **No signal (simulated coverage):** with 35% of crash sites in dead zones instead of none, the share reaching trauma care within 60 min falls from 72.7% to 59.7%; an unwitnessed crash in a dead zone gets no help from RakshaRide at all ([IMPACT.md](results/IMPACT.md), no-signal section).
- **Real-world data: none yet.** 0 real rides, 0 bench logs (the crash unit is not built), the public fall dataset not obtained; night, rain and rural roads are untested ([RIDES.md](results/RIDES.md), [PUBLIC-DATA.md](results/PUBLIC-DATA.md), failure table [FAILURES.md](results/FAILURES.md)).

Evidence: [simulated detector results](results/RESULTS.md) · [failure cases](results/FAILURES.md) · [impact model of minutes to trauma care on NH-16 (simulated)](results/IMPACT.md) · [hospital trauma level and PM-RAHAT checks](docs/hospitals.md). Everything outside the Theme 03 chain (SideSight, pothole scan, navigation feeds, wearables, LiDAR) is an **optional add-on**.

*Name check:* this project is not related to [NKD9344493209/RakshaRide](https://github.com/NKD9344493209/RakshaRide) (a Smart India Hackathon 2026 app) or [Prathameshdahe/Raksharider](https://github.com/Prathameshdahe/Raksharider) (RoadWatch.AI).

| | |
|---|---|
| **Live demo (try it, no install)** | **[https://mahak867.github.io/RakshaRide/](https://mahak867.github.io/RakshaRide/)**: the full app runs in your browser. Open the [hospital desk](https://mahak867.github.io/RakshaRide/hospital.html) in a second tab to watch alerts arrive. |
| Source code | [github.com/mahak867/RakshaRide](https://github.com/mahak867/RakshaRide) (the ZIP on Google Drive is a copy of this repository) |
| Demo video (2 min) | Google Drive link added at submission · file in the repo: [`pitch/RakshaRide-demo.mp4`](pitch/RakshaRide-demo.mp4) · captions [`.srt`](pitch/RakshaRide-demo.srt) |
| Pitch deck | [`pitch/deck.html`](pitch/deck.html) (open in a browser; arrow keys) · [`pitch/RakshaRide-deck.pdf`](pitch/RakshaRide-deck.pdf) |
| Results (simulated) | [`results/RESULTS.md`](results/RESULTS.md) · impact model [`results/IMPACT.md`](results/IMPACT.md) · SideSight add-on [`results/BLINDSPOT.md`](results/BLINDSPOT.md) · alert latency and burst capacity, measured on localhost [`results/LATENCY.md`](results/LATENCY.md) · hard cases where the crash detector misses or false-alarms (slides, rear-end hits, dropped phones) [`results/STRESS.md`](results/STRESS.md) · failure cases incl. night, rain and rural roads (mostly not tested) [`results/FAILURES.md`](results/FAILURES.md) |
| Real-world testing (not started) | [`TESTING.md`](TESTING.md): protocol and tools are ready; no real rides or bench logs yet (the crash unit is not built) |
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
- **Who:** two-wheeler riders, who made up 46.2% of India's road deaths in 2024 (MoRTH 2024, via [ThePrint](https://theprint.in/economy/road-accidents-in-india-claimed-1-77-lakh-lives-in-2024/2957644/)).
- **Where:** highways and rural roads, far from trauma care (we do not quote a national rural share: the figure we had could not be traced to its source).
- **Night and early morning,** when fewer people are around to help.
- **Odisha** recorded 6,483 road deaths in 2025, about 18 a day. Its rural 108 ambulance target is 35 minutes, and 45 to 60 minutes in the KBK districts.

**Evidence.**
- **Crashes are getting deadlier:** severity rose from 21.6 to 36.3 deaths per 100 accidents between 2005 and 2024 (organiser's brief, MoRTH).
- **Locating the crash is slow:** in a highway drill, a 112 control room took **37 minutes to locate the caller** (ThePrint, "India's missing minutes").
- **Many reach the right hospital late:** in a Mumbai study of 1,181 major-trauma patients with no organised prehospital care, 70% were first taken elsewhere and transferred, and they reached tertiary care a median 5.10 h after injury against 1.52 h for those brought directly ([Dharap et al., J Postgrad Med 2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5525481); also an input of [`results/IMPACT.md`](results/IMPACT.md)).
- **Bystanders hold back:** **74% were unlikely to help** (SaveLIFE Foundation), and 84% did not know the law protects them (2018 survey).
- Sources and more figures are in [`RESEARCH.md`](RESEARCH.md). Its Round 6 table says which numbers we re-checked against their source. Three figures that table marks unverified (a 70.8% rural share, a 66.1% share aged 18–45 and "about 21% within the golden hour") were taken out of this README and SUBMISSION.md on 17 Dec 2026.

## 2. Solution overview
RakshaRide is a phone web app (no install, it works offline) plus an optional bike unit: ₹625 (Bluetooth and Wi-Fi), about ₹1,100 with the SMS module. Each part has its own user:

| Who | What they use | What it does |
|---|---|---|
| **Rider** | Rider app `/` | Detects a crash with the phone's motion sensors and runs a 20 s "I'm OK" countdown. It then alerts the right hospital. With no data, it sends a 160-character SMS code instead. It also warns before listed blackspots. |
| **Rider, on the ride** | Ride mode (Start ride) and the SOS screen `/sos.html` | A dark pocket screen that keeps the screen on, learns how the phone sits, warns if it keeps sliding or falls out, and ignores stray touches. If the screen turns off, it says that detection on the phone has stopped and for how long. After an alert, **I'm OK** adds "rider says OK" to the desk and the tracking page; it does not cancel the alert, and a message to family opens in the rider's own messaging app. The SOS screen puts Call 112, Call 108, call my contact, share my location and the nearest trauma hospital on one page, offline. |
| **Bike** (optional) | ESP32 crash unit: ₹625 (Bluetooth and Wi-Fi), about ₹1,100 with the SMS module | Reads the *bike's* tilt. If no phone answers after a crash, it sounds a siren and sends the SOS itself with the last position the phone gave it. Only the SMS version can do this with no phone and no Wi-Fi. Not yet run on a real board. |
| **Any bystander** | `/report.html`, or a QR code on the helmet or a signboard | Anyone at the scene can report in 3 taps, with no app and no name. They get a code to read out to 112, plus their legal protection under MV Act s.134A and the ₹25,000 Rahveer award. |
| **Hospital / 108 desk** | `/hospital.html` | Live pre-alert with location, severity, blood group, a golden-hour clock and a live-tracking link. A **Requests** inbox: accept or decline (with a reason) each request before its 90 s deadline, and set the hospital to accepting or diverting. Steps: Accept → Arrived → Close. |
| **CoERS / State** | `/map.html`, `/api/export/edar.csv` | A blackspot risk map, plus an eDAR (formerly iRAD) export of app-detected crashes and near-misses, made for Odisha's road-safety dashboard (not yet loaded into it). |
| **Riders in other navigation apps** (optional add-on) | `/nav.html` | Confirmed, still-open road hazards as GPX (OsmAnd, Organic Maps), KML (Google My Maps, Google Earth), a Waze CIFS feed for a road authority in Waze for Cities, and a speed-breaker review list for OpenStreetMap mappers. We found no way for a third party to add hazards to Google Maps itself. What each app accepts: [`docs/navigation-addon.md`](docs/navigation-addon.md). |

Also included (optional add-on, outside the Theme 03 core): the same motion sensors (phone and frame unit) report **potholes, speed breakers and rough road** (`lib/bump.js`), tuned and tested on simulated rides only; a hazard reaches the map and the road authority only after 3 independent riders confirm it, and counts as fixed only after 5 clean passes by 3 riders. A camera **pothole scan** (`/scan.html`) gives approximate depth with a 25 cm ground grid, using a depth model that runs in the browser. It is a minor hazard layer, not the core of the project. On phones with real depth it measures in metres instead: size, depth and volume from a LiDAR iPhone Pro / iPad Pro (a small iOS module in `ios/RakshaRideDepth`, or a PLY/OBJ export from a scanner app), or live through WebXR depth in Chrome on ARCore Android phones ([prior-art 2.11](research/prior-art.md#211-depth-sensor-lidar--time-of-flight-pothole-measurement)). The iOS module has not been compiled and the WebXR mode has not been run on a phone; depth results so far are simulated.

**Added in the latest round** (details and status in section 3):
- **Provisional impact record:** at the first sign of an impact the phone can send a small record (place, time, peak g, speed, nothing personal). The server holds it and shows it to nobody; "I'm OK" withdraws it and it is deleted; the finished countdown's SOS replaces it. If the phone goes silent (no heartbeat for 30 s) the server raises the alert itself, marked "phone went silent after impact". The rider app sends it (`lib/impact-record.js`), on the live demo too; the judge demo's **Phone dies after impact** shows the server raising the alert. Tested in Node against the API rules and the live-demo backend; it has not yet run on a real phone in a real crash.
- **Nearby helpers (opt-in):** anyone trained in first aid, or simply willing to stop, can opt in on `/helper.html` (linked from the first-aid page). When an SOS, a "phone went silent" alert or a bystander report is raised, the nearest 5 opted-in helpers within 2 km get a one-way notice on that page: how far away it is and the kind of alert, with the first-aid steps and the Good Samaritan protection (MV Act s.134A). Only a helper who taps **I'm going** gets the exact place and a directions link; the hospital desk sees just "Nearby helpers: notified N, going M". Privacy: no name, no phone number, no account; the server keeps an approximate place (snapped to a grid of about 400 m), whether the person says they are trained, and an end time (12 h at most), and never sends a helper's place to riders, families, desks or the public. Limits: 5 helpers per alert, 3 notices per helper per hour, no second notice for what is probably the same crash, opt-ins rate-limited. The page must be open to receive notices (no push messages yet). Helpers are not verified, and **this has not been tested with real helpers**; the judge demo's helpers are SIMULATED and labelled so. `lib/helpers.js`, `tests/helpers.test.js`.
- **Desk links and signed alerts:** hospital and road-authority desks can be limited to their own alerts by a secret desk link (only its SHA-256 hash is stored), and a registered phone can sign its alerts with HMAC-SHA256 (`lib/sign.js`). Built and tested; not yet switched on in `server/server.js` or the live demo, where desks stay open.
- **Six languages:** the crash countdown in the rider app reads and speaks in English, Hindi, Odia, Tamil, Telugu or Bengali (`lib/i18n.js`). Every language other than English was machine-drafted and is waiting for review by a native speaker.
- **Simulated 108 fleet:** the hospital desk shows which ambulance would go, from 6 made-up units based at listed hospitals, always labelled SIMULATED (`lib/ambulance.js`). It is not Odisha's 108 fleet.
- **Road travel times:** where an OSRM road-time matrix is present (`data/eta-matrix.json`), ETAs follow real roads and say so; otherwise they stay the labelled straight-line estimate (`lib/eta.js`). The matrix is committed (generated 2026-12-18 with `tools/osrm-matrix.js`: 26 sample points every 2 km along NH-16 Cuttack–Khordha × 17 hospitals, both directions; the AMRI column was later removed when AMRI was merged into Manipal, leaving 16). Crashes within 1.5 km of a sample point get a road time; elsewhere the straight-line estimate remains. The script's corridor check skips two blackspots (Palasuni Chhak, Rasulgarh): OSRM's fastest route passes about 4 km from them.
- **eDAR (formerly iRAD) and eCall:** the eDAR export now pre-fills reporting time, number injured, suggested severity, mode of transport and hospitalization delay, and the alert is mapped against Europe's eCall minimum set of data ([`docs/edar.md`](docs/edar.md)). Three columns use the CMV (Fifth Amendment) Rules 2022 form wording: "Seatbelt/ Helmet" (Yes / No / Not Known), "Source of Information" (Good Samaritan for bystander reports) and "Mode of Transport" (108 Ambulance). The old `/api/export/irad.csv` address still works.
- **112 fallback on the rider's SOS result:** one-tap Call 112 (`tel:112`), a pre-filled SMS with the location to 112 and to the emergency contact, and a short script to read out on the call (`lib/call112.js`). Nothing dials or sends without a tap. The bystander report page has a Call 112 link at the top.
- **ERSS 112 push: a proposal only** ([`docs/erss-push.md`](docs/erss-push.md)): a JSON payload we suggest for ERSS 2.0's push API (MHA defines no fields), with NHAI's 1 / 2 / 10 min clocks and 1033 for national highways. No integration exists.
- **Helmet use in the handover and the export:** the rider app asks "Helmet on for this ride?" (one tap, Yes / No, cleared when the ride stops) and sends the answer with the SOS and the impact record; the bystander report asks the same with "Can't tell". The ATMIST and SBAR handovers say "helmet worn (per rider)", "no helmet (per bystander)", "helmet unknown", or both answers when they disagree, and never change the suggested trauma tier. The iRAD-style export adds `helmet_use` and `helmet_reported_by` (our names: not checked against the iRAD schema). The SMS fallback code and the crash unit do not carry it.
- **NEMSIS export and SBAR handover:** desks can export alerts under the US ambulance data standard's crash-notification fields (`GET /api/export/nemsis.json`, codes marked as suggestions, `lib/nemsis.js`), and the hospital desk shows a WHO Basic Emergency Care style SBAR handover where anything not checked reads "not assessed" (`lib/handover.js`). Sources and licences: `research/public-resources.md`.

**Optional add-on: SideSight (truck blind spots).** Theme 03 stays the headline; SideSight is the one piece of prevention, built on the same crash unit. Receivers on a truck hear the rider unit's Bluetooth beacon and compare signal strength to pick a blind-spot zone; ultrasonic sensors see riders who carry nothing. The driver gets a light, and a buzzer when indicating or moving towards the rider; the rider's unit buzzes and the rider app shows a banner ("You are in a truck's blind spot"). The truck cab page is `/truck.html`: a 3D road view behind the truck (lane lines, the truck, nearby riders, and each blind-spot zone lit orange or yellow when a rider is in it, with the truck's own path bending the way the driver indicates and a small top-view map). It is drawn by `lib/cabview.js` on a plain canvas, in RakshaRide's own style; the layout was inspired by open driving-visualisation demos (romizone/teslaway, standardagents/jevpilot, Uber's streetscape.gl), and no code was copied from them. **Every SideSight number is SIMULATED** ([`results/BLINDSPOT.md`](results/BLINDSPOT.md)); nothing has been measured on a truck. Design, costs and bench test: [`docs/blindspot.md`](docs/blindspot.md).

### Prior art: what isn't new
Crash detection, a crash alert and a hospital finder are not new, and we do not claim them. Judges of this hackathon have seen and rewarded most of them before:
- **CoERS's own earlier winners.** At the CoERS national ADAS hackathon (finale December 2023), first place went to **Safety Guardians**, a two-wheeler IMU system that detects rash riding and a likely crash when the bike falls and alerts by phone; **Tons of Tech** (2nd runner-up) tracked ambulances by radio and changed traffic signals on their route, a green corridor ([IIT Madras press release](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-centre-excellence-road-safety-concludes-national)). At **Hackcidents 2023** (IIT Madras with RNTBCI), the winner measured a collision's shock wave and sent location, time and victim details to hospitals, police and family ([IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/pothole-location-alerts-drowsiness-detectors-teams-come)). The BIMSTEC hackathon (July 2026) set "RoadSoS", location-based access to trauma centres and ambulances, as a problem, and its teams used phone motion sensors to detect crashes ([IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-brings-bimstec-nations-together-its-first-ever)).
- **A low-cost crash box with SMS:** Team Dhruva's "Cognitio" at Smart India Hackathon 2019, accelerometer + gyroscope + GPS + GSM sending an SOS, with a mass-production cost estimate of about ₹1,000 ([YourStory](https://yourstory.com/2019/08/team-dhruva-smart-india-hackathon-bike-crash-alert)). Our ₹625–₹1,100 unit is at the same price point.
- **Calling hospitals until one accepts:** Atempo's "Medicall" (Top 3, Google Solution Challenge 2025 APAC) ranks hospitals, calls them by automated voice with a symptom summary and connects to the first that accepts, with no app at the hospital ([Google Korea blog](https://blog.google/intl/ko-kr/company-news/outreach-initiatives/2025-solution-challenge-atempo/)).
- **Phones that call 112 after a crash:** Google Pixel ([Pixel help, India English](https://support.google.com/pixelphone/answer/7055029?hl=en-IN); India supported since October 2023, [Digit](https://www.digit.in/news/mobile-phones/google-pixel-car-crash-detection-now-available-in-india-heres-how-it-works.html)) and Apple iPhone 14 and later ([Apple](https://support.apple.com/or-in/104959)) detect a car crash and call emergency services with the location. Both are built for cars, not two-wheelers.
- **Two-wheeler crash alerts from the maker:** Ather (AtherStack 7, automated SMS with live location to up to 3 contacts, [Ather forum](https://forum.atherenergy.com/t/safer-rides-smarter-protection-with-atherstack-7/427096)), TVS SmartXonnect ([Autocar Professional](https://www.autocarpro.in/news-national/tvs-launches-apache-rtr-200-4v-with-smartxonnect-tech-and-crash-alert-system-44267)) and Hero Connect ([MotorOctane](https://motoroctane.com/?p=203126)) alert the rider's emergency contacts (Hero also the owner), on specific models; we found none that contacts a hospital.
- **Nearby volunteers:** the government's **112 India** app sends a manual SOS to the state control room and forwards it to nearby online volunteers ([App Store listing](https://apps.apple.com/in/app/112-india/id1441951304)). Our opt-in nearby helpers are the same idea.
- In this year's hackathon, other public entries also pick a trauma-capable hospital, ask several hospitals at once, or escalate when the phone's heartbeat stops. We claim the combination below running end to end, not any single piece. More prior art: [`research/prior-art.md`](research/prior-art.md).

### What RakshaRide adds
What the repository does today (a prototype; everything here is tested in Node and the browser demo, not in the field):
- **A trauma-capable hospital, asked to accept, with backups at the same time.** A critical patient goes to trauma level 1 or 2 by arrival time (else "stabilise, then transfer"); the primary and 2 backups are asked at once, each with 90 s to accept or decline with a reason, and the first to accept gets the patient; if none does, the next 2 are asked, then "call 108 / 112" (`lib/triage.js`, `lib/requests.js`). Limits: no hospital is onboarded, ETAs are straight line × 1.35, 8 of 17 trauma levels are assumed and PM-RAHAT status is confirmed for 1 of 17 ([docs/hospitals.md](docs/hospitals.md)).
- **The server raises the alert if the phone dies after impact.** The phone sends a provisional impact record at the first sign of a crash plus a heartbeat; after 30 s of silence the server raises the alert itself, marked "phone went silent after impact" (`lib/impact-record.js`, `/api/provisional`). Not yet run on a real phone in a real crash.
- **The victim needs no app.** Any passer-by can raise the same hospital alert from a 3-tap web page (link or helmet QR), with no name, and is shown the Good Samaritan protection (MV Act s.134A) (`public/report.html`).
- **A structured handover before arrival.** The hospital desk gets an ATMIST and an SBAR handover with the crash black box (last 15 s of g-force and speed), blood group and helmet use with who reported it (`lib/handover.js`, `lib/blackbox.js`).
- **Data in the state's format.** An eDAR (formerly iRAD) CSV export, its fields mapped to the iRAD User Manual and the CMV (Fifth Amendment) Rules 2022 forms ([docs/edar.md](docs/edar.md)); nothing is uploaded automatically.
- **A retrofit unit and a no-data path.** A ₹625 crash unit (about ₹1,100 with the SMS module) sends a checksummed SMS code that a spare Android phone running a free forwarder app passes to the server (`docs/sms-gateway.md`; not yet tested with a live SMS). With no signal at all, a passer-by's Chrome on Android can read the unit's record over Bluetooth and upload it later (assisted carry-out, not a mesh; not yet tested on hardware).

## 3. How it works
```
 phone sensors ─┐                       ┌─> hospital desk (live, SSE) ──> Accept / Arrived / Close
 ESP32 unit ────┼─> two-stage detector ─┤
 (BLE)          │   + 20 s countdown    ├─> live tracking link (no login, expires in 6 h)
 bystander  ────┘                       ├─> trauma-aware hospital choice (lib/triage.js)
 web report         data ──> /api/incidents   └─> eDAR CSV, risk map
                    no data ─> SMS "GHC2|lat,lon|t|S|blood|id|crc" ─> SMS gateway phone ─> /api/sms-gateway (docs/sms-gateway.md)
```
| Piece | File | Approach |
|---|---|---|
| Crash detector | `lib/detector.js` | **Stage 1:** an impact of 4 g or more while moving above 15 km/h. **Stage 2:** within 6 s, the phone tilts 50° or more and stays still for 2.5 s. This rejects potholes, drops and hard braking. Hard braking (0.55 g or more) is logged as a near-miss. |
| Crash unit | `hardware/crash-unit/` | The same two stages on an MPU6050 mounted on the frame, with an ESP32 and BLE to the app. After 15 s with no phone answer it sounds a siren and sends the SOS by SIM800L SMS or Wi-Fi. The logic lives in `crash_logic.h`, which is tested on a laptop and matched exactly by `lib/unit-sim.js`. |
| Hospital requests | `lib/requests.js` | Each alert is sent to the top-ranked suitable hospital and 2 backups, each with a 90 s deadline (fan-out, deadline and reach are data). The first to accept gets the patient: if it is a backup, the destination and ETA switch to it, and the others are told "covered elsewhere". Declines need a reason (no trauma bay, no surgeon, no ICU bed, no blood of that group, other). No answer in time, or all declined: the next 2 on the ranked list are asked; when the list runs out the rider app and the family page say "no hospital confirmed: call 108 / 112". Hospitals set to *diverting* are skipped. The old one-button Accept counts as the primary accepting. Every request and answer goes into the timeline and the desk metrics (time to first acceptance, declines by reason, escalations). **This is a demo protocol:** desks are not authenticated, and a real deployment needs each hospital onboarded with a verified contact channel. |
| Crash black box | `lib/blackbox.js` | The rider app keeps the last 15 s of motion at 10 rows a second (peak g in each tenth of a second, GPS speed, tilt from the riding position), freezes it when a crash is confirmed and sends it with the SOS (about 3 KB). The server validates and caps it (150 rows), the desk draws it in the ATMIST card, and it supplies the speed before impact when the detector sent none. Phone sensor data only, not a measurement of the rider's body. |
| Wearable heart rate (optional add-on) | `lib/wearable.js`, `public/index.html`, `public/hospital.html`, `ios/RakshaRideWatch/` | A Bluetooth heart-rate strap or a watch in "broadcast heart rate" mode connects to the rider app (Web Bluetooth, Chrome/Edge; not iPhone). An SOS carries the last 2 minutes; live readings follow with the location while the alert is open. The desk shows them in the ATMIST Signs row as the rider's own device reading, not clinically verified; they never change the trauma-team suggestion, only add "check" notes. Apple Watch needs the native companion (HealthKit workout session, optional fall-detection entitlement), which is written but never built. A labelled simulated band runs the demo. Device matrix and privacy: [`docs/wearables.md`](docs/wearables.md). |
| Ride mode | `lib/ridemode.js`, `public/index.html` | Pocket calibration (3 s at rest), a "phone not secured" check (repeated slides to a new orientation while moving), a drop guard (free fall then landing; it prompts "phone dropped?" only when GPS says the phone is still moving and never stops an SOS), a pause tracker for screen-off gaps, and the countdown's siren, vibration and voice cues. Browser limits and the native path: [`docs/native-ride-mode.md`](docs/native-ride-mode.md). |
| SOS screen | `public/sos.html`, `public/manifest.webmanifest` | One glanceable page, cached offline. On Android, long-press the installed app icon for "SOS screen", "Call 112" and "Start ride". A page cannot dial by itself, so every call is one tap. |
| Hospital choice | `lib/triage.js`, `lib/requests.js` | Distance × 1.35 at 45 km/h. A critical patient goes to trauma level 1 or 2, unless that is more than 30 min further than the nearest hospital, in which case the plan is "stabilise, then transfer". A PM-RAHAT-designated hospital (free treatment up to ₹1.5 lakh per victim for 7 days, [PIB, 14 Feb 2026](https://pib.gov.in/PressReleasePage.aspx?PRID=2228172)) is preferred only if it is at most 5 min (critical) or 10 min (other) further; unknown status is never excluded. So far 1 of 16 hospitals is confirmed designated, from its own website; official empanelment lists are still to be checked. Dated caveats (a 2024 CAG audit for DHH Puri and DHH Bhadrak, a 30 Oct 2025 news report for Capital Hospital's trauma centre) take a hospital out for the patients it reportedly cannot treat, and a desk can mark CT, ICU or operating theatre unavailable, which moves an alert headed there to the next capable hospital. Every nearer hospital passed over is shown with why, to the rider and the desk. Trauma levels, caveats and PM-RAHAT status, with sources: [docs/hospitals.md](docs/hospitals.md). **Odisha context:** on 10 Dec 2026 Odisha allowed 108 ambulances to take road-accident victims to the nearest AB PM-JAY / GJAY-empanelled private hospital, not only government ones ([OdishaBytes, 10 Dec 2026](https://odishabytes.com/odisha-allows-108-ambulances-to-transport-road-accident-victims-to-empanelled-private-hospitals/amp/), a news report; the order itself was not found). RakshaRide's hospital pick is advice to 108 dispatch and the desk, not a replacement for 108's own choice. |
| API rules | `lib/core.js` | One module for every endpoint: incidents, SMS inbound, bystander reports, tracking, the risk grid, profiles and the eDAR (formerly iRAD) CSV. Rate limits per device, input cleaning, and retention (photos 30 days, tracks 24 h). If the app, the SMS and the crash unit all report one crash, it keeps one. |
| Server | `server/server.js` | Node 18 with no dependencies and a JSON store. Serves the app, runs `lib/core.js` and streams alerts to hospitals (SSE). |
| Live demo | `public/static-backend.js`, `tools/build-static.js` | The GitHub Pages build runs the same `lib/core.js` inside the browser (localStorage, tabs linked by BroadcastChannel), so judges can try everything without a server. |
| Field test | `lib/ride-log.js`, `tools/replay-rides.js` | The app records real rides (and the crash unit streams raw data over USB with `D,1`). Replaying them through the detector measures false alarms per 100 km. See [`TESTING.md`](TESTING.md). |
| Offline | `public/sw.js` | A service worker keeps the app, the detector and the hospital list working with no data. |
| Pothole scan (optional add-on) | `lib/scan.js`, `public/scan.html` | Depth Anything V2 (transformers.js) gives relative depth. It is fitted to the road plane worked out from the phone's tilt and holding height, which gives centimetres on a true-scale grid. |
| Depth-sensor (LiDAR) scan (optional add-on) | `lib/pointcloud.js`, `public/scan.html`, `ios/RakshaRideDepth/` | Metric depth (ARKit LiDAR, WebXR / ARCore depth, or an imported PLY/OBJ): seeded RANSAC road plane, depth below it, segmentation, then width, length, depth, volume and a cold-mix quantity for the authority's work order. The iOS module and the live Android mode are not yet run on a device. |
| Provisional impact record | `lib/core.js` (`/api/provisional`), `lib/impact-record.js` (rider app), `tests/provisional.test.js`, `tests/impact-record.test.js`, `tests/static-backend.test.js` | Sent at the detector's stage 1 (impact while moving), with a heartbeat every 5 s during the check and countdown. Withdrawn and deleted on "I'm OK"; replaced by the SOS when the countdown ends. No heartbeat for 30 s, or neither SOS nor cancel 90 s after impact: the server raises the alert itself ("phone went silent after impact", severity treated as serious). A later SOS for the same crash is merged into it; a late "I'm OK" is shown to the desk but never closes the alert. The rider app sends the record from the phone's detector and the crash unit's impact message (never with "force offline"), and the countdown's SOS names it so the server replaces it. The live demo backend runs the same rules in the browser; only there may a record ask for a shorter silence window (5 s for the judge demo, labelled DEMO timing on the desk), and the Node server always uses 30 s. |
| Nearby helpers (opt-in) | `lib/helpers.js`, `lib/core.js` (`/api/helpers`), `public/helper.html`, `tests/helpers.test.js` | Opt-in with an approximate place (grid of about 0.004°, about 400 m), a "trained in first aid" tick and a 12 h end; a secret key, kept only as a SHA-256 hash, reads that helper's own notices. A new alert notifies the nearest 5 live opt-ins within 2 km (real helpers before SIMULATED ones; a TEST alert reaches no real helper), at most 3 notices per helper per hour, none for a crash within 500 m of one already sent in the last hour. The live stream carries only a data-free "check now" nudge; each helper page fetches its own notices with its key. "I'm going" (open for 1 h, while the alert is open) returns the alert's place and a directions link and adds one to the desk's "going" count. A bystander report that is the same crash as an alert already on the desk does not notify again. `RR_SIM_HELPERS=0` refuses SIMULATED helpers on the Node server. Untested with real helpers. |
| Desk links, device signatures | `lib/core.js`, `lib/sign.js`, `tests/sign.test.js` | Desk links: a secret token per hospital, per control room ("every hospital") or for the road authority, sent as a bearer header, cookie or (for the live stream) query; only SHA-256 hashes are kept, and a hospital desk sees only alerts it is involved in. Device signatures: HMAC-SHA256 over method, path, time, nonce and raw body, refused if more than 5 min off or replayed. Both are optional and off by default; `server/server.js` and the live demo do not turn them on yet. |
| Interface languages | `lib/i18n.js`, `tests/i18n.test.js` | English, Hindi, Odia, Tamil, Telugu, Bengali, the same list as the first-aid guide. Used now by the rider app's crash countdown (text and speech); strings for the SOS screen and bystander page are drafted but those pages do not load them yet. **Non-English text is machine-drafted and pending native review.** |
| Simulated 108 fleet | `lib/ambulance.js`, `public/hospital.html` | **SIMULATED.** Six made-up units at listed hospitals; the nearest free unit by travel time is assigned and shown on the desk. Turn off with `RR_SIM_FLEET=0`. A real deployment would use the 108 operator's own dispatch feed instead. |
| Road travel times | `lib/eta.js`, `tests/eta.test.js` | Reads an OSRM table (car profile, OpenStreetMap roads) from `data/eta-matrix.json` for sample points along NH-16 Cuttack–Khordha. A crash within 1.5 km of a sample point gets a road time, labelled "OSRM car travel time, no traffic"; anything else gets the straight-line estimate, labelled as such. The script that builds the matrix, `tools/osrm-matrix.js`, is in the repository (tested offline with made-up responses in `tests/osrm-matrix.test.js`); the matrix itself, `data/eta-matrix.json`, is committed. To rebuild it: `node tools/osrm-matrix.js` on a machine with internet (`--dry-run` prints the plan and the request URLs without fetching anything). It makes one route request and a handful of small table requests, one at a time, and writes nothing if any value is missing or wrong. |
| eDAR (formerly iRAD) export, eCall alignment | `lib/core.js` (`/api/export/edar.csv`; the old `irad.csv` address still works), `lib/edar.js`, [`docs/edar.md`](docs/edar.md) | One row per alert with crash and reporting time, location, injured count, suggested severity (never "fatal"), vehicle type, mode of transport and hospitalization delay, each mapped to the iRAD User Manual field it helps a police data collector fill. The alert also carries what eCall's minimum set of data (EN 15722, RFC 8147 over IP) treats as the minimum; RakshaRide is not an eCall system and is not certified. Nothing is uploaded to eDAR automatically. |
| Assisted carry-out over Bluetooth | `lib/carryout.js`, `public/report.html`, `lib/core.js` (`/api/carryout`), `hardware/crash-unit/crash-unit.ino` (`USE_CARRYOUT`), `tests/carryout.test.js` | With no signal at the crash, a passer-by's phone (Chrome on Android) reads the crash unit's record over Bluetooth and uploads it once it is online. Not a mesh. **Not yet tested on hardware.** See [below](#assisted-carry-out-over-bluetooth). |
| SideSight (optional add-on) | `lib/blindspot.js`, `lib/cabview.js`, `hardware/truck-unit/`, `public/truck.html`, `tests/blindspot.test.js`, `tests/cabview.test.js` | Zone logic in one C++ header with a line-by-line JS port; the test compiles a replay and checks both give identical output on 33 simulated passes. Zones are picked by comparing receivers, never by turning signal strength into metres. Ultrasonic echoes alone give only a caution, at 30 km/h or less. **Simulated only** ([`results/BLINDSPOT.md`](results/BLINDSPOT.md)). |

### Assisted carry-out over Bluetooth
**What it is.** When no phone answers the crash unit within 15 s, the unit sounds its siren and sends the SMS itself. That SMS goes out blind (the SIM800L gives no delivery report), and on a stretch with no signal it cannot go at all. So the unit also offers the crash record over Bluetooth: it advertises a second BLE GATT service (`6e1a0010-7c3a-4b8e-9a51-6f2d0c0ffee1`, device name `RakshaRide-Unit`) with one read-only characteristic (`6e1a0011-…`) that holds the same `GHC1|lat,lon|time|severity|blood|id` code as the SMS.

A passer-by opens the bystander page (`report.html`, no app, no login) and taps **Read a crash unit nearby (Bluetooth)**. The button appears only when the browser has Web Bluetooth. Chrome's device list shows only units that are offering a record, and one tap on the unit reads it. The page decodes the code with the same decoder the server uses for SMS (`lib/triage.js`) and shows the severity, the place, the crash time and the unit ID. It keeps the record in that browser (localStorage) and posts it to `/api/carryout` as soon as the phone is online: when the page loads, when the browser reports it is back online, and every 30 s while a record waits. The server raises it as a crash-unit alert, or merges it into the alert already raised for the same crash (the same unit within 2 minutes, or that unit's open alert when the unit never learned the time). The alert's timeline says the record was carried out and how many minutes after the read it arrived. If the unit never had a GPS fix from the rider's phone, its code says `0,0`; the reading phone's own location is used instead, and the desk is told so.

**What it is not.** It is not a mesh and not a relay between phones. Web Bluetooth only lets a page connect out to a device (the central role). A page cannot advertise or act as a peripheral, and scanning for adverts (`requestLEScan`, `watchAdvertisements()`) is still future work or behind a flag ([Chrome for Developers](https://developer.chrome.com/docs/capabilities/bluetooth), [implementation status](https://raw.githubusercontent.com/whatwg/bluetooth/main/implementation-status.md)). So every carry-out needs a person near the bike who taps once.

**Browsers.** It works in Chrome on Android and in desktop Chrome. It does not work in Safari on iPhone or iPad, or in Firefox ([caniuse: Web Bluetooth](https://caniuse.com/web-bluetooth)); on those browsers the button is hidden and the rest of the report page works as before. The third-party iOS browser Bluefy adds Web Bluetooth ([App Store](https://apps.apple.com/app/id1492822055)), but we have not tried it.

**Limits.**
- **Not yet tested on hardware.** The firmware compiles in CI on ESP32 cores 3.3.10 and 4.0.0, which have different BLE APIs. The read, decode, keep and upload logic is tested in Node with a faked Bluetooth read (`tests/carryout.test.js`), and the API is tested against `lib/core.js`. Screenshot 35 uses a stubbed `navigator.bluetooth` that serves a device labelled "SIMULATED stub". Range and battery draw have not been measured.
- The unit stops offering the record after 3 hours (`CARRY_MAX_MIN`), or when the rider cancels on the unit or the phone while the alarm is still on (the first minute). By default it offers the record only when no phone took over. Set `CARRY_ALWAYS 1` to offer it after every confirmed crash; `USE_CARRYOUT 0` leaves it out.
- The BLE link is open, with no pairing (as for the rest of the unit). Anyone nearby can read the record: place, time, severity and unit ID, the same as the SMS. There is no name in it.
- The record waits in the passer-by's browser. If they close the page before they are back online, it is sent the next time they open the report page with a connection. Background upload from the service worker is not built.

**Prior art, credited.** CrashRelay, another Theme 03 entry, relays the alert out of a no-signal stretch over BLE store-and-forward through passing app users or roadside ESP32 boxes ([AAGAM17/crashrelay](https://github.com/AAGAM17/crashrelay), seen in the team's rival notes, December 2026; we have not run its code). Native BLE mesh apps and protocols did this first: Bridgefy's mesh SDK ([Wikipedia](https://en.wikipedia.org/wiki/Bridgefy)), the Ocean Sentinels Android BLE mesh ([write-up](https://dev.to/gowshik/when-disasters-strike-cell-towers-fall-first-so-i-built-a-mesh-network-for-coastal-communities-4gn9)), the Shadow Guardian SOS mesh at FOSS Hack 2026 ([project page](https://fossunited.org/hack/fosshack26/p/2bephl2svd)), MeshSOS ([GitHub](https://github.com/bhavyejain/MeshSOS)) and the expired IETF draft OEPB for authenticated emergency alerts over BLE, LoRa and Wi-Fi Direct ([draft-sharma-oepb-00](https://datatracker.ietf.org/doc/html/draft-sharma-oepb-00)). RakshaRide's version is narrower: one hop, from the crash unit to a web page, with a person tapping. It needs no app install. These sources were read for the team's research notes on 17 Dec 2026; the claims in them are the authors' own and not checked by us.

## 4. Setup and run
**Software** (Node 18+, no `npm install` needed):
```bash
npm start
```
Then open http://localhost:8080.
```bash
npm test
```
`npm test` runs 342 tests: the detector and its synthetic hard cases, triage, server and API rules (rate limits, retention, input cleaning), nearby-helper opt-ins (radius, cap, expiry, privacy), provisional impact records (server, rider-app client and the live-demo backend in two simulated tabs), desk links and device signatures, road travel times, the simulated 108 fleet, the impact model and its no-signal coverage sensitivity, interface languages, pothole scan, road bumps, navigation-app feeds, wearable heart rate, first aid, ride logs, ride mode (on simulated traces), the 3D truck cab view, alert latency, and the C++/JS match for the crash unit and the SideSight zone logic (those two need `g++`).
```bash
node tools/sim-impact.js
node tools/eval-blindspot.js
```
These regenerate `results/IMPACT.md` (impact model) and `results/BLINDSPOT.md` (SideSight, simulated).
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
- `/map.html` is the risk map. `/nav.html` is the navigation add-on (hazard feeds for other apps). `/scan.html` is the pothole scan. `/track.html?t=…` is the live tracking page. `/truck.html` is the SideSight truck cab display (optional add-on; plays simulated passes, or connects to a truck unit over Web Bluetooth).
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
| 16 Odisha hospitals | Public hospital information; coordinates from Wikidata and OpenStreetMap Nominatim (`tools/geocode.py`) | Real names and places (AMRI Bhubaneswar and Manipal Bhubaneswar, listed twice before, are one hospital since a May 2024 rebrand and are now one entry). Trauma level: 5 from the MoHFW trauma care programme, 4 from a 2022 news report of the state list, 7 still assumed from hospital type. PM-RAHAT designation: 1 confirmed (AIIMS Bhubaneswar, its own site), 15 unverified because the official empanelment lists could not be reached from our checks. PM-JAY / GJAY empanelment: 7 leads from an undated state-scheme (BSKY) list, none confirmed. Sources and dates: [docs/hospitals.md](docs/hospitals.md). GMCH Puri has no coordinates yet. |
| 16 listed Odisha blackspots | Odisha State Transport Authority accident-prone spots around Bhubaneswar and Khordha, as reported by Sambad English (data from about 2019–20) | 13 placed on the map at **approximate place centres**, not exact junctions; 3 not yet located. The list needs refreshing from iRAD. |
| Sensor traces | `syntheticTrace()` in `lib/detector.js` | **Synthetic (simulated).** No real crash recordings yet. |
| Pothole sample scenes | Computer-generated, labelled as such on the image | **Not real photos.** |
| Depth model | Depth Anything V2 Small (Apache-2.0), loaded via transformers.js | Third-party model. |
| 108 ambulance fleet | `SIM_UNITS` in `lib/ambulance.js` | **Simulated.** Six made-up units at listed hospitals; not Odisha's 108 fleet. |
| Road travel times | OSRM table on OpenStreetMap roads (`data/eta-matrix.json`) | Generated 2026-12-18 from the public OSRM demo server (car profile, no traffic: closer to a lower bound than a forecast). Crashes away from the NH-16 sample points keep the labelled straight-line estimate. |
| Impact model inputs | `tools/sim-impact.js`, each input with its source or "no source" in [`results/IMPACT.md`](results/IMPACT.md) | **Assumptions.** A model, not outcome data. |
| SideSight radio and ultrasonic signals | `syntheticPass()` in `lib/blindspot.js` | **Simulated.** Nothing measured on a truck. |

Third-party sources, standards and their licences are listed in [Credits and licences](#credits-and-licences). There are no npm dependencies.

**Components (crash unit, optional).** **₹625 (Bluetooth and Wi-Fi), about ₹1,100 with the SMS module.** Base unit: ESP32 DevKit ₹350, MPU6050 ₹120, buzzer ₹20, push button ₹5, buck converter ₹80, enclosure ₹50. A SIM800L SMS module with its own supply adds about ₹450; only that version can send an alert with no phone and no Wi-Fi. The full list is in [`hardware/README.md`](hardware/README.md#parts).

**SideSight truck kit (optional add-on).** About ₹4,400 per truck (7 ESP32 receivers, 3 JSN-SR04T ultrasonic sensors, buzzer, LEDs and boxes), rough retail estimates not checked against a seller; ₹0 extra on the rider side, because the crash unit already has the radio. A bench prototype needs 2–3 ESP32s ([`docs/blindspot.md`](docs/blindspot.md)).

**Running cost.** The server runs on a ₹500/month VPS. An SMS gateway costs about ₹0.15 per SOS. Riders and bystanders pay nothing.

**Build photos.** None yet: the crash unit has not been assembled. Photos of the real build will be added after the bench test in [`hardware/README.md`](hardware/README.md).

**Who runs it after the pilot (our proposal; no agency has committed to it).**
| Who | What they would run | What it takes |
|---|---|---|
| Odisha's ERSS-112 / 108 control room | The hospital-desk view for every hospital, and the escalation when no hospital confirms | A login for the desk (desk links are built, not switched on), and a link to the 108 operator's own dispatch feed in place of the simulated fleet |
| Trauma hospitals (for example SCB Cuttack, AIIMS Bhubaneswar) | Their own desk: accept or decline within 90 s, set "diverting" | Each hospital onboarded with a verified contact, and its trauma level and PM-RAHAT status confirmed |
| State transport or health department (or a body it names) | The server and the SMS gateway | About ₹500 a month for the server and about ₹0.15 per SMS SOS, plus someone to keep the hospital and blackspot lists current |
| CoERS / eDAR (formerly iRAD) team | The eDAR export and the risk map | Agreeing the export fields; nothing is uploaded to eDAR automatically today |
| Riders, fleets and two-wheeler dealers | The free web app, and the optional ₹625–₹1,100 bike unit | No install; dealers or fleets could fit the unit |

## 6. Results
The full tables are in [`results/RESULTS.md`](results/RESULTS.md). All of these results are on **simulated (synthetic) data**, not real rides or real crashes:

| Test | Result |
|---|---|
| Phone detector, 800 simulated traces at 20–80 km/h | 200/200 simulated crashes caught. 0/600 false alarms on potholes, drops and hard braking. Impact → confirmed in 3.2 s. These are clean textbook traces; the hard cases in the next row are where it breaks. |
| Phone detector, hard cases (3,300 synthetic runs at 20, 40, 60 km/h, [`results/STRESS.md`](results/STRESS.md)) | Before / after the lean and check-in routes (added 17 Dec 2026). Caught: low-side slide 18% / 100%, high-side crash 69% / 100%, fall then rider gets up 96% / 100%, rider thrown from a bike that stays upright 0% / 0% alert but 83% "Are you OK?" check-in, rear-ended at a signal 0% / 8%. False alarms: phone loose in a bag 12% / **23%** (worse) plus 1% check-ins, phone falls out of the holder 76% / 76% plus 3% check-ins (the countdown is the guard); none on fast speed breakers, broken road or the side stand. **The routes were designed while looking at these same synthetic traces**, so the "after" numbers show the logic works, not real-world accuracy; a held-out test on public data is still to do. |
| Crash unit logic, 1,000 simulated scenarios | 200/200 simulated crashes caught, 0/600 false alarms. With the phone broken, the unit sent the SOS itself in 200/200 runs. |
| Firmware | Compiles for ESP32 Arduino cores 3.3.10 and 4.0.0 (plain 88% of flash; Wi-Fi build uses the Huge APP partition). The C++ logic gives identical output to the JS simulator. |
| Pothole depth from the camera (simulated depth maps, 3–12 cm) | Mean error 0.4–0.5 cm. It rises to 1.3 cm if the phone is held 20 cm higher than assumed. 0/30 false potholes on a flat road. |
| Depth-sensor scan (simulated 256 × 192 depth maps, 192 potholes) | Mean depth error 0.0–0.5 cm, size 0.5–2.6 cm, volume 0.8–7.4 %; 0/30 false potholes. Simulated sensor noise only; phone LiDAR is about ±1 cm in published tests ([prior-art 2.11](research/prior-art.md#211-depth-sensor-lidar--time-of-flight-pothole-measurement)). |
| SOS SMS | 113 characters, within the 160 limit. |
| Road bumps from motion (240 simulated rides, 239.8 km) | Any defect: precision 88%, recall 81%; 0.53 false reports per km against 2.33 for a 0.4 g threshold. Thresholds tuned on the same simulation. |
| Crash → hospital alert (simulated) | About 23 s (3 s to confirm, plus the 20 s rider countdown) plus network time. |

**Impact model: minutes from crash to trauma care on NH-16 Cuttack–Khordha.** From [`results/IMPACT.md`](results/IMPACT.md) (`node tools/sim-impact.js`, 20,000 simulated critical crashes, seed 20261215). **This is a model, not an outcome measurement:** no patient data went into it, every input is an assumption listed with its source or "no source", travel times use straight line × 1.35, and for each crash the fastest available pathway wins, which is optimistic for B–D. It does not show that anyone would survive.

| Arm (each adds to the one before) | Median, min | 90th percentile, min | Reach trauma care within 60 min |
|---|---|---|---|
| A. Today (witness, voice call, nearest facility, transfer) | 78.1 | 207.1 | 39.6% |
| B. + RakshaRide phone alert | 49.8 | 156.6 | 60.8% |
| C. + ESP32 crash unit | 45.3 | 119.6 | 69.8% |
| D. + bystander web report | 43.8 | 111.7 | 72.2% |

Most of the gap rests on one assumption: that half of critical victims today first reach a facility that cannot treat them and need a transfer. With that share set to 0, B's median gain over A falls from 28.3 to 5.7 min. At 20% rider adoption, C reaches 45.5% within 60 min and D 51.2%. One-way sensitivity tables for every input are in `results/IMPACT.md`.

**No mobile signal (SIMULATED, no coverage measured):** a section of `results/IMPACT.md` (`tools/sim-coverage.js`) makes signal a property of the crash site, shared by the phone, the crash unit, the witness and the web page, and varies the share of sites without data, the share with no voice/SMS at all, and passing traffic. Every coverage input is an assumption with no source. At its defaults (10% of sites with no signal) D reaches trauma care within 60 min in 68.1% of crashes against 72.2% in the published model; with 35% dead zones, 58.8%. In a dead zone no RakshaRide path can send. Bluetooth carry-out is built (a passer-by's phone reads the unit's record near the bike and uploads it once it has signal; not tested on hardware, and the model does not count it). A multi-hop relay through passing phones is not built (prior art).

**When the nearest hospital is passed over (SIMULATED).** [`results/REDIRECTS.md`](results/REDIRECTS.md) (`node tools/redirect-audit.js`) runs the hospital choice over the same 20,000 simulated crash sites, with the OSRM road times where a site is on the corridor and no desk status set. For a critical patient the nearest listed hospital is passed over at 13,200 sites (66.0%): in 4,668 because its trauma level is too low, the rest for a preference among capable hospitals (a PM-RAHAT-designated centre at most 5 min further, or a higher trauma level within 5 min). Every skip carries a reason; the counts depend on trauma levels that are partly assumed. On this corridor with road times no caveated hospital (Capital Hospital, DHH Puri, DHH Bhadrak) is ever the nearest, so the caveats change nothing there; they matter for crashes near those hospitals.

**SideSight (optional add-on): truck blind-spot zones, SIMULATED.** From [`results/BLINDSPOT.md`](results/BLINDSPOT.md) (`node tools/eval-blindspot.js`): 200 simulated passes per scenario on seeds 101–300, which the thresholds (tuned on seeds 1–40) never saw. **Every number is from a radio model, not a truck.**

| Scenario | Rider should be | Ticks in zone caught | Passes warned | Passes with a wrong-zone warning |
|---|---|---|---|---|
| `left_filter_turn` | left | 84.3% | 200/200 | 86/200 |
| `left_alongside` | left | 97.8% | 200/200 | 1/200 |
| `right_overtake` | right | 71.2% | 200/200 | 122/200 |
| `next_lane` | left | 46.1% | 189/200 | 0/200 |
| `behind_crawl` | behind | 85.3% | 200/200 | 0/200 |
| `front_moving_off` | front | 99.5% | 200/200 | 28/200 |
| `no_beacon_left` (rider carries no unit) | left | 20.4% | 198/200 | 1/200 |
| `wrong_side` | right | 75.1% | 200/200 | 13/200 |
| `far_lane` (two lanes over) | no warning | – | – | 18/200 |
| `parked_kerb` | no warning | – | – | 0/200 |
| `pole` | no warning | – | – | 0/200 |

While the driver indicated towards a rider in that zone, the zone was at level 2 (light and buzzer) for 80.2% of those ticks. "Wrong zone" includes the 0.3 s a zone stays lit after a rider leaves it, by design. A bench protocol with a parked truck and tape-measured positions ([`docs/blindspot.md`](docs/blindspot.md)) has to be run before anyone trusts these numbers.

**Real-world testing (not started).** Real ride logs and crash-unit bench logs will be collected with the protocol in [`TESTING.md`](TESTING.md); the crash unit is not built yet. There are no real-data results yet; they will go in `results/RIDES.md` next to the simulated tables.

**Where it fails, or is not yet shown** (one table per condition, with the number and its source file, or "not tested": [`results/FAILURES.md`](results/FAILURES.md)):
- **No real crash data.** Thresholds could be too strict for slides in rain, or too loose on rough roads. False alarms per 100 km on real rides are not yet measured: the recorder and replay tool are ready ([`TESTING.md`](TESTING.md)), and results will go in `results/RIDES.md`.
- **Screen off or browser in the background:** a web page gets no motion readings while the screen is off or another app is in front (a browser rule). The rider app pauses crash detection when the page is hidden (`visibilitychange` in `public/index.html` logs "crash detection on the phone paused" and shows a notice) and reports the gap when it comes back, so the phone cannot detect a crash, by any route, during that time. Ride mode keeps the screen on with a wake lock where the browser allows it; the frame unit keeps watching on its own. A native app would close this gap ([`docs/native-ride-mode.md`](docs/native-ride-mode.md)). Ride mode has been tested only on simulated traces and a stubbed page, not yet on a phone.
- **Crash types the detector misses (synthetic hard cases, [`results/STRESS.md`](results/STRESS.md)):** the original two stages (a 4 g hit, then still and tilted within 6 s) missed low-side slides (18% caught), long tumbles (high-side 69%), a rider thrown off a bike that stays upright (0%) and a rider rear-ended while stopped (0%). Two routes were added on 17 Dec 2026: a **lean route** (the phone turns 60° from its riding attitude while moving, then lies still and tilted within 15 s; no 4 g hit needed; refused after a free fall or a recent phone shift) and a **check-in route** (a sideways jolt of 2.5 g or more, then stopped with no restart for 10 s: an "Are you OK?" prompt with a 60 s countdown, SOS only if unanswered). On the synthetic traces they catch slides and long tumbles (100%) and prompt 83% of upright rear-ends, but **they were designed while looking at those same traces**, so this shows the logic works, not real-world accuracy; a held-out test on public data (Boubezoul et al. 2019, Bike&Safe) is still to do. They cost false alarms: a phone loose in a bag alerts in 23% of runs (12% before). **A rider rear-ended while stopped is still mostly missed** (8%): the bike was not moving, so neither route arms. **The crash unit does not have these routes** (`hardware/crash-unit/crash_logic.h` is still the original two stages; see [`hardware/README.md`](hardware/README.md)). For the misses, the manual SOS and the bystander report are left.
- **Night:** the crash detector does not use the camera, so darkness itself should not change it, but it has not been tested on a night ride. Fewer passers-by at night also means fewer bystander reports. The pothole scan needs daylight and fails on water-filled potholes.
- **Rain:** not tested. Rain brings more low-side slides on wet roads, the crash type the original detector missed most often; the lean route now catches it on synthetic traces only, not yet shown on real data (above). Whether a wet screen or gloves make the "I'm OK" button hard to press is also untested. The camera pothole scan is unreliable with water in the pothole.
- **Rural:**
  - With no mobile data the alert goes by SMS, and that path has not been tested with a live gateway. With no signal at all, neither the phone nor the SMS crash unit can send anything; the crash unit's siren is the only alarm. A passer-by with Chrome on Android can carry the unit's record out over Bluetooth to where there is signal ([assisted carry-out](#assisted-carry-out-over-bluetooth), not tested on hardware).
  - The hospital list has 16 hospitals in coastal Odisha (Bhubaneswar, Cuttack, Puri, Khordha, Jajpur, Bhadrak, Balasore, Berhampur, Ganjam), mostly towns. A crash on a remote road far from them is still sent to the nearest of these 16, with a long estimated ETA; smaller rural facilities are not in the list.
  - ETA is straight-line × 1.35, which underestimates on winding roads. OSRM road times cover only NH-16 Cuttack–Khordha (`data/eta-matrix.json`, no traffic, car profile); everywhere else the estimate applies.
  - Hospital trauma levels and PM-RAHAT designation are mostly unverified.
- **Hardware:** the unit has not yet been run on a board. It has no GPS of its own: it sends the last position the phone gave it (the phone streams one every second), so it can still alert from where the phone last was if the phone dies in the crash, but has no position if no phone was ever connected. A NEO-6M GPS module (about ₹250) is the next step. Only the SMS version (about ₹1,100) can alert with no phone and no Wi-Fi.
- **Wearables (add-on):** the heart-rate reader is tested in Node with spec-built packets, not yet with a real strap or watch; the Apple Watch companion is written but has never been built ([`docs/wearables.md`](docs/wearables.md)).
- **Navigation feeds (add-on):** the GPX and KML files have not yet been imported on a phone, and the Waze feed has not been validated by Waze, which needs a partner account ([`docs/navigation-addon.md`](docs/navigation-addon.md)).
- **Hospital requests:** the accept / decline protocol runs between the app's own pages only. Desk links (`lib/core.js`) are built but not switched on, so desks are open in the demo, and no hospital has been onboarded; the hospital list has no verified phone numbers, so the rider app offers directions and 108 / 112 but no call button for the hospital.
- **Provisional impact record and signed alerts:** the rider app now sends impact records and heartbeats, tested in Node and in the live demo, but not yet on a real phone during a real crash; it does not sign its alerts yet (signatures are built and tested on the server side only).
- **Languages:** the Hindi, Odia, Tamil, Telugu and Bengali text was machine-drafted and has not been checked by native speakers.
- **Impact model:** every input is an assumption; the biggest gain rests on the assumed share of transfers today, and the travel-time rule is the same straight-line estimate ([`results/IMPACT.md`](results/IMPACT.md), "What would make this model wrong").
- **SideSight (add-on):** simulated only. Signal strength cannot reliably tell the next lane from two lanes over, a rider with no unit is seen only where an ultrasonic beam points, and the radio part needs both truck and rider fitted ([`docs/blindspot.md`](docs/blindspot.md)).
- **Bystander page:** there are rate limits per device and duplicate merging ([`RESPONSIBLE.md`](RESPONSIBLE.md)), but no phone verification, so a determined attacker with many devices could still send fake reports. Hospitals see how each alert arrived.

### Real data so far
Kept apart from the synthetic table above; the status of each source is in the "Real data" section of [`results/RESULTS.md`](results/RESULTS.md).
- **Public fall data** (Boubezoul et al., *Data in Brief* 2019, stunt falls with an IMU on a motorcycle): **not obtained yet**. It could not be downloaded from our build machine and its licence is not yet confirmed, so there are no numbers from it. `tools/eval-public.js` runs it through both detectors, unchanged, once the files are in place ([`results/PUBLIC-DATA.md`](results/PUBLIC-DATA.md)).
- **Our own rides, room tests, crash-unit bench tests and the "missing minutes" drill:** none received yet. `tools/import-results.js` turns the returned files into `results/RIDES.md`, `BENCH.md` and `DRILL.md`, keeping bench and room tests out of the riding km.

## 7. Demo and pitch
- **Live demo:** [https://mahak867.github.io/RakshaRide/](https://mahak867.github.io/RakshaRide/). Everything runs in your browser; nothing is sent anywhere.
- **Demo video: Google Drive link added at submission.** The video file is already in the repository: [`pitch/RakshaRide-demo.mp4`](pitch/RakshaRide-demo.mp4) (1 min 46 s, captions in [`pitch/RakshaRide-demo.srt`](pitch/RakshaRide-demo.srt)). It runs 20 s on the problem, 70 s on the product working, and 30 s on impact and next steps. Everything shown runs from this repository. It does not show SideSight.
- **Pitch deck (10 slides):** [`pitch/deck.html`](pitch/deck.html) (PDF: [`pitch/RakshaRide-deck.pdf`](pitch/RakshaRide-deck.pdf)). Google Drive link added at submission.
- **Idea submission text:** [`SUBMISSION.md`](SUBMISSION.md).

## 8. Team
| Name | Role | Built |
|---|---|---|
| Mahak Fahad Koradan ([@mahak867](https://github.com/mahak867)) | Team leader | App, server, detector, crash unit firmware |
| Roshini Ramkrishnan | Developer / team member | Development, testing, Tamil language review (in progress) |

Team name on Unstop: **RakshaRide** (2 members).

## Credits and licences
What the repository uses or follows, with the source and the licence or terms as stated at the source. "Checked" means the licence file in this repository or the source page was read on 16 Dec 2026; "licence not checked" means we could not confirm it. Standards and reports are followed or quoted, not copied into the repository.

**Standards, manuals and reports**
| Item | How we use it | Source | Licence or terms |
|---|---|---|---|
| iRAD User Manual (draft; file named v2.0), submitted to MoRTH by NICSI; iRAD built with IIT Madras (RBG Labs) and run with MoRTH and NIC | Field names for the eDAR (formerly iRAD) export ([`docs/edar.md`](docs/edar.md)) | https://gisnic.tn.nic.in/irad/downloads/iRAD_User_Manual_V_2.0_draft.pdf · https://ed.iitm.ac.in/~vb/rbg/Research/PublicPolicy/iRAD.html | No copyright, licence or terms stated in the manual (checked). IIT Madras project page: licence not checked |
| MoRTH, *Road Accidents in India* (2022, 2023, 2024 editions) | Figures quoted in section 1, [`docs/blindspot.md`](docs/blindspot.md) and [`results/IMPACT.md`](results/IMPACT.md), mostly through the news reports cited there | https://morth.nic.in/road-accident-in-india | Licence not checked (the page we fetched showed no reports and no terms) |
| AIS-186, Blind Spot Information System for the Detection of Bicycles (ARAI for AISC / MoRTH, April 2024) | Warning stages for SideSight | https://hmr.araiindia.com/api/AISFiles/AIS_186_F_b3979ca0-0803-4815-8b68-144d254e141d.pdf | No copyright or reproduction terms stated in the document (checked) |
| UN Regulation No. 151, Blind Spot Information System for the Detection of Bicycles | Warning stages for SideSight | https://eur-lex.europa.eu/eli/reg/2020/1596/oj/eng (EU Official Journal copy) | No reuse statement on that page (checked); EUR-Lex's general reuse terms and UNECE's own copy: licence not checked |
| eCall minimum set of data, EN 15722 | Field mapping in [`docs/edar.md`](docs/edar.md); not implemented or certified | CEN standard (not read; named through RFC 8147) | Licence not checked |
| RFC 8147, Next-Generation Pan-European eCall (IETF, May 2017) | How the MSD is carried over IP | https://www.rfc-editor.org/info/rfc8147/ | © 2017 IETF Trust and the authors, under BCP 78 and the IETF Trust Legal Provisions; code components under the Simplified BSD licence (checked) |
| First-aid and CPR guidance: AHA 2025 Adult BLS, AHA / American Red Cross 2024 First Aid, Resuscitation Council UK 2025, MoHFW 2021 emergency-care manual, Transport for NSW motorcycle first aid | Steps and wording of the bystander first-aid page, paraphrased | Listed with links in `SOURCES` at the end of [`lib/firstaid.js`](lib/firstaid.js) | Cited and paraphrased, nothing copied; licences not checked |

**Data and services**
| Item | How we use it | Source | Licence or terms |
|---|---|---|---|
| OpenStreetMap data and standard map tiles | Map tiles on the risk map and authority desk; geocoding; the road network behind OSRM | https://www.openstreetmap.org/copyright · tile policy https://operations.osmfoundation.org/policies/tiles/ | Data: Open Database License (ODbL), credit "© OpenStreetMap contributors" (checked). Tiles: OSMF tile usage policy, attribution required, no bulk downloading (checked) |
| Nominatim (OpenStreetMap geocoder) | Hospital coordinates, `tools/geocode.py` | https://operations.osmfoundation.org/policies/nominatim/ | Usage policy: at most 1 request a second, attribution, results under ODbL (checked) |
| Wikidata | Hospital coordinates | https://www.wikidata.org/wiki/Wikidata:Licensing | Structured data under CC0 (checked) |
| OSRM (Open Source Routing Machine) | Road travel-time matrix read by `lib/eta.js`, built by `tools/osrm-matrix.js`; matrix generated 2026-12-18 | https://github.com/Project-OSRM/osrm-backend | BSD 2-Clause, © Project OSRM contributors (checked). The public demo server's own usage policy (https://map.project-osrm.org/about.html): not re-checked |
| Boubezoul et al. 2019, powered two-wheeler fall dataset (Data in Brief, doi:10.1016/j.dib.2019.103828) | Target of `tools/eval-public.js`; **not obtained**, no data from it in the repository | https://pmc.ncbi.nlm.nih.gov/articles/PMC6660605/ | Article: CC BY 4.0, © 2019 The Authors (checked). No separate licence stated for the data files |
| Odisha State Transport Authority accident-prone spots, as reported by Sambad English | The 16 listed blackspots on the risk map and blackspot warnings | `data/odisha-real.json` (`blackspots`), section 5 data table | News report of official data; facts used, no text copied; licence not checked |
| Hospital trauma levels and PM-RAHAT status (MoHFW trauma care programme, a 2022 news report of the state list, hospital websites, PIB) | Trauma level and PM-RAHAT fields in `data/hospitals.json` | Every source with its date in [`docs/hospitals.md`](docs/hospitals.md) | Facts used, no text copied; licences not checked |

**Software, models and fonts**
| Item | How we use it | Source | Licence |
|---|---|---|---|
| Leaflet 1.9.4 (from unpkg) | Maps | https://github.com/Leaflet/Leaflet | BSD 2-Clause (checked) |
| transformers.js (from jsDelivr) | Runs the depth model in the browser | https://github.com/huggingface/transformers.js | Apache-2.0 (checked) |
| Depth Anything V2 Small | Relative depth for the pothole scan | https://huggingface.co/depth-anything/Depth-Anything-V2-Small | Apache-2.0 (checked) |
| Inter | Interface font, `public/fonts/Inter.woff2` | https://github.com/rsms/inter | SIL Open Font License 1.1, © 2020 The Inter Project Authors (checked: `public/fonts/OFL-Inter.txt`) |
| JetBrains Mono | Code font, `public/fonts/JetBrainsMono.woff2` | https://github.com/JetBrains/JetBrainsMono | SIL Open Font License 1.1, © 2020 The JetBrains Mono Project Authors (checked: `public/fonts/OFL-JetBrainsMono.txt`) |
| Piper TTS and a Piper voice (set by `PIPER_VOICE`; the example above is `en_GB-alba-medium`) | Narration of the demo video (build step only, not shipped in the app) | https://github.com/rhasspy/piper | Licence not checked (engine or voice) |
| Playwright with Chromium | Builds the demo video and checks the live-demo build (`tools/make-demo-video.js`, `tools/test-pages.js`); build step only | https://github.com/microsoft/playwright | Licence not checked |
| FFmpeg | Joins the demo video's frames and narration; build step only | https://ffmpeg.org/legal.html | Licence not checked |
| Arduino core for ESP32 (Espressif), arduino-cli | Compiles the crash-unit and truck-unit firmware | https://github.com/espressif/arduino-esp32 | Licence not checked |

More sources (government guidelines, WHO material, NEMSIS, papers and earlier hackathon entries) are listed with their licence or terms in [`research/public-resources.md`](research/public-resources.md) and [`RESEARCH.md`](RESEARCH.md). Driving-visualisation demos that inspired the truck cab view's layout (romizone/teslaway, standardagents/jevpilot, Uber's streetscape.gl) are credited in section 2; no code was copied from them.

## License
MIT for our code ([`LICENSE`](LICENSE)). Third-party parts keep their own licences, listed above.
