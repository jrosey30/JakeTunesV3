# Nightly brain-eval — 2026-12-24 (homemini, 03:05 ET)

**Outcome (b): 69th IDLE night — baselines only, nothing applied, brain untouched.**
Queue empty in both lanes (13th straight empty-queue night). End-of-run: all 7 NAS
state files byte-identical pre→post (embeddings.bin, mood-index.bin,
brain-descriptors.json, library.json, artist-members.json, metadata-overrides.json,
lyrics.json).

## Pipeline / writers

- **Small import night: +16 tracks** (library 15,658 → **15,674**). Trainer clean
  first attempt, 23:40–23:44 ET (**EBADF 10th clean night** since the strike):
  metadata overrides applied 15,602 / skipped 72; **tempo catch-up 31** (31 newly
  analysed, encoding v3 — the first drain of the 12-23 bpm backlog) + mood-index
  tempo-catchup 31 vectors; meaning catch-up 63; nightly enrich **+16** →
  15,674/15,674 fully enriched; mood-index nightly +16 vectors; 145 orphan
  descriptors (benign note, unchanged).
- **Purity gate ran** (enrich > 0): ok — candidate 0.8659 vs previous 0.8659,
  regression 0.0000. Level moved 0.8431 → 0.8659 between runs (unobserved basis,
  same class as the 12-23 note; stays NOTE-ONLY).
- Live brain after trainer: **emb sha256 3ee3dd2f55d4…, 15,903 vectors** (+16 from
  12-23's cbec3c9f921c / 15,887); **mood fa8f31029158…, 15,674 vectors** (+16
  nightly, 31 tempo-updated); descriptors 2fd128328e8d; library eb265df18491,
  15,674 entries. metadata-overrides f58abdd83ed0 refreshed by the laptop 01:34 ET
  (read-only to this job, not a brain writer). emb/mood mtimes 23:44, stable
  ~3.4 h before measurement.
- Snapshot /tmp/brain-snap-20261224 sha-verified against the NAS before and after
  the copy; NAS re-verified stable through the copy.
- Harness ids: brain_id 55ce951aad7d / mood_id 59149edf0326 / library 3b8fd813fe24.

## v1 (B1-20261224)

**0.812 / 1.000 / 0.906** — routes 8 mood / 7 main.
- **0/25 retrieval movers**; 4 denominator-only (+imports entering predicates:
  ret-007 →2286, ret-008 →1888, ret-009 →1123, ret-015 →2928).
- **grd-005 held 1** — no fenced-JSON flake tonight. Tally stays **16**, series
  **11 of last 27**. Fenced-json parser proposal still recommended for approval.
- **ret-007 watch HELD 0.84 an 8th consecutive night** (stays ARMED,
  round-trip-only registration; 0.84 = resting value).
- main-src CHANGED again 765ddc6e7049 → **9f007048a34a** with routes identical on
  BOTH rulers = routing unaffected (ongoing benign main churn).

## v3 (B3-20261224)

**Headline 0.792 (0.7919)**, grounding 0.950 (= grd-15 trap only, the standing
apply-blocker), bridge primary, routes identical 29/94/1/30. eval_set c2d5e57c /
vocab 3c6d2e22 unchanged; no ruler-stale flag (all 16 new imports' tags resolve —
23 denominator-only shifts show them entering predicates).

- Groups: artist 0.963 / umbrella 0.922 / leaf **0.846** (−0.001) / fdec 0.875 /
  **tempo_family 0.425** (−0.005) / vibe 0.720.
- **3 movers of 174, all one-slot mood-routed drops with unchanged denominators**:
  leaf-02 0.36→0.32, tempo-01 0.92→0.88, tempo-13 0.16→0.12.
- **SLOT-LEVEL DIAGNOSIS (new tonight — the displacement mechanism confirmed by
  name).** Re-ran the three probes' mood-index top-25 on last night's vs tonight's
  snapshot and diffed the lists. Every entrant is a fresh bpm-less import; every
  leaver it displaced includes a true hit:
  - leaf-02 "Ambient House songs": entrants Palms Trax — *Sumo Acid Crew* and
    Shaolin Cowboy — *Réveiller* (both genre House, bpm=None, added 12-23);
    displaced The Orb — *It's Coming Soon* (Ambient House, a hit).
  - tempo-01 "fast-paced country and folk": entrant Dermot Henry — *Newest Old
    Friend* (Folk, bpm=None, added 12-22); displaced Brandon Flowers — *In A
    Heartbeat* (Country, 150 bpm, a hit).
  - tempo-13 "slow, mellow pop": entrant Javi Vera — *9BALL* (Indie Pop,
    bpm=None, added 12-23); displaced The Little Dippers — *Forever*
    (Traditional Pop, 72 bpm, a hit).
  A fresh mood vector with no tempo line sits closer to pure-genre queries than
  tempo-anchored vectors do; once librosa lands bpm and tempo catch-up re-embeds
  (31 of exactly that tonight), the vectors move and the displaced hits return.
- **WATCH (displacement-cluster) — CONTINUES, not escalated.** The pre-registered
  escalate condition ("further drop with ZERO fresh mood vectors") does NOT hold:
  the bpm backlog GREW despite the 31-track drain — recent-wave (since 12-20)
  bpm-less mood vectors **93 → 109** (+16 tonight, all unanalysed), total bpm-less
  mood vectors 334 → 350. tempo_family 0.430 → 0.425 is the same mechanism with
  named culprits. De-escalate unchanged: cluster round-trip or tempo_family
  ≥ 0.445. Escalate unchanged: a further drop on a night with zero fresh
  bpm-less vectors, or no recovery once the catch-up backlog reaches ~0.
- **leaf-02 watch: the armed escalate condition ("another drop") FIRED → the
  escalation action was the diagnosis above.** Grounded result: not an Ambient
  House regression — the identical displacement mechanism, culprits named. The
  watch FOLDS INTO the displacement cluster (no separate alarm, no new series);
  expect recovery toward 0.36 as the two House entrants get bpm. tempo-13
  likewise rejoins the cluster (its 0.16 resting value should return the same way).
- Last night's cluster members all HELD tonight: tempo-02 0.60, tempo-06 0.16,
  tempo-10 0.12, umb-05 0.40 — bit-exact. All other sentinels bit-exact:
  tempo-12 0.08, tempo-16 0.08, leaf-38 0.44 (18th night), leaf-34 0.52,
  tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96, leaf-21 0.96, leaf-12 0.72,
  leaf-33 0.52, leaf-47 0.52, leaf-18 0.96, leaf-09 0.64.

## Queue

`pick` → **IDLE** (ledger 2026-12-24T03:11:59): E1 bare=0, E2 churn 26/11,545 =
0.23% (< 1%). Auto lane empty, Jake lane empty — nothing priced, nothing applied.

## Standing asks for Jake (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (the standing v3 grounding apply-blocker).
3. Fenced-JSON parser for v1 grounding (tally 16, 11 of last 27 — clean tonight;
   recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 10 clean nights since).
5. tempo_family 0.448 resting gap (tonight 0.425 = transient displacement, see
   watch; backlog still growing faster than the desktop analyses bpm) — E7/E10
   remain the Jake-lane vehicles.
6. grd-12 legacy-tag + Plunderphonics re-export.

## Hygiene

/tmp snaps kept 20261223 + 20261224 (20261222 pruned). Worktree
/tmp/wt-brain-eval-20261224 from brain-eval @ 61c6bff0, removed after commit.
Foreground rule held ×69.
