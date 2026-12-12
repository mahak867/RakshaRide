# Navigation add-on: RakshaRide hazards in navigation apps

RakshaRide is not a navigation app, and riders in India mostly navigate with Google Maps. So the useful question is
how a pothole that RakshaRide riders confirmed can reach the app a rider already uses. The answer differs by app:
some take a file today, Waze takes a feed only from approved partners, and Google Maps takes nothing from third
parties. This page records what each platform accepts, with the sources we read, and what RakshaRide builds for it.

Code: `lib/feeds.js` (pure functions), routes in `lib/core.js`, page `public/nav.html`, tests `tests/feeds.test.js`.
Sources checked on 2026-12-12 unless a date is given.

## What goes into the feeds

Only hazards that are **confirmed and still open**:

- in: confirmed by independent reporters (the existing crowd rule), or taken up by the road authority (sent,
  acknowledged), or reopened; a repair that is claimed but not yet verified by riders stays in, labelled
  "repair claimed, not yet verified by riders";
- out: single unconfirmed reports, hazards verified fixed by riders, rejected ones;
- computer-generated demo hazards (`synthetic`) are out unless `includeSynthetic=1` is asked for; then every format
  marks them (`DEMO-` ids in Waze, `DEMO` in names and descriptions, `synthetic=true` in KML, `doNotSubmit` and no
  note link in the OpenStreetMap list).

Each item carries the id, kind, severity, position, the direction of travel when the bumps felt there agree (two or
more within 45 degrees), when it was confirmed and last reported, the number of independent reporters, the status,
and, for a rough stretch felt by a phone or crash unit, the stretch as a line (its start and end from
`lib/bump.js`).

| Route | Format | Who can use it today |
|---|---|---|
| `GET /api/feeds/hazards.gpx` | GPX 1.1 waypoints, OsmAnd colour extensions | Anyone: OsmAnd, Organic Maps, most GPS apps |
| `GET /api/feeds/hazards.kml` | KML 2.2, styled by severity, folders by kind | Anyone: Google My Maps, Google Earth, Organic Maps, OsmAnd |
| `GET /api/feeds/waze-cifs.json` | Waze CIFS JSON | A Waze for Cities partner, after Waze approves the feed |
| `GET /api/feeds/osm-notes.json` | JSON review list | A person who maps in OpenStreetMap |
| `GET /api/feeds` | JSON counts | `public/nav.html` |

Options on every route: `bbox=minLon,minLat,maxLon,maxLat`, `since=<ISO 8601 date or epoch ms>` (hazards that changed
since then), `includeSynthetic=1`. The files carry `ETag` and `Last-Modified`; the Node server answers a repeat
request with `304 Not Modified`. Reads are limited to 120 per client per 10 minutes, like the other routes' limits.
On the GitHub Pages demo the same code runs in the browser and the download buttons build the files there.

## Waze

