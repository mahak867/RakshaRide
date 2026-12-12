# Public datasets

Public data used to test RakshaRide's crash detectors on real recordings. Raw files are kept out of git
(`.gitignore`: `data/public/*/raw/`) until their licence is confirmed to allow redistribution; what is committed
here is how to get them, how to read them, and the checksums of the files that were used.

## ptw-fall-2019: powered two-wheeler falls and critical events

- **Citation:** Boubezoul A, Dufour F, Bouaziz S, Larnaudie B, Espié S. *Dataset on powered two wheelers fall
  and critical events detection.* Data in Brief, 2019, article 103828. doi:10.1016/j.dib.2019.103828
  (PubMed Central PMC6660605, PMID 31372464). A corrigendum appeared in Data in Brief 30 (2020) 105577; we have
  not been able to read what it corrects.
- **Where:** the data is the article's supplementary material (the article says "Data is with this data article
  as supplementary material"); no separate repository is named.
- **Licence:** **not confirmed.** Data in Brief is an open-access journal and normally publishes under CC BY 4.0,
  but we could not read this article's licence line. Check it on the publisher's page before committing any of
  the files or a converted subset. If it is CC BY 4.0, a converted subset may be committed with this citation
  and a note of the changes made.
- **Status (2026-12-12): not obtained.** The build machine's network policy refused every host that serves it
  (ncbi.nlm.nih.gov, doi.org, hal.science), so no file was downloaded and no result from it exists. See
  [`results/PUBLIC-DATA.md`](../../results/PUBLIC-DATA.md) for the access record and what we expect.

### To run it
1. Open the article through its DOI, check the licence, and download the supplementary files.
2. Put them unchanged in `data/public/ptw-fall-2019/raw/`.
3. `node tools/eval-public.js --inspect` prints each file's columns (range, mean, which one increases like a
   clock). Copy `ptw-fall-2019/config.example.json` to `config.json` and fill in the columns, units, the
   accelerometer range, and each file's kind (fall or near-fall) and impact time (Table 1 of the article).
4. `node tools/eval-public.js` writes `results/PUBLIC-DATA.md`, `results/public-eval.json` and
   `ptw-fall-2019/SHA256SUMS`. Commit the config and the checksums; commit raw files only if the licence allows.

The detectors are run as they are: no threshold is tuned on this data. If that ever changes, report the before
and after numbers and keep a held-out split.

## Considered and not used
Sanchez-Iborra R, Bernal-Escobedo L, Santa J. *Dataset on personal mobility vehicle's regular riding and fall
events.* Data in Brief 61 (2025) 111681, doi:10.1016/j.dib.2025.111681; data on Zenodo, doi:10.5281/zenodo.14887437.
A stand-up electric scooter logged at 10 Hz with falls staged by pushing the scooter into a foam wall or letting
it fall over. Not used: a different vehicle, too slow a sample rate to see an impact peak, and not reachable from
the build machine either.
