# Project Fluidity — Step 5: background work and caches (2026-12-03)

Before = main at `7e21c5bf` (Step 4b). After = this step. Evidence: the audit's brain-pull race
harness, the MacBook's own usage log on homemini (2026-11-27 → 12-03, a build from before Fluidity),
the rig (renderer), and unit tests for every new rule. What each app-data store is, and who may
delete what: `stores.md`.

## 1. One brain pull at a time (P4-1)

`brain-pull.ts` set its "busy" flag only after awaiting the NAS check, so every pull that started
during that check went ahead too. Now the pull is owned before anything is awaited
(`main/single-flight.ts`), and a caller that arrives during a pull waits for that pull.

| The real brain-pull module, slow fake NAS check (`brain-pull-race.txt`) | NAS checks | NAS file reads | errors |
|---|---|---|---|
| two pulls in one tick, before → after | 2 → 1 | 3 → 2 | 1 failed rename → 0 |
| a second pull 50 ms into the first | 2 → 1 | 4 → 2 | 0 → 0 |
| a third arriving as the second finishes | 3 past the guard → joins | 4 → 2 | 0 → 0 |

(2 reads = one pull's worth: two files, ~68 MB each on the real NAS.) The pull's state file is now
written with the one atomic writer (a unique staging name, removed on failure), not
`<file>.<pid>.tmp` shared by both pulls.

## 2. No more orphaned temp files (P4-2)

- **The analysis-queue writer** (the 14,282 files, 3.6 GB, cleaned on 2026-12-02) rolled its own
  staging + rename: a failed rename left the file behind, and two writes in one millisecond shared a
  name. It now uses `writeJsonAtomic` (unique, fsynced, removed on failure), one write at a time,
  with the changes made meanwhile folded into one more write of the newest queue (`latestWins`):
  a 6,000-song backfill no longer writes the file once per job.
- **A sweep after launch** (`main/temp-sweep.ts`; two minutes after launch, once, off the boot path)
  looks at the app's own staging files (`*.<pid>.<time>[.<random>].tmp`, `*.json.tmp`) in the app
  folder and `artwork/`. It removes one only when it is a day old AND holds nothing anyone could
  need: empty, superseded (its file exists and is at least as new), or a JSON file cut off
  mid-write. Anything else is kept and reported. It never looks at `library.json.partial.json` or
  `.new` (crash recovery reads those), a `.bak`, or artwork.
- **Backups are never cleaned** (Jake, 2026-12-03: "Exclude all library backups from automatic
  temporary-file cleanup, including incomplete backups. Report them separately."): the backups
  folder is not swept, and a backup's name (`library-…`, `metadata-overrides-…`, anything with
  "backup" in it) is never removed anywhere, whole, cut off or empty. Incomplete backups are listed
  on their own line in the log two minutes after launch (`[backups] incomplete backup kept …`,
  `findIncompleteBackups`).
- On this Mac today (`temp-sweep-dry-run.txt`, dry run, nothing deleted): 3 staging files removable
  (a superseded ui-state, two empty artwork-index files, 28 KB); 2 incomplete backups kept and
  reported (`library-20261128-172158-14875tracks-save.json.tmp`, 7.9 MB, cut off;
  `metadata-overrides-20261128-172159-15588entries-save.json.tmp`, empty).
- **The streamed-ALAC cache** left a decode cut off by a quit behind, outside its 2 GB cap's count:
  15 `.partial` files from 2026-11-08. Before its first decode the cache now removes `.partial`
  files over ten minutes old that no decode owns; a second ask for a song still joins its decode.

## 3. Idle polling and background work (P4-3)

**What runs while nobody touches the app** (`scenarios.txt`, `usage-log-findings.txt`):
- The renderer, 5 idle minutes on Home: 247 calls to main (49 a minute), no long task, no long
  frame, memory flat (30 → 26 MB). 240 of them are two polls, every 2.5 s: is an iPod plugged in,
  is there an audio CD.
- The main process: of 140 "loop held" events on the MacBook in two days, 3 were work (199–257 ms);
  137 were the laptop asleep (no CPU). Its ~55 timers are mostly 5–30 minutes apart.

**Changed:**
- **The CD poll ran `drutil status`, a new process, on every ask**: ~24 a minute, ~35,000 a day, on
  a Mac with no optical drive (4.3 ms, 3.2 ms CPU each). An audio CD only counts once macOS mounts
  it, so the answer is now reused while `/Volumes` lists the same names (≤ 30 s); a disc put in or
  taken out changes the list and is seen on the next poll (`main/cd-poll.ts`, `cd-poll.test.ts`:
  24 asks with nothing changing → 2 drive asks). `cd-poll.txt`.
- **Album covers the internet doesn't have** (`main/artwork-misses.ts`): `fetch-album-art` failed
  135 times in a week ("No matching artwork found") and found 21. On workmini they came in bursts of
  exactly 16 per launch: the start-up sample takes the first 16 albums with no art, in library
  order, so every launch asked the same 16 again — a MusicBrainz lookup (one a second, shared with
  lookups a person is waiting on), a Cover Art Archive check and two Deezer searches each. An
  automatic miss is now remembered for 30 days (≤ 5,000, oldest first, a small disposable file in the
  app folder, not the synced artwork folder); "Get Album Artwork" in Get Info always asks the
  network; a cover found forgets its miss.

**Looked at, not changed (no evidence of a cost worth a change):**
- The iPod poll: its slow answers (89 in the log) are from before 2026-11-29's fix (shared looks, a
  budget), which the MacBook's build does not have yet.
