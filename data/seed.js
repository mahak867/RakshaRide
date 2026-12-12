// Historical risk layer = officially listed blackspots in Odisha (State Transport Authority / traffic police /
// NHAI lists reported in the press; see data/odisha-real.json for each source). The lists give no crash counts,
// so each listed spot gets a fixed "listed_blackspot" weight. Replace with iRAD/e-DAR crash records for a pilot.
const real = require("./odisha-real.json");
module.exports = function seedEvents() {
  return real.blackspots.filter(b => b.lat != null).map(b => ({ lat: b.lat, lon: b.lon, kind: "listed_blackspot", source: "official list", place: b.name, road: b.road || null }));
};
