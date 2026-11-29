# Nightly brain-eval — 2026-11-29 (homemini)

**Outcome: IDLE (44th consecutive) — baselines only, nothing applied, brain untouched.
v3 headline 0.798 = ties the comparable-series high (third night at/near it).
Quietest real night since 11-26: v1 retrieval bit-identical, only 2 v3 movers and one
is grd-07 recovering from last night's flake. grd-005 flaked class-2 again (3rd
consecutive night) — live-reproduced read-only, zero fabrication, tally now 9 nights.
True grounding: v1 1.000, v3 0.950 (grd-15 trap only).**

## Pre-flight
- brain-trainer finished 23:42 EST (log dated 2026-11-29T04:42Z): +19 newly enriched
  (every new add), meaning catch-up 12, taxonomy merged onto 14,866 of 14,885; purity
  gate ok (candidate 0.8619 vs 0.8609, regression −0.0010 ≤ 0.02); mood-index nightly
  updated 19 vectors (14,885 total). Library grew **14,866 → 14,885** (+19);
  embeddings.bin **15,089 → 15,108** vectors. No mood prune tonight (ledger's last
  entry 11-27; none observed — writer rule satisfied).
- embeddings.bin / mood-index.bin mtimes 23:42 EST — well before the 02:30
  early-promotion cutoff; stable ~3.4 h before measurement.
- Snapshot `/tmp/brain-snap-20261129` (7 files incl. artist-members /
  metadata-overrides / lyrics), sha-verified against NAS before AND after copy:
  - embeddings.bin `97036a07047c` (15,108 vectors)
  - mood-index.bin `3a64117c2c2b` (14,885 vectors)
  - library.json `359bfc22e168` (14,885 tracks)
- Worktree `/tmp/jt-braineval-20261129` from origin/brain-eval (89c75e7c), .env copied.

## Pick
`pick_experiment.py pick` → **IDLE** — E1 bare mood vectors = 0; E2 genre-tag churn
24/11,545 = 0.21% (need >1%). Queue remains fully drained both lanes. Ledger 'picked'
event committed.

## v1 (B1-20261129)
**retrieval 0.812 / grounding 0.900 printed — true grounding 1.000, overall ≈0.906.**
- **Zero retrieval movers vs 11-28 — every probe bit-identical** (ret-011 0.48,
  ret-012 0.85, ret-013 0.20, ret-014 0.07, ret-015 0.90, traps clean). Routes 8/7
  identical. The +19 add wave moved nothing.
- Sole change: **grd-005 flaked 0** `unparseable (reply was not JSON)` — see Forensics.

## v3 (B3-20261129)
**headline 0.798** — same as 11-28, ties the comparable-series high (3rd night at/near);
**grounding 0.950 true and printed = grd-15 trap only (the known apply-blocker), zero
v3 parser flakes tonight.** Primary source **bridge**; routes identical 29/94/1/30.
Ruler fresh: 34/14,885 = 0.23%. qvec 348 cached / 0 fresh (frozen holds).
- Groups: artist 0.963 / umbrella 0.927 / leaf 0.847 / family_decade 0.877 /
  **tempo_family 0.453** (held — Jake ask #4) / **vibe 0.720** (held).
- Movers **2/174 net +0.96**: v3-grd-07 0→1.00 (**11-28's class-1 flake confirmed
  transient**, as the forensic predicted) and leaf-02 0.56→0.52 (single-slot churn).
  Excluding the flake recovery: 1/174 net −0.04 — the second-quietest night on record.
- **leaf-38 watch: held exactly 0.44 third night running** (no escalation;
  threshold <0.40, leaf-group drag >0.01 — neither tripped).

## Forensics — grd-005 class 2 again (read-only)
Tonight's persisted raw_excerpt already showed the shape (valid fenced obj1, 5 real
Nirvana citations, answer cut mid-string). A ×3 replay on the exact rebuilt context
(same recipe as `grd_flake_forensic_20261128.py`; full raws in
`/tmp/grd-flake-raws-20261129.txt`):
- replay 1: parse FAIL, **class 2** — `raw_decode` recovers obj1 (5 tracks, 0
  fabricated); 603-char tail begins "Wait—I need to correct myself. Let me check that
  list again."
- replays 2–3: parsed OK, 5 real / 0 fabricated each.
**Zero fabrication anywhere.** PROPOSAL-grd16's one-line fix would have scored it 1.0.
Tally now **9 nights / 5 probes / both rulers**; grd-005 has flaked 3 consecutive
nights, all class 2 — the self-correction double-emission is its stable failure mode.
PROPOSAL-grd16 updated in-file (strengthens Jake ask #3).

## Environment / stability
- main-src **cbdf973ba976 UNCHANGED** — the 11-28 stability baseline holds.
- eval_set `c2d5e57c9f53` / vocab `3c6d2e22e73f` unchanged (comparable since 10-12).
- E1 bare = 0; E2 churn 24/11,545 = 0.21%.
- End-of-run NAS re-verify: embeddings.bin / mood-index.bin shas unchanged from
  snapshot (`97036a07047c` / `3a64117c2c2b`) — brain untouched, no writer raced us.
- Foreground rule held (×44): every command ran to completion in this session.

## Open Jake asks (unchanged order)
1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask).
2. grd-15 trap reword (the standing v3 apply-blocker; PROPOSAL-grd15).
3. Fenced-JSON parser fix (PROPOSAL-grd16) — **9 flake nights, grd-005 now 3
   consecutive, both classes live-proven; recommend approval.**
4. tempo_family 0.453 (improving on its own via tempo-v3 catch-up).
5. grd-12 legacy-tag + Plunderphonics vocab re-export.

## Applied tonight
**Nothing.** No candidate was built (IDLE); no brain file was written.
