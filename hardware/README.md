# Crash unit (ESP32)

A bike-mounted unit that costs about ₹500. It detects crashes with the same two-stage logic as the app (`lib/detector.js`) and talks to the rider app over Bluetooth Low Energy.

## Why have hardware as well as the phone
- A phone in a pocket or bag tumbles with the rider. A frame-mounted sensor reads the **bike's** attitude, so "bike on its side and still" is a much cleaner signal.
- In a crash the phone is often thrown or broken. With no phone answering, the unit **sounds a siren to draw bystanders**. With the optional SIM800L it also **sends the GHC1 SMS itself**, using the last location the phone gave it.
- Past CoERS winners had working hardware.

## Parts
| Part | Approx. ₹ |
|---|---|
| ESP32 DevKit v1 | 350 |
| MPU6050 (GY-521) | 120 |
| 5 V active buzzer | 15 |
| Push button (or use the BOOT button) | 5 |
| Optional: SIM800L + 4 V/2 A buck converter | 450 |
| 12 V→5 V buck from the bike battery, or a power bank | 80 |

## Wiring
| MPU6050 | ESP32 |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SDA | GPIO21 |
| SCL | GPIO22 |

Connect the buzzer + to GPIO25 and − to GND. The button goes from GPIO0 to GND. For the SIM800L, connect its TX to GPIO16 and its RX to GPIO17. Give the SIM800L its own supply.

Mount the board flat and rigid under the seat or on the frame. Do not use the handlebar, which shakes too much.

## Flash
1. In the Arduino IDE, install the **esp32 by Espressif** board package and select **ESP32 Dev Module**.
2. Open `crash-unit/crash-unit.ino` and upload it. No extra libraries are needed.
3. To send SMS from the unit, set `USE_SIM800 1` and put your gateway or contact number in `SOS_NUMBER`.

## Pair with the app
In the rider app, tap **Connect crash unit**. This works in Chrome on Android or desktop, because it uses Web Bluetooth. While you ride, the app sends speed and location to the unit every second. When the unit confirms a crash, the app starts its 20-second countdown and the normal SOS flow, marked "via crash unit" on the hospital desk.

## Safe tests to record for the demo and the pitch
- **Tip-over:** with the bike stopped and on a stand, a person tips it gently onto a mat. Expect a rejection with "not moving", because the speed gate works.
- **Bench crash:** give the unit fake speed (the app's demo speed), strike the board on a padded surface and lay it on its side. Expect a crash.
- **Pothole and speed breaker rides:** expect no crash. Log any false alarms.
- **Never stage a real crash.**

Note: the firmware has been written but not yet compiled or tested on a real board. Expect to adjust the thresholds after your first rides.
