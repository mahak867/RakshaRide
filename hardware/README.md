# Crash unit (ESP32)

This is a bike-mounted unit that costs about ₹810 (Bluetooth and Wi-Fi), or about ₹1,240 with the SMS module (see Parts). Only the SMS version can send an alert with no phone and no Wi-Fi. It detects crashes with the same two-stage logic as the app (`lib/detector.js`), plus a bike-down route for slides without a hard hit, and talks to the rider app over Bluetooth Low Energy.

**Status:**
- The firmware compiles for ESP32 Arduino core 3.3.10 and 4.0.0, in all seven configurations (see `compile-all.sh`), including ESP-NOW V2V (`USE_V2V 1`, below) and the Wokwi simulator build.
- **Run it with no board:** the firmware runs in the free Wokwi simulator, with a simulated phone and a printed SMS: see [`wokwi/README.md`](wokwi/README.md).
- The detection logic passes 8 scenario tests on a laptop, and the compiled C++ gives the same output as the JavaScript simulator line for line.
- It also reports **potholes, speed breakers and rough road** felt by the frame (`bump_logic.h`, message `P`). Its C++ gives the same output as its JavaScript port (`lib/bump.js`) on simulated rides, line for line; it has been compiled on a laptop with g++ and clang, not yet with `arduino-cli` (CI does that).
- It has **not yet been run on a real board.** The first bench session should check the thresholds (see "Bench test" below).
- **No build photos yet:** the unit has not been assembled. Photos of the real build will be added here after the bench test; until then the wiring diagram below is the only picture of it.

![wiring](wiring.svg)

## Why have hardware as well as the phone
- A phone in a pocket or bag tumbles with the rider. A frame-mounted sensor reads the **bike's** attitude, so "bike on its side and still" is a much cleaner signal.
- In a crash the phone is often thrown or broken. When no phone answers within 15 s, the unit **sounds a continuous siren** to draw bystanders. It can also **send the SOS itself**:
  - by SMS through a SIM800L, received by an Android SMS gateway phone and the server's `/api/sms-gateway` (docs/sms-gateway.md);
  - by Wi-Fi straight to `/api/incidents`.
  Both use the last location the phone gave it.
- Past CoERS winners had working hardware.

## Files
| File | What it is |
|---|---|
| `crash-unit/crash-unit.ino` | The firmware: sensor, buzzer, BLE, USB serial, and the SMS and Wi-Fi fallbacks |
| `crash-unit/crash_logic.h` | The detection logic, with no hardware code, so it also compiles on a laptop |
| `crash-unit/bump_logic.h` | Pothole, speed-breaker and rough-road detection, also hardware-free (about 7.6 KB of RAM) |
| `test/replay.cpp` | Runs `crash_logic.h` on recorded-style scenarios (used by `tests/unit.test.js`) |
| `test/bump_replay.cpp` | Runs `bump_logic.h` on the same kind of scenario file (used by `tests/bump.test.js`) |
| `crash-unit/v2v_logic.h` | ESP-NOW V2V: the beacon, the unit's own braking / lean / parked flags, the relay, and the pre-crash approach logic (port of `lib/approach.js`) |
| `test/v2v_replay.cpp` | Runs `v2v_logic.h` on a script; `tests/v2v.test.js` checks it prints exactly what `lib/v2v.js` and `lib/approach.js` print |
| `../lib/bump.js` | The phone's road-bump detector, a line-by-line JavaScript port of `bump_logic.h`, and the simulated rides used to test it |
| `../lib/unit-sim.js` | A JavaScript port of `crash_logic.h`. It is the "simulated unit" in the rider app |
| `compile-all.sh` | Compiles the firmware in its seven configurations with `arduino-cli` |
| `wokwi/` | Runs the firmware in the Wokwi simulator (`WOKWI_SIM 1`): parts and wiring, steps |
| `wiring.svg` | The wiring diagram |
| `PARTS.md` | What to buy, with the shop, the price and the date it was read |
| `BENCH-TEST.md` | The test plan for the first real unit. Nothing in it has been run yet |

