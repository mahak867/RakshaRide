# Unpack a downloaded public dataset into data/public/<id>/raw/ and run the REAL DATA false-alarm test.
# Windows PowerShell 5+ (built in). Needs Node 18+. Download the zip yourself in a browser first (check the licence).
#   powershell -ExecutionPolicy Bypass -File tools\fetch-real-data.ps1 -Dataset scooter-marrakech -Zip "C:\Users\me\Downloads\<the zip you downloaded>"
#   powershell -ExecutionPolicy Bypass -File tools\fetch-real-data.ps1 -Dataset uah-driveset -Zip "C:\Users\me\Downloads\<the zip you downloaded>"
# Without -Zip it opens the dataset page so you can download it. It never runs anything that came in the zip.
param(
  [Parameter(Mandatory = $true)][ValidateSet("scooter-marrakech", "uah-driveset")][string]$Dataset,
  [string]$Zip
)
$ErrorActionPreference = "Stop"
$pages = @{
  "scooter-marrakech" = "https://data.mendeley.com/datasets/ydxdfm547d/1"
  "uah-driveset"      = "https://www.robesafe.uah.es/personal/eduardo.romera/uah-driveset/"
}
$repo = Split-Path -Parent $PSScriptRoot
if (-not $Zip) {
  Write-Host "Opening the dataset page. Check the licence, download the zip, then run this again with -Zip <path>."
  Start-Process $pages[$Dataset]
  exit 0
}
if (-not (Test-Path $Zip)) { throw "No file at $Zip" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js 18+ is needed: https://nodejs.org" }
$raw = Join-Path $repo "data\public\$Dataset\raw"
if (Test-Path $raw) { Write-Host "Emptying $raw"; Remove-Item -Recurse -Force $raw }
New-Item -ItemType Directory -Force -Path $raw | Out-Null
Write-Host "SHA-256 of the zip: $((Get-FileHash -Algorithm SHA256 $Zip).Hash.ToLower())"
Expand-Archive -Path $Zip -DestinationPath $raw
# Some downloads hold zips inside the zip: unpack those next to themselves (still only data, never run).
Get-ChildItem -Path $raw -Recurse -Filter *.zip | ForEach-Object {
  Expand-Archive -Path $_.FullName -DestinationPath (Join-Path $_.DirectoryName $_.BaseName) -Force
}
Push-Location $repo
try {
  node tools/eval-real-rides.js --dataset $Dataset
  Write-Host "Done. Open results\REAL-RIDES.md. Commit it with results\real-rides.json and data\public\$Dataset\SHA256SUMS (never the raw folder)."
} finally { Pop-Location }
