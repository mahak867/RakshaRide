# Research: organiser, past winners, rivals, and what we change

*Sources: web search snippets as of 10 Dec 2026. coers.iitm.ac.in, paniit.org and iitm.ac.in could not be fetched from the build sandbox. Items marked (unverified) need checking.*

## Organiser: CoERS, IIT Madras
- **Funding and lead:** funded by MoRTH and led by Prof. Venkatesh Balasubramanian (RBG Labs, Department of Engineering Design).
- **Built:** e-DAR/iRAD data design (deployed by NICSI) and the Integrated Road Safety Dashboard.
- **Odisha:** signed an MoU with Odisha on 23 Dec 2024. Odisha adopted the dashboard in Jan 2026, and Balasubramanian calls it *"a governance tool rather than only a technology platform"*.
- **Chhattisgarh:** MoU with Chhattisgarh in Jul 2026.
- **What the judges want:** data that feeds state governance, deployable and low-cost tools that suit Indian conditions, and projects CoERS can carry on after the event.

## The event
The ₹6 L pool and the three challenges could not be confirmed online, because the event is not indexed yet. Past CoERS pools were ₹90k–₹1 L, so this one is much larger.

The likely format, based on past CoERS events (unverified for this one): an online submission, then a shortlist, then a finale at the summit. Past CoERS teams were capped at 3 members.

## Previous winners
| Event | Winners | What won |
|---|---|---|
| CoERS ADAS hackathon 2023 (HL Mando) | 1. Safety Guardians · 2. Safety Sentinels (IIT Roorkee) · 3. Tons of Tech | Bike safety alerts to a phone · LiDAR lane departure · **first-responder location + traffic-signal pre-emption** |
| BIMSTEC AI Road Safety, Jul 2026 | 1. Cipher · 2. Civics Forge · 3. Tejas (all Indian teams) | Not found in detail; one unconfirmed post links the winner to the RoadSoS emergency-response track (research/prior-art.md) |
| IITM Hackcidents 2023 (Renault Nissan) | 1. Team Megami | Collision shock-wave sensing |
| National 2025 / 2026 | Not found | Finalists included smart helmets, LiDAR lane discipline, pothole alerts, drowsiness detection |

**Pattern:** working prototypes with one clear user win. Two-wheeler and emergency-response projects both won in 2023. Smart helmets and drowsiness detectors are now crowded ideas.

## Open-source projects and rival products
- **Open source is weak.** Motorcycle crash-detection repos have 0–1 stars. Blackspot and speed-adaptation repos are toys. The useful ones are dispatch tools (Resgrid/Core, 240★), crowd incident reporting (Ushahidi, 735★) and fall datasets (SisFall).
- **Real rivals:**
  - **Bosch Help Connect:** separates a crash from a tip-over, sends medical data to a service centre, and claims it halves response time.
  - **Apple and Pixel crash detection:** a countdown, then an automatic call with a spoken location message.
  - **Life360:** live location for family and contacts.
- **What hackathon projects usually miss** (and what we add):
  1. A live location link that needs no app install.
  2. An automatic voice message to 112/108.
  3. A dispatcher timeline with a golden-hour clock.
  4. Bystander reports with no name required, plus Rahveer (₹25,000 Good Samaritan award).
  5. Battery-friendly "arms above 15 km/h".
  6. Medical ID and a helmet QR (we already had these).

## Policy hooks to use in the pitch
- **Supreme Court, May 2026:** trauma care is part of the right to life. States must merge 108 into **ERSS 112** within 3 months, with real-time GPS.
- **Cashless Treatment Scheme:** S.O. 2015(E), 5 May 2025. ₹1.5 L for 7 days. Since Feb 2026 it runs as **PM-RAHAT** (see research/prior-art.md).
- **Good Samaritans:** MV Act s.134A, and the Rahveer award of ₹25,000.
- **Odisha:**
  - Road deaths: 5,739 (2023) · 6,142 (2024) · **6,483 (2025), about 18 a day**.
  - About 1,366 ambulances on 108. The response-time target is 35 min in rural areas.
  - NHAI is reported to have identified 69 blackspots on NH-16 in Odisha.

## Upgrades made because of this research
1. **Live tracking link** (`/track.html?t=…`), with no app or login.
2. **Golden-hour clock and timeline** on the hospital desk: crash → alert → accepted → arrived.
3. **Bystander "I'm helping" button**, with no name required, plus Rahveer and s.134A information. Bystander reports count in the timeline.
4. **ERSS 112** is called first, with 108 as the backup. The spoken message for the operator reads out the location and blood group.
5. **iRAD-style CSV export** (`/api/export/irad.csv`), so CoERS and Odisha can load our data into their dashboard. This is the "governance tool" framing.

