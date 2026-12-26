# Prior art and competition research for Fall Guard

Research date: 11–12 December 2026. Written for the team before the final week.

**How to read this file**
- Every claim has a link. The links came from web search. Most pages could not be opened from our build sandbox (support.google.com and support.apple.com were blocked, for example), so the facts come from the search engine's summary of each page. Open the page before a number goes on a slide.
- *(vendor claim)* means the number comes from the company that sells the product.
- *(unconfirmed)* means there is only one weak source, such as a social-media post.
- *(not found)* means we searched and found nothing. It may still exist.
- "Fall Guard today" means the working tree on 11 Dec 2026. That includes the teammate's new motion bump detector (`lib/bump.js`) and the hazard repair loop in `lib/core.js`.

---

## 0. The short version

1. **Our "what is new" line about Google and Apple is wrong.**
   - Both already call emergency services and give the location: Apple after a 20-second alert, Pixel after 60 seconds. Pixel has done this in India since October 2023, and it dials 112.
   - What they do not do:
     - they are built for cars;
     - they run only on premium phones;
     - they need a working phone with network;
     - they stop at the control room, which still has to find the crash and choose a hospital.
   - In India, crash alerts from scooters, motorcycles and smart helmets go only to family contacts.
   - Position Fall Guard against these gaps.
2. **Crash detection on its own will not look new to these judges.**
   - Two-wheeler crash or fall detection already won:
     - a Smart India Hackathon 2019 hardware problem statement;
     - first place at the CoERS ADAS hackathon 2023;
     - first place at IIT Madras Hackcidents 2023.
   - The 2026 CoERS hackathon had a whole problem statement for emergency response (RoadSoS). The BIMSTEC track winner, Cipher, reportedly solved it *(unconfirmed)*.
   - What can still look new is what happens after detection, proven with real data.
3. **2026 policy is on our side.**
   - PM-RAHAT (February 2026) pays for treatment up to ₹1.5 lakh for 7 days at designated hospitals.
   - The Supreme Court (26 May 2026) ordered:
     - helplines merged into 112;
     - ambulance GPS linked to 112;
     - every facility graded for trauma readiness.
   - Odisha (13 August 2026) told its empanelled hospitals to treat crash victims free under PM-RAHAT.
   - Our hospital choice should use these words and these lists.
4. **The organiser's own lab built the systems to learn from.** RBG Labs at IIT Madras leads CoERS. It:
   - designed iRAD/e-DAR;
   - conceptualised Tamil Nadu's TAEI emergency-care programme (red/yellow/green triage and a real-time hospital reporting app);
   - built the Sanjaya blackspot tool;
   - built the Integrated Road Safety Dashboard, which Odisha adopted first (January 2026).
5. **Pothole detection is 2008 technology, and NHAI already does it on national highways.**
   - MIT's Pothole Patrol and Microsoft Research India's Nericell defined the method in 2008.
   - Ather scooters warn riders about potholes from fleet data (2026).
   - NHAI's AI dashcams cover about 40,000–50,000 km of national highways and send defects to the contractors.
   - The weak step is repair: complaint apps close tickets without fixing anything.
   - We found no other system where a repair counts as done only after several riders pass over the spot without a bump.
6. **A judge could find one technical gap.**
   - Browsers stop sending motion events to a page that is hidden or behind a locked screen.
   - Our web app has no Screen Wake Lock and does not handle the page being hidden.
   - Fix it, and say plainly that the bike unit covers the case where the phone is in a pocket.
7. **The fastest score gains** (section 6):
   - real-world proof: the bike unit on a real board, real rides, and a public motorcycle-fall dataset;
   - a timed "missing minutes" drill;
   - PM-RAHAT-aware hospital choice;
   - a demo video built around one real, timed chain.

---

## 1. Corrections for our own materials

This research only reports these issues. The owners of those files should make the changes.

