/*
 * RakshaRide crash unit: detection logic with no hardware dependencies.
 *
 * The firmware (crash-unit.ino) feeds it accelerometer samples and phone messages.
 * The same file compiles on a laptop (hardware/test/), so the logic is tested
 * without a board, and lib/unit-sim.js is a line-by-line JavaScript port of it.
 *
 * Two stages, the same as lib/detector.js:
 *   1. impact >= 4 g while the bike was moving (phone GPS speed >= 15 km/h, or road/engine vibration if the phone is silent)
 *   2. within 6 s: frame tilted >= 50 deg from its riding attitude AND still for 2.5 s  -> CRASH
 *
 * Messages it emits (device -> phone, each fits one 20-byte BLE packet):
 *   "H,<uptime_s>"          heartbeat every 5 s
 *   "K,<g*10>"              impact candidate, checking
 *   "X,<reason>"            rejected or cancelled: not_moving | upright | kept_moving | cancelled | rearmed
 *   "C,<g*10>,<tilt>,<kmh>" crash confirmed
 *   "F,<lat>,<lon>"         fallback started: no phone answered, siren on, unit sends SOS itself
 *   "P,<k>,<g*10>,<kmh>"    road bump: k = p pothole | s speed breaker | r rough patch, peak vertical g, speed.
 *                           The phone adds its GPS position and reports it to the hazard map (see bump() below).
 * Messages it accepts (phone -> device):
 *   "S,<kmh>,<lat>,<lon>,<epoch_s>"  speed and location, once a second while riding
 *   "A"                               phone has taken over (it runs the countdown and SOS)
 *   "X"                               rider cancelled on the phone
 */
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace rr {

struct Config {
  float impactG = 4.0f, minSpeedKmh = 15.0f, tiltDeg = 50.0f, stillDevG = 0.15f, vibrationStdG = 0.06f;
  uint32_t confirmMs = 6000, stillMs = 2500, phoneAckMs = 15000, phoneFreshMs = 3000, rearmMs = 60000, heartbeatMs = 5000;
  // road bumps ("P" messages), see bump() below
  float bumpMinKmh = 10.0f, bumpTrigG = 0.4f, bumpPotholeG = 0.9f, bumpPerKmhG = 0.014f, bumpSusG = 0.2f, bumpBreakerMaxKmh = 40.0f;
  uint32_t bumpSusMs = 80, bumpGapMs = 700;
};

enum State { IDLE = 0, CANDIDATE = 1, ALARM = 2 };

class CrashLogic {
 public:
  typedef void (*Emit)(const char* msg, void* ctx);
  static const int VIB_N = 200;

  CrashLogic(Emit emit, void* ctx, Config cfg = Config()) : emit_(emit), ctx_(ctx), c(cfg) {
    for (int i = 0; i < VIB_N; i++) mag_[i] = 1.0f;
  }

  // ---- phone -> device ----
  void onPhoneMessage(uint32_t now, const char* m) {
    if (m[0] == 'S' && m[1] == ',') {
      float k; double la, lo; unsigned long ep = 0;
      int n = sscanf(m, "S,%f,%lf,%lf,%lu", &k, &la, &lo, &ep);
      if (n >= 1) { prevKmh_ = phoneFresh(now) ? phoneKmh : 0; phoneKmh = k; phoneAt = now; havePhone = true; bKmh_[bKmhI_] = k; bKmhI_ = (bKmhI_ + 1) % 10; }
      if (n >= 3) { lat = la; lon = lo; }
      if (n >= 4 && ep) { phoneEpoch = ep; phoneEpochAt = now; }
    } else if (m[0] == 'A' && m[1] == 0) phoneAck = true;
    else if (m[0] == 'X' && m[1] == 0) phoneCancel = true;
  }

  // ---- one accelerometer sample, in g. Returns whether the buzzer should be on. ----
  bool step(uint32_t now, float ax, float ay, float az, bool button) {
    float a[3] = {ax, ay, az};
    float g = sqrtf(ax * ax + ay * ay + az * az);
    mag_[magIdx_] = g; magIdx_ = (magIdx_ + 1) % VIB_N;
    if (now - lastBeat_ >= c.heartbeatMs) { lastBeat_ = now; out("H,%lu", (unsigned long)(now / 1000)); }
    bump(now, a);   // road bumps: reads the crash state, never changes it

    switch (state) {
      case IDLE:
        if (g < 1.6f) for (int i = 0; i < 3; i++) grav[i] += 0.02f * (a[i] - grav[i]);   // learn riding attitude, ignore jolts
        if (g >= c.impactG && now >= quietUntil_) {
          if (!wasMoving(now)) { quietUntil_ = now + 1000; out("X,not_moving"); break; }   // one message per knock
          state = CANDIDATE; candAt_ = now; peakG = g; stillSince_ = 0;
          candKmh = phoneFresh(now) ? recentKmh() : 0;
          memcpy(candGrav_, grav, sizeof grav);
          out("K,%d", (int)(g * 10));
        }
        break;

      case CANDIDATE: {
        if (g > peakG) peakG = g;
        bool still = fabsf(g - 1.0f) < c.stillDevG && (!phoneFresh(now) || phoneKmh < 5);
        if (!still) stillSince_ = 0; else if (!stillSince_) stillSince_ = now ? now : 1;
        if (stillSince_ && now - stillSince_ >= c.stillMs && now - candAt_ > 800) {
          tilt = angleDeg(candGrav_, a);
          if (tilt < c.tiltDeg) { state = IDLE; out("X,upright"); break; }
          state = ALARM; alarmAt_ = now; phoneAck = phoneCancel = false; fallback = false; wantSos_ = false;
          out("C,%d,%d,%d", (int)(peakG * 10), (int)tilt, (int)candKmh);
        } else if (now - candAt_ > c.confirmMs) { state = IDLE; out("X,kept_moving"); }
        break;
      }

      case ALARM:
        if (button || phoneCancel) { state = IDLE; out("X,cancelled"); return false; }
        if (now - alarmAt_ > c.rearmMs) { state = IDLE; out("X,rearmed"); return false; }
        if (phoneAck) return (now / 500) % 2 && now - alarmAt_ < 20000;   // phone runs the countdown: short local beeps
        if (now - alarmAt_ < c.phoneAckMs) return (now / 250) % 2;        // 15 s for the rider to cancel
        if (!fallback) { fallback = true; wantSos_ = true; out("F,%.5f,%.5f", lat, lon); }
        return true;                                                         // continuous siren to draw bystanders
    }
    return false;
  }

  // True once, when the unit must send the SOS itself (SMS and/or Wi-Fi).
  bool takeSos() { bool w = wantSos_; wantSos_ = false; return w; }
  // Seconds since 1970 of the crash, if the phone ever told us the time; else 0.
  uint32_t crashEpoch(uint32_t now) const { return phoneEpoch ? phoneEpoch + (now - phoneEpochAt) / 1000 : 0; }
  const char* severity() const { return peakG >= 8 || candKmh >= 60 ? "critical" : "serious"; }

  State state = IDLE;
  float peakG = 0, tilt = 0, candKmh = 0, phoneKmh = 0;
  double lat = 0, lon = 0;
  bool phoneAck = false, phoneCancel = false, fallback = false, havePhone = false;
  float grav[3] = {0, 0, 1};

 private:
  Emit emit_; void* ctx_; Config c;
  float mag_[VIB_N]; int magIdx_ = 0;
  float candGrav_[3] = {0, 0, 1};
  uint32_t lastBeat_ = 0, candAt_ = 0, stillSince_ = 0, alarmAt_ = 0;
  uint32_t phoneAt = 0, phoneEpoch = 0, phoneEpochAt = 0, quietUntil_ = 0;
  float prevKmh_ = 0;
  bool wantSos_ = false;

  // ---- road bumps: potholes, speed breakers, rough patches -> "P,<p|s|r>,<g*10>,<kmh>" ----
  // The filter chain of the Pothole Patrol (Eriksson et al., MobiSys 2008) with Nericell's z-peak / z-sus bump
  // detectors (Mohan et al., SenSys 2008), cut down for a unit bolted to the frame: "up" does not change, so it is
  // learned once the frame is calm (parked at boot, or a smooth stretch of road) and then tracked slowly; no
  // phone-style reorientation is needed. lib/bump.js is the full phone version and explains each step.
  // About 150 bytes of state and no sample buffers. A bump during a crash check is held back until the check ends:
  // sent if it was not a crash ("X,upright" / "X,kept_moving"), dropped if it was. lib/unit-sim.js mirrors this.
  float bSm_[3] = {0, 0, 0}, bUp_[3] = {0, 0, 1}, bH_[3] = {0, 0, 0}, bKmh_[10] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
  float bV_ = 0, bZs_ = 0, bFloor_ = 0.05f, bFloorS_ = 0.03f, bGFloor_ = 0, bMaxKmh_ = 0;
  float bPeak_ = 0, bPos_ = 0, bDip_ = 0, bZsMax_ = 0, bHPeak_ = 0, bPendG_ = 0, bPendKmh_ = 0;
  uint32_t bT_ = 0, bCalm_ = 0, bOff_ = 0, bReady_ = 0, bFirst_ = 0, bLast_ = 0, bSEdge_ = 0, bSusAt_ = 0, bSus_ = 0;
  int bKmhI_ = 0, bStrong_ = 0;
  char bPend_ = 0;
  bool bOn_ = false, bUpOk_ = false, bHp_ = false, bGrp_ = false, bSAbove_ = false, bInDip_ = false;

  static float dot3(const float* u, const float* v) { return u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; }

  void bump(uint32_t now, const float* a) {
    uint32_t dms = now - bT_;
    if (!bOn_ || dms > 200) {   // first sample, or a gap in the samples: start again
      bOn_ = true; dms = 10; bUpOk_ = false; bCalm_ = 0; bOff_ = 0; bHp_ = false; bGrp_ = false;
      for (int i = 0; i < 3; i++) bSm_[i] = a[i];
    }
    bT_ = now;
    if (state == ALARM) bPend_ = 0;                                     // it was a crash, not a road bump
    if (state == IDLE && bPend_) { sendBump(bPend_, bPendG_, bPendKmh_); bPend_ = 0; }
    const float dt = (float)dms;
    float k = dt / 300.0f;
    if (k > 1) k = 1;
    for (int i = 0; i < 3; i++) bSm_[i] += k * (a[i] - bSm_[i]);      // 0.3 s average
    const float sn = sqrtf(dot3(bSm_, bSm_));
    const bool calm = fabsf(sn - 1) < 0.1f;                             // not braking, speeding up or bouncing
    if (!bUpOk_) {                                                      // learn "up": 1 s with the frame calm
      bCalm_ = calm ? bCalm_ + dms : 0;
      if (bCalm_ >= 1000) { for (int i = 0; i < 3; i++) bUp_[i] = bSm_[i] / sn; bUpOk_ = true; bReady_ = now + 1500; bHp_ = false; }
      return;
    }
    bOff_ = calm && dot3(bSm_, bUp_) / sn < 0.866f ? bOff_ + dms : 0;  // over 30 deg away for 0.5 s: on its side
    if (bOff_ >= 500) { bUpOk_ = false; bCalm_ = 0; bOff_ = 0; bGrp_ = false; return; }   // stand, or remounted
    if (calm && !bGrp_) {                                               // follow slow changes (5 s)
      k = dt / 5000.0f;
      for (int i = 0; i < 3; i++) bUp_[i] += k * (bSm_[i] / sn - bUp_[i]);
      const float un = sqrtf(dot3(bUp_, bUp_));
      for (int i = 0; i < 3; i++) bUp_[i] /= un;
    }
    // vertical and horizontal parts, each minus its own 1 s mean (high-pass: removes braking, turns, slopes)
    const float p = dot3(a, bUp_);
    float h[3];
    for (int i = 0; i < 3; i++) h[i] = a[i] - p * bUp_[i];
    if (!bHp_) { bHp_ = true; bV_ = p; for (int i = 0; i < 3; i++) bH_[i] = h[i]; bZs_ = 0; }
    k = dt / 1000.0f;
    bV_ += k * (p - bV_);
    float hd2 = 0;
    for (int i = 0; i < 3; i++) { bH_[i] += k * (h[i] - bH_[i]); const float d = h[i] - bH_[i]; hd2 += d * d; }
    const float z = p - bV_, az = fabsf(z), hd = sqrtf(hd2);
    k = dt / 40.0f;
    if (k > 1) k = 1;
    bZs_ += k * (z - bZs_);                                             // ~4 Hz smoothing for z-sus
    if (now < bReady_) return;

    const bool hit = az >= fmaxf(c.bumpTrigG, 6 * bFloor_), dip = bZs_ <= -fmaxf(c.bumpSusG, 4 * bFloorS_);
    if (!bGrp_ && (hit || dip)) {                                       // a new bump: everything until 0.7 s of quiet
      bGrp_ = true; bFirst_ = bLast_ = now; bPeak_ = bPos_ = bDip_ = bZsMax_ = bHPeak_ = 0; bStrong_ = 0; bSus_ = 0;
      bSAbove_ = bInDip_ = false; bGFloor_ = bFloor_; bMaxKmh_ = 0;
      for (int i = 0; i < 10; i++) if (bKmh_[i] > bMaxKmh_) bMaxKmh_ = bKmh_[i];   // fastest of the last ~10 s
    }
    k = dt / (bGrp_ ? 12000.0f : 4000.0f);                              // background vibration level
    bFloor_ += k * (fminf(az, 3 * bFloor_ + 0.02f) - bFloor_);
    bFloorS_ += k * (fminf(fabsf(bZs_), 3 * bFloorS_ + 0.01f) - bFloorS_);
    if (!bGrp_) return;
    if (hit || dip) bLast_ = now;
    const float kmh = phoneFresh(now) ? phoneKmh : 0;
    const bool strong = az >= fmaxf(fmaxf(c.bumpPotholeG, c.bumpPerKmhG * kmh), 10 * bGFloor_);   // pothole-sized hit
    if (strong && !bSAbove_ && (!bStrong_ || now - bSEdge_ >= 150)) { bStrong_++; bSEdge_ = now; }
    bSAbove_ = strong;
    if (az > bPeak_) bPeak_ = az;
    if (z > bPos_) bPos_ = z;
    if (-bZs_ > bDip_) bDip_ = -bZs_;
    if (bZs_ > bZsMax_) bZsMax_ = bZs_;
    if (hd > bHPeak_) bHPeak_ = hd;
    if (dip) {
      if (!bInDip_) { bInDip_ = true; bSusAt_ = now; }
      if (now - bSusAt_ + dms > bSus_) bSus_ = now - bSusAt_ + dms;
    } else bInDip_ = false;
    if (now - bLast_ >= c.bumpGapMs || now - bFirst_ >= 8000) { bGrp_ = false; bumpEnd(now, sn); }
  }

  void bumpEnd(uint32_t now, float sn) {
    if (!phoneFresh(now) || phoneKmh < c.bumpMinKmh) return;            // speed filter: parked, pushed, no GPS
    const float kmh = phoneKmh;
    if (dot3(bSm_, bUp_) / sn < 0.766f) return;                         // frame tilted over 40 deg: a fall, not a bump
    const float sharp = bPeak_ / fmaxf(fmaxf(bZsMax_, bDip_), 0.01f), sym = bPos_ / fmaxf(bDip_, 0.01f);
    const bool slowed = bMaxKmh_ - kmh >= 6;                           // rider slowed down for it
    char kind = 0;
    if (bStrong_ >= 5 && (float)(bLast_ - bFirst_) * kmh >= 54000.0f) kind = 'r';   // 5+ hard hits over 15+ m
    else if (kmh <= c.bumpBreakerMaxKmh && bSus_ >= c.bumpSusMs && sharp <= (slowed ? 2.05f : 1.45f) && sym <= 2.2f) kind = 's';   // z-sus
    else if (bPeak_ >= fmaxf(fmaxf(c.bumpPotholeG, c.bumpPerKmhG * kmh), 10 * bGFloor_)) kind = 'p';     // z-peak, speed-vs-z
    if (!kind || bHPeak_ > 1.8f * bPeak_) return;                       // xz-ratio: mostly sideways, a knock or a swerve
    if (state == IDLE) sendBump(kind, bPeak_, kmh);
    else if (state == CANDIDATE && (!bPend_ || bPeak_ > bPendG_)) { bPend_ = kind; bPendG_ = bPeak_; bPendKmh_ = kmh; }
  }
  void sendBump(char kind, float g, float kmh) { out("P,%c,%d,%d", kind, (int)(g * 10), (int)kmh); }

  float recentKmh() const { return phoneKmh > prevKmh_ ? phoneKmh : prevKmh_; }   // GPS lags: the higher of the last two reports
  bool phoneFresh(uint32_t now) const { return havePhone && now - phoneAt < c.phoneFreshMs; }
  bool wasMoving(uint32_t now) const {        // prefer phone GPS; fall back to road/engine vibration if the phone is silent
    if (phoneFresh(now)) return recentKmh() >= c.minSpeedKmh;
    return vibrationStd() >= c.vibrationStdG;
  }
  float vibrationStd() const {                // last ~2 s, leaving out the newest sample (the impact itself)
    const int skip = (magIdx_ + VIB_N - 1) % VIB_N, n = VIB_N - 1;
    float m = 0, s = 0;
    for (int i = 0; i < VIB_N; i++) if (i != skip) m += mag_[i];
    m /= n;
    for (int i = 0; i < VIB_N; i++) if (i != skip) s += (mag_[i] - m) * (mag_[i] - m);
    return sqrtf(s / n);
  }
  static float angleDeg(const float* u, const float* v) {
    float d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    float n = sqrtf(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]) * sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    if (n < 1e-6f) return 0;
    d /= n; d = d > 1 ? 1 : d < -1 ? -1 : d;
    return acosf(d) * 57.2958f;
  }
  void out(const char* fmt, ...) __attribute__((format(printf, 2, 3)));
};

}  // namespace rr

#include <stdarg.h>
inline void rr::CrashLogic::out(const char* fmt, ...) {
  char buf[48];
  va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof buf, fmt, ap); va_end(ap);
  if (emit_) emit_(buf, ctx_);
}
