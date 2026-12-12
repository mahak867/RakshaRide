# Crash unit (ESP32)

This is a bike-mounted unit that costs about ₹500. It detects crashes with the same two-stage logic as the app (`lib/detector.js`) and talks to the rider app over Bluetooth Low Energy.

**Status:**
- The firmware compiles for ESP32 Arduino core 3.3.10 and 4.0.0, in all three configurations (see `compile-all.sh`).
- The detection logic passes 8 crash scenarios and 11 road-bump scenarios on a laptop, and the compiled C++ gives the same output as the JavaScript simulator line for line.
- It also reports **potholes, speed breakers and rough patches** (`P` messages, see "Road bumps" below), so every bike with a unit maps the road as it rides.
- It has **not yet been run on a real board.** The first bench session should check the thresholds (see "Bench test" below).

![wiring](wiring.svg)

## Why have hardware as well as the phone
- A phone in a pocket or bag tumbles with the rider. A frame-mounted sensor reads the **bike's** attitude, so "bike on its side and still" is a much cleaner signal.
- In a crash the phone is often thrown or broken. When no phone answers within 15 s, the unit **sounds a continuous siren** to draw bystanders. It can also **send the SOS itself**:
  - by SMS through a SIM800L, decoded by the server's `/api/sms-inbound`;
  - by Wi-Fi straight to `/api/incidents`.
  Both use the last location the phone gave it.
- Past CoERS winners had working hardware.

## Files
| File | What it is |
|---|---|
| `crash-unit/crash-unit.ino` | The firmware: sensor, buzzer, BLE, USB serial, and the SMS and Wi-Fi fallbacks |
| `crash-unit/crash_logic.h` | The detection logic, with no hardware code, so it also compiles on a laptop |
| `test/replay.cpp` | Runs `crash_logic.h` on recorded-style scenarios (used by `tests/unit.test.js`) |
| `../lib/unit-sim.js` | A JavaScript port of `crash_logic.h`. It is the "simulated unit" in the rider app |
| `compile-all.sh` | Compiles the firmware in its three configurations with `arduino-cli` |
| `wiring.svg` | The wiring diagram |

## Parts
| Part | Approx. ₹ |
|---|---|
| ESP32 DevKit v1 (ESP32-WROOM-32) | 350 |
| MPU6050 module (GY-521) | 120 |
| 3.3 V active buzzer (a 5 V buzzer needs an NPN transistor such as a 2N2222 plus a 1 kΩ resistor) | 20 |
| Push button (or use the on-board BOOT button) | 5 |
| 12 V→5 V buck converter from the bike battery, or a USB power bank | 80 |
| Small box, foam and cable ties | 50 |
| **Base total** | **≈ 625** |
| Optional: SIM800L with its own 4 V / 2 A buck converter, plus a SIM | 450 |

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
| SIM800L GND | GND (common ground; the SIM800L has its own supply) |

Mount the board flat and rigid under the seat or on the frame. Do not use the handlebar, which shakes too much. Any fixed orientation works, because the unit learns the riding attitude by itself.

## Flash
1. In the Arduino IDE, open **Boards Manager** and install **esp32 by Espressif** (version 3.x or 4.x; 2.x should also work). Then select **ESP32 Dev Module**.
2. Open `crash-unit/crash-unit.ino` and upload it. No extra libraries are needed.
3. Open the Serial Monitor at 115200 baud. You should see `MPU6050 ok`. Three short chirps at power-on mean the sensor was not found, so check SDA, SCL and 3V3.

