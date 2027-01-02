# Nightly brain-eval — 2027-01-02 (homemini, 03:05 launchd)

**Outcome (b): 78th IDLE night — baselines only, NOTHING APPLIED, brain untouched by this job.**
NAS shas verified before snapshot, after snapshot, and after the full run:
`embeddings.bin` f112674e… / `mood-index.bin` 8ea34a82… byte-identical pre→post;
mtimes frozen at Jan 1 23:53 / 23:40 ET throughout. Three independent NAS sha
passes tonight were identical — reads were deterministic during this session.

## ⚠️ TRAINER FATAL — 4TH STRIKE (escalate hard)

The trainer's run tonight (23:40–23:52 ET) **crashed FATAL on its final write**:

```
read-back of embeddings.bin failed (embeddings.bin: the read-back is not the
bytes that were written (read 99677536 bytes, wrote 99677536)) — tries 2..5
VERIFY FAILED — restoring backup, NOT writing progress
FATAL crash: embeddings.bin: the read-back is not the bytes that were written
```

This is the **fourth write-path strike in ~9 nights** (EBADF → EBUSY →
bad-magic → tonight's read-back mismatch), and the first since the 01-01
clean +118 apply. Forensics, all grounded:

- **The write itself was well-formed.** Failed-write size 99,677,536 −
  current 99,025,848 = **651,688 bytes = exactly 106 × (4 + 1536×4)** — the
  106 new-track vectors the run was adding. Same byte COUNT read back, different
  bytes ⇒ **SMB read/write cache incoherence**, not a malformed writer.
- **The restore round-tripped cleanly**: current `embeddings.bin` sha256 ==
  `embeddings.bin.bak` (f112674e…), and tonight's eval ran sane on it.
- **The earlier verified writes of the same run SURVIVED** (tempo catch-up 28,
  meaning catch-up 36, mood tempo-catchup 28) — see the diff below. Only the
  final +106 enrichment write was rolled back; the trainer will retry it.
- **Mount-keeper log is silent** (nothing since 10-20; its wedge detection is
  still TCC-blind per the standing note) — no remount/churn event explains this.
- **What was lost:** one night of enrichment latency only (106 tracks stay
  vectorless until a clean retry). No data lost, no corruption on disk.

**RECOMMENDATION TO JAKE (escalation per the 01-01 watch): promote ask 4
(trainer apply hardening) to ask #1, ahead of gemma4 pricing, and consider
pausing the trainer's nightly NAS writes until it ships.** Four distinct
SMB-write-path failure variants in nine nights is a pattern, not noise. The
trainer's backup+verify machinery has contained every one of them so far —
but it is being asked to do so roughly weekly now. Options already filed in
PROPOSAL-nas-mount-resilience / the hardening ask: write locally + rsync-mv
to the NAS, or verify via a cache-busting re-open, or move the canonical
brain off SMB entirely.

## Precheck / vector diff vs the 01-01 anchor
- emb: **+0 / −0 / 31 changed**, every one cos ≈ 1.0000 (plain-main re-embed
  jitter) — the tempo-28 + meaning-36 cohorts (union, minus bit-identical
  re-embeds; ids 17334–17374 + 3 older meaning tracks). **Exactly the ledger,
  minus the rolled-back +106.** 16,107 vectors unchanged in count.
- mood: **+0 / −0 / 28 changed**, cos 0.78–0.84 = real tempo lines landing on
  exactly the 28 tempo-catchup ids (17352–17369 range). 15,874 vectors.
- library.json 15,994 (f1276d44ce05): +130 gross adds / −13 deletions since
  01-01's 15,877. The **13 new orphans in BOTH indexes are those deletions**
  awaiting the trainer's prune (emb orphans 233→246, mood orphans 0→13 — same
  13 ids, benign, NOT a clobber; watch them prune). Missing-from-both = 133 =
  the rolled-back 106 + the 27 adds that landed after the trainer. bpm-less
  raw 246→**220** (laptop bpm landing).

## Baselines (brain changed → full dual run, no cheap-night)
- **v1: 0.813 / 1.000 / 0.906** — retrieval **15/15 per-probe BIT-IDENTICAL**
  to 01-01. **grd-005 recovered (0→1)** from last night's fenced-JSON flake;
  **grd-009 clean** — tally only, per the standing alternating-probe ruling.
  ret-007 watch held **0.84 a 17th night** (ARMED). Routes 8 mood / 7 main;
  main-src d7ca098ba5b5→**866ad890ab90** with routes identical on both
  rulers = routing unaffected.
- **v3: headline 0.7948** (was 0.7954), grounding **0.950** = grd-15 trap only
  (standing apply-blocker, ask 2). **Movers: exactly 1 of 174** —
  v3-vibe-ret-013 0.90→0.867 (−1 slot of 30, the 28 changed mood vectors
  shuffling one top-30; ret-013's historic band is 0.80–0.93, in-band).
  Groups: artist 0.963 / umbrella 0.922 / leaf 0.843 / fdec 0.876 /
  tempo_family 0.448 / vibe 0.717. Sentinels bit-exact (leaf-38 0.52; House
  pair leaf-02 0.24 / leaf-12 0.52 — Moodymann re-file pending, ask 7).
  Routes 29/94/1/30; **bridge primary, no error**; eval_set c2d5e57c / vocab
  3c6d2e22 unchanged; no stale flag.
- ids: brain_id **3b83d65ac0db** (16,107 vec), mood_id **d197432142ff**
  (15,874 vec), library_sha f1276d44ce05 (15,994 tracks).

## Queue
`pick_experiment.py pick` → **IDLE** (78th straight): E1 bare mood vectors =
0; E2 genre-tag churn 26/11,534 = 0.23% (< 1%). Nothing run, nothing applied.
Had anything been eligible tonight it would NOT have been applied anyway —
no apply on a night the NAS write path failed byte-verification (guardrail 7).

## Jake asks (REORDERED tonight)
1. **Trainer apply hardening — PROMOTED to #1 by the 4th strike** (was 4).
   Recommend pausing nightly trainer NAS writes until it ships.
2. gemma4 promotion pricing (was TOP; still not queued).
3. grd-15 reword (apply-blocker — grounding 0.950 again tonight).
4. fenced-json parser (grd-005 recovered tonight; class tally stands).
5. tempo_family close/re-price. 6. grd-12 re-export. 7. Moodymann re-file.

## Watch 01-03
- Trainer retries the 106 (now ~133) enrichments. A clean verify = strike
  contained again (expect +~133/−13-prune/small diffs in both indexes). **A
  fifth fatal = recommend DISABLING the nightly write until hardened** — at
  that point containment is luck, not margin.
- The 13 deletion-orphans should be pruned by the trainer; if they persist
  two nights, check the prune path.
- ret-013 should recover into band as the new adds enrich; movement beyond
  the 0.80–0.93 band = NEW.

/tmp: brain-snap-20270102 = the new diff anchor (20270101 kept one more
night; 20261231 pruned tonight). Foreground rule held ×78.
