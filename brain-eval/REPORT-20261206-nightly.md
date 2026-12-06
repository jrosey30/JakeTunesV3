# Nightly brain-eval — 2026-12-06 (homemini)

**Outcome (b): 51st IDLE night — baselines only, nothing applied, brain untouched.**

## Pre-flight
- brain-trainer completed 23:42 EST 12-05 (log dated 2026-12-06T04:42Z), clean and
  SMALL: overrides applied 15,131 / 53 stale; taxonomy merged 15,184/15,184;
  **meaning catch-up 43** (the only embeddings write); nightly enrich 0 — "library
  fully enriched — nothing to do tonight". NO tempo catch-up, NO mood write (no
  mood-nightly line; mood-index.bin mtime still Dec 4 23:57), no purity line
  (0-track enrich path, same shape as 12-02). embeddings.bin 15,409 vectors /
  mood 15,184 — counts unchanged, zero imports.
- NAS brain files stable 23:42 → 03:05 (>3 h). Snapshot `/tmp/brain-snap-20261206`
  (7-file convention) sha256-verified bit-identical both directions; NAS re-sha'd
  after copy, unchanged.
- Live NAS shas (sha256/12): emb `85b55d8a326c` (CHANGED from 12-05's 80ed604ab9b6
  via the 43 meaning re-embeds; 15,409 vec) · mood `fdd4c83191c0` (**byte-identical
  to 12-05**) · library `72746b20387c` (15,184 tracks, ZERO imports — sha churn is
  playcount/metadata only) · descriptors `b9009f61be53` · artist-members
  `0c56ed6a6404` (unchanged) · overrides `74ac8590c476` · lyrics `b20d9bc8d5bc`.
- Harness ids: brain_id `c0c04a1e15f3` / mood_id `a7b17e477e19` (unchanged) /
  library `5627e1d0573f`.
- main-src **UNCHANGED `b6325632`** — the 12-05 stability baseline holds, no diff
  to inspect.

## Baselines
- **v1 (B1-20261206): retrieval 0.812 / grounding 1.000 / overall 0.906.**
  Retrieval bit-identical **9th consecutive night** (0/25 movers; routes 8 mood /
  7 main). Grounding CLEAN — the grd-005 fenced-json flake did NOT recur (its only
  mover is 0→1 vs last night). Flake tally stays 11 nights; grd-005 now 6 of its
  last 9 LLM nights; the back-to-back run ended at two.
- **v3 (B3-20261206): headline 0.7927, grounding 0.950 = grd-15 trap only** (known,
  apply-blocker proposal open). Groups: artist 0.963 / umbrella 0.922 / leaf 0.842 /
  family_decade 0.876 / tempo_family 0.445 / vibe 0.708. Bridge primary, no bridge
  error; routes main 29 / mood 94 / mood+lexicon 1 / main+decade 30 — identical.
  eval_set `c2d5e57c` / vocab `3c6d2e22` unchanged; qvec 348 cached / 0 fresh;
  ruler fresh (34/15,184 = 0.224% unresolved < 0.5%).
- Movers vs 12-05: **v3 2/174, BOTH UP** (tempo-12 0.08→0.12, tempo-16 0.08→0.12),
  headline 0.792→0.793 in-band. **v1 0 retrieval movers.** Quietest changed-brain
  night since the 12-01/12-02 zero-mover pair — and the cleanest data point yet for
  the standing diagnostic: 43 meaning re-embeds produced 2 movers, both upward,
  both in the tempo group ("meaning re-embeds move almost nothing", filed 12-02,
  Jake-lane, still not queued).

## Sentinels
- **leaf-38 HELD 0.40 — 10th night, exactly AT the escalate line, did NOT trip**
  (rule unchanged: <0.40 escalates; one lost slot still = escalation).
- **leaf-02 HELD 0.28 on a LOW-churn night — the 12-05 directional test did NOT
  fire** (it armed on "further drop on a low-churn night"; tonight was that night
  and it held flat). The benign House-add-dilution diagnosis stands; watch now for
  recovery if the House wave's vectors settle away from the query.
- **tempo-16 0.08 → 0.12 — second consecutive recovery**, back in its 0.12 band;
  the 12-04 band-exit now reads as transient add-churn. Watch relaxes to normal.
- leaf-20 1.00 / vibe-prod-006 0.92 / leaf-21 0.96 / leaf-34 0.48 all held.

## Pick
- `pick_experiment.py pick` → **IDLE** (03:09:34 ledger event committed).
  E1 bare mood vectors = 0; E2 genre-tag churn 24/11,545 = 0.21% (needs >1%).
  Jake lane: nothing unpriced. Nothing built, nothing gated, nothing applied.

## End-of-run verification
- 5 of 7 NAS shas re-verified unchanged after the run (embeddings.bin,
  mood-index.bin, brain-descriptors.json, artist-members.json, lyrics.json —
  every brain file byte-identical to pre-flight). **library.json and
  metadata-overrides.json advanced mid-run via the normal periodic desktop→NAS
  mirror** (fresh mtimes 03:08:56 / 03:08:51; they had also just ticked at 03:03
  when the night started — same external writer, same cadence). Benign on an
  IDLE night: this job only reads them, and every read came from the verified
  snapshot. Had tonight been an apply night, the pre-apply sha re-check would
  have gated on the BRAIN files, which never moved. The NAS was never written
  by this job.

## Open Jake items (order unchanged)
1. **gemma4 promotion pricing item STILL NOT QUEUED (TOP ask).**
2. grd-15 trap reword (apply-blocker).
3. Fenced-json tolerant parser — clean tonight, but the 11-night tally and
   6-of-last-9 grd-005 rate stand; recommend approval of option (a).
4. tempo_family 0.445 standing gap (tempo-16 back in band; watch normal).
5. grd-12 legacy-tag re-tag + Plunderphonics vocab re-export.
