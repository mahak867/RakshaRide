// RakshaRide V2V over ESP-NOW, with no hardware dependencies: the beacon, the sender's own flags (Motion), the
// de-duplication and one-hop relay (Relay), the unit's own position from the phone (Own), and the pre-crash approach
// logic (Tracker, a port of lib/approach.js create()).
// lib/v2v.js and lib/approach.js are the JavaScript side; tests/v2v.test.js checks that both print exactly the same on
// the same input (hardware/test/v2v_replay.cpp). Keep them in step. All thresholds were set on SIMULATED passes, and
// none of this has run on a board.
//
// Beacon v2, 27 bytes, little-endian (see lib/v2v.js):
//   0 'R' | 1 version 2 | 2-5 id | 6-9 lat*1e7 | 10-13 lon*1e7 | 14-15 km/h*10 | 16-17 heading*10 | 18 kind T|C|B|A |
//   19 flags (1 hard braking, 2 indicator left, 4 indicator right, 8 parked) | 20 decel m/s^2*10 | 21 lean deg |
//   22 hop | 23-24 sequence | 25-26 CRC-16/CCITT-FALSE of bytes 0-24
// Unit -> phone: "A,<dir>,<level>,<tenths of s>,<kind>[,<why b|i|p>]" (the same line as lib/approach.js message()).
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace v2v {

static const int LEN = 27;
static const double PI_ = 3.14159265358979323846, R_EARTH = 6371000.0, G0 = 9.80665;
inline double rad(double d) { return d * PI_ / 180; }
inline double rnd(double x) { return floor(x + 0.5); }
inline double clampd(double x, double lo, double hi) { return x < lo ? lo : x > hi ? hi : x; }
inline bool validKind(char k) { return k == 'T' || k == 'C' || k == 'B' || k == 'A'; }

inline uint16_t crc16(const uint8_t* b, int n) {   // CRC-16/CCITT-FALSE
  uint16_t c = 0xFFFF;
  for (int i = 0; i < n; i++) {
    c ^= (uint16_t)(b[i] << 8);
    for (int k = 0; k < 8; k++) c = (c & 0x8000) ? (uint16_t)((c << 1) ^ 0x1021) : (uint16_t)(c << 1);
  }
  return c;
}

struct Packet { uint8_t d[LEN]; uint32_t at; };   // a received beacon and its arrival time (ms), queued for loop()
struct Info {   // a decoded beacon
  uint32_t id = 0; double lat = 0, lon = 0, kmh = 0, hdg = 0; char kind = 'C';
  bool brake = false, parked = false; char ind = 0;   // 'L', 'R' or 0
  double decel = 0, lean = 0; int hop = 0; uint16_t seq = 0;
};
inline void put16(uint8_t* p, uint32_t v) { p[0] = v & 0xFF; p[1] = (v >> 8) & 0xFF; }
inline void put32(uint8_t* p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = (v >> (8 * i)) & 0xFF; }
inline uint32_t get16(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8); }
inline uint32_t get32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
inline uint8_t flagsOf(const Info& b) { return (b.brake ? 1 : 0) | (b.ind == 'L' ? 2 : 0) | (b.ind == 'R' ? 4 : 0) | (b.parked ? 8 : 0); }

