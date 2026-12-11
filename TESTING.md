# Field-test protocol

The lab numbers in [results/RESULTS.md](results/RESULTS.md) come from simulated motion traces. The scoring rules ask for
honest results "including night, rain, rural", so this protocol measures the one number simulations cannot give:
**how often RakshaRide raises a crash alarm on a normal ride (false alarms per 100 km)**, and how it treats real
potholes, speed breakers and phone drops.

**Never stage a crash on a moving bike.** Real crash detection is measured on the bench and in simulation only.

## What you need
- A phone with the rider app open (`npm start`, then open `http://<laptop-ip>:8080` on the phone, or use the live demo link).
- Optional: the crash unit with a USB cable to a laptop for bench logging (see below).
- A pillion rider to tap the labels. The rider must never touch the phone while riding.

## Ride logs (phone)
1. Open card **06 Field test**, tick **Record this ride**, pick where the phone is: pocket, handlebar holder, bag or tank bag.
2. Tap **Start ride**. Ride normally. The pillion taps **Pothole**, **Speed breaker**, **Bump** right after each one.
3. Tap **Stop**, then **Download CSV**. The app shows a quick summary straight away.
4. Put the CSV in `data/rides/` and run:
   ```bash
   node tools/replay-rides.js
   ```
   This writes [results/RIDES.md](results/RIDES.md): distance, time, crash alarms on normal riding, false alarms per 100 km,
   and for each label how often the detector saw an impact and whether it wrongly called a crash.
5. Commit the CSVs and RIDES.md. Ride logs contain GPS positions: only commit your own rides, and trim the first and
   last 300 m (your home) if you want.

## Coverage to aim for before submission
| Condition | Minimum | Why |
|---|---|---|
| City traffic, day | 20 km | the main use case |
| Rural / broken road | 10 km | potholes are the hardest false-alarm case |
| Night | 5 km | GPS and riding behaviour change |
| Rain or wet road (if it rains) | 5 km | the rules ask for it; skip in heavy rain, safety first |
| Each phone position (pocket, holder, bag) | 5 km each | the detector must work wherever the phone is |
| Labelled speed breakers | 20 | most common big bump |
| Phone drops on the ground, bike stopped | 10 | must say "not moving", never a crash |

Report what you actually rode, including gaps. A table with 0 rows for rain is more honest than a missing row.

## Crash unit bench log (USB)
1. Flash the unit (see [hardware/README.md](hardware/README.md)), connect USB, open a serial terminal at 115200 baud.
2. Type `S,40,20.2997,85.8626,0` (pretend the bike moves at 40 km/h), then `D,1` to start logging.
3. Knock the bench, drop the unit on a cushion, tip it over. Type `D,0` to stop.
4. Save the output as `data/rides/unit-bench-<date>.csv` (lines starting with `#` are unit messages and are ignored),
   then run `node tools/replay-rides.js`. On Linux or macOS you can capture straight to a file:
   ```bash
   stty -F /dev/ttyUSB0 115200 raw && cat /dev/ttyUSB0 > data/rides/unit-bench.csv
   ```
   On a Mac the port is `/dev/cu.usbserial-*` and the flag is `-f` instead of `-F`.

## Automated checks
```bash
npm test                                                  # 31 unit, API, detector and firmware-parity tests
node tools/evaluate.js                                    # regenerates results/RESULTS.md (simulation)
node tools/build-static.js && node tools/test-pages.js    # builds and checks the GitHub Pages live demo in Chromium
hardware/compile-all.sh                                   # compiles the firmware (needs arduino-cli + esp32 core)
```
