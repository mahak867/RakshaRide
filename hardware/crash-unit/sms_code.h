// The SOS text message the crash unit sends with its SIM800L (one SMS, at most 160 GSM-7 characters):
//   GHC2|lat,lon|epoch_s|sev|blood|rider|CRC SOS road crash. Map: https://maps.google.com/?q=lat,lon
// CRC = CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) of everything from "GHC2" up to and including the "|" before
// it, as 4 upper-case hex digits. The same text as encodeSms() in lib/triage.js; tests/sms-gateway.test.js compiles
// hardware/test/sms_replay.cpp and checks that both print exactly the same thing. The checksum catches an SMS that
// was garbled or cut on the way; it is not a signature (anyone who knows the format can compute it).
#pragma once
#include <stdint.h>
#include <stdio.h>
#include <string.h>

namespace rr {

inline uint16_t smsCrc16(const char* s, size_t n) {
  uint16_t c = 0xFFFF;
  for (size_t i = 0; i < n; i++) {
    c ^= (uint16_t)((uint8_t)s[i]) << 8;
    for (int k = 0; k < 8; k++) c = (c & 0x8000) ? (uint16_t)((c << 1) ^ 0x1021) : (uint16_t)(c << 1);
  }
  return c;
}

// Copies v into out keeping only the characters the code allows ("-" when nothing is left).
inline void smsField(char* out, size_t cap, const char* v, bool rider) {
  size_t n = 0;
  for (const char* p = v ? v : ""; *p && n + 1 < cap; p++) {
    char ch = *p;
    bool okc = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-' || (rider ? ch == '_' : ch == '+');
    if (okc) out[n++] = ch;
  }
  if (n == 0) out[n++] = '-';
  out[n] = 0;
}

// Writes the whole SMS into out (cap 161 is enough). sev is 'C', 'S' or 'M'. Returns its length, or 0 if it did not fit.
inline size_t formatSosSms(char* out, size_t cap, double lat, double lon, unsigned long epochS, char sev, const char* blood, const char* rider) {
  char b[5], r[21], ll[48];
  smsField(b, sizeof b, blood, false);
  smsField(r, sizeof r, rider, true);
  snprintf(ll, sizeof ll, "%.5f,%.5f", lat, lon);
  int h = snprintf(out, cap, "GHC2|%s|%lu|%c|%s|%s|", ll, epochS, sev, b, r);
  if (h <= 0 || (size_t)h >= cap) { if (cap) out[0] = 0; return 0; }
  int n = snprintf(out + h, cap - h, "%04X SOS road crash. Map: https://maps.google.com/?q=%s", (unsigned)smsCrc16(out, (size_t)h), ll);
  if (n <= 0 || (size_t)(h + n) >= cap) { out[0] = 0; return 0; }
  return (size_t)(h + n);
}

}  // namespace rr
