// ARKit side: a world-tracking session with LiDAR scene depth. On "Measure" it merges a few depth frames into one
// world-space point cloud (gravity-aligned, y up) and runs PotholeMeasure on it.
//
// API notes (Apple ARKit documentation):
//  - ARFrame.sceneDepth is an ARDepthData whose depthMap holds, per pixel, the distance in metres from the plane
//    of the camera (kCVPixelFormatType_DepthFloat32), and whose optional confidenceMap holds an ARConfidenceLevel
//    raw value per pixel (low 0, medium 1, high 2). It is filled only when .sceneDepth is in frameSemantics, which
//    needs a LiDAR device (check ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth)).
//  - ARCamera.intrinsics are for the captured image (ARCamera.imageResolution), in the sensor's landscape
//    orientation, the same orientation as the depth map; they are scaled to the depth map's size here.
//  - ARCamera.transform maps camera space (x right, y up, z towards the viewer) to world space.

import ARKit
import Combine
import simd

final class DepthCapture: NSObject, ObservableObject, ARSessionDelegate {
    let session = ARSession()

    @Published var status = "Tap the pothole on screen, then tap Measure. Stand about 1 m away with flat road around it."
    @Published var output: MeasureOutput?
    @Published var busy = false
    @Published var tapPoint: SIMD3<Float>?

    static var isSupported: Bool { ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) }

    /// Depth frames merged per measurement; the hand moves a little between them, which fills small gaps.
    var framesToMerge = 8
    /// Pixels below this confidence are dropped (the web page uses the same default, high).
    var minConfidence: ARConfidenceLevel = .high
    var maxRangeM: Float = 3.0

    // Touched only on `queue`.
    private let queue = DispatchQueue(label: "raksharide.depth", qos: .userInitiated)
    private var collecting = false
    private var merged: [SIMD3<Double>] = []
    private var frameCount = 0
    private var cameraPosition = SIMD3<Double>(0, 0, 0)
    private var tapForMeasure: SIMD3<Double>?

    /// The last merged cloud and its context, kept for the JSON export.
    private(set) var lastCloud: [SIMD3<Float>] = []
    private(set) var lastOrigin = SIMD3<Double>(0, 0, 0)
    private(set) var lastTap: SIMD3<Double>?

    override init() {
        super.init()
        session.delegate = self
        session.delegateQueue = queue
    }

    func start() {
        guard Self.isSupported else {
            status = "This device has no LiDAR scene depth. It needs a LiDAR iPhone Pro / Pro Max (12 Pro or later) or an iPad Pro with LiDAR. You can still export a PLY from a scanner app on such a device and import it on the RakshaRide scan page."
            return
        }
        let config = ARWorldTrackingConfiguration()
        config.frameSemantics = [.sceneDepth]
        config.planeDetection = [.horizontal]   // helps the tap raycast find the road
        session.run(config, options: [.resetTracking, .removeExistingAnchors])
    }

    func pause() { session.pause() }

    func measure() {
        let tap = tapPoint.map { SIMD3<Double>(Double($0.x), Double($0.y), Double($0.z)) }
        busy = true
        output = nil
        status = "Hold still… reading depth"
        queue.async {
            self.merged = []
            self.merged.reserveCapacity(400_000)
            self.frameCount = 0
            self.tapForMeasure = tap
            self.collecting = true
        }
    }

    // MARK: ARSessionDelegate (called on `queue`)

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard collecting, let depth = frame.sceneDepth else { return }
        appendPoints(frame: frame, depth: depth)   // copies what it needs; the frame is not kept
        frameCount += 1
        let n = frameCount
        DispatchQueue.main.async { self.status = "Hold still… \(n)/\(self.framesToMerge) depth frames" }
        guard frameCount >= framesToMerge else { return }
        collecting = false
        let tap = tapForMeasure, origin = cameraPosition
        let result = PotholeMeasure.measure(merged, origin: origin, up: SIMD3<Double>(0, 1, 0), tap: tap, cropRadiusM: tap == nil ? nil : 2.5)
        let cloud = merged.filter { tap == nil || simd_distance($0, tap!) <= 2.5 }.map { SIMD3<Float>(Float($0.x), Float($0.y), Float($0.z)) }
        merged = []
        DispatchQueue.main.async {
            self.lastCloud = cloud
            self.lastOrigin = origin
            self.lastTap = tap
            self.output = result
            self.busy = false
            if let e = result.error { self.status = e }
            else if let b = result.best { self.status = "Measured: \(b.widthCm) × \(b.lengthCm) cm, \(b.maxDepthCm) cm deep, \(b.volumeL) L." }
            else { self.status = "No depression deeper than 1.5 cm found here. Keep a ring of flat road around the pothole in view." }
        }
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        DispatchQueue.main.async { self.status = "AR stopped: \(error.localizedDescription)"; self.busy = false }
    }

    private func appendPoints(frame: ARFrame, depth: ARDepthData) {
        let depthMap = depth.depthMap
        guard CVPixelBufferGetPixelFormatType(depthMap) == kCVPixelFormatType_DepthFloat32 else { return }
        CVPixelBufferLockBaseAddress(depthMap, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(depthMap, .readOnly) }
        guard let dBase = CVPixelBufferGetBaseAddress(depthMap) else { return }
        let w = CVPixelBufferGetWidth(depthMap), h = CVPixelBufferGetHeight(depthMap), dRow = CVPixelBufferGetBytesPerRow(depthMap)

        var cBase: UnsafeMutableRawPointer? = nil
        var cRow = 0
        let confMap = depth.confidenceMap
        if let cm = confMap, CVPixelBufferGetPixelFormatType(cm) == kCVPixelFormatType_OneComponent8,
           CVPixelBufferGetWidth(cm) == w, CVPixelBufferGetHeight(cm) == h {
            CVPixelBufferLockBaseAddress(cm, .readOnly)
            cBase = CVPixelBufferGetBaseAddress(cm)
            cRow = CVPixelBufferGetBytesPerRow(cm)
        }
        defer { if let cm = confMap, cBase != nil { CVPixelBufferUnlockBaseAddress(cm, .readOnly) } }

        let res = frame.camera.imageResolution
        let sx = Float(w) / Float(res.width), sy = Float(h) / Float(res.height)
        let K = frame.camera.intrinsics   // column-major: K[0][0] = fx, K[1][1] = fy, K[2][0] = cx, K[2][1] = cy
        let fx = K[0][0] * sx, fy = K[1][1] * sy, cx = K[2][0] * sx, cy = K[2][1] * sy
        let T = frame.camera.transform
        let minConf = UInt8(minConfidence.rawValue)

        for v in 0..<h {
            let drow = dBase.advanced(by: v * dRow).assumingMemoryBound(to: Float32.self)
            let crow = cBase?.advanced(by: v * cRow).assumingMemoryBound(to: UInt8.self)
            for u in 0..<w {
                let d = drow[u]
                if !(d >= 0.15 && d <= maxRangeM) { continue }
                if let c = crow, c[u] < minConf { continue }
                let x = (Float(u) + 0.5 - cx) / fx * d
                let y = (Float(v) + 0.5 - cy) / fy * d
                let p = T * SIMD4<Float>(x, -y, -d, 1)   // image y runs down, camera y up; the camera looks along -z
                merged.append(SIMD3<Double>(Double(p.x), Double(p.y), Double(p.z)))
            }
        }
        cameraPosition = SIMD3<Double>(Double(T.columns.3.x), Double(T.columns.3.y), Double(T.columns.3.z))
    }
}
