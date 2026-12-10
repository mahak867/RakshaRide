// SYNTHETIC historical crash events for the demo risk map (clusters along NH-16 and the Puri road).
// Replace with real iRAD/e-DAR exports for a pilot. Deterministic RNG so the demo is repeatable.
function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
module.exports = function seedEvents() {
  const r = rng(2027), out = [];
  const clusters = [
    { lat: 20.3005, lon: 85.8440, n: 14, name: "NH-16 Rasulgarh junction" },
    { lat: 20.4160, lon: 85.8700, n: 11, name: "NH-16 near Phulnakhara" },
    { lat: 20.0540, lon: 85.8335, n: 9,  name: "Puri road near Pipili" },
    { lat: 20.1800, lon: 85.6400, n: 6,  name: "Khordha bypass" },
    { lat: 20.3530, lon: 85.8200, n: 3,  name: "Patia" }
  ];
  for (const c of clusters) for (let i = 0; i < c.n; i++) {
    const x = r();
    out.push({ lat: c.lat + (r() - 0.5) * 0.004, lon: c.lon + (r() - 0.5) * 0.004,
      kind: x < 0.2 ? "fatal" : x < 0.6 ? "grievous" : "minor", source: "synthetic", place: c.name });
  }
  return out;
};