inline void encode(const Info& b, uint8_t* u) {
  double h = fmod(b.hdg, 360.0); if (h < 0) h += 360;
  u[0] = 0x52; u[1] = 2; put32(u + 2, b.id);
  put32(u + 6, (uint32_t)(int32_t)clampd(rnd(b.lat * 1e7), -900000000.0, 900000000.0));
  put32(u + 10, (uint32_t)(int32_t)clampd(rnd(b.lon * 1e7), -1800000000.0, 1800000000.0));
  put16(u + 14, (uint32_t)clampd(rnd(b.kmh * 10), 0, 65535)); put16(u + 16, (uint32_t)rnd(h * 10) % 3600);
  u[18] = (uint8_t)(validKind(b.kind) ? b.kind : 'C');
  u[19] = flagsOf(b);
  u[20] = (uint8_t)clampd(rnd(b.decel * 10), 0, 255); u[21] = (uint8_t)(int8_t)clampd(rnd(b.lean), -127, 127);
  u[22] = (uint8_t)(b.hop < 0 ? 0 : b.hop > 255 ? 255 : b.hop); put16(u + 23, b.seq);
  put16(u + 25, crc16(u, 25));
}
inline bool decode(const uint8_t* u, int n, Info& b) {
  if (n != LEN || u[0] != 0x52 || u[1] != 2) return false;
  if (get16(u + 25) != crc16(u, 25)) return false;
  b.id = get32(u + 2); b.lat = (int32_t)get32(u + 6) / 1e7; b.lon = (int32_t)get32(u + 10) / 1e7;
  b.kmh = get16(u + 14) / 10.0; b.hdg = get16(u + 16) / 10.0; b.kind = validKind((char)u[18]) ? (char)u[18] : 'C';
  uint8_t f = u[19]; b.brake = f & 1; b.ind = (f & 2) ? 'L' : (f & 4) ? 'R' : 0; b.parked = f & 8;
  b.decel = u[20] / 10.0; b.lean = (int8_t)u[21]; b.hop = u[22]; b.seq = (uint16_t)get16(u + 23);
  return true;
}
// local metres (x east, y north) from an origin; fine within a few km
inline void toLocal(double lat0, double lon0, double lat, double lon, double& x, double& y) {
  x = (lon - lon0) * (PI_ / 180) * R_EARTH * cos(lat0 * (PI_ / 180)); y = (lat - lat0) * (PI_ / 180) * R_EARTH;
}

// ---------------- the sender's own flags (MPU6050 at 100 Hz + the phone's speed) ----------------
struct MotionConfig {
  int fwdAxis = 0; double fwdSign = 1, rollSign = 1, gravTauS = 3, dynG = 0.15, decelAlpha = 0.2, brakeOnG = 0.4, brakeOnMs = 300,
  brakeOffG = 0.25, brakeOffMs = 500, brakeMinKmh = 5, biasTauS = 30, biasMaxDps = 5, leanLeakS = 4, leanIndDeg = 8, leanOffDeg = 4,
  leanIndMs = 500, leanMinKmh = 15, parkedKmh = 1, parkedMs = 60000;
};
class Motion {
 public:
  MotionConfig c; bool has = false; uint32_t last = 0; double grav[3] = {0, 0, 1}, dlp = 0, onMs = 0, offMs = 0; bool brake = false;
  double bias = 0, lean = 0, sideMs = 0; int side = 0; char leanInd = 0, wired = 0; bool wiredOn = false; double stillMs = 0; bool parked = false;
  void setIndicator(char ind) { wiredOn = true; wired = ind; }   // a wired indicator, when fitted, replaces the lean
  char ind() const { return wiredOn ? wired : leanInd; }
  double decel() const { return brake ? (dlp > 0 ? dlp : 0) * G0 : 0; }
  void step(uint32_t now, double ax, double ay, double az, double gx, double gy, double gz, double kmh) {
    double a[3] = {ax, ay, az}, g[3] = {gx, gy, gz};
    if (!has) { has = true; last = now; grav[0] = ax; grav[1] = ay; grav[2] = az; return; }
    double dt = (double)(int32_t)(now - last) / 1000; last = now;
    if (dt < 0) dt = 0;
    if (dt > 0.1) dt = 0.1;
    double dx = a[0] - grav[0], dy = a[1] - grav[1], dz = a[2] - grav[2];
    if (sqrt(dx * dx + dy * dy + dz * dz) < c.dynG) { double k = dt / c.gravTauS; for (int i = 0; i < 3; i++) grav[i] += k * (a[i] - grav[i]); }
    double decelG = -(a[c.fwdAxis] - grav[c.fwdAxis]) * c.fwdSign;
    dlp += c.decelAlpha * (decelG - dlp);
    double ms = dt * 1000;
    if (!brake) {
      onMs = dlp >= c.brakeOnG && (kmh < 0 || kmh >= c.brakeMinKmh) ? onMs + ms : 0;
      if (onMs >= c.brakeOnMs) { brake = true; offMs = 0; }
    } else {
      offMs = dlp < c.brakeOffG ? offMs + ms : 0;
      if (offMs >= c.brakeOffMs) { brake = false; onMs = 0; }
    }
    double w = g[c.fwdAxis] * c.rollSign;   // roll rate, + = leaning right
    if (fabs(w - bias) < c.biasMaxDps) bias += dt / c.biasTauS * (w - bias);
    lean = lean * (1 - dt / c.leanLeakS) + (w - bias) * dt;
    int s = kmh >= c.leanMinKmh ? (lean >= c.leanIndDeg ? 1 : lean <= -c.leanIndDeg ? -1 : 0) : 0;
    if (s != 0 && s == side) sideMs += ms; else { side = s; sideMs = s != 0 ? ms : 0; }
    if (side != 0 && sideMs >= c.leanIndMs) leanInd = side > 0 ? 'R' : 'L';
    else if (fabs(lean) < c.leanOffDeg || kmh < c.leanMinKmh) leanInd = 0;
    stillMs = kmh >= 0 && kmh < c.parkedKmh ? stillMs + ms : 0;
    parked = stillMs >= c.parkedMs;
  }
};

