# Nightly brain exercise — 2026-12-17 (homemini, 03:05 ET)

**Outcome (b): 62nd consecutive IDLE night — baselines only, nothing applied, brain untouched.**
Queue empty in both lanes (E1 bare=0, E2 churn 26/11,545 = 0.23% < 1%); `pick_experiment.py pick` → IDLE, recorded in the ledger at 03:08:50.

## Pre-flight / coordination
- brain-trainer finished clean on its FIRST attempt, 23:40–23:43 ET (log dated 2026-12-17T04:40–04:43Z): tempo catch-up **22** (encoding v3, no Gemma) + mood tempo-catchup 22 vectors; meaning catch-up **20**; nightly enrich **+7** → library **15,530/15,530 fully enriched**; mood nightly 7 vectors (15,530 total); embeddings.bin **15,759** vectors; 145 orphan descriptors (steady). **EBADF: 3rd consecutive clean first-attempt night** since the 12-14 strike.
- **Trainer purity ROSE 0.8643 → 0.8769** (regression-as-gated 0.0000). The 12-16 watch ("biggest settle in the series, diagnose only if another settle coincides with probe movement") partially round-tripped: the level recovered more than half the −0.039 settle in one night, on a +7 enrich night. Consistent with trainer-internal accounting, not production drift → watch de-escalated to note-only.
- NAS files stable ~3.4 h before measurement. Snapshot `/tmp/brain-snap-20261217` (7 files incl. aux), sha256-verified against the NAS before AND after the copy — byte-identical, no mid-copy tick.
- Live shas (sha256 prefix): emb **77dae708cea5** (CHANGED from 12-16 486e5f80b90e via tempo 22 + meaning 20 + enrich 7), mood **f5746770663d** (CHANGED, 22+7 vectors), descriptors 0c00237d1257, library 9447428143b0 (15,530 entries, +7 imports). Harness ids: brain **7bd19bdce6f6**, mood **3390f0766b6f**, library 33d00cbbc833.

## v1 (run B1-20261217)
- **0.812 / 1.000 / 0.906** — dead on the normals. Grounding clean 10/10, **no fenced-JSON flake** (tally stays 14; 9 of last 20 LLM nights).
- Routes 8 mood / 7 main, identical. **main-src CHANGED again: 6c9cf9085d1 → 68f792be505d** (after one unchanged night) — routes identical on both rulers, routing unaffected.
- **Watch ret-007: HELD 0.84** (mood-routed, mood reading 1.00). Neither a further drop nor the 0.88 round-trip — watch stays armed at 0.84.
- Other 24 probes bit-identical to 12-16.

## v3 (run B3-20261217)
- **Headline 0.7967** (12-16: 0.7974); grounding **0.950** = grd-15 trap only (the standing apply-blocker, reword proposal open); routes identical **29/94/1/30**; **bridge primary**; eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh **34/15,530 = 0.22%** (all 7 new imports' tags resolve); qvec 348 cached / 0 fresh.
- Groups: artist 0.963 / umbrella 0.927 / **leaf 0.848** (+0.0008) / fdec 0.875 / **tempo_family 0.448** (−0.005) / vibe 0.720.
- **18 "movers", 15 denominator-only** (score identical, n_expected +1..+6 from the +7 imports). **3 real score movers** on a 49-re-embed multi-writer night:
  - **leaf-09 0.64 → 0.68 UP** (n_exp 60→61 — the import filled the leaf and a hit entered top-25).
  - **tempo-02 0.76 → 0.72** (n_exp 416→420 — denominator-driven; 4 new expected tracks, recall slot lost).
  - **⚠️ SENTINEL tempo-12 0.12 → 0.08, n_exp UNCHANGED 245 — NEW WATCH value 0.08.** One slot (−1/25), mood-routed, on a night with 29 fresh mood vectors (22 tempo-catchup + 7 enrich) = the familiar displacement mechanism (same shape as tempo-16's 12-13 move, which later settled). Watch-not-alarm: escalate on another drop, de-escalate on a round-trip to 0.12 or two held nights.
- Sentinels otherwise ALL bit-exact: **leaf-02 HELD 0.36 (watch stays armed)**, tempo-16 0.08 (retired-watch value re-confirmed), leaf-38 0.44 (11th night), leaf-34 0.52, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96, leaf-21 0.96, leaf-12 0.72, leaf-33 0.52, leaf-47 0.52, leaf-18 0.96.
- Meaning-reembed diagnostic: 20 meaning re-embeds tonight, zero main-routed probe movement → a 6th supporting (multi-writer) point; the clean single-writer series stays at 4.

## End-of-run verification
All 7 NAS shas (emb / mood / descriptors / library / artist-members / overrides / lyrics) **byte-identical pre → post**, mtimes frozen at Dec 16 23:42/23:43. Nothing was applied; nothing changed.

## Open asks for Jake (order unchanged)
1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask).
2. grd-15 trap reword (the standing v3 grounding apply-blocker).
3. Fenced-JSON parser fix (tally 14; recommend approval).
4. Trainer EBADF fd-handling (one strike on record; 3 clean nights since).
5. tempo_family production gap (0.448 tonight; main-idx diag 0.100) — E7/E10 are the queued-but-Jake-gated vehicles.
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping
Worktree `/tmp/wt-brain-eval-20261217` from brain-eval @ 8026c980; snaps kept 20261216 + 20261217 (20261215 pruned). Foreground rule held ×62.
