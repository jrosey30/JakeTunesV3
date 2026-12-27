# Nightly brain exercise — 2026-12-27 (homemini, 03:05 ET)

**Outcome (b): 72nd IDLE night — baselines only, NOTHING applied, brain untouched by this job.**
Queue empty both lanes (16th straight night); pick = IDLE (ledger 03:12:33; E1 bare=0, E2 churn 26/11,544 = 0.23%).

## Trainer (the 12-26 EBUSY watch — RESOLVED tonight)

- 12-26 ended in `FATAL EBUSY` at the embeddings.bin rename (76-track enrich never landed;
  complete `.train.tmp` left on NAS). **Tonight the trainer completed clean** (23:40–23:51 ET):
  overrides 15,685, taxonomy 15,746/15,756, tempo catch-up 2, meaning catch-up 7, nightly
  enrich +86 (the crashed 76 + 10 new adds — the PR#105 14-day window self-healed exactly as
  predicted), purity ok 0.8355 vs 0.8355, mood-index +86 → **15,756/15,756 complete**,
  `done: brain now 15756/15756 (embeddings.bin 15989 vectors)`. `.train.tmp` consumed.
- **Watch data point: JakeTunes.app WAS running (pid 15357 — the same suspected lock-holder)
  at trainer time, and the rename SUCCEEDED anyway.** The "app holds an SMB lock" hypothesis
  weakens to intermittent (mirror-timing?). Jake-ask 4 (trainer apply hardening, retry/backoff)
  stays open — one clean night ≠ fixed — but the app-lock causal story is now in doubt.

## Baselines (snapshot /tmp/brain-snap-20261227, 7 files sha-verified before+after copy)

- Live emb sha256 `4cd84e7f…` 15,989 vec (brain_id `80830502ee1f`) / mood `a99601ef…`
  15,756 vec (mood_id `015bce54de13`) / library `f560dc976e7f` 15,756 entries (+10, 0 removed);
  mtimes 23:50–23:51, stable ~3.2h pre-measure.
- **v1: 0.810 / 0.900 / 0.855** — one mover: grd-005 FLAKED (unparseable fenced JSON;
  tally 18, 13 of last 30). Retrieval 0/25 movers, 0 denom shifts. ret-012 held 0.90.
  **ret-007 watch HELD 0.84 an 11th night (stays ARMED).** Routes 8 mood / 7 main;
  main-src unchanged `14505fdab9c5` — routing unaffected.
- **v3: 0.7952 (−0.0010)** — groups artist 0.963 / umbrella 0.922 / **leaf 0.841 (−0.006)** /
  fdec 0.875 / tempo_family 0.450 / vibe 0.720; grounding 0.950 = grd-15 trap only;
  routes identical 29/94/1/30; bridge primary, no error; eval_set `c2d5e57c` / vocab
  `3c6d2e22` unchanged; qvecs frozen-cached; no stale flag. 4 denom-only shifts (+10 adds).

## The night's one finding — NEW displacement event, named culprit: **Moodymann**

TWO movers of 174, both DOWN, both mood-routed House leaves, n_exp unchanged, drop confirmed
at the mood-INDEX level (main readings bit-unchanged):

- **v3-leaf-02 "Ambient House songs" 0.36 → 0.24** — fell BELOW its 12-25 resting value, so
  the closed watch's "any further drop = NEW event" clause fired.
- **v3-leaf-12 "play some Deep House" 0.72 → 0.52** — long-held 0.72 sentinel.

Slot-level diff vs the 12-26 snapshot (`diag_houseleaf_20261227.py`): every entrant is a
**Moodymann track (album added 12-24, genre tag `House`, measured bpm present)** enriched in
tonight's +86 wave — 6 entrants on leaf-02 (displacing The Orb ×3 true hits), 7 on leaf-12
(displacing 4 true Deep House hits: Erwin, DJ Spivey, Terry Lee Brown Junior, Oden & Fatzo).

**This is NOT the closed bpm-backlog cluster** (those displacers were bpm-less bare vectors;
these are fully enriched, bpm-carrying, genre-adjacent). The retrieval itself is semantically
defensible — Moodymann is canonical Detroit deep house — the metric scores it down only
because his tracks carry the coarse `House` tag, not the `Deep House`/`Ambient House` leaf.
Brain correct, tags coarse. **Resolution path = taxonomy re-file on the laptop**
(taxonomy-classify re-tagging the Moodymann album to its fine leaf would convert the leaf-12
entrants into HITS and likely lift the probe above 0.72). No queue item opened (rule 3);
no ruler edit (predicates are right — the tag is what's coarse).
New resting values: leaf-02 0.24, leaf-12 0.52. Watch: recovery on any future Moodymann
re-tag wave; a further House-leaf drop WITHOUT a matching enrich wave = escalate.

## Integrity (all clean)

- Mood index COMPLETE: 15,756/15,756, 0 orphans / 0 dups / 0 missing (zero-tolerance held).
- emb orphans **233 steady** (recomputed identically on the 12-26 snap — the count is the
  enriched-set-vs-library remainder, unchanged night-over-night; benign class).
- Vector diff vs 12-26: emb +86 / −0 / 8 changed — 7 at cos ≥ 0.99999 (re-embed jitter),
  **1 real: id 11589 Aki Oke "C'MON" cos 0.9388** with an unchanged library row; its
  metadata-override carries `rating: 0` + a `starredAt` timestamp = a recent ★ flip, and the
  main index encodes ★ ratings by design → legitimate, note-only, NO doctrine violation.
  mood +86 / −0 / 2 changed = exactly the tempo catch-up pair (16227, 16228) — ledger and
  bytes agree.
- library.json bpm-less 260 → 270 (+10 = the new adds, unanalysed; backlog effectively flat).
- End-of-run: all 7 NAS shas re-verified byte-identical to the pre-measure set (see commit).

## Jake asks (order)

1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask, unchanged).
2. grd-15 trap reword (apply-blocker; v3 grounding pinned at 0.950 until then).
3. **Fenced-JSON parser for the grounding runner — flaked AGAIN tonight (tally 18, 13 of the
   last 30 nights). Recommend approval; it is pure harness parsing, not brain behavior.**
4. Trainer apply hardening (EBUSY/EBADF retry + backoff) — tonight's data point: clean rename
   WITH the app running; app-lock hypothesis now doubtful, keep the retry ask anyway.
5. tempo_family resting gap: CLOSED 12-26 (0.450 ≥ 0.448) — recommend close/re-price
   (E7/E10 remain the jake-lane vehicles).
6. grd-12 legacy-tag + Plunderphonics re-export.
7. **NEW (tonight): nudge the laptop taxonomy pass at the 12-24 Moodymann album** — it sits on
   the coarse `House` tag; a fine-leaf re-file recovers leaf-02/leaf-12 and is the correct fix
   (tag-side, not brain-side, not ruler-side).

## Hygiene

Worktree /tmp/wt-brain-eval-20261227 from brain-eval @ 950c8e72; /usr/bin/python3 throughout;
every command foreground (rule held ×72). Snaps kept 20261226 + 20261227 (20261225 pruned).
