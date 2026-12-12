// Talking to RakshaRide: post a measured pothole to POST {base}/api/hazards (the same fields the web scan page
// sends, with mode "depth-sensor"), and write the compact JSON depth format that the scan page can import.

import CoreLocation
import Foundation
import UIKit
import simd

enum RakshaRideAPI {
    struct HazardReport: Encodable {
        let kind = "pothole"
        let lat: Double
        let lon: Double
        let widthCm: Int
        let lengthCm: Int
        let depthCm: Double
        let volumeL: Double
        let severity: String
        let mode = "depth-sensor"
        let deviceId: String
    }

    struct ReportReply: Decodable {
        struct Cluster: Decodable { let id: String; let status: String; let reporters: Int }
        let id: String?
        let cluster: Cluster?
        let error: String?
    }

    /// An anonymous random id kept on this phone, so its reports count as one reporter (the server keeps only a
    /// salted hash per hazard). Matches the server's rule: 6-64 of A-Z a-z 0-9 _ -.
    static var deviceId: String {
        let key = "raksharideDeviceId"
        if let s = UserDefaults.standard.string(forKey: key) { return s }
        let s = "ios" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        UserDefaults.standard.set(s, forKey: key)
        return s
    }

    static func report(base: String, measurement m: PotholeMeasurement, severity: String, location: CLLocationCoordinate2D) async throws -> ReportReply {
        guard var url = URL(string: base.trimmingCharacters(in: .whitespaces)) else { throw URLError(.badURL) }
        url.appendPathComponent("api/hazards")
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 20
        req.httpBody = try JSONEncoder().encode(HazardReport(lat: location.latitude, lon: location.longitude, widthCm: m.widthCm, lengthCm: m.lengthCm,
                                                             depthCm: m.maxDepthCm, volumeL: m.volumeL, severity: severity, deviceId: deviceId))
        let (data, resp) = try await URLSession.shared.data(for: req)
        let reply = try JSONDecoder().decode(ReportReply.self, from: data)
        if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw NSError(domain: "RakshaRide", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: reply.error ?? "HTTP \(http.statusCode)"])
        }
        return reply
    }

    /// Write the merged cloud as a raksharide-depth v1 "points" file (see lib/pointcloud.js parseDepthJSON).
    static func exportJSON(points: [SIMD3<Float>], origin: SIMD3<Double>, tap: SIMD3<Double>?, frames: Int,
                           output: MeasureOutput, location: CLLocationCoordinate2D?) throws -> URL {
        var raw = Data(capacity: points.count * 12)
        for p in points {
            for v in [p.x, p.y, p.z] { withUnsafeBytes(of: v.bitPattern.littleEndian) { raw.append(contentsOf: $0) } }
        }
        var obj: [String: Any] = [
            "format": "raksharide-depth", "version": 1, "kind": "points", "units": "m",
            "points": ["encoding": "float32le-base64", "data": raw.base64EncodedString()],
            "up": [0, 1, 0], "origin": [origin.x, origin.y, origin.z],
            "source": "arkit-scenedepth", "device": UIDevice.current.model, "frames": frames,
            "capturedAt": ISO8601DateFormatter().string(from: Date()),
        ]
        if let t = tap { obj["tap"] = [t.x, t.y, t.z] }
        if let l = location { obj["location"] = ["lat": l.latitude, "lon": l.longitude] }
        if let b = output.best, let mData = try? JSONEncoder().encode(b), let mObj = try? JSONSerialization.jsonObject(with: mData) {
            obj["measurement"] = mObj
        }
        let data = try JSONSerialization.data(withJSONObject: obj)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("raksharide-scan-\(Int(Date().timeIntervalSince1970)).json")
        try data.write(to: url, options: .atomic)
        return url
    }
}

/// One-shot-ish location for the report (when in use only).
final class LocationProvider: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var coordinate: CLLocationCoordinate2D?
    private let manager = CLLocationManager()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }

    func start() {
        manager.requestWhenInUseAuthorization()
        manager.startUpdatingLocation()
    }

    func stop() { manager.stopUpdatingLocation() }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let l = locations.last, l.horizontalAccuracy >= 0 { DispatchQueue.main.async { self.coordinate = l.coordinate } }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
