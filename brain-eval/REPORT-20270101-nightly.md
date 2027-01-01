# Nightly brain-eval — 2027-01-01 (homemini, 03:05 launchd)

**Outcome (b): 77th IDLE night — baselines only, NOTHING APPLIED, brain untouched by this job.**
NAS shas verified before snapshot, after snapshot, and after the full run:
`embeddings.bin` 8f7ebd52… / `mood-index.bin` ee4d18c8… byte-identical pre→post;
mtimes frozen at Dec 31 23:51 ET throughout.

## Trainer (the one writer before me)
CLEAN, and a real enrichment night: 23:40–23:52 ET, **+118 new adds enriched**
(library 15,756→15,874 at trainer time), purity gate ok (0.8747 vs 0.8747,
regression 0.0000), mood-index nightly +118 (15,874 total), embeddings.bin now
**16,107 vectors**. **No fatal → NO 4th strike** (2 prior clean nights stand;
ask 4 trainer-hardening recommendation unchanged — tonight was the first
multi-track apply since the 12-29 bad-magic and it verified clean).

## Precheck / vector diff vs the 12-31 anchor
- emb: **+118 / −0 / 0 changed** — exactly the enriched adds (ids 17262–17381 range), all in-lib.
- mood: **+118 / −0 / 0 changed** — same cohort. Cleanest possible adjudication: ledger and bytes agree.
- mood completeness: orphans **0**; missing **3** = ids 17380–17382, which arrived with the
  laptop's 02:15 ET library/overrides refresh AFTER the trainer — tomorrow's catch-up,
  **not** a writer event (library.json now 15,877).
- emb orphans 233 steady (benign); bpm-less raw 270→**246** (laptop bpm landed), effective **169 unchanged**.

## Baselines (brain changed → full dual run, no cheap-night)
- **v1: 0.813 / 0.900 / 0.856** — retrieval **15/15 per-probe BIT-IDENTICAL** to 12-31.
  Grounding miss = **grd-005 flaked `unparseable (reply was not JSON)`** (fenced-JSON class,
  tally advances; 15-of-34 nights for grd-005). **grd-009 CLEAN** after its single 12-31 flake —
  the feared second-flake parser-regression pattern did **NOT** trigger; the class still
  alternates probes, ask 3 (fenced-json parser) unchanged.
  Routes 8 mood / 7 main; main-src moved 147a34c8e454→**d7ca098ba5b5** (genres-The-sort +
  sidebar-order merges) with routes identical on both rulers = routing unaffected.
- **v3: headline 0.7954** (was 0.7947), grounding **0.950** = grd-15 trap only (standing
  apply-blocker, ask 2). **Movers: exactly 2 of 174, both UP** — v3-fdec-25 0.60→0.64 and
  v3-tempo-08 0.60→0.64 (the new adds landing in expected sets). Groups: artist 0.963 /
  umbrella 0.922 / leaf 0.843 / fdec 0.876 / tempo_family 0.448 / vibe 0.720.
  Sentinels bit-exact (leaf-38 0.52; House pair leaf-02 0.24 / leaf-12 0.52 — Moodymann
  re-file still pending, ask 7). Routes 29/94/1/30; **bridge primary, no error**;
  eval_set c2d5e57c / vocab 3c6d2e22 unchanged; no stale flag.
- ids: brain_id **78359734ca21** (16,107 vec), mood_id **5580723308c4** (15,874 vec),
  library_sha 493dbfe24a3f (15,877 tracks).

## Queue
`pick` → **IDLE** (E1 bare=0 — trainer left zero bare mood vectors; E2 churn 26/11,544 =
0.23% < 1%). 77th consecutive empty-queue night; ledger event 03:10:22.
**gemma4 promotion pricing STILL NOT QUEUED — remains the TOP ask.**

## Notes
- **grd-009 trap predicate now "matches" 3 tracks** — a RESOLVER ARTIFACT, not real
  Taylor Swift: `expected_ids` artist matching is bidirectional substring (`a in p`),
  so artists `Swift` (id 15142, Diamond) and `SW` (ids 16920/16921, Deep House) fall
  inside "taylor swift". Harmless tonight (trap still expects + got "name nothing"),
  but short artist names will keep tripping this arm; if a grounding run ever CITES
  one of these on the trap it would score 0 on a technically-honest answer.
  Filed as a low-priority note for the eval-set maintenance pile (exact-match or
  word-boundary option for short predicates) — Jake-gated, no ruler edit tonight.
- Jake asks order unchanged: 1 gemma4 pricing, 2 grd-15 reword (apply-blocker),
  3 fenced-json parser (grd-005 flaked again tonight), 4 trainer apply hardening
  (third strike stands; tonight's clean 118-track apply is a good data point),
  5 tempo_family close/re-price, 6 grd-12 re-export, 7 Moodymann re-file.
- /tmp rotation: brain-snap-**20270101** = new diff anchor; 20261231 kept one more
  night; 20261230 pruned.
- Foreground rule held (×77): every command ran to completion in this session.