**What Waze accepts.** Waze reads partner feeds in its Closure and Incident Feed Specification (CIFS), as XML or
JSON ([CIFS specification](https://developers.google.com/waze/data-feed/cifs-specification);
[incident information](https://developers.google.com/waze/data-feed/incident-information)).

- Types: `ROAD_CLOSED`, `ACCIDENT`, `HAZARD`, `POLICE`, `CHIT_CHAT`, `JAM`. Every type except `ROAD_CLOSED` shows on
  the map and alerts nearby drivers but does not change routing.
- `HAZARD` subtypes include `HAZARD_ON_ROAD_POT_HOLE`, `HAZARD_ON_ROAD_OBJECT`, `HAZARD_ON_ROAD` and
  `HAZARD_WEATHER_FLOOD`.
- Required: `id` (unique and stable), `type`, `polyline` (space-separated `lat lon` pairs, in the direction of
  traffic), `street`, and `starttime` (may be left out for non-closures). Requested: `subtype`, `direction`
  (`BOTH_DIRECTIONS` / `ONE_DIRECTION`, required with a single coordinate), `endtime` (defaults to 14 days after the
  start), `description` (under 40 characters recommended). Times are `yyyy-MM-dd'T'HH:mm:ss+HH:mm`, local time.
- The JSON root is `{ "incidents": [ ... ] }`.

**Who can submit.** Waze for Cities is for government agencies and private road operators; Waze reviews each
application before the Partner Hub opens ([Apply for Waze for Cities](https://support.google.com/waze/partners/answer/10453062?hl=en);
[the program](https://support.google.com/waze/partners/answer/10618477)). The feed URL is given in the Partner Hub,
Waze validates the feed and emails about problems, and once approved it fetches the feed "every few minutes"
([overview](https://developers.google.com/waze/data-feed/overview);
[feed setup](https://developers.google.com/waze/data-feed/feed-setup)). **RakshaRide cannot send hazards to Waze
itself**; a city, a state PWD or NHAI unit, or a road operator would. Waymo shares pothole data with cities through
Waze for Cities in the same way (research/prior-art.md, section 2.7).

**What we build.** `waze-cifs.json`, one `HAZARD` incident per hazard:

| RakshaRide kind | CIFS subtype |
|---|---|
| pothole | `HAZARD_ON_ROAD_POT_HOLE` |
| rough patch | `HAZARD_ON_ROAD` (description "Rough road") |
| open manhole | `HAZARD_ON_ROAD` (description "Open manhole"; there is no manhole subtype) |
| debris | `HAZARD_ON_ROAD_OBJECT` |
| waterlogging | `HAZARD_WEATHER_FLOOD` |
| speed breaker | not sent |

- Speed breakers are left out: in Waze, speed bumps are permanent "road features" that "are added to the map based on
  reports from our partners and map editors", not incidents
  ([road feature alerts](https://support.google.com/waze/answer/14964557?hl=en)).
- `polyline`: the point; a two-point line ending at the hazard when riders felt it in one direction only
  (`ONE_DIRECTION`); the stretch for a rough patch. A single point is `BOTH_DIRECTIONS`, as the spec requires.
- `street`: the road name entered on the road desk; empty until someone enters it. **Fill road names before
  submitting**: the spec requires a street.
- `starttime`/`creationtime`: when the hazard was confirmed; `updatetime`: its last change; `endtime`: the end of the
  day 7 days ahead, in IST. While a hazard stays in the feed its end keeps moving; if the feed stops being fetched or
  updated, the alerts lapse rather than lingering. We could not find in the Waze pages whether an incident that drops
  out of the feed ends at once, so the end time is the safety net.
- Times are IST (`+05:30`), second precision. Description: "Pothole: high severity" (always under 40 characters).

**How a city would submit it.**

1. Apply to Waze for Cities and draw the area you manage; wait for approval.
2. Run a RakshaRide server you control (this repository, `npm start`) over HTTPS, reachable from abroad (Waze asks
   that feeds are not blocked by country or IP).
3. On the road desk, enter road names for open hazards.
4. In the Partner Hub, submit `https://<your server>/api/feeds/waze-cifs.json`. Never add `includeSynthetic=1`.
5. Watch for Waze's validation email; Waze also asks partners to tell it before changing the feed's structure or URL.

Not built: the XML form of CIFS (Waze validates XML against `cifsv2.xsd`; JSON is also accepted, per the overview).

## Google Maps

- Drivers can report incidents inside the Google Maps app (crashes, speed traps, slowdowns, and since 2019
  construction, lane closures, disabled vehicles and objects on the road), but potholes are not among the types in
  Google's announcement ([Google blog, 2019-10-17](https://blog.google/products/maps/new-ways-report-driving-incidents-google-maps/)).
- We found no Google Maps Platform API that accepts hazards or incidents from outside; its routing and roads products
  read data, they do not take reports. This is a negative finding from what we searched, not a statement from Google.
- So: **not possible for a third party today.** Getting RakshaRide hazards into Google Maps itself would need a
  partnership with Google. Waze, which Google owns, is the route that exists (above).
- What works: Google **My Maps** imports KML, KMZ, GPX, CSV and XLSX (KML up to 5 MB, at most 2,000 rows) as a layer
  ([My Maps help](https://support.google.com/mymaps/answer/3024836?hl=en)), and Google Earth imports KML
  ([Google Earth](https://developers.google.com/maps/documentation/earth/import-data)). That is a map to look at and
  share, not an alert while driving.

## OpenStreetMap-based apps

**OsmAnd.** Its voice prompts include **User points**: "voice prompts for the pre-set and added Waypoints, Favorites or
POIs", announced about 60 s before you reach them (one at a time) and when passing (up to three)
([voice prompts](https://osmand.net/docs/user/navigation/guidance/voice-navigation)). Favourites near the route are
listed under "Show along the route" and announced as you approach them
([map during navigation](https://builder.osmand.net/docs/user/navigation/guidance/map-during-navigation)). OsmAnd
reads GPX, and imports KML/KMZ by converting them to GPX
([import/export](https://docs.osmand.net/docs/user/personal/import-export)); our GPX uses its documented waypoint
extensions (`osmand:color`, `osmand:background`, `type` groups)
([OsmAnd GPX](https://www.osmand.net/docs/technical/osmand-file-formats/osmand-gpx)).
**Not verified:** we have not imported the file on a phone, and OsmAnd's pages do not say whether waypoints of an
imported file that is only shown on the map are announced, or only favourites and the waypoints of a followed track.
Importing the points as favourites is the documented path to announcements.

**Organic Maps.** Imports KML, KMZ, KMB, GPX and GeoJSON as bookmarks and tracks (Android: open the file with Organic
Maps; iOS: Share → Import with Organic Maps)
([FAQ](https://organicmaps.app/faq/bookmarks/how-to-import/)). Its help says nothing about alerts for bookmarks, so we
describe it as display only. Maps.me: not checked.

**OpenStreetMap itself.** Potholes are temporary and do not belong in OSM; the `hazard=*` key is for "permanent or
recurring" signed hazards ([Key:hazard](https://wiki.openstreetmap.org/wiki/Key:hazard)). Speed breakers do belong:
`traffic_calming=bump` is "a short bump ... of about 30 cm or shorter", `hump` is longer, "usually 2-4 meters", and
`table` has a flat top ([bump](https://wiki.openstreetmap.org/wiki/Tag:traffic_calming%3Dbump);
[hump](https://wiki.openstreetmap.org/wiki/Tag:traffic_calming%3Dhump);
[key](https://wiki.openstreetmap.org/Key:traffic_calming)). Long-lasting bad surfaces can be described with
`surface` and `smoothness`, but that needs a person's judgement and is not in the review list.

OSM does not accept automated changes without discussion: "If you plan to make any automated edit, you should document
and discuss your plans beforehand", and imports follow the Import Guidelines
([Automated Edits code of conduct](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct)). Notes are
for people: "Don't create automated notes. Notes should be a human-to-human communication"
([Notes](https://wiki.openstreetmap.org/wiki/Notes)).

**What we build.** `osm-notes.json` is a review list, not edits and not notes: each speed breaker felt by 3 or more
independent riders, the tag to check on the ground (`traffic_calming=hump`, or `bump` / `table`), a draft sentence a
mapper can reword, a link to the map at that spot and a link that opens OpenStreetMap's new-note form there
(`https://www.openstreetmap.org/note/new#map=19/<lat>/<lon>`; this URL form is used on the OSM forum but is not
documented on the wiki, and it does not pre-fill text). Nothing is posted automatically. Demo hazards get no note link.
A speed breaker mapped in OSM reaches every app built on OSM data, which is why this list exists.

## Open formats

- **GeoJSON**: the existing work-order layer, `GET /api/export/hazards.geojson` (all statuses, for a city's GIS).
- **GPX** and **KML**: above.
- **Open511 / DATEX II**: not built. Waze lists DATEX II as "partially supported" for partner feeds (overview, above),
  but we did not find an Indian state traffic centre that publishes or ingests either, and did not look further.

## Riding with a navigation app open

The rider app speaks its own warnings (`public/index.html`, `warnAhead`): with "voice warning before confirmed road
hazards" on and the rider above 15 km/h, it announces a confirmed pothole, speed breaker or rough stretch about 8 s
ahead (60-250 m) within 35 degrees of the direction of travel, once per hazard. It works only while the RakshaRide page
is on screen: a hidden page gets no motion readings, and location updates stop or slow down
([native ride mode](native-ride-mode.md)). Android split-screen keeps both apps on screen but is untested. While another
app navigates, the dependable path is to put the hazards into that app (OsmAnd GPX) or into Waze through a road
authority.

## What we could not verify

- GPX and KML were checked for well-formedness and escaping in the tests and with a second XML parser, not against the
  GPX 1.1 / KML 2.2 schemas (the GPX schema's host was not reachable from our build machine).
- No file has been imported on a phone yet (OsmAnd, Organic Maps) or into My Maps.
- The Waze feed has not been validated by Waze: that needs a partner account.
- Whether Waze ends an incident as soon as it leaves the feed.
