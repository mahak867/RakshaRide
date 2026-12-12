// iPhone: talking to RakshaRide. The same two routes the web app uses:
//   POST {base}/api/incidents        an SOS, with `vitals` (VitalsSnapshot, source "healthkit")
//   POST {base}/api/track/<token>    { lat, lon, hr, t, source, device } while the alert is open
// The server validates both with lib/wearable.js (20-250 bpm, sizes capped) and keeps the per-second series for
// 24 h, like the location track.

import CoreLocation
import Foundation

enum VitalsAPI {
    struct Detector: Encodable { let source: String }
    struct SOS: Encodable {
        let lat: Double
        let lon: Double
        let t: Int64
        let severity = "serious"
        let riderId: String?
        let notes: String
        let detector: Detector
        let vitals: VitalsSnapshot?
    }
    struct TrackUpdate: Encodable {
        let lat: Double
        let lon: Double
        let hr: Int?
        let t: Int64?
        let source = "healthkit"
        let device: String?
    }
    struct Incident: Decodable { let id: String; let token: String?; let hospitalName: String?; let etaMin: Double? }
    struct SOSReply: Decodable { let incident: Incident?; let error: String? }

    private static func post<T: Encodable>(_ base: String, _ path: String, _ body: T) async throws -> (Data, Int) {
        guard var url = URL(string: base.trimmingCharacters(in: .whitespaces)) else { throw URLError(.badURL) }
        url.appendPathComponent(path)
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 20
        req.httpBody = try JSONEncoder().encode(body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        return (data, (resp as? HTTPURLResponse)?.statusCode ?? 0)
    }

    /// Send an SOS for a fall that Apple Watch detected. Returns the incident (with its tracking token).
    static func sendSOS(base: String, location: CLLocationCoordinate2D, riderId: String?, resolution: String, vitals: VitalsSnapshot?) async throws -> Incident {
        let body = SOS(lat: location.latitude, lon: location.longitude, t: Int64(Date().timeIntervalSince1970 * 1000), riderId: riderId,
                       notes: "Apple Watch fall detection (\(resolution))", detector: Detector(source: "apple-watch-fall"), vitals: vitals)
        let (data, status) = try await post(base, "api/incidents", body)
        let reply = try JSONDecoder().decode(SOSReply.self, from: data)
        guard (200..<300).contains(status), let inc = reply.incident else {
            throw NSError(domain: "RakshaRide", code: status, userInfo: [NSLocalizedDescriptionKey: reply.error ?? "HTTP \(status)"])
        }
        return inc
    }

    /// One live update. Returns false when the tracking link has expired (404): stop sending.
    static func track(base: String, token: String, location: CLLocationCoordinate2D, bpm: Double?, at: Date?, device: String?) async -> Bool {
        let body = TrackUpdate(lat: location.latitude, lon: location.longitude, hr: bpm.map { Int($0.rounded()) },
                               t: at.map { Int64($0.timeIntervalSince1970 * 1000) }, device: device)
        guard let (_, status) = try? await post(base, "api/track/\(token)", body) else { return true }   // offline: try again next time
        return status != 404
    }
}
