// Runs bump_logic.h on a laptop. Reads a scenario on stdin (the same format as replay.cpp), prints every event.
// Scenario lines:  a <ms> <ax_g> <ay_g> <az_g> <button 0|1>   accelerometer sample (button ignored)
//                  p <ms> <message>                           phone -> unit message (only S,.. matters here)
// Output lines:    <ms> E <kind> <sev> <peak*1000> <kmh*10> <t0> <t1> <tRef> <len*100> <zMax*1000> <zMin*1000>
//                       <dip*1000> <sgn> <hMax*1000> <smooth*1000> <sym*1000> <echo*1000> <durMs> <rms*1000> <jolts> <blocks>
//                  <ms> P,...     the BLE message, for accepted events
// lib/bump.js runUnitScenario() prints exactly the same; tests/bump.test.js compares them.
// Build: g++ -std=c++17 -O2 -I../crash-unit bump_replay.cpp -o bump_replay
#include "bump_logic.h"
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>

static void emit(const rr::BumpEvent& o, void*) {
  printf("%lu E %c %d %d %d %lu %lu %lu %d %d %d %d %d %d %d %d %d %ld %d %ld %ld\n", (unsigned long)o.at, o.kind, (int)o.sev,
         (int)(o.peakG * 1000.0f), (int)(o.kmh * 10.0f), (unsigned long)o.t0, (unsigned long)o.t1, (unsigned long)o.tRef, (int)(o.lenM * 100.0f),
         (int)(o.zMax * 1000.0f), (int)(o.zMin * 1000.0f), (int)(o.dip * 1000.0f), (int)o.sgn, (int)(o.hMax * 1000.0f), (int)(o.smooth * 1000.0f),
         (int)(o.sym * 1000.0f), (int)(o.echo * 1000.0f), (long)o.durMs, (int)(o.rmsRatio * 1000.0f), (long)o.jolts, (long)o.blocks);
  char buf[24];
  if (rr::bumpMessage(o, buf, sizeof buf)) printf("%lu %s\n", (unsigned long)o.at, buf);
}

int main() {
  rr::BumpCore core(emit, nullptr);
  rr::PhoneSpeed speed;
  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line); std::string k; in >> k;
    if (k == "p") { uint32_t t; std::string m; in >> t >> m; speed.onPhoneMessage(t, m.c_str()); }
    else if (k == "a") { uint32_t t; float x, y, z; int b; in >> t >> x >> y >> z >> b; core.step(t, x, y, z, speed.kmh(t)); }
  }
}
