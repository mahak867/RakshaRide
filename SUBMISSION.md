# Fall Guard: idea submission

Ready to paste into the registration form (Unstop). Each heading matches a field the organisers ask for. The submission checklist and what changed since the last version are at the end, after the form fields.

*Name:* the entry was called RakshaRide until 26 Dec 2026, when we renamed it because other teams use that name. Not related to github.com/NKD9344493209/RakshaRide (Smart India Hackathon 2026) or github.com/Prathameshdahe/Raksharider (RoadWatch.AI).

**Theme**
Theme 03: Emergency Care that Saves Crash Victims. It also protects two-wheeler riders, the focus of Theme 02.

**Problem definition**
When a two-wheeler rider crashes on a highway or rural road, the minutes that decide survival are lost before any treatment starts. Often nobody raises the alarm, or the control room cannot locate the crash: in one highway drill, a 112 control room took 37 minutes to locate the caller. When help does come, the victim is often taken to the nearest hospital rather than one with trauma care, while strangers nearby hesitate to get involved.

**Road users and place**
- **Who:** two-wheeler riders, who were 46.2% of India's road deaths in 2024 (MoRTH 2024, as reported by ThePrint).
- **Where:** national highways and rural roads, far from trauma care. Our pilot area is NH-16 between Cuttack and Khordha in Odisha.
- **When:** at night and on empty stretches, where there is no witness and often no mobile data.

