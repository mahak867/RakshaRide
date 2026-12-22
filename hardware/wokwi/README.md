# Run the crash unit in the Wokwi simulator (no board needed)

[Wokwi](https://wokwi.com) is a free online ESP32 simulator. These files run the real crash-unit firmware
(`../crash-unit/crash-unit.ino`, built with `WOKWI_SIM 1`) on a simulated ESP32 DevKit v1 with an MPU6050, a buzzer,
a "siren" LED and a cancel button, wired as in `../README.md` (the button moves to GPIO4, because Wokwi's DevKit v1 has no GPIO0 pin).

**What is SIMULATED:** the phone (it sends 40 km/h at Rasulgarh, Bhubaneswar once a second, 0 km/h after an impact,
then goes silent as if it broke), the clock (starts 22 Dec 2026), the sensor (you set it with sliders, or type `I`
for a scripted crash) and the SMS (Wokwi has no SIM800L, so the exact SMS text is printed instead of sent). Bluetooth,
SideSight, carry-out, Wi-Fi and V2V are off in this build. The detection code is the same code as on a real board,
but this does not show that the thresholds work on a real bike.

| File | What it is |
|---|---|
| `diagram.json` | The parts and wires |
| `wokwi.toml` | For Wokwi for VS Code / `wokwi-cli` only (not needed on wokwi.com) |
| `build.sh` | Builds the `WOKWI_SIM 1` firmware into `build/` for VS Code / `wokwi-cli` |

No extra libraries are needed, so there is no `libraries.txt`.

## On wokwi.com (free, in the browser)
1. Open https://wokwi.com/projects/new/esp32 (a new ESP32 Arduino project). Running it needs no account; saving it does.
2. **sketch.ino tab:** delete what is there and paste all of `hardware/crash-unit/crash-unit.ino`.
   Then find the line `#define WOKWI_SIM 0` and change the `0` to `1`.
3. **diagram.json tab:** delete what is there and paste all of `hardware/wokwi/diagram.json`.
4. **Header files:** open the file menu (the small arrow at the right of the tabs), choose **New file...**, name it
   `crash_logic.h` and paste `hardware/crash-unit/crash_logic.h`. Do the same for `bump_logic.h`, `sms_code.h`,
   `blindspot_logic.h` and `v2v_logic.h` (same names, from `hardware/crash-unit/`). Clear the name box first: it may keep the last name you typed.
5. Press the green **Start** button. The Serial Monitor opens below and shows `MPU6050 ok`, the `# WOKWI_SIM build` line
   and a heartbeat `H,<seconds>` every 5 s.
6. **Crash (scripted, always works):** click in the Serial Monitor, type `I` and press Enter. Expected:
   - `K,60` (a 6 g knock while moving at 40 km/h),
   - about 3 s later `C,60,90,40` (bike on its side and still: crash confirmed), the red LED and the board LED blink,
   - `# countdown: 15 s to SOS ...` down to 1 (press the green **cancel** button now to get `X,cancelled` instead),
   - then `F,20.29970,85.86260` (no phone answered: siren on, the LED stays lit) and
     `# SIMULATED SMS (no modem) to +910000000000:` followed by the exact SMS, for example
     `GHC2|20.29970,85.86260|1797897626|S|-|unit-001|2532 SOS road crash. Map: https://maps.google.com/?q=20.29970,85.86260`
     (the time and the 4-character checksum depend on when you start the crash).
7. **Crash with the sliders:** click the MPU6050 to open its sliders. Drag **acceleration X** to its maximum (a knock; it
   must reach about 3.9 g with Z at 1 g), then set **X to 1** and **Z to 0** (lying on its side) within 6 s and leave it
   for 3 s. The same `K`, `C`, countdown, `F` and SMS lines follow. If `K` never appears, the sliders do not go high
   enough; use `I`. Type `G` at any time to print what the sensor reads, in g.
8. To go again, wait for `X,rearmed` (60 s after the crash) or press Stop and Start.

The buzzer is wired to GPIO25 like the real unit, but the firmware drives it on and off (an active buzzer), so the
simulated buzzer may stay silent; the red "siren" LED shows the same signal.

## Wokwi for VS Code or wokwi-cli (optional)
Run `hardware/wokwi/build.sh` (needs `arduino-cli` and the esp32 core), open the `hardware/wokwi` folder in VS Code with the
Wokwi extension and run **Wokwi: Start Simulator**. The extension and `wokwi-cli` need a free Wokwi licence / token.
`wokwi-cli` could run this in CI with a `WOKWI_CLI_TOKEN` secret; that job is not set up.

CI (`hardware/compile-all.sh`) compiles the `WOKWI_SIM 1` build on both ESP32 cores, next to the real-board builds.

**Run on wokwi.com on 22 Dec 2026 (free tier, no changes to these files):** the `WOKWI_SIM 1` sketch compiled and booted (`MPU6050 ok`); typing `I` gave `K,60`, then `C,60,90,40`, a countdown from 16 s, `F,20.29970,85.86260`, the simulated GHC2 SMS and `X,sms_sent`, with the red siren LED lit. Screenshots: [countdown](screens/wokwi-crash-countdown.jpg), [SMS printed](screens/wokwi-sms-sent.jpg). Add `v2v_logic.h` as a fifth tab too (the sketch includes it). On a slow laptop the free simulator ran at about 3–10% of real time, so the 16 s countdown took a few minutes. The sliders were not tried.

**Not checked here:** this was written without opening Wokwi. The part and pin names (`wokwi-esp32-devkit-v1` D21, D22,
D25, D4, GND.1, GND.2; `wokwi-mpu6050` SDA, SCL, VCC, GND; buzzer pins 1/2), the slider range, the file-menu wording and
whether Wokwi uses the MPU6050's 16 g range setting are from memory, not from the Wokwi docs. The scripted crash (`I`)
does not depend on the sliders. The `I` sequence was replayed through `crash_logic.h` on a laptop and gave the lines above.
