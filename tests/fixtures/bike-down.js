// Hand-made traces for the crash unit's bike-down route (SYNTHETIC, seeded). Text format of lib/unit-sim.js runScenario.
// a segment: [seconds, roll angle at the end (deg), noise (g), speed (km/h)]
const MOUNT = { upright: v => v, side: ([x, y, z]) => [y, z, x], inverted: ([x, y, z]) => [x, -y, -z] };
function trace(segs, { mount = "upright", phone = true, g = 1 } = {}) {
  let s = 7, t = 0, roll = 0, nextS = 0; const out = [];
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  for (const [sec, to, noise, kmh] of segs) {
    const from = roll, n = Math.round(sec * 100);
    for (let i = 1; i <= n; i++) {
      roll = from + (to - from) * i / n; t += 10;
      if (phone && t >= nextS) { out.push(`p ${t} S,${kmh},20.29970,85.86260,${1765000000 + Math.floor(t / 1000)}`); nextS = t + 1000; }
      const r = roll * Math.PI / 180, a = MOUNT[mount]([g * Math.sin(r) + noise * rnd(), g * Math.cos(r) + noise * rnd(), noise * rnd()]);
      out.push(`a ${t} ${a.map(v => v.toFixed(4)).join(" ")} 0`);
    }
  }
  return out.join("\n") + "\n";
}
module.exports = {
  trace,
  slide: o => trace([[12, 0, 0.3, 45], [0.8, 85, 0.6, 40], [2.5, 85, 0.6, 15], [8, 85, 0.01, 0]], o),              // slides out, comes to rest on its side
  parkedTip: o => trace([[12, 0, 0.01, 0], [0.6, 80, 0.3, 0], [0.3, 80, 0.8, 0], [10, 80, 0.01, 0]], o),             // on its stand, knocked over
  pickedUp: o => trace([[12, 0, 0.3, 20], [0.8, 80, 0.4, 5], [1.5, 80, 0.3, 0], [1, 5, 0.2, 0], [10, 5, 0.01, 0]], o), // slow drop, lifted at once
  corner: o => trace([[12, 0, 0.3, 60], [1, 50, 0.3, 55], [3, 50, 0.3, 55], [1, 0, 0.3, 55], [5, 0, 0.3, 55], [6, 0, 0.01, 0]], o),
  loose: o => trace([[12, 0, 0.3, 45], [0.5, 85, 0.5, 45], [30, 85, 0.3, 45]], o),                                   // unit swings round, bike rides on
};
