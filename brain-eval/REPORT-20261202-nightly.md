# Nightly brain exercise — 2026-12-02 (homemini)

**Outcome (b): 47th IDLE night — baselines only, nothing applied, brain untouched.**
SECOND consecutive zero-mover night on a changed brain: 174/174 v3 rows and
25/25 v1 rows bit-identical to 12-01 despite the trainer's meaning catch-up
re-embedding 125 tracks (embeddings.bin content changed; library unchanged at
14,907 — zero imports tonight).

## Pre-flight
- brain-trainer completed clean (log 2026-12-02T04:40–04:45Z = 23:40–23:45 EST):
  **meaning catch-up 125** (lyrics → meaning, re-embed), then "library fully
  enriched — nothing to do tonight" (14,907/14,907, 0 new enrich, NO tempo
  catch-up, NO mood prune, NO purity-gate line tonight — the gate runs on the
  nightly-enrich path, which had 0 tracks). 140 orphan descriptors (benign).
- NAS files stable ~3.3 h before snapshot (emb mtime 23:45 EST, run start 03:05).
- Snapshot /tmp/brain-snap-20261202, 7-file convention (embeddings, mood-index,
  brain-descriptors, library, artist-members, metadata-overrides, lyrics); NAS
  sha256 verified before + after copy (stable during copy), snap shas match.
  Live emb sha256 `5d11ef807b49…` (changed from 12-01's `64cd3bb712fd…`, the
  125 meaning re-embeds), mood `424bdd4ca21d…` UNCHANGED, library
  `816e85e0c209…` UNCHANGED (byte-identical to 12-01).
- Noted, not a race: `brain-descriptors.next-v3.json` on the NAS has mtime
  Dec 2 00:00 (the unshipped scanner-v3 side file) — not a canonical brain
  file, canonical three untouched after 23:45.

## Baselines (snapshot; worktree jt-braineval-20261202 @ 1fb70213)
- **v1 (B1-20261202): retrieval 0.812 / grounding 1.000 / overall 0.906** —
  exact normals; retrieval bit-identical **5th straight night** (ret-011 0.48,
  ret-012 0.85, ret-015 0.90); all traps clean; routes 8 mood / 7 main;
  **zero parser flakes**.
- **v3 (B3-20261202): headline 0.797**, grounding **0.950 true and printed** =
  v3-grd-15 trap only (the standing apply-blocker); zero parser flakes on
  either ruler — **3rd consecutive fully clean flake night** (tally stays
  9 nights / 5 probes). Groups: artist 0.963 / umbrella_family 0.927 /
  leaf 0.848 / family_decade 0.877 / tempo_family 0.445 / vibe 0.720.
  Routes identical 29/94/1/30, primary source bridge.
- **B3NL-20261202 (--no-llm): all 154 retrieval rows identical to the LLM
  run** — determinism holds.
- Ruler freshness: library.json byte-identical to 12-01, so freshness is
  identical to last night's 34/14,907 = 0.228% (guard pass; run did not
  exit 3). eval_set_v3 c2d5e57c / vocab 3c6d2e22 unchanged. qvec all cached.
- Harness ids: brain **d27cee35bfb0** (15,131 vec) / mood 6e5f29789e7c
  (14,907) / library cf937de46031.

## Movers vs 12-01
**ZERO on both rulers** (v1 0/25, v3 0/174, net +0.000) — second consecutive
zero-mover night, and again on a brain whose bytes changed. Plausible-benign
and now a repeating class: meaning re-embeds of 125 already-enriched tracks
nudged no top-k ordering past a scoring boundary anywhere the ruler looks.
Shas confirm the new brain (d27cee35bfb0) was measured; the harness-broken
rule (changed rows on an UNCHANGED brain) does not apply. If zero-mover
nights keep stacking on changed brains, that is evidence the meaning
catch-up's embedding deltas are tiny — worth a diagnostic someday (Jake-lane,
not queued): cosine distribution of re-embedded vectors before/after.
- Sentinels: leaf-38 HELD 0.44 (**6th night**; watch unchanged, escalate
  <0.40); tempo-16 0.12 (in its 0.08–0.24 band); leaf-02 0.56; vibe-prod-006
  0.92; leaf-20 1.00.

## main-src advance (benign, verified)
⚠️ main-src ADVANCED 9592e4db → **37cf86acc343** (PRs #527/#528 — library
save-merge + reload-keeps-edits; 9 files). `src/main/index.ts` IS in the
diff, so the hunks were inspected: all 12 hunks live in load-tracks /
save-library / mirrorLibraryToNas / whenReady (lines ~4682–5180, ~10228) —
**zero rag/router/mood/retrieval lines touched**. Routes identical on both
rulers confirm. **37cf86acc343 = new stability baseline.** Note: origin/main
advanced again to 4cccf038 during the post-eval fetch; the bridge ran on
37cf86ac (origin/main at eval time). Expect another advance notice tomorrow.

## Pick
`pick_experiment.py pick` → **IDLE** (E1 bare mood vectors = 0; E2 genre-tag
churn 24/11,545 = 0.21%, needs >1%; jake lane has nothing unpriced). Ledger
idle row written 03:09:55. Nothing built, nothing gated, NAS never written —
end-of-run all 7 NAS shas re-verified unchanged.

## Open Jake asks (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask).**
2. grd-15 trap reword (PROPOSAL-grd15 — the standing apply-blocker).
3. Fenced-json tolerant parser (PROPOSAL-grd16): tally 9 nights / 5 probes;
   three consecutive clean nights — intermittence proven, recommend approval.
4. tempo_family 0.445 gap — no queued remedy; needs a Jake-approved hypothesis.
5. grd-12 legacy-tag re-tag + Plunderphonics vocab re-export.

## Ops
- Foreground rule held (×47). Worktree from origin/brain-eval (1fb70213),
  removed after push. Snaps kept /tmp/brain-snap-20261201 + 20261202
  (20261130 pruned).
