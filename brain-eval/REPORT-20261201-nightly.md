# Nightly brain exercise — 2026-12-01 (homemini)

**Outcome (b): 46th IDLE night — baselines only, nothing applied, brain untouched.**
First-ever ZERO-MOVER night on a changed brain: 174/174 v3 rows and 25/25 v1
rows bit-identical to 11-30 despite +12 new tracks (library 14,895 → 14,907).

## Pre-flight
- brain-trainer completed clean (log 2026-12-01T04:40–04:41Z = 23:40–23:41 EST):
  +12 enriched → 14,907/14,907, embeddings.bin 15,131 vectors, mood 14,907;
  tempo catch-up 1, meaning catch-up 7, purity gate 0.8989 vs 0.8999
  (regression 0.0010 ≤ 0.02, pass), NO mood prune tonight. 140 orphan
  descriptors (known benign class).
- NAS files stable ~3.4 h before snapshot (mtimes 23:41 EST, run started 03:05).
- Snapshot /tmp/brain-snap-20261201, **7-file convention restored** per the
  11-30 note (embeddings, mood-index, brain-descriptors, library,
  artist-members, metadata-overrides, lyrics); NAS sha256 verified before +
  after copy, snap shas match (emb `64cd3bb712fd…`, mood `424bdd4ca21d…`,
  library `816e85e0c209…`).

## Baselines (snapshot; worktree jt-braineval-20261201 @ 62813322)
- **v1 (B1-20261201): retrieval 0.812 / grounding 1.000 / overall 0.906** —
  exact normals; retrieval bit-identical **4th straight night** (ret-011 0.48,
  ret-012 0.85, ret-015 0.90); all traps clean; routes 8 mood / 7 main.
- **v3 (B3-20261201): headline 0.797**, grounding **0.950 true and printed** =
  v3-grd-15 trap only (the standing apply-blocker; zero parser flakes on either
  ruler — **2nd consecutive fully clean flake night**, tally stays 9 nights /
  5 probes). Groups: artist 0.963 / umbrella_family 0.927 / leaf 0.848 /
  family_decade 0.877 / tempo_family 0.445 / vibe 0.720. Routes identical
  29/94/1/30, primary source bridge, main-src 9592e4dbf73e (stability baseline
  holds, no advance tonight).
- Ruler fresh: 34/14,907 unresolved = 0.228% (guard pass). eval_set_v3
  c2d5e57c / vocab 3c6d2e22 unchanged. qvec 174 cached / 0 fresh. Selftests OK.
- **B3NL-20261201 (--no-llm): all 154 retrieval rows identical to the LLM run**
  — determinism holds.
- Harness ids: brain 3dccc0bbbc95 (15,131 vec) / mood 6e5f29789e7c (14,907) /
  library cf937de46031.

## Movers vs 11-30
**ZERO on both rulers** (v1 0/25, v3 0/174, net +0.000) — quietest night on
record (prior record 1/174 on 11-29), and the first zero-mover night on a brain
whose bytes actually changed. The 12 adds entered no top-k and shifted no
predicate set past a scoring boundary. Plausible-benign, not a harness fault:
the harness-broken rule covers changed rows on an UNCHANGED brain, not
unchanged rows on a changed one; shas confirm the new brain was measured.
- Sentinels: leaf-38 HELD 0.44 (**5th night**; watch unchanged, escalate
  <0.40); tempo-16 0.12 (in its 0.08–0.24 band); leaf-02 0.56; vibe-prod-006
  0.92; leaf-20 1.00.

## Pick
`pick_experiment.py pick` → **IDLE** (E1 bare mood vectors = 0; E2 genre-tag
churn 24/11,545 = 0.21%, needs >1%; jake lane has nothing unpriced). Ledger
idle row written 03:08:52. Nothing built, nothing gated, NAS never written —
end-of-run shas re-verified identical.

## Open Jake asks (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask).**
2. grd-15 trap reword (PROPOSAL-grd15 — the standing apply-blocker).
3. Fenced-json tolerant parser (PROPOSAL-grd16): tally 9 nights / 5 probes;
   two consecutive clean nights prove intermittence, not absence — recommend
   approval.
4. tempo_family 0.445 gap — no queued remedy; needs a Jake-approved hypothesis.
5. grd-12 legacy-tag re-tag + Plunderphonics vocab re-export.

## Ops
- Foreground rule held (×46). Worktree from origin/brain-eval (62813322),
  removed after push. Snaps kept /tmp/brain-snap-20261130 + 20261201
  (20261129 pruned).
