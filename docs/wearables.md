# Wearables: heart rate with the SOS

A rider's fitness band, chest strap or watch can add one thing the phone cannot: the rider's heart rate around the
crash. RakshaRide sends the last 2 minutes of it with the SOS and keeps sending the latest reading, with the live
location, while the alert is open. The hospital desk sees it in the ATMIST **S** (Signs) row as a reading from the
rider's own device, "not clinically verified". The family's tracking link never shows it.

This page says which devices can actually do this, by which route, and what is still unverified.

## Support matrix

| Device | Route | What RakshaRide gets | Status |
|---|---|---|---|
| Chest strap or arm band with the standard Bluetooth Heart Rate Service | Web Bluetooth in the rider web app (`public/index.html`, Wearable card) | Live heart rate about once a second, sensor-contact status if the strap reports it, RR intervals (parsed, not sent) | **Built and tested in Node** with spec-built packets (`tests/wearable.test.js`); **not yet tried with a real strap** |
| Watch or band with a "broadcast heart rate" setting (e.g. Garmin watches; some others) | Same as above, after turning broadcasting on in the watch | Same as above, while broadcasting is on (it uses more battery) | Not tried with a real device; check the device's manual for Bluetooth (not only ANT+) broadcasting |
| Apple Watch | Native watchOS app (`ios/RakshaRideWatch`): HKWorkoutSession + HKLiveWorkoutBuilder, sent to the iPhone over WatchConnectivity; the iPhone posts to the RakshaRide API | Live heart rate during a ride; Apple Watch fall events with the person's response, **only if Apple grants the fall-detection entitlement** | **Written, never built or run** (no Xcode or watch here) |
| Apple Watch, from the web app | None | Nothing: Apple Watch does not offer the standard Bluetooth heart-rate service to other devices (Apple shares it with gym equipment through GymKit). Third-party watch apps on the App Store say they rebroadcast it as a Bluetooth sensor; untested here | Not possible from a web page |
| Any device, from an iPhone browser | None | Nothing: no browser on iPhone or iPad has Web Bluetooth | Use the native app |
| Wear OS watch (Pixel Watch, Galaxy Watch 4+) | A native Wear OS app using Health Services `ExerciseClient` (live `HEART_RATE_BPM` in `ExerciseUpdate`s, with a foreground service) | Live heart rate during a ride | **Not built.** Design notes below |
| Phone's Health Connect store (Android) | A native Android app reading `HeartRateRecord`s | Heart rate the band's own app has already synced, often minutes late; not a live stream | **Not built.** Useful for a pre-ride baseline at most |
| No device, demo | "Use simulated wearable" in the rider web app (`RRWearable.SimulatedBand`) | Clearly labelled SIMULATED readings: resting, riding, a spike at the impact, "strap off" | Works in the live demo; every screen and the handover say "SIMULATED" |

Browsers with Web Bluetooth: Chrome and Edge (Chromium) on Android, Windows, macOS, Linux and ChromeOS, on HTTPS or
localhost. Not Safari, not Firefox, not any browser on iPhone/iPad. MDN marks Web Bluetooth "Limited availability" and
"Experimental".

## What is sent and what the desk sees

**With the SOS** (`vitals`, built by `RRWearable.Vitals.snapshot()`): source (`ble-hr`, `healthkit`, `wear-os` or
`simulated`), device name, latest reading and its time, min / max / mean over the last 60 s, mean in the 30 s before
the impact and up to 60 s after it, trend, contact flag, and up to 120 per-second `[secondsBeforeSOS, bpm]` pairs.
About 1-2 KB. The impact time is when the phone's crash detector (or the crash unit) saw the impact.

**While the alert is open**: every 5 s, `POST api/track/<token>` with `{ lat, lon, hr, t, contact, source, device }`.
`hr` is optional, so the existing location-only updates still work. A heart-rate update from a phone that has not moved
more than 5 m does not add a track point.

**Server checks** (`RRWearable.clean`, `cleanLive`): every bpm 20-250 (else the snapshot is dropped, or the update gets a
400), times within the last 6 h and not in the future, at most 600 rows accepted and 120 kept, device name 40
characters with control characters and `<>` removed, at most 360 live updates kept (30 min at one every 5 s). The
alert itself always goes out, with or without valid vitals. Live updates count against the existing tracking rate
limit.

