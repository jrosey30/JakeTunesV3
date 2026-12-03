# Project Fluidity — Step 3: the library save off the main thread (2026-12-02)

Before = main at `cf70cdbc` (Step 2). After = this step. Main process: `tools/save-bench`
(Electron 30's runtime, 6 saves per size). Renderer: the rig's `library-save.mjs` (8 saves per
size). Fixtures: a COPY of the desktop's real library.json (14,934 songs, 15.5 MB), and the same
scaled to 30k / 50k songs (`tools/save-bench/make-fixtures.mjs`; never committed).

## What changed

- The renderer packs library.json's exact bytes in a Web Worker (`renderer/libraryPack.ts`,
  `workers/libraryPack.worker.ts`, the one text definition `common/library-file.ts`) and sends
  them; before, it sent the library as objects, copied across the preload bridge and the IPC.
- Main forwards the bytes, unread, to a worker thread (`main/library-save-worker*.ts`,
  `library-save-ops.ts`). `main/library-save.ts` is the old `saveLibraryImpl` + NAS mirror with
  the SAME steps in the SAME order and every decision and side effect still on main: saves locked,
  stale base, another writer newer on disk, shrink refusal, `.partial.json` + fsync, the
  self-write stamp before the rename, rename + fsync dir, verify by hash, heal, the NAS copy (two
  tries, breaker), tombstones and the id mark, the 30-minute backup snapshot, deleted audio (the
  unlink cap), the sync trigger. The file is byte for byte what it was.
- Saves still run one at a time in arrival order (one chain, also used by remove-dead-tracks).
  The NAS copy is now "latest wins": one at a time, and an older copy can never land after a newer one.
- The renderer keeps one save in flight; while it is, only the newest waiting save is kept (each is
  the whole library). Quit now asks the renderer for the save still in its 1 s debounce.
- The parsed-library cache in main is re-read lazily after a save (it was primed from the objects
  main no longer has); a read overtaken by a save is never kept (`state-cache.ts` generation).
- Both workers are let go after 30 s idle (the memory goes with them). If the main worker thread
  can't start, saves run the same ops on the main thread — correct, just slower.

## Main process, per save (median; `main-bench-*.txt`)

| Library | Main thread blocked | Longest stall | Stalls ≥ 20 ms | Save answered | With NAS copy | CPU (all threads) | Peak extra memory |
|---|---|---|---|---|---|---|---|
| 15k before | 273 ms | 129 ms | 5 | 268 ms | 340 ms | 384 ms | +40 MB |
| **15k after** | **0 ms** | **0** | **0** | 138 ms | 184 ms | 207 ms | +105 MB |
| 30k before | 547 ms | 248 ms | 5 | 503 ms | 658 ms | 744 ms | +477 MB |
| **30k after** | **0 ms** | **0** | **0** | 281 ms | 363 ms | 467 ms | +141 MB |
| 50k before | 900 ms | 433 ms | 5 | 853 ms | 1,082 ms | 1,211 ms | +351 MB |
| **50k after** | **4.5 ms** (worst run 25) | 4.5 | 0 | 486 ms | 630 ms | 708 ms | +368 MB |

Target: < 20 ms of main-process blocking per save at 15k — **0 ms** (no stall over 4 ms in any run).
"Blocked" counts every stretch the event loop could not turn for more than 4 ms: that is how long
an audio request, an IPC answer or a menu click would have had to wait.

Also measured (after):
- the first read of the parsed-library cache after a save (lazy, on main, only if something
  reads it): 30 ms at 15k, 59 ms at 30k, 107 ms at 50k. Playback's own lookups (`libraryOnDisk`)
  already re-read the file after every save before this step; that is unchanged.
- the fallback, a save sent as objects (if the renderer can't pack): 100 ms blocked at 15k.

## Renderer, per save (`renderer-save-step2-vs-step3.json`)

| Library | Long tasks > 50 ms per save | Longest | Worst frame | Peak extra memory |
|---|---|---|---|---|
| 15k before | 8 of 8 saves | 146 ms | 134 ms | +20 MB |
| **15k after** | **0 of 8** | **—** | **35 ms** | +86 MB |
| 30k before | 8 of 8 (all > 200 ms) | 244 ms | 226 ms | +18 MB |
| 30k after | 8 of 8 (none > 200 ms) | 69 ms | 66 ms | +224 MB |
| 50k before | 8 of 8 (all > 200 ms) | 510 ms | 467 ms | +95 MB |
| 50k after | 8 of 8 (none > 200 ms) | 103 ms | 92 ms | +296 MB |

Before, a save copied the whole library through the preload bridge and the IPC on the renderer's
main thread. After, it copies it once to the packing worker. That copy is what remains at 30k/50k
(66–103 ms); splitting it into small pieces would remove it (not done: not needed at today's
size, and it changes what a save snapshots — noted for later).

Memory: the peak is the worker holding the library, its text and its bytes for a moment.
After 35 s idle the renderer was at 194 MB (Step 2 build: 248 MB) — the worker is let go
(`renderer-memory-after-idle.txt`).

**A page change landing on a save** (clicks 980–1030 ms after a change), worst frame, median:
15k 258 → 250 ms (the Artists page's own frame, P2-1, dominates), 30k 508 → 325 ms,
50k 775 → 367 ms.

## Durability (tests: `src/main/__tests__/library-save.test.ts`, 23)

The real save, in temp folders, in-process and through a real worker thread:
- the file is byte for byte the old format; objects and bytes write the same file
- 25 rapid edits, none awaited: all land, in order, the file holds the last
- bytes, objects and remove-dead-tracks interleaved: arrival order kept
- shrink, saves locked, stale base, another writer newer on disk, bytes that aren't a library:
  refused, file untouched, nothing staged
- killed mid-write (torn partial): library.json whole; recovery discards the partial; next save lands
- killed after staging: recovery promotes the complete partial (the edit is in it)
- a landed file that doesn't match: healed by staged rename
- NAS away / failing / gone between tries: the save lands; latest-wins copies; never older after newer
- the worker thread dies mid-save: that save fails safely, the next starts a new thread
- a worker thread that can't start: saves run on the main thread; an idle thread is let go quietly
- the cache never keeps a read a save overtook; a failed overtaken read locks nothing

Quit (`quit-flush-*.txt`, rig): a change made 150 ms before quitting — before: not saved (it sat in
the debounce; 3 of 3), after: saved 58–68 ms after main asked (3 of 3). Unexpected termination
still loses at most the changes not yet saved (the 1 s debounce plus the save in progress); the
file itself is never torn.

## Nothing else moved

- Every primary page pixel-identical to Step 2 (`pixels-step3-vs-step2.md`); timing route
  unchanged at 15k/30k/50k (`timing-route-step3-vs-step2.md`); motion test pass; the jewel case,
  Steps 1–2's scenarios, all pass.
- 3,249 tests across the 148 affected files pass; both typechecks clean.

## Added: the mixtape relaunch scenario

`tools/renderer-rig/scenarios/nav-identity.mjs` now relaunches on a mixtape too:
Step 1 build "That tape isn't on the shelf anymore."; Step 2 build reopens on the tape
(`mixtape-relaunch-step1-vs-step2.txt`).
