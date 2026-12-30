# Nightly brain-eval — 2026-12-30 (homemini, 03:05 launchd)

**Outcome (b): 75th IDLE night — baselines only, nothing applied, brain untouched by this job.**
NAS shas byte-identical before and after measurement (embeddings.bin `2188ef8a…`,
mood-index.bin `df22282c…`, library.json `93ae4358…`; emb mtime frozen at Dec 29
23:40:44 throughout).

## Trainer watch RESOLVED benign (the 12-29 bad-magic retry)

The 12-29 WATCH said: a second bad-magic in a row = not a transient, escalate hard.
It did not recur. Tonight's trainer (clean run, 23:40:05–23:40:48 ET) retried the
meaning catch-up — now 7 tracks (the 3 pending from the 12-29 rollback + 4 newly
eligible) — and the derive + re-embed + **verify-read PASSED**. No tempo/enrich/mood
work was needed ("library fully enriched — nothing to do tonight"), so the night's
only writer touched embeddings.bin + brain-descriptors.json. The 12-29 event stands
classified as the 08-25 flaky-SMB-read class hitting the verify read, one-night
transient. **Jake-ask 4 (trainer apply hardening) stays open at THIRD STRIKE
priority** — three distinct variants (EBADF → EBUSY-at-rename → bad-magic-at-verify-read)
is a pattern even when each individually rolls back clean; the cheap fix is still
bounded verify-read retry (2×, 5s apart) + verify the restore copy.

## Brain state

- Library `93ae4358…` UNCHANGED, 15,756 tracks (+0/−0).
- embeddings.bin CHANGED as predicted by the watch: sha256 `8995f8be…` → `2188ef8a…`,
  15,989 vectors (EMBD v1, dim 1536, header-verified), brain_id 260a1ef3ed78 → **57224dcdfda9**.
- Vector diff vs the 12-29 anchor snap: **+0 / −0 / 7 changed = exactly the meaning
  cohort** (ledger and bytes agree). Six at cos 1.0000 (jitter), one real-but-small:
  id 1909 Wargirl — "Poison" cos 0.9956 — meaning-wave stale-text snap scale, the
  named benign class from 12-28.
- mood-index.bin UNCHANGED `df22282c…`, 15,756 vectors (mood_id 9c5e7eab515d) —
  correct absence: meaning class touches main only.
- Mood index COMPLETE 15,756/15,756, 0 orphans / 0 missing (zero-tolerance rule holds).
- emb orphans 233 steady-benign. bpm-less raw 270 / effective 169 (unchanged from 12-28).
- metadata-overrides refreshed by the laptop 02:19 ET (sha `74604d71…`) — proven
  retrieval-inert tonight (see below: zero movers).

## Queue

`pick_experiment.py pick` → **IDLE** (ledger 03:08:00) — 19th straight empty-queue
night. E1 ineligible (bare mood vectors = 0), E2 ineligible (genre churn 26/11,544 =
0.23%, need >1%). Per guardrail 3, no side experiments; nothing new queued by me.
**gemma4 promotion pricing item STILL NOT QUEUED (TOP ask).**

## Baselines (full dual-ruler — brain changed, so no cheap-night shortcut)

| ruler | run_id | result |
|---|---|---|
| v1 | B1-20261230 | retrieval **0.813** / grounding **1.000** / overall **0.906** |
| v3 | B3-20261230 | headline **0.7947** / grounding **0.950** (grd-15 trap only) |

- **Zero retrieval movers on BOTH rulers**: 15/15 v1 and 154/154 v3 per-probe scores
  bit-identical to 12-29 — the 7 changed vectors moved no top-k slot anywhere.
  Strongest possible confirmation the meaning snap was retrieval-inert.
- v1: grd-005 CLEAN tonight (tally stays 19; 14 of last 32). ret-007 watch HELD 0.84
  a **14th night** (stays ARMED). Routes 8 mood / 7 main; main-src advanced
  791364ca2db2 → dca5c85f512a (the 7 re-embeds) with routes identical = routing unaffected.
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

## Jake asks (order unchanged, 4 held at promote-recommended)

1. gemma4 promotion pricing — STILL NOT QUEUED (top ask).
2. grd-15 trap reword (apply-blocker).
3. fenced-json grounding parser (grd-005 tally 19, 14-of-32 — clean tonight).
4. **Trainer apply hardening — third strike stands; tonight's clean retry does NOT
   close it** (three distinct failure variants in 5 nights; bounded verify-read retry
   + verify-the-restore-copy).
5. tempo_family close/re-price (gap closed 12-26).
6. grd-12 legacy-tag re-export.
7. Moodymann taxonomy re-file (House pair recovery).

## Hygiene

- Snapshot /tmp/brain-snap-20261230 (sha-verified both sides, NAS re-checked after);
  12-29 anchor kept for tomorrow's diff; /tmp/brain-snap-20261229 now prunable
  after one more night per the keep-two pattern.
- Worktree /tmp/wt-brain-eval-20261230 from brain-eval @ e8f9d452; this commit
  pushed; worktree removed after.
- Foreground rule held ×75 — every command ran to completion in this session.
