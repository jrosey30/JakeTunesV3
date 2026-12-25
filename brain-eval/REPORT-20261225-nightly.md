# Nightly brain-eval — 2026-12-25 (homemini, 03:05 ET)

**Outcome (b): 70th IDLE night — baselines only, nothing applied, brain untouched.**
Queue empty in both lanes (14th straight empty-queue night). End-of-run:
embeddings.bin + mood-index.bin sha256-verified byte-identical pre→post; the other
NAS state files untouched by this job (metadata-overrides.json was refreshed 03:01 ET
by the laptop — read-only to this job, not a brain writer).

## Pipeline / writers

- **Zero-import night** (library stays **15,674**, library.json byte-identical,
  eb265df18491, mtime 12-23 18:01). Trainer clean first attempt, 23:40–23:41 ET
  (**EBADF 11th clean night**): metadata overrides applied 15,602 / skipped 72;
  **tempo catch-up 15** (15 newly analysed, encoding v3) + mood-index
  tempo-catchup 15 vectors; **meaning catch-up 6**; nightly enrich **0** —
  "library fully enriched — nothing to do tonight" (so no purity-gate line,
  expected when enrich = 0). 145 orphan descriptors (benign, unchanged).
- Live brain after trainer: **emb sha256 4b1bc40ecce8…, 15,903 vectors**
  (count unchanged; 10 vectors re-embedded in place); **mood 6e8751d0a796…,
  15,674 vectors** (15 tempo-updated in place, 0 added); descriptors
  c3c2e7337010. emb/mood mtimes 23:40, stable ~3.4 h before measurement.
- Snapshot /tmp/brain-snap-20261225 sha-verified against the NAS before and after
  the copy; NAS re-verified stable through the copy and again end-of-run.
- Harness ids: brain_id 4a93dac9172c / mood_id a1612b199c0a / library 3b8fd813fe24
  (library id unchanged from 12-24, consistent with zero imports).
- **VECTOR-LEVEL DIFF vs 12-24 (new tonight).** mood-index: exactly 15 changed =
  the tempo catch-up, all recent imports (ids 17160–17175 band), including THREE
  displacement-watch culprits: 17173 Palms Trax — *Sumo Acid Crew*, 17174 Shaolin
  Cowboy — *Réveiller* (both leaf-02), 17168 Javi Vera — *9BALL* (tempo-13).
  embeddings.bin: 10 changed (the 6 meaning-catch-up tracks + 4 of the tempo-15),
  **every one cos(old,new) ≥ 0.999999** = OpenAI re-embed jitter on unchanged
  plain text — **no doctrine violation**, meaning/tempo did NOT leak into the
  main-index text.

## v1 (B1-20261225)

**0.809 / 0.900 / 0.855** — routes 8 mood / 7 main. 2/25 movers:
- **grd-005 FLAKED again** (unparseable — reply was not JSON). Tally **17**,
  series **12 of last 28**. The fenced-JSON parser proposal
  (PROPOSAL-grd16-fenced-json-parse.md) remains recommended for approval —
  this is now flaking near half of nights.
