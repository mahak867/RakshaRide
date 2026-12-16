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
