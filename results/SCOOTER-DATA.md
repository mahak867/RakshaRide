# E-scooter falls and rides (public data)

Written by `tools/eval-scooter.js`; do not edit by hand. Both detectors ran exactly as they ship: **no threshold was tuned on this data.**

**Read this first**
- It is a stand-up electric scooter, not a motorcycle. The falls were staged indoors with no rider, at a standstill (tip-overs) or at about 10 km/h (front collisions into a soft wall). The sensor is on the scooter, not in a pocket.
- **The files have no speed. Fall Guard only arms at 15 km/h or more, so at the true speeds it raises no alarm for any of these falls (0 of 25).** That is the design: a scooter tipping over while parked is not a crash.
- To test the impact and lying-down logic we **assumed 25 km/h** before each hit. The numbers below are for that assumption, not for real riding falls.

## Result at the assumed 25 km/h

| | Falls with usable data | Bike unit, with phone speed | Bike unit alone | Phone detector |
|---|---|---|---|---|
| Tip-overs | 13 of 30 staged | **12 of 13** | 12 of 13 | **9 of 13**, and 3 more asked "Are you OK?" |
| Front collisions, scooter stayed upright | 12 of 15 staged | **0 of 12**, but 7 asked "Are you OK?" | 0 of 12, 1 asked | **0 of 12**, but 8 asked "Are you OK?" |

- **No alarm for any front collision, only a question.** The scooter stays upright, and both detectors need the vehicle to lie over before they raise an alarm. The phone asks "Are you OK?" in 8 of 12 and the bike unit in 7, and each sends the SOS if nobody answers. The rest are not asked about: some recordings end, or the scooter is moved again, before the 10 seconds of standing still that both wait for.
- **The unit's question was added after this table first read 0 of 12 (26 Dec 2026).** It is the phone's check-in rule with the phone's limits, unchanged: a sideways jolt of 2.5 g or more, stopped within 3 s, still stopped after 10 s. We ran it here once and adjusted nothing afterwards. Without a phone the unit asked in 1: it has to feel a few seconds of riding first, and these run-ups are 1 to 3 s long.
- **Rides: 0 false alarms and 0 needless questions** in 5 recordings on roads, a cycle lane and cobblestones, but only 8.5 minutes of them are usable. That is far too little to give a false-alarm rate.
- **The result depends on the assumed speed.** A phone's GPS speed runs 0.5 to 1.5 s late, so we let it fall to zero 1 s after the hit. With other delays, for the 13 tip-overs:

| Speed reaches zero after | Bike unit | Phone alarm | Phone asks first |
|---|---|---|---|
| 0.0 s | 12 | 0 | 12 |
| 0.5 s | 12 | 9 | 3 |
| 1.0 s | 12 | 9 | 3 |
| 1.5 s | 10 | 8 | 3 |

## Every fall

Times are from the hit to the confirmed crash (the 20 s cancel countdown comes after).

