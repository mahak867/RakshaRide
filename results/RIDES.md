# Real rides with speed and distance: none yet

**No ride with speed and GPS has been recorded yet.** Two short scooty rides recorded with acceleration only are in [SCOOTY-RIDES.md](SCOOTY-RIDES.md). There are no ride logs in `data/rides/`, so there are no per-kilometre numbers
(distance, false alarms per 100 km, how labelled potholes and speed breakers were handled). The detector results in
[RESULTS.md](RESULTS.md) are on simulated traces unless marked REAL.

This page is a placeholder. It is replaced by the real report as soon as the first ride log is replayed.

## How to record and replay a ride
Full steps and safety rules are in [TESTING.md](../TESTING.md) ("Ride logs (phone)"). In short:

1. In the rider app, open card **06 Field test**, tick **record this ride** and pick where the phone is.
2. Press **Start ride** and ride normally; a pillion taps **Pothole**, **Speed breaker** or **Other bump** after each one.
3. Press **Stop**, then **Share** or **Download** the ride under "Rides on this phone" (it is saved every few seconds, so a page that closes keeps the ride).
4. Put the CSV in `data/rides/` and run:
   ```bash
   node tools/replay-rides.js            # replays data/rides/*.csv and rewrites this page
   ```
   Or import files as testers send them (ride logs, bench logs, drill tables), which also rewrites this page:
   ```bash
   node tools/import-results.js path/to/files-or-folder [--trim-m 300]
   ```

Logs recorded in the phone's bench mode and test fixtures are never counted as riding (they go to `BENCH.md`).
Never stage a crash on a moving bike: real crash detection is measured on the bench and in simulation only.
