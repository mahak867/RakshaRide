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

---

# Round 4: the hospital pre-alert — ATMIST handover and trauma-team activation (12 Dec 2026)

## ATMIST: what the receiving team expects to hear
- **ATMIST** = Age, Time (of injury), Mechanism of injury, Injuries sustained, Symptoms and signs, Treatments given. RCEM Learning (Royal College of Emergency Medicine, "Pre-alert" lesson) calls it the standard UK pre-alert tool and lists the minimum pre-alert data as ATMIST, crew call sign, ETA and special requirements.
- **NICE NG40, *Major trauma: service delivery* (17 Feb 2016), rec. 1.3.1** asks trauma networks for a structured pre-alert that records age and sex, time of incident, mechanism, suspected injuries, signs (vital signs and GCS), treatment so far, ETA, special requirements, call sign, call taker and time. **Rec. 1.3.3**: a senior nurse or the trauma team leader receives the pre-alert and decides the level of trauma-team response under written local guidelines. Our desk follows that split: the system suggests, the team decides.
- Scottish major-trauma guidelines (NHS Lothian, South East Scotland; NHS Grampian, North of Scotland) use ATMIST for pre-alert and handover and ask for a bedside handover of no more than 30 seconds.
- Evidence is thin. Wood K, Crouch R, Rowland E, Pope C. *Clinical handovers between prehospital and hospital staff: literature review.* Emerg Med J 2015;32(7):577–581, doi:10.1136/emermed-2013-203165: mnemonics are the main way handovers are standardised, but the evidence of benefit is inconclusive. (Its abstract does not name ATMIST.) Fitzpatrick D et al., Scand J Trauma Resusc Emerg Med 2018;26:45, doi:10.1186/s13049-018-0512-3: ATMIST was the mnemonic Scottish prehospital clinicians preferred (36% of 184).

**What we build (`lib/handover.js`):** an ATMIST handover from what the system actually has. Age comes from the rider's profile. Time is the crash time (IST) and minutes since. Mechanism uses speed before impact, peak g, a sensor-confirmed fall, helmet if sent, and who detected it (phone, crash unit or bystander). Injuries and Signs come only from the bystander report (number injured, "awake and talking?", heavy bleeding). Treatment is bystanders helping and first aid if reported. We add blood group, known conditions, ETA and the destination plan. Anything not reported says **unknown**: sex is not collected, breathing is not asked on the report form, and no vital signs or GCS ever reach us. The handover never names a diagnosis. It comes as structured fields, as a text of at most 300 characters for SMS and phones, and as a version for speech.

## Trauma-team activation suggestion: mapping our data to field-triage criteria
Sources, checked against the primary texts:
- **2021 national guideline:** Newgard CD, Fischer PE, Gestring M, et al.; Writing Group for the 2021 National Expert Panel on Field Triage. *National guideline for the field triage of injured patients: Recommendations of the National Expert Panel on Field Triage, 2021.* **J Trauma Acute Care Surg 2022;93(2):e49–e60**, doi:10.1097/TA.0000000000003627. (It is in this journal, not J Am Coll Surg 2023.) Red criteria (high risk) go to the highest-level trauma centre available. Yellow criteria (moderate risk) go to a trauma centre, which need not be the highest level.
- **2011 CDC guideline:** Sasser SM, Hunt RC, Faul M, et al. *Guidelines for field triage of injured patients: Recommendations of the National Expert Panel on Field Triage, 2011.* **MMWR Recomm Rep 2012;61(RR-1):1–20** (13 Jan 2012). Step 3 (mechanism) includes **"Motorcycle crash >20 mph"**, which means transport to a trauma centre that need not be the highest level.

| Our data | Tier | Stands in for | Honest limit |
|---|---|---|---|
| Bystander: injured person is **not** awake and talking | Full | 2021 red: "Unable to follow commands (motor GCS <6)" | A lay answer, not a GCS score |
| Bystander: heavy bleeding | Full | 2021 red: "Active bleeding requiring a tourniquet or wound packing with continuous pressure" | Lay report; nobody has assessed it |
| Speed before impact > 32.19 km/h (20 mph) | Standby | 2011 Step 3: "Motorcycle crash >20 mph" | The 2021 panel removed the speed requirement because it added little predictive value: the study it cites found "motorcycle crash >20 mph or with rider separation" predicted poorly (+LR 1.0–1.2) |
| Sensor-confirmed fall: at least 4 g, then tilted at least 50° and still (the detector's own two stages) | Standby | 2021 yellow: "Rider separated from transport vehicle with significant impact (e.g., motorcycle, ATV, horse, etc.)" | The sensors cannot tell whether the rider separated from the bike, and the criterion itself rests on limited data (same +LR 1.0–1.2 finding) |
| Rider profile mentions an anticoagulant or antiplatelet drug | Standby | 2021 yellow EMS judgment: "Anticoagulation use" | The rider's own text, not checked by a clinician |
| Rider profile mentions pregnancy | Standby | 2021 yellow EMS judgment: "Pregnancy >20 weeks" | Weeks unknown |
| Bystander reports 2 or more injured | Standby | Local rule, not a field-triage criterion | More than one patient may arrive |

Rules: any red proxy means **"Full trauma team"**. Any other trigger means **"Trauma alert / standby"**. Nothing means **"Routine: no activation criteria met"**, which the desk shows together with what is unknown, so that missing data is not read as minor injury. The thresholds are one `RULES` object. Every suggestion lists the reasons that fired it, with the criterion and the limit.

**Limits, stated on the desk too:**
1. The 2021 guideline says it is "not intended to guide mass casualty events or in-hospital trauma team responses". We borrow its criteria as the closest published risk markers. They are not a validated hospital activation tool, and our mapping has not been validated at all.
2. We have no vital signs, no GCS and no clinician's assessment. The suggestion is decision support for staff, not a diagnosis. The receiving team decides (NICE NG40 rec. 1.3.3), and the desk records that decision (who and when) apart from the suggestion.
3. A bystander report is linked to a rider's alert only by place and time (within 500 m and 60 min), so a link can be wrong. The desk says so.
4. Over- and under-triage are computed only from outcomes staff record when closing an alert ("trauma team needed: yes/no"). They are not compared with Injury Severity Score or any other reference standard. As a yardstick for later: the 2021 paper notes trauma-system targets of ≤5% under-triage and ≤35% over-triage, but those are for field triage to trauma centres, not for this desk.

---

# Round 5: measuring potholes with a depth sensor (12 Dec 2026)

Details, sources and simulated results: research/prior-art.md section 2.11.
- **What is reachable:** a web page on iPhone cannot read the LiDAR (Safari has no WebXR depth); native ARKit can (`sceneDepth`, metres plus confidence). Chrome on ARCore Android phones exposes WebXR depth, but ARCore depth does not need a ToF sensor, so most of it is estimated from motion. Scanner apps on LiDAR devices export PLY or OBJ.
- **What we built:** `lib/pointcloud.js` (robust road plane, depth below it, size, depth, volume, cold-mix quantity), a Depth sensor panel on the scan page (live WebXR depth, import, a labelled simulated scan), an iOS SwiftUI + ARKit module, and volume and cold mix on the authority desk and work-order CSV.
- **Honest status:** tested on simulated scans only. The iOS module has not been compiled and the WebXR mode has not been run on a phone. Published phone-LiDAR tests point to about ±1 cm accuracy and missed shallow potholes, so depth is most useful for potholes deeper than about 5 cm, and volume is the number the road authority can use to order material.

