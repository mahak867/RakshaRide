// Runs sms_code.h on a laptop. Each stdin line: <lat> <lon> <epoch_s> <C|S|M> <blood|-> <rider|->
// Prints the SMS the crash unit would send (empty line if it did not fit).
// Build: g++ -std=c++17 -O2 -I../crash-unit sms_replay.cpp -o sms_replay
#include "sms_code.h"
#include <iostream>
#include <sstream>
#include <string>

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line); double lat, lon; unsigned long ep; char sev; std::string blood, rider;
    if (!(in >> lat >> lon >> ep >> sev >> blood >> rider)) continue;
    char msg[161];
    rr::formatSosSms(msg, sizeof msg, lat, lon, ep, sev, blood.c_str(), rider.c_str());
    printf("%s\n", msg);
  }
  return 0;
}
