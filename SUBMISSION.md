# RakshaRide: idea submission

Ready to paste into the registration form (Unstop). Each heading matches a field the organisers ask for.

**Theme**
Theme 03: Emergency Care that Saves Crash Victims. It also protects two-wheeler riders, the focus of Theme 02.

**Problem definition**
When a two-wheeler rider crashes on a highway or rural road, the minutes that decide survival are lost before any treatment starts. Often nobody raises the alarm, or the control room cannot locate the crash: in one highway drill, a 112 control room took 37 minutes to locate the caller. When help does come, the victim is often taken to the nearest hospital rather than one with trauma care, while strangers nearby hesitate to get involved.

**Road users and place**
- **Who:** two-wheeler riders aged 18 to 45, who are 46.2% of road deaths (2024).
- **Where:** national highways and rural roads, which have 70.8% of deaths. Our pilot area is NH-16 between Cuttack and Khordha in Odisha, where 6,483 people died on the roads in 2025.
- **When:** at night and on empty stretches, where there is no witness and often no mobile data.

**Proposed solution**
RakshaRide turns a rider's phone into a crash detector that alerts the right hospital, even without mobile data:
- **Crash detection:** a two-stage motion check confirms a crash (impact, then the bike lying still). It ignores potholes, dropped phones and hard braking.
- **Alerting:** after a 20-second "I'm OK" countdown, it sends the location, blood group and a live-tracking link to the nearest hospital that can treat the patient, which means trauma level 1 or 2 for a critical case. With no data, it sends a 160-character SMS code instead.
- **Ride mode:** a dark pocket screen keeps the phone awake for the ride, ignores stray touches, warns if the phone is loose or falls out, and runs a loud, cancellable countdown. A web page cannot read the sensors with the screen off, so the app says when detection was paused.
- **SOS screen:** one page with Call 112, Call 108, call my contact, share my location and the nearest trauma hospital. It works offline and opens from the app icon on Android.
- **Bike unit (optional):** a ₹625 ESP32 unit on the frame sounds a siren and sends the SOS itself if the phone is broken, and keeps watching when the phone's screen is off.
- **Bystander report:** anyone at the scene can report a crash in three taps from a web link or a QR code, with no app and no name. They get a code to read out to 112, plus their Good Samaritan protection.
- **Hospital desk:** shows a golden-hour clock and the Accept, Arrived and Close steps.
- **Hospital confirmation:** each alert goes to the best-placed trauma-capable hospital and two backups, which accept or decline (with a reason) within 90 seconds. The first to accept gets the patient; no answer or all declining moves on to the next hospitals, and if none confirms the rider and family are told to call 108 / 112. This is a demo protocol: a real deployment needs each hospital onboarded with a verified contact channel.
- **Crash black box:** the SOS carries the last 15 seconds of g-force and speed from the phone, shown to the hospital as a chart with the impact marked.
- **Data for the state:** every alert, near-miss and pothole is exported in iRAD format for Odisha's IIT Madras road-safety dashboard.
- **Hazards in other navigation apps:** confirmed potholes and speed breakers download as GPX for OsmAnd and Organic Maps and KML for Google My Maps; a road authority that joins Waze for Cities can submit the Waze feed; speed breakers go to OpenStreetMap only through a person's review. We found no way for a third party to add hazards to Google Maps itself: that would need a partnership with Google.

**Novelty**
- **The right hospital:** phone crash detection today (Google Pixel, Apple) calls 112, but it is built for cars, needs a premium phone, and stops at the control room; Indian two-wheeler alerts mostly text family. RakshaRide works on any phone, routes the patient by trauma capability and the cashless-treatment scheme (PM-RAHAT), and pre-alerts that hospital.
- **No-data alerts:** the alert works with no data, through a compact SMS code the server decodes.
- **Victims without the app:** bystander reporting needs no app, so victims who never installed it are covered.
- **Hardware fallback:** a ₹625 open-hardware unit covers the case where the phone is destroyed. Its firmware logic is tested and matches the app's simulator exactly.
- **State data:** the output plugs into the iRAD and state dashboards, not just a family WhatsApp group.

**Road safety impact**
- **Target:** cut the time from crash to hospital alert from tens of minutes (or never, for unwitnessed crashes) to under one minute. Raise the share of serious cases taken straight to a trauma-capable hospital.
- **How we measure it in a 90-day pilot,** compared with 108 records for the same stretch:
  - crash-to-alert time;
  - crash-to-hospital time;
  - the share of critical cases sent to trauma level 1 or 2;
  - false alarms per 1,000 rides;
  - the number of bystander-initiated reports.

**Evidence**
- **Crashes are deadlier:** severity rose from 21.6 to 36.3 deaths per 100 accidents (2005 to 2024, MoRTH).
- **Victims reach hospital late:** only about 21% reached hospital within the golden hour in a 2025 hospital study, and most arrive by taxi, auto or police vehicle (BMJ Global Health 2019).
- **Bystanders hold back:** 74% would not help (SaveLIFE Foundation), and 84% do not know the law protects them.
- **Policy support:**
  - the Supreme Court's May 2026 order to merge 108 into ERSS 112 with real-time GPS;
  - the cashless treatment scheme for crash victims, now run as PM-RAHAT (₹1.5 lakh for 7 days);
  - the ₹25,000 Rahveer Good Samaritan award.
- **Our tests (synthetic data):**
  - 200 of 200 simulated crashes detected;
  - 0 of 600 false alarms on potholes, dropped phones and hard braking;
  - 3.2 s from impact to confirmation.
- Sources are in RESEARCH.md; results are in results/RESULTS.md.

**Feasibility**
- **Who deploys it:**
  - Odisha's 108 / ERSS-112 control room and one trauma centre (SCB Cuttack or AIIMS Bhubaneswar);
  - CoERS for the data;
  - riders through a free web app, with no install needed.
- **Cost:**
  - the server is about ₹500 a month;
  - SMS costs about ₹0.15 per SOS;
  - the optional bike unit is about ₹625 (₹1,100 with the SMS module).
- **Pilot:** 90 days on NH-16 Cuttack–Khordha, with 500 riders recruited through delivery fleets and two-wheeler dealers.
- **Current stage:** a working proof of concept: web app, server, firmware that compiles, and 108 automated tests. Judges can try it live at https://mahak867.github.io/RakshaRide/ (it runs in the browser). A ride recorder and replay tool measure false alarms on real rides (TESTING.md). It has not yet been tested on real crashes or with a live SMS gateway, and Ride mode has not yet been checked on a real phone.
- **Responsible design:** rate limits per device against fake alerts, no phone number on the public QR page, anonymous bystander reports, tracking links that expire in 6 hours, and photos deleted after 30 days (RESPONSIBLE.md).

**Team**
Team name: RakshaRide. Mahak Fahad Koradan (team leader) and Roshini Ramkrishnan.
