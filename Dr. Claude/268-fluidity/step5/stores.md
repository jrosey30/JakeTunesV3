# What the desktop app keeps on disk, labelled (Project Fluidity Step 5, P4-4)

Rocksurgence: AUTHORITATIVE, owned by the private Google Drive feed; one dated
JSON per Friday, pulled download-only by Synology Cloud Sync into the NAS's
JakeShared/JakeTunes Rocksurgence. JakeTunes never writes or trims it there.
`rocksurgence/` here: DISPOSABLE mirror, each valid Friday copied once from the
NAS while it answers (main/rocksurgence-reader.ts mirrorRocksurgence); the shelf
reads only this copy. DISPOSABLE metadata: main/rocksurgence-shelf.ts, RAM only,
50 lookups FIFO, 30 minute reuse window including misses, cleared on exit.

homemini only, and only with its switch on (Brief 278, off by default): `taste-engine/intent/`, written by
`scripts/taste_intent.py`. `events.jsonl` and `recommended.jsonl` are AUTHORITATIVE: why songs started, kept past
the usage log's 120 days, and the first day each song was put in front of him. The rest (`scores.json`, `report.*`,
`status.json`, `in/`) is DISPOSABLE, built again each night.

The MacBook's `~/Library/Application Support/JakeTunes`, 2026-12-03 (321 entries). Every store is
one of three kinds:

- **AUTHORITATIVE**: the only copy, or the copy others follow. Never deleted or trimmed automatically.
- **COSTLY-DERIVED**: can be rebuilt, but at real cost (hours of conversion, a re-sync, re-asking the
  internet). Kept within a cap that a person set, or never trimmed (Jake's rule for the convert cache).
- **DISPOSABLE**: scratch, staging, or a cache that is cheap to refill. May be cleared by rule.

| Store | Size | Kind | Owner | Bound | Step 5 |
|---|---:|---|---|---|---|
| `sync-convert-cache/` | 35,954 MB | COSTLY-DERIVED | `sync-convert-cache.ts`, `ipc/sync-cache-ipc.ts` | a cap Jake sets (off by default); never trimmed automatically (2026-11-20: the punkPod re-converted 1,190 songs) | untouched |
| `play-cache/` | 20,452 MB | COSTLY-DERIVED | `play-cache.ts` | 20 GiB LRU; unclaimed entries pruned behind a brake, only while quiet | untouched |
| `stream-spool/` | 6,252 MB | DISPOSABLE | `stream-spool.ts` | 6 GB LRU (30 GB on a thin link, pinned keys kept) | untouched |
| `artwork/` | 2,596 MB | AUTHORITATIVE | `artwork-engine.ts`; mirrored to homemini (the phone's covers) | none (covers are kept) | leftover staging files cleared (below) |
| `stream-alac-cache/` | 2,088 MB | DISPOSABLE | `stream-alac-cache.ts` | 2 GB LRU over finished copies | half-written decodes cleared (below) |
| `ipod-db-backups/` | 857 MB | AUTHORITATIVE | iPod sync backups | none | untouched |
| `backups/` | 596 MB | AUTHORITATIVE | `backup.ts` / `backup-core.ts` | the backup schedule's own | never swept; incomplete backups (`*.json.tmp`) reported at launch and kept |
| `artist-images/` | 341 MB | COSTLY-DERIVED | `artist-photo.ts` (photos confirmed against Jake's albums) | none; a few MB a month | untouched |
| `embeddings.bin`, `mood-index.bin` (+ `.bak`) | 89 + 88 MB (+ 210 MB) | COSTLY-DERIVED (homemini trains; this Mac adopts) | `brain-pull.ts` | one copy + backups | pulled once per change, never twice (P4-1) |
| `library.json` (+ dated `.bak` copies) | 15 MB (+ ~60 MB) | AUTHORITATIVE | `library-save.ts` | — | untouched |
| `audio-analysis-queue.json` | small | AUTHORITATIVE (work to do) | `index.ts` | — | written atomically, coalesced (P4-2) |
| `artwork-misses.json` | new, ≤ 5,000 entries | DISPOSABLE | `artwork-misses.ts` | 5,000, oldest first; 30 days each | new (below) |
| `artist-extras.json` | new, one row per artist (~1 MB at 2,400 artists) | COSTLY-DERIVED (homemini's answer; this Mac adopts) | `artist-extras-client.ts` | the library's artists: one not asked for is dropped after a whole good sync | new (Brief 275): written atomically, only when an answer changed |
| `cover-colours.json` | new, ≤ 30,000 entries (~0.6 MB) | DISPOSABLE (measured again from the cover) | `cover-colours.ts` | 30,000, oldest learned first | new (Brief 275): written atomically, coalesced |
| `Cache/`, `Partitions/`, `Code` | 202 + 609 + 61 MB | DISPOSABLE (Chromium's own) | Electron | Chromium's own limits | untouched |
| staging files `*.<pid>.<time>.tmp`, `*.json.tmp` (not backups) | 28 KB on this Mac | DISPOSABLE when superseded, empty or cut off | the atomic writers | — | cleared a day later, by rule (P4-2), in the app folder and `artwork/` only |

Never touched by anything in this step: `library.json.partial.json` and `library.json.new` (crash
recovery reads them), any `.bak`, any backup (whole, cut off or empty: Jake, 2026-12-03), the
convert cache, artwork itself.