// ---------------- de-duplication and the optional one-hop relay ----------------
class Relay {
 public:
  static const int RING = 64; int ratePerS = 20, burst = 10; bool on = true;
  uint32_t ids[RING]; int32_t seqs[RING]; int pos = 0; int32_t tokens = 10000; uint32_t last = 0; bool started = false;
  Relay() { for (int i = 0; i < RING; i++) { ids[i] = 0; seqs[i] = -1; } tokens = burst * 1000; }
  // fresh: first time this id + sequence is heard (pass it to the tracker); relay: re-broadcast it with hop 1
  void accept(uint32_t now, uint32_t id, uint16_t seq, int hop, uint32_t ownId, bool& fresh, bool& relay) {
    if (!started) { started = true; last = now; }
    int32_t el = (int32_t)(now - last); last = now;
    int32_t t = tokens + (el > 0 ? (el < 100000 ? el : 100000) : 0) * ratePerS; tokens = t < burst * 1000 ? t : burst * 1000;
    fresh = false; relay = false;
    if (id == ownId) return;
    for (int i = 0; i < RING; i++) if (ids[i] == id && seqs[i] == (int32_t)seq) return;
    ids[pos] = id; seqs[pos] = seq; pos = (pos + 1) % RING;
    fresh = true;
    if (on && hop == 0 && tokens >= 1000) { tokens -= 1000; relay = true; }
  }
};

// ---------------- the unit's own position, from the phone's "S,<kmh>,<lat>,<lon>,<epoch_s>" ----------------
class Own {
 public:
  bool has = false; uint32_t at = 0; double lat = 0, lon = 0, kmh = 0, hdg = 0, hLat = 0, hLon = 0; bool hHas = false;
  void onPhoneMessage(uint32_t now, const char* m) {
    if (m[0] != 'S' || m[1] != ',') return;
    double k, la, lo;
    if (sscanf(m + 2, "%lf,%lf,%lf", &k, &la, &lo) != 3 || (la == 0 && lo == 0)) return;
    kmh = k; lat = la; lon = lo; at = now; has = true;
    if (!hHas) { hLat = la; hLon = lo; hHas = true; return; }
    double dx, dy; toLocal(hLat, hLon, la, lo, dx, dy);
    if (sqrt(dx * dx + dy * dy) >= 2) {
      double h = atan2(dx, dy) / (PI_ / 180); if (h < 0) h += 360;
      hdg = h; hLat = la; hLon = lo;
    }
  }
  bool fresh(uint32_t now) const { return has && (int32_t)(now - at) < 3000; }
  void position(uint32_t now, double& la, double& lo) const {
    double s = (double)(int32_t)(now - at) / 1000; if (s < 0) s = 0;
    if (s > 2) s = 2;
    double m = kmh / 3.6 * s;
    la = lat + m * cos(hdg * (PI_ / 180)) / R_EARTH / (PI_ / 180);
    lo = lon + m * sin(hdg * (PI_ / 180)) / (R_EARTH * cos(lat * (PI_ / 180))) / (PI_ / 180);
  }
};

