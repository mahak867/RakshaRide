// Rolling heart-rate buffer and the SOS `vitals` snapshot: a port of lib/wearable.js (Vitals.snapshot), so the
// server validates the watch's data with the same RRWearable.clean() as the web app's. Add this file to both the
// watchOS and the iOS target. Foundation only.
//
// Wire format (JSON, see lib/wearable.js):
//   { v: 1, source: "healthkit", device, t, hrNow, hrAt, hrMin, hrMax, hrMean, impactAt, preImpactHr, postImpactHr,
//     trend, contact, samples: [[dtSec, bpm], ...] }   times in epoch milliseconds, dtSec from -120 to 0

import Foundation

struct VitalsSnapshot: Codable {
    var v = 1
    var source = "healthkit"
    var device: String?
    var t: Int64
    var hrNow: Int?
    var hrAt: Int64?
    var hrMin: Int?
    var hrMax: Int?
    var hrMean: Int?
    var impactAt: Int64?
    var preImpactHr: Int?
    var postImpactHr: Int?
    var trend: String?
    var contact: Bool?            // HealthKit does not report skin contact: always nil from the watch
    var samples: [[Int]]
}

struct VitalsBuffer {
    // Same numbers as lib/wearable.js RULES
    static let bpmRange = 20.0...250.0
    static let window: TimeInterval = 120, stats: TimeInterval = 60, pre: TimeInterval = 30, post: TimeInterval = 60
    static let trendSpan: TimeInterval = 15, trendBpm = 10.0, maxSamples = 120

    private(set) var samples: [(date: Date, bpm: Double)] = []
    private(set) var impactAt: Date?

    /// One reading. Values outside 20-250 bpm are not kept (the server would refuse them).
    @discardableResult
    mutating func push(bpm: Double, at date: Date) -> Bool {
        guard Self.bpmRange.contains(bpm) else { return false }
        if let last = samples.last, date < last.date { return false }   // keep it in time order
        samples.append((date, bpm))
        samples.removeAll { $0.date <= date.addingTimeInterval(-Self.window) }
        return true
    }

    mutating func markImpact(at date: Date = Date()) { impactAt = date }

    var latest: (date: Date, bpm: Double)? { samples.last }

    private func values(after a: Date, upTo b: Date) -> [Double] {   // (a, b]
        samples.filter { $0.date > a && $0.date <= b }.map(\.bpm)
    }
    private static func mean(_ xs: [Double]) -> Int? { xs.isEmpty ? nil : Int((xs.reduce(0, +) / Double(xs.count)).rounded()) }
    private static func ms(_ d: Date) -> Int64 { Int64((d.timeIntervalSince1970 * 1000).rounded()) }

    func snapshot(device: String?, now: Date = Date()) -> VitalsSnapshot? {
        guard let last = samples.last, now.timeIntervalSince(last.date) <= Self.window else { return nil }
        let recent = values(after: now.addingTimeInterval(-Self.stats), upTo: now)
        var pre: [Double] = [], post: [Double] = []
        if let imp = impactAt {
            pre = values(after: imp.addingTimeInterval(-Self.pre), upTo: imp.addingTimeInterval(-0.001))
            post = values(after: imp, upTo: min(now, imp.addingTimeInterval(Self.post)))
        }
        var trend: String?
        let a = values(after: now.addingTimeInterval(-2 * Self.trendSpan), upTo: now.addingTimeInterval(-Self.trendSpan))
        let b = values(after: now.addingTimeInterval(-Self.trendSpan), upTo: now)
        if a.count >= 3, b.count >= 3 {
            let d = b.reduce(0, +) / Double(b.count) - a.reduce(0, +) / Double(a.count)
            trend = d >= Self.trendBpm ? "rising" : d <= -Self.trendBpm ? "falling" : "steady"
        }
        // one sample per second (the newest of each second), newest last
        var bySecond: [Int: Int] = [:]
        for s in samples where s.date <= now { bySecond[Int((s.date.timeIntervalSince(now)).rounded())] = Int(s.bpm.rounded()) }
        let rows = bySecond.keys.sorted().suffix(Self.maxSamples).map { [$0, bySecond[$0]!] }
        return VitalsSnapshot(device: device.map { String($0.prefix(40)) }, t: Self.ms(now),
                              hrNow: Int(last.bpm.rounded()), hrAt: Self.ms(last.date),
                              hrMin: recent.min().map { Int($0.rounded()) }, hrMax: recent.max().map { Int($0.rounded()) }, hrMean: Self.mean(recent),
                              impactAt: impactAt.map(Self.ms), preImpactHr: Self.mean(pre), postImpactHr: Self.mean(post),
                              trend: trend, contact: nil, samples: Array(rows))
    }
}

/// Messages between the watch and the iPhone (WatchConnectivity dictionaries: property-list types only).
enum WatchMessage {
    static let kind = "kind"
    static let heartRate = "hr"          // ["kind": "hr", "bpm": Double, "at": Double (epoch s)]
    static let fall = "fall"             // ["kind": "fall", "at": Double, "resolution": String]
    static let rideState = "ride"        // ["kind": "ride", "on": Bool]
}