**Proposed solution**
Fall Guard turns a rider's phone into a crash detector that alerts the right hospital, even without mobile data:
- **Crash detection:** a two-stage motion check confirms a crash (impact, then the bike lying still). It ignores potholes, dropped phones and hard braking.
- **Alerting:** after a 20-second "I'm OK" countdown, it sends the location, blood group and a live-tracking link to the nearest hospital that can treat the patient, which means trauma level 1 or 2 for a critical case. With no data, it sends a 160-character SMS code instead. After an alert, "I'm OK" tells the desk the rider says they are OK; it does not cancel the alert.
- **Ride mode:** a dark pocket screen keeps the phone awake for the ride, ignores stray touches, warns if the phone is loose or falls out, and runs a loud, cancellable countdown. A web page cannot read the sensors with the screen off, so the app says when detection was paused.
- **SOS screen:** one page with Call 112, Call 108, call my contact, share my location and the nearest trauma hospital. It works offline and opens from the app icon on Android.
- **Bike unit (optional):** an ESP32 unit on the frame, ₹625 (Bluetooth and Wi-Fi), about ₹1,100 with the SMS module. If no phone answers after a crash it sounds a siren and sends the SOS itself, with the last position the phone gave it; only the SMS version can do this with no phone and no Wi-Fi. It keeps watching when the phone's screen is off. It has not yet been run on a real board.
- **Nearby helpers (opt-in):** people trained in first aid, or willing to stop, can opt in on a web page with no name and no phone number; only an approximate place (about 400 m) is kept, for 12 hours at most. When an alert is raised, the nearest 5 within 2 km get a notice with the distance only, plus first-aid steps and their legal protection; only a helper who taps "I'm going" gets the exact place, and the hospital sees how many were notified and how many are going. Not yet tested with real helpers; the judge demo's helpers are simulated and labelled so.
- **Bystander report:** anyone at the scene can report a crash in three taps from a web link or a QR code, with no app and no name. They get a code to read out to 112, plus their Good Samaritan protection.
- **Helmet use for the trauma team:** the rider taps "Helmet on?" once before the ride and a bystander can answer the same question; the hospital handover and the eDAR (formerly iRAD) export say helmet worn, not worn or unknown, and who said it. We do not make the vehicle or the helmet safer.
- **Hospital desk:** shows a golden-hour clock and the Accept, Arrived and Close steps, and which ambulance a simulated 108 fleet would send (labelled SIMULATED; not Odisha's real fleet).
- **Phone goes silent after impact:** the server side can hold a small impact record sent at the first sign of a crash, delete it if the rider taps "I'm OK", and raise the alert itself if the phone stops sending heartbeats for 30 seconds. The rider app sends the record and its heartbeats; the judge demo's "Phone dies after impact" shows the server raising the alert (with the silence window cut to 5 s for the demo and labelled so; the real setting is 30 s). Tested in Node and in the live demo, not yet on a real phone in a real crash.
- **Voice cancel:** with it turned on, saying "I'm OK" twice during the countdown cancels it hands-free; "help" or "not OK" lets the SOS go ahead. Chrome and Edge only; tested with stubbed speech recognition, not on a road.
- **Before-arrival checklist:** the hospital desk sees what to have ready (team level, ready-by time, cross-match, and when the alert says so, transfusion protocol, anticoagulant reversal, CT, airway team), each item with what it rests on. Not a clinical order; not reviewed by a clinician.
- **Six languages:** the crash countdown reads and speaks in English, Hindi, Odia, Tamil, Telugu or Bengali. The non-English text was machine-drafted and is waiting for review by native speakers.
- **Hospital confirmation:** each alert goes to the best-placed trauma-capable hospital and two backups, which accept or decline (with a reason) within 90 seconds. The first to accept gets the patient; no answer or all declining moves on to the next hospitals, and if none confirms the rider and family are told to call 108 / 112. If the chosen hospital's desk marks CT, ICU or its operating theatre unavailable, the alert moves to the next capable hospital, and the rider and desk see every nearer hospital passed over and why (including dated reports that a trauma facility was not working, e.g. a 2024 CAG audit). The pick is advice to 108 dispatch, not a replacement for it. This is a demo protocol: a real deployment needs each hospital onboarded with a verified contact channel.
- **Crash black box:** the SOS carries the last 15 seconds of g-force and speed from the phone, shown to the hospital as a chart with the impact marked.
- **Wearable heart rate (optional):** a Bluetooth heart-rate strap, or a watch that broadcasts heart rate, connects in Chrome on Android; the SOS carries the last 2 minutes, shown to the hospital as the rider's own device reading, not clinically verified, and it never changes the trauma-team suggestion. Tested in software only; the Apple Watch companion is written but has never been built.
- **Road hazards:** the same motion sensors report potholes, speed breakers and rough road (tested on simulated rides only), and a phone with a depth sensor (LiDAR) can measure a pothole's size, depth and volume (simulated scans only; the iPhone module is not yet built). A hazard goes to the road authority only after 3 independent riders confirm it, and counts as fixed only after 5 clean passes by 3 riders.
- **Data for the state:** every alert and near-miss is exported in an eDAR (formerly iRAD) CSV for Odisha's IIT Madras road-safety dashboard (not yet loaded into it). The export pre-fills reporting time, number injured, suggested severity, mode of transport and hospitalization delay, each mapped to its iRAD User Manual field, with helmet use, source of information and mode of transport also in the CMV (Fifth Amendment) Rules 2022 form wording, and the alert carries what Europe's eCall minimum set of data (EN 15722) treats as the minimum; we are not an eCall system. Road hazards export as a GeoJSON and CSV work order.
- **Hazards in other navigation apps:** confirmed potholes and speed breakers download as GPX for OsmAnd and Organic Maps and KML for Google My Maps; a road authority that joins Waze for Cities can submit the Waze feed; speed breakers go to OpenStreetMap only through a person's review. We found no way for a third party to add hazards to Google Maps itself: that would need a partnership with Google.
- **Optional add-on, SideSight (truck blind spots):** Theme 03 stays our headline. As one piece of prevention on the same crash unit, receivers on a truck hear the rider unit's Bluetooth beacon (plus ultrasonic sensors for riders without a unit) and warn both the driver (truck cab page) and the rider (a banner in the app). Every SideSight number is simulated (results/BLINDSPOT.md); nothing has been measured on a truck.

**Novelty**
We do not claim crash detection as new: crash detectors, including two-wheeler fall detection, already won Smart India Hackathon 2019, the CoERS ADAS hackathon 2023 and IIT Madras Hackcidents 2023. What is new is what happens after detection.
- **The right hospital, warned ahead:** Apple and Pixel phones call emergency services after a car crash, on premium phones (Pixel in India since October 2023). Indian two-wheeler and helmet alerts text family. None of the products we surveyed picks a hospital that can treat the injury and warns it ahead. Fall Guard routes a critical patient to trauma level 1 or 2 by arrival time, asks that hospital to accept within 90 seconds with two backups, and gives it a handover and the crash black box before arrival.
- **A retrofit unit when the phone is smashed:** a ₹625 open-hardware unit (about ₹1,100 with the SMS module) for any bike, against a new premium bike or a ₹7,910 smart helmet. Its firmware logic matches the app's simulator exactly in tests; it has not yet run on a board.
- **Victims without the app:** a passer-by with no app raises the same hospital alert in three taps.
- **No-data alerts:** a compact SMS code the server decodes (not yet tested on a live gateway).
- **State data:** the output is in the eDAR (formerly iRAD) format for state dashboards, not just a family WhatsApp group.

**Road safety impact**
- **Target:** cut the time from crash to hospital alert from tens of minutes (or never, for unwitnessed crashes) to under one minute. Raise the share of serious cases taken straight to a trauma-capable hospital.
- **How we measure it in a 90-day pilot,** compared with 108 records for the same stretch:
  - crash-to-alert time;
  - crash-to-hospital time;
  - the share of critical cases sent to trauma level 1 or 2;
  - false alarms per 1,000 rides;
  - the number of bystander-initiated reports.
- **What a model suggests (not an outcome):** a simulation of 20,000 critical crashes on NH-16 Cuttack–Khordha, with every input an assumption (results/IMPACT.md), puts the median time to trauma care at 78.1 min today and 43.9 min with the phone alert, crash unit and bystander report, and the share reaching trauma care within 60 minutes at 39.6% and 72.1%. Most of that gap rests on the assumed share of victims who need a transfer today; with that share at zero the median gain of the phone alert falls from 28.3 to 5.7 minutes. Expressed as lives, only as an assumption for India: a French registry of 10,216 trauma patients found 4% higher odds of in-hospital death per 10 extra minutes before hospital (adjusted OR 1.04, 95% CI 1.01–1.07; Gauss et al., JAMA Surgery 2019, doi:10.1001/jamasurg.2019.3475), which over the 34-minute median gap is roughly 13% lower odds of death (3–21%). The pilot is what would show the real figure. With OSRM road times on the 57% of the corridor they cover (no traffic), the same crashes give 38.1% → 72.0% within 60 min (results/IMPACT-ROAD.md).

**Evidence**
- **Crashes are deadlier:** severity rose from 21.6 to 36.3 deaths per 100 accidents (2005 to 2024; the organiser's Theme 03 brief, citing MoRTH).
- **Victims reach the right hospital late:** in a Mumbai study of 1,181 major-trauma patients with no organised prehospital care, 70% were transferred from another facility and reached tertiary care a median 5.10 hours after injury, against 1.52 hours for those brought directly (Dharap et al., J Postgrad Med 2017).
- **Bystanders hold back:** 74% were unlikely to help (SaveLIFE Foundation), and 84% did not know the law protects them (2018 survey).
- **Policy support:**
  - the Supreme Court's order of 26 May 2026 to merge 108 and other helplines into 112, with ambulance GPS linked to 112;
  - PM-RAHAT (launched February 2026): cashless treatment up to ₹1.5 lakh per victim for 7 days at designated hospitals, and 112 gives callers the nearest designated hospital (PIB, 14 Feb 2026);
  - the ₹25,000 Rahveer Good Samaritan award;
  - Odisha's 10 Dec 2026 move letting 108 take crash victims to the nearest AB PM-JAY / GJAY-empanelled private hospital, with the 108 operator tagging those hospitals in its dispatch system (OdishaBytes, 10 Dec 2026, news report): Fall Guard's trauma-capable, designated-first hospital advice fits that choice.
- **Our tests on simulated data:**
  - 200 of 200 simulated crashes detected;
  - 0 of 600 false alarms on simulated potholes, dropped phones and hard braking;
  - 3.2 s from impact to confirmation, in simulation.
  - on harder synthetic cases (results/STRESS.md) the original two stages missed a lot (low-side slides 18%, a rider rear-ended while stopped 0%). After the routes added on 17 and 19 Dec, on 3,300 held-out traces never used while designing: 60% of crash runs raise a crash alert and 37% more an "Are you OK?" check-in (a rider thrown from a bike that stays upright, or rear-ended at a signal); false alarms fell from 15% to 1%, with 16% of no-crash runs getting a check-in instead (mostly a phone falling out of its holder); a phone loose in a bag still false-alarms 6% (14% before the loose-phone guards of 19 Dec) (results/STRESS-HELDOUT.md). All synthetic, from one simulator. For those crashes only the manual SOS and the bystander report remain.
- **First real sensor data (26 Dec 2026):** we dropped an iPhone by hand twice while recording its motion sensor (phyphox app, about 100 samples a second). It landed at 30.0 g and 28.9 g, about seven times our 4 g trigger, and the detector rejected both as a dropped phone, because the phone was not travelling before the hit. A detector that looks only at g-force would have raised two false alarms (results/BENCH.md). The rider app can replay the recording: tap **Replay two real phone drops** in the live demo. This is not a ride and not a crash, and two drops are too few for a rate.
- **Real motorcycle falls (26 Dec 2026):** we ran our detectors on a public dataset of a stunt rider's falls with the sensor on the motorcycle (Boubezoul et al., Data in Brief 2019, CC BY 4.0). Our crash unit's first rule caught 0 of the 4 falls, because a slide has no 4 g hit. We added a rule for a bike that goes down while riding and lies still, and it now catches 4 of 4, with no false alarm in 7 extreme rides (hard braking, fall-like manoeuvres, a very rough track). We developed the rule on these same falls, so it still needs new ones to prove its rate, and our phone detector caught none of the 4 on this bike-mounted sensor (results/PUBLIC-DATA.md).
- **Real e-scooter falls (26 Dec 2026), used only as a test:** 25 usable staged falls from a second public dataset (Sanchez-Iborra et al., Data in Brief 2025, CC BY 4.0), with nothing tuned on them. The files have no speed and the falls were at 0 to 10 km/h, below our 15 km/h limit, so we assumed 25 km/h. On that assumption the crash unit caught 12 of 13 tip-overs and the phone 9 of 13 (3 more asked "Are you OK?"). Neither raised an alarm for any of the 12 front collisions, where the scooter stayed upright, though the phone asked "Are you OK?" in 8. No false alarm in 8.5 minutes of riding, which is too short to give a rate (results/SCOOTER-DATA.md).
- **Real rides (26 Dec 2026):** seven short recordings, five of them on a scooty. Six (24 minutes) hold no GPS speed: four from a sensor app on a Samsung phone, two from the Fall Guard page on an iPhone. On the two iPhone rides, five jolts passed the 4 g impact trigger, up to 5.6 g. The app raised no alarm, but only because it had no speed and took each jolt for a dropped phone; it would have done the same with a real crash. That is a gap we found by riding: the page now warns the rider, on screen and out loud, whenever it has no riding speed, and says how to turn location on. We also replayed these rides as if the rider had braked to a stop from an assumed 30 km/h at each second: 9 of 1,324 stops would have raised a false alarm, at the start or end of a recording while the phone was being turned. The seventh, in Chrome on an Android phone, has real GPS speed: 0.66 km, up to 38 km/h, hardest jolt 2.5 g, no alarm. That is far too short to give a false-alarm rate. Nobody fell, so none of this says anything about catching a crash (results/SCOOTY-RIDES.md, results/RIDES.md). Every location was removed before the files were published.
- **Not tested yet:** longer rides with speed and distance, and crash-unit bench logs. The recorder, protocol and import tools are ready (TESTING.md), and the crash unit is not built.
- Sources are in RESEARCH.md; results are in results/RESULTS.md.

**Feasibility**
- **Who deploys it:**
  - Odisha's 108 / ERSS-112 control room and one trauma centre (SCB Cuttack or AIIMS Bhubaneswar);
  - CoERS for the data;
  - riders through a free web app, with no install needed.
- **Cost:**
  - the server is about ₹500 a month;
  - SMS costs about ₹0.15 per SOS;
  - the optional bike unit is ₹625 (Bluetooth and Wi-Fi), about ₹1,100 with the SMS module.
- **Pilot:** 90 days on NH-16 Cuttack–Khordha, with 500 riders recruited through delivery fleets and two-wheeler dealers.
- **After the pilot (our proposal; no agency has committed to it):** the ERSS-112 / 108 control room runs the desk for every hospital and plugs in the 108 operator's own dispatch feed in place of our simulated fleet; each trauma hospital runs its own desk once onboarded with a verified contact; the state transport or health department hosts the server and SMS gateway (about ₹500 a month plus about ₹0.15 per SMS SOS) and keeps the hospital and blackspot lists current; CoERS receives the iRAD-style export.
- **Current stage:** a working proof of concept: web app, server, firmware that compiles, and 419 automated tests. Judges can try it live at https://mahak867.github.io/FallGuard/ (it runs in the browser). A ride recorder (it saves the ride on the phone as you go) and a replay tool measure false alarms on real rides (TESTING.md); so far we have two real phone drops, both rejected correctly, 4 of 4 real motorcycle falls from a public dataset caught by the crash unit's logic (developed on those falls), and seven short real recordings. Six had no GPS speed and showed us the app was blind without it, which it now tells the rider; one had it (0.66 km) and raised no alarm. Not yet done: real crashes (never staged), a live SMS gateway, the crash unit on a real board, long rides with GPS speed, the wearable heart-rate reader with a real strap, the Apple Watch companion and the iPhone depth-sensor module (both written, never built), importing the navigation feeds on a phone or into Waze, the ESP-NOW vehicle-to-vehicle link between two real units (pre-crash warnings are simulated only), impact records from a real phone in a real crash, signed alerts from the rider app, switching on desk links, nearby-helper notices with real helpers (the page must stay open; no push messages yet), native-speaker review of the translations, road travel times outside NH-16 Cuttack–Khordha (other ETAs are straight-line estimates, labelled so), and SideSight on a real truck. The hospital request protocol runs between the app's own pages; no hospital is onboarded; the 108 fleet on the desk is simulated.
- **Responsible design:** rate limits per device against fake alerts, no phone number on the public QR page, anonymous bystander reports, tracking links that expire in 6 hours, and photos deleted after 30 days (RESPONSIBLE.md). Desk links per hospital and device-signed alerts (HMAC-SHA256) are built and tested, but not yet switched on.

**Team**
Team name: Fall Guard. Mahak Fahad Koradan (team leader) and Roshini Ramkrishnan (developer / team member).

---

## What is new since the last version
- **New name:** Fall Guard, formerly RakshaRide (26 Dec 2026). Same team, same entry.
- **Real motorcycle falls:** the crash unit's logic went from 0 to 4 of 4 falls in a public dataset, with 0 false alarms in 7 extreme rides (results/PUBLIC-DATA.md; developed on those falls).
- **First real rides:** seven short recordings. Six (24 minutes) had no GPS speed, and five jolts over the 4 g trigger showed a gap (results/SCOOTY-RIDES.md). One had it: 0.66 km, no alarm (results/RIDES.md).
- **No-speed warning:** the page now says, on screen and out loud, when it has no GPS speed and crash detection can't work.
- **First real sensor data:** two phone drops recorded on an iPhone, both rejected as dropped phones (results/BENCH.md), and an importer for phyphox recordings (`tools/phyphox.js`).
- **Theme 03 is still the headline.** SideSight (truck blind-spot zones from the rider unit's Bluetooth beacon plus ultrasonic sensors; truck cab page `/truck.html`; a banner in the rider app) is an optional add-on, and every number for it is simulated (results/BLINDSPOT.md).
- **Provisional impact record, end to end:** sent by the rider app at impact, withdrawn on "I'm OK", replaced by the SOS, and turned into an alert by the server if the phone goes silent for 30 s. The judge demo shows it ("Phone dies after impact", demo timing 5 s, labelled) and a "Show crash record" panel with exactly what the desk receives.
- **Server side:** desk links per hospital and device-signed alerts. Tested; the rider app does not sign its alerts yet and the live demo keeps desks open.
- **Rides survive a closed page:** the recorder saves the ride on the phone every few seconds; the rider can share, download or delete it, and the first and last 300 m are left out by default. Checked in a desktop browser, not yet on a phone.
- **Interface in 6 languages** for the crash countdown (non-English machine-drafted, pending native review).
- **Simulated 108 fleet** on the hospital desk, labelled SIMULATED.
- **OSRM road times** for NH-16 Cuttack–Khordha (`data/eta-matrix.json`, car profile, no traffic); elsewhere ETAs are labelled straight-line estimates.
- **eDAR (formerly iRAD) export fields** mapped to the iRAD User Manual and the CMV (Fifth Amendment) Rules 2022 forms, and the alert aligned with the eCall minimum set of data (docs/edar.md). A push payload for ERSS 112 is written up as a proposal only (docs/erss-push.md); no integration exists.
- **Impact model** with sensitivity tables (results/IMPACT.md): a model, not outcome data.
- **Helmet use recorded, not improved:** Theme 03 includes how well vehicles protect the people inside them; Fall Guard does not make the bike or the helmet safer. It records helmet use (the rider's one tap before the ride, or a bystander's Yes / No / Can't tell, with who said it) in the hospital handover and the eDAR (formerly iRAD) export (columns helmet_use and helmet_reported_by, plus the form's "Seatbelt/ Helmet" Yes / No / Not Known, as our research notes quote the CMV Fifth Amendment Rules 2022).
- **No-signal sensitivity (SIMULATED)** in results/IMPACT.md: coverage shared by the crash site; for each path (phone app, crash unit, bystander report, voice call) the time until an alert leaves the site and the share reaching trauma care within 60 min, as dead zones, no-data sites and passing traffic vary. All coverage inputs are assumptions with no source. It also shows two gaps in what we built: the phone's no-data SMS needs a tap, and the crash unit stays silent once a live phone has taken over. Built since, not in the model: Bluetooth carry-out (one hop, a passer-by's phone uploads the unit's record once online; untested on hardware). Not built: a multi-hop relay through passing phones (prior art).
- **Counts:** 419 automated tests (`npm test`, all passing); demo video 2 min; deck 10 slides.
- **Statistics checked:** three figures that our own source check (RESEARCH.md, Round 6) marks unverified were removed: a 70.8% rural share of deaths, the age band "18 to 45" attached to the 46.2% two-wheeler share, and "about 21% reach hospital within the golden hour" (with the unlinked BMJ Global Health 2019 line). The Odisha figure of 6,483 deaths in 2025, which has no source link in the repository, was also removed. The golden-hour line is replaced by the Dharap et al. 2017 transfer-delay figures already cited in results/IMPACT.md.
- **Credits and licences** for every third-party source, standard, model and font are in the README.

## Submission checklist
Organiser page: https://coers.iitm.ac.in/road-safety-hackathon-2027/ . The page gave 20 Dec 2026 for submissions and 28 Dec 2026 for the shortlist; Unstop shows the closing time that counts.

| Item | Required | Status |
|---|---|---|
| Idea (this text, pasted into Unstop) | Yes | Ready |
| Repository with the proof of concept | Yes | github.com/mahak867/FallGuard; live demo https://mahak867.github.io/FallGuard/ |
| Demo video, at most 2 minutes | Optional | pitch/Fall-Guard-demo-realistic.mp4 (2 min, opens with a labelled 3D visualisation) is in the repo; the Google Drive copy linked in the entry must be this file |
| Pitch deck, at most 10 slides | Yes | pitch/deck.html and pitch/Fall-Guard-deck.pdf (10 slides) |
| Team roles in the README | Yes | Mahak Fahad Koradan, team leader; Roshini Ramkrishnan, developer / team member |
