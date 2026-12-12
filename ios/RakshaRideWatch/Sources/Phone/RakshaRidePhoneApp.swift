// iPhone app entry and one screen: server address, the watch's live heart rate, and the fall prompt.
// If you already have the RakshaRide Depth app target, add WatchBridge to it instead of this @main.

import SwiftUI

@main
struct RakshaRidePhoneApp: App {
    @StateObject private var bridge = WatchBridge()

    var body: some Scene {
        WindowGroup {
            WatchStatusView().environmentObject(bridge).onAppear { bridge.activate() }
        }
    }
}

struct WatchStatusView: View {
    @EnvironmentObject var bridge: WatchBridge

    var body: some View {
        NavigationStack {
            Form {
                Section("RakshaRide server") {
                    TextField("https://…", text: $bridge.server).keyboardType(.URL).textInputAutocapitalization(.never)
                    TextField("Rider id (from the web app's profile, optional)", text: $bridge.riderId).textInputAutocapitalization(.never)
                }
                Section("Apple Watch") {
                    if let bpm = bridge.bpm, let at = bridge.lastReading {
                        LabeledContent("Heart rate", value: "\(Int(bpm.rounded())) bpm")
                        LabeledContent("Reading", value: at.formatted(date: .omitted, time: .standard))
                    } else {
                        Text("No heart rate yet: start a ride on the watch.")
                    }
                    LabeledContent("Ride on watch", value: bridge.watchRiding ? "on" : "off")
                    Text("Readings from your watch, sent to the hospital desk only if an SOS goes out. Not a medical measurement.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if let fall = bridge.pendingFall {
                    Section("Fall detected at \(fall.at.formatted(date: .omitted, time: .shortened))") {
                        Button("Send SOS to the nearest trauma hospital", role: .destructive) { Task { await bridge.sendSOS() } }
                        Button("I'm OK") { bridge.dismissFall() }
                    }
                }
                if let inc = bridge.alert {
                    Section("Alert open") {
                        Text("\(inc.hospitalName ?? "Hospital") pre-alerted. Location and heart rate are sent every 5 s.")
                        Link("Call 112", destination: URL(string: "tel:112")!)
                    }
                }
                if !bridge.status.isEmpty { Section { Text(bridge.status) } }
            }
            .navigationTitle("RakshaRide Watch")
        }
    }
}
