# Bench-test plan for the first real unit

**Status: nothing here has been run.** No unit has been built. The pass marks were written down before any result, so they can't be bent to fit one. Failures get written up too.

**Never:** stage a crash or a fall on a moving bike, test with a person on a bike that is being tipped, or send a test to 108 or 112. Set `SOS_NUMBER` to a phone the team owns before anything is powered.

## What to have
One unit from [PARTS.md](PARTS.md), a laptop, a phone running the app, a second phone with phyphox as the reference, a foam-lined box, a thick mat, a tape measure and a scale. The unit's messages (`K`, `C`, `X`, `Q`, `F`) are explained in [README.md](README.md#messages-ble-and-usb-serial-use-the-same-text).

Save every run as a file: the serial log with `D,1` for raw data, the date, the firmware commit and what was done.

## 1. Before it is built (an evening)
| Test | Do | Pass |
|---|---|---|
| Simulator | Run the firmware in Wokwi ([steps](wokwi/README.md)) | Crash, cancel and pothole give the messages the page lists |

## 2. Is the board alive (an hour)
| Test | Do | Pass |
|---|---|---|
| Sensor found | Power it, open the serial monitor | `# sensor id 0x68` or `0x70`, then `MPU6050 ok` |
| Gravity | Lay it still on each of its 6 faces, 10 s each | 1.0 g ± 0.1 g on every face |
| Sample rate | Log 60 s with `D,1` | 50 samples a second ± 1, no gap over 100 ms |
| Runs for long | Leave it on for 8 hours | No restart, no message except the heartbeat |

## 3. Does it decide correctly (an afternoon)
Type a speed first, such as `S,40,20.2997,85.8626,1765000000`, and again every 2 s, because a speed goes stale after 3 s. In the tests marked "stops", type speed 0 within 3 s of the hit and keep typing it: a unit that still hears 40 km/h answers `X,kept_moving` or nothing, on purpose. We ran each row once on the simulated unit (`lib/unit-sim.js`) and it gave the message in the last column.

| Test | Do | Repeats | Pass |
|---|---|---|---|
| Crash | Over 4 g onto padding, stops, on its side, still | 30 | `C` in all 30 |
| Hit, upright, stops | Hard sideways knock, board stays upright and still | 30 | `Q` in at least 24, `C` in none |
| Slide with no hard hit | Lower it to its side in about 1 s, stops, then still | 30 | `C` in at least 27 |
| Pothole | Over 4 g, upright, speed stays at 40 | 30 | No `C` and no `Q` |
| Knock while parked | Speed 0, over 4 g | 30 | No `C` and no `Q` |
| Cancel | Press the button while it beeps | 10 | `X,cancelled` in all 10 |
| No answer | Leave it alone after a crash | 10 | Beeps for 15 s, then siren and `F` |

Thirty clean runs in a row mean the true rate is probably above 90%, not that it is 100%. Say "30 of 30", never "100% accurate".

## 4. Is it reading the force right (an afternoon)
Tape the unit and the phyphox phone into the foam-lined box, back to back. Drop the box onto the mat from 20, 40 and 60 cm, 10 times each.

- **Pass:** the unit's peak is within 20% of the phone's in at least 27 of 30, in drops where neither reaches its limit. The unit tops out at 16 g.
- The unit filters at about 44 Hz, so it should read a little lower on sharp hits. If it is low by the same amount each time, change the 4 g threshold, not the test.

## 5. Power, Bluetooth and SMS (a day)
| Test | Do | Pass |
|---|---|---|
| Supply | 9, 12 and 16 V from a bench supply, buzzer on | 5 V ± 0.25 V, no restart |
| Drain | Measure the current at 12 V while idle | Write it down. It decides whether the unit can stay on a parked bike |
| Bluetooth drop | Walk away until it disconnects, then come back, 20 times | Reconnects by itself in at least 19 |
| Phone destroyed | Switch the phone off during the 15 s beeping | Siren, then `F` with the last position, 10 of 10 |
| SMS | Real SMS to the team's own gateway phone, on each SIM bought, 20 each | At least 18 arrive within 60 s. Write down every time |
| SMS reaches the server | Same messages, through [the gateway](../docs/sms-gateway.md) | One alert per message, right place, no duplicates |

## 6. On a bike, with nobody hurt (a week)
1. **Parked, engine idling:** 10 minutes, no phone connected. Pass: no `C` and no `Q`.
2. **Parked bike lowered to its side:** engine off, fuel cap shut, two people lowering it by hand onto mats, 5 times each side. With the real speed of 0, pass: no alarm. Then with speed 40 typed in from the laptop before lowering and 0 once it is down, pass: `C` in all 10.
3. **Normal riding, siren unplugged, only recording:** at least 300 km, by riders who agree, on their usual roads at their usual speed. Riders do nothing for the test except stop somewhere safe to tap **Pothole** or **Speed breaker** in the app. Strip the locations with `tools/import-results.js` before any file is shared.

**What 300 km can show:** with no false alarm in 300 km, the true rate is probably below 1 in 100 km. That is still too many for a rider who covers 100 km a week, so keep logging. Our phone rides so far cover 5.6 km with speed.

**Go to a pilot** only when sections 2 to 6 pass on the same firmware. After any change to `crash_logic.h`, run section 3 again.

## What this plan can't show
It can't show that the unit catches real crashes. Nobody should fall to find out. For that we rely on public recordings of real falls ([PUBLIC-DATA.md](../results/PUBLIC-DATA.md)) and, in a pilot, on reports of crashes that happen anyway.
