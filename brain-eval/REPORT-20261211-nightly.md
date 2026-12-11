# Nightly brain exercise — 2026-12-11 (homemini, 03:05 ET, foreground throughout)

**Outcome (b): 56th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue fully drained in both lanes (E1 bare=0; E2 churn
24/11,545 = 0.21% < 1%); `pick_experiment.py pick` → IDLE (ledger row
2026-12-11T03:17:13).

## Pre-flight

- brain-trainer completed tonight (log run 2026-12-11T04:40–04:55Z =
  Dec 10 23:40–23:55 ET): metadata overrides applied 15,243 / 46 stale;
  artist members 712 groups / 6,902 tracks carry members (was 6,912 — ten
  tracks' membership rows dropped with the overrides refresh, benign);
  **mood-index prune: 1 vector removed** (15,280 → 15,279, undo copy at
  `mood-index.bin.prune.bak`); taxonomy merged 15,279/15,289;
  **meaning catch-up 53** (biggest since 12-08's 57); nightly enrich **+10**
  → **15,289/15,289 enriched**, emb 15,516 vectors, mood 15,289 vectors;
  **purity gate ok with a notable LEVEL JUMP UP: 0.8507 → 0.9159**
  (candidate == previous, regression 0.0000, trainer-internal — the level
  has wandered 0.8647→0.8577→0.8507→0.9159 across recent waves; upward,
  no action); orphan descriptors 142 → 143 (benign).
- embeddings.bin mtime Dec 10 23:51, mood-index.bin 23:54 — stable ~3.2 h
  before measurement.
- Snapshot `/tmp/brain-snap-20261211` (7 files incl. artist-members /
  overrides / lyrics), NAS sha'd before + after the copy, snapshot sha'd
  against NAS: **NAS STABLE THROUGH COPY + SNAPSHOT IDENTICAL TO NAS**.
  (First pre-sha pass stalled >5 min on a transient SMB slow read at
  lyrics.json and was killed — reads only, nothing written; mount probed
  responsive and the full pass redone clean.)
- Live NAS shas (sha256/12): emb **6babaedca41c** (changed from 12-10
  8fd4664134e0 via meaning-53 + enrich-10), mood **e9ba814eca6f** (changed
  from af25af9646dc via prune −1 + nightly 10 → 15,289 vectors), library
  d541456b983f (**15,291 tracks** — +2 imported AFTER the trainer run,
  unenriched/vectorless until tomorrow's trainer; expected-set growth only),
  descriptors fbdbfdca4ce0, overrides ef0ea2542b8c (refreshed Dec 10),
  artist-members 0c56ed6a6404 (byte-UNCHANGED), lyrics 28c44b95e1e4
  (advanced with the 53 meaning derivations).
- Worktree `~/jt-braineval-20261211` from origin/brain-eval (783a5bb8);
  `.env` copied; `/usr/bin/python3` throughout; OpenAI key 1-token-probed
  200 first.

## Baselines (harness ids: brain 40ef81e115cb / mood 48d4a6c7f3c3 / library 526c44756fc7)

- **v1 (B1-20261211): retrieval 0.812 / grounding 1.000 / overall 0.906 —
  printed == true, GROUNDING CLEAN** (grd-005 fenced-json flake did NOT
  recur; tally stays 13 nights, grd-005 now 8 of its last 14 LLM nights).
  Retrieval per-probe **bit-identical 14th straight night** (0/25 retrieval
  movers; the only v1 mover is grd-005 itself clearing 0→1). Routes
  8 mood / 7 main. **main-src CHANGED b6325632 → c79feb7cfdc0** after 5
  unchanged nights (main advanced via PRs #395/#397/#398 — sidebar order,
  iPod list renames, genres The-sort); routes identical on BOTH rulers →
  routing behavior unaffected by the merges.
- **v3 (B3-20261211): headline 0.797** (0.7974, from 0.7969 — in-band).
  Groups: artist 0.963 / umbrella_family 0.927 / leaf 0.847 /
  family_decade 0.876 / **tempo_family 0.455** (0.453→0.455, the one
  mover) / vibe 0.716. Grounding 0.950 true + printed = the standing
  grd-15 trap only (no v3 flakes). Routes identical 29 main / 94 mood /
  1 mood+lexicon / 30 main+decade; primary source **bridge**, bridge_error
  None. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh
  34/15,291 = 0.222%; qvec 348 cached / 0 fresh.

## Findings

1. **A 53-meaning + 10-enrich + 1-prune night produced exactly ONE v3
   mover, UP one slot (tempo-07 0.64→0.68); v1 retrieval 0 movers.**
   Multi-writer (10 enrichments ride along), so not a CLEAN point for the
   meaning-reembeds-move-nothing diagnostic, but strongly consistent with
   it (clean series stands: 12-02 125→0, 12-06 43→2, 12-08 57→0; tonight
   53+10 → 1).
2. **Sentinels ALL HELD bit-exact:** leaf-38 0.44 (5th night off the
   escalate line), leaf-02 0.44, tempo-12 0.12, tempo-16 0.12, tempo-11
   0.04, leaf-20 1.00, vibe-prod-006 0.92, leaf-21 0.96, leaf-34 0.52.
3. **Mood completeness holds through a second consecutive prune:** mood
   15,289 == enriched library 15,289 (the 2 post-trainer imports are not
   yet due a vector). Zero-tolerance rule intact.
4. **Trainer purity level jumped UP 0.8507 → 0.9159** (regression 0.0000
   both sides). Largest single-night level move seen; direction is
   favorable and the gate is trainer-internal — logged, no action.
5. **grd-005 clean tonight** — the fenced-json parser proposal stands on
   its 13-night tally (8-of-14 rate); still recommend approval.

## Gate / apply

Nothing ran, nothing applied — IDLE night. End-of-run re-verify: **all 7
NAS shas byte-identical to pre-run** (library/overrides never ticked
mid-run). Brain untouched.

## Queue + asks (unchanged order)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (apply-blocker for any grounding-affecting change).
3. Fenced-json grounding parser (tally 13, 8-of-14 — recommend approval).
4. tempo_family plateau 0.455 (query/predicate-side per 12-07 evidence).
5. grd-12 legacy-tag + Plunderphonics re-export (ruler 34 unresolved).

## Housekeeping

- /tmp snaps kept: brain-snap-20261210 + brain-snap-20261211
  (brain-snap-20261209 pruned).
- Worktree `~/jt-braineval-20261211` removed after commit; local
  brain-eval branch fast-forwarded.
- Foreground rule held ×56.
