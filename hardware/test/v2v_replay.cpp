// Replays a script (lib/v2v.js replayRun) through hardware/crash-unit/v2v_logic.h and prints what replayRun prints.
// Script lines:  b <ms> <id> <x> <y> <kmh> <hdg> <kind> <v 0|2> <brake> <decel> <ind L|R|-> <parked>   beacon heard (metres)
//                k <ms> <x> <y> <kmh> <hdg>                     tracker tick  -> "<ms> A,..."
//                e <id> <lat> <lon> <kmh> <hdg> <kind> <brake> <ind> <parked> <decel> <lean> <hop> <seq>  -> "E <hex>", "D ..."
//                x <hex>                                        decode raw bytes -> "D ..." or "D bad"
//                m <ms> <ax> <ay> <az> <gx> <gy> <gz> <kmh>    motion step   -> "<ms> M <brake> <decel*10> <ind> <parked> <lean>" on change
//                r <ms> <id> <seq> <hop> <ownId>                relay         -> "<ms> R <fresh> <relay>"
//                s <ms> <S,...>  phone message;  o <ms>         own position  -> "<ms> O <lat*1e7> <lon*1e7> <hdg*10> <fresh>"
// Build: g++ -std=c++17 -O2 -ffp-contract=off -I../crash-unit v2v_replay.cpp -o v2v_replay
#include "v2v_logic.h"
#include <iostream>
#include <sstream>
#include <string>

static double num(const std::string& s) { return strtod(s.c_str(), nullptr); }
static void dline(bool ok, const v2v::Info& b) {
  if (!ok) { printf("D bad\n"); return; }
  printf("D %lu %.0f %.0f %.0f %.0f %c %d %.0f %d %d %u\n", (unsigned long)b.id, v2v::rnd(b.lat * 1e7), v2v::rnd(b.lon * 1e7), v2v::rnd(b.kmh * 10),
         v2v::rnd(b.hdg * 10), b.kind, v2v::flagsOf(b), v2v::rnd(b.decel * 10), (int)b.lean, b.hop, (unsigned)b.seq);
}

int main() {
  v2v::Tracker tr; v2v::Motion mo; v2v::Relay re; v2v::Own own; std::string mPrev, line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line); std::string k; in >> k;
    std::string t[16]; int n = 0; while (n < 16 && in >> t[n]) n++;
    if (k == "b" && n >= 12) {
      v2v::Beacon b; b.id = (uint32_t)num(t[1]); b.x = num(t[2]); b.y = num(t[3]); b.kmh = num(t[4]); b.hdg = num(t[5]); b.kind = t[6][0];
      b.v2 = t[7] == "2"; b.brake = t[8] == "1"; b.decel = num(t[9]); b.ind = t[10] == "-" ? 0 : t[10][0]; b.parked = t[11] == "1";
      tr.hear(b, (uint32_t)num(t[0]));
    } else if (k == "k" && n >= 5) {
      v2v::OwnState o{num(t[1]), num(t[2]), num(t[3]), num(t[4])}; char m[24];
      v2v::message(tr.tick(o, (uint32_t)num(t[0])), m, sizeof m); printf("%s %s\n", t[0].c_str(), m);
    } else if (k == "e" && n >= 13) {
      v2v::Info b; b.id = (uint32_t)num(t[0]); b.lat = num(t[1]); b.lon = num(t[2]); b.kmh = num(t[3]); b.hdg = num(t[4]); b.kind = t[5][0];
      b.brake = t[6] == "1"; b.ind = t[7] == "-" ? 0 : t[7][0]; b.parked = t[8] == "1"; b.decel = num(t[9]); b.lean = num(t[10]); b.hop = (int)num(t[11]); b.seq = (uint16_t)num(t[12]);
      uint8_t u[v2v::LEN]; v2v::encode(b, u);
      printf("E "); for (int i = 0; i < v2v::LEN; i++) printf("%02x", u[i]); printf("\n");
      v2v::Info d; dline(v2v::decode(u, v2v::LEN, d), d);
    } else if (k == "x" && n >= 1) {
      uint8_t u[64]; int len = 0; for (size_t i = 0; i + 1 < t[0].size() && len < 64; i += 2) u[len++] = (uint8_t)strtol(t[0].substr(i, 2).c_str(), nullptr, 16);
      v2v::Info d; dline(v2v::decode(u, len, d), d);
    } else if (k == "m" && n >= 8) {
      mo.step((uint32_t)num(t[0]), num(t[1]), num(t[2]), num(t[3]), num(t[4]), num(t[5]), num(t[6]), num(t[7]));
      char s[48]; char ind = mo.ind();
      snprintf(s, sizeof s, "%d %.0f %c %d", mo.brake ? 1 : 0, v2v::rnd(mo.decel() * 10), ind ? ind : '-', mo.parked ? 1 : 0);
      if (mPrev != s) { printf("%s M %s %.0f\n", t[0].c_str(), s, v2v::rnd(mo.lean) == 0 ? 0.0 : v2v::rnd(mo.lean)); mPrev = s; }
    } else if (k == "r" && n >= 5) {
      bool fresh, relay; re.accept((uint32_t)num(t[0]), (uint32_t)num(t[1]), (uint16_t)num(t[2]), (int)num(t[3]), (uint32_t)num(t[4]), fresh, relay);
      printf("%s R %d %d\n", t[0].c_str(), fresh ? 1 : 0, relay ? 1 : 0);
    } else if (k == "s" && n >= 2) own.onPhoneMessage((uint32_t)num(t[0]), t[1].c_str());
    else if (k == "o" && n >= 1) {
      uint32_t now = (uint32_t)num(t[0]); double la, lo; own.position(now, la, lo);
      printf("%s O %.0f %.0f %.0f %d\n", t[0].c_str(), v2v::rnd(la * 1e7), v2v::rnd(lo * 1e7), v2v::rnd(own.hdg * 10), own.fresh(now) ? 1 : 0);
    }
  }
  return 0;
}
