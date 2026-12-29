# Nightly brain exercise — 2026-12-29 (homemini, 03:05 ET)

**Outcome (b): 74th IDLE night — baselines only, NOTHING applied, brain untouched by this job.**
Queue empty both lanes (18th straight night); pick = IDLE (ledger 03:09:04; E1 bare=0,
E2 churn 26/11,544 = 0.23%).

## HEADLINE — trainer FATAL crash: `embeddings.bin: bad magic` at the meaning-catchup
## verify-read; restore WORKED, brain verified byte-identical to the 12-28 good state

- Log (23:40–23:41 ET): overrides 15,685 (71 stale-skipped) → taxonomy 15,746/15,756 →
  **meaning catch-up: 3 tracks** deriving + re-embedding → 23:40:40 `meaning catch-up VERIFY
  FAILED — embeddings.bin: bad magic — restoring backup` → 23:40:58 `FATAL crash:
  embeddings.bin: bad magic`. The run died there: no tempo line, no nightly enrich, no
  mood write, no purity line.
- Exact mechanism (brain-trainer.mjs:860–872): `copyFileSync(EMB → .bak)` (23:40, matches
  `.bak` mtime) → `writeEmb` tmp+rename **succeeded** (no `.train.tmp` left on the NAS) →
  the verify `readEmb` of the just-renamed file came back **without the `EMBD` magic** →
  restore `.bak → live` (23:41) → rethrow → outer FATAL. The descriptor write sits AFTER
  the verify, so `brain-descriptors.json` was untouched (mtime still Dec 27) and the 3
  meaning tracks stay pending — the trainer retries them automatically next night.
- **Restore independently verified by this job**: live `embeddings.bin` sha256 `8995f8be…`
  = `.bak` = the 12-28 recorded good sha, header-valid (EMBD v1, dim 1536, count 15,989),
  shas stable across two read passes ~3.4h after the crash. Nothing is corrupt NOW.
- Classification: the 08-25 flaky-SMB-read class (readFileSync over SMB handing back wrong
  bytes with no error) hitting the VERIFY read — the guard did its job (fail fatal, restore,
  never trust the read), but one flaky read cost the whole trainer night.
- **Jake-ask 4 (trainer apply hardening) THIRD STRIKE, third distinct variant**: EBADF reads
  (Sep–Oct) → EBUSY-at-rename (12-26) → bad-magic-at-verify-read (12-29). Recommend
  promoting it to the top of the ask list; the cheapest fix for THIS variant is a bounded
  re-read retry at the verify step (e.g. 2 retries, 5s apart, before declaring failure +
  restoring) — it keeps the 08-25 doctrine (never tolerate a short/garbled read) while not
  losing a night to one transient. Restore-path note: the restore `copyFileSync` itself is
  never re-verified; tonight it happened to land clean.

## Baselines (snapshot /tmp/brain-snap-20261229, 7 files sha-verified before+after copy;
## sha-identical night → cheap-night protocol, 10-08)

- Live emb sha256 `8995f8be…` 15,989 vec (brain_id `260a1ef3ed78`) / mood `df22282c…`
  15,756 vec (mood_id `9c5e7eab515d`) / library sha256 `93ae4358…` — **ALL byte-identical
  to the 12-28 measured state** (the crash rolled tonight's work back), mtimes 23:40–23:41,
  stable ~3.4h pre-measure. metadata-overrides refreshed by the laptop 01:08 ET (read-only
  to this job; E2-relevant churn unchanged at 26/11,544) and lyrics.json advanced 12-28
  04:52 — both proven retrieval-inert tonight (see determinism line).
- **Cheap-night protocol applied** (brain shas identical to the last measured rows): both
  rulers run `--no-llm`; grounding carried by the A/A rule — **no LLM spend on forced
  results**. grd-005 flake tally UNCHANGED at 19, 14-of-31 (not re-run = no new data point).
- **v1: retrieval 0.813 — 15/15 per-probe BIT-IDENTICAL to B1-20261228** (fresh query
  embeds across the 24h gap still land below tie-break threshold; strengthens the 09-25 +
  10-08 calibration). Grounding/overall carried: 0.900 / 0.856. **ret-007 watch HELD 0.84 a
  13th night (stays ARMED).** Routes 8 mood / 7 main; main-src `791364ca2db2` unchanged.
- **v3: 0.7947 — 154/154 per-probe BIT-IDENTICAL to B3-20261228** (frozen qvecs + identical
  brain = forced, and it held exactly). Groups artist 0.963 / umbrella 0.922 / leaf 0.8432 /
  fdec 0.875 / tempo_family 0.445 / vibe 0.720; grounding carried 0.950 = grd-15 trap only;
  routes identical 29/94/1/30; bridge primary, no error; no stale flag; 0 denom shifts.
- All sentinels bit-exact by identity: leaf-38 at its new 0.52 resting, House pair leaf-02
  0.24 / leaf-12 0.52 (Moodymann re-tag still pending, Jake-ask 7), tempo-08 0.60,
  leaf-13 0.84, leaf-37 0.92, leaf-43 0.88.
- Dual-ruler determinism on an unchanged brain **held perfectly** — the harness is healthy.

## Pick + queue

- PICK = IDLE (E1 bare_backlog 0; E2 genre_tag_churn 26/11,544 = 0.23% < 1%). Auto + Jake
  lanes both empty — 18th straight empty-queue night.
- **gemma4 promotion pricing item STILL NOT QUEUED (standing TOP ask).**

## Applied tonight

Nothing. All 7 NAS state-file shas verified byte-identical pre→post
(embeddings.bin, mood-index.bin, brain-descriptors.json, library.json,
artist-members.json, metadata-overrides.json, lyrics.json).

## Open Jake asks (standing order, with tonight's evidence)

1. gemma4 promotion pricing (STILL NOT QUEUED)
2. grd-15 reword (apply-blocker: baseline v3 grounding pinned at 0.950)
3. fenced-json grounding parser (grd-005 tally 19, 14-of-31; no new point tonight — not re-run)
4. **trainer apply hardening — THIRD STRIKE tonight (bad-magic at verify-read, full night
   lost, restore clean). Recommend moving this to #1/#2: bounded verify-read retry + verify
   the restore copy too.**
5. tempo_family gap closed 12-26 — close/re-price
6. grd-12 re-export
7. Moodymann taxonomy re-file (House watch pair holding at resting)

## Watch 12-30

- Trainer retry night: the 3 meaning tracks + any new adds re-attempt at 23:40. A SECOND
  bad-magic in a row = not a transient — escalate hard (suspect the mount, check the
  mount-keeper log, do not let a third night burn).
- Expect emb/mood shas to CHANGE tomorrow if the trainer lands its retry (3 meaning
  re-embeds = small changed-vector set, meaning class, likely stale-text snaps per 12-28's
  proven class).
- /tmp was cleared since 12-28 (prior snaps gone); tonight's snap `/tmp/brain-snap-20261229`
  kept as the new diff anchor.
