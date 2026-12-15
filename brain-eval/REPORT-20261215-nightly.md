# Nightly brain exercise — 2026-12-15 (homemini, 03:05 launchd)

**Outcome (b): 60th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue empty in both lanes; pick = IDLE (ledger
2026-12-15T03:06:46). No candidate was built, no gate was run, no index was
written.

## Pre-flight

- brain-trainer: ONE clean run, first attempt (12-14 23:40 EST /
  2026-12-15T04:40Z) — **the 12-14 EBADF crash did NOT recur** (ask #4 stays
  filed on one occurrence). The run: overrides applied 15,430 (70 stale) +
  artist members 712 groups / 6,973 carriers + taxonomy merge 15,290/15,500 +
  **meaning catch-up 24** (lyrics→meaning, main-index re-embeds, no Gemma
  pressure beyond it) + nightly enrich **0** ("library fully enriched —
  nothing to do tonight", 15,500/15,500). No tempo catch-up, no mood-index
  write, no prune, and (correctly) no purity-gate line — the purity gate runs
  with the nightly enrich pass, which processed 0.
- Brain files stable **~3.4 h** at measurement (emb mtime Dec 14 23:41 EST,
  measured 03:05) — comfortable margin, unlike last night's thin 5.5 min.
- Snapshot `/tmp/brain-snap-20261215` sha-verified before AND after copy, NAS
  identical both reads: emb **04bb0826ebcd** (was f14fada7f7a4 — the 24
  meaning re-embeds), mood **20f234d0061c UNCHANGED** (meaning catch-up
  touches only the main index; first mood-identical night since 12-10),
  descriptors a663ba22fa81 (15,645 = 15,500 + 145 orphans), library
  144d9de23d06 (15,500 entries, count unchanged; mtime Dec 14 21:39 =
  playcount churn, zero imports).
- Harness ids: brain_id 982fa666c6a4 / mood_id ad459b6e7a70 (unchanged) /
  library_sha ed3a762999e9.

## Pick

`pick_experiment.py pick` → **IDLE**. E1 ineligible (bare mood vectors = 0),
E2 ineligible (genre-tag churn 26/11,545 = 0.23%, needs >1%). No other items
in either lane. gemma4 promotion pricing item **still not queued** (top ask,
4th consecutive night it would have been the pick).

## Baselines

**v1 (B1-20261215): retrieval 0.815 / grounding 1.000 / overall 0.908 —
all 25 probes bit-identical to 12-14, routes included (8 mood / 7 main).**
The brain changed (24 meaning re-embeds) but no v1 probe moved a slot.
Grounding printed CLEAN — no fenced-JSON flake (tally stays 14, now 9 of
last 18 LLM nights). **main_src CHANGED again 7d11bb197472→6c59cf9085d1**
(3rd churn in 3 nights) with routes identical on both rulers = routing
unaffected, same benign signature.

**v3 (B3-20261215): headline 0.797 (0.7974), 0/174 MOVERS — a bit-identical
per-probe scoreboard on a changed brain.** Groups: artist 0.963 /
umbrella_family 0.927 / leaf 0.847 / family_decade 0.875 / **tempo_family
0.453** / vibe 0.720. Grounding 0.950 = grd-15 trap only (standing
apply-blocker, same cited-3 shape). Routes identical 29/94/1/30; primary
source bridge; eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh;
qvec 348 cached / 0 fresh.

**Meaning-reembed diagnostic gains its 4th clean point:** tonight was a
single-writer night (24 meaning re-embeds, nothing else touched either
index) and produced **zero movers**. Clean series now: 12-02 125→0 movers,
12-06 43→2, 12-08 57→0, **12-15 24→0**. Meaning re-embeds are consistently
retrieval-neutral on both rulers — the strongest single-cause point yet
(12-13/12-14 were multi-writer and can't be attributed).

**Sentinels — all 9 bit-exact, two watch updates:**
- **tempo-16 0.08 HELD a 2nd consecutive night (n_expected 262 unchanged) —
  the pre-registered de-escalation condition fired.** Watch RETIRED; 0.08 is
  the new resting value, treat any future move as a fresh event.
- **leaf-02 HELD 0.36** (no further drop, no round-trip yet) — watch stays
  armed at 0.36; escalate on another drop, de-escalate on a round-trip to
  0.44.
- leaf-38 0.44 (9th night), leaf-34 0.52, tempo-12 0.12, tempo-11 0.04,
  leaf-20 1.00, vibe-prod-006 0.96, leaf-21 0.96 — bit-exact. Last night's
  leaf movers all held (leaf-12 0.72, leaf-33 0.52, leaf-47 0.52,
  leaf-18 0.96).

## End-of-run verification

All FOUR NAS files (emb / mood / descriptors / library) byte-identical to the
pre-run read — zero mid-run mirror ticks, nothing I measured was invalidated;
nothing I wrote touched the NAS.

## Jake asks (order unchanged; #4 updated)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (v3 grounding apply-blocker).
3. Fenced-JSON parser, option (a) — tally 14, 9-of-18 (clean again tonight),
   proven probe-agnostic. Recommend approval.
4. brain-trainer EBADF crash — **did not recur tonight** (first attempt ran
   clean); still worth the fd-handling look, one strike on record.
5. tempo_family 0.453 plateau (query/predicate-side per 12-07 evidence).
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping

- /tmp snaps kept: 20261214 + 20261215 (20261213 pruned).
- Worktree /tmp/wt-brain-eval-20261215 from brain-eval (de5ecba1), removed
  after commit; local brain-eval branch fast-forwarded.
- Foreground rule held ×60.
