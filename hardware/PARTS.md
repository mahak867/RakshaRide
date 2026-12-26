# Parts list for the crash unit

What to buy to build one unit, with the price each shop's page showed. Read through an automated fetch of the page between 21 and 26 December 2026; some pages were stored copies a few days old. **Nothing has been bought yet.** Prices include GST where the page says so, and leave out delivery. Check the page before ordering.

## Base unit: about ₹810
| Part | Price | Where, and when the page was read |
|---|---|---|
| ESP32 38-pin development board | ₹459 | [Robocraze](https://www.robocraze.com/products/esp32-development-board), 25 Dec |
| MPU-6050 accelerometer and gyroscope module | ₹154 | [Robocraze](https://robocraze.com/products/mpu-6050-triple-axis-accelerometer-gyroscope-module), 26 Dec |
| Active buzzer module, 3.3 to 5 V (no transistor needed) | ₹27 | [Robocraze](https://robocraze.com/products/active-buzzer-module), 26 Dec |
| 12 mm push buttons, pack of 10 (one is used) | ₹53 | [Robocraze](https://robocraze.com/products/12x12x7-3mm-tactile-push-button-switch), 21 Dec |
| LM2596 converter, bike battery to 5 V | ₹63 | [Robocraze](https://robocraze.com/products/lm2596-dc-dc-buck-module), 26 Dec |
| Plain plastic box, foam, cable ties | ₹50 | **Our estimate**, no shop page |
| **Total** | **₹806** | |

## Text messages with no phone: add about ₹435
| Choice | Price | What to know |
|---|---|---|
| SIM800L V2 module with antenna | ₹435 at [Quartz Components](https://quartzcomponents.com/products/sim800l-v2-5v-gprs-gsm-module-quad-band-with-antenna), 26 Dec (₹499 at [Probots](https://probots.co.in/sim800l-v2-wireless-gsm-gprs-module-quad-band-with-antenna.html), ₹529 at [Robocraze](https://robocraze.com/products/sim800l-gsm-gprs-module-v2)) | Works on **2G only**. Jio has no 2G, so it needs an Airtel, Vi or BSNL SIM, where 2G still has signal ([Zbotic](https://zbotic.in/?p=596444)). Takes 5 V, so the same converter can feed it |
| SIM A7670C 4G board | ₹1,262 at [Quartz Components](https://quartzcomponents.com/products/sim-a7670c-4g-lte-cat-1-gsm-development-board-with-lm39302-power-ic-v1-1), 26 Dec | 4G. The shop page does not say which bands, or whether a Jio SIM can send a plain SMS from it. The firmware's two SMS commands are standard ones, but it has **not been tried** with this board |

With the 2G module the unit comes to **₹1,241**. With the 4G board it is about ₹2,070.

## For riding in rain, or off the bike's battery
| Part | Price | Why |
|---|---|---|
| IP65 box, 100 × 100 × 60 mm | ₹353 with GST at [DNA Technology](https://www.dnatechindia.com/ip-65-abs-101060-enclosure-cabinet-india.html), 26 Dec | The ₹50 box is for the bench. A unit left on a bike in the monsoon needs this one, which takes the base unit to about ₹1,110 |
| Surge suppressor (TVS diode) across the 12 V input, and a 1 A fuse | not priced | The converter stands at most 40 V, and spikes on a motorcycle's 12 V line can go above that ([DigiKey forum](https://forum.digikey.com/t/powering-arduino-directly-with-12v-motorcycle-battery-need-help-with-overvoltage-protection-circuit/29523)). **Use a USB power bank until these are fitted** |
| NEO-6M GPS module | ₹339 at [Robocraze](https://robocraze.com/products/neo-6m-gps-module), 25 Dec | Lets the unit know where it is with no phone. The firmware does not read it yet |

## Two things we learned from the shop pages
- **Our old figure was too low.** The README, form text and deck said ₹625 and ₹1,100 until 26 December 2026. Those were estimates made before we looked at any shop.
- **An "MPU6050" board may hold a different chip.** Robocraze says its board "will function as MPU6500". On that chip the setting we used to filter out engine vibration no longer touches the accelerometer ([Linux driver note](https://lkml.indiana.edu/hypermail/linux/kernel/1706.2/02149.html)). The firmware now reads the chip's ID at start and sets the right filter. It compiles, but has not run on either chip.
