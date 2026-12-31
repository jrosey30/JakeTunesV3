# Nightly brain-eval — 2026-12-31 (homemini, 03:05 launchd)

**Outcome (b): 76th IDLE night — baselines only, nothing applied, brain untouched by this job.**
NAS shas byte-identical before and after measurement (embeddings.bin `169aa964…`,
mood-index.bin `df22282c…`, library.json `93ae4358…`; emb mtime frozen at Dec 30
23:40 ET throughout — stable ~3.4h before measurement).

## Trainer: second clean night post-bad-magic (no new strike)

The 12-30 WATCH said: routine night expected; ANY new trainer fatal = fourth strike,
escalate hard. It did not happen. Tonight's trainer (clean, 23:40:06–23:40:42 ET)
ran a 1-track meaning catch-up — derive + re-embed + verify-read PASSED — then
"library fully enriched — nothing to do tonight" (15,756/15,756). No tempo / enrich /
mood / purity work. That is two consecutive clean nights since the 12-29 bad-magic
transient. **Jake-ask 4 (trainer apply hardening) stays open at third-strike,
promote-recommended** — clean nights don't close a pattern of three distinct failure
variants in 5 nights; the cheap fix is still bounded verify-read retry (2×, 5s apart)
+ verify the restore copy.

## Brain state

- Library `93ae4358…` UNCHANGED, 15,756 tracks (+0/−0).
- embeddings.bin CHANGED as expected: sha256 `2188ef8a…` → `169aa964…`, 15,989
  vectors (EMBD v1, dim 1536, header-verified), brain_id 57224dcdfda9 → **cc4d4c6db48e**.
- Vector diff vs the 12-30 anchor snap: **+0 / −0 / 1 changed = exactly the meaning
  cohort** (ledger and bytes agree): id 6588 Technotronic — "Wave" at cos 1.0000
  (pure re-embed jitter; the meaning line landed with no measurable text shift).
- mood-index.bin UNCHANGED `df22282c…`, 15,756 vectors (mood_id 9c5e7eab515d) —
  correct absence: meaning class touches main only.
- Mood index COMPLETE 15,756/15,756, 0 orphans / 0 missing (zero-tolerance rule holds).
- emb orphans 233 steady-benign. bpm-less raw 270 / effective 169 (unchanged).
- metadata-overrides refreshed by the laptop 02:17 ET — proven retrieval-inert
  tonight (zero movers on both rulers).

## Queue

`pick_experiment.py pick` → **IDLE** (ledger 03:07:40) — 20th straight empty-queue
night. E1 ineligible (bare mood vectors = 0), E2 ineligible (genre churn 26/11,544 =
0.23%, need >1%). Per guardrail 3, no side experiments; nothing new queued by me.
**gemma4 promotion pricing item STILL NOT QUEUED (TOP ask).**

## Baselines (full dual-ruler — brain changed, so no cheap-night shortcut)

| ruler | run_id | result |
|---|---|---|
| v1 | B1-20261231 | retrieval **0.813** / grounding **0.900** / overall **0.856** |
| v3 | B3-20261231 | headline **0.7947** / grounding **0.950** (grd-15 trap only) |

- **Zero retrieval movers on BOTH rulers**: 15/15 v1 and 154/154 v3 per-probe scores
  bit-identical to 12-30 — the single changed vector moved no top-k slot anywhere.
  The meaning snap was retrieval-inert again.
- v1 grounding 0.900 — **grd-009 (trap) flaked `unparseable (reply was not JSON)`,
  its FIRST flake ever** (score 1.0 every logged night through 12-30). Same
  fenced-JSON parser class as grd-005's 19-flake tally — a SECOND probe id is now in
  the class, which strengthens Jake-ask 3. Not a fabrication (the reply named
  nothing parseable, it didn't cite fake tracks) and not a brain change (retrieval
  rows bit-identical); logged, not re-bought.
- v1: grd-005 itself CLEAN tonight (tally stays 19; 14 of last 33). ret-007 watch
  HELD 0.84 a **15th night** (stays ARMED). Routes 8 mood / 7 main; main-src advanced
  dca5c85f512a → 147a34c8e454 (main moved: genres-sort fix + sidebar-order merges)
  with routes identical on both rulers = routing unaffected.
- v3 groups: artist 0.963 / umbrella 0.922 / leaf 0.843 / family_decade 0.875 /
  tempo_family 0.445 / vibe 0.720. Sentinels bit-exact (leaf-38 resting 0.52; House
  pair leaf-02 0.24 / leaf-12 0.52 — Moodymann re-tag still pending, Jake-ask 7).
  Routes 29/94/1/30; bridge primary, no error; eval_set/vocab unchanged; qvecs
  frozen-cached; no stale flag.
- v3 grounding 0.950 = the standing grd-15 colloquial-dance trap miss (apply-blocker,
  Jake-ask 2). All 14 normals cited real on-predicate tracks; traps 16–20 clean.
- E1 bare = 0; E2 churn 0.23%.

## Applied

Nothing. Nothing passed (nothing ran — IDLE). No backups taken, no writes to the
NAS state dir at any point.

## Jake asks (order unchanged)

1. gemma4 promotion pricing — STILL NOT QUEUED (top ask).
2. grd-15 trap reword (apply-blocker).
3. fenced-json grounding parser — **strengthened tonight: grd-009 joined the flake
   class (first-ever flake on a second probe id); grd-005 tally 19, 14-of-33.**
4. Trainer apply hardening — third strike stands (two clean nights since; pattern
   not closed).
5. tempo_family close/re-price (gap closed 12-26).
6. grd-12 legacy-tag re-export.
7. Moodymann taxonomy re-file (House pair recovery).

## Hygiene

- Snapshot /tmp/brain-snap-20261231 (sha-verified both sides, NAS re-checked after);
  12-30 anchor kept for tomorrow's diff; snaps 20261227/28/29 pruned per the
  keep-two pattern.
- Worktree /tmp/wt-brain-eval-20261231 from brain-eval @ f6c91452; this commit
  pushed; worktree removed after.
- Foreground rule held ×76 — every command ran to completion in this session.
