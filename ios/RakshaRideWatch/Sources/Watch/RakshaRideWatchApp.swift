// watchOS app entry: the fall-detection delegate is set in applicationDidFinishLaunching (as Apple's documentation
// asks), WatchConnectivity is activated, and one screen starts and stops the ride.

import SwiftUI
import WatchConnectivity
import WatchKit

final class WatchAppDelegate: NSObject, WKApplicationDelegate, WCSessionDelegate {
    func applicationDidFinishLaunching() {
        FallDetector.shared.start()
        Phone.activate(delegate: self)
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {}
}

@main
struct RakshaRideWatchApp: App {
    @WKApplicationDelegateAdaptor(WatchAppDelegate.self) var appDelegate
    @StateObject private var ride = RideWorkout()

    var body: some Scene {
        WindowGroup { RideView().environmentObject(ride) }
    }
}

struct RideView: View {
    @EnvironmentObject var ride: RideWorkout

    var body: some View {
        VStack(spacing: 8) {
            if let bpm = ride.bpm, let at = ride.lastReading, Date().timeIntervalSince(at) < 15 {
                Text("\(Int(bpm.rounded()))").font(.system(size: 44, weight: .bold, design: .rounded)).monospacedDigit()
                Text("bpm").font(.footnote).foregroundStyle(.secondary)
            } else {
                Text("–").font(.system(size: 44, weight: .bold, design: .rounded))
            }
            Text(ride.status).font(.footnote).multilineTextAlignment(.center)
            Button(ride.running ? "Stop ride" : "Start ride") {
                Task { ride.running ? await ride.stop() : await ride.start() }
            }
            .tint(ride.running ? .gray : .red)
            Text(FallDetector.shared.authorized ? "Falls are passed to RakshaRide on your iPhone" : "Fall alerts to RakshaRide: off")
                .font(.caption2).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .onAppear { FallDetector.shared.requestAuthorizationIfNeeded() }
    }
}
