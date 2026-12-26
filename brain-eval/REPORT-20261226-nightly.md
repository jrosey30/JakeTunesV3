# Nightly brain-eval — 2026-12-26 (homemini, 03:05 ET)

**Outcome (b): 71st IDLE night — baselines only, nothing applied, brain untouched
by this job.** Queue empty in both lanes (15th straight empty-queue night).
End-of-run: all 7 NAS state shas byte-identical pre→post (embeddings.bin
e6296e2f58f8…, mood-index.bin 752fa2c7b7a8…, library a0871823…, descriptors
a53b2486…, metadata-overrides a2d5c1ba…, artist-members 0c56ed6a…, lyrics
287172c3…).

**HEADLINE EVENT: the trainer CRASHED at its final apply** (first strike since the
EBADF night, a NEW variant), and separately the **displacement-cluster watch
DE-ESCALATES on its pre-registered criterion** (tempo_family 0.450 ≥ 0.445 with
named-culprit round-trips).

## Trainer FATAL — EBUSY at the embeddings rename (needs Jake's eyes)

- Trainer ran 23:40–23:51 ET and completed every early phase: overrides applied
  15,675 / 71 stale; artist members 712 groups / 7,028 tracks; **mood-index prune
  4 orphans (15,674 → 15,670, undo at `mood-index.bin.prune.bak`)**; taxonomy
  merged 15,286/15,746; tempo catch-up 1; mood tempo-catchup 1; meaning catch-up
  45; purity gate ok (0.8355 vs 0.8355, regression 0.0000 — note: the stored
  level moved 0.8659 → 0.8355 on an unobserved basis between runs, same
  note-only class as 12-23/12-24).
- Then the nightly enrich pass (**76 tracks** — the +72 import wave + 4 older)
  finished its work and **died at 23:51:14 ET on the atomic apply**:
  `FATAL crash: EBUSY: resource busy or locked, rename
  '…/embeddings.bin.train.tmp' -> '…/embeddings.bin'`.
- **The canonical brain is INTACT, not torn** — a failed rename leaves the
  original whole. embeddings.bin (mtime 23:43 = the last successful write, the
  meaning catch-up) carries 15,903 vectors; it is merely MISSING the 76 new
  enrichments. The mood index (written after the emb rename in the trainer's
  sequence) is also missing its +76. Absent vectors can't pollute top-k —
  latency, not quality (the 10-11/10-13 precedent).
- **Left on the NAS for forensics:** `embeddings.bin.train.tmp` (98,238,904 B,
  header count **15,979 = exactly 15,903 + 76**, i.e. a COMPLETE tmp) and
  `embeddings.bin.bak` (97,771,656 B = the pre-state backup). This job did NOT
  complete the rename: that is the trainer's apply, not a gated experiment, and
  the standing rule bans writing the live brain while the app is active —
  **JakeTunes.app was/is RUNNING on homemini** (pid 15357), which is also the
  prime suspect for the SMB lock behind the EBUSY (a `mini-nas-pull.sh` rsync
  was running too, but it touches the music files, not the state dir).
- **Self-heal expected:** PR #105's 14-day window retakes every recent add, so
  tomorrow's trainer re-enriches the 76 (Gemma cost re-paid) — IF the lock is
  gone. If the app stays up at 23:40, the same EBUSY may recur.
- **Jake-ask escalation:** the "trainer EBADF fd-handling" item gains a second
  strike and a second failure mode — EBUSY at the rename (apply step), suspected
  SMB lock from the running desktop app on the dev host. Worth one fix covering
  both: retry-with-backoff around the rename + don't hold the night's work
  hostage to one rename (write-then-retry or copy-fallback), and/or quit/pause
  the app's NAS mirror during the trainer window.

## Pipeline / writers

- **IMPORT NIGHT: library 15,674 → 15,746 (+72)**, library.json mtime 12-25
  22:17 (harness id 7314e674fce5). All 72 import tags resolve — no ruler-stale
  flag.
- **The lagging bpm sync LANDED:** library.json bpm-less count fell **350 → 260**
  (−90, despite +72 unanalysed new imports) — last night's "analysis store leads
  library.json" caveat resolved exactly as predicted; tempo predicates grew
  (tempo-01 n_exp 86→92, tempo-02 420→429, …, 43 denominator-only shifts).
- Live brain measured: emb sha256 e6296e2f58f8… 15,903 vec (brain_id
  a9ebc4dbb240) / mood 752fa2c7b7a8… 15,670 vec (mood_id e73825bbf6fa);
  mtimes 23:40–23:43, stable ~3.4 h before measurement. Snapshot
  /tmp/brain-snap-20261226 sha-verified before + after the copy; NAS re-verified
  end-of-run.
