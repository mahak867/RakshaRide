// Runs crash_logic.h on a laptop. Reads a scenario on stdin, prints what the unit would do.
// Scenario lines:  a <ms> <ax_g> <ay_g> <az_g> <button 0|1>   accelerometer sample
//                  p <ms> <message>                           phone -> unit message (S,..  A  X)
//                  r <prefix> <reply>                         auto-reply: when the unit sends a message starting
//                                                             with <prefix>, the phone answers <reply> at once
// Output lines:    <ms> <message>         every message the unit sends (H, K, X, C, F, and P for road bumps)
//                  <ms> BUZZ on|off       buzzer changes
//                  <ms> SOS <lat>,<lon> <severity>   the unit sends the SOS itself (SMS / Wi-Fi)
// Build: g++ -std=c++17 -O2 -ffp-contract=off -I../crash-unit replay.cpp -o replay
// Scenarios: lib/unit-sim.js scenario() (crashes, knocks) and roadScenario() (SYNTHETIC frame-mounted rides with
// potholes, speed breakers, rough patches) build them; tests/unit.test.js runs them here and through the JS port.
#include "crash_logic.h"
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Ctx { uint32_t now = 0; std::vector<std::pair<std::string, std::string>> rules; std::vector<std::string> pending; };

static void emit(const char* msg, void* p) {
  Ctx* c = static_cast<Ctx*>(p);
  printf("%lu %s\n", (unsigned long)c->now, msg);
  for (auto& r : c->rules) if (std::string(msg).rfind(r.first, 0) == 0) c->pending.push_back(r.second);
}

int main() {
  Ctx ctx; rr::CrashLogic logic(emit, &ctx);
  std::string line; bool buzz = false;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line); std::string k; in >> k;
    if (k == "r") { std::string a, b; in >> a >> b; ctx.rules.push_back({a, b}); }
    else if (k == "p") { uint32_t t; std::string m; in >> t >> m; ctx.now = t; logic.onPhoneMessage(t, m.c_str()); }
    else if (k == "a") {
      uint32_t t; float x, y, z; int b; in >> t >> x >> y >> z >> b; ctx.now = t;
      bool on = logic.step(t, x, y, z, b != 0);
      if (on != buzz) { buzz = on; printf("%lu BUZZ %s\n", (unsigned long)t, on ? "on" : "off"); }
      for (auto& m : ctx.pending) logic.onPhoneMessage(t, m.c_str());
      ctx.pending.clear();
      if (logic.takeSos()) printf("%lu SOS %.5f,%.5f %s\n", (unsigned long)t, logic.lat, logic.lon, logic.severity());
    }
  }
}
