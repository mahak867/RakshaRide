#!/usr/bin/env bash
# Compiles the crash-unit firmware in its seven configurations with arduino-cli (plain, SIM800L, Wi-Fi, plain without the
# Bluetooth carry-out of the crash record, ESP-NOW V2V alone and with Wi-Fi, and the Wokwi simulator build).
# Needs: arduino-cli with the esp32:esp32 core installed. Usage: hardware/compile-all.sh [fqbn-base]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
fqbn="${1:-esp32:esp32:esp32}"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
fail=0
for cfg in "0 0 default 1 0 0" "1 0 default 1 0 0" "0 1 huge_app 1 0 0" "0 0 default 0 0 0" "0 0 huge_app 1 1 0" "0 1 huge_app 1 1 0" "0 0 default 1 0 1"; do
  set -- $cfg
  rm -rf "$work/crash-unit"; cp -r "$here/crash-unit" "$work/crash-unit"
  sed -i "s/#define USE_SIM800 0/#define USE_SIM800 $1/; s/#define USE_WIFI   0/#define USE_WIFI   $2/; s/#define USE_CARRYOUT 1/#define USE_CARRYOUT $4/; s/#define USE_V2V 0/#define USE_V2V $5/; s/#define WOKWI_SIM 0 /#define WOKWI_SIM $6 /" "$work/crash-unit/crash-unit.ino"
  echo "== USE_SIM800=$1 USE_WIFI=$2 USE_CARRYOUT=$4 USE_V2V=$5 WOKWI_SIM=$6 (partition: $3)"
  if out=$(arduino-cli compile -b "$fqbn:PartitionScheme=$3" --warnings all "$work/crash-unit" 2>&1); then
    echo "$out" | grep -E "Sketch uses|Global variables"
  else
    echo "$out" | grep -E "error|crash-unit" | head -30; fail=1
  fi
done
# SideSight truck unit (core 3.x BLEDevice API only for now): main unit and a receiver node
major=$(arduino-cli core list 2>/dev/null | awk '$1=="esp32:esp32"{print $2}' | cut -d. -f1)
if [ "${major:-3}" -ge 4 ]; then
  echo "== truck-unit: skipped on ESP32 core 4.x (written for the core 3.x Bluetooth API)"
else
  for role in ROLE_MAIN ROLE_NODE; do
    rm -rf "$work/truck-unit"; cp -r "$here/truck-unit" "$work/truck-unit"
    sed -i "s/#define ROLE ROLE_MAIN /#define ROLE $role /" "$work/truck-unit/truck-unit.ino"
    echo "== truck-unit $role (partition: huge_app)"
    if out=$(arduino-cli compile -b "$fqbn:PartitionScheme=huge_app" --warnings all "$work/truck-unit" 2>&1); then
      echo "$out" | grep -E "Sketch uses|Global variables"
    else
      echo "$out" | grep -E "error|truck-unit" | head -30; fail=1
    fi
  done
fi
exit $fail
