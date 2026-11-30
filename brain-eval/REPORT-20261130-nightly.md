# Nightly brain-eval — 2026-11-30 (homemini)

**Outcome: IDLE (45th consecutive) — baselines only, nothing applied, brain untouched.
v3 headline 0.797, one slot under the 0.798 series high. ZERO parser flakes on either
ruler — first fully clean grounding night since 11-25: v1 grounding 1.000 printed AND
true (grd-005 recovered 0→1, its 3-night class-2 streak confirmed transient), v3
grounding 0.950 true and printed = grd-15 trap only (the known apply-blocker).
v1 retrieval bit-identical a third straight night. Movers 2/174 on v3, net −0.08.**

## Pre-flight
- brain-trainer finished 23:42 EST (log dated 2026-11-30T04:42Z): metadata overrides
  applied 14,848 / 47 stale; artist members 712 groups / 6,782 tracks; **mood prune 1
  vector** for a track no longer in the library (14,885 → 14,884, undo copy
  `mood-index.bin.prune.bak` — LOGGED, the known-benign class); taxonomy merged onto
  14,884 of 14,895; tempo catch-up 9 (encoding v3) + mood tempo-catchup 9; meaning
  catch-up 6; +11 newly enriched; purity gate ok (0.8939 vs 0.8939, regression 0.0000).
  Library grew **14,885 → 14,895** (+10); embeddings.bin **15,108 → 15,119** vectors;
  mood-index **14,895** vectors.
- embeddings.bin / mood-index.bin mtimes 23:42 EST — stable ~3.4 h before measurement.
- Snapshot `/tmp/brain-snap-20261130`, sha256-verified against NAS before AND after copy:
  - embeddings.bin `72c1e7bb895f` (15,119 vectors)
  - mood-index.bin `951071b711bb` (14,895 vectors)
  - library.json `6516f9cdfb51` (14,895 tracks)
  - ⚠️ copied only the 4 core files this night (not artist-members / overrides /
    lyrics — those are trainer inputs, not eval inputs; results confirm: artist group
    and routes identical). Restore the 7-file convention next night for consistency.
- Worktree `/tmp/jt-braineval-20261130` from origin/brain-eval (8169975d), .env copied.

## Pick
`pick_experiment.py pick` → **IDLE** — E1 bare mood vectors = 0; E2 genre-tag churn
24/11,545 = 0.21% (need >1%). Queue remains fully drained both lanes. Ledger 'picked'
event written (2026-11-30T03:08:33).

## v1 (B1-20261130)
**retrieval 0.812 / grounding 1.000 printed AND true / overall 0.906.**
- **Zero retrieval movers vs 11-29 — bit-identical a third straight night** (ret-011
  0.48, ret-012 0.85, ret-013 0.20, ret-014 0.07, ret-015 0.90, traps clean).
  Routes 8 mood / 7 main, identical. The +10 add wave moved nothing.
- Sole mover: **grd-005 0→1.00** — the 3-consecutive-night class-2 flake did NOT fire;
  confirmed transient/intermittent, exactly its documented failure mode. Flake tally
  UNCHANGED at 9 nights / 5 probes (tonight adds nothing). PROPOSAL-grd16 stands as
  filed (recommend approval — Jake ask #3).

## v3 (B3-20261130)
**headline 0.797** (one slot under the 0.798 high); **grounding 0.950 true and printed
= grd-15 trap only, zero v3 parser flakes.** Primary source **bridge**; routes
identical 29/94/1/30. Ruler fresh. qvec frozen (348 cached / 0 fresh);
eval_set_v3 `c2d5e57c` / vocab `3c6d2e22` unchanged.
- Groups: artist 0.963 / umbrella 0.927 / **leaf 0.848** / family_decade 0.877 /
  **tempo_family 0.445** (−0.008, see movers — still 2nd-highest ever; Jake ask #4) /
  vibe 0.720 (held).
- Movers **2/174 net −0.08**, both known-churn probes on a night the brain genuinely
  changed (+10 tracks, 9 tempo re-embeds, 6 meaning re-embeds):
  - **v3-tempo-16 0.24 → 0.12** — inside its documented 0.08–0.24 bounce band
    (watch stays CLOSED; re-open only on a sustained slide below 0.08).
  - **v3-leaf-02 0.52 → 0.56** — exact reversal of 11-29's single-slot dip.
- **leaf-38 HELD 0.44 a fourth straight night** (watch unchanged; escalate <0.40 or
  leaf-group drag >0.01 — leaf group actually ticked UP 0.847→0.848).

## main-src stability
⚠️ origin/main ADVANCED cbdf973b → **9592e4db** (PR #526 iPod IPC latency + tests +
top1000-name — ZERO rag/bridge/router/common-vocab files). Benign, confirmed by
identical routes on both rulers. **9592e4db = new stability baseline.**

## Apply decision
IDLE → nothing measured against the gate, nothing applied. End-of-run verification:
NAS embeddings.bin `72c1e7bb895f` / mood-index.bin `951071b711bb` byte-identical to
pre-measurement shas, mtimes still 23:42 EST. **Brain untouched.**

## Standing Jake asks (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask).**
2. grd-15 reword (apply-blocker; PROPOSAL-grd15).
3. Fenced-json parser (PROPOSAL-grd16) — 9 flake nights / 5 probes; tonight's clean
   night doesn't weaken the case (intermittence is the point). Recommend approval.
4. tempo_family 0.445 (self-improving via tempo-v3; watch).
5. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping
Snaps kept 20261129 + 20261130 (pruned ..1121–1128). Worktree removed after commit.
Foreground rule held ×45.
