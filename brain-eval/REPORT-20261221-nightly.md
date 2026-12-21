# Nightly brain-eval — 2026-12-21 (homemini)

**Outcome (b): 66th IDLE night — baselines only, nothing applied, brain untouched.**

## Integrity
- Trainer: clean first attempt 23:40 EST (log 2026-12-21T04:40Z): overrides applied 15,477 / skipped 70 stale; taxonomy merged 15,290/15,547; tempo catch-up 4 (encoding v3, newly analysed) + mood tempo-catchup 4 (15,547 total); meaning catch-up 5; nightly enrich **0** ("library fully enriched — nothing to do tonight", 15,547/15,547). **EBADF 7th clean night since the strike.**
- **NO purity line tonight — correct absence** (the gate rides the enrich pass, which ran 0; 12-15 precedent). Level stands at 0.8547 as of 12-20, note-only status unchanged.
- NAS files stable ~3.4h before measurement (emb mtime Dec 20 23:41:01 EST, mood 23:40:24; measured from 03:05 EST).
- Snapshot `/tmp/brain-snap-20261221` sha-verified against NAS before and after copy (7 files byte-identical both reads).
- **End-of-run: ALL 7 NAS shas byte-identical pre→post** (embeddings 7ff5bac83f27…, mood 29513f4b42ad…, descriptors 429bac4061c3…, library 571e692c4d09…, overrides e6bb4817c733…, artist-members 0c56ed6a6404…, lyrics 4c93af61f34e…). Zero mid-run ticks; emb/mood mtimes unchanged at end of run.
- Live emb sha256 7ff5bac83f27 (15,776 vec) — CHANGED from 12-20 1858cfe64291 via trainer tempo catch-up 4 + meaning catch-up 5 (nightly enrich 0). Mood 29513f4b42ad (15,547 vec) — CHANGED (+4 tempo-catchup vectors). Library 571e692c4d09, **15,547 entries — count UNCHANGED, zero imports** (file sha changed only via the laptop overrides refresh 02:32, which also rewrote metadata-overrides; read-only to this job, not a brain writer).
- Harness ids: brain a0130f8ee404 / mood 12f5c6e81d66. main-src CHANGED again 892f7c88a531→55442dea5819 with routes identical on BOTH rulers (8/7 and 29/94/1/30) = routing unaffected (ongoing benign churn).

## v1 (frozen ruler) — B1-20261221
**0.812 / 1.000 / 0.906** — retrieval exactly the normal with the ONLY mover of 25 being **grd-005 RECOVERING 0→1** (clean parse tonight, five real tracks; the 12-20 fenced-JSON flake did not repeat). Grounding CLEAN; flake tally stays **15; series now 10 of last 24**. Routes 8 mood / 7 main, identical.
- **ret-007 watch: HELD 0.84 a 5th consecutive night** — stays ARMED (registration is round-trip-only to 0.88); 0.84 is firmly the resting value.

## v3 (production path) — B3-20261221
**Headline 0.797 (0.7966)**; groups artist 0.963 / umbrella 0.927 / leaf 0.847 / fdec 0.875 / **tempo_family 0.448** / vibe 0.720 — all six bit-identical to 12-20. Grounding 0.950 = grd-15 trap only (known apply-blocker, reword proposal pending). Routes identical 29/94/1/30; primary source bridge, no error. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; qvec 348 cached / 0 fresh; no ruler-stale flag (zero imports, library count unchanged).

**ZERO movers of 174 and ZERO denominator changes on a changed brain** — the 9 trainer re-embeds (4 tempo + 5 meaning) moved nothing on the production path. Cleanest possible night.

**Sentinel outcomes:**
- **leaf-02 HELD 0.36** — watch stays ARMED (de-escalate only on round-trip to 0.44).
- **tempo-13 HELD 0.16** — first held night after the 12-20 round-trip retirement; resting value re-confirmed.
- All other sentinels bit-exact: tempo-12 0.08, tempo-16 0.08, leaf-38 0.44 (15th night), leaf-34 0.52, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96 (n_exp 2559), leaf-21 0.96, leaf-12 0.72, leaf-33 0.52, leaf-47 0.52, leaf-18 0.96, tempo-02 0.72 (n_exp 420), leaf-09 0.64.

## Queue
`pick` → **IDLE** (ledger 2026-12-21T03:06:57) — 10th straight empty-queue night. E1 blocked: bare mood backlog = 0. E2 blocked: genre-tag churn 26/11,545 = 0.23% (< 1%). Nothing run, nothing applied, no gate invoked.

## Standing asks for Jake (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask; 10 consecutive idle nights would have priced it).**
2. grd-15 trap reword (apply-blocker: v3 grounding pinned at 0.950).
3. Fenced-JSON parser fix (tally 15, 10 of last 24 — recovered tonight but the series stands; recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 7 clean nights since).
5. tempo_family 0.448 (structural low group).
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping
- /tmp snaps kept: 20261220 + 20261221 (20261219 pruned).
- Worktree /tmp/wt-brain-eval-20261221 from brain-eval 195a1b01; removed after commit+push.
- Foreground rule held ×66 (no background processes).
