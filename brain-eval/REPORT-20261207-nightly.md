# Nightly brain-eval — 2026-12-07 (homemini)

**Outcome (b): 52nd IDLE night — baselines only, nothing applied, brain untouched.**

## Pre-flight
- brain-trainer completed 23:47 EST 12-06 (log dated 2026-12-07T04:47Z), clean and
  the BUSIEST write night since the 12-05 House wave: overrides applied 15,159 /
  47 stale; taxonomy merged 15,184/15,206; **tempo catch-up 168** (all newly
  analysed, encoding v3) + mood-index tempo-catchup 168; **meaning catch-up 109**;
  **nightly enrich +22** (the night's imports, library 15,184 → 15,206); purity
  gate ok (candidate 0.8647 vs previous 0.8647, regression 0.0000); mood-index
  nightly 22 → mood 15,206 vectors; embeddings.bin 15,431 vectors.
- NAS brain files stable 23:47 → 03:05 (~3.3 h). Snapshot `/tmp/brain-snap-20261207`
  (7-file convention) sha256-verified bit-identical both directions; NAS re-sha'd
  after copy, unchanged.
- Live NAS shas (sha256/12): emb `4e6f729d0712` (CHANGED from 12-06's 85b55d8a326c
  via tempo 168 + meaning 109 + enrich 22; 15,431 vec) · mood `e021abdee316`
  (CHANGED from fdd4c83191c0 — first mood write since 12-05; 15,206 vec) · library
  `885e666c682f` (15,206 tracks, **+22 imports**) · descriptors `9a97b5740d89` ·
  artist-members `0c56ed6a6404` (byte-unchanged from 12-06) · overrides
  `249d7fd61faf` · lyrics `d4c363e5389a`.
- Harness ids: brain_id `f9c973e9988c` / mood_id `fe6cc0196696` / library
  `632b63276f96`.
- main-src **UNCHANGED `b6325632`** — second consecutive no-advance night; the
  12-05 stability baseline holds, no diff to inspect.

## Baselines
- **v1 (B1-20261207): retrieval 0.812 / grounding 1.000 / overall 0.906.**
  Retrieval bit-identical **10th consecutive night** (0/25 movers; routes 8 mood /
  7 main). Grounding CLEAN — second consecutive clean night; the grd-005
  fenced-json flake did not recur. Flake tally stays 11 nights; grd-005 now 6 of
  its last 10 LLM nights.
- **v3 (B3-20261207): headline 0.796, grounding 0.950 = grd-15 trap only** (known,
  apply-blocker proposal open). Groups: artist 0.963 / umbrella 0.924 / leaf 0.846 /
  family_decade 0.876 / tempo_family 0.450 / vibe 0.716. Bridge primary, no bridge
  error; routes main 29 / mood 94 / mood+lexicon 1 / main+decade 30 — identical.
  eval_set `c2d5e57c` / vocab `3c6d2e22` unchanged; qvec 348 cached / 0 fresh;
  ruler fresh (34/15,206 = 0.224% unresolved < 0.5%; still Plunderphonics 32 +
  2 singletons).
- Movers vs 12-06: **v3 14/174 (10 up / 4 down), headline 0.793 → 0.796 in-band —
  net-positive churn on the busiest trainer night in a while.** Ups: leaf-02 +0.16,
  leaf-19 +0.08, vibe-prod-004 +0.08, and +0.04 each on fam-09 / leaf-38 / leaf-34 /
  leaf-43 / leaf-45 / tempo-03 / tempo-11 (0.00→0.04, off the floor). Downs: −0.04
  each on leaf-09 / leaf-16 / leaf-29 / leaf-36. **v1 0 retrieval movers.**
  NOTE for the meaning-reembeds diagnostic (filed 12-02): tonight is NOT a clean
  data point — four writers moved at once (tempo 168 / meaning 109 / enrich 22 /
  imports 22), so the 14 movers can't be attributed. The clean series stands at
  12-02 (125→0), 12-03-adjacent, 12-06 (43→2).
- Mild signal, not a finding: 168 tempo re-embeds moved only two tempo probes
  (+0.04 each, one off the floor), consistent with the standing read that
  tempo_family's 0.44–0.45 plateau is query/predicate-side, not vector-side.

## Sentinels
- **leaf-38 RECOVERED 0.40 → 0.44** — off the escalate line after 10 consecutive
  nights sitting exactly AT it. Never tripped (<0.40 was the trip). Watch relaxes
  to normal; re-arm if it returns to 0.40.
- **leaf-02 RECOVERED 0.28 → 0.44 (+0.16, tonight's biggest mover)** — the
  recovery the 12-06 watch was armed for. The 12-05 House-add-dilution diagnosis
  is now confirmed end-to-end: new-add House vectors displaced it, settling churn
  gave most of it back (pre-wave level was 0.56; watch for the rest, no alarm).
- tempo-12 0.12 / tempo-16 0.12 held (tempo-16's recovery holds, normal watch).
- leaf-20 1.00 / vibe-prod-006 0.92 / leaf-21 0.96 held; leaf-34 round-tripped
  back up 0.48 → 0.52.

## Pick
- `pick_experiment.py pick` → **IDLE** (03:08:53 ledger event committed).
  E1 bare mood vectors = 0; E2 genre-tag churn 24/11,545 = 0.21% (needs >1%).
  Jake lane: nothing unpriced. Nothing built, nothing gated, nothing applied.

## End-of-run verification
- All 5 BRAIN-file NAS shas re-verified byte-identical after the run
  (embeddings.bin, mood-index.bin, brain-descriptors.json, artist-members.json,
  lyrics.json). library.json + metadata-overrides.json ALSO unchanged tonight
  (mtimes 02:16, pre-run — the mirror didn't tick mid-run this time). The NAS was
  never written by this job.

## Open Jake items (order unchanged)
1. **gemma4 promotion pricing item STILL NOT QUEUED (TOP ask).**
2. grd-15 trap reword (apply-blocker).
3. Fenced-json tolerant parser — clean two nights running, but the 11-night tally
   and 6-of-last-10 grd-005 rate stand; recommend approval of option (a).
4. tempo_family 0.450 standing gap (tonight: 168 tempo re-embeds barely moved the
   group — more support that the gap is predicate/query-side).
5. grd-12 legacy-tag re-tag + Plunderphonics vocab re-export (32 of tonight's 34
   unresolved tags).

## Housekeeping
- Snaps kept: /tmp/brain-snap-20261206 + /tmp/brain-snap-20261207
  (20261205 pruned).
- Worktree jt-braineval-20261207 from origin/brain-eval (2c0a220d), removed after
  commit; local brain-eval branch fast-forwarded.
- Foreground rule held ×52 — nothing backgrounded.
