#!/bin/sh
# Unpack a downloaded public dataset into data/public/<id>/raw/ and run the REAL DATA false-alarm test.
#   sh tools/fetch-real-data.sh scooter-marrakech ~/Downloads/<the zip you downloaded>
#   sh tools/fetch-real-data.sh uah-driveset ~/Downloads/<the zip you downloaded>
# Download the zip yourself in a browser first (check the licence). Never runs anything that came in the zip.
set -eu
ds="${1:-}"; zip="${2:-}"
case "$ds" in
  scooter-marrakech) page="https://data.mendeley.com/datasets/ydxdfm547d/1" ;;
  uah-driveset) page="https://www.robesafe.uah.es/personal/eduardo.romera/uah-driveset/" ;;
  *) echo "usage: sh tools/fetch-real-data.sh scooter-marrakech|uah-driveset <downloaded.zip>"; exit 1 ;;
esac
if [ -z "$zip" ]; then echo "Download the zip from $page (check the licence), then run again with its path."; exit 0; fi
[ -f "$zip" ] || { echo "no file at $zip"; exit 1; }
repo="$(cd "$(dirname "$0")/.." && pwd)"
raw="$repo/data/public/$ds/raw"
rm -rf "$raw"; mkdir -p "$raw"
if command -v sha256sum >/dev/null; then sha256sum "$zip"; else shasum -a 256 "$zip"; fi
unzip_to() { if command -v unzip >/dev/null; then unzip -q -o "$1" -d "$2"; else python3 -I -m zipfile -e "$1" "$2"; fi; }
unzip_to "$zip" "$raw"
find "$raw" -name '*.zip' | while read -r z; do unzip_to "$z" "${z%.zip}"; done
cd "$repo" && node tools/eval-real-rides.js --dataset "$ds"
echo "Done. Commit results/REAL-RIDES.md, results/real-rides.json and data/public/$ds/SHA256SUMS (never raw/)."
