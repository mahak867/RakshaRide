/* Assisted carry-out over Bluetooth (public/report.html, firmware hardware/crash-unit/crash-unit.ino).
 *
 * After a crash the crash unit advertises a small Bluetooth (BLE GATT) service whose one read-only characteristic
 * holds the crash record as the same compact code it sends by SMS ("GHC2|lat,lon|time|S|blood|id|CRC ..."; older GHC1 codes are still read). A passer-by
 * near the bike opens the bystander page in Chrome on Android (or desktop), taps one button, picks the unit in
 * Chrome's device chooser, and the page reads the code, shows what it says, keeps it in this browser
 * (localStorage) and uploads it to the server as an alert as soon as the phone is online.
 *
 * This is not a mesh: a web page can only connect out to a device (central role); it cannot advertise or relay
 * phone to phone. Each carry-out needs a person to tap and to be within Bluetooth range of the unit.
 * Not yet tested on hardware.
 *
 * Pure logic, no DOM and no Bluetooth calls here, so it runs in Node tests: window.RRCarryout in a page,
 * require() in Node. The page passes navigator.bluetooth, localStorage and fetch in. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./triage.js"));
  else root.RRCarryout = factory(root.GHTriage);
})(typeof self !== "undefined" ? self : this, function (T) {
  // Same UUIDs as the firmware (tests/carryout.test.js checks they match crash-unit.ino).
  const SERVICE_UUID = "6e1a0010-7c3a-4b8e-9a51-6f2d0c0ffee1";
  const RECORD_UUID = "6e1a0011-7c3a-4b8e-9a51-6f2d0c0ffee1";
  const NAME_PREFIX = "RakshaRide";
  const STORAGE_KEY = "rrCarryout";
  const MAX_KEPT = 20;            // records kept in this browser; the oldest uploaded ones go first
  const MAX_CODE = 200;           // the firmware's code is at most 160 characters

  /** Web Bluetooth is there (Chrome on Android, desktop Chrome/Edge). Not in iOS Safari or Firefox. */
  function supported(nav) {
    return !!(nav && nav.bluetooth && typeof nav.bluetooth.requestDevice === "function");
  }
  /** Options for navigator.bluetooth.requestDevice: only units that advertise the carry-out service are offered. */
  function requestOptions() {
    return { filters: [{ services: [SERVICE_UUID] }], optionalServices: [SERVICE_UUID] };
  }

  /** The characteristic value (DataView, ArrayBuffer, typed array or string) as text, at most MAX_CODE characters. */
  function textOf(value) {
    if (value == null) return "";
    if (typeof value === "string") return value.slice(0, MAX_CODE);
    let bytes;
    if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
    else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    else return "";
    let s = "";
    for (let i = 0; i < Math.min(bytes.length, MAX_CODE); i++) {
      const b = bytes[i];
      if (b === 0) break;                                           // C string end
      s += b >= 32 && b < 127 ? String.fromCharCode(b) : " ";      // the code is plain ASCII
    }
    return s.trim();
  }

  /**
   * One read from the unit -> a record to keep. `here` is this phone's own location ({ lat, lon, acc }) if known.
   * A unit that never had a GPS fix from the rider's phone sends 0,0: then this phone's location is used, and the
   * record says so (locationFrom "this_phone"). A unit that never learned the time sends 0: the read time is used.
   */
  function fromRead(value, { readAt, here } = {}) {
    const code = textOf(value);
    const rec = { code, readAt: readAt || Date.now(), status: "invalid", decoded: null, locationFrom: null, timeFrom: null };
    if (!code) { rec.why = "empty"; return rec; }                   // the unit has no crash record now
    const d = T.decodeSms(code, { allowNoFix: true });
    if (!d) { rec.why = "not_ghc1"; return rec; }
    const noFix = Math.abs(d.lat) < 1e-6 && Math.abs(d.lon) < 1e-6;
    if (noFix) {
      if (here && Number.isFinite(here.lat) && Number.isFinite(here.lon)) {
        d.lat = +(+here.lat).toFixed(5); d.lon = +(+here.lon).toFixed(5); rec.locationFrom = "this_phone";
      } else rec.locationFrom = "none";
    } else rec.locationFrom = "unit";
    if (!d.t) { d.t = rec.readAt; rec.timeFrom = "read_time"; } else rec.timeFrom = "unit";
    rec.decoded = d;
    rec.status = rec.locationFrom === "none" ? "needs_location" : "waiting";
    return rec;
  }

  /** Give a record that had no location this phone's location (when it arrives later). */
  function addLocation(rec, here) {
    if (!rec || rec.status !== "needs_location" || !here || !Number.isFinite(here.lat) || !Number.isFinite(here.lon)) return false;
    rec.decoded.lat = +(+here.lat).toFixed(5); rec.decoded.lon = +(+here.lon).toFixed(5);
    rec.locationFrom = "this_phone"; rec.status = "waiting";
    return true;
  }

  /** What the code says, for the page. Times in the phone's own clock. */
  function describe(rec) {
    const d = rec && rec.decoded;
    if (!d) return null;
    return {
      severity: d.severity, lat: d.lat, lon: d.lon, t: d.t, unit: d.riderId, blood: d.blood,
      locationFrom: rec.locationFrom, timeFrom: rec.timeFrom,
      minutesAgo: Math.max(0, Math.round((rec.readAt - d.t) / 60000)),
      map: rec.locationFrom === "none" ? null : `https://maps.google.com/?q=${d.lat.toFixed(5)},${d.lon.toFixed(5)}`,
    };
  }

  // ---------- kept in this browser ----------
  function load(storage) {
    try { const v = JSON.parse(storage && storage.getItem(STORAGE_KEY)); return Array.isArray(v) ? v.filter(r => r && typeof r.code === "string") : []; }
    catch { return []; }
  }
  function save(storage, list) {
    try { storage && storage.setItem(STORAGE_KEY, JSON.stringify(list)); return true; } catch { return false; }
  }
  /**
   * Add a read to the list. The same code read twice (two taps, or two passers-by on one phone) is one record:
   * the first read is kept. Invalid reads are not kept. Returns { list, rec, added }.
   */
  function add(list, rec) {
    list = Array.isArray(list) ? list.slice() : [];
    if (!rec || !rec.decoded) return { list, rec, added: false };
    const same = list.find(r => r.code === rec.code);
    if (same) return { list, rec: same, added: false };
    list.unshift(rec);
    while (list.length > MAX_KEPT) {
      const i = list.map(r => r.status).lastIndexOf("uploaded");
      list.splice(i >= 0 ? i : list.length - 1, 1);
    }
    return { list, rec, added: true };
  }
  const pending = list => (list || []).filter(r => r.status === "waiting" || r.status === "error");

  /** The request body for POST api/carryout. */
  function uploadBody(rec) {
    const d = rec.decoded, b = { code: rec.code, readAt: rec.readAt };
    if (rec.locationFrom === "this_phone") { b.lat = d.lat; b.lon = d.lon; b.locationFrom = "this_phone"; }
    return b;
  }

  /**
   * Upload every record that is waiting. post(path, body) -> Promise<{ status, json }>. Records stay "waiting" (or
   * "error" with the reason) if the phone is offline or the server is unreachable, so the next try sends them.
   * The server merges a record into an alert already raised for the same crash (same unit within 2 minutes):
   * then the status is "duplicate" and the record carries that alert's code.
   */
  async function flush(list, { post, online = true, now = Date.now } = {}) {
    let changed = 0;
    if (!online || typeof post !== "function") return { list, changed };
    for (const rec of pending(list)) {
      try {
        const r = await post("api/carryout", uploadBody(rec));
        if (r && (r.status === 200 || r.status === 201) && r.json) {
          rec.status = r.json.duplicate ? "duplicate" : "uploaded";
          rec.alert = { code: r.json.code || null, hospitalName: r.json.hospitalName || null, etaMin: r.json.etaMin ?? null, token: r.json.token || null };
          rec.uploadedAt = now(); delete rec.error;
        } else if (r && r.status >= 400 && r.status < 500 && r.status !== 429) {
          rec.status = "rejected"; rec.error = (r.json && r.json.error) || "HTTP " + r.status;   // the server will never take it
        } else { rec.status = "error"; rec.error = (r && r.json && r.json.error) || "HTTP " + (r && r.status); }
      } catch (e) { rec.status = "error"; rec.error = String(e && e.message || e); }
      changed++;
    }
    return { list, changed };
  }

  /**
   * Read one unit with Web Bluetooth. Needs a user gesture (a tap) in the page. bt = navigator.bluetooth.
   * Returns the characteristic value (a DataView). Disconnects afterwards so the unit is free for the next person.
   */
  async function readUnit(bt) {
    const device = await bt.requestDevice(requestOptions());
    const server = await device.gatt.connect();
    try {
      const svc = await server.getPrimaryService(SERVICE_UUID);
      const chr = await svc.getCharacteristic(RECORD_UUID);
      return { name: device.name || null, value: await chr.readValue() };
    } finally { try { device.gatt.disconnect(); } catch {} }
  }

  return { SERVICE_UUID, RECORD_UUID, NAME_PREFIX, STORAGE_KEY, MAX_KEPT, supported, requestOptions, textOf, fromRead, addLocation, describe, load, save, add, pending, uploadBody, flush, readUnit };
});
