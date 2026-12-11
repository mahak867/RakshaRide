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

## What it does not do
- It does not replace 112/108: the app tells the rider and bystanders to call, and shows the number.
- It does not diagnose injuries; severity is a rough triage from the sensors and the bystander's answers.
- It does not track riders outside an active SOS.