## Parts
About **₹810** for the base unit and **₹1,240** with SMS, at shop prices read in December 2026. The full list, with links, dates and the cheaper and dearer choices, is in [PARTS.md](PARTS.md).

| Part | ₹ |
|---|---|
| ESP32 DevKit (ESP32-WROOM-32, 38 pin) | 459 |
| MPU6050 module | 154 |
| Active buzzer module, 3.3 to 5 V | 27 |
| Push buttons, pack of 10 (or use the on-board BOOT button) | 53 |
| LM2596 12 V to 5 V converter (or a USB power bank) | 63 |
| Plain box, foam and cable ties | 50 (our estimate) |
| **Base total** | **806** |
| Optional: SIM800L V2 module (2G only, so not on a Jio SIM), plus a SIM | 435 |

## Wiring
| From | To ESP32 |
|---|---|
| MPU6050 VCC | 3V3 |
| MPU6050 GND | GND |
| MPU6050 SDA | GPIO21 |
| MPU6050 SCL | GPIO22 |
| Buzzer + | GPIO25 |
| Buzzer − | GND |
| Button | GPIO0 → GND (or just use BOOT) |
| SIM800L TX | GPIO16 |
| SIM800L RX | GPIO17 |
| SIM800L V2 5V, GND | the converter's 5 V output and common ground, not the ESP32's pins (a bare SIM800L needs its own 4 V supply instead) |

Mount the board flat and rigid under the seat or on the frame. Do not use the handlebar, which shakes too much. Any fixed orientation works, because the unit learns the riding attitude by itself.

## Flash
1. In the Arduino IDE, open **Boards Manager** and install **esp32 by Espressif** (version 3.x or 4.x; 2.x should also work). Then select **ESP32 Dev Module**.
2. Open `crash-unit/crash-unit.ino` and upload it. No extra libraries are needed.
3. Open the Serial Monitor at 115200 baud. You should see `MPU6050 ok`. Three short chirps at power-on mean the sensor was not found, so check SDA, SCL and 3V3.

