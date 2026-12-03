# Project Fluidity — consolidated report and execution plan

Desktop app (JakeTunesV3), code at origin/main `a47e18b4` (2026-12-02). The audit changed no
production code; Steps 0–1 since have (Status below). The audit's raw evidence (scripts, outputs)
was in `work/` beside this file and is kept, uncommitted, in `~/concert-repair/fluidity-2026-12-02/audit-work/`
on the MacBook. Every claim below says how it was established:

- **Measured**: Jake's real usage logs (19 days, 2026-11-14 to 12-02, all three Macs) or a benchmark.
- **Reproduced**: shown happening by a script or by the test rig.
- **Read**: proven from the code. The exact failing sequence is stated, but it has not been run yet.

## Status — 2026-12-03: Steps 0–5 merged (#535–#542); Step 6 (standards and completion) is the last

- **Step 6** (closing): the engineering standards are in `CLAUDE.md` ("Engineering Standards —
  Project Fluidity"), and the completion report is `COMPLETION.md`: the original and the final
  build through the same rig on the same day, the defects fixed, the trade-offs, the backlog and
  the check on the three Macs (`verify/`). Desktop Fluidity ends here; what is left is the
  backlog, not another round.
- **Step 5** (#542, merged; background work and caches, P4-1–P4-4): one brain pull at a time (two at once read
  homemini's brain files twice; now once); orphaned temp files stopped at the source (the analysis
  queue's writer) and cleared by rule a day later (never anything recovery reads); the CD poll no
  longer starts a process every 2.5 s (24 a minute → 2); album covers the internet doesn't have are
  remembered for 30 days (every launch asked the same 16 again). Every store labelled
  (`step5/stores.md`). Also found and fixed: on Step 4b's Artists page End stopped up to 2,000 px
  short of the bottom at 50k; every section is now laid out once while idle. `step5/README.md`.
- **Step 4b** (#541, merged): Artists opens like Albums (longest frame 661 → 179 ms at 50k); a click
  after a scroll opens the artist. `step4b/README.md`.
- **Step 4** (#540, merged): pages come back where you left them without jumping; the jewel case
  never eats a click. `step4/README.md`.
- **Bounded save window** (#539, merged): with edits every 400 ms a save goes out within ~2.1 s
  (was 15.9 s at 15k). `step3/sustained-edits.txt`.
- **Step 3** (library save off the main thread, P1-1): main-process blocking per save at 15k
  273 ms → 0 ms (30k 547 → 0, 50k 900 → 4.5); the renderer's save freeze at 15k 146 ms → none over
  50 ms; a change made just before quitting is now saved. Same file, same guards, same order;
  23 durability tests. `step3/README.md`.
- **Step 2** (destination identity and intent): all seven reproductions fail on the Step 1 build
  and pass after; pixels, slides and the jewel case unchanged; timing unchanged. `step2/README.md`.
  The mixtape relaunch case was added in Step 3 (fails on Step 1, passes on Step 2).

### Steps 0 and 1 (merged)

- **Step 0.** The rig is permanent: `tools/renderer-rig/` (README, `npm run rig`, `rig:build`,
  `rig:fixtures`; `compare.mjs` for before/after timing, `pixel-diff.py` for pictures). Baselines
  are in `baselines/` (README there says exactly how they were taken).
- **Step 1.** P0-1, P0-2 and P0-3 fixed. Each was shown failing first, then passing:
  - P0-1 in the rig (`scenarios/ipod-playlist-wrong-target.mjs`): on the old build a rename typed
    on playlist A was saved onto B, and a Delete opened on B followed Back to A and deleted A. On
    the new build nothing is written to the wrong playlist; the field and dialog close on the switch.
  - P0-3: `stream-alac-cache-identity.test.ts` failed 2 of 4 on the old cache, passes 4 of 4.
  - P0-2: `ui-state-patch.test.ts` reproduces the lost write with the old load-spread-save, then
    shows concurrent patches all landing, unrelated keys and other entries of a nested map
    untouched, a damaged file salvaged, and a failed write leaving the file and no temp file.
- **Visual:** every primary page, pixel by pixel, is identical before and after (two runs of the
  old build are identical too, so the comparison has no noise). The route screens at 15k/30k/50k
  are identical except an overlay scrollbar caught mid-fade, which differs between two runs of
  the old build in the same place. Motion test: pass before and after.
- **Timing:** unchanged within noise at every size; no new long task or long frame anywhere.
- **One behaviour change you can see:** moving from one iPod playlist (or concert, mixtape, mix)
  to another now arrives as its own page, with the same 140 ms fade as going from one regular
  playlist to another. Before, the content swapped in place, which is what let the old page's
  open Rename… or Delete… act on the new one.
- **New findings from the baselines** (not fixed; P1-5 and P2-1 below).
- **Temp files (P4-2):** deleted with Jake's yes, after checking that the two processes that wrote
  them were gone, nothing had them open and the queue file itself was untouched: 14,282 files,
  3,636 MB, 3,610 MB freed. None have come back since.

## 1. What changed from the original picture

1. **Smart playlist latency is mostly already fixed.** The Nov 25 "one song list" release (V7,
   windowed rows) cut it sharply. Most of the old slowness grew with list size: the 5,640-row
   iPod list took p95 845 ms. Opening a smart playlist (click to first paint, p50 / p95):

   | Mac | Before V7 | V7 (current) |
   |---|---|---|
   | MacBook | 242 / 723 ms | 166 / 248 ms |
   | workmini | 299 / 856 ms | 164 / 290 ms |

   The test rig agrees: smart→smart commits in 57–116 ms at 15k tracks, with a 40 ms simulated
   click hold included. The real-log samples since V7 are small (15–18 opens per Mac). What remains
   is mostly tail latency: a click that lands while the app is saving the library (section 3, P1).
   (`work/wf1-smart-latency/telemetry/*.out`, `work/harness/results/try-baseline-15k/run.json`)
2. **The biggest single cause of stalls is the library save, not navigation code.**
   - **Overlap with stalls (MacBook, Measured):** `ipc.save-library` is running during 79% of
     renderer long-task windows (5.8× more than chance) and 30% of main-process hold windows.
   - **What one save costs (Measured):** the whole library goes over IPC on every change; the
     handler takes 221 ms at p50 and 824 ms at p99; there were 1,276 saves in 19 days on the
     MacBook, in bursts (24% come less than 10 s after the previous one).
   - **Benchmarked in Electron 30:** with the NAS mirror, the main process is blocked 257 ms per
     save at 15k tracks (longest single block 149 ms) and 943 ms at 50k.

   (`work/telemetry/causes-*.out`, `work/state-cache/saves.txt`,
   `work/state-cache/out-save-electron30-*.txt`)
3. **Back/Forward is only about 3% of navigation.** About 19% of MacBook page changes are smart
   playlist → smart playlist, through sidebar clicks. Defects on the sidebar path matter far more
   than history defects.
4. **The independent review missed one confirmed defect: a second cache with the wrong-song bug**
   fixed today in the stream spool (P0-3).

## 2. Root causes (the few things that explain most symptoms)

| # | Root cause | Symptoms it explains |
|---|---|---|
| R1 | **No single page identity.** History, the React page key, the transition hook, scroll keys, diagnostics and relaunch each define "which page" differently. Concert, mixtape, iPod playlist and mix pages are not keyed by their subject. | wrong-target rename/delete (P0-1); stale content after a subject change; lost slides (P1-2); Back to the wrong mix; empty concert after relaunch |
| R2 | **Navigation intent is a global flag with a 500 ms timer**, taken during render. | wrong slide direction; Back sometimes replays the entrance and resets scroll; mislogged swipes |
| R3 | **Whole-file writes from several places.** The library is sent whole on every change, and ui-state is load→spread→save from four writers. | stalls during clicks (P1-1); settings and scroll positions silently lost (P0-2) |
| R4 | **Caches keyed by something that can be reused** (a track id) instead of what they hold. | wrong song played (spool: fixed today; ALAC cache: P0-3) |
| R5 | **No behavioural tests of the real renderer.** Navigation tests are pure functions or regexes over source text. | fixes regress unnoticed |

## 3. Verified findings, ranked (Jake's order: integrity → frequent nav → smart lists → animation → backend → protection)

### P0 — Data integrity

**P0-1 iPod playlist rename or delete can act on a different playlist.** (Read)
- **Why:** `views/IpodPlaylistView.tsx:59-61` keeps `renaming` / `confirmDelete` in local state,
  but the page key is the bare `'ipod-playlist'` (`keptView.ts:58-71`). Switching playlists
  (`IpodPlaylistsTree.tsx:174`, or Back/Forward via `NavigationContext.tsx:95`) therefore keeps
  that state, and `commitRename` / delete then act on the playlist now showing (`:49`, `:136-139`).
- **Sequence:** open playlist A → Rename… → type → click playlist B in the sidebar → the field is
  still open → Enter renames B.
- **Same class:** concert, mixtape and mix pages are not remounted on a subject change either.
- **Fix:** R1 (key these pages by subject). Also make rename and delete carry the id captured when
  the field or dialog opened, and refuse if it no longer matches.

**P0-2 Settings and remembered positions are silently overwritten.** (Reproduced)
- **Why:** four writers each load ui-state, spread it and save the whole file:
  `hooks/useScrollPersistence.ts:51-70`, `App.tsx:1415-1437` and `App.tsx:1440-1449`.
  `ui-state-ipc.ts` saves whatever snapshot it is given.
- **Effect:** lost scroll positions, column widths/order, the current page and sidebar width.
  Driving the real handler in Electron, a scroll position was lost in 15 of 18 trials when a page
  change saved while a scroll flush was pending. This is the same class as the 2026-08-07 incident
  where an iPod option vanished. (`work/ui-state/out/02-lost-update.txt`, `electron-e2e.txt`)
- **Fix:** one `patchUiState({ key: value })` IPC. Main merges per key inside its existing write
  queue and keeps atomic write and recovery as they are. The old full-save IPC stays for old
  callers.

**P0-3 The streamed-ALAC cache can play the wrong song after a track id is reused.** (Read)
- **Why:** `src/main/stream-alac-cache.ts:208-213` serves `${id}.flac` if it exists, with no
  identity check. This is the same bug fixed today in `stream-spool.ts` (#532).
- **Where:** Macs that stream ALAC from homemini (workmini).
- **Not affected:** `play-cache` is keyed by path + size + mtime (`play-cache.ts:121`).
- **Fix:** record the source identity next to the file, like the spool fix.

**P0-4 Some pages reopen without their subject.** (Read)
- **What happens:**
  - Relaunching on a concert page shows "This live album is no longer available."
  - Mixtape and mix pages reopen without their subject.
  - Back to a mix page shows the last mix opened.
- **Why:** relaunch saves only four subjects (`App.tsx:1420-1432`, `nav-history.ts:170-181`), and
  mixes have no identity anywhere (`utils/activeMix.ts`).
- **Fix:** R1. Save and restore the subject with the page.

### P1 — Frequently encountered

**P1-1 Clicks land on a busy app while the library saves.** (Measured)
- **Evidence:** as section 1 (79% of renderer long tasks overlap a save; 257 ms of main-process
  block per save at 15k). Renderer side, packaging the library for one save costs about 28 ms
  at 15k and 69 ms at 50k. Every play count, star, edit or sync landing triggers a save of the
  whole file (`App.tsx` `scheduleLibrarySave`).
- **Fix (no durability change):**
  - (a) Coalesce saves to at most one per few seconds while active, plus one flush when the app
    hides or quits.
  - (b) Move the stringify, the atomic write and the NAS mirror in `state-cache.ts` off the main
    thread (a worker), keeping tmp+rename and the safety locks exactly as they are.
- **Target:** main-process blocking per save under 20 ms at 15k.

**P1-2 The page slide silently disappears after moving between two pages of the same kind.** (Read)
- **Why:** `discHandoff.ts:195-231` only re-runs when the view name or album key changes. After
  playlist A → playlist B (or smart → smart, or artist → related artist) it still holds A's key.
  On the next change to another kind of page, `slides()` (`:177-179`) compares B's key with A's,
  gets false, and the page just appears.
- **How often:** smart → smart is 19% of real navigation, so the next page change after browsing
  playlists usually loses its slide. This is the main source of "sometimes it slides, sometimes
  not".
- **Fix:** track the full page key (R1). One line of logic plus a regression scenario.

**P1-3 An unrelated Back can reopen an old search.** (Read)
- **Why:** `NavigationContext.tsx:71-74` assumes the search click added a history entry. If the
  result was the page already showing, the next unrelated page inherits "Back → Search".
- **Fix:** store the search return on the history entry that the click created.

**P1-4 The page jumps after it appears.** (Measured)
- **Evidence:** 24% of Record Shop and Download arrivals first paint at the clamped position. The
  4-second loop then jumps them when content arrives (`useScrollPersistence.ts:126-149`).
- **Also (Read):** Page Down, Space or the arrow keys pressed with focus on the page do not cancel
  the loop, so it can pull you back after you scrolled.
- **Fix:** reserve the remembered height until content arrives, and treat any user scroll or key
  as ending restoration.

**P1-5 The Artists grid ignores a click for 150 ms after any scroll.** (Reproduced, 2026-12-02)
- **Why:** `styles/artists-grid.css:29` sets `.ag.is-scrolling .ag-card { pointer-events: none }`,
  and `useScrollingClass` keeps that class for 150 ms after the last scroll event (a scroll-speed
  measure from 2026-10-21).
- **Effect:** in the rig, a click after a real wheel scroll was ignored 6 of 6 times at 53–146 ms
  and opened the artist 4 of 4 times at 222–376 ms (`baselines/artists-scroll-click-probe.txt`).
  Flick, see the artist, click: nothing happens. Clicking to stop a trackpad glide does the same.
- **In scope (Jake, 2026-12-02):** root cause investigated after Steps 2–3, not patched
  before. The likely direction is to turn hover off while scrolling but never the click; it
  is decided only once the investigation says why the guard was needed.


**P2-1 Opening Artists holds one frame for 218 ms (15k), about 400 ms (30k), 600–717 ms (50k).**
(Measured, 2026-12-02 baselines) The Long Tasks API sees nothing: the time is style, layout and
paint, which only the long-animation-frame record shows. It grows with the number of artists.
In scope (Jake, 2026-12-02): its root cause is investigated after Steps 2–3 (re-measured first,
since Step 3 changes what runs alongside it), not patched before.

Since V7 the remaining cost is about a 130 ms commit plus late header content. No separate fix is
proposed: P1-1 removes the stall tail.

Re-measure after P1-1. If p95 is still above 250 ms, profile one open in the rig (the profiling
build exists) before changing anything. Slow IPC calls the page fires but does not wait on, so
their content pops in late:

| IPC call | MacBook p50 | workmini p50 |
|---|---|---|
| `ipc.top1000-name:get` | 4.7 s | 4.6 s |
| `ipc.ipod-playlists:get` | 7.8 s | 2.4 s |

### P3 — Animation consistency

- **P1-2** above is the dominant cause.
- **P3-1 Clicks during the jewel-case morph are swallowed.** (Read) On Electron 30 every press
  goes to `<html>` during a View Transition (`clickRescue.ts:4-7`). The page slide rescues those
  clicks; the disc handoff (`discHandoff.ts:137-160`) does not.
- **P3-2 Wrong slide direction, or a replayed entrance, on Back.** (Read) When a Back lands on a
  page with the same key, the history mark leaks for 500 ms into the next click (`navIntent.ts`).
  When a commit takes more than 500 ms the mark expires, so Back plays like a fresh arrival and
  deletes the saved scroll position (`useScrollPersistence.ts:108-111`). Fix: R2.
- **Intended and kept:** pages of the same kind fade rather than slide (`pageSlide.ts:41-52`);
  Reduce Motion means no motion.

### P4 — Backend and caches (only what the evidence supports)

**P4-1 Two brain pulls can run at once.** (Reproduced)
- **Effect:** three concurrent pulls all passed the guard. Each duplicate re-reads about 350 MB
  from the NAS and briefly adds about 370 MB of memory. The written files stayed valid.
  (`work/sync-net/f15/race.out`, `profile.out`)
- **Fix:** take ownership before the first `await` in `brain-pull.ts`.

**P4-2 3.8 GB of leftover temp files on the MacBook.** (Measured; deleted 2026-12-02 with Jake's yes — see Status)
- **What:** 14,282 `audio-analysis-queue.json.*.tmp` files from May to August, left by
  interrupted atomic writes.
- **Fix:** they are disposable, but only deleted with Jake's yes. Then make the writer remove its
  temp file on failure and sweep stale `*.tmp` files older than a day at launch.

**P4-3 Idle polling (MacBook).** (Measured)
- **What:** while idle and not playing, about 1.8 events per minute: mostly network summaries,
  `ipc.top1000:ties` (p95 5.2 s) and `check-ipod-mounted` (19 s on average when slow).
- **Status:** low impact by itself. Step 5 confirms the cadence and makes the slow checks
  non-blocking.

**P4-4 Cache doctrine.** One rule set, applied as the code is touched; no new cache system.
- **Label every store.** Each one is AUTHORITATIVE, COSTLY-DERIVED or DISPOSABLE.
  `sync-convert-cache`, the backups and homemini's single-writer stores are never trimmed
  automatically.
- **Key by content.** A cache key carries the identity of what it holds (fingerprint or
  path+size+mtime), never a reusable id. This is P0-3.
- **Bounded and owned.** Every cache declares its owner, cap and eviction order. The in-memory
  scroll map gets an LRU cap: the real ui-state already holds 145 entries.

**Deferred — project backlog** (workers stopped before evidence was complete; not in this plan;
kept on purpose, to be reassessed once the major bottlenecks (Steps 2–3) are resolved):
- artwork prefetch priority (F09/F10/F14);
- startup ordering;
- predictive warming. Navigation is concentrated, but the waits since V7 are short. Revisit only
  if Step 3 leaves a measurable gap.

**Documented scalability issues left by Step 3** (Jake, 2026-12-02: keep them written down, do not
address them prematurely; numbers in `step3/README.md`):
- the renderer's one copy of the library to its packing worker: none over 50 ms at 15k, 66–103 ms
  at 30k / 50k (splitting it into pieces would remove it, and changes what a save snapshots);
- the parsed-library cache in main, re-read lazily after a save when something reads it: 30 ms at
  15k, 59 ms at 30k, 107 ms at 50k.

### Not confirmed or already resolved

- **F07 (context re-render fan-out):** a star changes `tracks` (0.6 ms in the reducer). Mounted
  pages re-derive their data (Artists 21 ms, Home 31 ms, an artist page 12 ms at 15k; Artists 86 ms
  at 50k). That is real but small next to P1-1. LibraryContext is protected; no change proposed
  now. Re-check in the rig at 50k after Step 3.
- **F16 (virtual list start index not clamped):** no blank window was produced in the time
  available. Protected file; no change.
- **F12 (indexes rebuilt on every tracks change):** confirmed but small at 15k (see F07). Covered
  by the same re-check.
- **Concert/mixtape history identity:** already fixed 2026-11-10. The launch placeholder entry is
  already fixed.

## 4. The solution — five shared changes, not sixteen patches

1. **One destination identity (R1).**
   - One function gives `{view, subject}` and one key.
   - That key is used as the page's React key, for history equality, by the transition hook, for
     scroll keys, in dx.nav / the usage log, and in ui-state save/restore.
   - Missing subjects to add: `ipod-playlist`, `concert-detail`, `mixtape-detail`, `mix-detail`.
   - Fixes P0-1 (with the captured id), P0-4, P1-2, P4-4's scroll-key collisions, and stale
     content after a same-page subject change.
2. **Navigation intent bound to the destination (R2).**
   - Back/Forward record `{targetKey, direction}`. The page commit that matches takes it. No timer
     and no take-during-render.
   - The search return moves onto the history entry.
   - Fixes P3-2, P1-3 and the mislogged swipes.
3. **Write only what changed (R3).** The ui-state patch IPC (P0-2) and the library save coalesced
   and moved off the main thread (P1-1). Atomic write, locks and backups are unchanged.
4. **Cache keys carry content identity (R4).** The ALAC cache (P0-3), plus the guard ordering in
   the brain pull (P4-1).
5. **The renderer test rig plus a scenario suite (R5).** It becomes permanent: `tools/renderer-rig/`.

Explicitly **not** doing:
- touching LibraryContext / PlaybackContext / useAudio / useVirtualScroll;
- a router rewrite;
- a new cache framework;
- predictive prefetch;
- any visual change.

## 5. Implementation sequence (each step is its own PR, merged only on green CI and a passing rig)

| Step | Content | Files (none protected) | Risk |
|---|---|---|---|
| 0 ✅ | Move the rig into the repo (`tools/renderer-rig/`, README, `npm run rig`). Capture baselines: screenshots of every primary page, motion-frames, the performance table at 15k/30k/50k. | new folder only | none |
| 1 ✅ | P0-1, P0-3, P0-2 (small, data-integrity first). Subject keys for the four pages; captured-id guard on rename/delete; ALAC identity; `patchUiState` and migrate the four writers. | keptView.ts, MainContent.tsx, IpodPlaylistView.tsx, stream-alac-cache.ts, ui-state-ipc.ts, useScrollPersistence.ts, App.tsx, preload | low |
| 2 ✅ | Destination identity + intent (shared change 1 and the rest of 2). P1-2, P1-3, P3-2, P0-4. | nav-history.ts, navIntent.ts, NavigationContext.tsx, discHandoff.ts, MainContent.tsx, App.tsx | medium; covered by scenarios 1–10, 14, 15 |
| 3 ✅ | Library save: coalesce + off-main-thread write. P1-1. | App.tsx, state-cache.ts (+ worker) | medium; durability tests (kill mid-write, NAS away) |
| 4 ✅ | Scroll restoration with readiness + user-wins + bounded map. P1-4. Click rescue for the disc handoff. P3-1. | useScrollPersistence.ts, scrollRestore.ts, discHandoff.ts, clickRescue.ts, pageSlide.ts | low |
| 4b ✅ | Investigate the root causes of P1-5 (Artists ignores a click after a scroll) and P2-1 (Artists' long first frame), re-measured after Step 3; a fix only with its evidence. | ArtistsView.tsx, artistsLazy.ts, useScrollPersistence.ts (anchor), artists-grid.css | — |
| 5 ✅ | Brain-pull guard; temp-file cleanup (deleting the 3.8 GB only with Jake's yes); confirm idle polling. | brain-pull.ts, single-flight.ts, the analysis-queue writer, temp-sweep.ts, cd-poll.ts, artwork-misses.ts, stream-alac-cache.ts; ArtistsView.tsx (End/Home, idle layout) | low |
| 6 | Permanent rule in the desktop CLAUDE.md: every new page, subject, transition or entry point must pass the navigation suite. | CLAUDE.md | none |

## 6. Regression suite (the rig, deterministic fixtures, 15k library; 30k/50k for performance)

Each scenario asserts:
- the destination on screen and its key;
- the arrival kind;
- slide or handoff, and its direction;
- the scroll position on the first painted frame;
- no previous-subject content;
- the focus/keyboard owner;
- the history index and back label;
- no long task over 200 ms attributable to navigation.

1. Home → Artists → Artist → Album → Back → Back
2. Artist A → Artist B → Back → Forward
3. Concert A → Concert B → Back
4. Mixtape, and iPod playlist, subject switching, including the rename/delete guard (P0-1)
5. Switching between regular and smart playlists, then the next page change slides (P1-2)
6. Return to deeply scrolled pages (scroll at first paint)
7. Navigation before async content loads
8. Rapid clicks and repeated Back/Forward (no dropped or duplicated navigations)
9. Clicks during the page slide and the jewel-case morph (P3-1)
10. Search → Detail → Back → Search, and the same-page result case (P1-3)
11. Navigation while playback is active (no audible gap, no position reset)
12. Navigation during iPod sync and library saves (no stall over the budget — P1-1)
13. Reduce Motion and hidden window
14. Repeated navigation across every primary page (memory growth below a bound after 200 navigations)
15. Relaunch restores page + subject + scroll (P0-4)

Also kept as fast pure tests:
- the destination table is complete for every ViewName;
- ui-state patch concurrency (fails on today's code);
- the cache identity test (fails on today's ALAC cache);
- brain-pull concurrency.

The tests that pin today's implementation (the 500 ms mark expiry in `kept-view.test.ts`, and
source-text regexes in `motion-rules` / `nav-history` wiring tests) are rewritten as behaviour
tests in the same PR that changes the behaviour.

## 7. Visual preservation and performance verification

- **Before Step 1:** rig screenshots of every primary page and the motion-frames recordings
  (slide in/out, jewel-case open/close) become the baseline.
- **After each step:** screenshots are compared pixel by pixel; the motion durations, direction
  and easing must match. The only differences allowed are removed glitches.
- **Performance table**, before and after each step. Animation time is reported separately from
  processing latency.

| Metric | Baseline (current) | Target |
|---|---|---|
| Smart open click→paint p95 (real logs, V7) | MacBook 248 ms / workmini 290 ms | ≤ 200 ms |
| Main-process block per library save, 15k | 257 ms (with NAS mirror) | ≤ 20 ms — **0 ms** after Step 3 (30k 0, 50k 4.5) |
| Renderer freeze per library save, 15k / 30k / 50k | 146 / 244 / 510 ms | — after Step 3: none over 50 ms / 69 / 103 ms |
| Renderer long tasks overlapping a save | 79% | ≤ 10% — a save itself now makes none at 15k (rig); the real-log share is re-measured from usage logs once Step 3 ships |
| Lost slide after same-kind hop | every time (Read) | 0 |
| ui-state lost updates (rig race test) | 15/18 | 0 (Step 1: concurrent patches all land, test) |
| Artists open, longest frame (LoAF), 15k / 30k / 50k | 218 / 390 / 599 ms first visit | re-measure after Step 3 |
| Artist card clicked within 150 ms of a scroll | ignored 6/6 | opens |
| Arrivals painting at a clamped scroll position | 24% (Shop/Download) | ≤ 2% |
| Wrong-subject actions (scenario 4) | possible (reproduced) | impossible (Step 1: rig scenario passes) |

Also tracked: dropped or duplicated navigations, unexpected remounts, and memory after 200
navigations.

## 8. What Jake needs to decide

1. ~~Approve Steps 0–1~~ — approved and done (see Status).
2. ~~Deleting the 3.8 GB of leftover temp files~~ — yes; done.
3. ~~Step 2~~ — approved and done (see Status).
4. ~~Step 3~~ — approved and done (see Status).
5. ~~Step 4, Step 4b, Step 5~~ — approved and done (see Status).
6. **The release candidate on the three Macs:** when to take the update on each (the usual offer),
   then the week's check in `COMPLETION.md` §6. Nothing else is open in desktop Fluidity.

## Evidence index

| Topic | Where |
|---|---|
| Baselines and Step 1 before/after (timing, pixels, motion, repros) | `baselines/` |
| Step 2 before/after (repros, pixels, slides, jewel case, timing) | `step2/` |
| Step 3 before/after (main and renderer save costs, durability, quit, memory) | `step3/`, `tools/save-bench/` |
| Step 4 / 4b / 5 before/after | `step4/`, `step4b/`, `step5/` |
| The original against the final build; trade-offs; backlog; the check on the three Macs | `COMPLETION.md`, `final/`, `verify/` |
| The permanent test rig | `tools/renderer-rig/` (repo) |
| Lead's verified navigation notes + contract draft | `work/lead/` |
| Test rig (boots the real renderer on a fake backend; baseline at 15k with screenshots) | `work/harness/` (second copy in `work/wf1-smart-latency/harness/`) |
| Library save | `work/state-cache/` |
| ui-state race | `work/ui-state/out/` |
| Stall correlation | `work/telemetry/` |
| Brain-pull race | `work/sync-net/f15/` |
| Disk caches | `work/cache-main-fs/` |
| Derived-data costs | `work/indexing/bench/out/`, `work/renderer-state/bench/` |
| Smart-list timings | `work/wf1-smart-latency/telemetry/` |
| Idle rates | `work/wf1-fresh-idle-cost/` |

Workers that stopped before finishing: their raw outputs are kept; findings not backed by them are
listed as deferred above.
