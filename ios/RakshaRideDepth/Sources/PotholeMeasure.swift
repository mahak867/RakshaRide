// Pothole measurement from metric 3D points. A line-by-line port of lib/pointcloud.js measure(), so the phone and
// the web page give the same answer for the same points (same seeded RANSAC, same thresholds, same grid).
// Pure Swift + simd, no ARKit: it can be unit-tested on its own.
//
// Steps: robust road-plane fit (RANSAC, then total least squares) -> signed distance below the plane -> 2D grid in
// the plane (median per cell) -> hysteresis segmentation from the measured noise -> fill enclosed gaps -> per
// pothole: rectangle along its principal axes, area, robust max depth, mean depth, volume, cold-mix quantity.

import Foundation
import simd

public struct PotholeMeasurement: Codable {
    public var widthCm: Int
    public var lengthCm: Int
    public var areaCm2: Int
    public var maxDepthCm: Double
    public var meanDepthCm: Double
    public var volumeL: Double
    public var coldMixKg: Double
    public var coverage: Double
    public var truncated: Bool
    public var centre: [Double]
    public var distanceM: Double?
}

public struct MeasureOutput {
    public var best: PotholeMeasurement?
    public var candidates: [PotholeMeasurement] = []
    public var severity: String = "none"
    public var planeNormal = SIMD3<Double>(0, 1, 0)
    public var planeD: Double = 0
    public var planeRmsMm: Double = 0
    public var inliers: Int = 0
    public var cellCm: Double = 0
    public var noiseMm: Double = 0
    public var warnings: [String] = []
    public var error: String?
}

public enum PotholeMeasure {
    // Same constants as lib/pointcloud.js MATERIAL / LIMITS.
    public static let compaction = 1.1
    public static let coldMixTPerM3 = 2.4
    static let maxPoints = 400_000
    static let maxCells = 1_500_000

    /// mulberry32, identical to rng() in lib/pointcloud.js.
    struct RNG {
        var a: UInt32
        init(seed: UInt32) { a = seed == 0 ? 1 : seed }
        mutating func next() -> Double {
            a = a &+ 0x6d2b_79f5
            var t = a
            t = (t ^ (t >> 15)) &* (t | 1)
            t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
            return Double(t ^ (t >> 14)) / 4_294_967_296.0
        }
    }

    /// Severity bands shared with lib/scan.js band() (our bands, not an official standard).
    public static func band(maxDepthCm: Double, widthCm: Int) -> String {
        if maxDepthCm >= 7.5 || (maxDepthCm >= 5 && widthCm >= 60) { return "high" }
        if maxDepthCm >= 4 || widthCm >= 40 { return "medium" }
        return "low"
    }

    static func median(_ v: [Double]) -> Double {
        if v.isEmpty { return .nan }
        let s = v.sorted(), m = s.count / 2
        return s.count % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2
    }

    static func percentile(_ v: [Double], _ p: Double) -> Double {
        if v.isEmpty { return .nan }
        let s = v.sorted()
        let i = min(s.count - 1, max(0, Int((p * Double(s.count - 1)).rounded())))
        return s[i]
    }