| Recording | At | Peak | Bike unit, with phone | Bike unit alone | Phone |
|---|---|---|---|---|---|
| 4-Left overturn | 14.3 s | 16.4 g | yes, 3.8 s | yes, 3.8 s | yes, 3.5 s |
| 4-Left overturn | 143.7 s | 16.4 g | yes, 6.0 s | yes, 6.0 s | yes, 6.0 s |
| 5-Right overturn | 14.5 s | 15.4 g | yes, 3.5 s | yes, 3.1 s | yes, 3.5 s |
| 9-Right overturn | 6.7 s | 17.3 g | yes, 3.8 s | yes, 3.2 s | yes, 3.5 s |
| 9-Right overturn | 34.5 s | 18.7 g | yes, 3.5 s | yes, 3.3 s | yes, 3.5 s |
| 9-Right overturn | 54.8 s | 12.5 g | **no** | **no** | **no** |
| 10-Right overturn | 5.0 s | 12.7 g | yes, 3.5 s | yes, 3.4 s | yes, 3.5 s |
| 10-Right overturn | 20.9 s | 17.6 g | yes, 3.5 s | yes, 3.3 s | asked "Are you OK?" |
| 11-Left overturn | 15.9 s | 12.3 g | yes, 3.5 s | yes, 3.5 s | yes, 3.5 s |
| 11-Left overturn | 33.9 s | 11.8 g | yes, 3.5 s | yes, 3.4 s | yes, 3.5 s |
| 12-Left overturn | 9.1 s | 9.5 g | yes, 3.5 s | yes, 3.4 s | yes, 3.5 s |
| 12-Left overturn | 20.9 s | 13.7 g | yes, 3.5 s | yes, 3.5 s | asked "Are you OK?" |
| 12-Left overturn | 31.6 s | 12.1 g | yes, 3.5 s | yes, 3.5 s | asked "Are you OK?" |
| 6-Front collisiion | 6.0 s | 15.9 g | asked "Are you OK?" | asked "Are you OK?" | asked "Are you OK?" |
| 6-Front collisiion | 28.9 s | 17.1 g | asked "Are you OK?" | **no** | asked "Are you OK?" |
| 6-Front collisiion | 53.3 s | 7.7 g | **no** | **no** | **no** |
| 6-Front collisiion | 74.3 s | 4.6 g | **no** | **no** | asked "Are you OK?" |
| 13-Front collision | 6.1 s | 7.8 g | asked "Are you OK?" | **no** | asked "Are you OK?" |
| 13-Front collision | 21.7 s | 7.4 g | asked "Are you OK?" | **no** | asked "Are you OK?" |
| 13-Front collision | 39.1 s | 6.2 g | asked "Are you OK?" | **no** | asked "Are you OK?" |
| 13-Front collision | 67.5 s | 7.2 g | **no** | **no** | **no** |
| 14-Front collision | 5.1 s | 7.1 g | asked "Are you OK?" | **no** | asked "Are you OK?" |
| 14-Front collision | 21.1 s | 13.8 g | asked "Are you OK?" | **no** | asked "Are you OK?" |
| 14-Front collision | 51.4 s | 5.9 g | **no** | **no** | **no** |
| 14-Front collision | 66.6 s | 4.9 g | **no** | **no** | **no** |

## Rides and handling

| Recording | Usable | Lost | Rate | Peak | False alarms (unit with phone / alone / phone) |
|---|---|---|---|---|---|
| 2-Riding sidewalk and bike lane | 222 s | 588 s | 10 Hz | 5.7 g | 0 / 0 / 0 |
| 3-Riding road | 80 s | 317 s | 100 Hz | 5.4 g | 0 / 0 / 0 |
| 7-Riding road | 115 s | 62 s | 100 Hz | 12.3 g | 0 / 0 / 0 |
| 8-Riding cobblestones and road | 52 s | 126 s | 100 Hz | 6.0 g | 0 / 0 / 0 |
| 15-Riding road and cobblestones | 43 s | 171 s | 100 Hz | 7.9 g | 0 / 0 / 0 |
| 1-Static device on hand | 24 s | 0 s | 10 Hz | 18.0 g | 0 / 0 / 0 |

## How it was run
- The falls were located from the signal alone, without either detector: a hit of 2.5 g or more after which the scooter lies 45 degrees or more over, or for collisions a hit of 4 g or more.
- **Lost data:** the logger stalled at times and then repeated one held value. We drop the repeats and count the gap as lost, which is why 20 of the 45 staged falls are not scored. The one missed tip-over is also a gap: its recording breaks off two seconds after the hit, before either detector can confirm.
- For rides, 25 km/h is assumed while the scooter shakes and 0 when it is still.
- To repeat it: `git clone https://github.com/jsanta-upct/scooter-riding`, then `node tools/eval-scooter.js --dir <the clone>`. File checksums are in `results/scooter-eval.json`. The raw files are not in this repository.

## Source
Sanchez-Iborra R, Bernal-Escobedo L, Santa J. Dataset on personal mobility vehicle's regular riding and fall events. *Data in Brief* 61 (2025) 111681. doi:10.1016/j.dib.2025.111681. Data: Zenodo doi:10.5281/zenodo.14887437, CC BY 4.0.
