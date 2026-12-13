# Nightly brain exercise — 2026-12-13 (homemini, 03:05 launchd)

**Outcome (b): 58th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue fully drained in both lanes; pick = IDLE (ledger
2026-12-13T03:07:40). No candidate was built, no gate was run, no index was
written.

## Pre-flight

- brain-trainer completed cleanly for the night (log 2026-12-13T04:40–04:43Z
  = 12-12 23:40–23:43 EST): tempo catch-up 1 + meaning catch-up 19 + nightly
  enrich +20 → **15,312/15,312 enriched**, embeddings.bin 15,539 vectors,
  mood-index 15,312 vectors; purity gate ok — level settled 0.9067→**0.9008**,
  regression 0.0000 (trainer-internal drift, third consecutive small settle,
  no action).
- Brain files stable ~3.4 h before measurement (emb/mood mtime 23:42/23:43).
- Snapshot `/tmp/brain-snap-20261213` (7 files), sha-verified. One benign
  wrinkle: `metadata-overrides.json` ticked mid-copy (laptop mirror refresh
  7d3807a142→ee86942ad5); re-probed 20 s later it had settled at ee86942ad5,
  which is exactly what the snapshot captured — snapshot internally
  consistent, both .bin files held stable throughout.
- Live shas at measurement: emb sha256 **f22678f5a753** (changed from 12-12
  abe77ff1bea5 via the trainer writes above), mood **82881092744503**
  (changed, 15,312 vec, complete == enriched), descriptors 47dfcfb10565,
  library c2e65c6f3453 (15,466 entries / 15,312 enrichable), overrides
  ee86942ad5, artist-members 0c56ed6a6404 (unchanged), lyrics 29cf3f11c922
  (unchanged).
- Harness ids: brain_id 72949a3f8d80 / mood_id 7789dceecbb7 / library_sha
  8758b8a04dd8.

## Pick

`pick_experiment.py pick` → **IDLE**. E1 ineligible (bare mood vectors = 0),
E2 ineligible (genre-tag churn 24/11,545 = 0.21%, needs >1%). No other items
in either lane.

## Baselines

**v1 (B1-20261213): retrieval 0.812 — per-probe BIT-IDENTICAL to 12-12, the
16th straight night.** Grounding printed **0.900 = fenced-JSON flake, tonight
on grd-001 for the FIRST time** (grd-005 clean): raw reply was a well-formed
object in a ```json fence citing Under the Bridge / Give It Away /
Californication — all three verified real in library.json by artist+title
during the run. **True grounding 1.000, true overall 0.906.** Flake tally 14
nights, 9 of last 16; the class is now proven probe-agnostic →
PROPOSAL-grd16-fenced-json-parse updated in this commit (strengthens option
(a); recommend approval). Routes 8 mood / 7 main; **main_src CHANGED
60a545c794af→bb85d97d5478** with routes identical on both rulers = routing
unaffected.

**v3 (B3-20261213): headline 0.797 (0.7974), grounding 0.950 = grd-15 trap
only** (the standing apply-blocker reword ask). Groups: artist 0.963 /
umbrella_family 0.927 / leaf 0.847 / family_decade 0.875 / **tempo_family
0.453** / vibe 0.720. Routes identical 29/94/1/30; primary source bridge;
eval_set c2d5e57c / vocab 3c6d2e22 unchanged; ruler fresh 34/15,465 = 0.22%;
qvec 348 cached / 0 fresh.

**Movers 5/174** on the 1-tempo/19-meaning/20-enrich multi-writer night, all
±1 slot: leaf-13 0.84→0.88 ↑, leaf-14 0.80→0.76 ↓, fdec-04 0.28→0.24 ↓,
leaf-34 0.48→0.52 ↑ (known oscillation, round-tripped back), **tempo-16
0.12→0.08 ↓ — a SENTINEL moved: first change after many bit-exact nights;
one slot on a multi-writer night = watch, not alarm (new watch value 0.08;
re-arm if it drops again or fails to round-trip).**

Sentinels 8 of 9 bit-exact: leaf-38 0.44 (7th night off escalate), leaf-02
0.44, tempo-12 0.12, tempo-11 0.04, leaf-20 1.00, vibe-prod-006 0.96 (12-12
watch value CONFIRMED holding), leaf-21 0.96; leaf-34 0.52 in-band.

## End-of-run verification

All brain-side NAS files byte-identical to the measured snapshot:
embeddings.bin, mood-index.bin, brain-descriptors.json, artist-members.json,
lyrics.json. Two benign mirror ticks during the run: library.json
c2e65c6f34→e0751ee8dd = **+1 imported track, 0 removed** (post-measurement,
vectorless until tomorrow's trainer — expected-set growth only) and
metadata-overrides.json ee86942ad5→905f36cd2b (laptop mirror churn). Nothing
I measured was invalidated; nothing I wrote touched the NAS.

## Jake asks (order unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (v3 grounding apply-blocker).
3. Fenced-JSON parser, option (a) — tally 14, 9-of-16, now proven
   probe-agnostic (hit grd-001 tonight). **Recommend approval.**
4. tempo_family 0.453 plateau (query/predicate-side per 12-07 evidence).
5. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping

- /tmp snaps kept: 20261212 + 20261213 (20261211 pruned).
- Worktree ~/jt-braineval-20261213 from origin/brain-eval (19a9328e),
  removed after commit; local brain-eval branch fast-forwarded.
- Foreground rule held ×58.
