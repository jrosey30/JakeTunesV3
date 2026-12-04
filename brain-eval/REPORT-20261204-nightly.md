# Nightly brain-eval — 2026-12-04 (homemini)

**Outcome (b): 49th IDLE night — baselines only, nothing applied, brain untouched.**

## Pre-flight
- brain-trainer completed 23:50:42 EST 12-03 (log dated 2026-12-04T04:50Z), clean:
  +53 enriched (library 14,934 → 14,986, all enriched same-night), tempo catch-up 15
  (tempo/key encoding v3), meaning catch-up 118, ONE logged mood prune (14,934 → 14,933,
  undo mood-index.bin.prune.bak) then +53 → mood 14,986; purity gate ok (0.9439 vs
  0.9439, regression 0.0000 — level moved 0.8524 → 0.9439 with the add wave, gate passed).
  embeddings.bin 15,211 vectors. All NAS sha changes trainer-accounted.
- NAS files stable 23:50 → 03:05 (>3 h). Snapshot `/tmp/brain-snap-20261204` (7-file
  convention) sha256-verified bit-identical both directions; NAS re-sha'd after copy,
  unchanged.
- Live NAS shas (sha256/12): emb `81de238cd5f7` (15,211 vec) · mood `acc99ab02176`
  (14,986) · library `b21c359397cf` (14,986 tracks) · descriptors `58a0ff024cc9` ·
  artist-members `0c56ed6a6404` · overrides `997ea8313391` · lyrics `37905f12405a`.
- Harness ids: brain_id `4fa40d6774ed` / mood_id `b6f509d63f3b` / library `9f0ea5cb5e77`.
- main-src ADVANCED a7474fd6 → `b1daf0f3` (PR #543, Fluidity Step 6): docs-only under
  `Dr. Claude/268-fluidity/` — ZERO src/ changes, retrieval-neutral; routes identical
  both rulers. New stability baseline.

## Baselines
- **v1 (B1-20261204): retrieval 0.812 / grounding 0.900 / overall 0.856.**
  Retrieval bit-identical 7th consecutive night (0/25 retrieval movers; routes 8 mood /
  7 main). The grounding 0.900 is the KNOWN PARSER FLAKE, not fabrication: grd-005
  returned a ```json-fenced reply citing 5 Nirvana tracks — all 5 verified present in
  library.json during the run. True grounding = 1.000. Tally now 10 flake nights;
  PROPOSAL-grd16-fenced-json-parse.md updated (grd-005 now 5 of its last 7 LLM nights).
- **v3 (B3-20261204): headline 0.7951, grounding 0.950 = grd-15 trap only** (the known
  staleness trap, apply-blocker proposal open). Groups: artist 0.963 / umbrella 0.927 /
  leaf 0.849 / family_decade 0.877 / tempo_family 0.443 / vibe 0.712. Bridge primary,
  no bridge error; routes main 29 / mood 94 / mood+lexicon 1 / main+decade 30 —
  identical. eval_set `c2d5e57c` / vocab `3c6d2e22` unchanged; qvec cached; ruler fresh.
- Movers vs 12-03: **v3 5/174** — tempo-16 0.12→0.04 (−0.08), leaf-21 1.00→0.96,
  vibe-prod-001 0.32→0.28, vibe-prod-003 0.08→0.04, tempo-10 0.16→0.20. Small
  two-sided add-churn on a +53-add night; headline 0.797→0.795 in-band.
  **v1 0 retrieval movers** (grd-005 = the flake, above).

## Sentinels
- leaf-38 HELD 0.44 — **8th night** (watch unchanged; escalate <0.40).
- **tempo-16 0.12 → 0.04 — left its band for the first time.** Coincides with the
  15-track tempo catch-up (encoding v3) + 53 adds, so read = churn, but this is the
  weakest tempo probe on the weakest group (tempo_family 0.443): if it stays ≤0.04 on
  the next LOW-churn night, flag as directional in the tempo_family gap.
- leaf-02 0.56, vibe-prod-006 0.92, leaf-20 1.00 held; leaf-21 gave back one slot
  (1.00→0.96, was +0.04 on 12-03 — round-trip churn).

## Pick
- `pick_experiment.py pick` → **IDLE** (03:09:29 ledger event committed).
  E1 bare mood vectors = 0; E2 genre-tag churn 24/11,545 = 0.21% (needs >1%).
  Jake lane: nothing unpriced. Nothing built, nothing gated, nothing applied.

## End-of-run verification
- All 7 NAS shas re-verified unchanged after the run (same values as pre-flight).
  The NAS was never written by this job.

## Open Jake items (order unchanged)
1. **gemma4 promotion pricing item STILL NOT QUEUED (TOP ask).**
2. grd-15 trap reword (apply-blocker).
3. Fenced-json tolerant parser — tonight adds a 10th flake night + the 5-in-7
   grd-005 streak; recommend approval of option (a).
4. tempo_family 0.443 standing gap (no queued remedy; tempo-16 watch note above).
5. grd-12 legacy-tag re-tag + Plunderphonics vocab re-export.