**Hospital desk** (`public/hospital.html`): the reading and a sparkline in the Signs row, the source device, a
"SIMULATED" tag for demo data, impact and SOS marks, and plain flags:
- no new reading for 10 s or more (strap or watch off, out of range, or the phone stopped sending; after a crash this
  may itself matter),
- the sensor reported no skin contact,
- the reading is above or below the usual adult resting range of 60-100 bpm (American Heart Association; pain,
  stress and exertion raise it). This is wording, not a score.

**Handover text**: "HR 128 bpm from rider's wearable (chest strap) at 10:42 IST, not clinically verified; other vital
signs: none received". The 300-character SMS version adds `HR128(wearable)` (or `HR128(sim)`).

**Trauma-team suggestion: unchanged.** No field-triage criterion uses heart rate on its own. The 2021 National
Guideline for the Field Triage of Injured Patients has "Heart rate >SBP" (age 10 and over) as a red criterion, and
that needs a blood pressure this system does not have. So the wearable never raises or lowers the suggested tier. It
can add **check** notes, shown separately and marked as not changing the suggestion:
- heart rate stopped within 60 s after the impact and has not come back (the band worked before the impact); the
  system cannot tell a displaced strap from a phone that died or a pulse the band could not pick up,
- heart rate above 100 bpm, or below 60, over the last 30 s of readings after the impact: "measure blood pressure on
  arrival and compare" / "check the rider directly".

**Family tracking page**: only "the rider's wearable is connected" (`wearable: true`), never a number.

## Privacy

- **Consent**: nothing is read until the rider connects a band (the browser's own device picker) or starts the watch
  app's ride (HealthKit's own permission sheet). The rider can disconnect at any time; a disconnected band's readings
  are discarded and nothing goes with the next SOS.
- **Only on an SOS**: readings stay on the phone (a 2-minute rolling buffer, in memory) until an SOS is sent. Nothing
  is uploaded during an ordinary ride. The only copy kept on the phone is inside an SOS queued with no data signal
  (localStorage), until it is sent.
- **Who sees it**: the hospital desk (like the rest of the alert). The family's tracking view does not include it.
- **Retention**: the per-second series (snapshot and live updates) is deleted 24 hours after the crash, with the
  location track; the summary numbers (latest, min, max, mean, before/after impact) stay with the incident record,
  like the crash point.
- **Not shared elsewhere**: heart rate is not in the iRAD export and not written back to HealthKit or Health Connect.
  The watch app discards the HealthKit workout at the end of a ride, so no exercise is saved to the Health app.
- **Same limit as the rest of the prototype**: the hospital desk API has no login yet (RESPONSIBLE.md). A deployment
  must put the desk behind authentication before real health data goes through it.

## Apple Watch (ios/RakshaRideWatch)

See its README. In short:
- **Live heart rate**: an `HKWorkoutSession` with its `HKLiveWorkoutBuilder` and an `HKLiveWorkoutDataSource`; the
  builder delegate's `workoutBuilder(_:didCollectDataOf:)` gives `statistics(for: heartRate).mostRecentQuantity()`.
  Apple's documentation: "All workout sessions generate high-frequency heart rate samples". A running workout session
  keeps the watch app running with the screen off (`WKBackgroundModes: workout-processing`).
- **To the phone**: `WCSession.sendMessage` while the iPhone app is reachable, `transferUserInfo` (queued) for fall
  events.
- **Fall detection**: `CMFallDetectionManager` (watchOS 7.2+) delivers Apple Watch's fall events in real time with the
  person's response (`confirmed`, `dismissed`, `rejected`, `unresponsive`). It needs `NSFallDetectionUsageDescription`
  and an entitlement from Apple (`com.apple.developer.health.fall-detection`, "Fall Detection Notifications"), which
  the Apple Developer Program account holder requests through Apple's Fall Detection Entitlement Request form. On the
  developer forums, an Apple engineer notes the entitlement can be granted for development only, which blocks
  TestFlight until distribution is granted too. The companion sends an SOS by itself only for `unresponsive`; for
  `confirmed` it asks the rider; `dismissed` and `rejected` send nothing. Apple Watch still does its own emergency
  call as the person set it up.

## Android: Health Connect and Wear OS (not built)

