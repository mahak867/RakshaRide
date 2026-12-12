# RakshaRide Watch (watchOS + iPhone companion)

Live heart rate from an Apple Watch during a ride, and Apple Watch's own fall alerts, passed to RakshaRide so that an
SOS carries the rider's heart rate and the hospital desk keeps getting it with the live location.

> **Status: never compiled, built or run.** This code was written without Xcode, an Apple Watch or an iPhone. It
> follows Apple's documented HealthKit, Core Motion and WatchConnectivity APIs (links below). Expect compile fixes the
> first time. Fall detection needs an entitlement that Apple has not granted to this project.

## Why native

Apple Watch does not offer the standard Bluetooth heart-rate service to other devices, so the web app's
"Connect heart-rate band" cannot read it, and no browser on iPhone has Web Bluetooth anyway. HealthKit on the watch
can: a running `HKWorkoutSession` makes the watch measure heart rate often and keeps the watch app running with the
screen off.

## What it does

**Watch** (`Sources/Watch`)
1. **Start ride** asks for HealthKit permission (share: workouts, read: heart rate), then runs an `HKWorkoutSession`
   (activity `.other`, outdoor; HealthKit has no motorcycle type) with its `associatedWorkoutBuilder()` and an
   `HKLiveWorkoutDataSource`.
2. `workoutBuilder(_:didCollectDataOf:)` reads `statistics(for: heartRate).mostRecentQuantity()` in count/min and sends
   it to the iPhone with `WCSession.sendMessage` while the iPhone app is reachable.
3. **Stop ride** ends the session and calls `discardWorkout()`: the ride is not saved to the Health app as exercise.
4. `FallDetector` sets up the single `CMFallDetectionManager` in `applicationDidFinishLaunching` (as Apple asks), and
   forwards each fall event (`date`, `resolution`) with `transferUserInfo`, which is queued and delivered even if the
   iPhone app is not running.

**iPhone** (`Sources/Phone`)
1. `WatchBridge` keeps a 2-minute buffer (`Sources/Shared/VitalsBuffer.swift`, a port of `lib/wearable.js`, so the
   server validates it with the same code as the web app's).
2. Fall `unresponsive` (no response and no recovery motion): sends an SOS at once (`POST api/incidents` with
   `vitals`, `detector.source = "apple-watch-fall"`). Fall `confirmed`: a notification and a **Send SOS** button;
   nothing is sent unasked. `dismissed` / `rejected`: nothing.
3. While the alert is open: `POST api/track/<token>` every 5 s with the location and the latest heart rate (only if
   under 10 s old), until the link expires (6 h).

The hospital desk then shows "HR … bpm from rider's wearable (Apple Watch) … not clinically verified", the sparkline,
and the mechanism "detected by Apple Watch fall detection".

## Files

| File | Target | What |
|---|---|---|
| `Sources/Shared/VitalsBuffer.swift` | both | Rolling buffer, `VitalsSnapshot` (same JSON as `lib/wearable.js`), message keys |
| `Sources/Watch/RideWorkout.swift` | watch | Workout session, live heart rate, `Phone.send` |
| `Sources/Watch/FallDetector.swift` | watch | `CMFallDetectionManager` delegate |
| `Sources/Watch/RakshaRideWatchApp.swift` | watch | `@main`, app delegate, ride screen |
| `Sources/Phone/WatchBridge.swift` | iPhone | `WCSessionDelegate`, fall handling, SOS, live updates |
| `Sources/Phone/VitalsAPI.swift` | iPhone | The two HTTP calls |
| `Sources/Phone/RakshaRidePhoneApp.swift` | iPhone | `@main` and one screen (server address, heart rate, fall prompt) |

## Build (Xcode, untested)

1. New project → iOS App with a watchOS companion ("Watch App for iOS App"), SwiftUI. Deployment targets: iOS 17,
   watchOS 10 (for `HKQuantityType(.heartRate)` and the async HealthKit calls).
2. Add `Shared` to both targets, `Watch` to the watch target, `Phone` to the iOS target. (If you already have the
   `RakshaRideDepth` app, add `WatchBridge.swift` and `VitalsAPI.swift` to it and drop the second `@main`.)
3. Watch target: HealthKit capability; Info.plist `NSHealthShareUsageDescription` ("Reads your heart rate during a ride
   so it can go with an SOS."), `NSHealthUpdateUsageDescription` (needed to run a workout session),
   `NSFallDetectionUsageDescription` ("Passes Apple Watch fall alerts to RakshaRide."), and `WKBackgroundModes` =
   `workout-processing`.
4. iPhone target: `NSLocationWhenInUseUsageDescription`; for location while the app is in the background, also the
   Location updates background mode and `allowsBackgroundLocationUpdates` (not done here).
5. Fall detection: the Apple Developer Program **account holder** requests the entitlement
   (`com.apple.developer.health.fall-detection`, capability "Fall Detection Notifications") at
   https://developer.apple.com/contact/request/fall-detection-api . A development-only grant runs on your own devices
   but blocks TestFlight and the App Store until distribution is granted too.

## Known gaps

- The iPhone app is woken by `sendMessage` from the watch, but whether it then gets enough background time and a
  location fix to send an SOS from a locked phone in a pocket has to be tested.
- Heart-rate messages are dropped (not queued) when the iPhone is not reachable; only the newest reading matters.
- The rider id must be copied from the web app's profile by hand.
- No `CMFallDetectionManager` simulator exists: fall handling can only be tested on a watch with the entitlement.

## Sources

- HKWorkoutSession: https://developer.apple.com/documentation/healthkit/hkworkoutsession
- HKLiveWorkoutBuilder: https://developer.apple.com/documentation/healthkit/hkliveworkoutbuilder
- HKLiveWorkoutBuilderDelegate: https://developer.apple.com/documentation/healthkit/hkliveworkoutbuilderdelegate
- CMFallDetectionManager: https://developer.apple.com/documentation/coremotion/cmfalldetectionmanager
- CMFallDetectionDelegate: https://developer.apple.com/documentation/coremotion/cmfalldetectiondelegate
- CMFallDetectionEvent.UserResolution: https://developer.apple.com/documentation/coremotion/cmfalldetectionevent/userresolution
- Entitlement key and development-only grants (Apple Developer Forums): https://developer.apple.com/forums/thread/768897
- WCSession: https://developer.apple.com/documentation/watchconnectivity/wcsession
