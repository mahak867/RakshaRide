/* Navigation-app feeds of crowd-confirmed road hazards. Pure functions on hazard views (lib/core.js view()), no I/O;
 * time is always passed in. Used by lib/core.js (Node server and the in-browser demo) for GET /api/feeds/*.
 *
 *   F.parseQuery(q)                         -> { includeSynthetic, bbox, since } or { error }
 *   F.items(views, opts)                    -> the hazards a navigation app should hear about, as plain feed items
 *   F.wazeCifs(items, opts)                 -> { incidents: [...] }  Waze CIFS JSON (for a Waze for Cities partner)
 *   F.gpx(items, opts)                      -> GPX 1.1 text: one waypoint per hazard (OsmAnd, Organic Maps, ...)
 *   F.kml(items, opts)                      -> KML 2.2 text, styled by severity (Google My Maps, Google Earth, ...)
 *   F.osmNotes(items, opts)                 -> a review queue for people who map speed breakers in OpenStreetMap
 *   F.summary(views, opts)                  -> counts for the navigation add-on page
 *
 * What goes in: a hazard that independent reporters confirmed (or that the road authority took up) and that is
 * still open: not "reported" only, not verified fixed, not rejected. A repair that is claimed but not yet verified
 * by riders stays in, marked as such: riders verify repairs, not the contractor. Computer-generated demo hazards
 * (synthetic) are left out unless asked for, and then marked DEMO in every format.
 * Sources and what each platform accepts: docs/navigation-addon.md.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRFeeds = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const DAY = 86400e3;
  const KIND_LABEL = { pothole: "Pothole", rough_patch: "Rough road", speed_breaker: "Speed breaker", open_manhole: "Open manhole", waterlogging: "Waterlogging", debris: "Debris on road" };
  const CLOSED = new Set(["verified_fixed", "rejected"]);
  const STATUS_TEXT = {
    confirmed: "confirmed, not yet taken up by the road authority", sent: "sent to the road authority", acknowledged: "acknowledged by the road authority",
    fixed_claimed: "repair claimed, not yet verified by riders", reopened: "reopened: still there after a repair",
  };
  // Waze CIFS subtypes (developers.google.com/waze/data-feed/cifs-specification). Speed breakers are left out on
  // purpose: Waze treats speed bumps as permanent road features added by map editors and partners, not incidents.
  const CIFS_SUBTYPE = {
    pothole: "HAZARD_ON_ROAD_POT_HOLE", rough_patch: "HAZARD_ON_ROAD", open_manhole: "HAZARD_ON_ROAD",
    debris: "HAZARD_ON_ROAD_OBJECT", waterlogging: "HAZARD_WEATHER_FLOOD",
  };
  const SEV_COLOR = { high: "#d7261e", medium: "#e07b00", low: "#d99a00" };   // GPX (#rrggbb)
  const KML_COLOR = { high: "ff1e26d7", medium: "ff007be0", low: "ff009ad9" }; // KML (aabbggrr), same colours
  const OSMAND_NS = "https://osmand.net/docs/technical/osmand-file-formats/osmand-gpx";

  const round = (x, k = 6) => Math.round(x * 10 ** k) / 10 ** k;
  const xml = s => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
  const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
  // Local time with offset, second precision: yyyy-MM-dd'T'HH:mm:ss+HH:mm (the CIFS time format). Default IST.
  function localTime(t, offsetMin = 330) {
    const s = new Date(t + offsetMin * 60e3).toISOString().slice(0, 19), a = Math.abs(offsetMin);
    return s + (offsetMin < 0 ? "-" : "+") + String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0");
  }
  // A point `m` metres from (lat, lon) on bearing `deg` (flat approximation; fine at this scale).
  function move(lat, lon, m, deg) {
    const r = deg * Math.PI / 180;
    return [round(lat + m * Math.cos(r) / 110574), round(lon + m * Math.sin(r) / (111320 * Math.cos(lat * Math.PI / 180)))];
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // ---- query: ?includeSynthetic=1&bbox=minLon,minLat,maxLon,maxLat&since=<ISO date or epoch ms> ----
  function parseQuery(q = {}) {
    const yes = v => v === "1" || v === "true" || v === "yes" || v === true;
    const out = { includeSynthetic: yes(q.includeSynthetic) || yes(q.synthetic), bbox: null, since: null };
    if (q.bbox != null && q.bbox !== "") {
      const b = String(q.bbox).split(",").map(Number);
      if (b.length !== 4 || !b.every(Number.isFinite) || b[0] > b[2] || b[1] > b[3] || b[1] < -90 || b[3] > 90 || b[0] < -180 || b[2] > 180)
        return { error: "bbox must be minLon,minLat,maxLon,maxLat" };
      out.bbox = b;
    }
    if (q.since != null && q.since !== "") {
      const s = String(q.since), t = /^\d{10,13}$/.test(s) ? Number(s) * (s.length === 10 ? 1000 : 1) : Date.parse(s);
      if (!Number.isFinite(t)) return { error: "since must be an ISO 8601 date or epoch milliseconds" };
      out.since = t;
    }
    return out;
  }

  // ---- which hazards, as plain items ----
  const isFeedable = v => v.status !== "reported" && !CLOSED.has(v.status) && (v.confirmedAt != null || v.sentAt != null || v.ackAt != null || v.claimAt != null);
  function toItem(v) {
    const since = v.confirmedAt ?? v.sentAt ?? v.ackAt ?? v.statusAt;
    return {
      id: v.id, kind: v.kind, label: KIND_LABEL[v.kind] || v.kind, category: v.category, severity: v.severity, lat: v.lat, lon: v.lon,
      heading: v.heading ?? null, extent: Array.isArray(v.extent) && v.extent.length >= 2 ? v.extent.map(p => [p[0], p[1]]) : null, lengthM: v.extentM ?? null,
      status: v.status, statusText: STATUS_TEXT[v.status] || v.status, statusAt: v.statusAt,
      confirmedAt: since, lastReportedAt: v.lastSeen, updatedAt: Math.max(v.lastSeen || 0, v.statusAt || 0, since || 0),
      reporters: v.reporters, road: v.road || null, flags: Object.keys(v.flags || {}).filter(k => v.flags[k]), synthetic: !!v.synthetic,
    };
  }
  function items(views, opts = {}) {
    const { includeSynthetic = false, bbox = null, since = null } = opts;
    return views.filter(v => isFeedable(v) && (includeSynthetic || !v.synthetic)
      && (!bbox || (v.lon >= bbox[0] && v.lat >= bbox[1] && v.lon <= bbox[2] && v.lat <= bbox[3])))
      .map(toItem).filter(it => since == null || it.updatedAt >= since)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));   // stable order: same data, same bytes, same ETag
  }
  const lastModified = list => list.reduce((m, it) => Math.max(m, it.updatedAt || 0), 0) || null;
  const demo = it => (it.synthetic ? "DEMO " : "");
  function describe(it) {
    const parts = [`${demo(it)}${it.label}, ${it.severity} severity.`, `Reported by ${plural(it.reporters, "independent reporter")}. Status: ${it.statusText}.`];
    if (it.lengthM) parts.push(`About ${Math.round(it.lengthM)} m of rough road.`);
    if (it.flags.includes("unmarked")) parts.push("Riders hit it hard at speed: it may be unmarked.");
    if (it.flags.includes("steep")) parts.push("Riders felt a hard jolt even when slow: it may be steep.");
    if (it.road) parts.push(`Road: ${it.road}.`);
    parts.push(`Last reported ${iso(it.lastReportedAt)}. RakshaRide hazard ${it.id}.`);
    if (it.synthetic) parts.push("Computer-generated demo data, not a real hazard.");
    return parts.join(" ");
  }

  // ---- Waze CIFS (JSON) ----
  // For a Waze for Cities partner only: Waze fetches a feed only after the partner submits its URL in the Partner Hub
  // and Waze validates it. A pothole lasts until it is fixed, so starttime is when it was confirmed and endtime is a
  // rolling 7 days ahead (whole days, so the feed bytes change at most once a day without a data change): while the
  // hazard stays in the feed its end keeps moving; if the feed stops being fetched or updated, alerts lapse.
  function wazeCifs(list, { now = Date.now(), tzOffsetMin = 330, endDays = 7 } = {}) {
    const dayStart = Math.floor((now + tzOffsetMin * 60e3) / DAY) * DAY - tzOffsetMin * 60e3, end = dayStart + (endDays + 1) * DAY - 1000;
    const incidents = [];
    for (const it of list) {
      const subtype = CIFS_SUBTYPE[it.kind];
      if (!subtype) continue;
      let pts = [[it.lat, it.lon]], direction = "BOTH_DIRECTIONS";
      if (it.extent) { pts = it.extent; if (it.heading != null) direction = "ONE_DIRECTION"; }   // the stretch, in the riders' direction
      else if (it.heading != null) { pts = [move(it.lat, it.lon, -15, it.heading), [it.lat, it.lon]]; direction = "ONE_DIRECTION"; }   // felt only in one direction
      const desc = `${demo(it)}${it.label}: ${it.severity} severity`.slice(0, 40);   // the spec recommends under 40 characters
      incidents.push({
        id: (it.synthetic ? "DEMO-" : "RR-") + it.id, type: "HAZARD", subtype, description: desc, street: it.road || "",
        direction, polyline: pts.map(p => `${round(p[0])} ${round(p[1])}`).join(" "),
        creationtime: localTime(it.confirmedAt, tzOffsetMin), updatetime: localTime(it.updatedAt, tzOffsetMin),
        starttime: localTime(it.confirmedAt, tzOffsetMin), endtime: localTime(Math.max(end, it.confirmedAt + DAY), tzOffsetMin),
      });
    }
    return { incidents };
  }

  // ---- GPX 1.1 waypoints ----
  function gpx(list, { now = Date.now(), base = "" } = {}) {
    const kinds = [...new Set(list.map(it => it.label))].sort();
    const out = ['<?xml version="1.0" encoding="UTF-8"?>',
      `<gpx version="1.1" creator="RakshaRide" xmlns="http://www.topografix.com/GPX/1/1" xmlns:osmand="${OSMAND_NS}">`,
      "<metadata>", "<name>RakshaRide road hazards</name>",
      `<desc>${xml("Crowd-confirmed road hazards that are still open (potholes, rough road, speed breakers, open manholes, waterlogging, debris). Positions are from phone GPS, about 5-10 m. Import into a navigation app and turn on its alerts for points near your route.")}</desc>`];
    if (/^https?:\/\//.test(base)) out.push(`<link href="${xml(base + "nav.html")}"><text>RakshaRide navigation add-on</text></link>`);
    out.push(`<time>${iso(lastModified(list) || now)}</time>`, "</metadata>");
    for (const it of list) {
      out.push(`<wpt lat="${round(it.lat)}" lon="${round(it.lon)}">`, `<time>${iso(it.lastReportedAt)}</time>`,
        `<name>${xml(`${demo(it)}${it.label} (${it.severity})`)}</name>`, `<desc>${xml(describe(it))}</desc>`,
        "<sym>Danger Area</sym>", `<type>${xml(it.label)}</type>`,
        `<extensions><osmand:color>${SEV_COLOR[it.severity] || SEV_COLOR.medium}</osmand:color><osmand:background>circle</osmand:background></extensions>`, "</wpt>");
    }
    if (kinds.length) out.push("<extensions><osmand:points_groups>" + kinds.map(k => `<group name="${xml(k)}" color="#d7261e" background="circle"/>`).join("") + "</osmand:points_groups></extensions>");
    out.push("</gpx>");
    return out.join("\n") + "\n";
  }

  // ---- KML 2.2 ----
  function kml(list, { now = Date.now() } = {}) {
    const ICON = "https://maps.google.com/mapfiles/kml/shapes/caution.png";
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">', "<Document>",
      "<name>RakshaRide road hazards</name>",
      `<description>${xml(`Crowd-confirmed road hazards that are still open, as of ${iso(lastModified(list) || now)}. Positions are from phone GPS, about 5-10 m.`)}</description>`];
    for (const s of ["high", "medium", "low"]) {
      out.push(`<Style id="sev-${s}"><IconStyle><color>${KML_COLOR[s]}</color><scale>${s === "high" ? 1.2 : 1}</scale><Icon><href>${ICON}</href></Icon></IconStyle>` +
        `<LineStyle><color>${KML_COLOR[s]}</color><width>${s === "high" ? 6 : 4}</width></LineStyle></Style>`);
    }
    const byKind = {};
    for (const it of list) (byKind[it.label] ||= []).push(it);
    for (const k of Object.keys(byKind).sort()) {
      out.push("<Folder>", `<name>${xml(k)}</name>`);
      for (const it of byKind[k]) {
        const data = { id: it.id, kind: it.kind, severity: it.severity, status: it.status, reporters: it.reporters, confirmed: iso(it.confirmedAt), last_reported: iso(it.lastReportedAt), synthetic: it.synthetic };
        const ext = "<ExtendedData>" + Object.entries(data).map(([n, v]) => `<Data name="${n}"><value>${xml(v)}</value></Data>`).join("") + "</ExtendedData>";
        const point = `<Point><coordinates>${round(it.lon)},${round(it.lat)},0</coordinates></Point>`;
        const geom = it.extent ? `<MultiGeometry>${point}<LineString><tessellate>1</tessellate><coordinates>${it.extent.map(p => `${round(p[1])},${round(p[0])},0`).join(" ")}</coordinates></LineString></MultiGeometry>` : point;
        out.push(`<Placemark id="${xml(it.id)}"><name>${xml(`${demo(it)}${it.label} (${it.severity})`)}</name><description>${xml(describe(it))}</description>` +
          `<styleUrl>#sev-${SEV_COLOR[it.severity] ? it.severity : "medium"}</styleUrl>${ext}${geom}</Placemark>`);
      }
      out.push("</Folder>");
    }
    out.push("</Document>", "</kml>");
    return out.join("\n") + "\n";
  }

  // ---- OpenStreetMap: a queue for people to review, never edits ----
  // OSM does not want automated edits or automated notes (wiki: Automated_Edits_code_of_conduct, Notes). So this is a
  // list for a local mapper: where riders keep feeling a speed breaker, the tag to check on the ground, and a link that
  // opens the map there; the mapper looks, then adds or fixes the node, or writes a note in their own words.
  // Potholes are not listed: OSM maps lasting features, not temporary damage.
  function osmNotes(list, { minReporters = 3, now = Date.now() } = {}) {
    const suggestions = list.filter(it => it.kind === "speed_breaker" && it.reporters >= minReporters).map(it => {
      const at = `${round(it.lat)}/${round(it.lon)}`;
      const s = {
        id: it.id, lat: it.lat, lon: it.lon, reporters: it.reporters, status: it.status, flags: it.flags, synthetic: it.synthetic,
        confirmedAt: iso(it.confirmedAt), lastReportedAt: iso(it.lastReportedAt),
        suggestedTag: "traffic_calming=hump", alternatives: ["traffic_calming=bump", "traffic_calming=table"],
        checkOnTheGround: "Is it already mapped? On the highway way, as a node: hump if it is about 2-4 m long in the direction of travel, bump if it is a short ridge of about 30 cm or less, table if it has a flat top.",
        draftNote: `${plural(it.reporters, "rider")} of the RakshaRide app felt a speed breaker here (${it.status}).` +
          (it.flags.includes("unmarked") ? " Riders hit it hard at speed, so it may lack markings or an advance sign." : "") +
          " If it is missing from the map, it could be tagged traffic_calming=hump (or bump / table after a look on the ground).",
        viewUrl: `https://www.openstreetmap.org/?mlat=${round(it.lat)}&mlon=${round(it.lon)}#map=19/${at}`,
        openNoteUrl: it.synthetic ? null : `https://www.openstreetmap.org/note/new#map=19/${at}`,
      };
      if (it.synthetic) { s.doNotSubmit = true; s.draftNote = "DEMO DATA, NOT A REAL SPEED BREAKER: do not submit. " + s.draftNote; }
      return s;
    });
    return {
      about: "Speed breakers confirmed by riders, for a person to check against OpenStreetMap. Nothing here is posted to OpenStreetMap automatically: " +
        "OSM asks that automated edits are discussed with the community first and that notes are written by people. Look at the spot, then edit or write a note yourself.",
      minReporters, generatedAt: iso(lastModified(list) || now), suggestions,
    };
  }

  // ---- counts for public/nav.html ----
  function summary(views, opts = {}) {
    const real = items(views, { ...opts, includeSynthetic: false }), all = items(views, { ...opts, includeSynthetic: true });
    const shown = opts.includeSynthetic ? all : real, byKind = {};
    for (const it of shown) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
    return {
      hazards: shown.length, real: real.length, demoExcluded: opts.includeSynthetic ? 0 : all.length - real.length, includeSynthetic: !!opts.includeSynthetic,
      byKind, waze: wazeCifs(shown, opts).incidents.length, osmSuggestions: osmNotes(shown, opts).suggestions.length,
      notInFeeds: views.filter(v => !isFeedable(v)).length, lastModified: lastModified(shown),
    };
  }

  return { parseQuery, items, wazeCifs, gpx, kml, osmNotes, summary, lastModified, localTime, CIFS_SUBTYPE, KIND_LABEL };
});
