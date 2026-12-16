# SideSight: two-wheelers in a truck's blind spot

An optional add-on to RakshaRide. RakshaRide's main job is what happens after a crash (Theme 03); SideSight is the one piece of prevention, built on the same crash unit the rider already carries.

## Why

- Two-wheeler riders were 44.5% of India's road deaths in 2022 (74,897 people) and 44.8% in 2023 (MoRTH, *Road Accidents in India* 2022 and 2023).
- Trucks were the "perpetrating" vehicle in about 20% of road deaths in 2022, and about 26% of deaths involved a truck (ITF, *Safe Rates* report on India, 2025, citing MoRTH): https://www.itfglobal.org/sites/default/files/node/resources/files/ITF_Safe-Rates-Report-2025-India.pdf
- India's draft blind-spot standard for trucks and buses, **AIS-186 (BSIS)**, covers **bicycles only**, on N2/N3/M2/M3 vehicles, between 0 and 30 km/h: https://hmr.araiindia.com/api/AISFiles/AIS_186_F_b3979ca0-0803-4815-8b68-144d254e141d.pdf . It applies to new vehicle types, not to the trucks already on the road.
- The EU (General Safety Regulation 2019/2144, UN R151) has required blind-spot information systems on new truck types since July 2022 and on all new trucks since July 2024. London's Direct Vision Standard is credited with a 62% fall in fatal collisions involving HGVs (TfL, 2024).
- India has no 5.9 GHz band for vehicle-to-vehicle radio yet (TRAI consultation, April 2026), so anything that works now has to use ordinary Bluetooth.

## How it works

1. **Rider beacon.** The RakshaRide crash unit (`hardware/crash-unit`) adds 8 bytes of manufacturer data to its Bluetooth advert: a random ID that changes every 10 minutes (no tracking), the rider's speed from the phone, and an SOS flag. An Android phone could send the same advert; a web page cannot (Web Bluetooth has no advertising), and a backgrounded iPhone is unreliable.
2. **Truck receivers.** ESP32 boards at the left mirror, left flank, left rear corner, right mirror, right rear corner, front bumper and rear (`hardware/truck-unit`). The steel body blocks 2.4 GHz, so the receiver on the rider's side hears a much stronger signal. SideSight **compares receivers to pick a zone**; it never tries to turn signal strength into metres (the Bluetooth spec allows ±6 dB of error, advertising channels differ by up to 15 dB and a body blocks about 19 dB: arXiv 2006.09099).
3. **Ultrasonic sensors** (JSN-SR04T, 25–450 cm, waterproof) on the left flank, front and rear see riders who carry nothing. They also see poles and kerbs, so on their own they only give a caution, only at 30 km/h or less, and only after the echo has lasted 0.6 s while moving.
4. **Staged warnings** like UN R151 / AIS-186: level 1 caution (a light) when someone is in a zone; level 2 warning (light and buzzer) when the driver indicates towards that side, moves off with someone in front, or reverses with someone behind.
5. **The rider is told too.** The truck broadcasts a 9-byte warning with the rider's ID; the rider's unit buzzes and the phone shows "You are in a truck's blind spot (left side). The driver may not see you."

Noise handling: median of 3, exponential average, a zone entered only in 3 of the last 5 ticks with a 4 dB margin over the next zone, left after 3 ticks below a lower threshold, a parked bike (unit says 0 km/h while the truck does over 15 km/h) ignored.

The zone logic is one C++ header (`hardware/truck-unit/blindspot_logic.h`) with a line-by-line JavaScript port (`lib/blindspot.js`); `tests/blindspot.test.js` compiles a replay and checks both print exactly the same on 33 simulated passes.

## What it costs (rough retail estimates, not checked against a seller; the IndiaMART figure was)

| Part | Each | For one truck |
|---|---|---|
| ESP32 DevKit v1 | ₹350 | 7 → ₹2,450 |
| JSN-SR04T ultrasonic | ₹450 | 3 → ₹1,350 |
| Buzzer, 2 LEDs, 3 opto-couplers, buck converter, boxes | – | ₹600 |
| **Truck total** | | **about ₹4,400** |
| Rider side | | ₹0 extra: the RakshaRide crash unit already has the radio |

For comparison: a radar blind-spot kit for trucks is listed at about ₹8,500 on IndiaMART, and it cannot tell the rider anything. A bench prototype needs only 2–3 ESP32s.

## Results so far: SIMULATED only

See `results/BLINDSPOT.md` (seeds the thresholds were not tuned on). Nothing has been measured on a truck yet.

## Bench test (before anyone trusts the numbers)

1. Park a truck (or mark a 10 × 2.5 m outline with a car or a wall standing in for the steel body). Fit 3 receivers: left mirror, left rear corner, right mirror.
2. Mark a grid on the ground with tape: every 1 m from 4 m behind to 2 m ahead, from 6 m left to 6 m right.
3. A rider (unit on, standing still) stands on each mark for 10 s; the cab phone (`truck.html`, connected) logs the zone. Repeat with the rider facing each way (body blocking).
4. Fill a confusion matrix: true zone (from the tape) against the zone shown. Report every cell, including misses and wrong zones.
5. Re-tune `enter`/`exit` per receiver from the matrix, re-run `node tools/eval-blindspot.js` with the new thresholds, and record both in `results/`.
6. Only then a slow drive-by in an empty yard, rider moving at walking pace alongside.

## Limits

- Signal strength cannot reliably tell the next lane (about 5 m out) from two lanes over (about 9 m): some far-lane riders still raise a caution.
- A rider with no unit is seen only where an ultrasonic beam points.
- It needs both the truck and (for the radio part) the rider to be fitted, so it helps most where fleets fit trucks and RakshaRide riders already carry the unit. The ultrasonic part works with the truck alone.
- Company ID 0xFFFF is the Bluetooth SIG's test value; a product would need its own.
- Wireless links from the receivers to the main unit (ESP-NOW) are fine for a bench; a fitted truck would use a cable.
