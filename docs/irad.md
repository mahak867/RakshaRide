# Feeding iRAD and following eCall: how RakshaRide's alert lines up with existing systems

RakshaRide does not invent a new crash record. Its export pre-fills fields of the systems police and hospitals already use, and its alert carries roughly what Europe's automatic crash call carries.

## iRAD (Integrated Road Accident Database)

iRAD is India's crash database, built with IIT Madras (RBG Labs; it grew out of the Tamil Nadu work with the Tamil Nadu Police and Trauma Commission) and run with MoRTH and NIC. Police, transport, highways and health departments each fill their part of one accident record.
Sources: https://ed.iitm.ac.in/~vb/rbg/Research/PublicPolicy/iRAD.html , https://coers.iitm.ac.in/irad/ , iRAD User Manual v2.0 draft: https://gisnic.tn.nic.in/irad/downloads/iRAD_User_Manual_V_2.0_draft.pdf

`GET /api/export/irad.csv` (hospital and control desks) gives one row per alert. Columns and the iRAD manual field each one helps a police data collector fill:

| Export column | iRAD field (User Manual v2.0) | Notes |
|---|---|---|
| `datetime_ist` | Accident date and time | From the phone, crash unit or bystander report |
| `reporting_datetime_ist` | Reporting date and time | When the server received the alert |
| `latitude`, `longitude` | Accident location (map pin) | GPS at the crash |
| `injured_reported` | Number injured | Bystander count where given |
| `severity_of_injury_suggested` | Severity / Severity of Injury | Only a suggestion; "fatal" is never set by the app |
| `vehicle_type` | Vehicle category | Always two-wheeler for app alerts |
| `mode_of_transport` | Mode of Transport | Filled only when an ambulance was assigned (simulated in the demo) |
| `hospitalization_delay_min` | Hospitalization Delay | Minutes from crash to "patient arrived" on the hospital desk |
| `hospital` | (health record) | Receiving trauma hospital |
| `helmet_use`, `helmet_reported_by` | Safety device / helmet use (**field name not checked against the iRAD schema**) | `worn`, `not_worn`, `disputed` (rider and bystander disagree) or `unknown`; who said it: `rider` (one tap before the ride), `bystander`, or both. Nobody checks it; police confirm it in iRAD |

The option lists for iRAD's severity, collision type and injury type are in the manual's screenshots, not its text, so the export uses plain words and marks every judgement as suggested. Police still confirm every field in iRAD; nothing is uploaded automatically.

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
