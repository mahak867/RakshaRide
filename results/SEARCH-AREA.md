# Where to search when the phone goes silent (SIMULATED)

When a phone sends an impact and then nothing more, the hospital desk shows the last place it sent and a stretch of road to
search, the same length both ways (`lib/lastseen.js`). This table asks how often a simulated crash comes to rest inside
that stretch: 20,000 crashes per row at 15 to 90 km/h, with random slide friction, age of the GPS reading and GPS error.
Half of the stretches are 90 m each way or shorter.

| Conditions (all SIMULATED) | Comes to rest inside the stretch | Within 25 m of the last place |
|---|---|---|
| Expected: dry road, GPS once a second | over 99.9% | 44.2% |
| Wet road: slides much further | 99.7% | 29.6% |
| GPS reading 2 to 5 s old | 91.9% | 11.3% |
| Poor GPS (tall buildings, trees) | 94.7% | 37.8% |
| Wet road, old GPS reading and poor GPS together | 56.2% | 12.9% |

Read it with care:
- No real crash is in this table. The friction, GPS age and GPS error are our own assumptions, and so are the numbers inside
  the estimate, so the first row mostly shows that the two agree. The rows below it show how it fails when they don't.
- It works along the road only. A rider thrown down a slope or into water is not modelled.
- A rider who never fell and rode on out of coverage is outside the stretch. The desk says so next to it.
- The phone sends no direction, so half of the stretch is always the wrong way.

Regenerate: `node tools/search-area.js --write` (fixed seed).
