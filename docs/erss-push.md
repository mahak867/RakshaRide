# PROPOSAL: pushing a RakshaRide alert to ERSS 112

> **This is a proposal, not an integration.** RakshaRide is not connected to ERSS 112, to Odisha's 108 dispatch or to NHAI's 1033, and no control room receives anything from it today. The payload below is a format we suggest for discussion with C-DAC (which builds the 112 software) and the state's ERSS team. `lib/erss.js` builds it so the mapping is tested, but nothing in the server or the app calls it.

## Why a proposal, and what the government documents say

- **MHA ERSS 2.0 guidelines** (Ministry of Home Affairs, file 2/1/2023-WS-IV, January 2026; they supersede the NERS guidelines): https://www.mha.gov.in/files/inline-documents/GuidelinesERSS20_03112026.pdf
  - s.1.3 lists the channels ERSS 2.0 takes: voice, SOS, SMS, email, web request, WhatsApp, chat, social media and **IoT signals**.
  - s.3: "Standard and secure Application Programming Interfaces (API) shall be used", with a **Push API (recommended)**: "External systems send data to ERSS 2.0 in real-time when an incident occurs". Pull is not recommended.
  - **The guidelines define no field list or data format.** No JSON schema, and none of CAP, NG112 or EIDO is named. So every field name below is RakshaRide's own.
- 112.gov.in lists voice, SOS, SMS, email, web request and panic buttons, with "Automatic location identification"; the software is by C-DAC: https://112.gov.in/features
- PM-RAHAT guidelines (S.O. 2489(E), cl. 5.3): anyone may dial ERSS / 112 to report a road accident; the responder gives the nearest designated hospital and transfers ambulance requests to 108 or the state helpline. Cl. 5.1 asks for an IT application to locate the nearest designated hospital. Guideline text: https://cdnbbsr.s3waas.gov.in/s3250413d2982f1f83aa62a3a323cd2a87/uploads/2026/06/20260618497759032.pdf
- NHA shared a list of 18,887 AB PM-JAY hospitals with C-DAC on 17 Jun 2025 "for integration with the 112 API" (West Khasi Hills district scheme page): https://westkhasihills.gov.in/scheme/prime-minister-road-accident-victims-hospitalisation-assured-treatment-pm-rahat/ . That API is government-to-government; we found no public one.

Sources were read by our research on 17 Dec 2026 (research notes, not re-checked for this page).

## The proposed message

One JSON object per alert, pushed when the alert is raised and again when its state changes (hospital accepted, patient arrived). Example built by `lib/erss.js` from a **made-up test alert** (`"test": true`; the hospital, ETA and PM-RAHAT flag are example values):

```json
{
  "format": "raksharide-erss-push/proposal-0",
  "proposal": true,
  "note": "PROPOSAL: field names are RakshaRide's own. MHA ERSS 2.0 defines no push fields. Not sent to any 112 system.",
  "test": true,
  "sent_at_ist": "2026-12-17T11:30:05+05:30",
  "event": {
    "type": "road_crash",
    "vehicle": "two_wheeler",
    "id": "a1b2c3d4",
    "activation": "automatic",
    "source": "rider_phone_app"
  },
  "time": {
    "crash_ist": "2026-12-17T11:30:00+05:30",
    "received_ist": "2026-12-17T11:30:04+05:30"
  },
  "location": {
    "lat": 20.2961,
    "lon": 85.8245,
    "datum": "WGS84"
  },
  "casualty": {
    "severity_suggested": "critical",
    "injured_reported": null,
    "helmet": "worn",
    "blood_group": "B+",
    "rider_says_ok": false
  },
  "destination": {
    "hospital_id": "aiims-bhubaneswar",
    "hospital_name": "AIIMS Bhubaneswar",
    "accepted": true,
    "pm_rahat_designated": true,
    "eta_min": 14,
    "eta_source": "road"
  },
  "edar": {
    "seatbelt_helmet": "Yes",
    "source_of_information": "Rider's device (not checked against the form)",
    "mode_of_transport": ""
  },
  "response_clocks": {
    "applies": "national highways only (NHAI Care)",
    "accept_by_ist": "2026-12-17T11:31:04+05:30",
    "ambulance_moving_by_ist": "2026-12-17T11:32:04+05:30",
    "on_site_by_ist": "2026-12-17T11:40:04+05:30",
    "on_site_rule": "within 10 km of the unit",
    "at_hospital_by_ist": "2026-12-17T12:30:04+05:30"
  },
  "helplines": [
    {
      "number": "112",
      "name": "ERSS (all emergencies)"
    },
    {
      "number": "108",
      "name": "National Ambulance Service"
    },
    {
      "number": "1033",
      "name": "NHAI national-highway helpline (for crashes on a national highway, e.g. NH-16)"
    }
  ]
}
```

