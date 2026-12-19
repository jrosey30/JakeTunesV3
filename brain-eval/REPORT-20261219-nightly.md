# Nightly brain-eval — 2026-12-19 (homemini)

**Outcome (b): 64th IDLE night — baselines only, nothing applied, brain untouched.**

## Integrity
- Trainer: clean first attempt 23:40 EST (log 2026-12-19T04:40Z): overrides applied 15,463 / skipped 70 stale; taxonomy merged 15,290/15,533; meaning catch-up 2; nightly enrich +3 (library 15,530→15,533, fully enriched); purity gate ok 0.8760 vs 0.8760 (regression 0.0000) — level settled 0.8769→0.8760 (−0.0009, tiny, note-only status unchanged); mood-index nightly 3 vectors (15,533 total); emb now 15,762 vectors; 145 orphan descriptors (benign, known). **EBADF 5th clean night since the strike.**
- NAS files stable ~3.4h before measurement (mtime Dec 18 23:41 EST; measured from 03:05 EST).
- Snapshot `/tmp/brain-snap-20261219` sha-verified against NAS before and after copy.
- **End-of-run: ALL 7 NAS shas byte-identical pre→post** (embeddings f85c0c2265d3…, mood 67b61c2f48e5…, descriptors 2735fed80263…, library 5fc06508f055…, overrides ecbf6293f991…, live-sets 4167038e…, listener-profile 509e8dab…). Zero mid-run ticks.
- Live emb sha256 f85c0c2265d3 (15,762 vec) — CHANGED from 12-18 adaedbe56232 via trainer enrich +3 + meaning catch-up 2. Mood 67b61c2f48e5 (15,533 vec) — CHANGED (+3 nightly). Library 5fc06508f055, 15,533 entries (+3 imports; mtime 00:35 = playcount churn after trainer). metadata-overrides refreshed by the laptop 01:05 (read-only to this job, not a brain writer).
- Harness ids: brain ef0326f38d52 / mood 20844e4f03fa / library 8c69a13a9148. main-src CHANGED again 77355f3be47f→b803539458cc with routes identical on BOTH rulers = routing unaffected (ongoing benign churn).

## v1 (frozen ruler) — B1-20261219
**0.812 / 1.000 / 0.906** — exactly the normals. **0/25 movers on a changed brain**; routes 8 mood / 7 main, identical. Grounding CLEAN (no fenced-JSON flake; tally stays 14; series now 9 of last 22).
- **ret-007 watch: HELD 0.84 a 3rd consecutive night** — stays ARMED (registration is round-trip-only to 0.88), but 0.84 is now firmly the resting value.

## v3 (production path) — B3-20261219
**Headline 0.796 (0.7962)**; groups artist 0.963 / umbrella 0.927 / leaf 0.847 / fdec 0.875 / **tempo_family 0.445** / vibe 0.720. Grounding 0.950 = grd-15 trap only (known apply-blocker, reword proposal pending). Routes identical 29/94/1/30; primary source bridge, no error. eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh 34/15,543 unresolved = 0.22% (all 3 new imports' tags resolve); qvec 348 cached / 0 fresh.

**ONE score mover of 174** (20 denominator-only changes from the +3 imports):
- **v3-tempo-13: 0.16→0.12, n_exp UNCHANGED 60, mood-routed → NEW WATCH at 0.12.** One-slot drop; displacement shape (3 fresh mood vectors tonight), same class as the tempo-12 and tempo-16 episodes, both of which settled. Escalate on another drop; de-escalate on a round-trip to 0.16 or two held nights. tempo_family 0.448→0.445 is exactly this probe (0.04/16 ≈ 0.003).

**Sentinel outcomes:**
- **tempo-12: HELD 0.08 a 2nd consecutive night → pre-registered de-escalation FIRED, watch RETIRED; 0.08 = new resting value** (n_exp 245 unchanged throughout).
- **leaf-02 HELD 0.36** — watch stays ARMED (de-escalate only on round-trip to 0.44).
- All other sentinels bit-exact: tempo-16 0.08, leaf-38 0.44 (13th night), leaf-34 0.52, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96 (n_exp 2557→2559), leaf-21 0.96, leaf-12 0.72, leaf-33 0.52, leaf-47 0.52, leaf-18 0.96, tempo-02 0.72 (n_exp 420), leaf-09 0.64 (12-18's round-trip value held — confirming that episode closed as displacement noise).

## Queue
`pick` → **IDLE** (ledger 2026-12-19T03:08:43) — 8th straight empty-queue night. E1 blocked: bare mood backlog = 0. E2 blocked: genre-tag churn 26/11,545 = 0.23% (< 1%). Nothing run, nothing applied, no gate invoked.

## Standing asks for Jake (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED (TOP ask, 8 consecutive idle nights would have priced it).**
2. grd-15 trap reword (apply-blocker: v3 grounding pinned at 0.950).
3. Fenced-JSON parser fix (tally 14, 9 of last 22 — recommend approval).
4. Trainer EBADF fd-handling (one strike on record, 5 clean nights since).
5. tempo_family 0.445 (structural low group).
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping
- /tmp snaps kept: 20261218 + 20261219 (20261217 pruned).
- Worktree /tmp/wt-brain-eval-20261219 from brain-eval b6febbad; removed after commit+push.
- Foreground rule held ×64 (no background processes).
