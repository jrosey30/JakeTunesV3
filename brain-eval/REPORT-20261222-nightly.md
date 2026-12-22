# Nightly brain-eval — 2026-12-22 (homemini)

**Outcome (b): 67th IDLE night — baselines only, nothing applied, brain untouched.**

## Integrity
- Trainer: clean first attempt 23:40 EST (log 2026-12-22T04:40Z): overrides applied 15,478 / skipped 69 stale (one override became applicable vs last night); taxonomy merged 15,290/15,547; **no tempo catch-up tonight** (0 newly analysed); meaning catch-up 4; nightly enrich **0** ("library fully enriched — nothing to do tonight", 15,547/15,547). **EBADF 8th clean night since the strike.**
- **NO purity line tonight — correct absence** (the gate rides the enrich pass, which ran 0; 12-15 precedent). Level stands at 0.8547 as of 12-20, note-only status unchanged.
- NAS files stable ~3.4h before measurement (emb mtime Dec 21 23:40 EST, mood Dec 20 23:40 — mood untouched tonight; measured from 03:05 EST).
- Snapshot `/tmp/brain-snap-20261222` sha-verified against NAS before and after copy (7 files byte-identical both reads).
- **End-of-run: ALL 7 NAS shas byte-identical pre→post** (embeddings 7ba786260ac6…, mood 29513f4b42ad…, descriptors 4157aed495a0…, library c4ab521125ea…, overrides 429419ddb00b…, artist-members 0c56ed6a6404…, lyrics d83d06072d04…). Zero mid-run ticks; emb/mood mtimes unchanged at end of run.
- Live emb sha256 7ba786260ac6 (15,776 vec) — CHANGED from 12-21 7ff5bac83f27 via trainer meaning catch-up 4 only (tempo 0, nightly enrich 0). **Mood 29513f4b42ad (15,547 vec) — UNCHANGED, byte-identical to 12-21** (no tempo/enrich pass = no mood writes; first unchanged-mood night since 12-17). Library c4ab521125ea, **15,547 entries — count UNCHANGED, zero imports** (file sha changed via the laptop overrides refresh Dec 21 16:27, which also rewrote metadata-overrides; read-only to this job, not a brain writer).
- Harness ids: brain 2263d61731b3 / mood 12f5c6e81d66 (mood harness id unchanged, consistent with identical bytes) / library b2c0cf1ebc7e. main-src CHANGED again 55442dea5819→7bed0a19320d with routes identical on BOTH rulers (8/7 and 29/94/1/30) = routing unaffected (ongoing benign churn).

## v1 (frozen ruler) — B1-20261222
**0.812 / 0.900 / 0.856** — retrieval exactly the normal with **0/25 retrieval movers**; the ONLY mover of 25 is **grd-005 FLAKING 1→0: the known fenced-JSON shape, verified from the raw reply** (valid JSON inside ```json fences, five REAL Nirvana tracks — Come as You Are / Smells Like Teen Spirit / Heart-Shaped Box / Dumb / All Apologies — zero fabrication; parser artifact, not a grounding failure). Flake tally **16; series now 11 of last 25**. Routes 8 mood / 7 main, identical.
- **ret-007 watch: HELD 0.84 a 6th consecutive night** — stays ARMED (registration is round-trip-only to 0.88); 0.84 is firmly the resting value.

## v3 (production path) — B3-20261222
**Headline 0.797 (0.7966)**; groups artist 0.963 / umbrella 0.927 / leaf 0.847 / fdec 0.875 / **tempo_family 0.448** / vibe 0.720 — all six bit-identical to 12-21. Grounding 0.950 = grd-15 trap only (known apply-blocker, reword proposal pending; cited 3 on the trap). Routes identical 29/94/1/30; primary source bridge, no error. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; no ruler-stale flag (zero imports, library count unchanged).

**ZERO movers of 174; SIX denominator-only +1 shifts** (v3-tempo-05 56→57, v3-tempo-16 262→263, v3-vibe-prod-002/ret-013 4969→4970, v3-vibe-prod-003/ret-014 893→894) — from the laptop overrides refresh making one more track's metadata resolve into those predicates, with **no score movement anywhere**. The 4 meaning re-embeds moved nothing on the production path.

**Sentinel outcomes:**
- **leaf-02 HELD 0.36** — watch stays ARMED (de-escalate only on round-trip to 0.44).
- **tempo-13 HELD 0.16** — 2nd held night after the 12-20 round-trip retirement; resting value confirmed.
- All other sentinels bit-exact: tempo-12 0.08 (n_exp 245), tempo-16 0.08 (n_exp 262→263, denom-only), leaf-38 0.44 (16th night), leaf-34 0.52, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96 (n_exp 2559), leaf-21 0.96, leaf-12 0.72, leaf-33 0.52, leaf-47 0.52, leaf-18 0.96, tempo-02 0.72 (n_exp 420), leaf-09 0.64.

## Queue
`pick` → **IDLE** (ledger 2026-12-22T03:06:37) — 11th straight empty-queue night. E1 blocked: bare mood backlog = 0. E2 blocked: genre-tag churn 26/11,545 = 0.23% (< 1%). Nothing run, nothing applied, no gate invoked.

## Standing asks for Jake (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask; 11 consecutive idle nights would have priced it).**
2. grd-15 trap reword (apply-blocker: v3 grounding pinned at 0.950).
3. Fenced-JSON parser fix (tally 16, 11 of last 25 — flaked AGAIN tonight; the flake is now ~44% of recent nights; recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 8 clean nights since).
5. tempo_family 0.448 (structural low group).
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping
- /tmp snaps kept: 20261221 + 20261222 (20261220 pruned).
- Worktree /tmp/wt-brain-eval-20261222 from brain-eval 29422ac9; removed after commit+push.
- Foreground rule held ×67 (no background processes).
