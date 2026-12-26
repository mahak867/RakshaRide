# Fall Guard Depth (iOS, LiDAR)

A small SwiftUI + ARKit module that measures a pothole with the LiDAR depth sensor of an iPhone Pro / Pro Max
(12 Pro and later) or an iPad Pro with LiDAR, and reports it to Fall Guard.

> **Status: not compiled or run.** This code was written without access to Xcode or a LiDAR device. It follows
> Apple's documented ARKit API (below), and its measurement code is a port of `lib/pointcloud.js` as it was before
> 26 Dec 2026 (one flat road plane, no road-shape refit or ± range yet), which is tested in Node (`tests/pointcloud.test.js`, simulated scans only). Expect small compile fixes the first
> time, and check it against tape-and-ruler measurements before trusting a number.

## Why a native module

Safari on iPhone and iPad does not offer WebXR, so a web page cannot read the LiDAR depth map. ARKit can:
`ARFrame.sceneDepth` (an `ARDepthData`) gives, every frame, a depth map of distances in metres from the camera
plane (`kCVPixelFormatType_DepthFloat32`) plus a confidence map (`ARConfidenceLevel` low / medium / high), when
`.sceneDepth` is in the world-tracking configuration's `frameSemantics`. Third-party write-ups report the map at
256 × 192; the code reads the size at run time.

## What it does

1. Runs `ARWorldTrackingConfiguration` with `frameSemantics = [.sceneDepth]` (checked with
   `supportsFrameSemantics(.sceneDepth)`).
2. You tap the pothole on screen; a raycast to the road marks it (yellow dot).
3. **Measure** merges 8 depth frames: each high-confidence pixel within 3 m is back-projected with the camera
   intrinsics (scaled from `imageResolution` to the depth map) and moved into the gravity-aligned world frame with
   `camera.transform`.
4. `PotholeMeasure.measure` (pure Swift, port of `lib/pointcloud.js`): seeded RANSAC + total-least-squares road
   plane, depth below the plane, 2D grid with a median per cell, hysteresis segmentation from the measured noise,
   filling of enclosed blind spots, then width / length (rectangle along the pothole's axes), area, max depth
   (95th percentile), mean depth, volume, and a cold-mix quantity (volume × 1.1 compaction allowance × 2.4 t/m³; a
   quantity, not a price). Severity uses the same bands as the web scan (`lib/scan.js band()`).
5. **Report** posts to `POST {server}/api/hazards` with `mode: "depth-sensor"`, the sizes, `volumeL`, the phone's
   location and an anonymous device id: the same fields the web scan page sends.
6. **Export scan** writes a `fallguard-depth` v1 JSON file (`kind: "points"`, float32 little-endian base64, y-up
   world frame, sensor origin, tap point, location, and the phone's own measurement). Share it and import it on the
   Fall Guard scan page (`scan.html` → Depth sensor → Import a LiDAR scan): the page re-measures the same points
   and shows the phone's numbers next to its own, which is a direct check of the Swift port. On uneven roads
   the page can differ a little, because it also follows the road's own shape.

## Files

| File | What |
|---|---|
| `Sources/PotholeMeasure.swift` | The measurement (no ARKit; Foundation + simd). |
| `Sources/DepthCapture.swift` | ARSession, depth-frame capture and back-projection. |
| `Sources/MeasureView.swift` | SwiftUI screen, `ARSCNView` wrapper, tap-to-mark. |
| `Sources/FallGuardAPI.swift` | Report POST, JSON export, location. |
| `Sources/FallGuardDepthApp.swift` | `@main` app entry. |

## Build (Xcode)

1. Xcode → New Project → iOS App (SwiftUI, Swift), deployment target **iOS 16** (for `ShareLink` and `Grid`),
   Swift 5 language mode.
2. Delete the template's `ContentView.swift` and app file, then add the five files in `Sources/`.
3. Info.plist keys:
   - `NSCameraUsageDescription`: "Measures potholes with the camera and LiDAR."
   - `NSLocationWhenInUseUsageDescription`: "Puts the pothole report on the map."
   - To post to a Fall Guard server on your laptop over plain `http://` on the local network, add
     `NSAppTransportSecurity` → `NSAllowsLocalNetworking` = YES (and accept the local-network prompt). An `https`
     server needs nothing extra.
4. Run on a LiDAR device (the Simulator has no LiDAR). Start the server with `npm start` and enter its address,
   e.g. `http://192.168.1.10:8080/`, in the app. The GitHub Pages demo has no server, so reports from the app need
   the Node server.

## Without building the app: export from a scanner app

LiDAR scanner apps can export a point cloud or mesh as **PLY** or **OBJ** in metres; the road-defect studies cited
in `research/prior-art.md` (2.11) used Laan Labs' 3D Scanner App this way. Scan the pothole with about a metre of
flat road around it, export, and import the file on the Fall Guard scan page. The page works out whether the file
is y-up (ARKit world space) or z-up (survey convention) from the fitted road plane.
The page reads ASCII PLY, binary PLY (vertex element first) and OBJ vertices, up to 40 MB / 2 million points.
Keep the scan small (a "lidar" or "point cloud" mode, one pothole) so the road plane dominates.

## How to use it well

- Stand at the road edge, out of traffic, about 1 m from the pothole (the LiDAR's useful range is a few metres).
- Keep a ring of flat road around the pothole in view: the road plane is fitted from it.
- Water in the pothole returns little or no LiDAR signal; those pixels drop out as low confidence. Measure dry
  potholes, or treat the depth as unknown.
- A warning that the pothole "runs off the edge of the scan" means size and volume are lower bounds.

## What still needs real hardware

- Compile and run on a device; confirm the back-projection with a known object (a 30 cm ruler on the road).
- Compare width, length, depth and volume with tape, ruler and a sand or water fill on 10 to 20 real potholes.
- Check that the exported JSON re-measures to the same numbers on the web page.
