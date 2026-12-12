# Hospitals: trauma level and PM-RAHAT status

This page records what we know about the 17 hospitals in `data/hospitals.json`, where each fact comes from, the date it was checked, and what is still unverified. Nothing here was confirmed with the hospitals themselves.

All checks: 2026-12-12.

## Summary

| Field | Official source | Other source | Assumed or unverified |
|---|---|---|---|
| Trauma level | 5 (MoHFW trauma care programme annexures) | 4 (news report of an Odisha government list) | 8 (assumed from hospital type) |
| PM-RAHAT designated | 0 (official lists could not be reached from here) | 1 (AIIMS Bhubaneswar, its own government website) | 16 (unverified) |

Changed from the previous data:

- **MKCG Berhampur:** level 1 → 2. MoHFW funded it as Level II. A Dec 2024 news report calls it Level 1; we keep the official level until we read a state order.
- **IMS and SUM, Hi-Tech, KIMS, AMRI (Bhubaneswar):** level 2 (assumed) → 1. They appear in Odisha's list of private hospitals with a Level I trauma care facility, as reported in Nov 2022.
- **All 17 hospitals:** the `cashless` and `cashlessVerified` flags are replaced by a `pmRahat` record. Every hospital now has `traumaLevelSource`, `traumaLevelChecked` and `traumaLevelStatus` (`official`, `reported` or `assumed`).

## PM-RAHAT: what the scheme says

