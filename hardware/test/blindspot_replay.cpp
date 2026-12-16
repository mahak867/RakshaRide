// Replays a scenario script (lib/blindspot.js replayScript) through hardware/truck-unit/blindspot_logic.h and prints
// what lib/blindspot.js replayOutput prints. Build: g++ -O2 -ffp-contract=off -o bsr blindspot_replay.cpp
#include <stdio.h>
#include <stdlib.h>
#include "../truck-unit/blindspot_logic.h"

static void onEvent(const bs::Event& e, void*) { printf("%u Z %c %d %d %d\n", (unsigned)e.t, e.zone, e.level, e.src, e.n); }

int main() {
  bs::Node nodes[bs::MAX_NODES]; int nN = 0; bool started = false; bs::Core core;
  char line[256];
  while (fgets(line, sizeof line, stdin)) {
    char cmd = line[0];
    if (cmd == 'n') {
      char name[8], zone; float en, ex; int depth;
      if (sscanf(line + 2, "%7s %c %f %f %d", name, &zone, &en, &ex, &depth) == 5 && nN < bs::MAX_NODES) {
        bs::Node& n = nodes[nN++]; snprintf(n.name, sizeof n.name, "%.3s", name); n.z = bs::zoneIndex(zone); n.enter = en; n.exit = ex; n.depth = depth;
      }
      continue;
    }
    if (!started) { core.begin(nodes, nN, onEvent, nullptr); started = true; }
    unsigned t; float kmh; int a, b, c; unsigned long id;
    if (cmd == 'v' && sscanf(line + 2, "%u %f %d %d", &t, &kmh, &a, &b) == 4) core.setTruck(kmh, a, b != 0);
    else if (cmd == 'b' && sscanf(line + 2, "%u %d %lu %d %f", &t, &a, &id, &b, &kmh) == 5) core.observe(t, a, (uint32_t)id, b, kmh);
    else if (cmd == 's' && sscanf(line + 2, "%u %d %d", &t, &a, &c) == 3) core.sonar(t, a, c);
    else if (cmd == 'k' && sscanf(line + 2, "%u", &t) == 1) {
      core.tick(t);
      uint32_t ids[bs::MAX_RIDERS]; char zs[bs::MAX_RIDERS]; int ls[bs::MAX_RIDERS];
      int k = core.riderWarnings(ids, zs, ls, bs::MAX_RIDERS);
      for (int i = 0; i < k; i++) printf("%u W %u %c %d\n", t, (unsigned)ids[i], zs[i], ls[i]);
    }
  }
  return 0;
}
