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

## Real riding recordings (false-alarm test): scooter-marrakech, uah-driveset

No crashes in either, so every crash alert is a false alarm. Read by `tools/eval-real-rides.js`, which writes
[`results/REAL-RIDES.md`](../../results/REAL-RIDES.md) (citations, licences, every download attempt, adapter
assumptions). **Status (2026-12-22): not obtained;** the build machine's network policy refused both hosts.

- **scooter-marrakech:** Goucheg A, Tajer A, Boulghasoul Z. Smartphone IMU/GNSS dataset of urban 50 cc scooter
  riding in Marrakech, Morocco. Mendeley Data V1, doi:10.17632/ydxdfm547d.1. CC BY 4.0 (dataset page).
- **uah-driveset:** Romera E, Bergasa LM, Arroyo R. UAH-DriveSet, IEEE ITSC 2016, doi:10.1109/ITSC.2016.7795584.
  CC BY-NC 4.0 per the authors' reader repository: never commit its files.

To run: download the zip in a browser, then `powershell -ExecutionPolicy Bypass -File tools\fetch-real-data.ps1
-Dataset scooter-marrakech -Zip <zip>` (Windows) or `sh tools/fetch-real-data.sh scooter-marrakech <zip>`. Commit
the results page, `results/real-rides.json` and `data/public/<id>/SHA256SUMS`, never `raw/`.