- **Vector-level diff vs 12-25:** emb 0 added / 0 removed / **42 changed** (the
  meaning-45 + tempo-1 cohort, minus overlap), **all cos(old,new) ≥ 0.9998** —
  jitter/minor-tag scale, NO doctrine violation (nothing leaked into the plain
  main text). mood: removed = exactly the 4 logged prune ids [8120, 13497,
  14967, 15290], **none present in tonight's library — prune ate no live
  tracks**; changed = exactly [17172] = the tempo catch-up. Ledger and bytes
  agree perfectly.

## v1 (B1-20261226)

**0.810 / 1.000 / 0.905** — dead on the normals, routes 8 mood / 7 main.
- **grd-005 RECOVERED 1** (no flake; tally stays 17, now 12 of last 29). The
  fenced-JSON parser proposal remains recommended.
- **ret-012 ROUND-TRIPPED 0.85 → 0.90** — confirms last night's diagnosis
  (downstream near-tie/qvec jitter, transient). No watch ever opened; closed as
  predicted.
- **ret-007 watch HELD 0.84 a 10th consecutive night** (stays ARMED,
  round-trip-only registration).
- main-src CHANGED again fcf674fcac8f → **14505fdab9c5**, routes identical on
  BOTH rulers = routing unaffected (benign main churn continues).

## v3 (B3-20261226)

**Headline 0.796 (0.7962, +0.0041)**, grounding 0.950 (= grd-15 trap only, the
standing apply-blocker), bridge primary, routes identical 29/94/1/30. eval_set
c2d5e57c / vocab 3c6d2e22 unchanged; qvecs frozen; no stale flag.

**4 movers of 174 — ALL mood-routed tempo_family, ALL UP:**

| probe | 12-25 | 12-26 | vs pre-cluster (12-22) |
|---|---|---|---|
| v3-tempo-01 | 0.88 | **0.96** | ABOVE (was 0.96 → full round-trip) |
| v3-tempo-02 | 0.60 | **0.84** | ABOVE (was 0.72) |
| v3-tempo-10 | 0.12 | **0.16** | partial (was 0.20) |
| v3-tempo-16 | 0.08 | **0.12** | above its long resting 0.08 |

**DISPLACEMENT-CLUSTER WATCH CLOSES (de-escalate criterion met):** tempo_family
**0.425 → 0.450 ≥ 0.445**, driven by the predicted mechanism — the bpm backlog
drained into library.json, measured-bpm tracks entered the predicates, and the
bpm-less displacers moved off the pure-tempo queries. tempo-01 and tempo-02
round-tripped ABOVE their pre-drop values. Members resting below pre-cluster
levels (umb-05 0.40 vs 0.48, tempo-06 0.16 vs 0.20, tempo-13 0.12 vs 0.16,
tempo-10 0.16 vs 0.20) are now RESTING VALUES — any further drop is a NEW
event, not this watch. Groups: artist 0.963 / umbrella 0.922 / leaf 0.847 /
family_decade 0.875 / **tempo_family 0.450** / vibe 0.720. All other sentinels
bit-exact (leaf-38 0.44 a 20th night, leaf-02 at its post-round-trip resting
0.36, etc.).

**Jake-ask 5 (tempo_family resting gap ~0.448): tonight 0.450 — the gap is
CLOSED at the current library.** The round-trip series proved the whole recovery
path (analysis → catch-up re-embed → library sync → score). Recommend closing
the ask or re-pricing it as "tempo_family ceiling" work (E7/E10 remain the
queued jake-lane vehicles).

## Queue

`pick_experiment.py pick` → **IDLE** (ledger 03:10:05): E1 bare=0, E2 churn
26/11,544 = 0.23% (< 1%). 15th straight empty-queue night. Auto lane stays
empty until churn/backlog returns; jake lane = E7 (55) + E10 (70) await Jake.

## Jake asks (ordered)

1. **gemma4 promotion pricing item — STILL NOT QUEUED** (top ask, unchanged).
2. grd-15 trap reword (the standing grounding apply-blocker; 0.950 again tonight).
3. Fenced-JSON parser (tally 17, 12-of-29 — clean tonight; recommend approval).
4. **Trainer fd/apply hardening — ESCALATED: second strike, new EBUSY-at-rename
   variant tonight; 76-track enrich lost (self-heals via PR #105 IF the lock
   clears); suspected SMB lock = JakeTunes.app running on homemini; complete
   .train.tmp (15,979 vec) + .bak left on NAS.** See the headline section.
5. tempo_family resting gap — **tonight 0.450, gap closed; recommend
   close/re-price** (see v3 section).
6. grd-12 legacy-tag + Plunderphonics re-export (unchanged).

## Housekeeping

Snaps kept: /tmp/brain-snap-20261225 + 20261226 (20261224 pruned). Worktree
/tmp/wt-brain-eval-20261226 from brain-eval @ 35980b52, removed after commit.
Foreground rule held ×71. Keys probed implicitly by the full runs (both rulers
completed with live LLM grounding).
