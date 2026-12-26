# Hospitals: trauma level and PM-RAHAT status

This page records what we know about the 16 hospitals in `data/hospitals.json`, where each fact comes from, the date it was checked, and what is still unverified. Nothing here was confirmed with the hospitals themselves.

Checks: 2026-12-12; the merge, caveats, citation fixes and PM-JAY / GJAY leads: 2026-12-17; PM-JAY finder (team): 2026-12-19; phone numbers and services on hospitals' own pages: 2026-12-22. Sources marked **news report** are news articles only; we did not read the government order or document behind them.

## Summary

| Field | Official source | Other source | Assumed or unverified |
|---|---|---|---|
| Trauma level | 5 (MoHFW trauma care programme annexures) | 4 (news report of an Odisha government list) | 7 (assumed from hospital type) |
| Phone number | 5 (hospital's own page: AIIMS, Capital Hospital, KIMS, IMS and SUM, Apollo; none is a confirmed 24×7 casualty line and none was confirmed by calling) | 0 | 11 (not checked / none found on an official page) |
| PM-RAHAT designated | 5 (AB PM-JAY empanelled on the NHA finder, so deemed designated; checked on PM-JAY finder, 19 Dec 2026, by the team: SCB Cuttack, Capital Hospital Bhubaneswar, DHH Khordha, DHH Puri, DHH Jajpur) | 1 (AIIMS Bhubaneswar, its own government website; not found in the team's finder search) | 10 (unverified; KIMS, Apollo, Hi-Tech, Manipal and Ashwini were not found on the finder on 19 Dec 2026, which is not proof they are not empanelled; the finder row for IMS and SUM was its separate Hospital II campus) |
| PM-JAY / GJAY empanelment | 0 | 7 leads (undated BSKY list; 2 also on a third-party copy of NHA data) | all: **lead, not confirmed**; never used for routing |
| Dated caveat (facility reported not working) | 2 (CAG audit 2024: DHH Puri, DHH Bhadrak) | 1 (news report: Capital Hospital) | used for routing, see below |

Changed on 2026-12-17:

- **AMRI Hospitals Bhubaneswar and Manipal Hospital Bhubaneswar merged into one entry**, `manipal-bhubaneswar`, "Manipal Hospitals Bhubaneswar (formerly AMRI Hospitals)". Manipal acquired AMRI Bhubaneswar (Sept 2023) and rebranded the 400-bed unit in May 2024 ([OdishaBytes, 23 May 2024](https://odishabytes.com/amri-bhubaneswar-is-now-manipal-hospitals/), news report). Listing both let the router offer one hospital as the primary and as its own backup. The merged entry keeps AMRI's level 1 ("reported", from the 2022 list that names it as AMRI) and the coordinate geocoded for "Manipal Hospital Bhubaneswar" (Krishna Vihar, Khandagiri), which matches AMRI's published address (Plot 1, near Jayadev Vatika Park, Khandagiri, Shankarpur 751019; [housing.com](https://housing.com/news/amri-hospital-bhubaneswar)). The old AMRI coordinate (Rupali Square) was dropped. **Coordinate not re-checked on a map**: OpenStreetMap could not be reached from here, so the entry carries `coordsApprox: true`. The OSRM road-time matrix (`data/eta-matrix.json`) had a column for each; the AMRI column was removed and Manipal keeps its own times, which were computed for the coordinate it still uses. No time was added or changed.
- **Apollo and Manipal citations corrected.** Neither is on Odisha's 2022 list of private hospitals with a Level I trauma care facility ([OdishaBytes, 4 Nov 2022](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/), news report; re-checked 2026-12-17). Apollo's level 2 stays **assumed** from hospital type; the list is now cited as "checked, not listed" (`traumaLevelSourceRole`), not as the source of its level. Manipal is on that list only under its former name, AMRI. An earlier note in `data/odisha-real.json` that named Apollo on the list was wrong and is corrected.
- **Dated caveats** added for DHH Puri, DHH Bhadrak and Capital Hospital (next section). They change routing and are shown in the routing reason, the rider's result and the hospital desk.
- **Sanction confirmed, newer source.** Lok Sabha Unstarred Question 2240, answered 12 Dec 2025, lists the same six Odisha trauma care facilities at the same levels as the MoHFW annexures (SCB I, MKCG II, DH Balasore II, DH Bhadrak III, DH Khurda III, DH Puri III) ([eparlib.sansad.in](https://eparlib.sansad.in/bitstream/123456789/3017720/1/AU2240_qvZ1Ej.pdf)). Sanctioned is not the same as working (see the CAG caveats). Recorded as `traumaLevelAlso`; levels unchanged.
- **PM-JAY / GJAY empanelment** added as a separate field, `empanelmentLead`, always "lead, not confirmed" (section below).

Changed on 2026-12-12:

- **MKCG Berhampur:** level 1 → 2. MoHFW funded it as Level II. A Dec 2024 news report calls it Level 1; we keep the official level until we read a state order.
- **IMS and SUM, Hi-Tech, KIMS, AMRI (Bhubaneswar):** level 2 (assumed) → 1. They appear in Odisha's list of private hospitals with a Level I trauma care facility, as reported in Nov 2022.
- **All 17 hospitals:** the `cashless` and `cashlessVerified` flags are replaced by a `pmRahat` record. Every hospital now has `traumaLevelSource`, `traumaLevelChecked` and `traumaLevelStatus` (`official`, `reported` or `assumed`).

## PM-RAHAT: what the scheme says

| Rule | Source |
|---|---|
| Launched 14 Feb 2026 (MoRTH). Cashless treatment up to ₹1.5 lakh per victim for 7 days from the crash. Anyone can dial 112 for the nearest designated hospital and an ambulance. Claims approved by the State Health Agency are paid within 10 days. Money comes from the Motor Vehicle Accident Fund. | [PIB, 14 Feb 2026](https://pib.gov.in/PressReleasePage.aspx?PRID=2228172) |
| The scheme was notified as the Cashless Treatment of Road Accident Victims Scheme, 2025 (S.O. 2015(E), 5 May 2025). A designated hospital is one "onboarded by the State Government with the National Health Authority". Elsewhere, treatment is "for stabilisation purposes only" (cl. 3(3)). | [Notification, hosted by Uttarakhand Transport Dept.](https://cdnbbsr.s3waas.gov.in/s3250413d2982f1f83aa62a3a323cd2a87/uploads/2025/05/20250605159409564.pdf) |
| Renamed PM-RAHAT on 19 Feb 2026 by two notifications: **S.O. 952(E)** amends the scheme (S.O. 2015(E)); **S.O. 951(E)** amends the guidelines (S.O. 2489(E)). An earlier version of `lib/triage.js` said the guidelines were renamed by S.O. 952(E); that was wrong and is corrected. | [S.O. 952(E)](https://egazette.gov.in/WriteReadData/2026/270414.pdf) (scheme), [S.O. 951(E)](https://egazette.gov.in/WriteReadData/2026/270413.pdf) (guidelines) |
| Guidelines (S.O. 2489(E), 4 Jun 2025; renamed for PM-RAHAT by S.O. 951(E)). Hospitals empanelled under AB PM-JAY are deemed designated (cl. 3.1, 7.1). A victim whose **first hospitalisation starts more than 24 h after the crash** is not eligible (cl. 2.4). Police respond within 24 h of the TMS treatment ID (cl. 6.5). Without a police response, the ID times out (cl. 6.8). The hospital may flag a life-threatening case for a further 24 h (cl. 6.7, 9.5: 48 h in all). Stabilisation continues and is paid meanwhile (cl. 6.6, 9.5). Non-designated hospitals may stabilise after registering on TMS (cl. 3.3), then refer the patient (cl. 7.10). | [Guidelines, hosted by Uttarakhand Transport Dept.](https://cdnbbsr.s3waas.gov.in/s3250413d2982f1f83aa62a3a323cd2a87/uploads/2026/06/20260618497759032.pdf), listed on [transport.uk.gov.in](https://transport.uk.gov.in/scheme/scheme-for-cashless-treatment-of-road-accident-victims/) |
| NHA's PM-RAHAT hospital empanelment guidelines: "Hospitals empanelled under AB PM-JAY shall be deemed eligible for designation"; designated hospitals provide stabilisation, trauma and polytrauma services; non-designated hospitals stabilise in the golden hour after registering on NHA's HEM portal. | [NHA guidelines, hosted by NMC](https://nmc.org.in/whats-new/download/1886) |
| The Supreme Court ordered the Centre to frame the scheme under s.162(2) of the Motor Vehicles Act by 14 Mar 2025, to serve the golden hour (S. Rajaseekaran v. Union of India, WP(C) 295/2012, 8 Jan 2025). | [Judgment](https://api.sci.gov.in/supremecourt/2012/20376/20376_2012_5_1501_58401_Judgement_08-Jan-2025.pdf) |
| On 2026-11-16 the NMC asked government medical colleges to help their institutions join PM-RAHAT. Being a government medical college does not make a hospital designated. | [Medical Dialogues](https://medicaldialogues.in/health-news/nmc/nmc-orders-urgent-implementation-of-pm-rahat-scheme-guidelines-at-all-govt-medical-colleges-183370) |

**What the "24-hour clock" is.** The rules have no 24-hour deadline for the hospital to tell the police. They do have two 24-hour rules. The first is the patient's eligibility window: first hospitalisation within 24 h of the crash (cl. 2.4). The second is the police's window to confirm the case after the hospital raises the TMS treatment ID (cl. 6.5–6.8). The desk shows the first as a clock next to the golden-hour clock. Arrival at the hospital stands in for the first hospitalisation. The desk shows the second as a clock that a person starts: the app has no link to TMS, so after arrival the desk taps "Treatment ID raised", can flag the case life-threatening (24 h becomes 48 h), and taps the police answer when it comes. It also gives a line to read to the police station with the crash time, place and deadline, and no patient name. Nothing is sent to TMS or the police by the app. Following the police step was prompted by RAHAT-Setu, another entry this year; the method and code are ours.

**Odisha.**

- Odisha joined AB PM-JAY on 13 Jan 2025 ([OdishaBytes](https://odishabytes.com/?p=516794)). The state scheme, Gopabandhu Jan Arogya Yojana (GJAY), runs with it as "PMJAY–GJAY" ([AIIMS Bhubaneswar](https://aiimsbhubaneswar.nic.in/schemes/gopabandhu-swasthya-kalyan-yojana-bsky/)).
- The [GJAY dashboard](https://gjaydashboard.odisha.gov.in/About) says care at state government facilities, up to medical college level, is free for everyone. That is free care, not PM-RAHAT designation. The dashboard gives no hospital list and points to the BSKY portal.
- 25 Feb 2026: the Health Department said PM-JAY hospitals, and other hospitals with emergency facilities, will be authorised under PM-RAHAT ([OdishaBytes](https://odishabytes.com/odisha-govt-to-implement-pm-rahat-scheme-for-road-accident-victims/)).
- **10 Dec 2026: Odisha allowed 108 ambulances to take road-accident victims to the nearest AB PM-JAY / GJAY-empanelled private hospital**, where before they went to government hospitals only. NHM Odisha told the 108 operator (EMRI Green Health Services) to tag all empanelled private hospitals in its computer-aided dispatch, the State Health Assurance Society is to supply updated lists, and 108 does not move a patient onward after stabilisation ([OdishaBytes, 10 Dec 2026](https://odishabytes.com/odisha-allows-108-ambulances-to-transport-road-accident-victims-to-empanelled-private-hospitals/amp/), **news report**; the order itself was not found). **What this means for Fall Guard:** its hospital pick is advice to 108 dispatch and the hospital desk, not a replacement for 108's own choice. Every screen that shows the pick says so. Because 108 does not do the onward transfer, a "stabilise, then transfer" plan still needs someone named to move the patient (open question for a pilot).
- 13 Aug 2026: the CEO of the State Health Assurance Society told empanelled hospitals to give free emergency treatment under PM-RAHAT to victims brought in within 24 h, and to run 24×7 help desks ([ThePrint/PTI](https://theprint.in/india/odisha-directs-empanelled-hospitals-to-offer-free-treatment-to-accident-victims-under-pm-rahat/3014070/), [Orissa Post](https://www.orissapost.com/road-accident-victims-to-get-free-emergency-care-in-odisha-under-pm-rahat/)). We did not find the order itself.

## How a hospital is chosen (lib/triage.js, lib/requests.js)

1. **Without payment.** First, find the hospitals that meet the trauma need: level 1–2 for a critical patient, level 1–3 otherwise. The best is the nearest of these by drive-time estimate; within 5 min, a higher trauma level wins. The plan is decided here, before payment is looked at. "Stabilise, then transfer" applies when the trauma centre is more than 30 min further than the nearest hospital.
2. **PM-RAHAT preference.** If that hospital is not designated, a designated hospital that also meets the trauma need takes its place, but only if both hold:
   - it is at most **5 min** further for a critical patient, or **10 min** further otherwise;
   - for a critical patient, it is still within 30 min of the nearest hospital.
3. **Unknown status** (`designated: null`) counts as not designated for the preference. It never excludes a hospital.
4. **Backups** are ordered the same way: trauma-capable hospitals by drive time, with a designated hospital moved ahead of one that is at most the same number of minutes nearer.
5. **Data caveats** (next section) take a hospital out of "trauma-capable" for the patients it reportedly cannot treat, never out of the list: it can still be the nearest place to stabilise.
6. **Desk status.** A hospital desk can mark **CT, ICU or operating theatre "not available now"** (`hospital.html`, `lib/requests.js cleanStatus`). A hospital that lacks something the patient needs is not trauma-capable for that patient. The demo rule (ours, not a clinical standard, not checked with clinicians): a critical patient needs CT, ICU and theatre; a serious one CT and theatre. If the desk of the hospital an open alert is headed to marks a needed capability unavailable, its request becomes "withdrawn" and the alert moves to the next hospital on the list that is still capable, not diverting and has not declined; that hospital is asked with a fresh deadline. If none is left, the rider and family see "call 108 / 112". The status expires after 12 h like "diverting".
7. **Skipped hospitals.** Every hospital nearer than the one chosen is listed with why it was passed over: trauma level too low or unknown, a data caveat, a capability marked unavailable, diverting, a higher trauma level within 5 min, or a PM-RAHAT-designated centre a few minutes further. The rider's result, the family's tracking page data and the hospital desk show this list.
8. **Reasons on screen**, for example:
   - "nearest PM-RAHAT-designated trauma centre … X is about N min but its PM-RAHAT status is unverified"
   - "nearest trauma centre for this injury … PM-RAHAT designated: unverified"

**How often the nearest is passed over (SIMULATED).** [`results/REDIRECTS.md`](../results/REDIRECTS.md) (`node tools/redirect-audit.js`) runs this choice over the impact model's 20,000 simulated crash sites on NH-16 Cuttack–Khordha (same seed as `results/IMPACT.md`) and over the listed blackspots, with the OSRM road times where a site is on the corridor and no desk status set. It counts how often the nearest hospital was not chosen and why. It is a count of what the rule does, not evidence that a redirect saves time or lives.

**Why these bounds.** Delay costs lives: the PIB release cites a study that nearly half of road deaths could be averted with admission in the first hour. The 5-minute bound matches the near-tie window the app already used for trauma level, so for a critical patient payment only breaks near-ties. A non-designated hospital must still stabilise the victim (cl. 3.3), so the patient is not turned away. They might later be transferred or face cost. The 10-minute bound for less urgent patients trades a little time for free treatment.

## Dated caveats

A caveat is a dated report that a hospital's trauma facility was not working. It is shown in the routing reason ("Data caveat for …"), in the rider's skipped list and on the desk. It may be out of date; a newer source showing the facility working should replace it.

| Hospital | Caveat | Source (type, date) | How routing uses it |
|---|---|---|---|
| District HQ Hospital Puri | No Accident & Trauma Care ward found (Table 3.7). The level III facility was sanctioned, not found working. | [CAG Report No. 7 of 2024, Odisha](https://cag.gov.in/uploads/download_audit_report/2024/Report-No.-7,-2024,-Odisha-06a2bddfc267485.54946769.pdf) (audit, FY2016-17 to 2021-22, fieldwork Jan–Aug 2022) | Stabilise only: not trauma-capable for a critical or serious patient |
| District HQ Hospital Bhadrak | Trauma care centre ICU not functional (1 of 3 anaesthetists in post); critical patients referred about 100 km to SCB Cuttack (para 2.1.4.1, p. 12). | same CAG report (audit) | Not capable for a critical patient (also below level 2); a serious patient, who needs no ICU in the demo rule, is unaffected |
| PGIMER and Capital Hospital, Bhubaneswar | New trauma centre built, machines installed six months earlier, not yet open; critical patients referred to SCB Cuttack. | [Sambad English, 30 Oct 2025](https://sambadenglish.com/latest-news/bhubaneswar-six-months-after-completion-capital-hospitals-trauma-centre-yet-to-open-10605746) (**news report only**; whether it has opened since was not found) | Not capable for a critical patient; still capable for a serious one (its assumed level 2) |

The CAG report was read through an automated fetch and summary; its table, paragraph and page numbers were not re-checked by a person.

## PM-JAY / GJAY empanelment: leads, not confirmed

`empanelmentLead` records a hospital's name on a list that suggests scheme empanelment. It is always "lead, not confirmed", it is never used to choose a hospital, and it is not PM-RAHAT designation (`pmRahat`: confirmed for 6 of 16 since the PM-JAY finder check on 19 Dec 2026). The desk shows it as "PM-JAY / GJAY empanelment: lead, not confirmed".

- **Undated BSKY list** ("Empanelled Hospital Under BSKY-V20", [NHM Odisha PDF](https://nhmodisha.gov.in/writereaddata/Upload/Documents/Empanelled%20Hospital%20Under%20BSKY-V20.pdf)): AIIMS Bhubaneswar, IMS & SUM, Hi-Tech, KIMS (listed as "Kalinga Institute of Medical Science and Hospital"; the match is inferred), Apollo, AMRI (now Manipal; the list predates the rebrand), Aswini Hospital and Aswini Trauma Centre (which one is at our Ashwini coordinate is not confirmed). BSKY was Odisha's scheme before GJAY. Read through an automated fetch and summary; names as summarised, not copied from the PDF.
- **publicservicesmap.in**, a third-party copy of NHA registry data: IMS and SUM, KIMS (PM-JAY empanelled, 2025). Not official.
- To confirm: the NHA finder `https://hospitals.pmjay.gov.in/` (not reachable from here), from a browser in India.

## The 16 hospitals

| Hospital | Trauma level | How known | Trauma source | PM-RAHAT | PM-RAHAT source | Phone (hospital's own page; not wired to the call button) | Checked |
|---|---|---|---|---|---|---|---|
| AIIMS Bhubaneswar | 1 | assumed | [medicaldialogues.in](https://medicaldialogues.in/news/health/hospital-diagnostics/union-health-minister-unveils-trauma-centre-at-aiims-bhubaneswar-124008) | Designated (hospital's own government page; not found on the finder) | [aiimsbhubaneswar.nic.in](https://aiimsbhubaneswar.nic.in/schemes/ayushman-bharat-pm-jay/) | 0674-2476789 (Help Desk / Reception (hospital enquiry); [aiimsbhubaneswar.nic.in](https://aiimsbhubaneswar.nic.in/wp-content/uploads/2025/05/Telephone-Directory.pdf)) | 2026-12-22 |
| SCB Medical College and Hospital, Cuttack | 1 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Designated (AB PM-JAY empanelled on the NHA finder, ID HOSP21G25220997; team check) | [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) | not checked / none found | 2026-12-19 |
| MKCG Medical College and Hospital, Berhampur | 2 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | not checked / none found | 2026-12-12 |
| PGIMER and Capital Hospital, Bhubaneswar | 2 | assumed; caveat (news, 30 Oct 2025) | [etvbharat.com](https://etvbharat.com/en/!state/odisha-government-to-strengthen-trauma-care-centres-in-hospitals-national-highways-enn24121005452) | Designated (AB PM-JAY empanelled on the NHA finder, ID HOSP21G25198671; team check) | [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) | 0674-2391983 (general phone on the Contact Us page; [pgimerch.odisha.gov.in](https://pgimerch.odisha.gov.in/contact-us/)) | 2026-12-22 |
| Fakir Mohan Medical College and Hospital, Balasore | 2 | assumed | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | not checked / none found | 2026-12-12 |
| IMS and SUM Hospital, Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | finder search by the team, 19 Dec 2026: not found or a different campus | 0674-2386281 ('Call Us' (general line, not labelled emergency); [sum.soa.ac.in](https://sum.soa.ac.in/bhubaneswar)) | 2026-12-22 |
| Hi-Tech Medical College and Hospital, Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | finder search by the team, 19 Dec 2026: not found or a different campus | not checked / none found | 2026-12-19 |
| KIMS Bhubaneswar | 1 | news report of a state list | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | finder search by the team, 19 Dec 2026: not found or a different campus | 0674-7111000 (Emergency Cases (KIMS General Hospital); the page also gives 0674-2304400; [hospital.kims.ac.in](https://hospital.kims.ac.in/?p=48)) | 2026-12-22 |
| Apollo Hospitals Bhubaneswar | 2 | assumed (not on the 2022 Level I list, which was checked) | none names its level | Unverified | finder search by the team, 19 Dec 2026: not found or a different campus | 0674-6661016 (LIFELINE (emergency page); the page also gives 0674-6661066; [apollohospitals.com](https://apollohospitals.com/bhubaneswar/emergency2)) | 2026-12-22 |
| Manipal Hospitals Bhubaneswar (formerly AMRI Hospitals) | 1 | news report of a state list, under the name AMRI | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/); rebrand: [odishabytes.com](https://odishabytes.com/amri-bhubaneswar-is-now-manipal-hospitals/) | Unverified | finder search by the team, 19 Dec 2026: not found or a different campus | not checked / none found | 2026-12-19 |
| Ashwini Hospital, Cuttack | 2 | assumed | [odishabytes.com](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/) | Unverified | finder search by the team, 19 Dec 2026: not found or a different campus | not checked / none found | 2026-12-19 |
| District HQ Hospital Khordha | 3 | official list | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Designated (AB PM-JAY empanelled on the NHA finder, ID HOSP21G26263761; team check) | [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) | not checked / none found | 2026-12-19 |
| District HQ Hospital Puri | 3 | official list (sanctioned); caveat (CAG 2024) | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Designated (AB PM-JAY empanelled on the NHA finder, ID HOSP21G26129257; team check) | [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) | not checked / none found | 2026-12-19 |
| District HQ Hospital Jajpur | 3 | assumed | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Designated (AB PM-JAY empanelled on the NHA finder, ID HOSP21G26203015; team check) | [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) | not checked / none found | 2026-12-19 |
| District HQ Hospital Bhadrak | 3 | official list (sanctioned); caveat (CAG 2024) | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | not checked / none found | 2026-12-12 |
| District HQ Hospital Ganjam | 3 | assumed | [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf) | Unverified | tried [hospitals.pmjay.gov.in](https://hospitals.pmjay.gov.in/) (not reachable) | not checked / none found | 2026-12-12 |

The full wording behind each row is in `traumaLevelBasis`, `pmRahat.basis` and `contactCheck` in `data/hospitals.json`. The PM-RAHAT columns now match `data/hospitals.json` (before 22 Dec 2026 this table still showed the pre-19-Dec status).

**Trauma-level sources**

- **MoHFW:** National Programme for Prevention and Management of Trauma and Burn Injuries, Trauma Care Programme, Annexure-2 (11th Plan) and Annexure-3 (12th Plan), on [mohfw-dohfw.gov.in](https://www.mohfw-dohfw.gov.in/static/uploads/2025/11/444e913a7f93a8a4ac9aeaa8658abd62.pdf). The document has no date; its contents point to about 2019–20. It gives the level each facility was funded for, which may have changed since.
- **News reports:**
  - OdishaBytes, 4 Nov 2022: [Odisha's free trauma treatment list](https://odishabytes.com/odisha-approves-seven-more-hospitals-with-trauma-care-facilities/). It says all listed private hospitals have a Level I trauma care facility.
  - ETV Bharat, 10 Dec 2024: [state trauma plan](https://etvbharat.com/en/!state/odisha-government-to-strengthen-trauma-care-centres-in-hospitals-national-highways-enn24121005452).
  - Medical Dialogues, 5 Feb 2024: [AIIMS Bhubaneswar trauma centre](https://medicaldialogues.in/news/health/hospital-diagnostics/union-health-minister-unveils-trauma-centre-at-aiims-bhubaneswar-124008).

## Phone numbers and services (checked 22 Dec 2026)

`contactCheck` in `data/hospitals.json` records, per hospital, `phone`, `emergency24x7`, `ct` and `bloodBank`, each with `value`, `status`, `source` and `checked`, or `status: "not checked"`. Only a hospital's own official page counts; phone-directory and listing sites (indiacustomercare, practo, bajajfinservhealth and the like) were seen in search results and not used.

| Hospital | What its own page says | Source |
|---|---|---|
| AIIMS Bhubaneswar | Help Desk / Reception 0674-2476789; Trauma & Emergency head's office 0674-2476271 (telephone directory, undated, uploaded May 2025) | [aiimsbhubaneswar.nic.in](https://aiimsbhubaneswar.nic.in/wp-content/uploads/2025/05/Telephone-Directory.pdf) |
| PGIMER and Capital Hospital | 0674-2391983, a general line (not labelled casualty) | [pgimerch.odisha.gov.in](https://pgimerch.odisha.gov.in/contact-us/) |
| KIMS Bhubaneswar | Emergency Cases 0674-7111000 or 0674-2304400; the page's tap-to-call ambulance link does not match the number it shows | [hospital.kims.ac.in](https://hospital.kims.ac.in/?p=48) |
| IMS and SUM Hospital | "Call Us" 0674-2386281 (general); CT scanning and a blood bank listed as services | [sum.soa.ac.in](https://sum.soa.ac.in/bhubaneswar) |
| Apollo Hospitals Bhubaneswar | Lifeline 0674-6661016 / 6661066; "24 Hours Laboratory & Radiology services (including CT/ MRI)"; ER hours not stated | [apollohospitals.com](https://apollohospitals.com/bhubaneswar/emergency2) |
| Manipal Hospitals Bhubaneswar | "24 Hours Emergency Services"; ambulance "ready 24/7"; no phone on that page | [manipalhospitals.com](https://manipalhospitals.com/bhubaneswar/specialities/accident-and-emergency-care) |

Every other fact is **not checked**. Tried on 22 Dec 2026 without a usable answer: SCB's site (no numbers on its home page), MKCG's contact page (needs JavaScript), the Ganjam and Khordha district sites (no phone for MKCG or the DHH), Odisha Tourism's hospital list (names only), AIIMS's Trauma & Emergency department page (no level, hours or phone). eRaktKosh (blood banks), NHM Odisha and the NHA finder could not be reached from here. The [GJAY dashboard's facility directory](https://gjaydashboard.odisha.gov.in/Hospital) (8,530 facilities with contact numbers) could be read only in two cached pages and was not reachable live; it is a facility directory, not an empanelment list.

**Why `phone` stays empty.** `phone` drives the call button on the SOS screen (`public/sos.html`). The numbers above are general, enquiry or emergency-department lines from the hospitals' own pages; none is confirmed as a 24×7 casualty line and none was checked by calling. Wiring one to the button is a decision for the team after a call to each hospital; until then the screen keeps saying "call 108 and name this hospital".

**More hospitals.** The brief allowed adding corridor hospitals with an official source and confirmed coordinates. None was added: `tools/geocode.py` needs OpenStreetMap Nominatim over the network, which earlier changes recorded as unreachable from here (see Manipal's `coordsApprox`), and no official page found gives coordinates. The list stays at 16 hospitals.

## Still unverified, and what was tried

- **PM-RAHAT status for 10 hospitals** (6 of 16 confirmed). The official lists could not be reached from our environment:
  - NHA hospital finder `https://hospitals.pmjay.gov.in/`
  - Odisha BSKY/GJAY portal `https://bsky.odisha.gov.in/`
  - Odisha health department lists `https://health.odisha.gov.in/` and `https://dmetodisha.gov.in/`
  - the [GJAY dashboard](https://gjaydashboard.odisha.gov.in/About) was reachable but has no list
- **Unofficial leads.** publicservicesmap.in, a third-party copy of NHA registry data, lists IMS and SUM and KIMS as PM-JAY empanelled (2025). Their status stays `null` until the NHA finder confirms it.
- **AIIMS Bhubaneswar.** Marked designated from its own pages: an Ayushman Bharat counter with pre-authorisation on the AB PM-JAY portal, and PMJAY–GJAY since April 2025. It is not yet checked on the NHA list.
- **Trauma levels for 7 hospitals** remain assumed:
  - AIIMS Bhubaneswar: no source names its level.
  - Capital Hospital: a Level 1 centre is planned.
  - FM Balasore: MoHFW lists "District Hospital, Balasore", but we found no source that this is the same facility.
  - Apollo (not on the 2022 Level I list).
  - Ashwini Cuttack: "Ashwini Trauma Centre" is listed, but we could not confirm it is this hospital.
  - DHH Jajpur, DHH Ganjam.
- **Whether the caveats still hold.** The CAG fieldwork was in 2022 and the Capital Hospital report is from Oct 2025; newer status was not found.
- **Whether the 2022 Level I listing still applies to Manipal after the rebrand**, and the merged entry's exact coordinate.
- **MKCG** is recorded as Level II (official, older) although a 2024 report says Level 1.
- **Next step for a pilot.** Ask each hospital the questions in [hospital-questions.md](hospital-questions.md). Search each hospital on the NHA finder and the Odisha GJAY list from a browser in India. Ask SHAS Odisha for the PM-RAHAT designated list for Khordha, Cuttack and Puri. Ask the Health Department for the current trauma care facility levels. Record each answer here with its date.
