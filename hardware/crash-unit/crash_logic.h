/*
 * Fall Guard crash unit: detection logic with no hardware dependencies.
 *
 * The firmware (crash-unit.ino) feeds it accelerometer samples and phone messages.
 * The same file compiles on a laptop (hardware/test/), so the logic is tested
 * without a board, and lib/unit-sim.js is a line-by-line JavaScript port of it.
 *
 * Two stages, the same as lib/detector.js:
 *   1. impact >= 4 g while the bike was moving (phone GPS speed >= 15 km/h, or road/engine vibration if the phone is silent)
 *   2. within 6 s: frame tilted >= 50 deg from its riding attitude AND still for 2.5 s  -> CRASH
 *
 * Bike-down route (no 4 g hit needed: a bike that slides down rarely gives one), as the "lean" route of lib/detector.js:
 *   the bike was moving in the last 3 s, then its riding "up" direction reads half of gravity or less (60 deg over, or more)
 *   for 0.5 s, and within 15 s it lies still, still 50 deg over or more, for 2.5 s  -> CRASH (the same "C" message)
 *   Tilt here is measured along the learned "up" direction against 1 g, and "still" against the reading's own average,
 *   so a small calibration error, or one dead sensor axis, does not hide a bike on its side.
 *
 * Ask-first route (a rider thrown off a bike that stays upright, which no tilt rule can see), as the "checkin" route of
 * lib/detector.js with the same limits: a sideways jolt of 2.5 g or more while riding, the bike has stopped within 3 s,
 *   and it stays stopped for 10 s  -> "Q", NOT a crash: the phone asks "Are you OK?". With no phone the unit beeps for
 *   45 s, three times as long as for a crash, and sends the SOS only if nobody presses the button. Riding off again at
 *   15 km/h or more by the phone's GPS withdraws the question (X,rode_on).
 *
 * Messages it emits (device -> phone, each fits one 20-byte BLE packet):
 *   "H,<uptime_s>"          heartbeat every 5 s
 *   "K,<g*10>"              impact candidate, checking
 *   "X,<reason>"            rejected or cancelled: not_moving | upright | kept_moving | cancelled | rearmed
 *   "C,<g*10>,<tilt>,<kmh>" crash confirmed
 *   "Q,<g*10>,<kmh>"        hard sideways hit, then stopped upright: ask the rider first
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
  float downCos = 0.5f, uprightCos = 0.866f, downTiltCos = 0.643f;   // cosines of 60, 30 and 50 deg
  uint32_t downHoldMs = 500, downWindowMs = 15000, movingWithinMs = 3000, learnMs = 3000, relearnMs = 10000, vibRideMs = 1000, rideOnMs = 5000;
  bool downRoute = true;
  float askJoltG = 2.5f;
  uint32_t askStopMs = 3000, askHoldMs = 10000, askAckMs = 45000;
  bool askRoute = true;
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

    if (c.downRoute && state != ALARM && bikeDown(now, a, g)) {
      state = ALARM; alarmAt_ = now; phoneAck = phoneCancel = false; fallback = false; wantSos_ = false;
      peakG = downPeak_; candKmh = downKmh_; asking = false; joltAt_ = 0;
      out("C,%d,%d,%d", (int)(peakG * 10), (int)tilt, (int)candKmh);
      return false;
    }
    if (c.askRoute && state != ALARM && hitUpright(now, a, g)) {
      state = ALARM; alarmAt_ = now; phoneAck = phoneCancel = false; fallback = false; wantSos_ = false;
      peakG = joltPeak_; candKmh = joltKmh_; asking = true; tilt = 0;
      endDown();
      out("Q,%d,%d", (int)(peakG * 10), (int)candKmh);
      return false;
    }

    switch (state) {
      case IDLE:
        if (g < 1.6f) for (int i = 0; i < 3; i++) grav[i] += 0.02f * (a[i] - grav[i]);   // learn riding attitude, ignore jolts
        if (g >= c.impactG && now >= quietUntil_) {
          if (!wasMoving(now)) { quietUntil_ = now + 1000; out("X,not_moving"); break; }   // one message per knock
          state = CANDIDATE; candAt_ = now; peakG = g; stillSince_ = 0;
          candKmh = phoneFresh(now) ? recentKmh() : 0; eventAt = now;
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
          endDown(); asking = false; joltAt_ = 0;
          out("C,%d,%d,%d", (int)(peakG * 10), (int)tilt, (int)candKmh);
        } else if (now - candAt_ > c.confirmMs) { state = IDLE; out("X,kept_moving"); }
        break;
      }

      case ALARM:
        if (button || phoneCancel) { state = IDLE; out("X,cancelled"); return false; }
        if (now - alarmAt_ > c.rearmMs) { state = IDLE; out("X,rearmed"); return false; }
        if (asking && phoneFresh(now) && phoneKmh >= c.minSpeedKmh) { state = IDLE; out("X,rode_on"); return false; }
        if (phoneAck) return (now / 500) % 2 && now - alarmAt_ < 20000;   // phone runs the countdown: short local beeps
        if (now - alarmAt_ < (asking ? c.askAckMs : c.phoneAckMs)) return (now / 250) % 2;   // 15 s for the rider to cancel, 45 s if we only ask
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
  bool asking = false;    // in ALARM: true if this is only a question ("Q"), not a confirmed crash
  float grav[3] = {0, 0, 1};
  uint32_t eventAt = 0;   // when the impact, or the going down, behind the latest crash began

 private:
  Emit emit_; void* ctx_; Config c;
  float mag_[VIB_N]; int magIdx_ = 0;
  float candGrav_[3] = {0, 0, 1};
  uint32_t lastBeat_ = 0, candAt_ = 0, stillSince_ = 0, alarmAt_ = 0;
  uint32_t phoneAt = 0, phoneEpoch = 0, phoneEpochAt = 0, quietUntil_ = 0;
  float prevKmh_ = 0;
  bool wantSos_ = false;
  // bike-down route
  float lp_[3] = {0, 0, 1}, up_[3] = {0, 0, 1}, downPeak_ = 0, downKmh_ = 0, lastKmh_ = 0, learnSum_[3] = {0, 0, 0};
  int learnN_ = 0;
  uint32_t learnSince_ = 0, rideAt_ = 0, rideMs_ = 0, movedAt_ = 0, downSince_ = 0, downAt_ = 0, downStill_ = 0;
  bool haveUp_ = false, moved_ = false;

  // ask-first route
  float joltPeak_ = 0, joltKmh_ = 0;
  uint32_t joltAt_ = 0, stopAt_ = 0;

  // One sample of the ask-first route. True when the bike took a hard sideways hit while riding, stopped, and stayed stopped.
  // Runs after bikeDown, which learns "up" and when the bike last rode.
  bool hitUpright(uint32_t now, const float* a, float g) {
    if (!haveUp_) { joltAt_ = 0; return false; }
    if (!joltAt_ || now - joltAt_ < 300) {
      float n = sqrtf(up_[0] * up_[0] + up_[1] * up_[1] + up_[2] * up_[2]), along = 0, side = 0;
      for (int i = 0; i < 3; i++) along += (a[i] - up_[i]) * up_[i] / n;
      for (int i = 0; i < 3; i++) { float d = a[i] - up_[i] - along * up_[i] / n; side += d * d; }
      if (!joltAt_) {
        if (sqrtf(side) < c.askJoltG || !moved_ || now - movedAt_ > c.movingWithinMs) return false;
        joltAt_ = now ? now : 1; stopAt_ = 0; joltPeak_ = g; joltKmh_ = lastKmh_;
      }
      if (g > joltPeak_) joltPeak_ = g;
    }
    float dev = 0;
    for (int i = 0; i < 3; i++) { float d = a[i] - lp_[i]; dev += d * d; }
    bool slow = phoneFresh(now) ? phoneKmh < 5 : sqrtf(dev) < c.stillDevG;
    if (!slow) { stopAt_ = 0; if (now - joltAt_ > c.askStopMs) joltAt_ = 0; return false; }   // rode on, or rode off again
    if (!stopAt_) stopAt_ = now ? now : 1;
    if (now - stopAt_ < c.askHoldMs) return false;
    uint32_t began = joltAt_;
    joltAt_ = 0;
    if (!phoneFresh(now) && vibrationStd() >= c.vibrationStdG) return false;   // alone: a very smooth road is still a road
    eventAt = began;
    return true;
  }

  void endDown() { downSince_ = downAt_ = downStill_ = 0; moved_ = false; }   // the bike has to ride again before this route can fire again
  // One sample of the bike-down route. True when the bike went down while riding and now lies still.
  bool bikeDown(uint32_t now, const float* a, float g) {
    float dev = 0;
    for (int i = 0; i < 3; i++) { lp_[i] += 0.04f * (a[i] - lp_[i]); float d = a[i] - lp_[i]; dev += d * d; }
    dev = sqrtf(dev);
    bool moving = !downAt_ && wasMoving(now);
    if (!haveUp_) {                              // the unit can be mounted any way round: learn "up" as the average of 3 s that comes to about 1 g
      if (!learnSince_) { learnSince_ = now ? now : 1; learnN_ = 0; for (int i = 0; i < 3; i++) learnSum_[i] = 0; }
      for (int i = 0; i < 3; i++) learnSum_[i] += a[i];
      learnN_++;
      if (now - learnSince_ < c.learnMs) return false;
      float mean[3], mm = 0;
      for (int i = 0; i < 3; i++) { mean[i] = learnSum_[i] / learnN_; mm += mean[i] * mean[i]; }
      learnSince_ = 0;
      if (fabsf(sqrtf(mm) - 1.0f) > 0.15f) return false;   // tumbling or a hard corner: try the next 3 s
      memcpy(up_, mean, sizeof up_); haveUp_ = true;
    }
    float n = sqrtf(up_[0] * up_[0] + up_[1] * up_[1] + up_[2] * up_[2]);
    if (n < 0.5f) { haveUp_ = false; learnSince_ = 0; return false; }
    float cu = (lp_[0] * up_[0] + lp_[1] * up_[1] + lp_[2] * up_[2]) / n;   // gravity left along "up", in g: 1 upright, 0 on its side
    if (moving && cu >= c.uprightCos) {
      if (now - rideAt_ > c.relearnMs) rideMs_ = 0;
      rideMs_ += now - rideAt_ > 20 ? 0 : now - rideAt_; rideAt_ = now;
      if (phoneFresh(now) || rideMs_ >= c.vibRideMs) { moved_ = true; movedAt_ = now; }   // alone, a knock that tips a parked bike over also shakes it: ask for 1 s of road vibration in all, with no 10 s gap
      lastKmh_ = phoneFresh(now) ? recentKmh() : 0;
      if (fabsf(g - 1.0f) < 0.3f) for (int i = 0; i < 3; i++) up_[i] += 0.005f * (lp_[i] - up_[i]);
    }
    if (moving && !downSince_ && cu < c.uprightCos) {   // riding for 10 s in another attitude: it was learned lying down, or the unit was moved
      if (!learnSince_) learnSince_ = now ? now : 1;
      if (now - learnSince_ >= c.relearnMs) { haveUp_ = false; learnSince_ = 0; moved_ = false; return false; }
    } else learnSince_ = 0;
    if (!downAt_) {
      if (cu > c.downCos) { downSince_ = 0; return false; }
      if (!downSince_) {
        if (!moved_ || now - movedAt_ > c.movingWithinMs) return false;
        downSince_ = now ? now : 1; downPeak_ = g; downKmh_ = lastKmh_;
      }
      if (g > downPeak_) downPeak_ = g;
      if (now - downSince_ < c.downHoldMs) return false;
      downAt_ = downSince_; downStill_ = 0;
    }
    if (g > downPeak_) downPeak_ = g;
    float over = downKmh_ * 0.75f; if (over < c.minSpeedKmh) over = c.minSpeedKmh;
    if ((phoneFresh(now) && now - downAt_ >= c.rideOnMs && phoneKmh >= over) || now - downAt_ > c.downWindowMs) {   // rode on (the unit came loose), or never lay still
      endDown(); return false;
    }
    if (dev >= c.stillDevG || (phoneFresh(now) && phoneKmh >= 5)) { downStill_ = 0; return false; }
    if (!downStill_) downStill_ = now ? now : 1;
    if (now - downStill_ < c.stillMs) return false;
    uint32_t began = downAt_;
    endDown();
    if (cu > c.downTiltCos) return false;          // picked up again
    float d = cu > 1 ? 1 : cu < -1 ? -1 : cu;
    tilt = acosf(d) * 57.2958f; eventAt = began;
    return true;
  }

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
