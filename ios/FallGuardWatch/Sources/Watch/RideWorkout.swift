// watchOS: live heart rate during a ride from an HKWorkoutSession + HKLiveWorkoutBuilder, sent to the iPhone over
// WatchConnectivity. "All workout sessions generate high-frequency heart rate samples" (HKWorkoutSession docs), and a
// running session keeps the app running in the background (WKBackgroundModes: workout-processing).
//
// There is no motorcycle activity type in HealthKit, so the session uses .other / .outdoor. The workout is
// discarded at the end (discardWorkout()): the ride is not saved to the Health app as exercise.

import Foundation
import HealthKit
import WatchConnectivity

@MainActor
final class RideWorkout: NSObject, ObservableObject {
    @Published private(set) var bpm: Double?
    @Published private(set) var lastReading: Date?
    @Published private(set) var running = false
    @Published private(set) var status = "Not riding"

    private let store = HKHealthStore()
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private let heartRate = HKQuantityType(.heartRate)

    func requestAuthorization() async throws {
        // Share: the workout type (needed to run a workout session). Read: heart rate.
        try await store.requestAuthorization(toShare: [HKObjectType.workoutType()], read: [heartRate])
    }

    func start() async {
        guard !running, HKHealthStore.isHealthDataAvailable() else { return }
        do {
            try await requestAuthorization()
            let config = HKWorkoutConfiguration()
            config.activityType = .other
            config.locationType = .outdoor
            let session = try HKWorkoutSession(healthStore: store, configuration: config)
            let builder = session.associatedWorkoutBuilder()
            builder.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: config)
            session.delegate = self
            builder.delegate = self
            self.session = session; self.builder = builder
            let now = Date()
            session.startActivity(with: now)
            try await builder.beginCollection(at: now)
            running = true; status = "Riding: heart rate on"
            Phone.send([WatchMessage.kind: WatchMessage.rideState, "on": true])
        } catch {
            status = "Could not start: \(error.localizedDescription)"
        }
    }

    func stop() async {
        guard let session, let builder else { return }
        session.end()
        do { try await builder.endCollection(at: Date()) } catch {}
        builder.discardWorkout()
        self.session = nil; self.builder = nil
        running = false; status = "Not riding"
        Phone.send([WatchMessage.kind: WatchMessage.rideState, "on": false])
    }

    fileprivate func received(bpm: Double, at date: Date) {
        self.bpm = bpm; lastReading = date
        // Live while the phone is reachable; otherwise the latest value is dropped (a later one will follow).
        Phone.send([WatchMessage.kind: WatchMessage.heartRate, "bpm": bpm, "at": date.timeIntervalSince1970], queueIfUnreachable: false)
    }
}

extension RideWorkout: HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>) {
        guard collectedTypes.contains(HKQuantityType(.heartRate)),
              let stats = workoutBuilder.statistics(for: HKQuantityType(.heartRate)),
              let q = stats.mostRecentQuantity() else { return }
        let bpm = q.doubleValue(for: HKUnit.count().unitDivided(by: .minute()))
        let at = stats.mostRecentQuantityDateInterval()?.end ?? Date()
        Task { @MainActor in self.received(bpm: bpm, at: at) }
    }

    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}
}

extension RideWorkout: HKWorkoutSessionDelegate {
    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState, from fromState: HKWorkoutSessionState, date: Date) {}

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        Task { @MainActor in self.status = "Workout session failed: \(error.localizedDescription)"; self.running = false }
    }
}

/// The watch side of WatchConnectivity.
enum Phone {
    static func activate(delegate: WCSessionDelegate) {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = delegate
        WCSession.default.activate()
    }

    /// sendMessage when the iPhone app is reachable (immediate); otherwise transferUserInfo (queued, delivered later,
    /// continues if this app is suspended) when queueIfUnreachable is true.
    static func send(_ message: [String: Any], queueIfUnreachable: Bool = true) {
        let s = WCSession.default
        guard s.activationState == .activated else { return }
        if s.isReachable {
            s.sendMessage(message, replyHandler: nil) { _ in
                if queueIfUnreachable { s.transferUserInfo(message) }
            }
        } else if queueIfUnreachable {
            s.transferUserInfo(message)
        }
    }
}