    /// Smallest eigenvector of a symmetric 3x3 matrix (cyclic Jacobi), as eigSym3 in lib/pointcloud.js.
    static func smallestEigenvector(_ c: [Double]) -> SIMD3<Double> {
        var a: [[Double]] = [[c[0], c[1], c[2]], [c[1], c[3], c[4]], [c[2], c[4], c[5]]]
        var v: [[Double]] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
        for _ in 0..<50 {
            let off = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2]
            if off < 1e-30 { break }
            for (p, q) in [(0, 1), (0, 2), (1, 2)] {
                if abs(a[p][q]) < 1e-300 { continue }
                let th = (a[q][q] - a[p][p]) / (2 * a[p][q])
                let sgn: Double = th < 0 ? -1 : 1
                let t = sgn / (abs(th) + (th * th + 1).squareRoot())
                let cs = 1 / (t * t + 1).squareRoot(), sn = t * cs
                for k in 0..<3 { let akp = a[k][p], akq = a[k][q]; a[k][p] = cs * akp - sn * akq; a[k][q] = sn * akp + cs * akq }
                for k in 0..<3 { let apk = a[p][k], aqk = a[q][k]; a[p][k] = cs * apk - sn * aqk; a[q][k] = sn * apk + cs * aqk }
                for k in 0..<3 { let vkp = v[k][p], vkq = v[k][q]; v[k][p] = cs * vkp - sn * vkq; v[k][q] = sn * vkp + cs * vkq }
            }
        }
        var best = 0
        for i in 1..<3 where a[i][i] < a[best][best] { best = i }
        return simd_normalize(SIMD3<Double>(v[0][best], v[1][best], v[2][best]))
    }

    struct Plane { var n: SIMD3<Double>; var d: Double; var inliers: Int; var fraction: Double; var rms: Double }

    /// RANSAC on a seeded sample, then total least squares on the inliers (three passes).
    static func fitPlane(_ P: [SIMD3<Double>], threshold: Double = 0.01, iterations: Int = 300, seed: UInt32 = 1, sample: Int = 20000) -> Plane? {
        let n = P.count
        if n < 3 { return nil }
        var rng = RNG(seed: seed)
        var S: [Int] = []
        if n <= sample { S = Array(0..<n) } else { for _ in 0..<sample { S.append(Int(rng.next() * Double(n))) } }
        var bestN = SIMD3<Double>(0, 0, 0), bestD = 0.0, bestCount = -1, found = false
        for _ in 0..<iterations {
            let a = P[S[Int(rng.next() * Double(S.count))]], b = P[S[Int(rng.next() * Double(S.count))]], c = P[S[Int(rng.next() * Double(S.count))]]
            let cr = simd_cross(b - a, c - a)
            if simd_length(cr) < 1e-6 { continue }
            let nn = simd_normalize(cr), d = -simd_dot(nn, a)
            var cnt = 0
            for i in S where abs(simd_dot(nn, P[i]) + d) < threshold { cnt += 1 }
            if cnt > bestCount { bestCount = cnt; bestN = nn; bestD = d; found = true }
        }
        if !found { return nil }
        var pn = bestN, pd = bestD, inl = 0
        for _ in 0..<3 {
            var m = SIMD3<Double>(0, 0, 0)
            var sel: [Int] = []
            for i in 0..<n where abs(simd_dot(pn, P[i]) + pd) < threshold { sel.append(i); m += P[i] }
            inl = sel.count
            if inl < 3 { break }
            m /= Double(inl)
            var C = [Double](repeating: 0, count: 6)
            for i in sel {
                let q = P[i] - m
                C[0] += q.x * q.x; C[1] += q.x * q.y; C[2] += q.x * q.z; C[3] += q.y * q.y; C[4] += q.y * q.z; C[5] += q.z * q.z
            }
            var nn = smallestEigenvector(C)
            if simd_dot(nn, pn) < 0 { nn = -nn }
            pn = nn; pd = -simd_dot(nn, m)
        }
        var ss = 0.0, k = 0
        for p in P { let r = simd_dot(pn, p) + pd; if abs(r) < threshold { ss += r * r; k += 1 } }
        return Plane(n: pn, d: pd, inliers: inl, fraction: Double(inl) / Double(n), rms: (ss / Double(max(1, k))).squareRoot())
    }

    struct Rect { var width: Double; var length: Double }

    static func convexHull(_ pts: [SIMD2<Double>]) -> [SIMD2<Double>] {
        let p = pts.sorted { $0.x < $1.x || ($0.x == $1.x && $0.y < $1.y) }
        if p.count < 3 { return p }
        func cr(_ o: SIMD2<Double>, _ a: SIMD2<Double>, _ b: SIMD2<Double>) -> Double { (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x) }
        var lower: [SIMD2<Double>] = [], upper: [SIMD2<Double>] = []
        for q in p { while lower.count >= 2 && cr(lower[lower.count - 2], lower[lower.count - 1], q) <= 0 { lower.removeLast() }; lower.append(q) }
        for q in p.reversed() { while upper.count >= 2 && cr(upper[upper.count - 2], upper[upper.count - 1], q) <= 0 { upper.removeLast() }; upper.append(q) }
        return Array(lower.dropLast()) + Array(upper.dropLast())
    }

    static func extents(_ pts: [SIMD2<Double>], ux: Double, uy: Double, cell: Double) -> (Double, Double) {
        var a0 = Double.infinity, a1 = -Double.infinity, b0 = Double.infinity, b1 = -Double.infinity
        for h in pts { let a = h.x * ux + h.y * uy, b = -h.x * uy + h.y * ux; a0 = min(a0, a); a1 = max(a1, a); b0 = min(b0, b); b1 = max(b1, b) }
        return (a1 - a0 + cell, b1 - b0 + cell)
    }

    static func minAreaRect(_ pts: [SIMD2<Double>], cell: Double) -> Rect {
        let hull = convexHull(pts)
        if hull.count < 3 {
            let (w, h) = extents(pts, ux: 1, uy: 0, cell: cell)
            return Rect(width: min(w, h), length: max(w, h))
        }
        var best: (Double, Double, Double)? = nil
        for i in 0..<hull.count {
            let p = hull[i], q = hull[(i + 1) % hull.count], L = simd_length(q - p)
            if L < 1e-12 { continue }
            let (w, h) = extents(hull, ux: (q.x - p.x) / L, uy: (q.y - p.y) / L, cell: cell)
            if best == nil || w * h < best!.0 { best = (w * h, w, h) }
        }
        let (_, w, h) = best!
        return Rect(width: min(w, h), length: max(w, h))
    }

    /// Rectangle along the principal axes; minimum-area rectangle when the shape is nearly round.
    static func orientedRect(_ pts: [SIMD2<Double>], cell: Double) -> Rect {
        if pts.count < 3 { return minAreaRect(pts, cell: cell) }
        var m = SIMD2<Double>(0, 0)
        for p in pts { m += p }
        m /= Double(pts.count)
        var sxx = 0.0, sxy = 0.0, syy = 0.0
        for p in pts { let q = p - m; sxx += q.x * q.x; sxy += q.x * q.y; syy += q.y * q.y }
        let tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = max(0, tr * tr / 4 - det).squareRoot()
        let l1 = tr / 2 + disc, l2 = tr / 2 - disc
        if !(l1 > 0) || l2 / l1 > 0.95 { return minAreaRect(pts, cell: cell) }
        let ang = 0.5 * atan2(2 * sxy, sxx - syy)
        let (w, h) = extents(pts, ux: cos(ang), uy: sin(ang), cell: cell)
        return Rect(width: min(w, h), length: max(w, h))
    }

    /// Measure the pothole in a point cloud (metres). origin: the sensor position; up: an up vector (ARKit world: +y);
    /// tap: a point on or near the pothole to measure, else the largest by volume.
    public static func measure(_ input: [SIMD3<Double>], origin: SIMD3<Double>? = nil, up: SIMD3<Double>? = nil, tap: SIMD3<Double>? = nil,
                               minDepthCm: Double = 1.5, minAreaCm2: Double = 100, cropRadiusM: Double? = nil, seed: UInt32 = 1,
                               planeThresholdM: Double = 0.01) -> MeasureOutput {
        var out = MeasureOutput()
        var P = input
        if let r = cropRadiusM, let t = tap { P = P.filter { simd_distance_squared($0, t) <= r * r } }
        if P.count > maxPoints {
            let k = (P.count + maxPoints - 1) / maxPoints
            P = stride(from: 0, to: P.count - k + 1, by: k).map { P[$0] }
            out.warnings.append("Subsampled to \(P.count) points.")
        }
        let n = P.count
        if n < 200 { out.error = "Too few depth points to measure (need at least 200). Move closer or scan more of the road."; return out }
        guard let plane = fitPlane(P, threshold: planeThresholdM, seed: seed), plane.fraction >= 0.25 else {
            out.error = "Could not find the road surface. Keep a ring of flat road around the pothole in view."; return out
        }
        var N = plane.n, D = plane.d
        if let o = origin { if simd_dot(N, o) + D < 0 { N = -N; D = -D } }
        else if let u = up { if simd_dot(N, u) < 0 { N = -N; D = -D } }
        else if N.y < 0 { N = -N; D = -D }   // ARKit world space is y-up
        if let u = up {
            let t = acos(min(1, abs(simd_dot(N, simd_normalize(u))))) * 180 / .pi
            if t > 20 { out.warnings.append("The fitted surface is tilted \(Int(t.rounded()))° from level: is this the road?") }
        }

        var c0 = SIMD3<Double>(0, 0, 0)
        for p in P { c0 += p }
        c0 /= Double(n)
        func onPlane(_ p: SIMD3<Double>) -> SIMD3<Double> { p - (simd_dot(N, p) + D) * N }
        let C = onPlane(c0)
        var e1 = SIMD3<Double>(0, 0, 0)
        if let o = origin { let v = C - onPlane(o); if simd_length(v) > 1e-9 { e1 = simd_normalize(v) } }
        if !(simd_length(e1) > 0.5) {
            let a = abs(N.x) < 0.9 ? SIMD3<Double>(1, 0, 0) : SIMD3<Double>(0, 1, 0)
            e1 = simd_normalize(a - simd_dot(a, N) * N)
        }
        let e2 = simd_cross(N, e1)

        var U = [Double](repeating: 0, count: n), V = U, H = U
        var use = [Bool](repeating: false, count: n)
        var umin = Double.infinity, umax = -Double.infinity, vmin = Double.infinity, vmax = -Double.infinity, nUse = 0, above = 0
        for i in 0..<n {
            let q = P[i] - C, h = simd_dot(N, q)
            if h > 0.3 || h < -0.5 { continue }
            if h > 0.03 { above += 1 }
            U[i] = simd_dot(e1, q); V[i] = simd_dot(e2, q); H[i] = h; use[i] = true; nUse += 1
            umin = min(umin, U[i]); umax = max(umax, U[i]); vmin = min(vmin, V[i]); vmax = max(vmax, V[i])
        }
        if Double(above) > 0.15 * Double(nUse) { out.warnings.append("Many points sit above the fitted surface: the fit may have found the pothole floor or a raised slab, not the road.") }

        let spacing = (max(1e-6, (umax - umin) * (vmax - vmin)) / Double(max(1, nUse))).squareRoot()
        var cell = min(0.05, max(0.005, (2 * spacing * 1000).rounded() / 1000))
        while (Int(ceil((umax - umin) / cell + 1)) * Int(ceil((vmax - vmin) / cell + 1))) > maxCells { cell *= 1.25 }
        let nx = Int(ceil((umax - umin) / cell)) + 1, ny = Int(ceil((vmax - vmin) / cell)) + 1, NC = nx * ny
        func cellOf(_ u: Double, _ v: Double) -> Int {
            let ix = Int(floor((u - umin) / cell)), iy = Int(floor((v - vmin) / cell))
            return ix < 0 || iy < 0 || ix >= nx || iy >= ny ? -1 : iy * nx + ix
        }

        // Median depth below the road per cell.
        var perCell = [[Double]](repeating: [], count: NC)
        for i in 0..<n where use[i] { let k = cellOf(U[i], V[i]); if k >= 0 { perCell[k].append(-H[i]) } }
        var val = [Double](repeating: .nan, count: NC)
        for k in 0..<NC where !perCell[k].isEmpty { val[k] = median(perCell[k]) }
        perCell = []

        let nearVals = val.filter { !$0.isNaN && abs($0) < 0.02 }
        let m0 = median(nearVals)
        var sigma = 1.4826 * median(nearVals.map { abs($0 - m0) })
        if !(sigma > 0) { sigma = 0.002 }
        let hi = max(minDepthCm / 100, 4 * sigma), lo = min(hi * 0.6, max(0.004, 2 * sigma))

        let nb8 = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)]
        var label = [Int](repeating: -1, count: NC)
        var comps: [(cells: [Int], filled: [Int])] = []
        for k0 in 0..<NC {
            if label[k0] != -1 || !(val[k0] >= lo) { continue }
            let id = comps.count
            var stack = [k0], cells: [Int] = [], deep = false
            label[k0] = id
            while let k = stack.popLast() {
                cells.append(k); if val[k] >= hi { deep = true }
                let x = k % nx, y = k / nx
                for (dx, dy) in nb8 {
                    let xx = x + dx, yy = y + dy
                    if xx < 0 || yy < 0 || xx >= nx || yy >= ny { continue }
                    let j = yy * nx + xx
                    if label[j] == -1 && val[j] >= lo { label[j] = id; stack.append(j) }
                }
            }
            if !deep { for k in cells { label[k] = -2 }; cells = [] }
            comps.append((cells: cells, filled: []))
        }

        // No-data cells reachable from the border are outside the scan; enclosed gaps join the pothole that
        // owns at least 30 % of their data neighbours and take the mean of that pothole's neighbouring values.
        func empty(_ k: Int) -> Bool { val[k].isNaN }
        var outside = [Bool](repeating: false, count: NC), q: [Int] = []
        for x in 0..<nx { for y in [0, ny - 1] { let k = y * nx + x; if empty(k) && !outside[k] { outside[k] = true; q.append(k) } } }
        for y in 0..<ny { for x in [0, nx - 1] { let k = y * nx + x; if empty(k) && !outside[k] { outside[k] = true; q.append(k) } } }
        while let k = q.popLast() {
            let x = k % nx, y = k / nx
            for (dx, dy) in nb8.prefix(4) {
                let xx = x + dx, yy = y + dy
                if xx < 0 || yy < 0 || xx >= nx || yy >= ny { continue }
                let j = yy * nx + xx
                if empty(j) && !outside[j] { outside[j] = true; q.append(j) }
            }
        }
        var seen = [Bool](repeating: false, count: NC), gapVal = [Double](repeating: .nan, count: NC)
        for k0 in 0..<NC {
            if !empty(k0) || outside[k0] || seen[k0] { continue }
            var gap: [Int] = [], st = [k0], votes: [Int: Int] = [:], dataNb = 0
            seen[k0] = true
            while let k = st.popLast() {
                gap.append(k)
                let x = k % nx, y = k / nx
                for (dx, dy) in nb8 {
                    let xx = x + dx, yy = y + dy
                    if xx < 0 || yy < 0 || xx >= nx || yy >= ny { continue }
                    let j = yy * nx + xx
                    if empty(j) { if !outside[j] && !seen[j] { seen[j] = true; st.append(j) } }
                    else { dataNb += 1; if label[j] >= 0 { votes[label[j], default: 0] += 1 } }
                }
            }
            var bestL = -1, bestV = 0
            for (l, v) in votes.sorted(by: { $0.key < $1.key }) where v > bestV { bestL = l; bestV = v }
            if bestL < 0 || Double(bestV) < 0.3 * Double(dataNb) { continue }
            var todo = gap
            var pass = 0
            while pass < 200 && !todo.isEmpty {
                pass += 1
                var next: [Int] = [], upd: [(Int, Double)] = []
                for k in todo {
                    let x = k % nx, y = k / nx
                    var s = 0.0, c = 0
                    for (dx, dy) in nb8 {
                        let xx = x + dx, yy = y + dy
                        if xx < 0 || yy < 0 || xx >= nx || yy >= ny { continue }
                        let j = yy * nx + xx
                        if label[j] == bestL { let v = empty(j) ? gapVal[j] : val[j]; if !v.isNaN { s += v; c += 1 } }
                    }
                    if c > 0 { upd.append((k, s / Double(c))) } else { next.append(k) }
                }
                for (k, v) in upd { gapVal[k] = v; label[k] = bestL; comps[bestL].filled.append(k) }
                if upd.isEmpty { break }
                todo = next
            }
        }

        func touchesOutside(_ k: Int) -> Bool {
            let x = k % nx, y = k / nx
            if x == 0 || y == 0 || x == nx - 1 || y == ny - 1 { return true }
            for (dx, dy) in nb8.prefix(4) where outside[(y + dy) * nx + x + dx] { return true }
            return false
        }
        var cands: [(id: Int, m: PotholeMeasurement, uv: SIMD2<Double>)] = []
        for (id, c) in comps.enumerated() where !c.cells.isEmpty {
            let all = c.cells + c.filled, area = Double(all.count) * cell * cell
            if area * 1e4 < minAreaCm2 { continue }
            var vol = 0.0, su = 0.0, sv = 0.0, edge = 0, boundary = 0
            var pts: [SIMD2<Double>] = []
            for k in all {
                let v = empty(k) ? gapVal[k] : val[k]
                vol += max(0, v) * cell * cell
                let x = k % nx, y = k / nx
                let pu = umin + (Double(x) + 0.5) * cell, pv = vmin + (Double(y) + 0.5) * cell
                su += pu; sv += pv; pts.append(SIMD2<Double>(pu, pv))
                var isB = false
                for (dx, dy) in nb8.prefix(4) {
                    let xx = x + dx, yy = y + dy
                    if xx < 0 || yy < 0 || xx >= nx || yy >= ny || label[yy * nx + xx] != id { isB = true }
                }
                if isB { boundary += 1; if touchesOutside(k) { edge += 1 } }
            }
            let ds = c.cells.map { val[$0] }
            let rect = orientedRect(pts, cell: cell)
            let cu = su / Double(all.count), cv = sv / Double(all.count)
            let centre = C + cu * e1 + cv * e2
            let kg = vol * compaction * coldMixTPerM3 * 1000
            let r1 = { (x: Double, k: Double) -> Double in (x * k).rounded() / k }
            let m = PotholeMeasurement(
                widthCm: Int((rect.width * 100).rounded()), lengthCm: Int((rect.length * 100).rounded()), areaCm2: Int((area * 1e4).rounded()),
                maxDepthCm: r1(percentile(ds, 0.95) * 100, 10), meanDepthCm: r1(ds.reduce(0, +) / Double(ds.count) * 100, 10),
                volumeL: r1(vol * 1000, 100), coldMixKg: r1(kg, 10), coverage: r1(Double(c.cells.count) / Double(all.count), 100),
                truncated: boundary > 0 && Double(edge) / Double(boundary) > 0.05, centre: [centre.x, centre.y, centre.z],
                distanceM: origin.map { r1(simd_distance(centre, $0), 100) })
            cands.append((id: id, m: m, uv: SIMD2<Double>(cu, cv)))
        }

        var bestIdx: Int? = nil
        if let t = tap {
            let tp = t - C, tu = simd_dot(e1, tp), tv = simd_dot(e2, tp), k = cellOf(tu, tv)
            bestIdx = cands.firstIndex { k >= 0 && label[k] == $0.id }
            if bestIdx == nil {
                var bestDist = 0.3
                for (i, c) in cands.enumerated() {
                    let dist = simd_distance(c.uv, SIMD2<Double>(tu, tv))
                    if dist < bestDist { bestDist = dist; bestIdx = i }
                }
            }
            if bestIdx == nil && !cands.isEmpty { out.warnings.append("Nothing deep enough where you aimed; showing the largest depression instead.") }
        }
        if bestIdx == nil, !cands.isEmpty {
            bestIdx = cands.indices.max { cands[$0].m.volumeL < cands[$1].m.volumeL }
        }
        out.candidates = cands.map { $0.m }
        if let b = bestIdx {
            let m = cands[b].m
            out.best = m
            out.severity = band(maxDepthCm: m.maxDepthCm, widthCm: m.widthCm)
            if m.truncated { out.warnings.append("The pothole runs off the edge of the scan: size and volume are lower bounds. Step back or scan wider.") }
            if m.coverage < 0.8 { out.warnings.append("Only \(Int((m.coverage * 100).rounded()))% of the pothole had depth data; the rest is filled in from its neighbours.") }
        }
        if plane.rms > 0.006 { out.warnings.append(String(format: "The road surface is rough or noisy (%.1f mm RMS); shallow depths are uncertain.", plane.rms * 1000)) }
        out.planeNormal = N; out.planeD = D; out.planeRmsMm = plane.rms * 1000; out.inliers = plane.inliers
        out.cellCm = cell * 100; out.noiseMm = sigma * 1000
        return out
    }
}
