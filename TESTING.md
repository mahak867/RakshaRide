# Field-test protocol

The lab numbers in [results/RESULTS.md](results/RESULTS.md) come from simulated motion traces. The scoring rules ask for
honest results "including night, rain, rural", so this protocol measures the one number simulations cannot give:
**how often Fall Guard raises a crash alarm on a normal ride (false alarms per 100 km)**, and how it treats real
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
4. Run (add `--trim-m 300` if you started at home):
   ```bash
   node tools/import-results.js ride.csv --mount "holder"
   ```
   This writes [results/RIDES.md](results/RIDES.md): distance, time, crash alarms on normal riding, false alarms per 100 km,
   and for each label how often the detector saw an impact and whether it wrongly called a crash.
5. Commit the imported file in `data/rides/` and RIDES.md, never the original: a ride log contains GPS positions. The
   import blanks every latitude and longitude and keeps speed, distance and motion, so no route or home is published.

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
4. Save the whole Serial Monitor output to a file and run `node tools/import-results.js <file>`: the verdicts go to
   `results/BENCH.md` and the raw `D,1` rows are kept in `data/bench/` (a bench log is not a ride). On Linux or macOS
   you can capture straight to a file:
   ```bash
   stty -F /dev/ttyUSB0 115200 raw && cat /dev/ttyUSB0 > data/incoming/unit-bench.txt
   ```
   On a Mac the port is `/dev/cu.usbserial-*` and the flag is `-f` instead of `-F`.

## Phone bench mode (indoor, no ride)
The phone counterpart of typing `S,40,...` into the crash unit's Serial Monitor. It checks, on a real phone sensor,
that the whole crash path runs: impact, tilt and stillness, the 20 s countdown, and the alert reaching the hospital desk.
1. In card **02 Demo controls**, tick **Bench test: pretend 40 km/h (no real ride)**. A yellow banner says BENCH TEST.
   Optionally tick **record this ride** in card 06 too.
2. Tap **Start ride**. The status reads "Riding (BENCH TEST)" and the pocket screen starts with "BENCH TEST (pretend 40 km/h)".
   The checkbox is locked until **Stop**, so one recording is either all bench or all real.
3. Hold the phone upright, shake it hard for half a second (or rap it on a cushion), then lay it flat on the table and
   leave it still. About 3 s later the countdown opens, titled "Crash detected (BENCH TEST)". Tap **I'm OK** or **Send now**.

How it works: until an impact the detector is given 40 km/h instead of the GPS speed; after the impact the speed is
"unknown", so stillness is judged from the accelerometer, exactly as on the crash unit when the phone's speed goes stale
(`GHDetector.benchSpeed` in `lib/detector.js`). Without bench mode the same motions are rejected as "not moving".

What it does **not** show: how well a real crash is caught. A shake by hand is not a fall from a moving bike.
Its rules:
- An alert it sends carries `demo: true` and the note "TEST: phone bench mode, not a real crash", so the hospital desk
  shows it as TEST and the server stores it as synthetic. With no data connection it sends nothing: no SMS, no queue.
  If indoors there is no GPS fix, the TEST alert uses the demo location picked in card 02.
- A recording made in bench mode has `bench=1 | bench_kmh=40` in its header and downloads as `bench-<date>-<mount>.csv`.
  `tools/import-results.js` files it under `data/bench/` and reports it in `results/BENCH.md`; `tools/replay-rides.js`
  never counts it as riding, so bench minutes never add km or change false alarms per 100 km.

## Phone drop test with phyphox (indoor, five minutes)
[phyphox](https://phyphox.org) is a free sensor app from RWTH Aachen University. It records the raw accelerometer at the phone's full rate, so it is a check on the detector that does not depend on our own recorder.
1. In phyphox open **Acceleration (with g)**, not "Acceleration (without g)": without gravity, free fall can't be told from lying still, and the importer refuses the file. Use it for drops only. The export has no speed, so a ride recorded with phyphox is skipped: record rides in the app, as in **Ride logs (phone)** above.
2. Press play, hold the phone 30 to 50 cm above a thick cushion or mattress, let go, and leave it for 5 s. Repeat.
3. Pause, then **Export data** as CSV, and run `node tools/import-results.js <the zip>`.

The importer finds each free fall and landing, runs the samples through the shipped detector and writes one line per drop
to `results/BENCH.md`. The file holds no speed, so it is always filed as a stationary test, never as a ride. **Done so far:
2 drops (iPhone, 26 Dec 2026), both rejected as a dropped phone.** The target in the table above is 10.

## Importing the files testers send back
```bash
node tools/import-results.js path/to/files-or-folder [--trim-m 300]   # default: data/incoming/ and the chat uploads folder
```
Each file is recognised by its content (files without an extension are fine): ride logs go to `data/rides/`
(`--trim-m 300` cuts the first and last 300 m of the track), recordings made standing still (room tests) to
`data/room/` (phyphox exports too), bench-mode recordings and ESP32 Serial Monitor text to `data/bench/`, and drill tables
(`run,arm,seconds,error_m,notes`) to `data/drill/`. Room and bench files lose their GPS columns. It then rewrites
`results/RIDES.md`, `results/BENCH.md`, `results/DRILL.md` and the "Real data" section of `results/RESULTS.md`; no
results page contains a GPS position. A file imported twice is skipped. `--as room|ride|bench` overrides the guess
(for example a room test where indoor GPS jumped above 15 km/h). In Serial Monitor text, a line `test: crash`,
`test: cancel`, `test: pothole` or `test: parked` before a trial lets BENCH.md compare each verdict with what was expected.
Test fixtures (any file named `*fixture*`) are refused.

The public fall dataset is run with `node tools/eval-public.js` (see [data/public/README.md](data/public/README.md)).

## Automated checks
```bash
npm test                                                  # 400 unit, API, detector, importer and firmware-parity tests
node tools/evaluate.js                                    # regenerates results/RESULTS.md (simulation)
node tools/latency.js                                     # regenerates results/LATENCY.md (SOS → desk → accept → rider, localhost)
node tools/build-static.js && node tools/test-pages.js    # builds and checks the GitHub Pages live demo in Chromium
hardware/compile-all.sh                                   # compiles the firmware (needs arduino-cli + esp32 core)
```
