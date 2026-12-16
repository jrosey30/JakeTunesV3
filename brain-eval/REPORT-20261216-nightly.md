# Nightly brain exercise — 2026-12-16 (homemini, 03:05 launchd)

**Outcome (b): 61st consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue empty in both lanes; pick = IDLE. No candidate was
built, no gate was run, no index was written.

## Pre-flight

- brain-trainer: ONE clean run, first attempt (12-15 23:40 EST /
  2026-12-16T04:40Z) — **EBADF did NOT recur, 2nd consecutive clean night**
  (ask #4 stays filed on the single 12-14 occurrence). The run: overrides
  applied 15,453 (70 stale; +23 vs last night = the new imports) + artist
  members 712 groups / 6,973 carriers + taxonomy merge 15,290/15,523 +
  **meaning catch-up 14** + **nightly enrich +23** (library 15,500→15,523,
  brain now 15,523/15,523 fully enriched; embeddings.bin 15,729→15,752
  vectors) + mood-index nightly 23 vectors (15,500→15,523). No tempo
  catch-up, no prune.
- **Purity-gate WATCH (new):** tonight's line reads `candidate 0.8643 vs
  previous 0.8643, regression 0.0000`. The LEVEL dropped from 12-14's
  0.9029 to 0.8643 (−0.039, the largest settle in the series:
  0.9159→0.9067→0.9008→0.9029→0.8643). Regression-as-gated is 0.0000 (the
  trainer recomputes "previous" on the same basis), and both production
  rulers show essentially zero movement tonight, so this is
  trainer-internal purity accounting, not a retrieval event — but a level
  move this size is worth a watch: if the next enrich night settles again
  AND probes start moving, diagnose before trusting the gate.
- Brain files stable **~3.4 h** at measurement (emb/mood mtime Dec 15 23:42
  EST, measured 03:05).
- Snapshot `/tmp/brain-snap-20261216` (7 files incl. aux
  overrides/members/lyrics) sha-verified before AND after copy, NAS
  identical both reads: emb **486e5f80b90e** (was 04bb0826ebcd — the +23
  enrich + 14 meaning re-embeds), mood **6bd1a442b78d** (was 20f234d0061c —
  +23 new vectors), descriptors 11c127cf7947 (15,668 = 15,523 + 145
  orphans per trainer log), library 5fcc8a320501 (15,523 entries).
- Harness ids: brain_id 10c1c22e3108 / mood_id 2217ad91386c / library_sha
  461c41d5b0a8.

## Pick

`pick_experiment.py pick` → **IDLE**. E1 ineligible (bare mood vectors = 0 —
the +23 imports all arrived WITH descriptors/mood vectors), E2 ineligible
(genre-tag churn 26/11,545 = 0.23%, needs >1%). No other items in either
lane. gemma4 promotion pricing item **still not queued** (top ask, 5th
consecutive night it would have been the pick).

## Baselines

**v1 (B1-20261216): retrieval 0.812 / grounding 1.000 / overall 0.906 —
ONE mover: ret-007 0.88→0.84 (−1 slot of 25).** The whole topline dip
0.815→0.812 is that single slot. ret-007 is the probe whose mood-index
reading tracked the October bare-cohort episode; tonight 23 fresh mood
vectors landed, so a new track displacing one top-25 hit is the expected
mechanism. In-band wobble on a changed brain — **new watch value 0.84**
(de-escalate on a round-trip to 0.88; look closer only if it drops again).
All other 24 probes bit-identical, routes 8 mood / 7 main unchanged.
Grounding CLEAN — no fenced-JSON flake (tally stays 14, now 9 of last 19
LLM nights). **main_src UNCHANGED (6c59cf9085d1)** — the 3-night churn
streak ended; routing identical on both rulers throughout, as it was
during the churn.

**v3 (B3-20261216): headline 0.797 (0.7974), 0/154 retrieval movers — a
bit-identical per-probe scoreboard on a +23-track, dual-index-write
night.** Groups: artist 0.963 / umbrella_family 0.927 / leaf 0.847 /
family_decade 0.875 / **tempo_family 0.453** / vibe 0.720. Grounding
0.950 = grd-15 trap only (standing apply-blocker, same cited-3 shape).
Routes identical 29/94/1/30; primary source bridge; eval_set c2d5e57c /
vocab 3c6d2e22 unchanged; **ruler fresh (34/15,523 = 0.22% unresolved —
all 23 new imports' tags resolve)**; qvec 348 cached / 0 fresh.

**Meaning-reembed diagnostic: a 5th supporting (multi-writer) point.**
Tonight's 14 meaning re-embeds rode along with the +23 enrich and produced
zero v3 movers. The clean single-writer series stands at 4 (12-02 125→0,
12-06 43→2, 12-08 57→0, 12-15 24→0); tonight corroborates but, being
multi-writer, doesn't extend the clean count.

## Sentinels

All 13 bit-exact: **leaf-02 HELD 0.36 (watch stays ARMED** — escalate on
another drop, de-escalate on a round-trip to 0.44); tempo-16 0.08 (watch
retired 12-15, resting value confirmed again); leaf-38 0.44 (10th night),
leaf-34 0.52, tempo-12 0.12, tempo-11 0.04, leaf-20 1.00, vibe-prod-006
0.96, leaf-21 0.96, and 12-14's movers all held (leaf-12 0.72, leaf-33
0.52, leaf-47 0.52, leaf-18 0.96).

## Applied / rejected

Nothing applied, nothing rejected — no candidate existed. Live brain
untouched: **end-of-run re-check = all 7 NAS shas byte-identical to
pre-run, zero mid-run ticks.** Foreground rule held (×61).

## Standing asks for Jake (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask; the
   queue has been empty 5 straight nights — this is the only identified
   candidate to fill it).
2. grd-15 trap reword (apply-blocker — v3 grounding is pinned at 0.950
   until it lands).
3. Fenced-JSON grounding parser (tally 14 flakes, 9 of last 19 LLM
   nights; probe-agnostic; recommend approval).
4. Trainer EBADF fd-handling (one strike 12-14; 2 clean nights since).
5. tempo_family 0.453 (main-idx diag 0.100) — E7/E10 both Jake-lane.
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping

/tmp snaps kept 20261215 + 20261216 (20261214 pruned). Worktree
/tmp/wt-brain-eval-20261216 from brain-eval d8a7fee6, removed after
commit. New watch items for 12-17: purity level 0.8643 (see pre-flight),
v1 ret-007 0.84.
