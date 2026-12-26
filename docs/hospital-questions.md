# Questions for a trauma hospital

For a 15-minute call or visit. **No hospital has been asked yet.** Ask for the head of casualty (emergency) or the trauma coordinator. Write down who answered, their role and the date: the app shows that date beside every contact.

**In one breath:** "We're students building Fall Guard. When a two-wheeler rider crashes, it can tell your casualty desk where they are, how hard the hit was and when they'll arrive. We want to know what would really help you, before we connect anyone."

## The five that matter most
1. **Which number is answered at casualty, day and night?** May we show it to a rider's family after a crash? *Today the app shows no hospital's number, because we have none that a hospital has confirmed.*
2. **What is your trauma level now, and who gave it?** *7 of our 16 levels are assumed.*
3. **Are you designated under PM-RAHAT?** If yes, what is your hospital ID? *Confirmed for 6 of 16.*
4. **Would your desk open an alert on a screen, or only take a phone call?** Who would be watching at 2 AM?
5. **What would make you say no to this?**

## If there is time
6. **What do you need to know before the patient arrives?** We send mechanism, likely injuries, vital signs if someone entered them, treatment given, and arrival time. What is missing, and what would you ignore?
7. **When is a case too much for you?** We assume a critical patient needs CT, ICU and an operating theatre free, and a serious one needs CT and theatre. *No clinician has checked that rule.*
8. **How would we know that CT, ICU or theatre is full right now?** Does anyone update that today?
9. **If you can't take a patient, who moves them onward?** *In Odisha, 108 is reported not to move a patient again after stabilisation.*
10. **Who raises the police and cashless-treatment step (the TMS ID), and how often does the 24-hour police reply run out?**
11. **How many two-wheeler crash patients come in a week?** A rough count is fine. Please, no names or records.
12. **How many false alerts a week would make you switch it off?**

## What each answer changes
| Answer | Where it goes |
|---|---|
| Number, name of the person who confirmed it, date | `contactCheck` in `data/hospitals.json`; the call button only after a yes to question 1 |
| Trauma level, PM-RAHAT ID | `traumaLevel` and `pmRahat`, with the source and the date |
| Questions 6 to 8 | The handover card and the "what this patient needs" rule in `lib/triage.js`, once a clinician has agreed to the change |
| Questions 9 and 10 | The transfer note and the police step on the hospital desk |
| Questions 5 and 12 | The limits for a pilot: how many false alerts end it |

**Don't promise** a start date, that the app is approved, or that it saves lives. If they are interested, ask for a named contact and what permission they'd need. Agreements and signatures come later and are not ours to rush.
