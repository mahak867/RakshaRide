/*
 * Reads a phyphox (phyphox.org) "Acceleration (with g)" export so a phone's raw sensor recording can be replayed
 * through the same detector as our own ride logs. Accepts the .zip phyphox shares (Raw Data.csv + meta/) or the
 * bare Raw Data.csv. No dependencies. Only the acceleration columns and the start time are used.
 *
 * phyphox records no speed here, so the speed column stays blank: a phyphox file can show how the detector treats
 * a phone that is standing still (dropped, knocked), never how it treats a ride or a crash.
 */
const zlib = require("zlib");
const G = 9.81, MAX_BYTES = 64 * 1024 * 1024;
const FREE_FALL_G = 0.35, MIN_FALL_MS = 100, LANDING_G = 4, LANDING_MS = 500;

const isZip = buf => buf.length > 30 && buf.readUInt32LE(0) === 0x04034b50;

/** The files in a zip, as { name: Buffer }. Stored and deflated entries only, which is all phyphox writes. */
function readZip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("not a complete zip file");
  const out = {}; let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("damaged zip file");
    const method = buf.readUInt16LE(p + 10), packed = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), skip = buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nl);
    p += 46 + nl + skip;
    if (name.endsWith("/")) continue;
    if (size > MAX_BYTES) throw new Error(`${name} is too large`);
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(start, start + packed);
    if (method === 0) out[name] = raw;
    else if (method === 8) out[name] = zlib.inflateRawSync(raw, { maxOutputLength: MAX_BYTES });
  }
  return out;
}

const cells = line => line.split(/[,;\t]/).map(c => c.trim().replace(/^"|"$/g, ""));
const COLS = [/^time \(s\)$/i, /^(linear )?acceleration x \(m\/s/i, /^(linear )?acceleration y \(m\/s/i, /^(linear )?acceleration z \(m\/s/i];

/** Column positions if this line is the header of a phyphox acceleration table, else null. */
function columns(line) {
  const c = cells(line || ""), at = COLS.map(re => c.findIndex(x => re.test(x)));
  return at.every(i => i >= 0) ? { at, linear: /^linear/i.test(c[at[1]]) } : null;
}
const isPhyphoxCsv = text => !!columns(text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0]);

/** { rows: [{t ms, ax, ay, az}], started, app } from a phyphox zip or a Raw Data.csv. Throws if it is not one. */
function parse(buf) {
  let csv = null, meta = {};
  if (isZip(buf)) {
    const files = readZip(buf);
    const raw = Object.keys(files).find(n => n.endsWith(".csv") && !/(^|\/)meta\//.test(n) && isPhyphoxCsv(files[n].toString("utf8")));
    if (!raw) throw new Error("no phyphox acceleration table in this zip");
    csv = files[raw].toString("utf8");
    const text = re => { const n = Object.keys(files).find(x => re.test(x)); return n ? files[n].toString("utf8") : ""; };
    for (const l of text(/(^|\/)meta\/device\.csv$/).split(/\r?\n/)) { const c = cells(l); if (c[1]) meta[c[0]] = c[1]; }
    for (const l of text(/(^|\/)meta\/time\.csv$/).split(/\r?\n/)) { const c = cells(l); if (c[0] === "START" && +c[2]) meta.started = new Date(+c[2] * 1000).toISOString(); }
  } else csv = buf.toString("utf8");
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean), col = columns(lines[0]);
  if (!col) throw new Error("not a phyphox acceleration table");
  if (col.linear) throw new Error("this is phyphox's \"Acceleration (without g)\" export; the detector needs \"Acceleration (with g)\"");
  const rows = [];
  for (const l of lines.slice(1)) {
    const c = cells(l), [s, ax, ay, az] = col.at.map(i => c[i] === "" ? NaN : +c[i]);
    if ([s, ax, ay, az].every(Number.isFinite)) rows.push({ t: s * 1000, ax, ay, az });
  }
  if (rows.length < 2) throw new Error("no samples in the phyphox table");
  return { rows, started: meta.started || null, app: "phyphox" + (meta.version ? " " + meta.version : ""), device: (/^(iPhone|iPad)/.exec(meta.deviceModel || "") || [meta.deviceBrand || null])[0] };
}

/** Drops in a recording: free fall (|a| near zero) that ends in a hard landing. Height from the fall time, h = g t²/2. */
function findDrops(rows) {
  const drops = []; let from = null;
  for (let i = 0; i < rows.length; i++) {
    const g = Math.hypot(rows[i].ax, rows[i].ay, rows[i].az) / G;
    if (g < FREE_FALL_G) { if (from == null) from = i; continue; }
    if (from == null) continue;
    const fallMs = rows[i].t - rows[from].t, a = from; from = null;
    if (fallMs < MIN_FALL_MS) continue;
    let peakG = 0, at = i;
    for (let j = i; j < rows.length && rows[j].t - rows[i].t <= LANDING_MS; j++) { const v = Math.hypot(rows[j].ax, rows[j].ay, rows[j].az) / G; if (v > peakG) { peakG = v; at = j; } }
    if (peakG < LANDING_G || (drops.length && rows[a].t - drops[drops.length - 1].landedAt < 1000)) continue;   // a bounce belongs to the drop before it
    drops.push({ fellAt: rows[a].t, landedAt: rows[i].t, index: at, fallMs: Math.round(fallMs), peakG: +peakG.toFixed(1), heightCm: Math.round(50 * G * (fallMs / 1000) ** 2) });
  }
  return drops;
}

/** The same recording as a ride log (lib/ride-log.js format), each drop labelled at its hardest sample. */
function toRideLog(rec, header) {
  const label = new Set(findDrops(rec.rows).map(d => d.index)), n = x => x.toFixed(3), t0 = rec.rows[0].t;
  const meta = { started: rec.started, mount: "hand-drop", device: rec.device, source: rec.app, gravity: "included", speed: "not recorded" };
  return [header + Object.entries(meta).filter(([, v]) => v).map(([k, v]) => ` | ${k}=${v}`).join(""), "t_ms,ax,ay,az,speed_ms,lat,lon,event",
    ...rec.rows.map((r, i) => `${Math.round(r.t - t0)},${n(r.ax)},${n(r.ay)},${n(r.az)},,,,${label.has(i) ? "label:drop" : ""}`)].join("\n") + "\n";
}

module.exports = { isZip, readZip, isPhyphoxCsv, parse, findDrops, toRideLog };
