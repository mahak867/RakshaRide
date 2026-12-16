/* SIMULATED 108 ambulance fleet: which ambulance would go to a crash, when it would leave and when it would arrive.
 * Pure functions on a fleet object, no I/O; time is always passed in. Used by lib/core.js (server and in-browser demo).
 *
 *   A.createFleet(hospitals, units?)        -> { simulated: true, units: [...] }   (units default to SIM_UNITS)
 *   A.assign(fleet, crash, { t, from })     -> the assignment record kept on the incident (also when no unit is free)
 *   A.release(fleet, unitId, t)             -> the unit is free again (a bystander report merged into another alert)
 *   A.view(fleet, t)                        -> each unit: free or busy, and until when
 *
 * EVERYTHING HERE IS SYNTHETIC. The units, their bases and the timings below are made up for the demo; they are not
 * Odisha's 108 fleet, whose real positions and status we do not have. The bases are hospitals from
 * data/hospitals.json chosen to spread the demo fleet along NH-16 and its neighbouring districts. A real deployment
 * would replace this module with the 108 operator's own computer-aided dispatch feed, never run it alongside.
 *
 * What it does with the synthetic data is the real rule: the nearest FREE unit by travel time to the crash, using a
 * road time from the OSRM matrix (lib/eta.js, base hospital -> crash) where one exists and the straight-line estimate
 * otherwise. Each record says which, so the desk never sees an estimate presented as a road time.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./triage.js"));
  else root.RRAmbulance = factory(root.GHTriage);
})(typeof self !== "undefined" ? self : this, function (T) {
  // Synthetic units: two in Bhubaneswar, one each at Khordha, Cuttack, Puri and Jajpur.
  const SIM_UNITS = [
    { unitId: "SIM-108-01", baseId: "capital-hospital-bhubaneswar" },
    { unitId: "SIM-108-02", baseId: "capital-hospital-bhubaneswar" },
    { unitId: "SIM-108-03", baseId: "dhh-khordha" },
    { unitId: "SIM-108-04", baseId: "scb-cuttack" },
    { unitId: "SIM-108-05", baseId: "dhh-puri" },
    { unitId: "SIM-108-06", baseId: "dhh-jajpur" },
  ];
  // Assumed timings for the simulation (not measured, not from the 108 operator).
  const RULES = {
    dispatchMin: 2,     // call answered to wheels rolling
    sceneMin: 10,       // time on scene: extrication, first aid, loading
    handoverMin: 15,    // at the hospital before the unit is free again
    note: "SIMULATED: demo fleet and assumed timings, not Odisha 108 data",
  };
  const isNum = v => typeof v === "number" && Number.isFinite(v);

  function createFleet(hospitals, units = SIM_UNITS) {
    const byId = new Map((hospitals || []).map(h => [h.id, h]));
    return {
      simulated: true, note: RULES.note,
      units: units.map(u => ({ ...u, base: byId.get(u.baseId) })).filter(u => u.base && isNum(u.base.lat) && isNum(u.base.lon))
        .map(u => ({ unitId: u.unitId, baseId: u.baseId, baseName: u.base.name, lat: u.base.lat, lon: u.base.lon, busyUntil: 0, incidentId: null })),
    };
  }
  const free = (u, t) => !isNum(u.busyUntil) || u.busyUntil <= t;

  /**
   * crash = { id, lat, lon, toHospitalMin? }; opts.from(base, site) -> { minutes, source } (lib/eta.js E.from) or
   * nothing, in which case the straight-line estimate is used. The unit is busy until it has reached the crash,
   * spent sceneMin there, driven to the hospital (toHospitalMin, if known) and handed over; then it is back at base.
   */
  function assign(fleet, crash, opts = {}) {
    const t = isNum(opts.t) ? opts.t : Date.now();
    const base = { simulated: true, note: RULES.note, assignedAt: t };
    if (!fleet || !Array.isArray(fleet.units) || !crash || !isNum(crash.lat) || !isNum(crash.lon)) return { ...base, unitId: null, reason: "no simulated fleet" };
    const site = { lat: crash.lat, lon: crash.lon };
    const options = fleet.units.filter(u => free(u, t)).map(u => {
      const e = (typeof opts.from === "function" && opts.from({ id: u.baseId, lat: u.lat, lon: u.lon }, site)) || null;
      const road = e && e.source === "road" && isNum(e.minutes);
      return { u, minutes: road ? e.minutes : T.etaMin(T.haversineKm(u, site)), source: road ? "road" : "estimate" };
    }).sort((a, b) => a.minutes - b.minutes || (a.u.unitId < b.u.unitId ? -1 : 1));
    if (!options.length) return { ...base, unitId: null, reason: "every unit of the simulated fleet is busy: call 108" };
    const best = options[0], u = best.u;
    const dispatchedAt = t + RULES.dispatchMin * 60e3, atSceneAt = dispatchedAt + best.minutes * 60e3;
    const toHosp = isNum(crash.toHospitalMin) ? crash.toHospitalMin : null;
    const atHospitalAt = toHosp != null ? atSceneAt + (RULES.sceneMin + toHosp) * 60e3 : null;
    u.busyUntil = (atHospitalAt ?? atSceneAt + RULES.sceneMin * 60e3) + RULES.handoverMin * 60e3;
    u.incidentId = crash.id || null;
    return { ...base, unitId: u.unitId, baseId: u.baseId, baseName: u.baseName, dispatchedAt, driveMin: best.minutes, etaSource: best.source,
      atSceneAt, atSceneMin: RULES.dispatchMin + best.minutes, atHospitalAt, freeUnits: options.length - 1 };
  }

  function release(fleet, unitId, t) {
    const u = fleet && Array.isArray(fleet.units) ? fleet.units.find(x => x.unitId === unitId) : null;
    if (!u) return false;
    u.busyUntil = t; u.incidentId = null;
    return true;
  }
  const view = (fleet, t) => (fleet && Array.isArray(fleet.units) ? fleet.units.map(u => ({ unitId: u.unitId, baseName: u.baseName, free: free(u, t), busyUntil: free(u, t) ? null : u.busyUntil, incidentId: free(u, t) ? null : u.incidentId })) : []);

  return { SIM_UNITS, RULES, createFleet, assign, release, view };
});
