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
- **The helmet QR page is public, so it shows only what helps a medic** (name, age, blood group, conditions, language);
  never the phone number.
- **Bystander reports are anonymous**: no name or number is asked.
- **Tracking links expire** 6 hours after the crash; the token is random (72 bits).
- **Retention**: incident and hazard photos are deleted after 30 days; location tracks are cut to the crash point after
  24 hours (`purge()`, run hourly).
- **Ride logs never leave the phone** unless the rider downloads and shares the CSV.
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

## What it does not do
- It does not replace 112/108: the app tells the rider and bystanders to call, and shows the number.
- It does not diagnose injuries; severity is a rough triage from the sensors and the bystander's answers.
- It does not track riders outside an active SOS.
