# Nightly brain exercise — 2026-12-28 (homemini, 03:05 ET)

**Outcome (b): 73rd IDLE night — baselines only, NOTHING applied, brain untouched by this job.**
Queue empty both lanes (17th straight night); pick = IDLE (ledger 03:07:15; E1 bare=0, E2 churn 26/11,544 = 0.23%).

## Trainer (2nd clean night after the 12-26 EBUSY)

- Clean run 23:40–23:41 ET: overrides 15,685 (71 stale-skipped), taxonomy 15,746/15,756,
  **tempo catch-up 33** (33 newly analysed — the 12-26 laptop analysis wave arriving via
  metadata-overrides), mood tempo-catchup 33, **meaning catch-up 13**, nightly enrich **0**
  ("library fully enriched — nothing to do tonight", 15,756/15,756). No purity line = correct
  absence (the gate rides enrich, which ran 0 — the 12-25 precedent).
- EBUSY watch: second consecutive clean rename. Jake-ask 4 (retry/backoff hardening) stays
  open but unescalated.

## Baselines (snapshot /tmp/brain-snap-20261228, 7 files sha-verified before+after copy)

- Live emb sha256 `8995f8be…` 15,989 vec (brain_id `260a1ef3ed78`) / mood `df22282c…`
  15,756 vec (mood_id `9c5e7eab515d`) / library `f560dc976e7f` **unchanged** (+0/−0);
  mtimes 23:40–23:41 ET, stable ~3.4h pre-measure.
- **v1: 0.813 / 0.900 / 0.856** (retrieval 0.8129, +0.003) — one retrieval mover:
  **ret-006 0.88→0.92** (main-routed, one slot up; the main index absorbed tonight's 46
  snap re-embeds — see finding). grd-005 FLAKED again (unparseable fenced JSON; tally 19,
  14 of last 31). **ret-007 watch HELD 0.84 a 12th night (stays ARMED).** Routes 8 mood /
  7 main; **main-src CHANGED `14505fdab9c5`→`791364ca2db2`** with routes identical on both
  rulers = routing unaffected.
- **v3: 0.7947 (−0.0005)** — groups artist 0.963 / umbrella 0.922 / **leaf 0.8432 (+0.002)** /
  fdec 0.875 / **tempo_family 0.445 (−0.005)** / vibe 0.720; grounding 0.950 = grd-15 trap
  only; routes identical 29/94/1/30; bridge primary, no error; eval_set `c2d5e57c` / vocab
  `3c6d2e22` unchanged; qvecs frozen-cached; no stale flag; 0 denom shifts (no imports).
- v3 movers: **5 of 174, all mood-routed, mixed direction** — leaf-13 0.88→0.84,
  leaf-37 0.88→0.92, **leaf-38 0.44→0.52 (the ~20-night 0.44 sentinel ROSE — first move
  since it parked)**, leaf-43 0.84→0.88, tempo-08 0.68→0.60. Mechanism fits the night's
  only mood-side change: 33 vectors gained tempo/key lines (catch-up) → small slot
  shuffles both directions. Net leaf +0.002 / tempo_family −0.005 ≈ a wash; no watch
  criteria fired. **House-leaf watch pair HELD at resting values (leaf-02 0.24,
  leaf-12 0.52)** — no further drop; recovery still awaits the Moodymann re-tag
  (Jake-ask 7).

## The night's one finding — main-index "stale-text snap" class PROVEN benign

46 main vectors changed (= exactly 33 tempo + 13 meaning catch-ups; ledger and bytes agree),
but with REAL cosine deltas (12597 Brothers Johnson 0.853, Ca7riel 0.920, a Grateful Dead
block 0.94–0.96) where past catch-up nights showed only jitter ≥0.9998 — on the plain
doctrine a tempo/meaning catch-up shouldn't move main text at all.

Grounded (`diag_mainsnap_20261228.py`, committed): **embed(current plain baseText) matches
the NEW vector at cos 1.000000 on 3/3 probed ids** — the new vectors are exactly the
doctrine text, nothing folded in. The OLD vectors were **stale**: these 33 tracks were
last main-embedded at enrich night (descriptor `at` = 2026-10-12…11-09, when they were
bpm-less) and later laptop re-tag/override waves moved their effective metadata; tonight's
first re-embed trigger since (bpm landed 12-26 via overrides) snapped them to current text.
**Benign class, named: stale-text snap on first re-embed.** No doctrine violation, no queue
item, no ruler edit.

**Correction to 12-27's record:** the Aki Oke 11589 change was explained as "the main index
encodes ★ by design" — that is the pre-plain-era story. Plain baseText carries no ★/plays;
that change was almost certainly this same stale-snap class (its override wave also moved
effective metadata). Note-only; nothing to re-run.

## Integrity (all clean)

- Mood index COMPLETE: 15,756/15,756, 0 orphans / 0 dups / 0 missing.
- Vector diff vs 12-27: emb +0/−0/46 changed (= the catch-up cohort exactly); mood
  +0/−0/33 changed (= exactly the tempo wave). Ledger and bytes agree on both indexes.
- emb orphans 233 steady (benign enriched-set remainder).
- bpm-less: raw library.json 270 (unchanged — the known analysis-store/library sync lag);
  **override-merged effective 169** (101 tracks carry analysed bpm in overrides awaiting
  library.json sync; 33 of them vectored tonight, the rest already on encoding v3).
- metadata-overrides diff 12-27→12-28: 3 entries (2 origin-only, 1 new analysis row
  id 17262) — none in tonight's changed-vector set.
- End-of-run: **all 7 NAS shas re-verified byte-identical to pre-measure** — brain
  untouched by this job. Foreground rule held (×73).

## Jake asks (order)

1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask, unchanged).
2. grd-15 trap reword (apply-blocker; v3 grounding pinned at 0.950 until then).
3. **Fenced-JSON parser for the grounding runner — flaked AGAIN tonight (tally 19, 14 of
   the last 31 nights). Recommend approval; pure harness parsing, not brain behavior.**
4. Trainer apply hardening (EBUSY/EBADF retry + backoff) — 2nd clean night; keep open.
5. tempo_family resting gap CLOSED 12-26 — recommend close/re-price (unchanged).
6. grd-12 legacy-tag + Plunderphonics re-export (unchanged).
7. Taxonomy nudge: re-file the 12-24 Moodymann album off coarse `House` — watch pair held
   at resting values tonight; recovery expected on the re-tag wave.

## Hygiene

Snaps kept 20261227+20261228 (20261226 pruned). Worktree /tmp/wt-brain-eval-20261228 from
brain-eval (2f98e077), removed after commit. One extra OpenAI embed call ×3 texts for the
diag (grounding the finding), no Anthropic spend beyond the two standard grounding runs.