---
# Round 2: what people face, public views, and whether to switch ideas (10 Dec 2026)

## What people complain about (news and forums; Reddit could not be reached from this sandbox)
1. **No help arrives:** viral Reddit posts report an injured auto driver left bleeding for 40 minutes in Powai, and an injured driver waiting 30 minutes in Bengaluru while a crowd watched.
2. **Bystanders are afraid:** 74% would not help (SaveLIFE). 59% of Good Samaritans were detained by police anyway, and 84% don't know the law protects them.
3. **Nobody can find the crash:** in a highway drill, a 112 control room took **37 minutes to locate the caller** (ThePrint, "India's missing minutes").
4. **Victims arrive by taxi, auto or police vehicle, not ambulance** (BMJ Global Health 2019). Only about 21% reach hospital within the golden hour in one 2025 hospital study.
5. **Complaint apps close tickets without fixing anything:** BBMP Sahaaya complaints are marked "resolved" with the pothole untouched, one reopened 15 times; residents say "I have given up on these apps". Mumbai's pothole app resolved 64%.
6. **Odisha:** 6,483 deaths in 2025 (about 18 a day), rising despite ₹89.7 crore spent on road safety. The rural 108 target is 35 minutes, and 45–60 minutes in the KBK districts.

## Your friend's idea (ESP32 sensor pothole map + complaint-portal directory)
- **Not new:** MIT Pothole Patrol (2008) and Microsoft Research India's Nericell (2008, with a test-of-time award) did this. So did Boston's Street Bump. MapmyIndia's Mappls already gives pothole alerts, and MapmyIndia works with MoRTH and IIT Madras. A pothole-alert team already reached an IIT Madras hackathon (Hackcidents 2023).
- **Small impact on deaths:** potholes cause a small share of road deaths (official MoRTH figures put it at roughly 1–2%; see research/prior-art.md for the latest numbers and sources). Nobody has shown that pothole maps reduce deaths, because the weak step is the repair, not the detection.
- **The portal directory adds little:** governments already see their own portals. The real problem is that complaints don't get acted on.
- **Practical problems:** it needs many vehicles per road, speed breakers and manholes cause false detections, and it needs real field data to prove it works.
- Your friend's team has already entered this hackathon with this idea, so we would be competing directly with them.

## Decision: stay with emergency care (RakshaRide), and add bystander-initiated reporting
The biggest gap in the evidence is the first minutes after a crash. Usually the victim has no app, the people who find them are strangers, and the control room can't work out where the crash is. Our current build only helps riders who installed the app. The fix is **a one-tap web report for anyone at the scene** (no app or login). It sends GPS location, photos and the number of injured to the same hospital alert and tracking pipeline. It also shows the bystander their legal protection and the Rahveer award, and gives them a short code to read out to 112.
Optional: the rider app's motion sensor could flag possible potholes as a minor hazard layer on the risk map. This would be a side feature, not the pitch, and it does not use your friend's design.

---
# Round 3: road bumps from motion (12 Dec 2026)

The rider app and the frame unit now detect potholes, speed breakers and rough road from motion (`lib/bump.js`, `hardware/crash-unit/bump_logic.h`). Details, sources and limits are in research/prior-art.md section 2.7; simulated results are in results/RESULTS.md section 5.

- **Methods used:** gravity-based reorientation and speed-dependent peaks (Nericell, SenSys 2008); a speed gate, high-pass filtering, a horizontal-to-vertical ratio and GPS interpolation (Pothole Patrol, MobiSys 2008); the "drop first" signature of a pothole (G-ZERO in Mednis et al., DCOSS 2011); a quarter-car bike model to test against (after Mukherjee and Majhi, 2016).
- **What it does that a threshold on gyro or accelerometer changes does not:** it tells a pothole from a speed breaker from a rough stretch; it treats the front and rear wheel hits one wheelbase apart as one defect and rejects evenly spaced road joints, braking, knocks and slow riding; it scales thresholds and severity with speed; it corrects for GPS fixes arriving about a second late; and its reports go on the map and to the road authority only after independent riders confirm them, with clean passes later verifying the repair.
- **Honest status:** rule-based (v0), tuned and tested on simulated rides only. On those it made about a quarter as many false reports per km as Z-THRESH at 0.4 g and placed potholes about 4 m from the true spot instead of 11 m. None of this is measured on real roads yet; recorded rides with labels (`node tools/replay-rides.js`) come next. It stays a side feature: the same sensors collect it on every ride, and the pitch remains emergency care.
