# Nightly brain exercise — 2026-12-09 (homemini, 03:05 ET, foreground throughout)

**Outcome (b): 54th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue fully drained in both lanes (E1 bare=0; E2 churn
24/11,545 = 0.21% < 1%); `pick_experiment.py pick` → IDLE (ledger row
2026-12-09T03:07:35).

## Pre-flight

- brain-trainer completed tonight (log run dated 2026-12-09T04:40–04:41Z =
  Dec 8 23:40–23:41 ET): metadata overrides applied 15,159 / 48 stale;
  taxonomy merged 15,206/15,207; **meaning catch-up 2**; nightly enrich **+1**
  (library had +1 import) → 15,207/15,207 enriched, emb 15,432 vectors;
  purity gate ok (candidate 0.8577 vs previous 0.8577, regression 0.0000 —
  note the purity *level* reads 0.8577 tonight vs 0.8647 on 12-07 with no
  purity line on 12-08's 0-enrich night; regression 0.0000 both times,
  trainer-internal, no action); **mood-index nightly: 1 vector updated
  (15,207 total)** — first mood write since 12-07.
- embeddings.bin mtime Dec 8 23:40, mood-index.bin Dec 8 23:41 — both stable
  ~3.4 h before measurement.
- Snapshot `/tmp/brain-snap-20261209` (7 files incl. artist-members /
  overrides / lyrics), NAS sha'd before + after the copy, snapshot sha'd
  against NAS: **verified identical, NAS stable through the copy**.
- Live NAS shas (sha256/12): emb **ae850965817c** (changed from 12-08
  62e7bc904cad via meaning-2 + enrich-1), mood **f3ef3a1afdb4** (changed
  from e021abdee316 via the 1-vector nightly update), library 35ece484ffaa
  (15,207 tracks, +1 import), descriptors 590bd91dd703, overrides
  edcd39698734, artist-members 0c56ed6a6404 (unchanged), lyrics
  391a64760ca6 (advanced Dec 8 05:48).
- Worktree `~/jt-braineval-20261209` from origin/brain-eval (b7eedd7b);
  `.env` copied; `/usr/bin/python3` throughout.

## Baselines (harness ids: brain 43490b25a2b7 / mood 3796bdae6ab9 / library bfd8adb6c51a)

- **v1 (B1-20261209): retrieval 0.812 / grounding 1.000 / overall 0.906 —
  CLEAN, printed = true.** Retrieval per-probe **bit-identical 12th straight
  night** (0/25 retrieval movers; the only row-level change vs 12-08 is
  grd-005 0→1 = last night's fenced-json flake NOT recurring). Flake tally
  stays 12 nights; grd-005 now 7 of its last 12 LLM nights. Routes 8 mood /
  7 main; main-src **b6325632 UNCHANGED** (4th consecutive night).
- **v3 (B3-20261209): headline 0.796 — BIT-IDENTICAL to 12-08 on every one
  of 174 probes (0 movers), SECOND consecutive zero-mover night.** Groups:
  artist 0.963 / umbrella_family 0.924 / leaf 0.846 / family_decade 0.876 /
  tempo_family 0.450 / vibe 0.716. Grounding 0.950 true + printed = the
  standing grd-15 trap only (no v3 flakes). Routes identical 29 main / 94
  mood / 1 mood+lexicon / 30 main+decade; primary source **bridge**, no
  bridge error. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh
  34/15,207 = 0.224% (Plunderphonics cohort); qvec 348 cached / 0 fresh.

## Findings

1. **Tiny-writer night → zero movers, as the diagnostic predicts.** Tonight's
   writes were 2 meaning re-embeds + 1 new-track enrich + 1 mood vector, and
   the result is 0/174 v3 movers and 0/25 v1 retrieval movers. Consistent
   with (but a weak point for — n=2) the meaning-reembeds-move-nothing
   series (12-02: 125→0 · 12-06: 43→2 · 12-08: 57→0). Still Jake-lane,
   still not queued.
2. **Sentinels all held, bit-exact:** leaf-38 0.44 (3rd night off the
   escalate line), leaf-02 0.44, tempo-12 0.12, tempo-16 0.12, tempo-11
   0.04, leaf-20 1.00, vibe-prod-006 0.92, leaf-21 0.96, leaf-34 0.52.
3. **grd-005 clean tonight** after the 12-08 flake — the alternation pattern
   (flake/clean/flake/clean…) continues; proposal evidence unchanged, tally
   stands at 12.

## Gate / apply

Nothing to gate — IDLE night, no candidate built, no gate.py run, nothing
applied. End-of-run: the 5 brain-file shas re-verified byte-identical to the
pre-snapshot readings (gate per the 12-06 standing note; library/overrides
mirror ticks are benign on an idle night). Brain untouched.

## Housekeeping

- score_log.jsonl +2 rows (B1/B3-20261209); score_rows.jsonl +199 rows.
- experiments/ledger.jsonl +1 idle-pick row (auto-appended by pick).
- Snaps kept: /tmp/brain-snap-20261208 + 20261209; 20261207 pruned.
- Worktree removed after push; local brain-eval branch fast-forwarded.
- Foreground rule held (×54).

## Open Jake asks (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask).
2. grd-15 trap reword (the standing v3 apply-blocker: candidate grounding
   can never read 1.000 while the stale trap stands).
3. Fenced-json parser option (a) — 12 flake nights, 7-of-12 rate on grd-005;
   recommend approval.
4. tempo_family 0.450 plateau (predicate-side evidence from 12-07; main-idx
   diag 0.100).
5. grd-12 legacy-tag + Plunderphonics re-export (ruler fresh-rate 0.224%,
   34/15,207 unresolved).