| Where | What it says now | What the sources say | Suggested fix |
|---|---|---|---|
| README.md section 2 ("What is new"), SUBMISSION.md, deck slide 2 | Google and Apple phone crash detection "stops at SMS a contact" or "texts a family contact" | **Apple:** after an alert with no response (the support page copy of 7 Dec 2026 describes a 10 s alert, then a 30 s countdown), it calls emergency services. It plays an audio message with latitude, longitude and a search radius, then notifies emergency contacts ([Apple support](https://support.apple.com/en-mk/104959)). **Pixel:** after 60 s with no response, it calls emergency services and shares location and crash details. It launched in India in October 2023 and dials 112 ([9to5Google, 2023-10-31](https://9to5google.com/2023/10/31/google-pixel-car-crash-detection-new-countries/); [Google Store](https://store.google.com/magazine/car-crash-detection)). RESEARCH.md already describes this correctly. | "Apple and Pixel call 112 after car crashes, on premium phones. Indian two-wheeler and helmet alerts text family. None of them picks a hospital that can treat the injury or warns that hospital before the patient arrives." |
| RESEARCH.md, round 2 | "Potholes caused 2,161 deaths in 2023 (about 1.3%)" | *Correction (12 Dec 2026 re-check):* ThePrint/PTI and Telangana Today both give 2,161 for 2023, and the yearly figures from the same reply add up to 9,438 (1,555 + 1,481 + 1,856 + 2,161 + 2,385), so 2,161 is sourced; the lower 2023 figures below had no source we could find. A reply in Parliament (reported Feb 2026) gave 9,438 pothole-related deaths in 2020–2024. It gave 2,385 in 2024, and Uttar Pradesh had 5,127 (over 54%). Reports of the 2023 figure differ (1,320 or 1,369). A death counts only if the FIR names a pothole, so the real number is probably higher ([ThePrint](https://theprint.in/india/pothole-deaths-rise-53-in-5-years-up-accounts-for-over-half-of-9400-fatalities/2854367/); [Telangana Today](https://telanganatoday.com/pothole-related-deaths-rise-53-per-cent-in-five-years-centre-tells-parliament)). | "2,385 deaths in 2024 and 9,438 in 2020–24 (MoRTH reply in Parliament), probably under-counted." |
| RESEARCH.md, winners table | BIMSTEC 2026: "Projects not published" | Results on 2026-07-16: Cipher first, Civics Forge second, Tejas third ([Careers360](https://news.careers360.com/iit-madraas-hosts-first-bimstec-internatinal-ai-road-safety-hackathon-indian-teams-cipher-civics-forge-tejas-wins-top-honours)). A participant's LinkedIn post, seen only as a search summary, says Cipher's winning entry was for RoadSoS *(unconfirmed)*. Coverage says RoadSoS teams used phone motion sensors to detect crashes even without network. | Treat Cipher as a likely direct overlap. Section 5 shows how to stand apart. |
| SUBMISSION.md, deck slide on schemes | "Cashless Treatment Scheme 2025 (₹1.5 lakh for 7 days)" | The scheme now runs as **PM-RAHAT**, launched in Feb 2026: ₹1.5 lakh per victim for 7 days. Hospitals in AB PM-JAY count as designated, and 112 is to give callers the nearest designated hospital ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2228172)). | Use the PM-RAHAT name and its rules (improvement 6). |
| README section 2 (₹500) against README's components list, SUBMISSION and the deck (₹625, or about ₹1,100 with the SMS module) | Different prices for the bike unit | The repo contradicts itself. Also, only the version with the SIM800L (about ₹1,100) can send an SMS with no phone and no Wi-Fi. | Use one bill of materials everywhere: "₹625 (Bluetooth and Wi-Fi), ₹1,100 with the SMS module". |
| RESEARCH.md, rivals | Bosch "halves response time" | Bosch says help arrives "up to half" as fast. That is Bosch's own claim ([Bosch press release](https://bosch-presse.de/pressportal/de/en/faster-emergency-assistance-bosch-introduces-automatic-emergency-calls-for-motorcycles-211520.html)). | Add "(Bosch's own claim)". |
| hardware/README.md | "No location without a phone" | This undersells the unit. The phone streams `S,<kmh>,<lat>,<lon>,<epoch_s>` every second, and the unit keeps the last fix. If the phone dies in the crash, it can still send the last known position. It cannot get a fix if the phone was never connected. | "Sends the last position the phone gave it. A ₹250 GPS module is the next step." |
| data/hospitals.json | All 17 hospitals have `cashless:false` and `cashlessVerified:false`. Trauma levels are sourced for 2 of them. | The cashless tie-break does nothing yet. | See improvement 6. |

The README's two-wheeler share (46.2% of 2024 deaths) and rural share (70.8%) match the MoRTH 2024 figures reported by [ThePrint](https://theprint.in/economy/road-accidents-in-india-claimed-1-77-lakh-lives-in-2024/2957644/): 1,77,175 deaths in 2024.

---

## 2. Feature by feature

### 2.1 Crash detection on the phone

**Best in class and how they work**

**Apple Crash Detection** (iPhone 14 or later, recent Apple Watch)
- Combines a high-g accelerometer (up to 256 g), the gyroscope, barometer, GPS and microphone ([TechCrunch, 2022-10-10](https://techcrunch.com/2022/10/10/apple-offers-a-deeper-dive-into-crash-detection/); [9to5Mac, 2022-10-10](https://9to5mac.com/2022/10/10/how-crash-detection-works/)).
- Built for severe crashes in passenger cars: sedans, minivans, SUVs and pickups. Apple does not name motorcycles ([Apple support](https://support.apple.com/en-mk/104959)).
- After 20 s with no response, it calls emergency services, plays a recorded message with latitude, longitude and a search radius, then notifies contacts.

**Google Pixel Car Crash Detection** (Pixel 4a and later)
- Off by default. It needs a SIM card and location, physical-activity and microphone permissions.
- After 60 s with no response, it calls emergency services and shares location and crash details.
- Launched in India in October 2023, in English only ([9to5Google](https://9to5google.com/2023/10/31/google-pixel-car-crash-detection-new-countries/); [Digit](https://www.digit.in/news/mobile-phones/google-pixel-car-crash-detection-now-available-in-india-heres-how-it-works.html)).

**Sentiance** (a software kit that insurers and apps build into their own products)
- Announced a motorcycle crash model on 2024-04-30. It was trained on real crash data from 125 cc bikes and tuned for a phone on the handlebar.
- Claims 90% recall *(vendor claim)* ([Sentiance](https://sentiance.com/revolutionizing-motorcycle-safety-with-cutting-edge-crash-detection); [Mobility Outlook](https://mobilityoutlook.com/features/sentiance-unveils-motorcycle-crash-detection-system-to-slash-road-fatalities)).
- For cars it publishes more than 70% recall, and less than a 1-in-5 chance of one false alert per user over 5 years *(vendor claim)* ([Sentiance docs](https://docs.sentiance.com/sentiance-insights/overview-of-sentiance-insights/driving-insights/car-crashes)).

**Life360**
- Detects crashes from about 25 mph (40 km/h).
- Paid emergency dispatch is offered only in the US, Canada, UK, Australia, New Zealand and some EU countries ([Life360](https://www.life360.com/learn/how-does-crash-detection-work); [Life360 support](https://support.life360.com/hc/en-us/articles/23053410919063)).

**Samsung**
- No phone crash detection found.
- A "Car Crash Detect Wakeup" sensor was spotted in S24 Ultra and Z Fold5 software ([PhoneArena](https://www.phonearena.com/news/car-crash-detection-may-be-coming-soon-to-your-samsung-galaxy-s24-and-z-fold-5_id154807)).
- The Galaxy Watch has hard-fall detection.

**Research precedent:** WreckWatch (2011) sent phone accelerometer and sound data to a central server ([paper](https://www.dre.vanderbilt.edu/~schmidt/PDF/wreckwatch.pdf)).

**Their limits**
- They are built and tested for cars. None of the phone systems we found publishes results for a phone in a rider's pocket.
- They run only on premium phones. Apple had about 10% of India's smartphone shipments in 2025 ([IDC, 2026-02-16](https://www.idc.com/resource-center/press-releases/india-smartphone-market-2025-2026/)). We did not find Pixel's share *(not found)*.
- False alarms cost emergency services real time. In the 2022–23 ski season, 911 centres in Summit County, Colorado reported dozens to hundreds of false Apple crash calls from ski slopes. Reports give different counts ([MacRumors, 2023-02-03](https://www.macrumors.com/2023/02/03/apple-responds-to-false-crash-detection-report/); [Entrepreneur](https://entrepreneur.com/business-news/apple-crash-detection-is-overwhelming-ski-town-911-centers/444750)).
- They need a working phone with voice coverage, and they stop at the control room.

**What Fall Guard adopts**
- The same pattern:
  1. an impact gate (4 g or more while moving above 15 km/h);
  2. a confirmation (a tilt of 50° or more, then stillness, within 6 s);
  3. a countdown the rider can cancel (20 s, the same as Apple).
- Sentiance's lesson: motorcycle crashes need their own model and their own assumptions about where the phone is.

**What Fall Guard adds**
- It is built for two-wheelers first and runs in a browser on any Android phone, with no install.
- A frame-mounted unit acts as a second sensor when the phone is in a pocket, in a bag, or broken.
- Still to do: report false alarms the way Sentiance does, per 100 km and per rider-year (improvement 4).
- **Gap to close:** the web app does not request a Screen Wake Lock or react when the page is hidden.
  - Browsers do not send motion events to a hidden page. Chromium made this change in 2013 ([code review](https://codereview.chromium.org/23705010/); see also the [W3C spec](https://www.w3.org/TR/orientation-event/)).
  - Screen Wake Lock works in Chrome 84+ and Safari 16.4+ ([Chrome docs](https://developer.chrome.com/docs/capabilities/web-apis/wake-lock); [caniuse](https://caniuse.com/wake-lock)). There are reported bugs for iPhone apps added to the home screen ([WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=254545)).
  - See improvement 2.

### 2.2 Crash detection on the two-wheeler (bike, helmet, maker features)

**Best in class and how they work**

**Bosch Help Connect** (2020)
- Uses the inertial sensor of Bosch's motorcycle stability control (MSC) at 100 Hz. Its algorithm tells a real crash from a bike simply falling over.
- The phone app sends the alert to a Bosch service centre, which alerts rescue services.
- Bosch says help arrives up to half as fast *(vendor claim)*.
- It started in Germany, then reached riders with German SIM cards in 11 European countries. We found no India launch ([Bosch, launch](https://bosch-presse.de/pressportal/de/en/faster-emergency-assistance-bosch-introduces-automatic-emergency-calls-for-motorcycles-211520.html); [Bosch, update](https://www.bosch-presse.de/pressportal/de/en/help-connect-ensures-greater-two-wheeler-safety-225729.html)).

**BMW Motorrad Intelligent Emergency Call** (announced 2016)
- Uses a crash sensor plus the banking-angle sensor.
- After a severe crash it connects at once. After a minor fall it waits, and the rider can cancel.
- It uses the bike's own SIM, so it needs a mobile network ([BMW Group press](https://www.press.bmwgroup.com/global/article/detail/T0259550EN/with-the-optional-intelligent-emergency-call-bmw-motorrad-is-offering-a-motorcycle-ecall-system-for)).

**Standards**
- **EN 17249-5** covers emergency calls for L1/L3 powered two-wheelers. CEN approved it in January 2025, replacing CEN/TS 17249-5:2022 ([SÚTN listing](https://normy.normoff.gov.sk/norma/140521/nahlad); [EVS](https://evs.ee/en/cen-ts-17249-5-2022)).
- The EU eCall mandate covers only cars and light vans (M1/N1).
- The motorcycle industry body ACEM argues that two-wheeler crashes differ because the rider separates from the vehicle ([ACEM position paper](https://acem.eu/wp-content/uploads/2017/12/ACEM-position-paper-eCall-devices.pdf)).

**Helmet sensors**
- **Tocsen** sticks onto any helmet.
  - It asks the rider whether they are OK. After about 30 s it alerts contacts and other Tocsen users within about 3 km.
  - Contacts get an SMS even if they do not have the app. There is no subscription ([Galaxus](https://galaxus.de/en/page/tocsen-the-fall-sensor-that-calls-for-help-when-it-crashes-24877); [Bikerumor](https://bikerumor.com/aleck-tocsen-crash-sensor-punks-make-every-helmet-safer-smith-coming-soon/)).
- Others: ICEdot, Specialized ANGi, and Quin (in Fly Racing's Formula S) ([Cycle Gear](https://www.cyclegear.com/common-tread/how-crash-detection-technology-is-shaping-the-future-of-motorcycling); [Popular Science](https://www.popsci.com/bike-helmet-crash-detection)).
- **Garmin** bike computers detect incidents with a 30 s countdown. They text and email contacts only and do not call emergency services ([Garmin manual](https://www8.garmin.com/manuals/webhelp/edge1030/EN-US/GUID-F109FB24-B55D-49D2-B388-D042E7FBA965.html)).

**Indian smart helmets**
- **Altor** was on Shark Tank India season 1. Its helmets detect accidents and send an SOS to contacts ([Shark Tank Talks](https://sharktanktalks.com/altor-smart-helmet-shark-tank-india-update)). The Axor x Altor Apex costs ₹7,910 ([DriveSpark, 2025](https://www.drivespark.com/two-wheelers/2025/axor-x-altor-apex-smart-helmet-launched-price-features-other-key-details-here-075427.html)).
- **Vida Salvateur** planned a retrofit helmet device for about ₹1,300 in 2020. We could not confirm that it shipped ([Autocar Pro](https://www.autocarpro.in/feature/startups-innovate-to-enhance-helmet-safety-quotient-45313)).

**Indian vehicle makers**
- **TVS:**
  - Apache RTR 200 4V (2019): crash alert to emergency contacts ([Autocar Pro](https://www.autocarpro.in/news-national/tvs-launches-apache-rtr-200-4v-with-smartxonnect-tech-and-crash-alert-system-44267)).
  - iQube: crash and fall alerts ([TVS](https://tvsmotor.com/electric-scooters/tvs-iqube/smartxonnect-details)).
- **Ather:**
  - Crash Alerts send live location to up to 3 contacts and tell minor crashes from major ones.
  - FallSafe cuts motor power after a fall ([Ather](https://www.atherenergy.com/450S); [BISinfotech](https://www.bisinfotech.com/ather-energy-unveils-new-safety-features-for-two-wheelers/)).
- **Ola:**
  - Fall detection in MoveOS.
  - MoveOS 5 (July 2025) added an SOS that shares live location with contacts ([Autocar Pro](https://www.autocarpro.in/news/ola-electric-rolls-out-moveos-5-software-update-to-all-s1-scooters-and-roadster-x-motorcycles-127399)).
- **Royal Enfield** Wingman (Nov 2023): we could not confirm crash alerts.

**Research and open data**
- A 2019 *Data in Brief* dataset of powered two-wheeler falls and critical events ([PMC](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6660605/), DOI 10.1016/j.dib.2019.103828):
  - an IMU on the bike sampling at 1 kHz;
  - stunt-rider falls in a curve, on a slippery straight road and in a roundabout;
  - deliberate hard manoeuvres such as steep leaning;
  - we have not checked where the files are hosted or their licence.
- Related methods:
  - threshold rules on accelerometers and gyroscopes mounted on the bike (Boubezoul et al., 2013);
  - multivariate CUSUM change detection (Attal et al.);
  - an SAE paper from 2014 ([SAE](https://saemobilus.sae.org/content/2014-32-0022)).
- The brief mentioned "Tumbles". We found no product by that name *(not found)*.

**Their limits**
- Each is built into one brand's new vehicles (Bosch MSC bikes, BMW, TVS, Ather, Ola) or into a helmet costing ₹7,000 or more. None can be fitted to the bikes already on India's roads.
- Every Indian crash alert we found goes to family contacts, not to an ambulance or a hospital.
- All of them need the phone or a mobile network to send the alert.

**What Fall Guard adopts**
- From Bosch and BMW: telling a crash from a tip-over (two stages: tilt, then stillness).
- From BMW: alert at once for a severe crash, and wait with a cancel option for a minor one.
- From Tocsen: contacts get an SMS even if they do not have the app.

**What Fall Guard adds**
- A retrofit frame unit for any bike: ₹625, or ₹1,100 with SMS. It keeps the phone's last position and sends a structured SMS if the phone does not answer within 15 s.
- Two sensors in two places.
  - If the rider is thrown, the phone (with the rider) and the unit (with the bike) feel different motions.
  - After a crash, the Bluetooth signal strength between them might show that the rider and bike separated. The US field triage guideline treats rider separation as a reason to go to a trauma centre (section 2.4).
  - This is an idea to test, not a feature.
- Cheap evidence that no rival entry showed: replay the public fall dataset through `crash_logic.h` (improvement 4).

### 2.3 Getting the alert and the location to responders

**Best in class and how they work**

**RapidSOS** (US)
- A data clearinghouse. It sends crash data (airbag, rollover, speed, seatbelt) and location from connected cars and apps straight to 911 centres.
- Data from partners can go through a human check first ([RapidSOS](https://rapidsos.com/use-case/crash-response/)).

**Automatic location: AML and Android ELS**
- **AML** (Advanced Mobile Location, Europe) has the phone send its GPS position automatically when someone calls or texts the emergency number ([EENA spec](https://eena.org/document/aml-specifications-requirements)). We found no evidence that AML is used in India.
- **Android Emergency Location Service (ELS)** does the same job on Android. In India it is live only in Uttar Pradesh: UP Police with PertSol, from 2025-12-23, on Android 6 and later, triggered by a 112 call or SMS ([Google India blog](https://blog.google/intl/en-in/company-news/technology/activating-android-emergency-location-service-in-india/); [9to5Google](https://9to5google.com/2025/12/23/androids-emergency-location-service-arrives-in-india-after-nearly-10-years/)).

**112 India app** (C-DAC)
- A panic button sends the user's location to the state emergency response centre and to contacts.
- Its SHOUT feature alerts registered volunteers nearby; it has existed since December 2018 ([App Store](https://apps.apple.com/in/app/112-india/id1441951304); [Vikaspedia](https://en.vikaspedia.in/social-welfare/women-and-child-development/emergency-response-support-system)).
- It does not detect crashes.

**108** (GVK EMRI)
- Launched in Hyderabad on 2005-08-15, with GPS-based dispatch.
- Runs in 17 states and 1 union territory ([EMRI](https://www.emri.in/108-emergency/)).

**NHAI 1033** (the national highway helpline, with ambulances at toll plazas)
- August 2026 reports say NHAI wants an ambulance within 10 minutes for crashes within 10 km, with a ₹10,000 penalty for delays. This is not officially confirmed ([Swarajya](https://swarajyamag.com/infrastructure/nhai-mandates-10-minute-ambulance-response-within-10-km-of-highway-accidents-links-delays-to-rs-10000-penalty)).
- A call for proposals dated 2026-09-10 asks for an upgrade with:
  - real-time caller location;
  - multilingual voice AI;
  - "intelligent dispatch" ([News on AIR](https://newsonair.gov.in/nhai-to-upgrade-1033-national-highway-helpline-with-advanced-technology/); [Autocar Pro](https://www.autocarpro.in/news/nhai-plans-ai-and-location-tracking-upgrade-for-highway-helplines-134702)).

**AIS-140** (in force since 2018-04-01)
- Public service vehicles carry a tracking unit and panic buttons that alert a control centre ([ARAI](https://hmr.araiindia.com/Control/AIS/14201910518PMAIS-140.pdf)).

**Supreme Court order of 26 May 2026** (SaveLIFE Foundation v. Union of India) ([LiveLaw](https://www.livelaw.in/top-stories/trauma-care-part-of-right-to-life-supreme-court-directs-to-integrate-emergency-helplines-into-112-implement-pm-rahat-good-samaritan-scheme-536001); [ThePrint](https://theprint.in/judiciary/helpline-integration-pm-rahat-hospital-grading-scs-latest-push-for-trauma-care-reform-explained/2946940/); [order PDF](https://api.sci.gov.in/supremecourt/2024/49959/49959_2024_3_60_71558_FinalOrder_26-May-2026.pdf))
- Trauma care is part of the right to life (Article 21).
- 108 and other helplines must merge into 112 within 3 months.
- Ambulance GPS must be linked to 112, with audits of response times.
- Every facility must be graded for trauma readiness within 3 months.
- PM-RAHAT must be put into operation.
- Trauma registries must be set up within 4 months.
- States must set up grievance systems for Good Samaritans.

**Their limits**
- Finding the crash is the weak step. In a mock drill on a South Indian highway, a 112 control room took 37 minutes to locate the caller ([ThePrint](https://theprint.in/feature/around-town/after-the-crash-before-the-hospital-indias-missing-minutes-of-emergency-care/3081593/)).
- Automatic location (ELS) is live in one state, and we found no AML use in India.
- 112 India and SHOUT need an installed app and registered helpers.

**What Fall Guard adopts**
- From RapidSOS: send structured crash data (speed before impact, peak g, severity), not just a voice call.
- 112 first, then 108 as the backup, with a spoken message for the operator. This is already in the app.

**What Fall Guard adds**
- A compact SMS that a machine can read, which works with no mobile data, the gap that ELS and AML leave in most of India. It has the form `GHC1|lat,lon|time|severity|blood|id` plus a map link.
  - **Caveat:** today it goes to our own gateway number, not to 112 or 1033.
- Cheap next step: map our fields to the European eCall standards. EN 15722 defines the minimum set of data an eCall sends (time, position, direction, vehicle details and more), and EN 17249-5 adapts eCall to two-wheelers. Then a future 112 or 1033 link has a standard to read.

### 2.4 Choosing and pre-alerting the hospital

**Best in class and how they work**

**Evidence that the destination matters** (MacKenzie et al., *NEJM* 2006; [PubMed](https://pubmed.ncbi.nlm.nih.gov/16436768/))
- The study compared 18 top-level (Level I) trauma centres with 51 hospitals without trauma centres, in 14 US states.
- Deaths in hospital: 7.6% against 9.5% (relative risk 0.80).
- Deaths within one year: 10.4% against 13.8% (relative risk 0.75).
- Most of the benefit was for more severe injuries.

**US National Guideline for the Field Triage of Injured Patients** (2021) ([ACS handout](https://ww2.facs.org/media/2zdltley/field-triage-handout-vfinal-revise.pdf); [EMS.gov presentation](https://www.ems.gov/assets/FTG-FICEMS-presentation-5.2022.pdf))
- "Red" criteria cover injury patterns, consciousness and vital signs. They send the patient to the highest-level trauma centre.
- "Yellow" criteria cover how the crash happened and special cases. They send the patient to a trauma centre.
- "Rider separated from transport vehicle with significant impact (motorcycle …)" is a yellow criterion.

**TAEI** (Tamil Nadu Accident and Emergency Care Initiative) ([RBG Labs](https://ed.iitm.ac.in/~vb/rbg/Research/PublicPolicy/TAEI.html); [CoERS](https://coers.iitm.ac.in/about-rbg-new/); [evaluation report](https://hss.iitm.ac.in/ctap/wp-content/uploads/2025/04/TREval-Report-220425.pdf))
- RBG Labs at IIT Madras, the lab that leads CoERS, conceptualised it and helped put it in place.
- Emergency rooms use red, yellow and green triage zones.
- RBG built TAEI's reporting app, with real-time daily data from 80 hospitals.
- 946 ambulances and 2,320 emergency technicians work through GVK EMRI.
- The programme reports 24% fewer deaths in 2018 than in 2017 (its own figure).

**Pulsara** (US)
- Ambulance crews send a pre-alert with the arrival time and photos. The hospital acknowledges it and assigns a room.
- Florida gives it free to ambulance services ([Florida Health](https://www.floridahealth.gov/licensing-and-regulation/ems-system/pulsara.html)). We found no outcome data.

**India's trauma network**
- MoHFW's trauma care facility scheme ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=1945742); [MoHFW brief](https://main.mohfw.gov.in/sites/default/files/Prog%20brief%20Trauma%20component%20.pdf)):
  - aims for one facility every 100 km on highways;
  - Level I is only in large medical colleges;
  - Level III stabilises patients;
  - 196 hospitals have been supported.
- Odisha:
  - 107 trauma care centres: 89 government and 18 private.
  - A plan for Level III centres about every 50 km on national highways.
  - SCB Cuttack's 30-bed trauma unit is to grow to 500 beds ([ETV Bharat, Dec 2024](https://etvbharat.com/en/!state/odisha-government-to-strengthen-trauma-care-centres-in-hospitals-national-highways-enn24121005452)).
  - 55 new trauma care facilities were planned in 2022, on top of 33 existing ones ([OdishaBytes](https://odishabytes.com/govt-to-set-up-55-more-trauma-care-facilities-along-nh-in-odisha/)).

**PM-RAHAT** (launched February 2026) ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2228172); [West Khasi Hills district page](https://westkhasihills.gov.in/scheme/prime-minister-road-accident-victims-hospitalisation-assured-treatment-pm-rahat/); [Autocar Pro](https://www.autocarpro.in/news/government-launches-pm-rahat-scheme-for-cashless-treatment-of-road-accident-victims-131200))
- Cashless treatment up to ₹1.5 lakh per victim for 7 days.
- Stabilisation is covered for 24 h if the injury is not life-threatening, or 48 h if it is.
- The first admission must be within 24 h of the crash.
- AB PM-JAY hospitals count as designated.
- Anyone can call 112 for the nearest designated hospital and an ambulance.
- e-DAR links to the National Health Authority's claims system.
- A district page says 18,887 hospitals were shared with C-DAC for a 112 interface on 2025-06-17 *(unconfirmed)*.

**Odisha and PM-RAHAT**
- Odisha joined AB PM-JAY in January 2025 ([Business Standard](https://www.business-standard.com/health/odisha-joins-ayushman-bharat-pmjay-scheme-signs-mou-with-centre-125011300987_1.html)).
- On 2026-08-13, it told hospitals empanelled under AB PM-JAY and its own GJAY scheme to give free emergency treatment under PM-RAHAT and to run 24×7 help desks ([Orissa Post](https://www.orissapost.com/road-accident-victims-to-get-free-emergency-care-in-odisha-under-pm-rahat/); [ThePrint](https://theprint.in/india/odisha-directs-empanelled-hospitals-to-offer-free-treatment-to-accident-victims-under-pm-rahat/3014070/)).

**Their limits**
- We found no public, machine-readable list of Indian hospitals by trauma level *(not found)*. The Supreme Court's grading order may produce one.
- Through 112, PM-RAHAT gives the nearest *designated* hospital. As far as the sources say, that is not necessarily the nearest hospital able to treat a severe head or chest injury.
- Pre-alert tools such as Pulsara are made for ambulance crews, not for an automatic alert from a crash.

**What Fall Guard adopts**
- Destination by severity: a critical case goes to trauma level 1 or 2.
- A "stabilise, then transfer" plan when the trauma centre is more than 30 minutes further.
- A Pulsara-style desk: Accept, then Arrived, then Close.

**What Fall Guard adds**
- Still to do:
  - Replace the unverified "cashless" flag with "PM-RAHAT designated", taken from the official empanelment list.
  - Show the 24-hour rule and free treatment to both the bystander and the hospital (improvement 6).
  - Use TAEI's red/yellow/green on the desk, with field-triage reasons on each alert (improvement 7).
  - Check the trauma level of all 17 Odisha hospitals against the MoHFW and Odisha lists. Today only 2 of the 17 have a source.

### 2.5 Bystander reporting

**Best in class and how they work**

**GoodSAM** (UK) ([NIHR](https://evidence.nihr.ac.uk/alert/more-people-survived-cardiac-arrest-first-aiders-goodsam-alert/); [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC8757292))
- Alerts trained responders who are linked to ambulance dispatch: up to 3 within 300 m in London, or up to 5 within 800 m in the East Midlands.
- A study summarised by NIHR found that survival from cardiac arrest doubled when a responder accepted an alert.
- But only 1.3% (London) and 5.4% (East Midlands) of alerts were accepted. The study was observational.

**112 India SHOUT:** alerts registered volunteers near a panic alert (section 2.3).

**SaveLIFE Foundation surveys** (India)
- 74% of bystanders were unlikely to help ([GRSP](https://www.grsproadsafety.org/survey-in-india-reveals-that-3-out-of-4-bystanders-would-not-help-an-injured-road-crash-victim/)).
- 84% did not know about the Good Samaritan law, in a late-2018 survey ([Business Standard](https://www.business-standard.com/article/pti-stories/84-pc-people-unaware-of-good-samaritan-law-ngo-survey-finds-119020800620_1.html)).
- 88% believed Good Samaritans face legal hassles.
- Its Zero Fatality Corridor on the Mumbai–Pune Expressway reports 52% fewer deaths than the 151 in 2016, adjusted for COVID years ([Autocar Pro](https://www.autocarpro.in/news-national/mumbaipune-expressway-zerofatality-corridor-project-reduces-deathsby-52-79757)).

**Rah-Veer** (MoRTH)
- ₹25,000 to a Good Samaritan per incident, and ₹1 lakh each to the top 10 every year (guidelines dated 2025-04-21, [MoRTH](https://morth.nic.in/sites/default/files/Scheme-Guidelines-on-RahVeer.pdf)).
- An RTI reply, reported on 2025-12-01, says only 217 people had been rewarded since 2021-10-03 ([The Wire](https://m.thewire.in/article/government/rti-reveals-government-rewarded-only-217-good-samaritans-in-four-years)).

**Tocsen "Heroes Nearby":** alerts other Tocsen users within about 3 km (section 2.2).

**Their limits**
- All of them need an installed app and a registered helper, and even in the UK few alerts are accepted.
- In India the main barrier is fear of the police and legal trouble, not a missing app.

**What Fall Guard adopts**
- The report page shows the law (MV Act section 134A) and the Rah-Veer award.
- It gives the bystander a short code to read out to 112.

**What Fall Guard adds**
- A 3-tap report from a QR code on the helmet or a signboard, with no app and no name. We found no other system where a passer-by without an app reports straight into a hospital pre-alert.
- Cheap next steps:
  - Tell the bystander that treatment is free under PM-RAHAT. That answers the fear of being asked to pay.
  - Once states publish a channel under the Supreme Court's direction, show how to complain about harassment.
- Do not oversell Rah-Veer: only 217 awards were paid in four years.

### 2.6 Blackspot risk map and speed warnings

**Best in class and how they work**
- **Google Maps accident-prone area alerts** (announced 2025-11-06) ([Google India blog](https://blog.google/intl/en-in/products/explore-communicate/google-maps-in-india-keeping-you-informed-with-new-safety-disruption-alerts/); [TechCrunch](https://www.techcrunch.com/2025/11/06/google-maps-upgrades-navigation-in-india-with-gemini-safety-alerts/)):
  - on Android in Gurugram, Cyberabad, Chandigarh and Faridabad, using police data;
  - speed limits come from the authorities;
  - Google has a partnership with NHAI.
- **Mappls (MapmyIndia):**
  - An agreement with Gujarat Police (2025-11-18) for black-spot, accident-zone and speed-limit alerts ([DeshGujarat](https://deshgujarat.com/2025/11/18/gujarat-police-mapmyindia-ink-mou-mappls-app-to-provide-real-time-traffic-alerts-black-spot-updates/)).
  - Voice alerts in Punjabi in Punjab.
  - An agreement with MoRTH and IIT Madras in December 2021 ([DQ India](https://www.dqindia.com/mapmyindia-morth-iit-madras-collaborate-for-road-safety-with-iot)).
- **CoERS Sanjaya:** maps blackspots and emerging blackspots for police and road agencies. Launched in Haryana (2024-01-18) and Chhattisgarh (2026-07-23) ([IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-centre-excellence-road-safety-launches-sanjaya)).
- **iRASTE** (Nagpur) ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=1827881); [IndiaAI](https://indiaai.gov.in/case-study/using-predictive-ai-to-reimagine-road-safety-in-india)):
  - found 38 black spots and 33 "grey spots" (places where risk is emerging);
  - CSIR-CRRI drew up road design fixes for them;
  - 50 buses were fitted with collision warning.
- **Why speed matters:** WHO said in 2017 that a 5% cut in average speed can cut fatal crashes by 30% ([WHO](https://www.who.int/news-room/detail/05-05-2017-speed-management-key-to-saving-lives-making-cities-more-liveable)). A summary of WHO's later second-edition speed manual on iRAP's site gives 20% for the same cut ([iRAP](https://irap.org/?p=4481)). Quote the range or the lower figure.

**Their limits**
- Blackspot alerts are no longer new. Google and Mappls already ship them in several cities, using police data.
- Official lists are slow: a spot is listed only after several deaths over years.

**What Fall Guard adopts**
- Official blackspot lists (weight 20) and advisory speeds of 40 or 50 km/h.

**What Fall Guard adds**
- Near-miss data (hard braking) and crashes detected by the app. Like iRASTE's grey spots, these can flag a place before deaths pile up.
- Send them to CoERS's Sanjaya and the state dashboard instead of building a rival map.
- In the pitch, present this as a data feed for CoERS, not as a rider feature that competes with Google Maps.

### 2.7 Pothole detection from motion

**Best in class and how they work**

**Pothole Patrol** (MIT, MobiSys 2008) ([paper](https://people.cs.rutgers.edu/~badri/553dir/papers/sensor/mobisys08.pdf); [MIT course notes](https://6s062.github.io/6MOB/2018/materials/pothole.pdf); [project page](https://people.csail.mit.edu/hari/nmsweb/projects.ia/cartel/doku.php@id=p2_pothole_patrol.html))
- Ran on 7 taxis in Boston, with an accelerometer at 380–400 Hz plus GPS.
- A chain of filters: speed, high-pass, z-peak, xz-ratio and speed-vs-z. The last three were trained on labelled data.
- Detections were clustered on the server. After clustering, over 90% of the reported potholes were real road anomalies.
- The project page lists false positives from manholes, drains and tiled roads.

**Nericell** (Microsoft Research India, SenSys 2008, Bangalore) ([Microsoft Research](https://www.microsoft.com/en-us/research/project/nericell/); [Wikipedia](https://en.wikipedia.org/wiki/Nericell))
- "Virtual reorientation" works out the vehicle's axes for a phone lying at any angle, using gravity plus the direction of braking.
- Uses "z-sus" (a sustained dip) at low speed and "z-peak" at high speed. Secondary sources give a 25 km/h split.
- Also detected braking and honking.
- Used the accelerometer to switch on costlier sensors only when needed.
- Won test-of-time awards in 2019.

**Other research**
- **Wolverine** (IIT Bombay, COMSNETS 2012) reoriented the phone with the magnetometer, then classified with k-means and an SVM. Per the summary we found, it could not tell potholes from speed breakers.
- **Mednis et al.** (DCOSS 2011) compared four simple detectors on Android phones in a car: Z-THRESH (0.4 g), Z-DIFF (0.2 g), STDEV(Z) (0.2 g) and G-ZERO (0.8 g), with true-positive rates of 78%, 92%, 81% and 73% ([EDI](https://www.edi.lv/publications/real-time-pothole-detection-using-android-smartphones-with-accelerometers/)). These are threshold rules on one axis, the same family as a "gyro or accelerometer change" detector.
- **Jain, Singh, Bali and Kaul** (NSDR 2012, "Speed-breaker early warning system") detected speed breakers from phone accelerometers in Indian traffic, over 678 km driven by 22 drivers.
- **Mukherjee and Majhi** ("Characterisation of road bumps using smartphones", *European Transport Research Review* 8:13, 2016) used quarter-car and half-car models at 100 Hz with a 4 Hz low-pass filter to characterise bumps, and observed two-wheelers crossing a 3.5 m × 0.12 m bump at 15 ± 2 km/h.

**Roughness apps** (these measure ride roughness as an IRI score)
- **RoadBounce** (Definitics, India) rates roads Good, Fair, Poor or Very Poor. It claims work with a state PWD on more than 90,000 km *(vendor claim)* ([RoadBounce](https://roadbounce.com/); [Highways Today](https://highways.today/2017/02/01/roadbounce-app-measures-road-roughness-driving-comfort-go/)).
- **Roadroid** is commercial and has been validated against laser IRI measurements.
- The World Bank's free **RoadLab Pro** failed on fully broken sections in a study in Nigeria ([Reading](https://centaur.reading.ac.uk/118510/1/B1005031419.pdf)).

**Fleets**
- **Ather Pothole+ alerts** are built from Ather scooters' own data. Ather showed them on 2025-08-30 and rolled them out in 2026 to Gen 2 and later scooters, with dashboard and audio alerts ([Autocar India](https://www.autocarindia.com/bike-news/ather-rolls-out-pothole-alerts-for-gen-2-scooters-440337); [YourStory](https://yourstory.com/2026/07/ather-energy-pothole-alert-feature-gen-2-above-electric-scooters)).
- **Waymo** robotaxis send pothole data to cities through Waze for Cities (announced 2026-04-09). Austin crews had filled one reported pothole by 2026-06-29 ([Waymo](https://waymo.com/blog/2026/04/partnering-with-waze-to-help-cities-patch-their-potholes/); [TechCrunch](https://techcrunch.com/2026/04/09/waymo-robotaxis-are-tracking-potholes-and-sharing-that-data-with-waze-users); [Community Impact](https://communityimpact.com/austin/central-austin/transportation/2026/06/29/waymo-vehicles-helping-austin-spot-potholes-through-new-data-sharing-program)).
- **Intents Go** (with HERE, 2020) claimed more than 120,000 active users mapping Indian potholes from phones ([The Next Web](https://thenextweb.com/news/how-this-startup-is-mapping-indias-potholes-using-just-your-phone)).

**NHAI AI dashcams** (2026)
- Cameras on patrol vehicles log about 40 kinds of defects with location and photo, and send them to the contractor responsible for that stretch.
- Announced in March 2026 for about 40,000 km ([News on AIR, 2026-03-20](https://www.newsonair.gov.in/nhai-to-introduce-ai-powered-dashcam-monitoring-system-for-operations-management)).
- Later reports say nearly 50,000 km, with 92,088 defects flagged in the first two months, about 15% of them potholes. These are press figures; we found no primary NHAI statement ([Swarajya](https://swarajyamag.com/news-brief/nhai-brings-dashcam-vigilance-to-50000-km-of-highways-lapsing-contractors-to-face-auto-penalties); [Cartoq](https://www.cartoq.com/car-news/nhai-dashcam-monitoring-50000-km-highways/); [Indian Infrastructure](https://indianinfrastructure.com/news/nhai-brings-50000-km-of-national-highways-under-dashcam-surveillance-detects-over-92000-defects-12855146)).

**Open data:** the PVS (Passive Vehicular Sensors) datasets.
- 9 recordings, from 3 cars with 3 drivers in Brazil, on routes of about 11–14 km.
- Each has GPS, a camera, accelerometers, gyroscopes and a magnetometer.
- Published on Kaggle and a UFSC server, per the GitHub project jefmenegazzo/Intelligent-Vehicle-Perception-Based-on-Inertial-Sensing-and-Artificial-Intelligence (found through a [mirror](https://github.imc.re/jefmenegazzo/Intelligent-Vehicle-Perception-Based-on-Inertial-Sensing-and-Artificial-Intelligence)).
- It covers cars, not two-wheelers. We did not check its labels.

**Their limits**
- **Street Bump** (Boston) showed the two classic problems:
  - Sunken manhole covers made four times as many bumps as potholes. The city then worked with utility companies to fix the 1,250 worst covers ([City of Boston](https://boston.gov/departments/new-urban-mechanics/street-bump)).
  - The data came mostly from people with smartphones and cars, so poorer areas were under-reported (Kate Crawford in [EdWeek, 2013](https://edweek.org/education/opinion-street-bumps-big-data-and-educational-inequality/2013/03); [Next City](https://nextcity.org/daily/entry/big-data-good-bad-help-disadvantaged-communities)).
- Almost every published method was tested in cars. We found no public accuracy study for two-wheelers *(not found)*.
- National highways now have NHAI's own dashcams. The gap is state, district and city roads.

**What Fall Guard adopts** (`lib/bump.js` on the phone, `hardware/crash-unit/bump_logic.h` on the frame unit; the same logic, checked line for line)
- From Nericell: virtual reorientation from gravity, so the phone can sit at any angle; and speed-dependent detection (a peak above a threshold that grows with speed, plus a sustained-hump detector for gentle, slow features).
- From Pothole Patrol: the speed gate, high-pass filtering, a z-peak scaled by speed, a ratio of horizontal to vertical acceleration to reject braking and handling, GPS position by interpolation, and confirmation by clustering several riders' reports on the server (`lib/core.js`).
- From the G-ZERO idea in Mednis et al.: a pothole drops first (the wheel briefly loses support) and then hits.
- From the quarter-car modelling in Mukherjee and Majhi: the simulator used to test it.

**How it goes beyond a threshold on gyro or accelerometer changes**
- **It names the defect.** A threshold reports any jolt as a "pothole". `lib/bump.js` separates potholes (drop first, then hit), speed breakers (lift first, smooth over a metre or more) and rough stretches (reported once per stretch, with start, end and length), and rejects road joints, braking, knocks and anything below 12 km/h.
- **It uses the two-wheeler's geometry.** The rear wheel hits the same defect one wheelbase after the front (about 1.3 m, so wheelbase ÷ speed seconds later). The two hits are one event, and evenly spaced repeats are expansion joints, which Pothole Patrol also found among its false positives.
- **Its thresholds scale with speed and with how rough the road already is,** so a bad road does not fire on every bump, and severity is normalised by speed.
- **It puts the report in the right place.** Phone GPS fixes arrive about a second late; at 40 km/h that is 11 m. The detector places each event on the track at the moment of the jolt instead of at the latest fix.
- **Its reports are evidence, not complaints.** One device's report does not reach the road authority; independent riders must confirm it, and later clean passes over the spot verify a repair (section 2.8).
- **On simulated rides** (240 rides, 240 km, four mounts, 15–70 km/h; `results/RESULTS.md` section 5), it made 0.53 false reports per km against 2.33 for Z-THRESH at 0.4 g on the acceleration magnitude, with 88% precision and 81% recall for "any defect" against 66% and 89%; and it placed potholes a median 4.2 m from the true spot against 11.3 m at the latest GPS fix. **These numbers are from a model, with thresholds tuned on the same model; they are not field results.**

**Where it is no better, or untested**
- It is rule-based (v0). Pothole Patrol trained its filters on labelled drives; Wolverine used an SVM. We have no labelled two-wheeler rides yet, so we could not train or test on real data.
- Severity agrees only weakly with the simulated depth or height (the peak depends as much on a defect's length and the speed).
- Small potholes crossed fast are often missed, and a gentle hump crossed below about 15 km/h is often not felt.
- A knock on the phone is rejected partly because a simulated knock is a clean one-sided pulse; a real phone in a holder may ring. Untested.

**What Fall Guard adds**
- Tuning for two-wheelers. If we label our own rides, that may be the first public labelled two-wheeler set; we found none.
  - The thresholds are tuned on simulated rides today, so real labelled rides come first (improvement 4). `tools/replay-rides.js` already runs the detector over recorded rides and matches it against the rider's pothole and speed-breaker labels.
- Still to do: a coverage layer showing km ridden per cell, built from the pass data the app already collects. Then the map can say "not ridden" rather than "ridden, no bumps", which answers the Street Bump bias problem.
- Severity normalised by speed, which a warning to riders needs, and a voice warning before hazards other riders have confirmed.

### 2.8 Pothole reporting and the repair loop

**Best in class and how they work**

**Rajmargyatra** (NHAI, launched August 2023) ([NHAI press release](https://nhai.gov.in/nhai/sites/default/files/2023-08/Press_Release_Rajmaarg_Yatra_App.pdf); [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2100383); [App Store](https://apps.apple.com/in/app/rajmargyatra/id6449488412))
- Geo-tagged photo and video complaints go to NHAI officials for that stretch (reports say through the nearest toll plaza). Unresolved complaints escalate automatically.
- The app can also call 1033 and lists nearby hospitals.
- When checked, its App Store rating was 2.6/5 from 398 ratings.

**Tamil Nadu Namma Salai**
- Covers state highways only, and checks the reporter's location ([Citizen Matters](https://citizenmatters.in/namma-saalai-app-potholes-highways-repair-omr-road-infrastructure-chennai/)).
- The 2026 state budget (reported 2026-08-05) announced an AI-powered Safe Roads Mission built around the app, with ₹250 crore for repairs ([DT Next](https://www.dtnext.in/news/tamilnadu/tn-budget-2026-ai-to-power-safe-roads-app-to-report-potholes)).

**Maharashtra PCRS** (launched August 2024, with C-DAC) ([Bridge Chronicle](https://www.thebridgechronicle.com/news/pwd-launches-app-for-quick-pothole-repairs-promises-three-day-turnaround); [Free Press Journal](https://www.freepressjournal.in/mumbai/maharashtra-govt-approves-pcrs-20-app-for-citizens-to-report-potholes-road-issues))
- Covers 1.18 lakh km of PWD roads.
- Junior engineers must act within 72 hours.
- PCRS 2.0 was approved on 2025-03-28.

**BBMP** (Bengaluru)
- Fix Pothole and Sahaaya closed complaints without a repair ([Deccan Herald](https://www.deccanherald.com/india/karnataka/bengaluru/bbmp-s-fix-pothole-mobile-app-ineffective-say-residents-3147925)).
- Sahaaya 2.0 added double escalation ([Deccan Herald](https://www.deccanherald.com/india/karnataka/bengaluru/sahaaya-2-0-s-double-escalation-feature-plugs-no-resolution-gap-2873920)).

**FixMyStreet** (UK)
- Asks the reporter later whether the problem is still open or fixed.
- When searched, its counter showed about 7.28 million reports, with 2.79 million marked fixed ([FixMyStreet](https://www.fixmystreet.com/)).

**NHAI contracts**
- Dashcam defects go to the contractor with photo evidence. Penalties follow the contract terms, and NHAI plans to automate them (section 2.7).
- National highway EPC contracts carry a **defect liability period**: 5 years for flexible (bitumen) pavement and 10 years for rigid (concrete) pavement. During it, the contractor is bound to fix defects; after it, the cost falls on the government ([MoRTH circular, 2018-08-21](https://morth.gov.in/sites/default/files/comprehensive_compendium_circular/130.163-21.08.2018%20DLP%20for%20EPC%20works.pdf); [Rajya Sabha reply](https://rsdebate.nic.in/bitstream/123456789/752978/1/PQ_266_18122024_U2664_p354_p363.pdf)).

**Their limits**
- "Closed" does not mean "fixed". Complaint apps close tickets without repairs, and the only check is the reporter (FixMyStreet), or there is none at all.
- Each portal covers one road owner (NHAI, the state PWD or the city), and citizens do not know who owns which road.

**What Fall Guard adopts** (the teammate's work in `lib/core.js`)
- A public status and timeline, as in FixMyStreet and SeeClickFix.
- Deadlines in days by severity, like PCRS.
- A work-order export (CSV and GeoJSON) for engineers.
- Reporters stored only as short salted hashes.

**What Fall Guard adds**
- A repair counts as "verified fixed" only after 5 clean passes by 3 different riders. New bumps after a fix claim reopen the hazard. We found no portal or app that checks a repair with sensor data from later road users.
- Cheap next steps:
  1. Send each work order to the road owner, by road class:
     - national highway: NHAI, through Rajmargyatra or 1033;
     - state highway: the state PWD;
     - city road: the municipal body.

     Use the road reference in OpenStreetMap to decide.
  2. Flag national-highway defects that fall inside the defect liability period, so the desk can say the contractor must pay.
  3. Send sunken or open manholes to the utility company, as Boston did.
- This matches the 2026 RoadWatch criteria: data accuracy, complaint routing and budget transparency.

### 2.9 Camera pothole depth scan

**Best in class and how they work**
- **vialytics** (Germany): a phone on the windscreen takes a photo of the road about every 4 m, and AI rates 15 classes of damage. It claims more than 500 municipalities as users *(vendor claim)* ([vialytics](https://www.vialytics.de/en/system)).
- **RoadBotics** (US): rates road segments from 1 to 5 using video. It claimed 98% accuracy *(vendor claim)* ([IEEE Spectrum](https://spectrum.ieee.org/cars-that-think/transportation/sensors/roadbotics-ai-could-change-the-way-cities-maintain-roads)).
- **Research:** 2025 preprints find that models estimating depth from a single photo do poorly on potholes. They also note there is no reliable open dataset of pothole depths ([arXiv 2504.13648](https://arxiv.org/pdf/2504.13648v1.pdf); [arXiv 2505.21049](https://arxiv.org/pdf/2505.21049)).

**Their limits**
- The commercial systems rate damage. None of them claims centimetre depth from one photo.

**What Fall Guard adopts**
- Depth Anything V2 running in the browser, with a 25 cm ground grid for scale.

**What Fall Guard adds or should change**
- Call the depth approximate. Our 0.4–0.5 cm error figure was measured on generated depth maps only.
- Use the scan as photo evidence that confirms a motion hit (the pothole was both seen and felt). The hazard loop already rewards this. Do not present it as a measurement.
- Where the phone has real depth (LiDAR, time-of-flight or AR depth), measure in metres instead: section 2.11.

### 2.10 Data for the state

**Best in class and how they work**
- **iRAD / e-DAR**, the national crash database:
  - launched on 2020-01-13;
  - designed by RBG Labs and run by NICSI;
  - in all 36 states and union territories by November 2022 ([CoERS](https://coers.iitm.ac.in/irad/));
  - e-DAR now links to PM-RAHAT claims (section 2.4).
- **Integrated Road Safety Dashboard** (IIT Madras): Odisha was the first state to use it, on 2026-01-16 ([IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-develops-integrated-road-safety-dashboard)).

**Their limits**
- Police-recorded data arrives after the fact and has no near-misses.

**What Fall Guard adopts**
- A CSV export in the iRAD style, with the Odisha dashboard as the target.

**What Fall Guard adds**
- A feed of crashes detected by the app, near-misses and confirmed hazards.
- Cheap next step: match column names to the e-DAR data dictionary, if we can get it. Mark each row's source (app, unit or bystander) so the state never mistakes it for a police record.

### 2.11 Depth-sensor (LiDAR / time-of-flight) pothole measurement

*Checked 12 Dec 2026. Code: `lib/pointcloud.js`, the Depth sensor panel in `public/scan.html`, `ios/FallGuardDepth/`.*

**What each route can reach**

| Route | Where | What the code gets | What we built |
|---|---|---|---|
| Web page on iPhone / iPad (Safari) | LiDAR iPhone Pro / iPad Pro | Nothing: Safari on iOS has no WebXR depth sensing ([web-features](https://web-platform-dx.github.io/web-features-explorer/features/webxr-depth-sensing)), so a page cannot read the LiDAR | The page says so and offers the two routes below |
| Native ARKit | LiDAR iPhone Pro / iPad Pro | `ARFrame.sceneDepth` (`ARDepthData`): per-pixel distance in metres from the camera plane (`DepthFloat32`) plus a confidence map (low / medium / high), when `.sceneDepth` is in the world-tracking `frameSemantics` ([Apple: ARDepthData](https://developer.apple.com/documentation/arkit/ardepthdata), [confidenceMap](https://developer.apple.com/documentation/arkit/ardepthdata/confidencemap)) | `ios/FallGuardDepth`: SwiftUI + ARKit, tap the pothole, merge 8 frames, measure with a Swift port of `lib/pointcloud.js`, report or export JSON. **Not compiled or run** |
| WebXR Depth Sensing in Chrome | ARCore Android phones that support depth | `XRFrame.getDepthInformation(view)`: CPU depth in `luminance-alpha`, `unsigned-short` or `float32`, times `rawValueToMeters`, measured from the camera plane, mapped to the view by `normDepthBufferFromNormView` ([W3C WebXR Depth Sensing Module](https://www.w3.org/TR/webxr-depth-sensing-1/)). Chrome Android has it since version 90; Chrome 139 added raw/smooth choice, pause/resume and depth that need not match the view ([Intent to Ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/6z48GgKC95I)). The depth comes from ARCore's Depth API, which "does not need a ToF sensor" but may combine one if present, and not every ARCore device supports it ([ARCore Depth guide](https://developers.google.com/ar/develop/java/depth/developer-guide)) | Live "Start AR depth measure" in the scan page: 6 depth frames merged in the AR reference space, then measured. **Not run on a phone**. Because most Android depth is estimated from motion rather than a hardware sensor, the report mode is `depth-sensor`, not `lidar` |
| Scanner-app export | Any LiDAR device | PLY or OBJ point clouds in metres (Laan Labs' 3D Scanner App was used this way in the studies below) | Import on the scan page: ASCII and binary PLY, OBJ, and our compact JSON (`fallguard-depth` v1), up to 40 MB / 2 million points |

**Accuracy to expect, from the literature**
- **iPhone 12 Pro LiDAR, general:** about ±1 cm absolute accuracy on small objects; objects with sides above 10 cm are measured reliably, the limit of detection is about 5 cm; range up to 5 m (Luetzenburg, Kroon & Bjørk, *Sci Rep* 11, 22221, 2021, [doi:10.1038/s41598-021-01763-9](https://doi.org/10.1038/s41598-021-01763-9)). So a 1 cm depth error is 20–33 % of a 3–5 cm pothole but about 10 % of a 10 cm one.
- **Potholes with iPhone 12 Pro LiDAR:** Zeybek & Ediz (*Advanced LiDAR* 2(2):48–53, 2022, [PDF](https://publish.mersin.edu.tr/index.php/lidar/article/download/465/589/3188)) scanned four potholes, picked road points by region growing, fitted a least-squares plane and took point-to-plane distance as depth (our method too). They report depths of about 3–15 cm but **no comparison with a reference survey**; photogrammetry from the same phone gave more detail, and the phone's IMU misaligned overlapping scans.
- **Pavement with iPad / iPhone LiDAR vs a survey-grade scanner:** best-case resolution about 1 cm; small cracks and **shallow potholes were missed**; longer scans distorted the surface; the authors conclude it "falls short of providing the necessary resolution and accuracy" for comprehensive road-damage assessment (Beavers et al., Mineta Transportation Institute report 24-16, 2024, [doi:10.31979/mti.2024.2224](https://rosap.ntl.bts.gov/view/dot/75721)).
- **Volumes with phone LiDAR (not potholes):** an iPhone 13 Pro Max with the 3D Scanner App measured a utility trench at 23.6 m³ against 24.2 m³ from a Trimble SX12 scanner (2.3 %), with a 2 cm mean surface difference; the report recommends short scan loops (FHWA-HRT-25-015, [PDF](https://highways.dot.gov/sites/fhwa.dot.gov/files/FHWA-HRT-25-015.pdf)). iPhone 12 Pro stockpile volumes were within 0.6–1.9 % for regular shapes and 4.5 % for a sand pile (Chathuranga et al., ISPRS Archives XLVIII-M-10-2025, 2026, [PDF](https://isprs-archives.copernicus.org/articles/XLVIII-M-10-2025/91/2026/isprs-archives-XLVIII-M-10-2025-91-2026.pdf)). These are objects of cubic metres; a pothole holds a few litres, so the relative error will be larger.
- **Why volume, not length × width × depth:** on terrestrial-laser scans of potholes in Vellore, the length × width × depth rectangle gave about 2 to 4.5 times the volume of the scanned surface, so it over-orders patching material (Riyaz Khan & Vasantha Kumar, *Civil Engineering Journal* 11(7), 2025, [PDF](https://civilejournal.org/index.php/cej/article/download/5954/1890/16240)). Their depth agreed with field measurement to about 9 % (MAPE).

**What `lib/pointcloud.js` does:** back-project the depth map with the intrinsics and drop low-confidence pixels (ARKit) → seeded RANSAC + total-least-squares road plane → signed distance below it → 2D grid in the plane (median per cell) → hysteresis segmentation with thresholds from the measured noise (at least 1.5 cm to start a pothole) → fill gaps the sensor could not see when the pothole encloses them → per pothole: rectangle along its principal axes (width = short side), area, 95th-percentile depth, mean depth, volume by integration, and cold mix = volume × 1.1 × 2.4 t/m³. The 2.4 t/m³ is the density a cold-mix maker lists ([Boral Bitupack](https://www.boral.com.au/bitupack)); the 1.1 compaction allowance is our assumption. No price is shown: we did not find an official schedule-of-rates figure to cite. Severity uses the camera scan's bands (`lib/scan.js band()`), which are ours, not a standard. Reports go to the hazard loop as `mode: "depth-sensor"` with `volumeL`, and the authority desk and work-order CSV show volume and cold mix.

**Results on SIMULATED scans only** (`node tools/eval-pointcloud.js`): ray-marched depth maps (256 × 192, 60° field of view) of potholes of known shape, with Gaussian noise, 1 % spikes, 3 % dropouts, a road cross-slope and grade. Real LiDAR error also has bias on dark or wet surfaces, multipath and drift between frames, which this does not model, so treat these as the algorithm's floor, not the phone's accuracy.

| View | Noise σ | Profile | Width MAE cm | Length MAE cm | Depth MAE cm | Volume MAPE % | Missed |
|---|---|---|---|---|---|---|---|
| 1.0 m, 65° | 3 mm | bowl | 0.6 | 0.5 | 0.0 | 0.8 | 0 |
| 1.0 m, 65° | 3 mm | flat | 1.5 | 0.8 | 0.2 | 1.7 | 0 |
| 1.0 m, 65° | 6 mm | bowl | 0.9 | 1.0 | 0.1 | 1.1 | 0 |
| 1.0 m, 65° | 6 mm | flat | 2.3 | 1.8 | 0.5 | 1.7 | 0 |
| 1.2 m, 40° | 3 mm | bowl | 1.0 | 1.1 | 0.0 | 1.2 | 0 |
| 1.2 m, 40° | 3 mm | flat | 2.0 | 1.4 | 0.1 | 6.6 | 0 |
| 1.2 m, 40° | 6 mm | bowl | 1.8 | 1.3 | 0.0 | 1.3 | 0 |
| 1.2 m, 40° | 6 mm | flat | 2.6 | 1.7 | 0.2 | 7.4 | 0 |

Flat roads (noise 3–7 mm, 1–7 % spikes): 0/30 false potholes.

**Still needs real hardware**
- Compile and run the iOS module on a LiDAR iPhone; run the WebXR mode on an ARCore phone with depth (ideally one with a ToF sensor and one without).
- Measure 10–20 real potholes with tape, a straight-edge and ruler, and a sand or water fill for volume, and compare the three routes (LiDAR app, Android AR depth, scanner-app PLY) and the monocular camera scan.
- Check water-filled and very shallow (under 3 cm) potholes, which the literature suggests phone LiDAR misses.

---

## 3. Comparison tables

### Table A: crash and emergency systems

| System | Made for two-wheelers | Extra hardware | Who gets the alert | Works without mobile data | Picks a hospital by capability | Warns the hospital | Cost to the rider | In India |
|---|---|---|---|---|---|---|---|---|
| **Fall Guard** (prototype) | Yes | Optional frame unit: ₹625, or ₹1,100 with SMS | The chosen hospital desk; bystanders by link or QR; a spoken message for 112 | Yes, by SMS code (the unit's SMS is not yet tested on a board) | Yes: trauma level and arrival time (levels sourced for 2 of 17 hospitals) | Yes: Accept, Arrived, Close | Free web app | Prototype |
| **Apple Crash Detection** | No (Apple names car types) | iPhone 14 or later, or a recent Watch | Emergency services (call with spoken location), then contacts | No, needs a phone network | No | No | Premium phone | Not checked for India; iPhones were about 10% of 2025 shipments |
| **Pixel Car Crash Detection** | Not confirmed | Pixel 4a or later | Emergency services (112) with location, then contacts | No, needs a SIM and a network | No | No | Premium phone | Yes, since Oct 2023 |
| **Life360** | Not stated | None | Family; paid dispatch | Needs data | No | No | Subscription | Dispatch not offered |
| **Sentiance kit** | Yes (motorcycle model) | None (inside partner apps) | Whatever the partner app does | Not stated | No | No | Through an insurer or app | Not found |
| **Bosch Help Connect** | Yes | Bosch MSC sensor (new bikes) and a phone | Bosch service centre, then rescue services | No, needs a phone network | No | No | Not found | Not found |
| **BMW Intelligent Emergency Call** | Yes | Built in, with its own SIM | Emergency call | No, needs a mobile network | No | No | Premium bike | Not found |
| **TVS, Ather, Ola** | Yes | Built into specific models | Family contacts, with location | Needs a network | No | No | Comes with the vehicle | Yes |
| **Smart helmets (Tocsen, Altor)** | Yes | Helmet sensor (Altor Apex ₹7,910) | Contacts; Tocsen also alerts nearby users | Tocsen: SMS to contacts | No | No | Cost of the device | Altor yes; Tocsen not found |
| **112 India app** | Any user | None | State control room, contacts, SHOUT volunteers | Not checked | No (the control room decides) | No | Free | Yes; manual panic button only |
| **Cipher** (BIMSTEC 2026 winner) | Unknown | Unknown | Unknown | RoadSoS teams reportedly worked without network | Unknown | Unknown | Unknown | Hackathon prototype |

### Table B: pothole and road-hazard systems

| System | How it finds hazards | Vehicles | Confirmation | Sent to the road owner | Repair checked | Status |
|---|---|---|---|---|---|---|
| **Fall Guard** (with the Dec 2026 hazard loop) | Motion on the phone and frame unit (Pothole Patrol and Nericell methods; pothole, speed breaker and rough road told apart; wheelbase and GPS-lag aware), camera scan, depth-sensor scan (LiDAR / AR depth: size, depth, volume), manual reports | Two-wheelers | 3 independent reporters, or a camera scan plus motion from 2 | Authority desk with deadlines; work-order CSV and GeoJSON | Yes: 5 clean passes by 3 riders; reopens when bumps return | Thresholds tuned on simulated rides only |
| **Rival ESP32 pothole entry** (as described to us) | ESP device reading accelerometer and gyroscope changes | Unknown | Unknown | Users submit locations to government portals | Unknown | Reached the top 20 in an earlier edition |
| **Pothole Patrol** (MIT 2008) | Accelerometer at 380–400 Hz, a chain of 5 filters | Taxis | Clustering across drives | No (research) | No | Research |
| **Nericell** (MSR India 2008) | Reoriented phone accelerometer | Phones in vehicles | Not stated | No | No | Research |
| **Street Bump** (Boston) | Phone accelerometer app | Cars | Server rules | City crews | No | Exposed manhole and income bias |
| **Ather Pothole+** (2026) | Sensor data from its scooter fleet | Ather scooters | Not stated | Not found | No | Warnings for Ather riders |
| **NHAI AI dashcams** (2026) | Video AI, about 40 defect types | Patrol vehicles | Photo evidence | Yes, to the contractor | Not described | About 40,000–50,000 km of national highways |
| **Waymo with Waze for Cities** (2026) | Robotaxi sensors | Robotaxis | Not stated | Yes, to cities through Waze | Not stated | US cities |
| **Rajmargyatra** (NHAI 2023) | Manual photo or video | Any | Nothing automatic | Yes, to NHAI, with escalation | Not found | National highways only; 2.6/5 on the App Store |
| **Namma Salai, PCRS** | Manual | Any | Location check (Namma Salai) | Yes, to the state PWD (PCRS: 72-hour rule) | Not found | State highways |
| **FixMyStreet** (UK) | Manual | Any | None | Yes, to councils | The reporter is asked later | About 2.79 million of 7.28 million marked fixed |
| **Google Maps, Mappls** | Authority data and user reports | Any | Not stated | Mappls works with police | No | Several Indian cities |

**About the rival ESP32 entry**
- **Its strengths:**
  - a physical device judges can hold;
  - a simple story;
  - a top-20 finish in an earlier edition.
- **Our answer:**
  - our own hardware running live (improvement 3);
  - confirmation from several riders, routing to the right road owner, and repairs checked by riders;
  - the emergency-care core, which a pothole entry does not touch.
- Do not dismiss it. Hackcidents 2023 also gave second place to a pothole-alert project.

---

## 4. What winners did

| Event | Result | What won | Source |
|---|---|---|---|
| Smart India Hackathon 2019 (hardware) | Team Dhruva (SGGSIE&T Nanded) won ₹75,000 | "Cognitio", a bike crash detector with two-stage confirmation. Its thresholds were chosen after interviewing crash survivors, and it was tested on a bicycle. | [YourStory, Aug 2019](https://yourstory.com/2019/08/team-dhruva-smart-india-hackathon-bike-crash-alert) |
| IIT Madras Hackcidents 2023 (Civil Engineering with Renault Nissan; final 2023-04-22; top 8 showed prototypes) | 1. Megami (RCET Bhilai) · 2. Forage (MMEC Mullana) · 3. Bolt (IIT Madras) | Megami: a device that senses collision shock waves and sends location, time and victim details to responders. Forage: pothole location alerts and drowsiness detection, hardware plus app. Bolt: collision avoidance. | [IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/pothole-location-alerts-drowsiness-detectors-teams-come) |
| CoERS ADAS Road Safety Hackathon 2023 (HL Mando and MoRTH; finale 2023-12-01 with live demos) | 1. Safety Guardians (a mixed team: Chalapathi IT, IIIT Nuzvid, IIT Bombay) · 2. Safety Sentinels (IIT Roorkee) · 3. Tons of Tech | Safety Guardians: a two-wheeler system with IMU fall detection that alerts a phone, plus alerts for rash riding. Safety Sentinels: lane-departure warning with LiDAR. Tons of Tech: RESEARCH.md describes it as first-responder location with traffic-signal pre-emption (not re-checked). | [IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-centre-excellence-road-safety-concludes-national); [inkl](https://www.inkl.com/news/safety-system-for-two-wheelers-earns-hackathon-award-for-student-team) |
| Road Safety Hackathon 2026 (CoERS and RBG Labs; problem statements DriveLegal, RoadWatch, RoadSoS; prizes ₹50k/₹30k/₹20k; submissions due 2026-05-31) | National winners *(not found)* | A partner college's brochure lists the criteria. RoadSoS: reliability and data accuracy, number of contacts fetched, offline functionality, innovation, cross-country integration. RoadWatch: data accuracy, complaint routing, budget transparency. | [Brochure](https://jspmrscoe.edu.in/08-April-2026/Upcoming%20Events/Brochure_National%20Road%20Safety%20Hackathon%202026.pdf); [NewsBytes](https://www.newsbytesapp.com/news/science/iit-madras-launches-road-safety-hackathon-2026-inviting-ai-solutions/tldr) |
| BIMSTEC AI Road Safety Hackathon (IIT Madras, 2026-07-16, ₹1 lakh in prizes) | 1. Cipher · 2. Civics Forge · 3. Tejas. Special mentions: Road Legal (Thailand) and Qreators (Nepal). | Cipher's entry was reportedly for RoadSoS *(unconfirmed)*. Coverage: RoadSoS teams used phone motion sensors to detect crashes even without network. RoadWatch teams worked on transparency of road budgets and contractor accountability. | [Careers360](https://news.careers360.com/iit-madraas-hosts-first-bimstec-internatinal-ai-road-safety-hackathon-indian-teams-cipher-civics-forge-tejas-wins-top-honours); [IIT Madras](https://www.iitm.ac.in/happenings/press-releases-and-coverages/iit-madras-brings-bimstec-nations-together-its-first-ever) |
| MyGov ThinkSafe ideathon (CoERS, MoRTH and MyGov; 29 Jan – 2 Mar 2026) | One winner from more than 1,000 entries; we did not retrieve the name | — | [MyGov blog](https://blog.mygov.in/?p=223793) |
| National Road Safety Hackathon 2025 (CoERS, "AI in Road Safety", ₹90k) | Winners *(not found)* | A participant's post claims more than 3,600 participants *(unconfirmed)* | — |
| Microsoft Imagine Cup 2026 | IONMONKS (AMC College of Engineering), with L-Guard crash detection, were semifinalists | A company called "L-Guard Ltd." (listed under Rwanda) was named Top Launch Startup ($50k). We could not tell whether the two are linked. | [Microsoft Tech Community](https://techcommunity.microsoft.com/blog/StudentDeveloperBlog/ai-in-action-meet-the-2026-imagine-cup-semifinalists/4495567) |
| UNITAR MotoAI Hackathon (Nov 2025, motorcycle safety) | Placings not found | The judges asked teams for device compatibility, inference benchmarks, a cloud cost model and evaluation plans before any pilot. | [UNITAR](https://unitar.org/sustainable-development-goals/people/our-portfolio/road-safety-initiative/hackathon/motoai-hackathon-drives-innovation-motorcycle-road-safety) |
| Earlier edition of this hackathon: the rival ESP32 pothole entry | Top 20 | An ESP device that detects potholes from accelerometer and gyroscope changes, and lets users send pothole locations to the government (as described to us; not checked online) | — |

We did not find a Smart India Hackathon winner with a pothole project *(not found)*. We also did not find the PanIIT editions or the 2027 rules online.

**What this tells us**
1. **Two-wheeler crash detection keeps winning, so it is now common.**
   - Judges have seen it in 2019, twice in 2023, and in 2026, when RoadSoS teams used phone motion sensors.
   - "We detect crashes" will not win on its own.
   - "We detect the crash, get the rider to a hospital that can treat them, and here is the timed proof" might.
2. **Finales reward working prototypes and live demos.** Hardware that runs beats slides, and our bike unit has never been flashed.
3. **The organiser's own 2026 criteria are cheap to match.**
   - RoadSoS rewarded reliability, offline use and the number of emergency contacts fetched.
   - RoadWatch rewarded complaint routing and budget transparency.
4. **The organiser's lab builds tools for government**: iRAD/e-DAR, TAEI, Sanjaya and the dashboards. Projects that feed those systems are ones CoERS can carry on after the event.
5. **Judges elsewhere ask for numbers**: benchmarks, cost models and evaluation plans (UNITAR). Our results are synthetic, so real-world numbers are what is missing.
6. **Judges do value a pothole detector that reports to government.** Our friends reached the top 20 with one, and one took second at Hackcidents 2023. It is not new, though, so stress our angle: repairs checked by riders.

---

## 5. Gaps: what we did not find elsewhere, and where we are not new

**What we did not find in any system we surveyed** ("not found" does not mean "does not exist")
1. A two-wheeler crash alert that picks a hospital by trauma capability and warns it, with an Accept/Arrived desk.
   - Apple and Pixel stop at the control room.
   - Bosch goes to its own service centre.
   - Indian vehicle makers and helmets alert family.
2. A retrofit unit for any bike that sends a structured SMS when the phone is dead. It costs ₹625–1,100, against ₹7,910 for a smart helmet or the price of a new premium bike.
3. A bystander report with no install that feeds the same hospital pre-alert, and shows legal protection and free treatment on screen.
4. Repairs checked by later riders' sensors, with automatic reopening.
5. Crashes and near-misses detected by an app, exported in the iRAD style for a state dashboard.

**Where we are not new** (say so before a judge does)
- Ideas we took from this year's other public entries on 26 Dec 2026, with our own method and code: the last-seen place with a search stretch (LastSeen) showing when a hospital contact was last checked (RakshakRoute-108), and following the police answer on a PM-RAHAT case (RAHAT-Setu; ours is a clock on the hospital desk, not a police login). KavachLoop's many-ride simulation is not copied: our own stress runs already replay 300 simulated runs per fall type for the phone (`tools/stress-test.js`), the bike unit (`tools/stress-unit.js`) and held-out seeds (`tools/stress-heldout.js`).
- Phone crash detection: Apple, Pixel, Sentiance; hackathon winners since 2019; RoadSoS in 2026.
- Blackspot warnings: Google Maps, Mappls, Sanjaya, iRASTE.
- Pothole detection from motion: 2008 research, Ather fleet alerts, NHAI dashcams, the rival ESP32 entry.
- Pothole depth from the camera: unreliable on real potholes.

**Biggest risks**
- No detector has real-world data yet.
- Most of the hospital data is unverified.
- On a locked phone, the web app may get no motion events at all.
- The SMS goes to our own gateway, and nobody official reads it yet.
- Too many features can blur the emergency-care story.
  - Lead with the golden-hour chain.
  - Present potholes and blackspots as data that the same sensors collect anyway.

---

## 6. Top 10 improvements, in priority order

Priority means score gained per hour of work. The weights: road safety impact 25%, proof of concept 20%, novelty 10%, technical soundness 10%, problem and evidence 10%, feasibility 10%, demo video 10%, scalability and cost 5%. Item 10 comes last in time because it uses the results of items 2–6.

### 1. Correct the competitor and number claims
**Effort:** 1–2 hours.

**What**
- Make the changes in section 1 in README, SUBMISSION, the deck and RESEARCH.
- New novelty line: "Apple and Pixel call 112 after car crashes, on premium phones. Indian two-wheeler and helmet alerts text family. None of them picks a hospital that can treat the injury, warns that hospital, works from a low-cost retrofit unit when the phone is smashed, or lets a passer-by without an app raise the same alert."

**Why**
- A judge who owns a Pixel or an iPhone will know the current claim is wrong.
- One wrong claim costs credibility across novelty (10%) and problem and evidence (10%).

**Done when:** no document says crash detection "stops at SMS a contact", and every number in section 1 matches its source.

### 2. Keep crash detection running during a ride
**Effort:** half a day, including tests on two phones.

**What**
- When the rider taps "Start ride", request a screen wake lock. The browser releases it when the page is hidden, so request it again on `visibilitychange` when the page is visible.
- Show a dim, dark ride screen.
- If the page was hidden, log the gap and tell the rider "Crash detection was paused for N minutes".
- Recommend a handlebar mount.
- In the README, say plainly that a phone in a pocket with a locked screen cannot detect a crash from the browser, and that the bike unit's 15-second fallback covers this case.
- Make the unit's SMS show how old its last position is, because the phone stops streaming positions when the page is hidden.

**Why**
- Technical soundness (10%) and proof of concept (20%).
- Without this, the real-ride tests in item 4 may record nothing while the screen is off.

**Done when:** a 30-minute ride with the phone on the handlebar logs motion all the way, and the README states the pocket limit.

### 3. Run the bike unit on a real board, time it and film it
**Effort:** 1 day, if the parts are in hand.

**What**
- Build one unit (ESP32, MPU6050, buzzer, SIM800L) and flash `crash-unit.ino`.
- Run 10 bench trials:
  1. With the phone connected, the unit's alert reaches the app.
  2. With the phone off, the siren sounds after 15 s and the GHC1 SMS reaches a real phone.
  3. That SMS is passed to `/api/sms-inbound` and shows up on the hospital desk.
- Time each step and count the successes.
- Check before buying a SIM:
  - The SIM800L is a 2G (GSM) module. It needs an operator that still runs 2G on the pilot road; Jio, for example, has no 2G network. This is general knowledge, not researched in this round.
  - The module also needs a power supply that can deliver short high-current bursts.

**Why**
- Proof of concept (20%), feasibility (10%) and demo video (10%).
- The README says the unit "has not yet been run on a board", and the 2023 finales were won with live demos.

**Done when:** there is a table of 10 timed trials and a 30-second clip.

### 4. Replace synthetic-only results with real data
**Effort:** 3–4 person-days, split between both members: part (a) 1–1.5 days, part (b) 2 days of riding and analysis. Do not stage real crashes.

**What:** two parts that can run in parallel.
- **(a) Public fall data.**
  - Get the 2019 *Data in Brief* powered two-wheeler dataset (section 2.2) and check its licence.
  - Resample it to the unit's rate and replay it through `hardware/test/replay.cpp` and `lib/unit-sim.js`.
  - Report falls caught, false triggers on the hard manoeuvres, and time to detection.
  - This tests the frame unit. It does not test a phone in a pocket.
- **(b) Our own rides, following TESTING.md.**
  - Ride 50–100 km with three mounts (handlebar, trouser pocket, backpack) on city, highway and rough roads.
  - Add 20 or more phone drops and some hard-braking runs.
  - Report false alarms per 100 km. If there are none, write "0 in N km". By the rule of three, that puts the 95% upper bound near 3 false alarms per N km.
  - Film the road with a second phone, so the same rides label potholes and speed breakers for `lib/bump.js`.

**Why**
- Proof of concept (20%) and technical soundness (10%).
- Every result in the README today is synthetic.
- Sentiance publishes recall and false alerts per user-year, and UNITAR's judges asked for benchmarks and evaluation plans.

**Done when:** the README results section has a "real data" table next to the synthetic one.

### 5. Measure the "missing minutes"
**Effort:** half a day.

**What:** a tabletop drill.
1. One person plays a caller at 10 real spots on the pilot road and describes each place by voice only.
2. Another plays a 112 dispatcher with a map and must drop a pin within 100 m. Time it.
3. Repeat with Fall Guard: time from the crash trigger (or the bystander's tap) to a pin and "Accepted" on the hospital desk.
4. Report the median and range for both methods.

**Why**
- Road safety impact (25%) is the largest criterion.
- The drill turns ThePrint's 37-minute finding into our own measured comparison, and gives the video its key moment.

**Done when:** one slide shows both medians and the method, labelled "tabletop drill, not a field trial".

### 6. Make hospital choice PM-RAHAT-aware and check the hospital list
**Effort:** 1 day.

**What**
1. For Cuttack and Khordha, take the official list of hospitals empanelled under AB PM-JAY and GJAY. Mark each one "PM-RAHAT designated", with source and date, in place of the unverified cashless flag.
2. Check each hospital's trauma level against the MoHFW and Odisha trauma-care lists. Record the source, and mark any level that stays unknown.
3. On the bystander page and the hospital desk, show "Free treatment up to ₹1.5 lakh for 7 days at designated hospitals (PM-RAHAT)". Add a 24-hour clock next to the golden-hour clock.
4. Among hospitals that meet the trauma need in time, prefer designated ones.

**Why**
- Road safety impact (25%) and feasibility (10%): the patient goes where they can be treated and is not turned away over payment.
- It matches the Supreme Court order and Odisha's August 2026 directive.

**Done when:** every hospital entry has a source for both its trauma level and its PM-RAHAT status.

### 7. Severity colours with reasons, from field-triage rules
**Effort:** half a day to 1 day.

**What**
- Give every alert TAEI's red, yellow or green, and list the reasons.
- Apply the 2021 US field triage guideline as written:
  - Injury and consciousness items come from 3–4 bystander questions (Awake? Breathing normally? Heavy bleeding?).
  - How-it-happened items come from the sensors, for example "rider separated from vehicle with significant impact".
- Route red to the highest trauma level in reach, yellow to any trauma centre, and green to the nearest designated hospital.
- Do not invent clinical thresholds.

**Why**
- Technical soundness (10%) and road safety impact (25%).
- Judges from the lab that conceptualised TAEI will recognise the language.

**Done when:** the desk shows a colour and reasons for every incident, and tests cover each rule.

### 8. An offline emergency directory for the pilot road
**Effort:** 1 day.

**What**
- Build a small JSON file for NH-16 Cuttack–Khordha from OpenStreetMap and official lists. Include:
  - 112, 108 and NHAI 1033;
  - the nearest toll-plaza ambulance;
  - police stations;
  - trauma centres and designated hospitals;
  - blood banks and towing.
- Cache it with the service worker and sort it by distance without a network.
- Show it to riders and bystanders.
- Put the nearest hospital's number in the fallback SMS.

**Why**
- The 2026 RoadSoS criteria included "number of contacts fetched" and "offline functionality", per a partner college's brochure.
- It also helps a bystander who has no mobile data.

**Done when:** with mobile data off, the report page lists the five nearest contacts with their distances.

### 9. Finish the pothole loop's last pieces (for the teammate)
**Effort:** 1–1.5 days.

**What**
1. Send each work order to the road owner by road class: national highway to NHAI (Rajmargyatra or 1033), state highway to the state PWD, city road to the municipal body. Use the road reference in OpenStreetMap.
2. Flag national-highway defects inside the contract's defect liability period (5 years for bitumen, 10 for concrete pavement), so the desk can say "contractor's cost".
   - This needs the date the road was completed, so make it a field that engineers fill in.
3. Add a coverage layer (km ridden per cell, from the pass data already collected), so "no reports" never reads as "no potholes".
4. Send sunken or open manholes to the utility company.

**Why**
- Novelty (10%) and road safety impact (25%).
- It matches the 2026 RoadWatch criteria (data accuracy, complaint routing, budget transparency) and answers Street Bump's bias problem.

**Done when:** every work order in the CSV names an owner, national-highway orders have a defect-liability field, and the map shows coverage.

### 10. Re-cut the demo video around one real, timed chain
**Effort:** 1 day.

**What:** record it last, using items 2–6, in this order:
1. The problem in one line: the 37-minute drill.
2. A real ride with the app in ride mode.
3. The bike unit "crashing" on the bench with the phone off.
4. The SMS arriving.
5. The hospital desk accepting the case, with a timer on screen.
6. A bystander QR report.
7. A results card with the real numbers.
8. The honest limits.

Keep within the organiser's time limit.

**Why**
- Demo video (10%) and proof of concept (20%).
- Judges watch the video before they read any code.

**If you only have three days:** do items 1, 2, 3 and 5 and the dataset half of item 4, then item 10.

---

## 7. Smaller items, if there is time

| Item | Effort |
|---|---|
| A short table mapping our SMS and JSON fields to the European eCall standards (EN 15722 data set; EN 17249-5 for two-wheelers) | 2 hours |
| Odia and Hindi voice for the countdown and the bystander page (Pixel launched in India in English only) | Half a day |
| In the pitch, present the risk map as a feed of grey spots into Sanjaya and the Odisha dashboard, not as a rival to Google Maps | 1 hour |
| Name NHAI 1033's planned upgrade (real-time caller location, call for proposals dated 2026-09-10) as the integration path for the NH-16 pilot | 1 hour |
| Test whether Bluetooth signal strength between the phone and the frame unit can show the rider separated from the bike after a crash (experimental) | Half a day |
| Call the camera depth "approximate", and use it as evidence for a motion hit rather than a measurement | 1 hour |

---

## 8. Not found, or still open

- The PanIIT x CoERS 2027 rules and problem statements, and any earlier PanIIT-edition winners.
- National winners of the 2025 and 2026 CoERS hackathons.
- What Cipher, Civics Forge and Tejas built. The only lead is the unconfirmed RoadSoS link for Cipher.
- "Tumbles", the motorcycle crash product named in the brief.
- Pixel's market share in India, and whether Pixel crash detection is designed to work on motorcycles.
- Whether Apple Crash Detection is available in India (not checked).
- A public, machine-readable list of Indian hospitals by trauma level.
- A published accuracy study of pothole detection on two-wheelers.
- A primary NHAI statement behind the 50,000 km and 92,088-defect dashcam figures.
- Anything about the rival ESP32 entry beyond what we were told.
