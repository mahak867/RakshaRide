// iPhone: receives heart rate and fall events from the watch (WatchConnectivity), keeps the rolling 2-minute
// buffer, and talks to RakshaRide:
//  - fall with resolution "unresponsive" (no response and no recovery motion): SOS sent at once, with vitals
//  - fall "confirmed" (the person said they fell): a notification and a Send SOS button; nothing is sent unasked
//  - "dismissed" / "rejected": nothing is sent
//  - while an alert is open: location + latest heart rate to the tracking route every 5 s, for up to 6 h (the
//    tracking link's own lifetime) or until the link expires
// iOS requires sessionDidBecomeInactive / sessionDidDeactivate for multi-watch support (WCSession docs).

import CoreLocation
import Foundation
import UserNotifications
import WatchConnectivity

@MainActor
final class WatchBridge: NSObject, ObservableObject {
    @Published private(set) var bpm: Double?
    @Published private(set) var lastReading: Date?
    @Published private(set) var watchRiding = false
    @Published private(set) var pendingFall: (at: Date, resolution: String)?
    @Published private(set) var alert: VitalsAPI.Incident?
    @Published var status = ""

    /// Base URL of the RakshaRide server, e.g. https://example.org/ (set in the screen below).
    @Published var server = UserDefaults.standard.string(forKey: "raksharideServer") ?? "" {
        didSet { UserDefaults.standard.set(server, forKey: "raksharideServer") }
    }
    @Published var riderId = UserDefaults.standard.string(forKey: "raksharideRiderId") ?? ""

    private var buffer = VitalsBuffer()
    private let location = CLLocationManager()
    private var trackTask: Task<Void, Never>?
    private let device = "Apple Watch"

    func activate() {
        location.requestWhenInUseAuthorization()
        location.desiredAccuracy = kCLLocationAccuracyBest
        location.startUpdatingLocation()
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        guard WCSession.isSupported() else { status = "This iPhone cannot talk to a watch"; return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    // MARK: messages from the watch

    fileprivate func handle(_ m: [String: Any]) {
        switch m[WatchMessage.kind] as? String {
        case WatchMessage.heartRate:
            guard let bpm = m["bpm"] as? Double, let at = m["at"] as? Double else { return }
            let date = Date(timeIntervalSince1970: at)
            if buffer.push(bpm: bpm, at: date) { self.bpm = bpm; lastReading = date }
        case WatchMessage.rideState:
            watchRiding = (m["on"] as? Bool) ?? false
        case WatchMessage.fall:
            guard let at = m["at"] as? Double, let resolution = m["resolution"] as? String else { return }
            fall(at: Date(timeIntervalSince1970: at), resolution: resolution)
        default: break
        }
    }

    private func fall(at: Date, resolution: String) {
        buffer.markImpact(at: at)
        switch resolution {
        case "unresponsive":
            Task { await sendSOS(resolution: resolution) }
        case "confirmed":
            pendingFall = (at, resolution)
            notify("Apple Watch detected a fall", "Open RakshaRide to send an SOS to the nearest trauma hospital, or tell it you are OK.")
        default:
            status = "Fall alert \(resolution) on the watch: nothing sent"
        }
    }

    // MARK: SOS and live updates

    func sendSOS(resolution: String = "confirmed") async {
        pendingFall = nil
        guard !server.isEmpty else { status = "Set the RakshaRide server first. Call 112 if you need help."; return }
        guard let here = location.location?.coordinate else { status = "No location yet: call 112 and say where you are."; return }
        do {
            let inc = try await VitalsAPI.sendSOS(base: server, location: here, riderId: riderId.isEmpty ? nil : riderId,
                                                  resolution: resolution, vitals: buffer.snapshot(device: device))
            alert = inc
            status = "SOS sent: \(inc.hospitalName ?? "hospital") pre-alerted"
            notify("SOS sent", "\(inc.hospitalName ?? "The nearest trauma hospital") has been alerted. Call 112 as well.")
            if let token = inc.token { startTracking(token: token) }
        } catch {
            status = "SOS not delivered (\(error.localizedDescription)). Call 112."
        }
    }

    func dismissFall() { pendingFall = nil; status = "Fall dismissed: nothing sent" }

    private func startTracking(token: String) {
        trackTask?.cancel()
        let until = Date().addingTimeInterval(6 * 3600)
        trackTask = Task { [weak self] in
            while !Task.isCancelled, Date() < until {
                guard let self else { return }
                if let here = self.location.location?.coordinate {
                    // only a fresh reading (under 10 s old) goes out; otherwise the location alone
                    let fresh = self.buffer.latest.flatMap { Date().timeIntervalSince($0.date) < 10 ? $0 : nil }
                    let alive = await VitalsAPI.track(base: self.server, token: token, location: here, bpm: fresh?.bpm, at: fresh?.date, device: self.device)
                    if !alive { self.alert = nil; return }
                }
                try? await Task.sleep(nanoseconds: 5_000_000_000)
            }
        }
    }

    private func notify(_ title: String, _ body: String) {
        let c = UNMutableNotificationContent()
        c.title = title; c.body = body; c.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }
}

extension WatchBridge: WCSessionDelegate {
    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {}
    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
    nonisolated func sessionDidDeactivate(_ session: WCSession) { session.activate() }   // switched to another watch

    // Delivered on a background thread: hop to the main actor.
    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        Task { @MainActor in self.handle(message) }
    }
    nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        Task { @MainActor in self.handle(userInfo) }
    }
}