// ---------------- approach logic (port of lib/approach.js create(); see the comments there) ----------------
struct Config {
  double tickMs = 100, staleMs = 800, alpha = 0.4, latTau = 6, latGpsM = 1.4, latHdgDeg = 1.4;
  double cautionS = 6, warnS = 3, cautionM = 3.5, warnM = 2.0, minClosingMs = 1.5, crossWindowS = 1.6;
  int mOfN = 3; double holdMs = 1000;
  int parkedMaxLevel = 1; double parkedInPathM = 1.7; double latRateAlpha = 0.15, latCloseMs = 0.5, nextLaneM = 2.0, nextLaneMaxM = 5.5, cutInReachM = 15, overlapM = 6, cutInMs = 1.0;
};
struct Beacon { uint32_t id; double x, y, kmh, hdg; char kind; bool v2, brake, parked; double decel; char ind; };
struct OwnState { double x, y, kmh, hdg; };
struct Event { int level = 0; double tcpa = 0; char dir = '-', kind = '-', why = 0; uint32_t id = 0; };

inline void vel(double kmh, double hdg, double v[2]) { v[0] = kmh / 3.6 * sin(rad(hdg)); v[1] = kmh / 3.6 * cos(rad(hdg)); }
inline double sgn(double x) { return x > 0 ? 1 : x < 0 ? -1 : 0; }
inline double brakeTime(double f, double vo, double vt, double d) {
  if (f <= 0) return 0;
  double ts = vt / d, rel = vt - vo, t1 = (rel + sqrt(rel * rel + 2 * d * f)) / d;
  if (t1 <= ts) return t1;
  return vo > 0.1 ? (f + vt * vt / (2 * d)) / vo : INFINITY;
}

class Tracker {
 public:
  static const int MAX_TRACKS = 16;
  struct Track {
    bool used; uint32_t id, order, seen; double x, y, kmh, hdg; char kind; int hist[3], histN, level; uint32_t levelUntil;
    double sw, swx, lat, latRate; bool hasLat, hasLatRate, v2, brake, parked; double decel; char ind;
  };
  Config P; Track tr[MAX_TRACKS]; uint32_t nextOrder = 0;
  Tracker() { clear(); }
  void clear() { memset(tr, 0, sizeof tr); }

  void hear(const Beacon& b, uint32_t now) {
    Track* t = nullptr;
    for (int i = 0; i < MAX_TRACKS; i++) if (tr[i].used && tr[i].id == b.id) { t = &tr[i]; break; }
    if (!t) {
      for (int i = 0; i < MAX_TRACKS; i++) if (!tr[i].used) { t = &tr[i]; break; }
      if (!t) { t = &tr[0]; for (int i = 1; i < MAX_TRACKS; i++) if ((int32_t)(tr[i].seen - t->seen) < 0) t = &tr[i]; }   // full: replace the oldest
      memset(t, 0, sizeof *t); t->used = true; t->id = b.id; t->order = nextOrder++; t->x = b.x; t->y = b.y;
    } else {
      double v[2]; vel(t->kmh, t->hdg, v); double dt = (double)(int32_t)(now - t->seen) / 1000;
      t->x += v[0] * dt; t->y += v[1] * dt;
      t->x += P.alpha * (b.x - t->x); t->y += P.alpha * (b.y - t->y);
    }
    t->kmh = b.kmh; t->hdg = b.hdg; t->kind = validKind(b.kind) ? b.kind : 'C'; t->seen = now;
    if (b.v2) { t->v2 = true; t->brake = b.brake; t->decel = b.decel; t->ind = b.ind; t->parked = b.parked; }
  }

