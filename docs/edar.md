# Feeding eDAR (formerly iRAD) and following eCall: how RakshaRide's alert lines up with existing systems

RakshaRide does not invent a new crash record. Its export pre-fills fields of the systems police and hospitals already use, and its alert carries roughly what Europe's automatic crash call carries.

## eDAR (Electronic Detailed Accident Report), formerly iRAD

CoERS, IIT Madras (the organiser), now calls India's crash database **eDAR (Electronic Detailed Accident Report), formerly iRAD** (Integrated Road Accident Database): a police app plus a health module in which a medical officer creates an injury record linked to the accident ID (https://coers.iitm.ac.in/irad/). It was built with IIT Madras (RBG Labs; it grew out of the Tamil Nadu work with the Tamil Nadu Police and Trauma Commission) and is run with MoRTH and NIC. Police, transport, highways and health departments each fill their part of one accident record. PM-RAHAT links the eDAR victim ID to the hospital's TMS patient ID (guidelines S.O. 2489(E), cl. 4.3; see RESEARCH.md).
Sources: https://ed.iitm.ac.in/~vb/rbg/Research/PublicPolicy/iRAD.html , https://coers.iitm.ac.in/irad/ , iRAD User Manual v2.0 draft: https://gisnic.tn.nic.in/irad/downloads/iRAD_User_Manual_V_2.0_draft.pdf

`GET /api/export/edar.csv` (hospital and control desks) gives one row per alert. The old address `GET /api/export/irad.csv` still works and returns the same file. Columns and the field each one helps a police data collector fill:

| Export column | eDAR / iRAD field (User Manual v2.0) | Notes |
|---|---|---|
| `datetime_ist` | Accident date and time | From the phone, crash unit or bystander report |
| `reporting_datetime_ist` | Reporting date and time | When the server received the alert |
| `latitude`, `longitude` | Accident location (map pin) | GPS at the crash. The statutory First Accident Report (Form-I) has no GPS field, only place and landmark |
| `injured_reported` | Number injured | Bystander count where given |
| `severity_of_injury_suggested` | Severity / Severity of Injury | Only a suggestion; "fatal" is never set by the app |
| `vehicle_type` | Vehicle category | Always two-wheeler for app alerts |
| `mode_of_transport` | Mode of Transport | RakshaRide's own wording: names the ambulance unit when one was assigned (SIMULATED in the demo) |
| `hospitalization_delay_min` | Hospitalization Delay | Minutes from crash to "patient arrived" on the hospital desk |
| `hospital` | (health record) | Receiving trauma hospital |
| `helmet_use`, `helmet_reported_by` | (RakshaRide's own columns, kept) | `worn`, `not_worn`, `disputed` (rider and bystander disagree) or `unknown`; who said it: `rider` (one tap before the ride), `bystander`, or both. Nobody checks it; police confirm it in eDAR |
| `Seatbelt/ Helmet` | Form-III item 15(vi) (Form-V item 12(ix) for passengers) | **Form wording.** `Yes` (helmet_use `worn`), `No` (`not_worn`), `Not Known` (`unknown`, or `disputed`: two sources disagree, so we do not pick one) |
| `Source of Information` | Form-I item 4 | **Form wording.** `Good Samaritan` for a bystander's report (an option the form offers, per our research notes). For alerts from the rider's phone or crash unit the export says `Rider's device (not checked against the form)`: we have not seen the form's other options, so we do not guess one |
| `Mode of Transport` | Form-III item 15(viii) | **Form wording.** `108 Ambulance` only when a 108 unit was assigned to the alert, was not released, and the hospital desk marked the patient arrived; blank otherwise. In the demo the 108 fleet is SIMULATED (`lib/ambulance.js`), which the `mode_of_transport` column beside it says |

### Where the form wording comes from

The last three columns use the labels and options of the statutory accident-report forms in the **Central Motor Vehicles (Fifth Amendment) Rules, 2022, G.S.R. 164(E)**:
- MoRTH copy of the rules: https://morth.gov.in/sites/default/files/notifications_document/GSR%20164(E)%20Detailed%20Accident%20Report.pdf
- The forms as our research notes read them (a reproduction of the gazette forms): https://taxguru.in/wp-content/uploads/2022/03/Central-Motor-Vehicles-fifth-Amendment-Rules-2022-FORM.pdf

As reported in our research notes (research read 17 Dec 2026): Form-I (First Accident Report, investigating officer to the Claims Tribunal within 48 h) item 4 "Source of Information" with the option "Good Samaritan"; Form-III (Driver's Form) item 15 "vi. Seatbelt/ Helmet" (Yes / No / Not Known) and "viii. Mode of Transport" (options include "108 Ambulance" and "Private Ambulance"); Form-V (Interim Accident Report) item 12 "ix. Seatbelt/ Hemet" [sic] and "v. Mode of Hospitalization". The iRAD User Manual v2.0 draft also shows "Seatbelt / Helmet" (Yes/No) and "Mode of Transport".

**Not checked by us:** we could not open either PDF from our build machine (the network blocked both hosts), so the labels above are as our research notes quote them, not re-read from the gazette. The full option list for Form-I item 4 was not checked, which is why only "Good Samaritan" is used.

The option lists for eDAR's severity, collision type and injury type are in the manual's screenshots, not its text, so the export uses plain words and marks every judgement as suggested. Police still confirm every field in eDAR; nothing is uploaded automatically.

## eCall minimum set of data (EN 15722)

Europe's eCall sends a "minimum set of data" with every automatic crash call (EN 15722; carried over IP as in RFC 8147: https://www.rfc-editor.org/info/rfc8147/). RakshaRide's alert carries the equivalent for a two-wheeler:

| eCall MSD | RakshaRide alert |
|---|---|
| Automatic or manual activation | `via`: phone or crash unit (automatic) / manual SOS / bystander |
| Test call | Bench-test alerts are marked TEST |
| Timestamp | `t` (crash time) |
| Vehicle location, previous locations | `lat`, `lon`, the black box's last positions |
| Vehicle type | Two-wheeler |
| Number of occupants | Not known; bystander reports give `injured` |
| (beyond the MSD) | Peak g, tilt, speed before impact, rider's blood group and conditions if the rider chose to share them, chosen trauma hospital |

RakshaRide is not an eCall system and is not certified against EN 15722; the table only shows that the alert carries what that standard treats as the minimum.

## NEMSIS v3.5 (US national EMS data standard)

`GET /api/export/nemsis.json` (desk link required) gives the same alerts keyed by NEMSIS v3.5.0 element IDs (`lib/nemsis.js`). NEMSIS has an "ACN" group (eInjury.11 to eInjury.29) for automatic crash notifications, which is what a RakshaRide alert is, so an EMS agency, a 108 operator or a researcher can line our alerts up with ambulance patient-care records.
Source: NEMSIS Technical Assistance Center, v3.5.0 data dictionary (https://nemsis.org/media/nemsis_v3/release-3.5.0/DataDictionary/PDFHTML/EMSDEMSTATE/overview.html) and its 2021 trauma-triage code sheet for eInjury.03/.04. We found no licence on those pages, so we use only element IDs, names and code values.

| NEMSIS element | From | Notes |
|---|---|---|
| eScene.11 Scene GPS Location; eInjury.15 ACN Incident Location | crash position | `latitude,longitude`, 6 decimals |
| eInjury.14 Date/Time of ACN Incident; eTimes.11 Patient Arrived at Destination | crash time; the desk's "Arrived" | IST with `+05:30` |
| eInjury.11 / eInjury.12 | "RakshaRide (prototype)" / alert id | |
| eScene.06 Number of Patients at Scene | bystander's count | Single (2707005) or Multiple (2707001) |
| eSituation.02 Possible Injury | always Yes (9922005) | judged from the mechanism, as the element is defined |
| eInjury.03 High Risk | bystander "not awake and talking" → 2903041; heavy bleeding → 2903023 | lay proxies, labelled so in `notes` |
| eInjury.04 Moderate Risk | sensor-confirmed fall → 2904035; anticoagulant in profile → 2904019 | proxies; speed over 20 mph (a 2011 criterion) and pregnancy (weeks unknown) are not coded |
| eInjury.23 ACN High Probability of Injury | Yes (9923003) only when a red proxy fired | left out otherwise |
| eDisposition.01 Destination Name | accepting (or first-asked) hospital | |

Not set: eInjury.01 Cause of Injury (the ICD-10-CM code needs the collision partner and vehicle subtype), every eTimes value for the ambulance (our fleet is simulated, so its times are projections), vitals and procedures (the crew's record). This is JSON, not NEMSIS XML, and has not been run through the NEMSIS schematron.
