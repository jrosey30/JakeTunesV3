# Nightly brain-eval — 2026-12-05 (homemini)

**Outcome (b): 50th IDLE night — baselines only, nothing applied, brain untouched.**

## Pre-flight
- brain-trainer completed 23:57:19 EST 12-04 (log dated 2026-12-05T04:57Z), clean —
  and it was the BIGGEST wave in weeks: +198 enriched (library 14,986 → 15,184, all
  enriched same-night), tempo catch-up 1 (encoding v3), meaning catch-up 101, NO mood
  prune; purity gate ok (0.8844 vs 0.8834, regression −0.0010 ≤ 0.02 — level moved
  down from 12-04's 0.9439 with the add wave, gate passed). embeddings.bin 15,409
  vectors / mood 15,184. All NAS sha changes trainer-accounted.
- NAS files stable 23:57 → 03:05 (>3 h). Snapshot `/tmp/brain-snap-20261205` (7-file
  convention) sha256-verified bit-identical both directions; NAS re-sha'd after copy,
  unchanged.
- Live NAS shas (sha256/12): emb `80ed604ab9b6` (15,409 vec) · mood `fdd4c83191c0`
  (15,184) · library `f7bc2cc3dff9` (15,184 tracks) · descriptors `abdfbb2f03d1` ·
  artist-members `0c56ed6a6404` (unchanged) · overrides `9fe6b75562f8` ·
  lyrics `223e193b8203`.
- Harness ids: brain_id `f4fe2e5a24e2` / mood_id `a7b17e477e19` / library `b11c86af9565`.
- main-src ADVANCED b1daf0f3 → `b6325632` (PRs #544–#550: iPod gen-1 identify/first-sync,
  artist pages, python-no-bytecode, proving-ground docs). index.ts IS in the diff —
  all 8 hunks inspected = `pythonEnv()` spawn plumbing (PR #547) + a related-artists
  disk cache; `src/main/ai/audio-query.ts` is env-only on the CLAP spawn (fusion OFF
  here anyway). ZERO rag/router/mood lines; routes identical both rulers.
  New stability baseline.

## Baselines
- **v1 (B1-20261205): retrieval 0.812 / grounding 0.900 / overall 0.856.**
  Retrieval bit-identical **8th consecutive night** (0/25 movers; routes 8 mood /
  7 main). Grounding 0.900 = the KNOWN PARSER FLAKE, not fabrication: grd-005
  returned a ```json-fenced reply citing 5 Nirvana tracks (Come as You Are / Smells
  Like Teen Spirit / Heart-Shaped Box / Dumb / All Apologies) — all 5 verified
  present in library.json during the run. True grounding = 1.000. Flake tally now
  **11 nights**; grd-005 now 6 of its last 8 LLM nights
  (PROPOSAL-grd16-fenced-json-parse.md updated).
- **v3 (B3-20261205): headline 0.7919, grounding 0.950 = grd-15 trap only** (known,
  apply-blocker proposal open). Groups: artist 0.963 / umbrella 0.922 / leaf 0.842 /
  family_decade 0.876 / tempo_family 0.440 / vibe 0.708. Bridge primary, no bridge
  error; routes main 29 / mood 94 / mood+lexicon 1 / main+decade 30 — identical.
  eval_set `c2d5e57c` / vocab `3c6d2e22` unchanged; qvec 348 cached / 0 fresh;
  ruler fresh (34/15,184 = 0.224% unresolved < 0.5%).
- Movers vs 12-04: **v3 22/174 (8↑ / 14↓), headline 0.795 → 0.792 in-band** — the
  biggest mover count in weeks, matching the biggest add wave in weeks (+198).
  Two-sided add-churn; largest single move diagnosed below. **v1 0 retrieval movers.**

## leaf-02 diagnosis (0.56 → 0.28, the night's one big move) — BENIGN ADD-DILUTION, PROVEN
- "Ambient House songs" (k=25, exact-leaf predicate). Genre churn between snapshots:
  **0 of 14,986 common tracks**; Ambient House population **34 → 34, zero joins/leaves**.
  So the predicate and population are untouched — pure ranking churn.
- Top-25 diff on the frozen qvec: 10 displaced / 10 entered, and **all 10 entrants are
  tonight's NEW-ADD tracks from a House import wave** (Duke Dumont, Fragma, Frankie-
  adjacent House, all genre `House`), displacing 7 of The Orb's `Ambient House` hits.
  Fresh on-vibe House tracks crowding a house-adjacent query = the documented
  neighboring-leaf dilution class, not a brain defect. Notably ZERO of the 101
  meaning-catch-up re-embeds moved anything here — more support for the standing
  "meaning re-embeds move almost nothing" diagnostic (filed 12-02, Jake-lane).

## Sentinels
- **leaf-38 0.44 → 0.40 — 9th night, now exactly AT the escalate line** (rule:
  escalate <0.40). One more slot lost = escalation. Tonight's read: same add-churn
  night as leaf-02, so treat as churn, but it is now a one-slot tripwire.
- **tempo-16 0.04 → 0.08 — recovered a slot** on a HIGH-churn night; the 12-04
  "directional if ≤0.04 on a LOW-churn night" test never armed. Watch continues.
- leaf-20 1.00 and vibe-prod-006 0.92 held; leaf-21 0.96 held; leaf-34 gave back
  12-03's slot (0.52 → 0.48, round-trip churn).
- leaf-02 0.28 joins the watch list with the diagnosis above — expect partial
  recovery only if the House wave's vectors settle away from the query; a further
  drop on a LOW-churn night would be directional.

## Pick
- `pick_experiment.py pick` → **IDLE** (03:12:03 ledger event committed).
  E1 bare mood vectors = 0; E2 genre-tag churn 24/11,545 = 0.21% (needs >1%).
  Jake lane: nothing unpriced. Nothing built, nothing gated, nothing applied.

## End-of-run verification
- All 7 NAS shas re-verified unchanged after the run (diff vs pre-flight list:
  identical). The NAS was never written by this job.

## Open Jake items (order unchanged)
1. **gemma4 promotion pricing item STILL NOT QUEUED (TOP ask).**
2. grd-15 trap reword (apply-blocker).
3. Fenced-json tolerant parser — tonight adds an 11th flake night; grd-005 now
   6 of its last 8 LLM nights; recommend approval of option (a).
4. tempo_family 0.440 standing gap (tempo-16 watch continues).
5. grd-12 legacy-tag re-tag + Plunderphonics vocab re-export.