- `top1000:ties`: ~100 asks a day, every 10 minutes and on window focus; only 6% within a minute of
  the one before. Its p95 of 5 s is homemini's answer time, in the background.
- `yir:get` once a minute, the 30 s auto-index, the 2-minute NAS state backup: cheap when idle.

## 4. The deferred artwork and cache findings, reassessed

Artwork prefetch priority (F09/F10/F14), start-up ordering and predictive warming stay deferred:
since Steps 2–4b, page waits are short (the rig's timing route: every page paints 100–260 ms after
the click from 15k to 50k, Back 13–48 ms), and real artwork asks are few (all three Macs, a week: 446 cover lookups, p50
1 ms; 22 slow artist photos; the Artists screen p50 135 ms). Every cache is bounded or deliberately
unbounded and labelled (`stores.md`). The one wasteful repeat found (the 16 missing covers) is fixed
above. No new cache architecture.

## 5. The Artists page while it fills (the check Jake asked for) — and a Step 4b miss fixed

`scenarios/artists-fill.mjs`, at 50k (where drawing takes longest) and 15k, each case started the
moment the page appears (`artists-fill.txt`):

| | Step 4b (main) | Step 5 |
|---|---|---|
| a fast flick (~12,000 px in ~0.3 s, and back): a stand-in ever in view | never | never |
| — worst frame gap (50k) | 50 ms | 42–50 ms |
| Tab ×40 from the first card | in order, none skipped | in order, none skipped |
| the A–Z rail, M then T then B, 150 ms apart | each letter, real cards | each letter, real cards |
| **End** during the drawing (50k) | **~850 px short of the bottom** | the bottom |
| **End** 4 s later, all drawn (50k) | **~2,000 px short** | the bottom (3 of 3 runs) |
| **Home** after End (15k) | **96 px below the top** | the top |

Step 4b drew cards off screen without ever laying them out, so those sections kept their stand-ins'
heights until they came into view; End and Home aimed at a page that grew as the scroll reached it.
Fixed two ways (`views/ArtistsView.tsx`):
- **every section is laid out once while the page is idle**, one a frame, paused while it scrolls
  or is put away (`.ag-sec--measure`, `artists-grid.css`). The page's height is then its real
  height (177,460 px at 50k, as in the Step 4 build, which drew everything at once). Cost: at 50k one
  idle frame of up to 77 ms (a big section) in the seconds after opening, nobody interacting
  (`layout-pass-trace-50k.txt`); the opening frame is unchanged;
- **End / ⌘↓ and Home / ⌘↑** follow the page's end for 2.5 s after the key if it moves.

## Nothing else moved

- Opening pages unchanged (`open-times.md`): Artists 83 / 118 / 179 ms longest frame at 15k / 30k /
  50k (Step 4b 83 / 123 / 180); Albums unchanged.
- Timing route unchanged within noise, no frame over 200 ms (`timing-route-step5-vs-step4b.md`).
- Every primary page pixel-identical; five artists after a full layout pass identical to the Step 4
  build within noise (`pixels.md`).
- Step 4b's checks (return, relaunch, A–Z, jump, ⌘F; the click after a scroll), nav identity, scroll
  restore, the jewel case (motion, clicks), the iPod wrong-target case, quit flush, sustained edits:
  all pass (`scenarios.txt`).
- **Mobile, sync, playback**: no backend (homemini) code changed. What the desktop shares with them
  is unchanged in shape: library.json, the artwork folder (the new miss file is outside it),
  embeddings (pulled, never pushed; the same adoptions in the race harness), the analysis queue
  (same JSON). Playback's only touch is the streamed-ALAC cache's one-time clean-up before its first
  decode, which never removes a decode under way (tests).

## Tests

New: `single-flight.test.ts` (9), `temp-sweep.test.ts` (11), `cd-poll.test.ts` (7),
`artwork-misses.test.ts` (5), `stream-alac-cache.test.ts` +2, and the backup path's regression gap
closed in `backup.test.ts` (+4): a backup cut off mid-write is not listed, cannot be restored, never
stops the next backup, is never removed or counted by rotation (library and overrides), and the
launch clean-up never removes it at any age and reports it. Removing the backup exclusion fails 2. Mutation-checked: dropping the
single-flight guard fails 3; ignoring `/Volumes` fails 2; removing a whole staged file fails 2; never
expiring a miss fails 1. (Dropping the ALAC sweep's "not a decode under way" check fails none: the
sweep runs before any decode writes, and the ten-minute rule already covers it — kept as a second
guard.) 83 tests across the files that read the changed code pass; both typechecks clean.
