# Nightly brain exercise — 2026-12-08 (homemini, 03:05 ET, foreground throughout)

**Outcome (b): 53rd consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue fully drained in both lanes (E1 bare=0; E2 churn
24/11,545 = 0.21% < 1%); `pick_experiment.py pick` → IDLE.

## Pre-flight

- brain-trainer completed tonight (log run dated 2026-12-08T04:40–04:42Z =
  Dec 7 23:40 ET): metadata overrides applied 15,158 / 48 stale; taxonomy
  merged 15,206/15,206; **meaning catch-up 57** re-embeds; nightly enrich 0
  ("library fully enriched — nothing to do"). No tempo catch-up, no mood
  write, no prune, no purity line (0-enrich path).
- embeddings.bin mtime Dec 7 23:42, stable ~3.4 h before measurement;
  mood-index.bin mtime Dec 6 23:47 (byte-identical to 12-07, sha
  e021abdee316 — no mood write tonight, as the log says).
- Snapshot `/tmp/brain-snap-20261208` (7 files incl. artist-members /
  overrides / lyrics), NAS sha'd before + after the copy, snapshot sha'd
  against NAS: **verified identical**.
- Live NAS shas (sha256/12): emb **62e7bc904cad** (changed from 12-07
  4e6f729d0712 via the 57 meaning re-embeds), mood **e021abdee316**
  (unchanged), library 331d9c3b2054 (15,206 tracks, zero imports),
  descriptors ea5cbf2f9cf9, overrides 05dfb3bf0d87, artist-members
  0c56ed6a6404, lyrics 73884bc664c5.
- Worktree `/tmp/jt-braineval-20261208` from origin/brain-eval (6a2624ef);
  `.env` copied; `/usr/bin/python3` throughout.

## Baselines (harness ids: brain 0de1fbb79b07 / mood fe6cc0196696 / library 23ba1e0cbfd1)

- **v1 (B1-20261208): retrieval 0.812 / grounding printed 0.900 / overall
  printed 0.856.** Retrieval per-probe **bit-identical 11th straight night**
  (0/25 retrieval movers). The single grounding miss is **grd-005
  "unparseable (reply was not JSON)" = the known fenced-json parser flake**:
  raw_excerpt is a well-formed object inside a ```json fence citing 5
  Nirvana tracks, **all 5 verified real in library.json by artist+title
  during the run** → **true grounding 1.000, true overall 0.906**. Flake
  tally now 12 nights; grd-005 7 of its last 11 LLM nights (proposal
  updated in-commit). Routes 8 mood / 7 main; main-src **b6325632 UNCHANGED**
  (3rd consecutive night).
- **v3 (B3-20261208): headline 0.796 — BIT-IDENTICAL to 12-07 on every one
  of 174 probes** (0 movers). Groups: artist 0.963 / umbrella_family 0.924 /
  leaf 0.846 / family_decade 0.876 / tempo_family 0.450 / vibe 0.716.
  Grounding 0.950 true + printed = the standing grd-15 trap only (no parser
  flakes on v3 tonight). Routes identical 29 main / 94 mood / 1 mood+lexicon
  / 30 main+decade; primary source **bridge**. eval_set c2d5e57c / vocab
  3c6d2e22 unchanged; ruler fresh; qvec 348 cached / 0 fresh.

## Findings

1. **Meaning-reembeds-move-nothing diagnostic: strongest point yet.** Tonight
   was a single-writer night (meaning catch-up 57 ONLY — no imports, no
   tempo, no mood write) and the result is **57 re-embeds → 0 movers of 174
   v3 probes and 0 of 25 v1 retrieval probes**. The clean series is now
   12-02: 125→0 · 12-06: 43→2 · 12-08: 57→0. The lyric-meaning line in the
   MAIN index text is retrieval-inert at the probe level. (Already filed as
   a Jake-lane diagnostic 12-02; tonight's point appended, still not queued —
   consistent with the E8 finding that the meaning line helps neither index.)
2. **Sentinels all held:** leaf-38 0.44 (recovered state holds, 2nd night off
   the escalate line — watch stays relaxed), leaf-02 0.44 (post-House-dilution
   recovery holds), tempo-12 0.12, tempo-16 0.12, tempo-11 0.04 (holding its
   12-07 uptick), leaf-20 1.00, vibe-prod-006 0.92, leaf-21 0.96, leaf-34
   0.52 (held after the 12-07 round-trip up).
3. **grd-005 fenced-json flake recurred** after two clean nights — see
   baselines above and the proposal update.

## Gate / apply

Nothing to gate — IDLE night, no candidate built, no gate.py run, nothing
applied. End-of-run: **all 7 NAS shas re-verified byte-identical** to the
pre-snapshot readings (sorted-diff clean; library/overrides didn't even tick
tonight). Brain untouched.

## Housekeeping

- score_log.jsonl +2 rows (B1/B3-20261208); score_rows.jsonl +199 rows.
- PROPOSAL-grd16-fenced-json-parse.md updated (tally 12, rate 7/11).
- Snaps kept: /tmp/brain-snap-20261207 + 20261208; 20261206 pruned.
- Worktree removed after push; local brain-eval branch fast-forwarded.
- Foreground rule held (×53).

## Open Jake asks (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask).
2. grd-15 trap reword (the standing v3 apply-blocker: candidate grounding
   can never read 1.000 while the stale trap stands).
3. Fenced-json parser option (a) — 12 flake nights, 7-of-11 rate on grd-005;
   recommend approval.
4. tempo_family 0.450 plateau (predicate-side evidence from 12-07's 168
   tempo re-embeds moving only 2 probes; main-idx diag 0.100).
5. grd-12 legacy-tag + Plunderphonics re-export (ruler fresh-rate 0.224%,
   34/15,206 unresolved, Plunderphonics 32 of 34).
