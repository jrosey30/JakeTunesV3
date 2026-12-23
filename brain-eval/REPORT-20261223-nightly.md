# Nightly brain-eval — 2026-12-23 (homemini, 03:05 ET)

**Outcome (b): 68th IDLE night — baselines only, nothing applied, brain untouched.**
Queue empty in both lanes (12th straight empty-queue night). End-of-run: all 7 NAS
state files byte-identical pre→post (embeddings.bin, mood-index.bin,
brain-descriptors.json, library.json, artist-members.json, metadata-overrides.json,
lyrics.json).

## Pipeline / writers

- **Import night: +111 tracks** (library 15,547 → **15,658**, biggest wave since
  the 12-20 +14). Trainer clean first attempt, 23:40–23:48 ET (**EBADF 9th clean
  night** since the strike): metadata overrides applied 15,589 / skipped 69;
  nightly enrich **+111** → 15,658/15,658 fully enriched; meaning catch-up 5;
  mood-index nightly +111 vectors; 145 orphan descriptors (benign note).
- **Purity gate ran** (enrich > 0): ok — candidate 0.8431 vs previous 0.8421,
  regression −0.0010 (candidate slightly better). NOTE: the trainer's "previous"
  reads 0.8421, not the 0.8547 remembered from 12-20 — the stored level moved on
  an unobserved basis between purity runs; stays NOTE-ONLY (no adverse probe
  coincidence tonight beyond the displacement cluster below, which has a grounded
  mechanical cause).
- Live brain after trainer: **emb sha256 cbec3c9f921c…, 15,887 vectors** (+111
  from 12-22's 7ba786260ac6 / 15,776); **mood 21976735300c…, 15,658 vectors**
  (+111; first mood change since 12-21); descriptors d5743919c0a1; library
  57f02b0ea619, 15,658 entries. metadata-overrides f58f8a6773ae + library.json
  refreshed by the laptop 01:21–01:22 ET (read-only to this job, not a brain
  writer). emb/mood mtimes 23:48, stable ~3.3 h before measurement.
- Snapshot /tmp/brain-snap-20261223 sha-verified against the NAS before and after
  the copy; NAS re-verified stable through the copy.
- Harness ids: brain_id f108d082941d / mood_id 8d4db463fec0 / library 1b28cd711c16.

## v1 (B1-20261223)

**0.812 / 1.000 / 0.906** — routes 8 mood / 7 main.
- **0/25 retrieval movers**; 4 denominator-only (+imports entering predicates:
  ret-007 →2285, ret-008 →1887, ret-013 →4977, ret-015 →2926).
- **grd-005 RECOVERED 0→1** — the 12-22 fenced-JSON flake did not repeat.
  Tally stays **16**, series **11 of last 26**. Fenced-json parser proposal
  still recommended for approval.
- **ret-007 watch HELD 0.84 a 7th consecutive night** (stays ARMED,
  round-trip-only registration; 0.84 = resting value).
- main-src CHANGED again 7bed0a19320d → **765ddc6e7049** with routes identical on
  BOTH rulers = routing unaffected (ongoing benign main churn).

## v3 (B3-20261223)

**Headline 0.793 (0.7928)**, grounding 0.950 (= grd-15 trap only, the standing
apply-blocker), bridge primary, routes identical 29/94/1/30. eval_set c2d5e57c /
vocab 3c6d2e22 unchanged; no ruler-stale flag (all 111 new imports' tags resolve —
31 denominator-only shifts show them entering predicates).

- Groups: artist 0.963 / umbrella **0.922** (−0.005) / leaf 0.847 / fdec 0.875 /
  **tempo_family 0.430** (−0.018) / vibe 0.720.
- **5 movers of 174 — a mood-routed downward displacement CLUSTER on the +111
  wave** (n_expected unchanged on all five = slot displacement, not denominator):
  tempo-01 0.96→0.92 (−1 slot), tempo-02 0.72→0.60 (−3), tempo-06 0.20→0.16 (−1),
  tempo-10 0.20→0.12 (−2), umb-05 0.48→0.40 (−2).
- **Grounded cause: 93 of the 111 new imports have NO measured bpm yet** (checked
  against the snapshot library). Their fresh mood vectors carry descriptor+genre
  but no tempo line, so they can enter mood top-25s by genre/descriptor similarity
  while never counting as hits on bpm-predicated probes. New imports are Punk 26 /
  Country 20 / Alt Hip-Hop 14 / Stoner Rock 12 / Folk 11 / Global Psych 10 —
  genre-adjacent to the hit cluster. Same class as the tempo-12/13/16 episodes
  (all settled) and the 10-11 ret-007 bare-cohort episode, with the known
  self-heal: desktop librosa lands bpm → trainer tempo catch-up re-embeds →
  displacement resolves.
- **WATCH (displacement-cluster, pre-registered):** expect tempo_family to recover
  toward 0.448 over the coming nights as tempo catch-up drains the 93-track bpm
  backlog (watch the trainer's "tempo catch-up: N" line). De-escalate when the
  cluster round-trips or tempo_family ≥ 0.445. Escalate ONLY if it drops further
  on a night with zero fresh mood vectors, or fails to recover after the catch-up
  backlog reaches ~0. Not a new queue item; no action tonight.
- Armed watches: **leaf-02 HELD 0.36** (stays armed); **tempo-13 HELD 0.16**
  (3rd held night — resting value confirmed). All other sentinels bit-exact:
  tempo-12 0.08, tempo-16 0.08, leaf-38 0.44 (17th night, n_exp →200), leaf-34
  0.52, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96, leaf-21 0.96, leaf-12
  0.72, leaf-33 0.52, leaf-47 0.52, leaf-18 0.96, leaf-09 0.64.

## Queue

`pick` → **IDLE** (ledger 2026-12-23T03:09:14): E1 bare=0, E2 churn 26/11,545 =
0.23% (< 1%). Auto lane empty, Jake lane empty — nothing priced, nothing applied.

## Standing asks for Jake (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (the standing v3 grounding apply-blocker).
3. Fenced-JSON parser for v1 grounding (tally 16, 11 of last 26 — recovered
   tonight; recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 9 clean nights since).
5. tempo_family 0.448 resting gap (tonight 0.430 = transient displacement, see
   watch) — E7/E10 remain the Jake-lane vehicles.
6. grd-12 legacy-tag + Plunderphonics re-export.

## Hygiene

/tmp snaps kept 20261222 + 20261223 (20261221 pruned). Worktree
/tmp/wt-brain-eval-20261223 from brain-eval @ 52551434, removed after commit.
Foreground rule held ×68.
