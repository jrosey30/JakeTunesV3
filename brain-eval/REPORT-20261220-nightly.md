# Nightly brain-eval — 2026-12-20 (homemini)

**Outcome (b): 65th IDLE night — baselines only, nothing applied, brain untouched.**

## Integrity
- Trainer: clean first attempt 23:40 EST (log 2026-12-20T04:40Z): overrides applied 15,477 / skipped 70 stale; taxonomy merged 15,290/15,547; tempo catch-up 3 (encoding v3) + mood tempo-catchup 3; meaning catch-up 2; nightly enrich +14 (library 15,533→15,547, fully enriched); purity gate ok 0.8537 vs 0.8547 (regression 0.0010 ≤ 0.02); mood-index nightly 14 vectors (15,547 total); emb now 15,776 vectors; 145 orphan descriptors (benign, known). **EBADF 6th clean night since the strike.**
- **Purity LEVEL settled 0.8760→0.8547 (−0.021, second-biggest settle in the series 0.9159…0.8643…0.8769→0.8760→0.8547).** Per the 12-16 registration this stays NOTE-ONLY: regression-as-gated 0.0010, and tonight's only probe movement was a RECOVERY (tempo-13 round-trip up) — no adverse production movement coincides. Diagnose only if a future settle coincides with adverse probe movement.
- NAS files stable ~3.4h before measurement (mtime Dec 19 23:42 EST; measured from 03:05 EST).
- Snapshot `/tmp/brain-snap-20261220` sha-verified against NAS before and after copy (4 files byte-identical).
- **End-of-run: ALL 7 NAS shas byte-identical pre→post** (embeddings 1858cfe64291…, mood c95eb512de9b…, descriptors f8b22e2e5c82…, library fcaf92d35e39…, overrides 2092e8d447c8…, live-sets 4167038e…, listener-profile 509e8dab…). Zero mid-run ticks.
- Live emb sha256 1858cfe64291 (15,776 vec) — CHANGED from 12-19 f85c0c2265d3 via trainer enrich +14 + tempo catch-up 3 + meaning catch-up 2. Mood c95eb512de9b (15,547 vec) — CHANGED (+14 nightly + 3 tempo). Library fcaf92d35e39, 15,547 entries (+14 imports). metadata-overrides refreshed by the laptop 01:01 (read-only to this job, not a brain writer; sha changed from ecbf6293f991).
- Harness ids: brain 0b48fb2043f8 / mood 8090fc0eb370 / library 15858b2eaf6a. main-src CHANGED again b803539458cc→892f7c88a531 with routes identical on BOTH rulers = routing unaffected (ongoing benign churn).

## v1 (frozen ruler) — B1-20261220
**0.812 / 0.900 / 0.856** — retrieval exactly the normal with **0/25 movers on a changed brain**; routes 8 mood / 7 main, identical.
- **Grounding 0.900 = the fenced-JSON flake, NOT fabrication: grd-005 replied valid JSON wrapped in ```json fences citing five REAL Nirvana tracks** (raw_excerpt in score_rows). Parser failure class, tally **14→15; series now 10 of last 23** — strengthens the fenced-JSON parser ask (#3), recommend approval.
- **ret-007 watch: HELD 0.84 a 4th consecutive night** — stays ARMED (registration is round-trip-only to 0.88); 0.84 is the resting value.

## v3 (production path) — B3-20261220
**Headline 0.797 (0.7966)**; groups artist 0.963 / umbrella 0.927 / leaf 0.847 / fdec 0.875 / **tempo_family 0.448** / vibe 0.720. Grounding 0.950 = grd-15 trap only (known apply-blocker, reword proposal pending). Routes identical 29/94/1/30; primary source bridge, no error. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh 34/15,547 unresolved = 0.22% (all 14 new imports' tags resolve); qvec 348 cached / 0 fresh.

**ONE score mover of 174** (15 denominator-only changes from the +14 imports):
- **v3-tempo-13: 0.12→0.16, n_exp UNCHANGED 60 = exact ROUND-TRIP → the 12-19 watch's pre-registered de-escalation FIRES, watch RETIRED.** The 12-19 dip confirmed as one-slot displacement noise — third episode in this class (tempo-12, tempo-16 both settled the same way). tempo_family 0.445→0.448 is exactly this probe.

**Sentinel outcomes:**
- **leaf-02 HELD 0.36** — watch stays ARMED (de-escalate only on round-trip to 0.44).
- All other sentinels bit-exact: tempo-12 0.08 (retired value re-confirmed), tempo-16 0.08, leaf-38 0.44 (14th night), leaf-34 0.52, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96 (n_exp 2559), leaf-21 0.96, leaf-12 0.72, leaf-33 0.52, leaf-47 0.52, leaf-18 0.96, tempo-02 0.72 (n_exp 420), leaf-09 0.64.

## Queue
`pick` → **IDLE** (ledger 2026-12-20T03:09:23) — 9th straight empty-queue night. E1 blocked: bare mood backlog = 0. E2 blocked: genre-tag churn 26/11,545 = 0.23% (< 1%). Nothing run, nothing applied, no gate invoked.

## Standing asks for Jake (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask; 9 consecutive idle nights would have priced it).**
2. grd-15 trap reword (apply-blocker: v3 grounding pinned at 0.950).
3. Fenced-JSON parser fix (tally **15**, 10 of last 23 — flaked again tonight on grd-005 with zero fabrication; recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 6 clean nights since).
5. tempo_family 0.448 (structural low group).
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping
- /tmp snaps kept: 20261219 + 20261220 (20261218 pruned).
- Worktree /tmp/wt-brain-eval-20261220 from brain-eval fef8a7dd; removed after commit+push.
- Foreground rule held ×65 (no background processes).
