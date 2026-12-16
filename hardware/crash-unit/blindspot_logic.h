// RakshaRide SideSight: blind-spot zones for a truck or bus, from Bluetooth LE signal strength and ultrasonic echoes.
// lib/blindspot.js (BlindSpotCore) is a line-by-line port of this file and tests/blindspot.test.js checks that both print
// exactly the same on the same input (hardware/test/blindspot_replay.cpp). Keep the two in step.
// All thresholds were set on SIMULATED passes; re-tune them on the bench (docs/blindspot.md) before trusting them.
#pragma once
#include <stdint.h>
#include <string.h>

namespace bs {

struct Config {
  float tickMs = 100, staleMs = 1200, alpha = 0.35f, marginDb = 4, switchDb = 6, mOfN = 3, exitTicks = 3;
  float parkedKmh = 3, parkedTruckKmh = 15, sonarMinCm = 20, sonarFreshMs = 500, sonarHoldMs = 600, sensorMaxKmh = 30;
  float movingOffKmh = 5, frontMaxKmh = 15, rearMaxKmh = 10;
};
struct Node { char name[4]; int8_t z; float enter, exit; int depth; };
struct Event { uint32_t t; char zone; int level, src, n; };
typedef void (*EmitFn)(const Event&, void*);

static const int MAX_RIDERS = 8, MAX_NODES = 8, HIST = 5;
static const char ZONES[] = "LRFB";
inline int zoneIndex(char c) { for (int z = 0; z < 4; z++) if (ZONES[z] == c) return z; return -1; }

struct NodeSeen { int raw[3]; int n, pos; float ema; bool has; uint32_t lastT; };
struct Rider { bool used; uint32_t id, lastT; float spd; int zone, out, hist[HIST], hp; NodeSeen node[MAX_NODES]; };
struct Sonar { int cm[3]; int n, pos; uint32_t lastT, since; bool present; };
struct Out { int level, src, n; };

class Core {
 public:
  Config c; Node nodes[MAX_NODES]; int nN = 0; bool has[4] = {false, false, false, false};
  Rider riders[MAX_RIDERS]; Sonar son[MAX_NODES]; Out out[4];
  float kmh = -1; int ind = 0; bool reverse = false;
  EmitFn emit = nullptr; void* ctx = nullptr;

  void begin(const Node* ns, int count, EmitFn e, void* x) {
    emit = e; ctx = x; nN = count > MAX_NODES ? MAX_NODES : count;
    for (int z = 0; z < 4; z++) has[z] = false;
    for (int k = 0; k < nN; k++) { nodes[k] = ns[k]; if (nodes[k].z >= 0) has[nodes[k].z] = true; }
    for (int i = 0; i < MAX_RIDERS; i++) blank(riders[i]);
    memset(son, 0, sizeof son); memset(out, 0, sizeof out);
    kmh = -1; ind = 0; reverse = false;
  }
  static void blank(Rider& r) {
    memset(&r, 0, sizeof r); r.spd = -1; r.zone = -1;
    for (int h = 0; h < HIST; h++) r.hist[h] = -1;
  }
  int nodeIndex(const char* name) const { for (int k = 0; k < nN; k++) if (!strcmp(nodes[k].name, name)) return k; return -1; }
  void setTruck(float v, int indicator, bool rev) { kmh = v; ind = indicator; reverse = rev; }

