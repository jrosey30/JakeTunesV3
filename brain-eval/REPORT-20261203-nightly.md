# Nightly brain-eval — 2026-12-03 (homemini, 03:05 ET, foreground throughout)

**Outcome (b): IDLE — 48th consecutive. Baselines only, nothing applied, brain untouched.**
End-of-run: all 7 NAS state files sha256-re-verified byte-identical to the pre-measurement
snapshot (`/tmp/nas-shas-pre-20261203.txt`).

## Pipeline pre-check
- brain-trainer finished clean 23:45 ET 12-02 (launchd): metadata overrides 14,887 applied /
  47 stale; taxonomy merged 14,907 of 14,934; meaning catch-up 66; nightly enrich **+27**
  (14,907 → 14,934/14,934); purity gate 0.8524 vs 0.8524, regression 0.0000 ok; mood-index
  nightly 27 vectors (14,934 total); embeddings.bin now **15,158 vectors**. No mood prune line.
- Brain files stable ~3.4h before snapshot (mtimes 23:44/23:45). Only writer tonight = trainer.
- Snapshot: 7-file convention, sha-verified before + after copy, NAS re-checked mid-copy.

## IDs
- live embeddings.bin sha256 `a7c809018068` (15,158 vec) — CHANGED from 12-02 (`5d11ef807b49`, +27 enrich)
- live mood-index.bin sha256 `868cbb65e5e9` (14,934 vec) — CHANGED from 12-02 (`424bdd4ca21d`)
- library.json `31ac6ab5f0ab` — 14,934 tracks (+27 imports since 12-02)
- harness ids: brain_id `474aee73700e` / mood_id `9a6782e9f57c`
- eval_set_v3 `c2d5e57c9f53` / vocab `3c6d2e22e73f` unchanged; ruler fresh; qvec all cached

## Baselines
- **v1: 0.812 / 1.000 / 0.906** — retrieval bit-identical **6th straight night** (0/25 movers);
  all traps clean; ZERO parser flakes; routes 8 mood / 7 main.
- **v3: headline 0.797, grounding 0.950** (grd-15 colloquial-dance trap only — the standing
  apply-blocker ask); groups: artist 0.963 / umbrella_family 0.927 / **leaf 0.850** (+0.002) /
  family_decade 0.877 / tempo_family 0.445 / vibe 0.720; routes identical 29/94/1/30;
  primary source **bridge**; zero parser flakes **4th consecutive night** (tally stays 9 nights / 5 probes).
- Movers vs 12-02: **2/174 v3, both UP** — v3-leaf-21 0.96→1.00, v3-leaf-34 0.48→0.52
  (single-slot churn, net +0.08). Third consecutive near-zero-mover night on a changed brain —
  the benign class keeps stacking (supports the 12-02 diagnostic note that trainer catch-up
  re-embeds produce tiny deltas).
- Sentinels: **leaf-38 HELD 0.44 — 7th night** (watch unchanged, escalate <0.40);
  tempo-16 0.12 in-band (0.08–0.24); leaf-02 0.56; vibe-prod-006 0.92; leaf-20 1.00.

## main-src advance (inspected, benign)
`37cf86acc343` → **`a7474fd6ff09`** (PR #542 "Fluidity Step 5", 255 files, +24,295/−1,122 —
mostly tools/renderer-rig + tools/save-bench). Brain-adjacent: new `src/main/brain-pull.ts` =
LAPTOP-side NAS→laptop brain adoption (read-only toward the NAS, explicit `assertNoBrainPush`,
pure merge logic in `src/common/brain-adopt.ts`) — it is a brain READER on another machine,
not a new writer in tonight's race. `src/main/index.ts` diff contains **zero** rag/router/mood
lines; routes identical on both rulers. **a7474fd6 = new stability baseline.**

## Queue
PICK = **IDLE**. E1 skip (bare mood vectors = 0), E2 skip (genre churn 24/11,545 = 0.21% < 1%).
Both lanes remain fully drained. Per the one-item rule nothing was run, built, or applied;
no record entry (no item picked).

## Jake asks (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask)**
2. grd-15 trap reword (PROPOSAL-grd15 — the only thing between v3 grounding 0.950 and 1.000,
   and an apply-blocker for any candidate night it fires on)
3. fenced-json grounding parser (PROPOSAL-grd16) — now **4 consecutive clean nights**;
   intermittence proven, recommend approval
4. tempo_family 0.445 (E7/E10, jake lane)
5. grd-12 legacy-tag + Plunderphonics re-export

## Housekeeping
- /tmp snaps kept: brain-snap-20261202 + brain-snap-20261203 (brain-snap-20261201 pruned)
- worktree jt-braineval-20261203 from origin/brain-eval 7f746c9c, removed after commit
- foreground rule held ×48