| Rule | Source |
|---|---|
| Launched 14 Feb 2026 (MoRTH). Cashless treatment up to ₹1.5 lakh per victim for 7 days from the crash. Anyone can dial 112 for the nearest designated hospital and an ambulance. Claims approved by the State Health Agency are paid within 10 days. Money comes from the Motor Vehicle Accident Fund. | [PIB, 14 Feb 2026](https://pib.gov.in/PressReleasePage.aspx?PRID=2228172) |
| The scheme was notified as the Cashless Treatment of Road Accident Victims Scheme, 2025 (S.O. 2015(E), 5 May 2025). A designated hospital is one "onboarded by the State Government with the National Health Authority". Elsewhere, treatment is "for stabilisation purposes only" (cl. 3(3)). | [Notification, hosted by Uttarakhand Transport Dept.](https://cdnbbsr.s3waas.gov.in/s3250413d2982f1f83aa62a3a323cd2a87/uploads/2025/05/20250605159409564.pdf) |
| Renamed PM-RAHAT on 19 Feb 2026 (S.O. 951(E) and S.O. 952(E)). | [S.O. 952(E)](https://egazette.gov.in/WriteReadData/2026/270414.pdf), [S.O. 951(E)](https://egazette.gov.in/WriteReadData/2026/270413.pdf) |
| Guidelines (S.O. 2489(E), 4 Jun 2025). Hospitals empanelled under AB PM-JAY are deemed designated (cl. 3.1, 7.1). A victim whose **first hospitalisation starts more than 24 h after the crash** is not eligible (cl. 2.4). Police respond within 24 h of the TMS treatment ID (cl. 6.5). Without a police response, the ID times out (cl. 6.8). The hospital may flag a life-threatening case for a further 24 h (cl. 6.7, 9.5: 48 h in all). Stabilisation continues and is paid meanwhile (cl. 6.6, 9.5). Non-designated hospitals may stabilise after registering on TMS (cl. 3.3), then refer the patient (cl. 7.10). | [Guidelines, hosted by Uttarakhand Transport Dept.](https://cdnbbsr.s3waas.gov.in/s3250413d2982f1f83aa62a3a323cd2a87/uploads/2026/06/20260618497759032.pdf), listed on [transport.uk.gov.in](https://transport.uk.gov.in/scheme/scheme-for-cashless-treatment-of-road-accident-victims/) |
| NHA's PM-RAHAT hospital empanelment guidelines: "Hospitals empanelled under AB PM-JAY shall be deemed eligible for designation"; designated hospitals provide stabilisation, trauma and polytrauma services; non-designated hospitals stabilise in the golden hour after registering on NHA's HEM portal. | [NHA guidelines, hosted by NMC](https://nmc.org.in/whats-new/download/1886) |
| The Supreme Court ordered the Centre to frame the scheme under s.162(2) of the Motor Vehicles Act by 14 Mar 2025, to serve the golden hour (S. Rajaseekaran v. Union of India, WP(C) 295/2012, 8 Jan 2025). | [Judgment](https://api.sci.gov.in/supremecourt/2012/20376/20376_2012_5_1501_58401_Judgement_08-Jan-2025.pdf) |
| On 2026-11-16 the NMC asked government medical colleges to help their institutions join PM-RAHAT. Being a government medical college does not make a hospital designated. | [Medical Dialogues](https://medicaldialogues.in/health-news/nmc/nmc-orders-urgent-implementation-of-pm-rahat-scheme-guidelines-at-all-govt-medical-colleges-183370) |

**What the "24-hour clock" is.** The rules have no 24-hour deadline for the hospital to tell the police. They do have two 24-hour rules. The first is the patient's eligibility window: first hospitalisation within 24 h of the crash (cl. 2.4). The second is the police's window to confirm the case after the hospital raises the TMS treatment ID (cl. 6.5–6.8). The desk shows the first as a clock next to the golden-hour clock. Arrival at the hospital stands in for the first hospitalisation. The desk shows the second as a note: the app does not know when the TMS ID is raised.

**Odisha.**

- Odisha joined AB PM-JAY on 13 Jan 2025 ([OdishaBytes](https://odishabytes.com/?p=516794)). The state scheme, Gopabandhu Jan Arogya Yojana (GJAY), runs with it as "PMJAY–GJAY" ([AIIMS Bhubaneswar](https://aiimsbhubaneswar.nic.in/schemes/gopabandhu-swasthya-kalyan-yojana-bsky/)).
- The [GJAY dashboard](https://gjaydashboard.odisha.gov.in/About) says care at state government facilities, up to medical college level, is free for everyone. That is free care, not PM-RAHAT designation. The dashboard gives no hospital list and points to the BSKY portal.
- 25 Feb 2026: the Health Department said PM-JAY hospitals, and other hospitals with emergency facilities, will be authorised under PM-RAHAT ([OdishaBytes](https://odishabytes.com/odisha-govt-to-implement-pm-rahat-scheme-for-road-accident-victims/)).
- 13 Aug 2026: the CEO of the State Health Assurance Society told empanelled hospitals to give free emergency treatment under PM-RAHAT to victims brought in within 24 h, and to run 24×7 help desks ([ThePrint/PTI](https://theprint.in/india/odisha-directs-empanelled-hospitals-to-offer-free-treatment-to-accident-victims-under-pm-rahat/3014070/), [Orissa Post](https://www.orissapost.com/road-accident-victims-to-get-free-emergency-care-in-odisha-under-pm-rahat/)). We did not find the order itself.

## How a hospital is chosen (lib/triage.js, lib/requests.js)

1. **Without payment.** First, find the hospitals that meet the trauma need: level 1–2 for a critical patient, level 1–3 otherwise. The best is the nearest of these by drive-time estimate; within 5 min, a higher trauma level wins. The plan is decided here, before payment is looked at. "Stabilise, then transfer" applies when the trauma centre is more than 30 min further than the nearest hospital.
2. **PM-RAHAT preference.** If that hospital is not designated, a designated hospital that also meets the trauma need takes its place, but only if both hold:
   - it is at most **5 min** further for a critical patient, or **10 min** further otherwise;
   - for a critical patient, it is still within 30 min of the nearest hospital.
3. **Unknown status** (`designated: null`) counts as not designated for the preference. It never excludes a hospital.
4. **Backups** are ordered the same way: trauma-capable hospitals by drive time, with a designated hospital moved ahead of one that is at most the same number of minutes nearer.
5. **Reasons on screen**, for example:
   - "nearest PM-RAHAT-designated trauma centre … X is about N min but its PM-RAHAT status is unverified"
   - "nearest trauma centre for this injury … PM-RAHAT designated: unverified"

**Why these bounds.** Delay costs lives: the PIB release cites a study that nearly half of road deaths could be averted with admission in the first hour. The 5-minute bound matches the near-tie window the app already used for trauma level, so for a critical patient payment only breaks near-ties. A non-designated hospital must still stabilise the victim (cl. 3.3), so the patient is not turned away. They might later be transferred or face cost. The 10-minute bound for less urgent patients trades a little time for free treatment.

## The 17 hospitals

| Hospital | Trauma level | How known | Trauma source | PM-RAHAT | PM-RAHAT source | Checked |
|---|---|---|---|---|---|---|
| AIIMS Bhubaneswar | 1 | assumed | [medicaldialogues.in](https://medicaldialogues.in/news/health/hospital-diagnostics/union-health-minister-unveils-trauma-centre-at-aiims-bhubaneswar-124008) | Designated (hospital's own page; NHA list not checked) | [aiimsbhubaneswar.nic.in](https://aiimsbhubaneswar.nic.in/schemes/ayushman-bharat-pm-jay/) | 2026-12-12 |
| SCB Medical College and Hospital, Cuttack | 1 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| MKCG Medical College and Hospital, Berhampur | 2 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| PGIMER and Capital Hospital, Bhubaneswar | 2 | assumed | [etvbharat.com](https://etvbharat.com/en/!state/odisha-government-to-strengthen-trauma-care-centres-in-hospitals-national-highways-enn24121005452) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| Fakir Mohan Medical College and Hospital, Balasore | 2 | assumed | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| IMS and SUM Hospital, Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| Hi-Tech Medical College and Hospital, Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| KIMS Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| Apollo Hospitals Bhubaneswar | 2 | assumed | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| AMRI Hospitals Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| Manipal Hospital Bhubaneswar | 2 | assumed | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| Ashwini Hospital, Cuttack | 2 | assumed | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| District HQ Hospital Khordha | 3 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| District HQ Hospital Puri | 3 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| District HQ Hospital Jajpur | 3 | assumed | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| District HQ Hospital Bhadrak | 3 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |
| District HQ Hospital Ganjam | 3 | assumed | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | 2026-12-12 |

The full wording behind each row is in `traumaLevelBasis` and `pmRahat.basis` in `data/hospitals.json`.

**Trauma-level sources**

- **MoHFW:** National Programme for Prevention and Management of Trauma and Burn Injuries, Trauma Care Programme, Annexure-2 (11th Plan) and Annexure-3 (12th Plan), on [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf). The document has no date; its contents point to about 2019–20. It gives the level each facility was funded for, which may have changed since.
- **News reports:**
  - OdishaBytes, 4 Nov 2022: [Odisha's free trauma treatment list](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/). It says all listed private hospitals have a Level I trauma care facility.
  - ETV Bharat, 10 Dec 2024: [state trauma plan](https://etvbharat.com/en/!state/odisha-government-to-strengthen-trauma-care-centres-in-hospitals-national-highways-enn24121005452).
  - Medical Dialogues, 5 Feb 2024: [AIIMS Bhubaneswar trauma centre](https://medicaldialogues.in/news/health/hospital-diagnostics/union-health-minister-unveils-trauma-centre-at-aiims-bhubaneswar-124008).

## Still unverified, and what was tried

- **PM-RAHAT status for 16 hospitals.** The official lists could not be reached from our environment:
  - NHA hospital finder `https://hospitals.pmjay.gov.in/`
  - Odisha BSKY/GJAY portal `https://bsky.odisha.gov.in/`
  - Odisha health department lists `https://health.odisha.gov.in/` and `https://dmetodisha.gov.in/`
  - the [GJAY dashboard](https://gjaydashboard.odisha.gov.in/About) was reachable but has no list
- **Unofficial leads.** publicservicesmap.in, a third-party copy of NHA registry data, lists IMS and SUM and KIMS as PM-JAY empanelled (2025). Their status stays `null` until the NHA finder confirms it.
- **AIIMS Bhubaneswar.** Marked designated from its own pages: an Ayushman Bharat counter with pre-authorisation on the AB PM-JAY portal, and PMJAY–GJAY since April 2025. It is not yet checked on the NHA list.
- **Trauma levels for 8 hospitals** remain assumed:
  - AIIMS Bhubaneswar: no source names its level.
  - Capital Hospital: a Level 1 centre is planned.
  - FM Balasore: MoHFW lists "District Hospital, Balasore", but we found no source that this is the same facility.
  - Apollo, Manipal.
  - Ashwini Cuttack: "Ashwini Trauma Centre" is listed, but we could not confirm it is this hospital.
  - DHH Jajpur, DHH Ganjam.
- **MKCG** is recorded as Level II (official, older) although a 2024 report says Level 1.
- **Next step for a pilot.** Search each hospital on the NHA finder and the Odisha GJAY list from a browser in India. Ask SHAS Odisha for the PM-RAHAT designated list for Khordha, Cuttack and Puri. Ask the Health Department for the current trauma care facility levels. Record each answer here with its date.