### Field mapping (RakshaRide alert -> proposed field)

| Proposed field | From the RakshaRide alert | Notes |
|---|---|---|
| `format`, `proposal`, `note` | fixed | Says on every message that this is a proposal and the fields are ours |
| `test` | `demo` (bench test / judge demo) | A control room must never dispatch on a test |
| `event.activation` | `via` | `automatic` (phone, crash unit, SMS fallback, phone silent after impact) or `manual` (bystander), as in eCall |
| `event.source` | `via` | `rider_phone_app`, `crash_unit`, `rider_phone_sms_fallback`, `rider_phone_silent_after_impact`, `bystander_web_report` |
| `time.crash_ist`, `time.received_ist` | `t`, `receivedAt` | IST with `+05:30` |
| `location` | `lat`, `lon` | WGS84, 6 decimals. ERSS 2.0 s.7 also takes operator / handset location (TSP LBS, ELS), which a control room can compare |
| `casualty.severity_suggested` | `severity` | Only a suggestion; the app never says "fatal" |
| `casualty.injured_reported` | `injured` | Bystander's count |
| `casualty.helmet` | `helmet`, `helmetDisputed` | `worn` / `not_worn` / `disputed` / `unknown` |
| `casualty.blood_group` | `blood` | Only if the rider chose to share it |
| `casualty.rider_says_ok` | `riderOk` | The rider pressed "I'm OK" after the SOS |
| `destination.*` | `hospitalId`, `hospitalName`, `status`, `pmRahat.designated`, `etaMin`, `etaSource` | `accepted` is true once the hospital desk accepted. `eta_source` says whether the ETA is a road time or a straight-line estimate |
| `edar.*` | `lib/edar.js` | The same answers in the CMV (Fifth Amendment) Rules 2022 form wording (docs/edar.md): Seatbelt/ Helmet, Source of Information, Mode of Transport |
| `response_clocks` | `receivedAt` + NHAI targets | See below |
| `helplines` | fixed | 112, 108, 1033 |

**Never in the message:** the family tracking token, desk links, the rider's name, phone number or emergency contact, heart-rate readings or photos. A control room that needs more calls back.

## Response clocks: NHAI Care (national highways only)

NH-16 (Khordha–Cuttack, our pilot corridor) is a national highway. NHAI's Incident Management System on **NHAI Care** (reported August 2026) sets these targets, with a ₹10,000 penalty per miss (capped at ₹2.5 lakh a month), AIS-140 GPS on all units and about 3,000 ambulances: https://swarajyamag.com/infrastructure/nhai-mandates-10-minute-ambulance-response-within-10-km-of-highway-accidents-links-delays-to-rs-10000-penalty

| Clock | Target | Proposed field |
|---|---|---|
| Alert accepted | **1 min** | `accept_by_ist` |
| Ambulance moving | **2 min** | `ambulance_moving_by_ist` |
| On site | **10 min, within 10 km** of the unit | `on_site_by_ist`, `on_site_rule` |
| Victim at the nearest hospital | **1 h** | `at_hospital_by_ist` |

We measure all four from when RakshaRide received the alert. Whether NHAI measures them from the alert or from the call is **not stated in our source (not checked)**. The clocks do not apply off national highways; for 108 the National Ambulance Service guidelines (2026) use up to 20 min response as the standard: https://nhm.gov.in/New-Update-2025-26/NAS-Guidline/NAS-guidline-June-2026.pdf

## 1033: the national-highway helpline

**1033** is NHAI's 24x7 helpline on about 1.46 lakh km of national highways (about 15,000 calls a day; a "Next Generation 1033" with AI call handling and real-time caller location is being procured): https://pib.gov.in/PressReleasePage.aspx?PRID=2310140

The Supreme Court (26 May 2026, SaveLIFE Foundation v. Union of India, WP(C) 726/2024, para 12(a)) ordered 100, 101, 108, 102, **1033**, 1091 and similar helplines integrated into 112 within three months: https://api.sci.gov.in/supremecourt/2024/49959/49959_2024_3_60_71558_FinalOrder_26-May-2026.pdf . Until a state has done that, the proposal lists 1033 beside 112 and 108 for crashes on a national highway. **Odisha's current status of that merger: not checked.**

## What it would take (not done)

- C-DAC / the state ERSS team agreeing a format (this one, or CAP / EIDO if they prefer) and issuing push credentials.
- A signed connection from our server (device signatures exist for the crash unit, `lib/sign.js`; nothing similar exists toward ERSS).
- The 108 operator's own dispatch feed replacing our SIMULATED fleet (`lib/ambulance.js`), never alongside it.