  void assess(const OwnState& own, Track& t, uint32_t now, int& level, double& tcpa, char& dir, char& why) {
    double vp[2]; vel(t.kmh, t.hdg, vp); double ago = (double)(int32_t)(now - t.seen) / 1000;
    double p[2] = {t.x + vp[0] * ago - own.x, t.y + vp[1] * ago - own.y};
    double vo[2], vt[2]; vel(own.kmh, own.hdg, vo); vel(t.kmh, t.hdg, vt);
    double v[2] = {vt[0] - vo[0], vt[1] - vo[1]};
    double vv = v[0] * v[0] + v[1] * v[1];
    double d0 = fmod(fmod(t.hdg - own.hdg, 360) + 540, 360) - 180;
    double road = fabs(d0) < 25 ? own.hdg + d0 / 2 : fabs(d0) > 155 ? own.hdg + (d0 > 0 ? d0 - 180 : d0 + 180) / 2 : own.hdg;
    double h = rad(road), fwd = p[0] * sin(h) + p[1] * cos(h), right = p[0] * cos(h) - p[1] * sin(h);
    dir = fabs(fwd) >= fabs(right) ? (fwd >= 0 ? 'F' : 'B') : (right >= 0 ? 'R' : 'L');
    double dh = fabs(fmod(fmod(t.hdg - own.hdg, 360) + 540, 360) - 180);
    level = 0; tcpa = INFINITY; why = 0;
    double dcpa = hypot(p[0], p[1]);
    bool same = dh < 25 || dh > 155;
    if (t.v2 && same) {
      latUpdate(t, p, right);
      double vr = v[0] * cos(h) - v[1] * sin(h);
      t.latRate = !t.hasLatRate ? vr : t.latRate + P.latRateAlpha * (vr - t.latRate); t.hasLatRate = true;
    }
    if (dh > 50 && dh < 130 && t.kmh > 3 && own.kmh > 3) {
      double* a = vo; double* b = vt; double den = a[0] * b[1] - a[1] * b[0];
      if (fabs(den) > 1e-6) {
        double s = (p[0] * b[1] - p[1] * b[0]) / den, u = (p[0] * a[1] - p[1] * a[0]) / den;
        if (s > 0 && u > 0) {
          tcpa = s < u ? s : u;
          double mx = s > u ? s : u;
          if (fabs(s - u) < P.crossWindowS) level = mx < P.warnS ? 2 : mx < P.cautionS ? 1 : 0;
        }
      }
    } else if (vv > pow(P.minClosingMs, 2)) {
      tcpa = -(p[0] * v[0] + p[1] * v[1]) / vv;
      if (tcpa > 0) {
        dcpa = hypot(p[0] + v[0] * tcpa, p[1] + v[1] * tcpa);
        if (same) {
          if (!t.v2) latUpdate(t, p, right);
          dcpa = fabs(t.lat);
        }
        if (tcpa < P.warnS && dcpa < P.warnM) level = 2;
        else if (tcpa < P.cautionS && dcpa < P.cautionM) level = 1;
      }
    }
    if (t.v2 && dh < 25 && t.hasLat) {
      double u[2] = {sin(h), cos(h)}, al = fabs(t.lat); char side = t.lat > 0 ? 'R' : 'L';
      if (t.brake && t.decel > 0 && fwd > 0) {
        double tb = brakeTime(fwd, vo[0] * u[0] + vo[1] * u[1], vt[0] * u[0] + vt[1] * u[1], t.decel);
        int lb = tb < P.warnS && al < P.warnM ? 2 : tb < P.cautionS && al < P.cautionM ? 1 : 0;
        if (lb > 0 && (lb > level || (lb == level && tb < tcpa))) { level = lb; tcpa = tb; dcpa = al; why = 'b'; }
      }
      double closing = -sgn(t.lat) * t.latRate;
      bool toward = (side == 'R' && t.ind == 'L') || (side == 'L' && t.ind == 'R');
      if (toward && al < P.nextLaneMaxM && fabs(fwd) < P.cutInReachM) {
        int li = fabs(fwd) < P.overlapM || closing > P.latCloseMs ? 2 : 1;
        if (li >= level) { level = li; tcpa = al / (closing > P.cutInMs ? closing : P.cutInMs); dcpa = al; why = 'i'; }
      } else if (!toward && closing <= P.latCloseMs && al >= P.nextLaneM && al < P.nextLaneMaxM && level > 1) level = 1;
    }
    if (t.v2 && t.parked && level && !(level == 2 && dcpa < P.parkedInPathM)) { level = level < P.parkedMaxLevel ? level : P.parkedMaxLevel; why = 'p'; }
    (void)dcpa;
  }