Optional fallbacks, set at the top of the sketch:
- **SMS:** set `USE_SIM800 1` and put the SMS gateway number (or a family member's number) in `SOS_NUMBER`. The message is the compact `GHC1|lat,lon|time|S|-|unit-001` code with a map link.
- **Wi-Fi:** set `USE_WIFI 1` and fill in `WIFI_SSID`, `WIFI_PASS` and `SERVER_URL` (for example `http://<laptop-ip>:8080/api/incidents`).
  - Choose **Tools → Partition Scheme → Huge APP**, because Wi-Fi and BLE together do not fit the default partition.
  - This uses plain HTTP, so put it behind your own HTTPS proxy outside a demo.
- **Rider profile:** set `UNIT_ID` to the rider's profile id (shown after saving the profile in the app). The hospital then sees the rider's blood group and conditions.

Command-line build, the same as CI: `hardware/compile-all.sh` (needs `arduino-cli` and the esp32 core).

## Pair with the app
1. In the rider app, open card **03 Crash unit** and tap **Connect unit (Bluetooth)**. This works in Chrome on Android or desktop, because it uses Web Bluetooth.
2. While you ride, the app sends speed and location to the unit once a second.
3. When the unit confirms a crash, the app starts its 20-second countdown and the normal SOS flow. The hospital desk marks it "via crash unit".
4. When the unit reports a road bump (`P,..`), the app adds its own GPS position and sends it to the hazard map (`POST api/hazards`, `source: "unit"`).

**No unit yet:** tap **Use simulated unit**. It runs the same logic (`lib/unit-sim.js`) on the same messages, so you can try:
- a crash;
- a pothole hard enough to look like an impact (6 g: checked as a crash, rejected, then reported as a pothole);
- a road pothole and a speed breaker (SYNTHETIC frame-mounted rides from `lib/bump.js`), reported as `P` messages;
- a knock while parked;
- the cancel button;
- "phone broken in the crash", where the unit's own SOS reaches the hospital desk.

## Messages (BLE and USB serial use the same text)
| Direction | Message | Meaning |
|---|---|---|
| unit → phone | `H,<uptime_s>` | heartbeat every 5 s |
| unit → phone | `K,<g×10>` | impact seen, checking |
| unit → phone | `X,<reason>` | not a crash or cancelled (`not_moving`, `upright`, `kept_moving`, `cancelled`, `rearmed`, `sms_sent`, `wifi_sent`, …) |
| unit → phone | `C,<g×10>,<tilt°>,<km/h>` | crash confirmed |
| unit → phone | `F,<lat>,<lon>` | no phone answered: siren on, the unit sends the SOS itself |
| unit → phone | `P,<k>,<g×10>,<km/h>` | road bump: `k` is `p` pothole, `s` speed breaker or `r` rough patch; peak vertical g ×10; speed. Example `P,p,14,38` |
| phone → unit | `S,<km/h>,<lat>,<lon>,<epoch_s>` | speed and location, once a second |
| phone → unit | `A` | the phone has taken over (countdown and SOS) |
| phone → unit | `X` | the rider cancelled on the phone |
| laptop → unit (USB only) | `D,1` / `D,0` | start / stop raw data logging (see below) |

## Bench test (no phone, no bike)
Open the Serial Monitor at 115200 baud, line ending "Newline".

1. Type `S,40,20.2997,85.8626,1765000000`. The unit now believes it is moving at 40 km/h at Rasulgarh. The speed goes stale after 3 s, so type it again before each test.
2. **Crash:**
   - Rap the board hard on a padded surface (more than 4 g; you will see `K,..`).
   - Lay it on its side and leave it still.
   - Expected after about 3 s: `C,..`. The buzzer beeps for 15 s, then gives a continuous siren and `F,20.29970,85.86260`.
3. **Cancel:** repeat the crash and press BOOT during the beeping. Expected: `X,cancelled`.
4. **Pothole:**
   - Rap the board but keep it upright and still.
   - Expected: `X,upright`, or `X,kept_moving` if you keep sending a speed above 5 km/h.
5. **Knock while parked:**
   - Type `S,0,20.2997,85.8626,1765000000` and rap the board.
   - Expected: `X,not_moving`, once.
6. **Road bump (rough check only):**
   - Leave the board flat and still for 3 s after power-up, so it learns which way is up.
   - Type `S,30,20.2997,85.8626,1765000000` and straight away (the speed goes stale after 3 s) lift the board about 10 cm and drop it flat onto a folded towel.
   - Expected about 1 s later: `P,p,<g×10>,30` (a sharp vertical jolt at 30 km/h is a pothole). A drop harder than 4 g
     first shows `K,..` and `X,upright`, then the `P`. A slow push down and up is not a bump. (Checked in the simulator only.)
   - With `S,0,...` the same drop gives no `P` (speed filter).

## Road bumps (potholes, speed breakers, rough patches)
The same idea as the phone's detector (`lib/bump.js`, which explains the methods and cites them), cut down for a unit
bolted to the frame. It runs on every sample next to the crash logic, uses about 150 bytes of RAM and no sample buffers,
and never changes the crash state.
1. **Up is learned, not assumed.** After 1 s with the frame calm (the smoothed acceleration within 0.1 g of 1 g: parked
   at power-up, or a smooth stretch of road) the gravity direction is the vertical; it is then tracked slowly (5 s) and
   learned again if the unit is remounted or the bike is on its side stand.
2. **High-pass** (Pothole Patrol): the vertical and horizontal parts each lose their own 1 s mean, so braking, turning
   and slopes do not count.
3. **Grouping:** everything until 0.7 s of quiet is one bump (front and rear wheel together).
4. **Speed filter** (Pothole Patrol): nothing is reported unless the phone's GPS speed is fresh and at least 10 km/h.
5. **z-peak with speed-vs-z** (Pothole Patrol, Nericell): a pothole needs a vertical peak of at least
   max(0.9 g, 0.014 g per km/h, 10 × the background vibration).
6. **z-sus** (Nericell): a smoothed vertical dip below -0.2 g held for 80 ms or more, at up to 40 km/h, on a smooth and
   roughly symmetric bump, is a speed breaker. A rider who slowed down by 6 km/h or more just before is extra evidence.
7. **Rough patch:** 5 or more pothole-sized hits over 15 m or more of road.
8. **xz-ratio** (Pothole Patrol): if the horizontal peak is more than 1.8 × the vertical one, it was a knock or a swerve.
9. **Crash first:** a jolt of 4 g or more starts the crash check. A bump that ends during the check is held back and
   sent only if the check says "not a crash" (`X,upright` or `X,kept_moving`), so a crash is never mapped as a pothole.

The phone adds the location: the unit has no GPS, and its `P` arrives 0.7 to 1.5 s after the bump, which roughly cancels
the phone GPS's own lag of about 1 s. For a bump held back by a crash check, the phone uses the position of the `K` message.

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
| Pothole hit (6 g), bike stays upright | `X,upright`, then `P,p,..` (it was a pothole, not a crash) |
| SYNTHETIC frame-mounted rides, potholes at 30 and 45 km/h | one `P,p,..` each, speed within 3 km/h |
| Speed breakers crossed at 15 to 25 km/h | one `P,s,..` each |
| Deep pothole at 20 km/h (over 4 g on the frame) | `K`, `X,kept_moving`, then `P,p,..` |
| Rough patch | `P,r,..` |
| Smooth road, expansion joint, hard braking, swerve, or no phone speed | no `P` |
| Knock while parked (phone says 0 km/h, or no phone and no vibration) | `X,not_moving`, once |
| Hard braking, no impact | nothing |

The C++ firmware logic and the JavaScript simulator give identical output on all of these, over three random runs each
(the road rides use new random seeds on every run). Unit results over many SYNTHETIC rides are in `results/RESULTS.md`.

## Known limits (honest list)
- **Not field tested.** The thresholds (4 g impact, 50° tilt, 2.5 s still) come from the literature and the app's detector, not from rides on Indian roads. Expect to tune them after the first rides.
- **No location without a phone.** The unit has no GPS. A NEO-6M GPS module (about ₹250) would fix this and is the next step.
- **Engine idling while parked** may count as "moving" when no phone is connected, because the fallback motion check uses vibration.
- **A bike falling over at very low speed** (below 15 km/h, for example while turning in traffic) is ignored on purpose, to avoid false alarms.
- **Wi-Fi fallback** only helps where the bike can reach a known network (a depot, a fleet hub or a second hotspot). SMS is the realistic roadside fallback.
- **Road bumps are tuned on SYNTHETIC rides only** (`lib/bump.js`), not on a real frame. Short potholes taken fast
  (50 km/h and up) are often missed, because the wheel skips over them; expansion joints can now and then be reported
  as low-severity potholes; and nothing is reported below 10 km/h or while the phone is not sending its speed.
- **BLE is open**, with no pairing. Anyone nearby could read the unit's messages, which contain location only while it is alarming.

## Safe tests to record for the demo
- **Tip-over on a stand:** with the bike stopped and on a stand, a person tips it gently onto a mat. Expect a rejection with "not moving", because the speed gate works.
- **Bench crash:** as above.
- **Pothole and speed-breaker rides:** with the unit mounted, expect no crash. Log any false alarms.
- **Never stage a real crash.**