  void observe(uint32_t t, int k, uint32_t id, int rssi, float spd) {
    if (k < 0 || k >= nN || nodes[k].z < 0) return;
    int s = -1;
    for (int i = 0; i < MAX_RIDERS; i++) if (riders[i].used && riders[i].id == id) { s = i; break; }
    if (s < 0) {
      for (int i = 0; i < MAX_RIDERS; i++) if (!riders[i].used) { s = i; break; }
      if (s < 0) { s = 0; for (int i = 1; i < MAX_RIDERS; i++) if (riders[i].lastT < riders[s].lastT) s = i; }
      blank(riders[s]); riders[s].used = true; riders[s].id = id;
    }
    Rider& r = riders[s]; NodeSeen& e = r.node[k];
    if (e.has && (float)(t - e.lastT) > c.staleMs) { e.n = 0; e.pos = 0; e.has = false; }
    e.raw[e.pos] = rssi; e.pos = (e.pos + 1) % 3; if (e.n < 3) e.n++;
    float med;
    if (e.n == 1) med = (float)e.raw[0];
    else if (e.n == 2) med = (float)(e.raw[0] + e.raw[1]) / 2.0f;
    else { int a = e.raw[0], b = e.raw[1], cc = e.raw[2]; med = (float)imax(imin(a, b), imin(imax(a, b), cc)); }
    if (!e.has) { e.ema = med; e.has = true; } else { float d = med - e.ema; float m = c.alpha * d; e.ema = e.ema + m; }
    e.lastT = t; r.lastT = t; r.spd = spd;
  }

  void sonar(uint32_t t, int k, int cm) {
    if (k < 0 || k >= nN || !nodes[k].depth) return;
    Sonar& s = son[k];
    s.cm[s.pos] = cm; s.pos = (s.pos + 1) % 3; if (s.n < 3) s.n++;
    int hits = 0;
    for (int i = 0; i < s.n; i++) if ((float)s.cm[i] > c.sonarMinCm && s.cm[i] < nodes[k].depth) hits++;
    bool present = s.n >= 2 && hits >= 2;
    if (present && !s.present) s.since = t;
    s.present = present; s.lastT = t;
  }

  void tick(uint32_t t) {
    float v = kmh < 0.0f ? 0.0f : kmh;
    float sc[4] = {0, 0, 0, 0}, en[4] = {0, 0, 0, 0}, ex[4] = {0, 0, 0, 0}; bool ok[4];
    for (int i = 0; i < MAX_RIDERS; i++) {
      Rider& r = riders[i];
      if (!r.used) continue;
      if ((float)(t - r.lastT) > c.staleMs) { blank(r); continue; }
      for (int z = 0; z < 4; z++) ok[z] = false;
      for (int k = 0; k < nN; k++) {
        NodeSeen& e = r.node[k]; int z = nodes[k].z;
        if (!e.has || (float)(t - e.lastT) > c.staleMs) continue;
        if (!ok[z] || e.ema > sc[z]) { ok[z] = true; sc[z] = e.ema; en[z] = nodes[k].enter; ex[z] = nodes[k].exit; }
      }
      int best = -1, second = -1;
      for (int z = 0; z < 4; z++) {
        if (!ok[z]) continue;
        if (best < 0 || sc[z] > sc[best]) { second = best; best = z; }
        else if (second < 0 || sc[z] > sc[second]) second = z;
      }
      bool parked = r.spd >= 0.0f && r.spd < c.parkedKmh && v > c.parkedTruckKmh;
      if (r.zone >= 0) {
        int z = r.zone;
        bool stay = ok[z] && sc[z] >= ex[z] && !parked;
        if (stay && best >= 0 && best != z) { float d = sc[best] - sc[z]; if (d >= c.switchDb) stay = false; }
        if (stay) r.out = 0; else r.out++;
        if (parked || (float)r.out >= c.exitTicks) { r.zone = -1; r.out = 0; for (int h = 0; h < HIST; h++) r.hist[h] = -1; }
      }
      int cand = -1;
      if (!parked && best >= 0 && sc[best] >= en[best]) {
        float d = second < 0 ? 0 : sc[best] - sc[second];
        if (second < 0 || d >= c.marginDb) cand = best;
      }
      r.hist[r.hp] = cand; r.hp = (r.hp + 1) % HIST;
      if (r.zone < 0 && cand >= 0) {
        int m = 0;
        for (int h = 0; h < HIST; h++) if (r.hist[h] == cand) m++;
        if ((float)m >= c.mOfN) { r.zone = cand; r.out = 0; }
      }
    }
    for (int z = 0; z < 4; z++) {
      if (!has[z]) continue;
      int n = 0; bool sensor = false;
      for (int i = 0; i < MAX_RIDERS; i++) if (riders[i].used && riders[i].zone == z) n++;
      for (int k = 0; k < nN; k++) {
        Sonar& s = son[k];
        if (nodes[k].z == z && nodes[k].depth && s.present && (float)(t - s.lastT) <= c.sonarFreshMs && (v <= c.movingOffKmh || (float)(t - s.since) >= c.sonarHoldMs)) sensor = true;
      }
      int lvl = level(z, n > 0, sensor, v);
      int src = lvl > 0 ? (n > 0 ? 1 : 0) + (sensor ? 2 : 0) : 0, nn = lvl > 0 ? n : 0;
      Out& o = out[z];
      if (o.level != lvl || o.src != src || o.n != nn) {
        o.level = lvl; o.src = src; o.n = nn;
        if (emit) { Event ev = {t, ZONES[z], lvl, src, nn}; emit(ev, ctx); }
      }
    }
  }

