#!/usr/bin/env bash
# Builds the crash-unit firmware with WOKWI_SIM 1 into hardware/wokwi/build/ for Wokwi for VS Code or wokwi-cli.
# Needs: arduino-cli with the esp32:esp32 core. The real-board sketch is not changed (it is copied, then the copy is edited).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp -r "$here/../crash-unit" "$work/crash-unit"
sed -i "s/#define WOKWI_SIM 0 /#define WOKWI_SIM 1 /" "$work/crash-unit/crash-unit.ino"
grep -q "#define WOKWI_SIM 1 " "$work/crash-unit/crash-unit.ino"
arduino-cli compile -b "${1:-esp32:esp32:esp32}" --output-dir "$here/build" "$work/crash-unit"
ls -l "$here/build"
