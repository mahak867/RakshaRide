# Crash unit on hard cases (SYNTHETIC)

Written by `node tools/stress-unit.js`. Generated traces, not recordings. "Before" is the unit's original rule (a 4 g hit, then tilted and still). "After" adds the bike-down route: the bike was riding, went 60° over or more, and lies still. The traces were written before that route. Real motorcycle falls are in [PUBLIC-DATA.md](PUBLIC-DATA.md).

| Case | Should alert? | Runs | With phone speed: before | after | Unit alone: before | after |
|---|---|---|---|---|---|---|
| Speed breaker taken fast | no | 300 | 0 (0%) | 0 (0%) | 0 (0%) | 0 (0%) |
| Long stretch of broken road | no | 300 | 0 (0%) | 0 (0%) | 0 (0%) | 0 (0%) |
| Front wheel hits a kerb; rider stays on | no | 300 | 0 (0%) | 0 (0%) | 0 (0%) | 0 (0%) |
| Low-side slide (skid, bike slides down on its side) | yes | 300 | 44 (15%) | 300 (100%) | 76 (25%) | 255 (85%) |
| Fall, then the rider gets up and moves after about 10 s | yes | 300 | 214 (71%) | 300 (100%) | 299 (100%) | 299 (100%) |
| High-side crash: thrown, tumbling, then still | yes | 300 | 96 (32%) | 298 (99%) | 300 (100%) | 300 (100%) |
| Rear-ended; rider thrown, bike stays upright (phone in the holder) | yes | 300 | 0 (0%) | 0 (0%) | 0 (0%) | 0 (0%) |
| Rear-ended while waiting at a signal (speed here = the car's speed) | yes | 300 | 0 (0%) | 0 (0%) | 297 (99%) | 297 (99%) |

- **Crashes caught:** with phone speed 354 before and 898 after, of 1500; unit alone 972 and 1151.
- **False alarms:** with phone speed 0 before and 0 after, in 900 runs; unit alone 0 and 0.
- Left out because the unit is bolted to the frame: phone loose in a pocket or bag; phone falls out of the holder while riding; rider stops and walks back for it; bike on side stand, phone laid flat.
