# Nightly brain exercise — 2026-12-10 (homemini, 03:05 ET, foreground throughout)

**Outcome (b): 55th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue fully drained in both lanes (E1 bare=0; E2 churn
24/11,545 = 0.21% < 1%); `pick_experiment.py pick` → IDLE (ledger row
2026-12-10T03:09:28).

## Pre-flight

- brain-trainer completed tonight (log run 2026-12-10T04:40–04:46Z =
  Dec 9 23:40–23:46 ET) — the busiest writer night since 12-07: metadata
  overrides applied 15,234 / 46 stale; **mood-index prune: 1 vector removed**
  (15,207 → 15,206, undo copy at `mood-index.bin.prune.bak`); taxonomy
  merged 15,206/15,280; **tempo catch-up 1** (encoding v3, newly analysed);
  **meaning catch-up 10**; nightly enrich **+74** (library +73 imports) →
  **15,280/15,280 enriched**, emb 15,506 vectors, mood 15,280 vectors;
  purity gate ok (candidate 0.8507 vs previous 0.8507, regression 0.0000 —
  level note: 0.8577 → 0.8507 across the import wave, trainer-internal,
  regression 0.0000, no action); orphan descriptors 141 → 142 (benign).
- embeddings.bin and mood-index.bin mtimes both Dec 9 23:46 — stable ~3.3 h
  before measurement.
- Snapshot `/tmp/brain-snap-20261210` (7 files incl. artist-members /
  overrides / lyrics), NAS sha'd before + after the copy, snapshot sha'd
  against NAS: **verified identical, NAS stable through the copy**. (First
  copy attempt was a zsh word-split no-op that copied nothing; caught by the
  sha step and redone correctly — no NAS file was ever written.)
- Live NAS shas (sha256/12): emb **8fd4664134e0** (changed from 12-09
  ae850965817c via prune-adjacent enrich wave: tempo-1 + meaning-10 +
  enrich-74), mood **af25af9646dc** (changed from f3ef3a1afdb4 via prune −1
  then tempo-catchup 1 + nightly 74 → 15,280 vectors), library daa9b4850f2a
  (15,280 tracks, +73 imports), descriptors aea0077e4e71, overrides
  4a24bc08c81e (mtime Dec 10 02:18 — normal mirror tick pre-run),
  artist-members 0c56ed6a6404 (unchanged), lyrics d5edaba1084b (advanced
  Dec 9 08:15).
- Worktree `~/jt-braineval-20261210` from origin/brain-eval (7b6c087c);
  `.env` copied; `/usr/bin/python3` throughout; OpenAI key probed 200 first.

## Baselines (harness ids: brain 887f4c3d177c / mood 2b95a9bbb159 / library dbe50b4e3993)

- **v1 (B1-20261210): retrieval 0.812 / grounding printed 0.900 → true
  1.000 / overall true 0.906.** Retrieval per-probe **bit-identical 13th
  straight night** (0/25 retrieval movers). **grd-005 FENCED-JSON FLAKE
  AGAIN** — raw reply opens with ` ```json ` and the parser scores it
  "unparseable (reply was not JSON)"; all 5 cited Nirvana tracks (Come as
  You Are / Smells Like Teen Spirit / Heart-Shaped Box / Dumb / All
  Apologies) verified real in library.json, zero fabrication. Flake tally
  now **13 nights; grd-005 8 of its last 13 LLM nights** (proposal updated
  in-commit). Routes 8 mood / 7 main; main-src **b6325632 UNCHANGED** (5th
  consecutive night).
- **v3 (B3-20261210): headline 0.797** (0.7969, from 0.796 — in-band
  uptick). Groups: artist 0.963 / umbrella_family 0.927 / leaf 0.847 /
  family_decade 0.876 / tempo_family 0.453 / vibe 0.716. Grounding 0.950
  true + printed = the standing grd-15 trap only (no v3 flakes). Routes
  identical 29 main / 94 mood / 1 mood+lexicon / 30 main+decade; primary
  source **bridge**, no bridge error. eval_set c2d5e57c / vocab 3c6d2e22
  unchanged; ruler fresh 34/15,280 = 0.223%; qvec 348 cached / 0 fresh.

## Findings

1. **Biggest writer night since 12-07 → only 3/174 v3 movers, ALL UP (+1
   slot each): leaf-09 0.60→0.64, tempo-05 0.72→0.76, umb-05 0.44→0.48;
   v1 retrieval 0 movers.** A +73-import, 74-enrich, 74-mood-update,
   1-prune night producing exclusively upward one-slot churn is the
   cleanest add-wave the eval has seen — no dilution hits on any watched
   probe (contrast 12-05's 22-mover two-sided wave on +198). Multi-writer
   night, so NOT a clean point for the meaning-reembeds diagnostic (the 10
   meaning re-embeds are unattributable here); the clean series stands
   (12-02 125→0, 12-06 43→2, 12-08 57→0).
2. **Sentinels ALL HELD bit-exact:** leaf-38 0.44 (4th night off the
   escalate line), leaf-02 0.44, tempo-12 0.12, tempo-16 0.12, tempo-11
   0.04, leaf-20 1.00, vibe-prod-006 0.92, leaf-21 0.96, leaf-34 0.52.
3. **Mood prune fired for the first time in weeks** (1 vector, with an
   undo copy) and the end-state is exactly complete: mood 15,280 ==
   library 15,280. Zero-tolerance completeness rule intact.
4. **grd-005 fenced-json flake recurs** — tally 13, 8-of-13 rate. The
   fenced-json parser proposal (PROPOSAL-grd16-fenced-json-parse.md)
   remains the #3 Jake ask; evidence appended; recommend approval.

## Gate / apply

Nothing ran, nothing applied — IDLE night. End-of-run re-verify: **all 7
NAS shas byte-identical to pre-run** (library/overrides never ticked
mid-run). Brain untouched.

## Queue + asks (unchanged order)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (apply-blocker for any grounding-affecting change).
3. Fenced-json grounding parser (tally 13, 8-of-13 — recommend approval).
4. tempo_family plateau 0.453 (query/predicate-side per 12-07 evidence).
5. grd-12 legacy-tag + Plunderphonics re-export (ruler 34 unresolved).

## Housekeeping

- /tmp snaps kept: brain-snap-20261209 + brain-snap-20261210
  (brain-snap-20261208 pruned).
- Worktree `~/jt-braineval-20261210` removed after commit; local
  brain-eval branch fast-forwarded.
- Foreground rule held ×55.