- **ret-012 ("new wave 80s", main-routed) 0.90 → 0.85**, one slot, denominator
  253 unchanged, mood reading held 0.95. **Diagnosed, grounded:** the raw
  main-index cosine top-20 for this probe is **bit-identical** on the 12-24 and
  12-25 snapshots (18/20 hits = 0.90 on both), so no vector displaced a hit; the
  slot was lost downstream — production-bridge rerank on a near-tie and/or v1
  query-embedding jitter (v1 qvecs are NOT frozen; they re-embed nightly, unlike
  v3's). The 10 changed main vectors (all ≥ 0.999999 cos) are consistent with
  jitter-scale movement only. Classified transient near-tie wobble — eyeball
  tomorrow, NOT a new watch series.
- **ret-007 watch HELD 0.84 a 9th consecutive night** (stays ARMED,
  round-trip-only registration; 0.84 = resting value).
- main-src CHANGED again 9f007048a34a → **fcf674fcac8f** with routes identical on
  BOTH rulers = routing unaffected (ongoing benign main churn).

## v3 (B3-20261225)

**Headline 0.792 (0.7921, +0.0002)**, grounding 0.950 (= grd-15 trap only, the
standing apply-blocker), bridge primary, routes identical 29/94/1/30. eval_set
c2d5e57c / vocab 3c6d2e22 unchanged; no ruler-stale flag; qvec 348 cached / 0 fresh.

- Groups: artist 0.963 / umbrella 0.922 / leaf **0.847** (+0.001) / fdec 0.875 /
  tempo_family **0.425** (held) / vibe 0.720.
- **ONE mover of 174: leaf-02 0.36 ← 0.32 — the predicted ROUND-TRIP, by the
  predicted mechanism, with the culprits named both ways.** Tonight's tempo
  catch-up re-embedded BOTH House entrants from the 12-24 diagnosis (Sumo Acid
  Crew, Réveiller); their mood vectors gained tempo/key lines and moved off the
  pure-genre "Ambient House" query, and the displaced hit (The Orb — *It's
  Coming Soon*) returned. **leaf-02 watch: de-escalate condition (cluster
  round-trip) SATISFIED → leaf-02 CLOSES at its resting 0.36.** This is the
  first full named-culprit round-trip of the displacement mechanism —
  displacement in (12-24), tempo line lands, displacement out (12-25).
- tempo-13 held 0.12 even though its culprit (*9BALL*) was in tonight's 15 —
  its re-embed alone didn't return The Little Dippers — *Forever*; recovery
  there likely needs the measured bpm itself to sync (see below). tempo-01 held
  0.88; its culprit (Dermot Henry — *Newest Old Friend*) was NOT among the 15,
  still unanalysed.
- **WATCH (displacement-cluster) — CONTINUES.** Grounded wrinkle on the backlog
  metric: library.json's bpm-less counts are UNCHANGED tonight (**350 total /
  109 recent-wave**, bit-identical to 12-24) and the culprits still read
  bpm=None there, yet the trainer "newly analysed 15" and their mood vectors
  moved — the tempo encoding reads bpm from the desktop's analysis store, while
  the NAS library.json (mtime 12-23) hasn't synced those bpm values yet. So the
  eval-side backlog number LAGS the true backlog by a library sync; treat 350/109
  as an upper bound until library.json refreshes. Escalate/de-escalate conditions
  unchanged: escalate on a further drop with zero fresh bpm-less vectors or no
  recovery once the backlog reaches ~0; de-escalate on cluster round-trip or
  tempo_family ≥ 0.445.
- Sentinels all bit-exact: tempo-01 0.88, tempo-02 0.60, tempo-06 0.16,
  tempo-10 0.12, tempo-12 0.08, tempo-13 0.12, tempo-16 0.08, umb-05 0.40,
  leaf-38 0.44 (19th night), leaf-34 0.52, tempo-11 0.04, leaf-20 1.00,
  vibe-prod-006 0.96, leaf-21 0.96, leaf-12 0.72, leaf-33 0.52, leaf-47 0.52,
  leaf-18 0.96, leaf-09 0.64.

## Queue

`pick` → **IDLE** (ledger 2026-12-25T03:08:36): E1 bare=0, E2 churn 26/11,545 =
0.23% (< 1%). Auto lane empty, Jake lane empty — nothing priced, nothing applied.

## Standing asks for Jake (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (the standing v3 grounding apply-blocker).
3. Fenced-JSON parser for v1 grounding (tally **17**, **12 of last 28** — flaked
   AGAIN tonight; recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 11 clean nights since).
5. tempo_family 0.448 resting gap (tonight 0.425; first named round-trip proves
   the recovery path works — the bottleneck is bpm analysis + library sync pace) —
   E7/E10 remain the Jake-lane vehicles.
6. grd-12 legacy-tag + Plunderphonics re-export.

## Hygiene

/tmp snaps kept 20261224 + 20261225 (20261223 pruned). Worktree
/tmp/wt-brain-eval-20261225 from brain-eval @ 660a6473, removed after commit.
Foreground rule held ×70.
