# Responsible design: safety, privacy and misuse

RakshaRide sends alerts to hospitals and shares a rider's location, so a mistake or misuse has real costs.
These are the rules built into the code, and where each one lives.

## A false alarm must be cheap; a missed crash must be rare
- **Countdown before any alert.** A detected crash starts a 20 s countdown with a loud alarm; the rider cancels with one tap
  (or the unit's button). The crash unit waits 15 s for the phone before it sends anything itself.
- **Not moving = not a crash.** A phone dropped while parked, or a knock on a parked bike, is ignored (`X,not_moving`).
- **Measured, not claimed.** False alarms are measured on simulated rides ([results/RESULTS.md](results/RESULTS.md)) and on
  recorded real rides ([TESTING.md](TESTING.md)); we report both, with their limits.
- **Hospitals see why.** Each alert carries the peak g, tilt and speed before the crash, and how it arrived (app, SMS,
  crash unit, bystander), so staff can judge it.

## Ride mode and the SOS screen (public/index.html, public/sos.html, lib/ridemode.js)
- **Honest about the screen.** A web page gets no motion readings while the screen is off or another app is open, so
  the phone does not watch for crashes then. The pocket screen says so, a notification says so when allowed, and the
  app reports each gap when the rider comes back. It never claims to watch in the background.
- **No pocket SOS.** Nothing on the pocket screen reacts to a tap: leaving it needs a 1.5 s hold (or two fingers), and a
  manual SOS needs a 2 s hold and still runs a 10 s countdown that can be cancelled.
- **A fall is never a reason to stay silent.** The drop guard only adds a "phone dropped?" prompt when GPS shows the
  phone still moving at bike speed (the crash detector rejects that case anyway), and a note on the countdown when the
  phone fell just before an impact. A rider thrown off falls too, so it never cancels or delays an SOS.
- **"I'm OK" informs, it does not cancel.** After an alert, the rider's "I'm OK" adds "rider says OK" to the desk and
  the tracking page; the alert stays open until the desk stands down. Anyone holding the tracking link can send it,
  so the desk should call back. Messages to family open in the rider's messaging app; nothing is sent without their tap.
- **Stays on the phone.** The last GPS fix (kept 30 minutes for the SOS screen) and the active alert (6 hours, the life
  of the tracking link) are stored in the phone's own browser storage and are not uploaded.

## Abuse protection (lib/core.js)
- **Rate limits per device** on every write: 6 crash alerts and 6 bystander reports per 10 minutes, and similar limits
  for hazards, profiles, near-misses and tracking. Over the limit the API answers 429 with "if this is a real emergency
  call 112". Behind a reverse proxy, set `RR_TRUST_PROXY=1`.
- **Input is cleaned**: coordinates and times are range-checked, text is cut to a fixed length, detector fields are
  whitelisted, photos must be JPEG under 800 KB, and the store keeps at most 2000 incidents.
- **Duplicates merge**: the app, the SMS fallback and the crash unit can all report one crash; reports from the same rider
  within 2 minutes become one incident.

## Privacy
- **No account, no login.** A rider profile is optional and stored under a random id.
- **Helmet use is optional.** The rider's one-tap "Helmet on?" answer and a bystander's answer are stored with the alert,
  with who gave them, for the trauma team and the eDAR (formerly iRAD) export. Not answering sends nothing ("helmet unknown");
  nobody checks the answer, and a disagreement between rider and bystander is shown, not resolved. A bystander's answer
  also appears in the alert's timeline line for that report, which the tracking link shows. It is crash data for care
  and statistics, not checked evidence.
- **The helmet QR page is public, so it shows only what helps a medic** (name, age, blood group, conditions, language).
  The server never returns the phone number.
- **The helmet QR link also carries a small #fragment** (`help.html?id=…#rr1&b=…&c=…&l=…`) so the bystander page can show
  the blood group and conditions when the profile cannot be fetched (no signal at the crash). Trade-off, stated plainly:
  - Anyone who scans or photographs the sticker can read these fields from the link itself, even if the profile is later
    deleted from the server; changing them means printing a new QR. Name and age are left out of the fragment.
  - The emergency contact number is added **only if the rider ticks a box** in the profile ("Put my emergency contact
    number on the helmet QR"), so that a helper with no data can text the family. Unticked (the default), the number
    never appears on the QR or the page.
  - The fragment (the part after `#`) is never sent to the server: it is not in the HTTP request, the server's access
    logs or the Referer header. It does stay in the helper's browser history.
  - Only four fields are accepted (blood group from the fixed list, conditions cut to 80 characters, a 6–15 digit
    number, a language code); anything else in the fragment is ignored (`lib/firstaid.js`, tested).
- **Bystander reports are anonymous**: no name or number is asked.
- **Tracking links expire** 6 hours after the crash; the token is random (72 bits).
- **Retention**: incident and hazard photos are deleted after 30 days; location tracks are cut to the crash point after
  24 hours (`purge()`, run hourly).
- **Ride logs never leave the phone** unless the rider downloads and shares the CSV.
- **Wearable heart rate** (`lib/wearable.js`, [`docs/wearables.md`](docs/wearables.md)) is read only after the rider
  connects a band, stays in a 2-minute in-memory buffer on the phone, and is sent only with an SOS and while that alert
  is open. The hospital desk sees it; the family's tracking link only sees that a wearable is connected. The
  per-second series is deleted after 24 hours with the location track; the summary numbers stay with the incident.
  The desk API has no login yet, so a real deployment must add one before health data goes through it.
- **The live demo stores everything in the visitor's own browser** (localStorage) and sends nothing anywhere.

## Road hazard reports (lib/core.js)
Potholes, rough patches, open manholes and speed humps arrive from camera scans, from bumps felt by riders' phones and
the crash unit, and from people. They become work orders for the road authority, so they must be hard to fake and
must not track anyone.
- **One person cannot confirm a hazard or paint the risk map.** Reports within 15 m (rough patches 40 m) of the same
  kind are one hazard. It is confirmed only by 3 independent reporters, or by a camera scan plus a motion bump from 2.
  A phone counts once per hazard however often it reports, and one network address adds at most 2 reporters, so
  rotating fake device ids from one connection does not work. Only confirmed hazards reach the risk map, as one point
  weighted by severity (0.5, 1 or 2; a crash is 4). Writes are rate-limited per device as above.
- **No identities kept.** The app may send an anonymous random device id. The server never stores it or the IP
  address: each hazard keeps only salted 24-bit hashes of its reporters. That is enough to count distinct reporters,
  too short to single out an IP address (each hash fits hundreds), and salted per hazard, so one phone's reports cannot
  be linked across hazards. Rider passes over a spot are counted, not stored. The hashes are dropped 90 days after a
  hazard is closed.
- **Retention.** Hazard photos are deleted after 30 days. An unconfirmed hazard with no new report for 90 days is
  deleted with its reports.
- **Accountable in both directions.** Every status change is in the hazard's timeline with who made it, and a
  rejection needs a reason. Nobody at a desk can mark a repair verified: only 5 clean passes by at least 3 riders
  (within 10 m, above 15 km/h, no bump) can. Bumps from 2 riders after a fix claim reopen the hazard and count as a
  failed repair, and a rejected hazard that 3 new people keep reporting is reopened.
- **Speed humps are not called illegal.** A hump that riders keep hitting hard at speed is flagged "unmarked?" for an
  inspection against IRC:99-2018 (markings, advance sign, standard profile). The authority can close it as legal and
  marked, and that reason stays on record.
- **Limits.** In this demo the desk's status endpoint has no login (a deployment would put it behind the authority's
  sign-in); changes are rate-limited and checked against the allowed steps. A rider who swerves around a pothole looks
  like a clean pass; needing 5 in a row from 3 riders, and reopening on 2 new bumps, limits the damage. Phone GPS is
  good to about 5 to 10 m, so two potholes a few metres apart become one hazard. Demo data is marked synthetic on the
  desk and in the exports.

## Bystander first aid page (public/help.html, lib/firstaid.js)
- **Medical content is cited, and written for people with no training.** Hands-only CPR at 100–120/min, 5–6 cm (AHA 2025
  BLS; Resuscitation Council UK 2025); helmet left on unless CPR is needed, then removed by two people (MoHFW 2021 MPW
  manual; Transport for NSW); no recovery position after trauma, head and neck held in line, airway first (RC UK 2025
  First Aid; AHA/Red Cross 2024 First Aid); firm direct pressure on bleeding for at least 10 minutes (MoHFW 2021). The
  sources are listed on the page. We could not open the Indian First Aid Manual's text while writing it, so nothing on
  the page is taken from it. It still needs review by an Indian emergency physician before real use.
- **Translations are unreviewed drafts.** Hindi, Odia, Tamil, Telugu and Bengali were drafted without a native speaker or
  a clinician; the page says so in each of them and points to English. They must be reviewed before real use.
- **The law card cites its sources** (MV Act s.134A; Good Samaritan Rules 2020; MoRTH guidelines 2015 and SOP 2016 made
  binding in SaveLife Foundation v. Union of India, 2016; PIB releases of 4 Jan and 14 Feb 2026 for Rah-Veer and the
  cashless scheme). The Rah-Veer scheme pages we found run to 31 Mar 2026; the page says to check its current status.
- **Offline, honestly.** The page needs no network once it has loaded: all text, the steps and the CPR metronome are in
  the page and `lib/firstaid.js`. A phone that has never opened the site cannot load it with no signal at all; the
  service worker only helps phones that have opened it before. With a weak or no connection the page leads with
  one-tap SMS to 112 (MHA lists SMS among ERSS 112's channels) and to the rider's contact if the QR carries it, with
  GPS, a maps link and the time. Whether an SMS to 112 reaches a control room in every state has not been tested.
- **"I'm helping" stays anonymous** and, if it cannot be sent, waits on the helper's phone (no name, only the rider id)
  and is retried when the phone is back online; it is dropped after 6 hours, when it could no longer be linked.
- **Voice prompts never guess.** If the phone has no voice for the chosen language, the page stays silent rather than
  reading the text in another language.

## What it does not do
- It does not replace 112/108: the app tells the rider and bystanders to call, and shows the number.
- It does not diagnose injuries; severity is a rough triage from the sensors and the bystander's answers.
- It does not treat a wearable's heart rate as a vital sign. It is labelled as the rider's own device reading, not
  clinically verified, and it never changes the trauma-team suggestion (no field-triage criterion uses heart rate
  alone); it can only add "check" notes. Simulated readings are labelled SIMULATED everywhere they appear.
- It does not track riders outside an active SOS.
