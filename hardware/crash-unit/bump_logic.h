/*
 * RakshaRide crash unit: pothole, speed-breaker and rough-road detection, with no hardware dependencies.
 *
 * Runs alongside crash_logic.h on the same accelerometer samples. The same file compiles on a laptop
 * (hardware/test/bump_replay.cpp), and BumpCore in lib/bump.js is a line-by-line JavaScript port of it:
 * tests/bump.test.js checks that both give identical events on the same simulated rides. Keep them in step.
 *
 * Rule-based v0, tuned on SIMULATED rides only; to be re-tuned on recorded rides. The method and its sources
 * (Pothole Patrol, Nericell, Mednis et al., Wolverine) are described at the top of lib/bump.js.
 *
 *  1. Vertical axis from a slow gravity estimate (any mounting angle works), dynamic vertical z and horizontal h.
 *  2. An event starts when |z| >= max(0.25 g + 0.002 g per km/h, 4.5 x road RMS), or when z low-passed over
 *     0.35 m of travel >= max(0.15 g, 5 x its RMS) (a long, gentle hump). It ends after wheelbase / speed + 150 ms
 *     of quiet, so the front and rear wheel are one event.
 *  3. Rules: below 12 km/h or speed unknown -> rejected; mostly horizontal, a short sideways spike or a one-sided
 *     pulse with no opposite lobe -> rejected (braking, a knock); lifts first and smooth (or long and steep) -> speed
 *     breaker; small, short and symmetric, or the third of an evenly spaced series -> joint, rejected; otherwise,
 *     if strong enough -> pothole.
 *  4. Rough road: RMS of z in 250 ms blocks; 6 of the last 8 blocks rough starts a stretch, 2 of 8 ends it.
 *     A stretch of at least 20 m and 2 s is one report; potholes inside it are counted in it, not reported.
 *  5. Potholes and breakers are reported 2.5 s after the event (to see whether it was the start of rough road);
 *     the same kind again within 0.8 s is the same defect.
 *
 * Message (device -> phone, fits one 20-byte BLE packet), see crash_logic.h:
 *   "P,<k>,<sev>,<g*10>,<kmh>"           k = p pothole | s speed breaker, sev 1 low .. 3 high
 *   "P,r,<sev>,<g*10>,<kmh>,<metres>"    a rough stretch and its length
 * The unit has no GPS: the phone places the event on its own track (lib/bump.js BumpDetector.unitEvent).
 * It needs the phone's speed (the "S,..." messages): with no speed, nothing is reported.
 */
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace rr {

struct BumpConfig {
  float wheelbaseM = 1.3f, minKmh = 12.0f, tauGravS = 1.0f, tauFastS = 0.25f, tauSmoothS = 0.008f, jumpG = 0.35f, reorientCos = 0.9f;
  float onG0 = 0.25f, onGk = 0.002f, kNoise = 4.5f, susG0 = 0.15f, kNoiseS = 5.0f, lowFrac = 0.45f, dipG = 0.25f, horizRatio = 1.6f;
  float smoothLenM = 0.35f, humpSmooth = 0.55f, jointMaxM = 0.35f, jointSym = 0.6f, jointMaxT = 1.8f, steepT = 2.5f, knockH = 0.6f, symMin = 0.15f;
  float roughG0 = 0.10f, roughGk = 0.0016f, kRough = 2.2f, roughMinM = 20.0f, roughMed = 2.1f, roughHigh = 2.9f, sevMed = 2.0f, sevHigh = 3.6f;
  int32_t holdMs = 2000, warmupMs = 1500, lookbackMs = 300, maxEventMs = 2500, knockMs = 80, minDurMs = 15, closeGapMs = 150, cooldownMs = 800;
  int32_t roughBlockMs = 250, roughOn = 6, roughOff = 2, roughSuspect = 3, roughMinMs = 2000, reportDelayMs = 2500;
};

// kind: accepted 'p' pothole, 's' speed breaker, 'r' rough stretch;
//       rejected 'v' slow or no speed, 'b' horizontal / knock, 'j' joint, 'k' no wheel signature, 'l' too long
struct BumpEvent {
  char kind = 0; uint8_t sev = 0; bool small = false;
  float peakG = 0, kmh = 0, lenM = 0;
  uint32_t t0 = 0, t1 = 0, tRef = 0, at = 0, readyAt = 0;
  float zMax = 0, zMin = 0, dip = 0, hMax = 0, smooth = 0, sym = 0, echo = 0, T = 0, rmsRatio = 0;
  int32_t sgn = 0, durMs = 0, jolts = 0, blocks = 0;
};

class BumpCore {
 public:
  typedef void (*Emit)(const BumpEvent& ev, void* ctx);
  static const int RB_N = 64, ROUGH_N = 8, PEND_N = 4, EV_N = 384;

  BumpCore(Emit emit, void* ctx, BumpConfig cfg = BumpConfig()) : emit_(emit), ctx_(ctx), c(cfg) {}

  // one sample: now in ms, a in g (any orientation, gravity included), kmh < 0 if unknown
  void step(uint32_t now, float ax, float ay, float az, float kmh) {
    float a[3] = {ax, ay, az};
    if (!started) {
      started = true; last = now; t0 = now; blkStart = now;
      for (int i = 0; i < 3; i++) { gs[i] = a[i]; gf[i] = a[i]; }
      return;
    }
    float dt = (float)(int32_t)(now - last) / 1000.0f; last = now;
    if (dt < 0.001f) dt = 0.001f;
    if (dt > 0.1f) dt = 0.1f;
    float mag = sqrtf(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);

    // 1. gravity: fast estimate always; slow estimate (the vertical axis) only while there is no jolt
    float af = dt / (c.tauFastS + dt);
    for (int i = 0; i < 3; i++) gf[i] = gf[i] + af * (a[i] - gf[i]);
    if (fabsf(mag - 1.0f) < c.jumpG) {
      float as = dt / (c.tauGravS + dt);
      for (int i = 0; i < 3; i++) gs[i] = gs[i] + as * (a[i] - gs[i]);
    }
    float gn = sqrtf(gs[0] * gs[0] + gs[1] * gs[1] + gs[2] * gs[2]);
    float fn = sqrtf(gf[0] * gf[0] + gf[1] * gf[1] + gf[2] * gf[2]);
    if (gn < 0.2f || fn < 0.2f) return;
    float cosA = (gf[0] * gs[0] + gf[1] * gs[1] + gf[2] * gs[2]) / gn / fn;
    if (cosA < c.reorientCos) {          // the unit was moved: re-learn the vertical, ignore everything for a while
      for (int i = 0; i < 3; i++) gs[i] = gf[i];
      holdUntil = now + c.holdMs; evOpen = false;
      return;
    }

    // 2. vertical (z) and horizontal (h) dynamic acceleration, in g
    float u[3] = {gs[0] / gn, gs[1] / gn, gs[2] / gn};
    float av = a[0] * u[0] + a[1] * u[1] + a[2] * u[2];
    float hx = a[0] - av * u[0], hy = a[1] - av * u[1], hz = a[2] - av * u[2];
    float h = sqrtf(hx * hx + hy * hy + hz * hz);
    z = z + dt / (c.tauSmoothS + dt) * ((av - gn) - z);
    // spatial low-pass (cut-off length smoothLenM): what a long hump looks like, independent of speed
    float v = kmh > 0.0f ? kmh / 3.6f : 0.0f, d = v * dt;
    dist = dist + d;
    if (d > 0.0f) zs = zs + d / (c.smoothLenM + d) * (z - zs);
    rbT[rbI] = now; rbZ[rbI] = z; rbS[rbI] = zs; rbH[rbI] = h; rbI = (rbI + 1) % RB_N; if (rbN < RB_N) rbN++;

    if ((int32_t)(now - t0) < c.warmupMs || (int32_t)(now - holdUntil) < 0) return;

    // 3. rough road: RMS of z in 250 ms blocks
    blkSum = blkSum + z * z * dt; bsSum = bsSum + zs * zs * dt; blkT = blkT + dt;
    float az_ = fabsf(z); if (az_ > blkPeak) blkPeak = az_;
    if ((int32_t)(now - blkStart) >= c.roughBlockMs) closeBlock(now, kmh);

    // 4. discrete events
    float T = trig(kmh > 0.0f ? kmh : 0.0f), Tl = T * c.lowFrac;
    if (!evOpen) { if (fabsf(z) >= T || fabsf(zs) >= trigS()) openEvent(now, kmh, T, Tl); }
    else updateEvent(now, z, zs, h, Tl);

    flushPending(now);
  }

 private:
  struct Open { float kmh, T, Tl, Ts, d; int n, trig; uint32_t quietSince; };
  struct Patch { uint32_t t0, t1; float d0, d1, peakG, sumR, sumK; int32_t jolts, nR, nK; };

  Emit emit_; void* ctx_; BumpConfig c;
  bool started = false, evOpen = false, inPatch = false;
  float nRms = 0.06f, nRmsS = 0.03f, bsSum = 0, blkSum = 0, blkT = 0, blkPeak = 0;
  uint32_t last = 0, t0 = 0, holdUntil = 0, blkStart = 0;
  float gs[3] = {0, 0, 1}, gf[3] = {0, 0, 1}, z = 0, zs = 0, dist = 0;
  uint32_t rbT[RB_N] = {0}; float rbZ[RB_N] = {0}, rbS[RB_N] = {0}, rbH[RB_N] = {0}; int rbN = 0, rbI = 0;
  uint32_t evT[EV_N]; float evZ[EV_N], evS[EV_N], evH[EV_N];
  Open e;
  uint8_t rMask = 0; uint32_t rStartT[ROUGH_N] = {0}; float rStartD[ROUGH_N] = {0}, rRms[ROUGH_N] = {0}; int rI = 0;
  Patch patch;
  BumpEvent pend[PEND_N]; int nPend = 0;
  float jD1 = 0, jD2 = 0; int jN = 0;
  uint32_t lastAcc[2] = {0, 0}; bool lastAccSet[2] = {false, false};

  float base(float kmh) const { return c.onG0 + c.onGk * kmh; }
  float trig(float kmh) const { float b = base(kmh), n = c.kNoise * nRms; return n > b ? n : b; }
  float trigS() const { float n = c.kNoiseS * nRmsS; return n > c.susG0 ? n : c.susG0; }
  float roughThr(float kmh) const { float b = c.roughG0 + c.roughGk * kmh, n = c.kRough * nRms; return n > b ? n : b; }
  uint8_t sev(float peak, float kmh) const { float r = peak / base(kmh); return r >= c.sevHigh ? 3 : r >= c.sevMed ? 2 : 1; }
  static int popcount(uint8_t m) { int n = 0; for (int i = 0; i < 8; i++) n += (m >> i) & 1; return n; }
  static int accIdx(char k) { return k == 's' ? 1 : 0; }

  void openEvent(uint32_t now, float kmh, float T, float Tl) {
    e.kmh = kmh; e.T = T; e.Tl = Tl; e.Ts = trigS(); e.n = 0; e.trig = 0; e.quietSince = 0; e.d = dist;
    // copy the look-back samples (oldest first); the newest ring sample is this one
    int k0 = 0;
    for (int k = 1; k <= rbN; k++) { int i = (rbI - k + RB_N) % RB_N; if ((int32_t)(now - rbT[i]) > c.lookbackMs) break; k0 = k; }
    for (int k = k0; k >= 1; k--) { int i = (rbI - k + RB_N) % RB_N; push(rbT[i], rbZ[i], rbS[i], rbH[i]); }
    e.trig = e.n - 1;
    evOpen = true;
  }
  void push(uint32_t t, float zz, float s, float hh) { if (e.n < EV_N) { evT[e.n] = t; evZ[e.n] = zz; evS[e.n] = s; evH[e.n] = hh; e.n++; } }

  void updateEvent(uint32_t now, float zz, float s, float hh, float Tl) {
    push(now, zz, s, hh);
    if (fabsf(zz) >= Tl) e.quietSince = 0; else if (!e.quietSince) e.quietSince = now;
    // close when quiet for longer than the wheel gap (both wheels are one event), when too long, or when the buffer is full
    float v = e.kmh > 1.0f ? e.kmh / 3.6f : 1.0f;
    int32_t closeGap = (int32_t)(c.wheelbaseM / v * 1000.0f + (float)c.closeGapMs);
    if ((e.quietSince && (int32_t)(now - e.quietSince) >= closeGap) || (int32_t)(now - evT[0]) > c.maxEventMs || e.n >= EV_N) closeEvent(now);
  }

  // Features of the buffered event, then the rules.
  void closeEvent(uint32_t now) {
    evOpen = false;
    float T = e.T, Tl = e.Tl, kmh = e.kmh, v = kmh > 0.0f ? kmh / 3.6f : 0.0f;
    int n = e.n, tg = e.trig;
    uint32_t tT = evT[tg];
    // onset: walk back from the trigger over the excursion above the low threshold (gaps of up to 2 samples)
    int i0 = tg, miss = 0;
    for (int i = tg - 1; i >= 0; i--) { if (fabsf(evZ[i]) >= Tl) { i0 = i; miss = 0; } else if (++miss > 2) break; }
    int i1 = tg; for (int i = n - 1; i > tg; i--) if (fabsf(evZ[i]) >= Tl) { i1 = i; break; }
    int sgn = evZ[i0] < 0.0f ? -1 : 1;
    float zMax = 0, zMin = 0, sMax = 0, hMax = 0, dip = 0, e2 = 0, ec = 0; uint32_t tMax = tT;
    for (int i = 0; i < n; i++) {
      float zz = evZ[i];
      if ((int32_t)(evT[i] - tT) <= 0 && zz < dip) dip = zz;     // deepest dip up to the trigger
      if (i < i0 || i > i1) continue;
      if (zz > zMax) { zMax = zz; tMax = evT[i]; } if (zz < zMin) zMin = zz;
      float as_ = fabsf(evS[i]); if (as_ > sMax) sMax = as_;
      if (evH[i] > hMax) hMax = evH[i];
    }
    // wheel echo: correlation of z with itself one wheelbase later (the rear wheel follows the front)
    int32_t wbMs = v > 0.0f ? (int32_t)(c.wheelbaseM / v * 1000.0f) : 0;
    int j = i0;
    for (int i = i0; i <= i1 && wbMs > 0; i++) {
      uint32_t tt = evT[i] + wbMs;
      while (j < n - 1 && (int32_t)(evT[j] - tt) < 0) j++;
      if ((int32_t)(evT[j] - tt) < 0) break;
      float zz = evZ[i]; e2 = e2 + zz * zz; ec = ec + zz * evZ[j];
    }
    float echo = e2 > 0.0f ? ec / e2 : 0.0f;
    float peak = zMax > -zMin ? zMax : -zMin;
    int32_t durMs = (int32_t)(evT[i1] - evT[i0]);
    float spanM = v * (float)durMs / 1000.0f;
    float smooth = peak > 0.0f ? sMax / peak : 0.0f;
    float sym = zMax > 0.0f && zMin < 0.0f ? (zMax < -zMin ? zMax / -zMin : -zMin / zMax) : 0.0f;
    bool dipFirst = sgn < 0 || (dip <= -c.dipG && (int32_t)(tMax - tT) > 0);
    bool small = peak < T * c.jointMaxT;
    // joints repeat: a third small sharp event at the same spacing as the last two (2-15 m) is a joint series
    bool periodic = false;
    if (small && smooth < c.humpSmooth) {
      float gap = e.d - jD1, prev = jD1 - jD2;
      periodic = jN >= 2 && gap >= 2.0f && gap <= 15.0f && fabsf(gap - prev) <= prev * 0.2f;
      jD2 = jD1; jD1 = e.d; if (jN < 2) jN++;
    }
    char k;
    if (kmh < c.minKmh) k = 'v';
    else if ((int32_t)(now - evT[0]) > c.maxEventMs || n >= EV_N) k = 'l';
    else if (hMax > peak * c.horizRatio || (durMs < c.knockMs && hMax > peak * c.knockH) || sym < c.symMin) k = 'b';  // one-sided: a knock
    else if (!dipFirst && ((smooth >= c.humpSmooth && sMax >= e.Ts) || (spanM >= c.wheelbaseM && peak >= T * c.steepT))) k = 's';
    else if (periodic || (spanM < c.jointMaxM && sym >= c.jointSym && small)) k = 'j';
    else if (peak >= T && durMs >= c.minDurMs) k = 'p';
    else k = 'k';
    if (periodic) for (int q = 0; q < nPend; q++) if (pend[q].kind == 'p' && pend[q].small) pend[q].kind = 'j';   // earlier joints of the series
    BumpEvent o;
    o.kind = k; o.sev = k == 'p' || k == 's' ? sev(peak, kmh) : 0; o.peakG = peak; o.kmh = kmh; o.t0 = evT[i0]; o.t1 = evT[i1];
    o.tRef = evT[i0] + (tMax - evT[i0]) / 2; o.lenM = spanM; o.at = now;
    o.small = small; o.zMax = zMax; o.zMin = zMin; o.dip = dip; o.sgn = sgn; o.hMax = hMax; o.smooth = smooth; o.sym = sym; o.echo = echo; o.durMs = durMs; o.T = T;
    decide(o);
  }

  void decide(BumpEvent& o) {
    char k = o.kind;
    if (k != 'p' && k != 's') { if (!inPatch) out(o); return; }
    // cooldown / de-duplication: the same kind again within cooldownMs is the same defect
    int a = accIdx(k);
    if (lastAccSet[a] && (int32_t)(o.t0 - lastAcc[a]) < c.cooldownMs) {
      for (int q = 0; q < nPend; q++) if (pend[q].kind == k && o.peakG > pend[q].peakG) { pend[q].peakG = o.peakG; pend[q].sev = o.sev; }
      lastAcc[a] = o.t1; return;
    }
    lastAcc[a] = o.t1; lastAccSet[a] = true;
    if (inPatch) { absorb(o); return; }
    if (nPend >= PEND_N) shiftPend();
    o.readyAt = o.tRef + c.reportDelayMs;
    pend[nPend++] = o;
  }

  void shiftPend() { for (int q = 1; q < nPend; q++) pend[q - 1] = pend[q]; nPend--; }
  void absorb(const BumpEvent& o) { patch.jolts++; if (o.peakG > patch.peakG) patch.peakG = o.peakG; }

  void flushPending(uint32_t now) {
    while (nPend) {
      BumpEvent& q = pend[0];
      if (inPatch) { absorb(q); shiftPend(); continue; }
      bool suspect = popcount(rMask) >= c.roughSuspect;
      if ((int32_t)(now - q.readyAt) < 0 || (suspect && (int32_t)(now - (q.readyAt + 4000)) < 0)) break;
      BumpEvent o = q; shiftPend(); if (o.kind == 'p' || o.kind == 's') out(o);
    }
  }

  void closeBlock(uint32_t now, float kmh) {
    float rms = blkT > 0.0f ? sqrtf(blkSum / blkT) : 0.0f;
    bool loud = kmh >= c.minKmh && rms >= roughThr(kmh);
    float rmsS = blkT > 0.0f ? sqrtf(bsSum / blkT) : 0.0f;
    if (!loud && !evOpen && !inPatch && kmh >= c.minKmh) {   // road noise level, from ordinary blocks (time constant ~5 s)
      nRms = nRms + 0.05f * (rms - nRms); nRmsS = nRmsS + 0.05f * (rmsS - nRmsS);
    }
    rMask = (uint8_t)(((rMask << 1) | (loud ? 1 : 0)) & 0xff);
    rStartT[rI] = blkStart; rStartD[rI] = dist; rRms[rI] = loud ? rms / roughThr(kmh) : 0.0f;
    rI = (rI + 1) % ROUGH_N;
    int n = popcount(rMask);
    if (!inPatch && n >= c.roughOn) {
      // the stretch starts at the oldest rough block of the window
      uint32_t s = 0; float sd = dist;
      for (int k = ROUGH_N; k >= 1; k--) {
        if ((rMask >> (k - 1)) & 1) { int i = (rI - k + ROUGH_N) % ROUGH_N; s = rStartT[i]; sd = rStartD[i]; break; }
      }
      inPatch = true;
      patch.t0 = s; patch.d0 = sd; patch.t1 = now; patch.d1 = dist; patch.peakG = 0; patch.jolts = 0; patch.sumR = 0; patch.nR = 0; patch.sumK = 0; patch.nK = 0;
      int w = 0;
      for (int q = 0; q < nPend; q++) { if ((int32_t)(pend[q].t0 + 1000 - s) >= 0) absorb(pend[q]); else pend[w++] = pend[q]; }
      nPend = w;
    }
    if (inPatch) {
      if (loud) { patch.t1 = now; patch.d1 = dist; patch.sumR = patch.sumR + rRms[(rI - 1 + ROUGH_N) % ROUGH_N]; patch.nR++; if (blkPeak > patch.peakG) patch.peakG = blkPeak; }
      patch.sumK = patch.sumK + kmh; patch.nK++;
      if (n <= c.roughOff) {
        inPatch = false;
        float lenM = patch.d1 - patch.d0; int32_t durMs = (int32_t)(patch.t1 - patch.t0);
        if (lenM >= c.roughMinM && durMs >= c.roughMinMs && patch.nR > 0) {
          float r = patch.sumR / (float)patch.nR, kAvg = patch.sumK / (float)patch.nK;
          BumpEvent o;
          o.kind = 'r'; o.sev = r >= c.roughHigh ? 3 : r >= c.roughMed ? 2 : 1; o.peakG = patch.peakG; o.kmh = kAvg; o.t0 = patch.t0; o.t1 = patch.t1;
          o.tRef = patch.t0 + (patch.t1 - patch.t0) / 2; o.lenM = lenM; o.at = now; o.rmsRatio = r; o.jolts = patch.jolts; o.blocks = patch.nR;
          out(o);
        }
      }
    }
    blkStart = now; blkSum = 0; bsSum = 0; blkT = 0; blkPeak = 0;
  }

  void out(const BumpEvent& o) { if (emit_) emit_(o, ctx_); }
};

inline int clampi(int x, int lo, int hi) { return x < lo ? lo : x > hi ? hi : x; }
// The BLE message for an accepted event, or false for a rejected one. buf needs 21 bytes.
inline bool bumpMessage(const BumpEvent& o, char* buf, size_t n) {
  if (o.kind != 'p' && o.kind != 's' && o.kind != 'r') return false;
  int g10 = clampi((int)(o.peakG * 10.0f), 0, 999), kmh = clampi((int)o.kmh, 0, 300), sv = clampi(o.sev, 1, 3);
  if (o.kind == 'r') snprintf(buf, n, "P,r,%d,%d,%d,%d", sv, g10, kmh, clampi((int)o.lenM, 0, 9999));   // at most 18 characters
  else snprintf(buf, n, "P,%c,%d,%d,%d", o.kind, sv, g10, kmh);                                          // at most 13 characters
  return true;
}

// The phone's speed, from its "S,<kmh>,..." messages; unknown (-1) when older than 3 s.
struct PhoneSpeed {
  float kmhV = 0; uint32_t at = 0; bool have = false;
  void onPhoneMessage(uint32_t now, const char* m) {
    if (m[0] == 'S' && m[1] == ',') { float k; if (sscanf(m + 2, "%f", &k) == 1) { kmhV = k; at = now; have = true; } }
  }
  float kmh(uint32_t now) const { return have && (int32_t)(now - at) < 3000 ? kmhV : -1.0f; }
};

}  // namespace rr
