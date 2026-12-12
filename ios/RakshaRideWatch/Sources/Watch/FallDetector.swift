// watchOS: Apple Watch's own fall detection, forwarded to the iPhone app. ONLY works if Apple grants this app the
// fall-detection entitlement (com.apple.developer.health.fall-detection, capability "Fall Detection Notifications"),
// requested by the Apple Developer Program account holder at
// https://developer.apple.com/contact/request/fall-detection-api . Without it, this file compiles but does nothing
// useful; with a development-only grant the app cannot go to TestFlight or the App Store.
//
// Per the CMFallDetectionManager documentation:
//  - available from watchOS 7.2; check CMFallDetectionManager.isAvailable
//  - Info.plist must have NSFallDetectionUsageDescription, or the app crashes when it calls the API
//  - create ONE manager, keep it for the app's lifetime, and set its delegate as early as possible (in the app
//    delegate's applicationDidFinishLaunching), because the system may launch the app in the background for an event
//  - the system gives the app a short time to handle an event and call the completion handler
// Apple Watch itself still does what the person set up in its own Fall Detection settings (including calling
// emergency services); RakshaRide adds the hospital pre-alert, it does not replace that.

import CoreMotion
import Foundation

final class FallDetector: NSObject, CMFallDetectionDelegate {
    static let shared = FallDetector()
    private var manager: CMFallDetectionManager?

    /// Call from applicationDidFinishLaunching.
    func start() {
        guard CMFallDetectionManager.isAvailable else { return }
        let m = CMFallDetectionManager()
        m.delegate = self
        manager = m
    }

    /// Call once the user interface is up, after explaining why.
    func requestAuthorizationIfNeeded() {
        guard let m = manager, m.authorizationStatus == .notDetermined else { return }
        m.requestAuthorization { _ in }
    }

    var authorized: Bool { manager?.authorizationStatus == .authorized }

    func fallDetectionManager(_ fallDetectionManager: CMFallDetectionManager, didDetect event: CMFallDetectionEvent, completionHandler: @escaping () -> Void) {
        let resolution: String
        switch event.resolution {
        case .confirmed: resolution = "confirmed"        // the person said they fell
        case .dismissed: resolution = "dismissed"        // alert dismissed without confirming or rejecting
        case .rejected: resolution = "rejected"          // the person said they did not fall
        case .unresponsive: resolution = "unresponsive"  // no response and no recovery motion
        @unknown default: resolution = "unknown"
        }
        // Queued delivery: arrives even if the iPhone app is not running right now.
        Phone.send([WatchMessage.kind: WatchMessage.fall, "at": event.date.timeIntervalSince1970, "resolution": resolution])
        completionHandler()
    }

    func fallDetectionManagerDidChangeAuthorization(_ fallDetectionManager: CMFallDetectionManager) {}
}
