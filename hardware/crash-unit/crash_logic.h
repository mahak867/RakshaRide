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
 *   "P,<k>,<sev>,<g*10>,<kmh>"         road bump (bump_logic.h): k = p pothole | s speed breaker, sev 1..3 (low..high),
 *                                      sent 2.5 s after the bump; the phone places it on its GPS track
 *   "P,r,<sev>,<g*10>,<kmh>,<metres>"  rough stretch of road and its length, sent about 1.5 s after it ends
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
      if (n >= 1) { prevKmh_ = phoneFresh(now) ? phoneKmh : 0; phoneKmh = k; phoneAt = now; havePhone = true; }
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
