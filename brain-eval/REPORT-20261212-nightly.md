# Nightly brain exercise — 2026-12-12 (homemini, 03:05 ET, foreground throughout)

**Outcome (b): 57th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue fully drained in both lanes (E1 bare=0; E2 churn
24/11,545 = 0.21% < 1%); `pick_experiment.py pick` → IDLE (ledger row
2026-12-12T03:08:29).

## Pre-flight

- brain-trainer completed tonight (log run 2026-12-12T04:40–04:41Z =
  Dec 11 23:40–23:41 ET, a light 1-minute night): metadata overrides
  applied 15,246 / 46 stale; artist members 712 groups / 6,877 tracks
  carry members (was 6,902, −25 with the overrides refresh, benign);
  taxonomy merged 15,291/15,292; **tempo catch-up 2** (newly analysed,
  encoding v3 — yesterday's 2 post-trainer imports got their bpm);
  **meaning catch-up 5**; nightly enrich **+3** → **15,292/15,292
  enriched**, emb 15,519 vectors, mood 15,292 vectors; purity gate ok
  0.9067 (previous 0.9067, regression 0.0000 — level settled DOWN from
  12-11's 0.9159 jump, trainer-internal, no action); orphan descriptors
  143 steady. No mood prune tonight.
- embeddings.bin mtime Dec 11 23:41:30, mood-index.bin 23:41:39 — stable
  ~3.4 h before measurement. library.json ticked 02:16 (mirror, pre-run).
- Snapshot `/tmp/brain-snap-20261212` (7 files incl. artist-members /
  overrides / lyrics), NAS sha'd before + after the copy, snapshot sha'd
  against NAS: **NAS STABLE THROUGH COPY + SNAPSHOT IDENTICAL TO NAS**.
  (One mechanical redo: the first pass used an unsplit zsh variable and
  hashed/copied nothing — caught immediately because the sha lists were
  empty, re-run correctly with an array; no partial state.)
- Live NAS shas (sha256/12): emb **abe77ff1bea5** (changed from 12-11
  6babaedca41c via tempo-2 + meaning-5 + enrich-3), mood **094636689aef**
  (changed from e9ba814eca6f via tempo-catchup 2 + nightly 3 → 15,292
  vectors, COMPLETE == enriched), library 8c0bde2f9ab3 (**15,292 tracks**
  — yesterday's +2 now enriched + vectored; the 02:16 mirror tick was
  playcount/metadata churn only, ZERO imports — count matches the trainer),
  descriptors a0e7a36bf5ed, overrides 294824fc8f98 (refreshed),
  artist-members 0c56ed6a6404 (byte-UNCHANGED again), lyrics a490d0d63286
  (advanced with the 5 meaning derivations).
- Worktree `~/jt-braineval-20261212` from origin/brain-eval (d1aa473d);
  `.env` copied; `/usr/bin/python3` throughout.

## Baselines (harness ids: brain da7d40c944c7 / mood fac50bb68818 / library d18cb8a9ea95)

- **v1 (B1-20261212): retrieval 0.812 / grounding 1.000 / overall 0.906 —
  printed == true, GROUNDING CLEAN** (grd-005 fenced-json flake did NOT
  recur; second clean night in a row; tally stays 13, grd-005 8 of its
  last 15 LLM nights). Retrieval per-probe **bit-identical 15th straight
  night** (0/25 retrieval movers). Routes 8 mood / 7 main. **main-src
  CHANGED c79feb7cfdc0 → 60a545c794af** (main advanced again); routes
  identical on BOTH rulers → routing behavior unaffected.
- **v3 (B3-20261212): headline 0.798** (0.7974 → 0.7979, in-band, led by
  a sentinel moving UP). Groups: artist 0.963 / umbrella_family 0.927 /
  leaf 0.846 (0.847→0.846, the leaf-34 oscillation) / family_decade 0.876 /
  **tempo_family 0.455** (flat) / vibe **0.720** (0.716→0.720, the
  vibe-prod-006 move). Grounding 0.950 true + printed = the standing
  grd-15 trap only (no v3 flakes). Routes identical 29 main / 94 mood /
  1 mood+lexicon / 30 main+decade; primary source **bridge**, bridge_error
  None. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh
  34/15,292 = 0.222%; qvec 348 cached / 0 fresh.

## Findings

1. **A tiny trainer night (tempo 2 + meaning 5 + enrich 3) produced
   exactly TWO v3 movers, one slot each, one in each direction:
   leaf-34 0.52→0.48 (its known 0.48↔0.52 round-trip, now back at 0.48)
   and sentinel vibe-prod-006 0.92→0.96 UP.** v1 retrieval 0 movers.
   Consistent with the meaning-reembeds-move-almost-nothing diagnostic
   (clean series stands: 12-02 125→0, 12-06 43→2, 12-08 57→0).
2. **Sentinels: 8 of 9 bit-exact** — leaf-38 0.44 (6th night off the
   escalate line), leaf-02 0.44, tempo-12 0.12, tempo-16 0.12, tempo-11
   0.04, leaf-20 1.00, leaf-21 0.96; leaf-34 0.48 (oscillation, in band);
   **vibe-prod-006 0.92→0.96 is a sentinel moving UP** — favorable, new
   watch value 0.96 (re-note if it round-trips like leaf-34).
3. **Mood completeness holds: 15,292 == 15,292 enriched == library.**
   Zero-tolerance rule intact; the pipeline fully absorbed yesterday's
   post-trainer imports in one cycle (bpm landed → tempo catch-up →
   vectors in both indexes).
4. **Purity level 0.9159 → 0.9067** (regression 0.0000 both sides) —
   partial retreat from 12-11's jump; trainer-internal, logged, no action.
5. **grd-005 clean ×2** — the fenced-json parser proposal stands on its
   13-night tally (8-of-15 rate); still recommend approval.

## Gate / apply

Nothing ran, nothing applied — IDLE night. End-of-run re-verify: **all 7
NAS shas byte-identical to pre-run** (library/overrides never ticked
mid-run). Brain untouched.

## Queue + asks (unchanged order)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (apply-blocker for any grounding-affecting change).
3. Fenced-json grounding parser (tally 13, 8-of-15 — recommend approval).
4. tempo_family plateau 0.455 (query/predicate-side per 12-07 evidence).
5. grd-12 legacy-tag + Plunderphonics re-export (ruler 34 unresolved).

## Housekeeping

- /tmp snaps kept: brain-snap-20261211 + brain-snap-20261212
  (brain-snap-20261210 pruned).
- Worktree `~/jt-braineval-20261212` removed after commit; local
  brain-eval branch fast-forwarded.
- Foreground rule held ×57.
