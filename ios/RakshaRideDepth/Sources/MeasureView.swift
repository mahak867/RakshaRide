// The one screen: live camera (ARSCNView), tap to mark the pothole, Measure, then report or share the scan.

import ARKit
import SceneKit
import SwiftUI

struct MeasureView: View {
    @StateObject private var capture = DepthCapture()
    @StateObject private var location = LocationProvider()
    @AppStorage("raksharideBaseURL") private var baseURL = "http://192.168.1.10:8080/"
    @State private var reportMessage = ""
    @State private var exportURL: URL?
    @State private var sending = false

    var body: some View {
        ZStack(alignment: .bottom) {
            ARViewContainer(capture: capture).ignoresSafeArea()
            VStack(alignment: .leading, spacing: 10) {
                Text(capture.status).font(.callout)
                if let out = capture.output, let b = out.best {
                    Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 4) {
                        GridRow { Text("Width"); Text("\(b.widthCm) cm").bold(); Text("Length"); Text("\(b.lengthCm) cm").bold() }
                        GridRow { Text("Max depth"); Text(String(format: "%.1f cm", b.maxDepthCm)).bold(); Text("Mean"); Text(String(format: "%.1f cm", b.meanDepthCm)).bold() }
                        GridRow { Text("Volume"); Text(String(format: "%.2f L", b.volumeL)).bold(); Text("Cold mix"); Text(String(format: "%.1f kg", b.coldMixKg)).bold() }
                        GridRow { Text("Severity"); Text(out.severity).bold(); Text("Area"); Text(String(format: "%.2f m²", Double(b.areaCm2) / 1e4)).bold() }
                    }
                    .font(.footnote.monospacedDigit())
                    ForEach(out.warnings, id: \.self) { Text($0).font(.caption).foregroundStyle(.orange) }
                    Text(String(format: "Plane fit %.1f mm RMS · grid %.1f cm · cold mix = volume × 1.1 × 2.4 t/m³ (quantity, not a price)", out.planeRmsMm, out.cellCm))
                        .font(.caption2).foregroundStyle(.secondary)
                }
                HStack {
                    Button(capture.busy ? "Reading…" : "Measure") { reportMessage = ""; exportURL = nil; capture.measure() }
                        .buttonStyle(.borderedProminent).disabled(capture.busy || !DepthCapture.isSupported)
                    if let out = capture.output, out.best != nil {
                        Button(sending ? "Sending…" : "Report") { Task { await send(out) } }.buttonStyle(.bordered).disabled(sending)
                        if let url = exportURL { ShareLink(item: url) { Label("Share scan", systemImage: "square.and.arrow.up") } }
                        else { Button("Export scan") { export(out) }.buttonStyle(.bordered) }
                    }
                }
                if !reportMessage.isEmpty { Text(reportMessage).font(.caption) }
                TextField("RakshaRide server (e.g. http://192.168.1.10:8080/)", text: $baseURL)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL).font(.caption)
            }
            .padding()
            .background(.ultraThinMaterial)
        }
        .onAppear { capture.start(); location.start() }
        .onDisappear { capture.pause(); location.stop() }
    }

    private func send(_ out: MeasureOutput) async {
        guard let b = out.best else { return }
        guard let loc = location.coordinate else { reportMessage = "No location yet: allow location access and wait for a fix, then try again."; return }
        sending = true
        defer { sending = false }
        do {
            let r = try await RakshaRideAPI.report(base: baseURL, measurement: b, severity: out.severity, location: loc)
            reportMessage = "Submitted (ref \(r.id ?? "?")). Hazard \(r.cluster?.id ?? "?"): it goes to the road authority once independent reports confirm it."
        } catch {
            reportMessage = "Could not submit: \(error.localizedDescription)"
        }
    }

    private func export(_ out: MeasureOutput) {
        do {
            exportURL = try RakshaRideAPI.exportJSON(points: capture.lastCloud, origin: capture.lastOrigin, tap: capture.lastTap,
                                                     frames: capture.framesToMerge, output: out, location: location.coordinate)
        } catch {
            reportMessage = "Could not write the scan: \(error.localizedDescription)"
        }
    }
}

/// ARSCNView sharing DepthCapture's session. A tap raycasts to the road and marks the pothole to measure.
struct ARViewContainer: UIViewRepresentable {
    let capture: DepthCapture

    func makeCoordinator() -> Coordinator { Coordinator(capture: capture) }

    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView(frame: .zero)
        view.session = capture.session
        view.automaticallyUpdatesLighting = true
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped(_:)))
        view.addGestureRecognizer(tap)
        context.coordinator.view = view
        return view
    }

    func updateUIView(_ uiView: ARSCNView, context: Context) {}

    final class Coordinator: NSObject {
        let capture: DepthCapture
        weak var view: ARSCNView?
        private var marker: SCNNode?

        init(capture: DepthCapture) { self.capture = capture }

        @objc func tapped(_ g: UITapGestureRecognizer) {
            guard let view = view else { return }
            let pt = g.location(in: view)
            guard let query = view.raycastQuery(from: pt, allowing: .estimatedPlane, alignment: .any),
                  let hit = view.session.raycast(query).first else {
                capture.status = "Could not find the road there; move the phone a little and tap again."
                return
            }
            let c = hit.worldTransform.columns.3
            capture.tapPoint = SIMD3<Float>(c.x, c.y, c.z)
            marker?.removeFromParentNode()
            let s = SCNSphere(radius: 0.015)
            s.firstMaterial?.diffuse.contents = UIColor.systemYellow
            let node = SCNNode(geometry: s)
            node.simdPosition = SIMD3<Float>(c.x, c.y, c.z)
            view.scene.rootNode.addChildNode(node)
            marker = node
            capture.status = "Marked. Keep the pothole and some road around it in view, then tap Measure."
        }
    }
}