  int level(int z, bool radio, bool sensor, float v) const {
    bool seen = radio || (sensor && v <= c.sensorMaxKmh);
    if (!seen) return 0;
    if (z == 0 || z == 1) return ind == z + 1 ? 2 : 1;
    if (z == 2) return v < c.movingOffKmh ? 2 : v <= c.frontMaxKmh ? 1 : 0;
    return reverse ? 2 : v <= c.rearMaxKmh ? 1 : 0;
  }

  // Riders to warn back over the air, in slot order: returns how many were written.
  int riderWarnings(uint32_t* ids, char* zones, int* levels, int max) const {
    int k = 0;
    for (int i = 0; i < MAX_RIDERS && k < max; i++) {
      const Rider& r = riders[i];
      if (!r.used || r.zone < 0) continue;
      int lvl = out[r.zone].level;
      if (lvl > 0) { ids[k] = r.id; zones[k] = ZONES[r.zone]; levels[k] = lvl; k++; }
    }
    return k;
  }

 private:
  static int imin(int a, int b) { return a < b ? a : b; }
  static int imax(int a, int b) { return a > b ? a : b; }
};

// Over-the-air payloads (manufacturer data, company ID 0xFFFF first). Same layout as lib/blindspot.js.
inline bool parseBeacon(const uint8_t* b, int len, uint32_t& id, float& kmh, bool& sos) {
  if (len != 8 || b[0] != 0xff || b[1] != 0xff || (b[7] >> 4) != 1) return false;
  id = (uint32_t)b[2] | (uint32_t)b[3] << 8 | (uint32_t)b[4] << 16 | (uint32_t)b[5] << 24;
  kmh = b[6] == 255 ? -1 : b[6]; sos = b[7] & 1; return true;
}
inline int warningPayload(uint8_t* b, uint32_t id, char zone, int level) {
  b[0] = 0xff; b[1] = 0xff; b[2] = 'W'; b[3] = 'R';
  for (int i = 0; i < 4; i++) b[4 + i] = (id >> (8 * i)) & 255;
  b[8] = (uint8_t)((zoneIndex(zone) << 4) | (level & 15)); return 9;
}
inline int beaconPayload(uint8_t* b, uint32_t id, float kmh, bool sos) {
  b[0] = 0xff; b[1] = 0xff;
  for (int i = 0; i < 4; i++) b[2 + i] = (id >> (8 * i)) & 255;
  int s = kmh < 0 ? 255 : (int)(kmh + 0.5f); if (kmh >= 0 && s > 254) s = 254;
  b[6] = (uint8_t)s; b[7] = (uint8_t)((1 << 4) | (sos ? 1 : 0)); return 8;
}
inline bool parseWarning(const uint8_t* b, int len, uint32_t& id, char& zone, int& level) {
  if (len != 9 || b[0] != 0xff || b[1] != 0xff || b[2] != 'W' || b[3] != 'R') return false;
  int z = b[8] >> 4; level = b[8] & 15;
  if (z > 3 || level < 1 || level > 2) return false;
  id = (uint32_t)b[4] | (uint32_t)b[5] << 8 | (uint32_t)b[6] << 16 | (uint32_t)b[7] << 24; zone = ZONES[z]; return true;
}

}  // namespace bs