Optional fallbacks, set at the top of the sketch:
- **SMS:** set `USE_SIM800 1` and put the SMS gateway number (or a family member's number) in `SOS_NUMBER`. The message is the compact `GHC2|lat,lon|time|S|-|unit-001|CRC` code with a map link (`sms_code.h`; CRC-16 checksum, same text as the phone app). The SIM800L is 2G: use an Airtel, Vi or BSNL SIM, not Jio. Not yet sent from a real board.
- **Wi-Fi:** set `USE_WIFI 1` and fill in `WIFI_SSID`, `WIFI_PASS` and `SERVER_URL` (for example `http://<laptop-ip>:8080/api/incidents`).
  - Choose **Tools → Partition Scheme → Huge APP**, because Wi-Fi and BLE together do not fit the default partition.
  - This uses plain HTTP, so put it behind your own HTTPS proxy outside a demo.
- **Bluetooth carry-out (on by default):** `USE_CARRYOUT 1`. When the unit sends the SOS itself, it also offers the same `GHC1` code over Bluetooth (service `6e1a0010-…`, one read-only characteristic `6e1a0011-…`) for 3 hours (`CARRY_MAX_MIN`). A passer-by reads it with the bystander page in Chrome on Android, and the page uploads it once that phone is online. `CARRY_ALWAYS 1` offers it after every confirmed crash. The Serial Monitor prints `carry-out over Bluetooth: on` / `off`. Not a mesh, and not yet tested on hardware: see the main README, "Assisted carry-out over Bluetooth".
- **Rider profile:** set `UNIT_ID` to the rider's profile id (shown after saving the profile in the app). The hospital then sees the rider's blood group and conditions.

Command-line build, the same as CI: `hardware/compile-all.sh` (needs `arduino-cli` and the esp32 core).

## Pair with the app
1. In the rider app, open card **03 Crash unit** and tap **Connect unit (Bluetooth)**. This works in Chrome on Android or desktop, because it uses Web Bluetooth.
2. While you ride, the app sends speed and location to the unit once a second.
3. When the unit confirms a crash, the app starts its 20-second countdown and the normal SOS flow. The hospital desk marks it "via crash unit".

**No unit yet:** tap **Use simulated unit**. It runs the same logic (`lib/unit-sim.js`) on the same messages, so you can try:
- a crash;
- a pothole;
- a knock while parked;
- the cancel button;
- "phone broken in the crash", where the unit's own SOS reaches the hospital desk.

## Messages (BLE and USB serial use the same text)
| Direction | Message | Meaning |
|---|---|---|
| unit → phone | `H,<uptime_s>` | heartbeat every 5 s |
| unit → phone | `K,<g×10>` | impact seen, checking |
| unit → phone | `X,<reason>` | not a crash or cancelled (`not_moving`, `upright`, `kept_moving`, `cancelled`, `rode_on` (question withdrawn: the bike is riding again), `rearmed`, `sms_sent`, `wifi_sent`, …) |
| unit → phone | `C,<g×10>,<tilt°>,<km/h>` | crash confirmed |
| unit → phone | `Q,<g×10>,<km/h>` | a hard sideways hit while riding, then stopped for 10 s with the bike upright. Not a crash: the phone asks "Are you OK?" (60 s). With no phone the unit beeps for 45 s, then `F` |
| unit → phone | `F,<lat>,<lon>` | no phone answered: siren on, the unit sends the SOS itself |
| unit → phone | `P,<k>,<sev>,<g×10>,<km/h>` | road bump, sent 2.5 s after it: `k` = `p` pothole or `s` speed breaker, `sev` 1 low … 3 high |
| unit → phone | `P,r,<sev>,<g×10>,<km/h>,<metres>` | a rough stretch of road and its length, sent about 1.5 s after it ends |
| unit → phone | `A,<dir>,<level>,<s×10>,<kind>[,<why>]` | pre-crash approach warning from ESP-NOW beacons (`USE_V2V 1`): `dir` F/B/L/R, `level` 1 caution or 2 warning, `why` b braking ahead, i signalling into your lane, p parked; `A,-,0,0,-` when it ends |
| phone → unit | `S,<km/h>,<lat>,<lon>,<epoch_s>` | speed and location, once a second |
| phone → unit | `A` | the phone has taken over (countdown and SOS) |
| phone → unit | `X` | the rider cancelled on the phone |
| laptop → unit (USB only) | `D,1` / `D,0` | start / stop raw data logging (see below) |

## Bench test (no phone, no bike)
This is the quick check. The full plan, with how many times to repeat each test and what counts as a pass, is in [BENCH-TEST.md](BENCH-TEST.md).

Open the Serial Monitor at 115200 baud, line ending "Newline".

1. Type `S,40,20.2997,85.8626,1765000000`. The unit now believes it is moving at 40 km/h at Rasulgarh. The speed goes stale after 3 s, so type it again before each test.
2. **Crash:**
   - Rap the board hard on a padded surface (more than 4 g; you will see `K,..`).
   - Lay it on its side and leave it still.
   - Expected after about 3 s: `C,..`. The buzzer beeps for 15 s, then gives a continuous siren and `F,20.29970,85.86260`.
3. **Cancel:** repeat the crash and press BOOT during the beeping. Expected: `X,cancelled`.
4. **Pothole:**
   - Rap the board but keep it upright and still.
   - Expected: `X,upright`, then after about 10 s `Q,..` ("Are you OK?", beeping) if the hit was sideways or hard and the board stays still. `X,kept_moving` if you keep sending a speed above 5 km/h.
5. **Knock while parked:**
   - Type `S,0,20.2997,85.8626,1765000000` and rap the board.
   - Expected: `X,not_moving`, once.

## Road bumps: potholes, speed breakers, rough road
The unit feels the road through the frame, which makes it a steadier road sensor than a phone in a pocket. `bump_logic.h` runs on the same 100 Hz samples as the crash logic and sends a `P` message for each pothole, speed breaker or rough stretch. The unit has no GPS, so the phone places each one on its own GPS track (correcting for the time the message took) and reports it to `api/hazards` with `source: "unit"`. A hazard reaches the map and the road authority only after independent riders confirm it (see `lib/core.js`).

How it decides (details and sources at the top of `lib/bump.js`):
- It finds the vertical from gravity, so the box can be mounted at any angle.
- It ignores everything below 12 km/h, and everything when the phone has not sent a speed in the last 3 s.
- A two-wheeler is a single track: the rear wheel hits the same defect one wheelbase (about 1.3 m) after the front. The two hits are one event.
- A pothole drops first and then hits; a speed breaker lifts first and is smooth over a metre or more. Short, symmetric jolts, and jolts repeating at an even spacing, are road joints and are not reported. Mostly sideways or one-sided jolts are braking or a knock.
- Rough road is judged over 2 s blocks and reported once per stretch, with its length, not as a string of potholes.

It is rule-based (v0) and its thresholds were tuned on simulated rides only. See `results/RESULTS.md` section 5 for the simulated numbers.

**Bench test:** a bench cannot make a real wheel hit, so it only checks the plumbing. With no `S,...` message in the last 3 s, or with `S,0,...`, rapping the board must never give a `P` message (speed gate). Typing `S,40,20.2997,85.8626,1765000000` every second and rapping the board may or may not give a `P`: a single rap is not a wheel pair, but how a real board rings has not been measured yet. The real check is the unit on a bike over a known pothole and speed breaker, with raw logging on (below), replayed with `node tools/replay-rides.js`.

## ESP-NOW V2V: pre-crash warnings between units (`USE_V2V 1`, off by default)
Units talk to each other directly with ESP-NOW (Wi-Fi radio, no router, broadcast). Each unit sends a 27-byte beacon about every 100 ms: a random ID that changes every 10 minutes, the position and speed the phone last gave it (carried forward between fixes; heading from successive fixes), its kind (`V2V_KIND`), and flags from its own MPU6050: **hard braking** (deceleration ≥ 0.4 g for 300 ms, with the rate), **indicator** (wired lamps on `V2V_PIN_IND_L/R` if fitted, else a lean of 8° or more held 0.5 s above 15 km/h, read from the gyro) and **parked** (phone speed under 1 km/h for 60 s). The unit runs `lib/approach.js` on the beacons it hears and sends the phone `A,...` lines (table above); the buzzer pulses on a level-2 warning. **Relay** (`V2V_RELAY 1`): beacons heard directly are re-broadcast once, with hop 1, at most 20 a second; every unit drops repeats by ID and sequence number.
- Set `USE_V2V 1` and choose **Huge APP** (Wi-Fi and BLE together). All units must use the same Wi-Fi channel (`V2V_CHANNEL`); with `USE_WIFI 1` the router's channel applies instead.
- Mount axes: the logic assumes the board's X axis points forward (`v2v::MotionConfig`). On the bench, lean the board right and check the lean comes out positive; brake hard on a stand and check for the braking flag.
- **Assumed, not measured:** reception fine to about 100 m and gone by about 200 m in the open, 2–10 ms latency, 10% of packets lost anyway (the simulation in `results/APPROACH.md` uses exactly this). ESP-NOW shares the radio with Bluetooth (the phone link and SideSight scanning), so real loss may be higher.
- **Untested:** none of this has run on a board: not the range, loss or latency, not the braking, lean or parked flags from a real MPU6050 on a real bike (a lean also happens in every curve), not the relay, and not two units talking. Only vehicles with a unit are seen. The phone now sends its position with 6 decimals (about 0.1 m) instead of 5 (about 1 m), because 1 m steps matter at lane scale.

## Logging raw data (for tuning the thresholds)
Type `D,1` in the Serial Monitor. The unit streams its accelerometer at 50 samples a second in the same CSV format as the
rider app's ride recorder (`t_ms,ax,ay,az,speed_ms,lat,lon,event`, acceleration in m/s²). Unit messages such as `K,..`
are printed as `# K,..` so the file stays valid. Type `D,0` to stop, save the text as `data/rides/unit-<something>.csv`
and run `node tools/replay-rides.js`. The full protocol is in [TESTING.md](../TESTING.md).

## Test results so far (laptop, `npm test`)
| Scenario (synthetic trace) | Result |
|---|---|
| Crash at 55 km/h, phone connected | `K,63` then `C,63,85,55`; the phone takes over and the unit sends no SOS |
| Crash, phone broken at impact | `C`, beeps for 15 s, siren, `F` with the last phone location, SOS sent |
| Crash, rider presses the button | `X,cancelled`, no SOS |
| Crash, no phone ever connected | `C` (speed 0, unknown), siren, but **no location**, so the SMS and Wi-Fi fallbacks cannot send one |
| Pothole hit, rider rides on | `X,kept_moving` |
| Pothole hit, then stopped within 3 s and still stopped after 10 s, bike upright | `X,upright`, then `Q,63,55`: a question, no alarm |
| Knock while parked (phone says 0 km/h, or no phone and no vibration) | `X,not_moving`, once |
| Hard braking, no impact | nothing |
| Simulated rides with a pothole, a speed breaker, a rough stretch, 8 road joints, a knock and braking (`bump_logic.h`) | `P,p,..`, `P,s,..` and one `P,r,..`; the joints, knock and braking mostly rejected (`results/RESULTS.md` section 5) |

The C++ firmware logic and the JavaScript simulator give identical output on all of these, over three random runs each (crash logic) and over eight simulated rides on all four mounts (road bumps).

## Known limits (honest list)
- **Not field tested.** The thresholds (4 g impact, 50° tilt, 2.5 s still) come from the literature and the app's detector, not from rides on Indian roads. Expect to tune them after the first rides.
- **Road bumps are tuned on simulated rides only.** The bike and road model is a pair of quarter-cars, not a real scooter on an Indian road. Expect to re-tune the thresholds from recorded rides.
- **Location comes from the phone.** The unit has no GPS of its own. It sends the last position the phone gave it: the phone streams `S,<km/h>,<lat>,<lon>,<epoch_s>` every second and the unit keeps the last fix, so if the phone dies in the crash the SOS still carries where it was a moment before. If no phone was ever connected on that ride, it has no position to send. A NEO-6M GPS module (₹339) is the next step.
- **Engine idling while parked** may count as "moving" when no phone is connected, because the fallback motion check uses vibration.
- **No check-in route.** Since 26 Dec 2026 the unit has a **bike-down route**: the bike was riding, went 60° over or more, and lies still, with no 4 g hit needed. It learns which way is up by itself, so the unit can be mounted any way round. It took the unit from 0 to 4 of 4 real motorcycle falls, the same falls it was developed on ([PUBLIC-DATA.md](../results/PUBLIC-DATA.md); synthetic cases: [UNIT-STRESS.md](../results/UNIT-STRESS.md)). A rider thrown from a bike that stays upright is still missed: the phone's "Are you OK?" check-in needs a prompt on the phone, so it stays phone-only. With no phone connected, a bike that is knocked over while its engine shakes it can look like a fall; the button cancels it.
- **A bike falling over at very low speed** (below 15 km/h, for example while turning in traffic) is ignored on purpose, to avoid false alarms.
- **Wi-Fi fallback** only helps where the bike can reach a known network (a depot, a fleet hub or a second hotspot). SMS is the realistic roadside fallback.
- **BLE is open**, with no pairing. Anyone nearby could read the unit's messages, which contain location only while it is alarming.

## Safe tests to record for the demo
- **Tip-over on a stand:** with the bike stopped and on a stand, a person tips it gently onto a mat. Expect a rejection with "not moving", because the speed gate works.
- **Bench crash:** as above.
- **Pothole and speed-breaker rides:** with the unit mounted, expect no crash. Log any false alarms.
- **Never stage a real crash.**