- **Health Connect** is a store on the phone that apps write to and read from (`readRecords` with a time range).
  Apps sync to it in batches, so it is **not** a live stream: useful for a resting baseline before the ride, not for
  the minutes after a crash. Reading in the background needs `READ_HEALTH_DATA_IN_BACKGROUND`, and by default only
  data from up to 30 days before the permission was first granted can be read.
- **Wear OS Health Services** `ExerciseClient` is the live route: start an exercise with `DataType.HEART_RATE_BPM`
  (check `supportedDataTypes` first), receive `ExerciseUpdate`s (about once a second while the screen is on, batched
  when it is off) in an `ExerciseUpdateCallback`, and run a foreground service for the whole ride. It needs the body
  sensors permission (API 35 and lower) or the heart-rate permission (API 36+). The watch app would send readings to
  the phone (Data Layer API) and the phone would post the same `vitals` and track updates as the web app, with
  `source: "wear-os"`, which the server already accepts.

## What needs real hardware to verify

1. A real chest strap and a watch in broadcast mode, in Chrome on Android: pairing, notifications about once a second,
   contact bit behaviour when the strap comes off, and the reconnect loop after walking out of range.
2. Whether Chrome on Android keeps Bluetooth notifications coming with the pocket screen on (Ride mode) for a whole
   ride, and how much battery it costs.
3. The Swift code: it has never been compiled. Build it, run a ride on a watch, and check the readings against the
   watch's own Workout app.
4. Fall detection: only after Apple grants the entitlement; then a controlled fall test on a mat, checking which
   resolution arrives and how fast.
5. How often the "no reading after impact" check fires in practice, on real falls with real straps, before anyone
   relies on it.

## Sources

- Bluetooth SIG, Heart Rate Service v1.0 (flags, sensor contact, energy expended, RR-Interval, notifications about once
  a second): https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/HRS_v1.0/out/en/index-en.html
- Bluetooth SIG, GATT Specification Supplement, Heart Rate Measurement (section 3.126; RR-Interval resolution
  1/1024 s): https://www.bluetooth.com/specifications/gss/ (also stated in Adafruit's guide:
  https://learn.adafruit.com/circuitpython-ble-heart-rate-monitor-gizmo/heart-rate-service)
- MDN, Web Bluetooth API (limited availability, experimental, secure context only):
  https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API
- Apple, HKWorkoutSession: https://developer.apple.com/documentation/healthkit/hkworkoutsession
- Apple, HKLiveWorkoutBuilder and HKLiveWorkoutBuilderDelegate:
  https://developer.apple.com/documentation/healthkit/hkliveworkoutbuilder ,
  https://developer.apple.com/documentation/healthkit/hkliveworkoutbuilderdelegate
- Apple, CMFallDetectionManager (entitlement, usage description, delegate early, background runtime):
  https://developer.apple.com/documentation/coremotion/cmfalldetectionmanager ; CMFallDetectionDelegate:
  https://developer.apple.com/documentation/coremotion/cmfalldetectiondelegate ; UserResolution:
  https://developer.apple.com/documentation/coremotion/cmfalldetectionevent/userresolution
- Apple Developer Forums, fall-detection entitlement key and development-only grants:
  https://developer.apple.com/forums/thread/768897
- Apple, WCSession: https://developer.apple.com/documentation/watchconnectivity/wcsession
- Android, Health Services ExerciseClient: https://developer.android.com/health-and-fitness/health-services/active-data
- Android, Health Connect read data: https://developer.android.com/health-and-fitness/health-connect/read-data
- Garmin, Broadcasting Heart Rate Data (example owner's manual):
  https://www8.garmin.com/manuals/webhelp/GUID-BD965919-30AA-4EB5-95D7-A899658C50EB/EN-US/GUID-D8D363C2-0690-48D4-95E2-A3557E7D53C2.html
- American Heart Association, All About Heart Rate (normal resting heart rate 60-100 bpm):
  https://www.heart.org/en/health-topics/high-blood-pressure/the-facts-about-high-blood-pressure/all-about-heart-rate-pulse
- Newgard et al., 2021 National Guideline for the Field Triage of Injured Patients (red criterion "Heart rate >SBP";
  no criterion on heart rate alone): https://pmc.ncbi.nlm.nih.gov/articles/PMC9323557
