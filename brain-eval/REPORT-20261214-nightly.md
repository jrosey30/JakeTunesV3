# Nightly brain exercise — 2026-12-14 (homemini, 03:05 launchd)

**Outcome (b): 59th consecutive IDLE night — baselines only, nothing applied,
brain untouched.** Queue empty in both lanes; pick = IDLE (ledger
2026-12-14T03:07:45). No candidate was built, no gate was run, no index was
written.

## Pre-flight

- brain-trainer: the FIRST attempt (12-13 23:40 EST) **crashed FATAL "EBADF:
  bad file descriptor, close"** right after the artist-members step; the 02:42
  EST retry ran clean end-to-end, so the night is covered — but the crash is
  new and worth one log-line of Jake's attention (see asks). Clean run:
  mood-index prune −2 orphans (undo at mood-index.bin.prune.bak) + taxonomy
  merge 15,290/15,500 + tempo catch-up 16 (encoding v3) + meaning catch-up 20
  + nightly enrich **+190** (a big import landed) → **15,500/15,500 enriched**,
  embeddings.bin 15,729 vectors, mood-index 15,500 vectors; purity gate ok
  0.9029 vs 0.9029 (regression 0.0000) — note purity moved 0.9008→0.9029
  between nights, i.e. the import RAISED neighbour purity.
- Brain files stable 5.5 min at measurement (mtime 02:59:35, measured 03:05);
  the 2-minute stability bar held, margin thinner than usual because the +190
  night ran the trainer long (02:42–02:59).
- Snapshot `/tmp/brain-snap-20261214` sha-verified before AND after copy, NAS
  identical both reads: emb **f14fada7f7a4** (was f22678f5a753), mood
  **20f234d0061c** (was 8288109274), descriptors efe4f8c21d4b, library
  8db2da134b48 (15,500 enrichable; yesterday's +1 vectorless import is now
  enriched and vectored).
- Harness ids: brain_id 9d18310bc00a / mood_id ad459b6e7a70 / library_sha
  878240c4c05d.

## Pick

`pick_experiment.py pick` → **IDLE**. E1 ineligible (bare mood vectors = 0 —
even after +190, the trainer left no bare backlog), E2 ineligible (genre-tag
churn 26/11,545 = 0.23%, needs >1%). No other items in either lane.

## Baselines

**v1 (B1-20261214): retrieval 0.815 / grounding 1.000 / overall 0.908.**
The 16-night bit-identical retrieval streak ENDS for the right reason: the
brain itself changed (+190 enrichment), retrieval ticked UP 0.812→0.815
(ret-015 *enrich landed 0.90 on |expected|=2,895). Grounding printed CLEAN —
**no fenced-JSON flake tonight** (grd-001 and grd-005 both fine); tally stays
14, now 9 of last 17. Routes 8 mood / 7 main; **main_src CHANGED again
bb85d97d5478→7d11bb197472** with routes identical on both rulers = routing
unaffected (2nd main churn in 2 nights, same benign signature).

**v3 (B3-20261214): headline 0.797 (unchanged), grounding 0.950 = grd-15 trap
only** (the standing apply-blocker reword ask; cited 3 on the trap, same
shape). Groups: artist 0.963 / umbrella_family 0.927 / leaf 0.847 /
family_decade 0.875 / **tempo_family 0.453** / vibe 0.720. Routes identical
29/94/1/30; primary source bridge; **ruler NOT stale** despite the import
(the +190 tracks' tags all resolve in the vocab). qvec frozen.

**Movers 5/174, all leaf, net EXACTLY 0.00** (why the headline held at
0.797 to the 4th digit): leaf-12 0.52→0.72 ↑, leaf-33 0.68→0.52 ↓,
**leaf-02 0.44→0.36 ↓ (SENTINEL, see below)**, leaf-47 0.44→0.52 ↑,
leaf-18 1.00→0.96 ↓. Forensics: leaf-47 is denominator-driven (n_expected
41→50 — the import filled that leaf; main-index reading rose 0.36→0.56, the
retrieval genuinely kept up). The other four have UNCHANGED denominators and
score==score_mood → mood-vector churn from the 190 rewritten vectors, the
expected signature of an enrichment night.

**Sentinels:** tempo-16 **HELD 0.08** through a denominator change
(n_expected 258→262) — good sign after its first-ever move last night; watch
stays armed at 0.08, de-escalate if it holds again. leaf-34 held 0.52,
leaf-38 0.44 (8th night), tempo-12 0.12, tempo-11 0.04 (held through
n_expected 65→67), leaf-20 1.00, vibe-prod-006 0.96, leaf-21 0.96 — all
bit-exact. **NEW WATCH: leaf-02 0.44→0.36**, a sentinel dropping TWO slots
with no denominator change on a multi-writer night; one night = watch, not
alarm. Re-arm value 0.36; escalate if it drops again or fails to round-trip
within a few nights.

## End-of-run verification

All three brain NAS files byte-identical to the measured snapshot
(emb f14fada7f7a4 / mood 20f234d0061c / descriptors efe4f8c21d4b re-read
after the runs). library.json and metadata-overrides.json untouched since
Dec 13 12:36 (no mid-run mirror ticks tonight). Nothing I measured was
invalidated; nothing I wrote touched the NAS.

## Jake asks (one addition, order otherwise unchanged)

1. **gemma4 promotion pricing item — STILL NOT QUEUED (top ask).**
2. grd-15 trap reword (v3 grounding apply-blocker — blocked an apply again
   tonight in the counterfactual sense: any candidate would need 1.000).
3. Fenced-JSON parser, option (a) — tally 14, 9-of-17 (clean tonight),
   proven probe-agnostic. Recommend approval.
4. **NEW: brain-trainer FATAL EBADF crash on the 23:40 first attempt**
   (log 2026-12-14T04:40:07Z, right after artist-members). The 02:42 retry
   succeeded, so no data impact, but if it recurs the night could end with
   NO trainer run and a stale brain — worth a look at the fd handling around
   the overrides/members read path in scripts/brain-trainer.mjs.
5. tempo_family 0.453 plateau (query/predicate-side per 12-07 evidence).
6. grd-12 legacy-tag + Plunderphonics re-export.

## Housekeeping

- /tmp snaps kept: 20261213 + 20261214 (20261212 pruned).
- Worktree /tmp/wt-brain-eval-20261214 from brain-eval (d8b18f43), removed
  after commit; local brain-eval branch fast-forwarded.
- Foreground rule held ×59.