  Event tick(const OwnState& own, uint32_t now) {
    Event best; bool haveBest = false; uint32_t bestOrder = 0;
    for (int i = 0; i < MAX_TRACKS; i++) {
      Track& t = tr[i]; if (!t.used) continue;
      int32_t age = (int32_t)(now - t.seen);
      if (age > P.staleMs) { if (age > 5000) t.used = false; continue; }
      int lv; double tc; char dir, why; assess(own, t, now, lv, tc, dir, why);
      if (t.histN < 3) t.hist[t.histN++] = lv; else { t.hist[0] = t.hist[1]; t.hist[1] = t.hist[2]; t.hist[2] = lv; }
      int agreed = 0;
      for (int L = 2; L >= 1 && !agreed; L--) { int n = 0; for (int k = 0; k < t.histN; k++) if (t.hist[k] >= L) n++; if (n >= P.mOfN) agreed = L; }
      if (agreed >= t.level || (int32_t)(now - t.levelUntil) > 0) { if (agreed > 0) t.levelUntil = now + (uint32_t)P.holdMs; t.level = agreed; }
      if (!t.level) continue;
      // the JavaScript keeps tracks in insertion order and replaces the best only on a strictly better one
      bool better = !haveBest || t.level > best.level || (t.level == best.level && (tc < best.tcpa || (tc == best.tcpa && t.order < bestOrder)));
      if (better) { haveBest = true; bestOrder = t.order; best.level = t.level; best.tcpa = tc; best.dir = dir; best.kind = t.kind; best.why = why; best.id = t.id; }
    }
    return best;
  }

 private:
  void latUpdate(Track& t, const double p[2], double right) {
    double rg = hypot(p[0], p[1]) * rad(P.latHdgDeg), w = 1 / (pow(P.latGpsM, 2) + rg * rg);
    double fade = exp(-P.tickMs / 1000 / P.latTau);
    t.sw = t.sw * fade + w; t.swx = t.swx * fade + w * right; t.lat = t.swx / t.sw; t.hasLat = true;
  }
};

// lib/approach.js message(): at most 13 characters
inline int message(const Event& ev, char* buf, int n) {
  if (!ev.level) return snprintf(buf, n, "A,-,0,0,-");
  double x = ev.tcpa * 10; int t = !(x < 98.5) ? 99 : (int)rnd(x);
  if (t > 99) t = 99;
  if (ev.why == 'b' || ev.why == 'i' || ev.why == 'p') return snprintf(buf, n, "A,%c,%d,%d,%c,%c", ev.dir, ev.level, t, ev.kind, ev.why);
  return snprintf(buf, n, "A,%c,%d,%d,%c", ev.dir, ev.level, t, ev.kind);
}

}  // namespace v2v
