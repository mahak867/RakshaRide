#!/usr/bin/env bash
# Compiles the crash-unit firmware in its three configurations with arduino-cli.
# Needs: arduino-cli with the esp32:esp32 core installed. Usage: hardware/compile-all.sh [fqbn-base]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
fqbn="${1:-esp32:esp32:esp32}"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
fail=0
for cfg in "0 0 default" "1 0 default" "0 1 huge_app"; do
  set -- $cfg
  rm -rf "$work/crash-unit"; cp -r "$here/crash-unit" "$work/crash-unit"
  sed -i "s/#define USE_SIM800 0/#define USE_SIM800 $1/; s/#define USE_WIFI   0/#define USE_WIFI   $2/" "$work/crash-unit/crash-unit.ino"
  echo "== USE_SIM800=$1 USE_WIFI=$2 (partition: $3)"
  if out=$(arduino-cli compile -b "$fqbn:PartitionScheme=$3" --warnings all "$work/crash-unit" 2>&1); then
    echo "$out" | grep -E "Sketch uses|Global variables"
  else
    echo "$out" | grep -E "error|crash-unit" | head -30; fail=1
  fi
done
exit $fail
