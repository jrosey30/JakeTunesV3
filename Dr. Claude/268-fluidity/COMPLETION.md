# Project Fluidity — completion report (desktop, 2026-12-03)

**Release candidate:** main after #542 (Step 5) and the Step 6 PR (this report + the standards in
`CLAUDE.md`). Original = the app before Fluidity: main `a47e18b4` (renderer `781d21ca`, kept as
`~/concert-repair/fluidity-2026-12-02/builds/dist-baseline-781d21ca`). Every number below was measured; where only the rig could measure
it, that is said, and §6 is how the three Macs will confirm it.

How measured: the permanent rig (`tools/renderer-rig/`: the real renderer in Electron 30 on a fake
main process, synthetic 15k / 30k / 50k libraries, invisible window, one run at a time), the
main-process save bench (`tools/save-bench/`, a copy of the real 14,934-song library and its
30k / 50k scalings), unit tests, and the three Macs' own usage logs on homemini.

## 1. The original against the final build, same day, same machine

Both builds were run through the same rig scenarios on 2026-12-03, one after the other: the
original renderer (`781d21ca`, bundle `index-aUr_R7LD.js`) and the final one (main `a7474fd6`,
bundle `index-BNvSDVrY.js`). Logs: `tools/renderer-rig/.out/fin-orig-*` / `fin-final-*`; the
timing route in full: `final/timing-original-vs-final.md`.

**Correctness (each scenario's own verdict)**

| Scenario | Original | Final |
|---|---|---|
| Navigation identity (slides, Back, search, relaunch on concert / iPod playlist / mixtape / mix) | 8 FAIL | all PASS |
| iPod playlist Rename / Delete after switching playlists | wrong playlist written | not possible |
| Page comes back late (content arrives after the page) | first frame at the top, then jumps 2,000 px | first frame in place, no jump |
| Keys pressed while a page restores | pulled back to the old place | stay where the keys took it |
| Sidebar click while the jewel case opens / closes | lost (stays on the album / Made For You) | goes to Songs |
| Quit just after a change | not saved, 3 of 3 | saved 55–75 ms after the quit asks, 3 of 3 |
| Edits every 400 ms for 15 s | 0 saves while editing; an edit waited up to 15.9 s | 6 saves; at most 2.1 s |
| Artists: return, relaunch, A–Z, jump, Find (15k) | all right | all right |
| Artists at 50k while it fills: flick, End / Home, Tab, A–Z | all right; flick's worst frame gap 50 ms (2 runs) | all right; flick's worst gap 42–58 ms in 6 of 7 runs, 151 ms in 1 (§4) |

**Speed (15k / 30k / 50k songs)**

| | Original | Final |
|---|---|---|
| Opening Artists, longest frame (2 runs each) | 222, 204 / 436, 376 / 669, 614 ms | 85, 67 / 121, 101 / 178, 160 ms |
| Opening Albums, longest frame, same runs (the bar) | 67, 63 / 110, 97 / 155, 150 ms | 65, 64 / 115, 97 / 156, 159 ms |
| Artists first paint after the click (4 opens each) | 250–279 / 422–483 / 628–717 ms | 125–140 / 165–175 / 210–229 ms |
| Timing route, frames over 200 ms (26 page changes) | Artists at every size, up to 659 ms | none at any size |
| Every other page change on the route | — | within the run-to-run noise (± ~15 ms) |
| Artists: a click after a wheel flick opens from | 180 ms | 120 ms |
| Artists: a click after a glide stops opens from | 200 ms | 30 ms |
| Idle 5 min on Home (final only; Step 5 has both) | — | 0 long tasks, heap 28 → 26 MB |

**One library save** (copies of the real library, 4 saves each; `final/library-save.txt`)

| 15k / 50k songs | Original | Final |
|---|---|---|
| Longest freeze per save | 135–138 / 442–503 ms | none over 50 ms / 78–97 ms (backlog 1) |
| A page change landing on a save: worst frame gap | 234–400 / 492–827 ms | 83 / 108–208 ms |
| The same page change with no save near it | 249–267 / 275–308 ms | 83–102 / 117–150 ms |
| Extra renderer memory while a save runs | 6–33 / 69–164 MB | 40–92 / 259–444 MB (§4) |

**Looks and motion:** all 16 primary pages pixel-identical (`pixel-diff.py`, 0 differ). The jewel
case's motion identical: 3 View Transitions, every layer's duration, easing and first and last
keyframe, and the 24 case animations.

**Main process** (`tools/save-bench`, a copy of the real library; measured in Step 3, and the save
path has not changed since): blocking per save 273 / 547 / 900 ms → 0 / 0 / 4.5 ms at 15k / 30k /
50k. Brain pull: one read of homemini's files instead of up to two at once
(`step5/brain-pull-race.txt`). CD poll: a `drutil` process every 2.5 s → one when /Volumes changes
or the answer is 30 s old (`cd-poll.test.ts`). Missing covers: asked once per 30 days instead of
every launch (`artwork-misses.test.ts`).

## 2. What was fixed, each shown failing on the old code first

| | Defect | Before | After | Evidence |
|---|---|---|---|---|
| P0-1 | Rename / Delete opened on one iPod playlist acted on another | a rename typed on A saved onto B; Delete on B followed Back to A and deleted A | nothing written to the wrong playlist; the field and dialog close on the switch | `baselines/ipod-wrong-target-*.txt` |
| P0-2 | A setting lost when two ui-state writes met | a remembered position lost 15 times in 18 | patches name what they change; concurrent patches all land | `ui-state-patch.test.ts` |
| P0-3 | The ALAC stream cache served another song under a reused id | 2 of 4 cases wrong | 4 of 4 right (keyed by the song's identity) | `stream-alac-cache-identity.test.ts` |
| P0-4 | Relaunch / Back to the wrong subject | concert "no longer available", iPod playlist → Songs, mix empty, Back to mix A showed B | each reopens on its own subject | `step2/README.md` |
| P1-1 | A library save froze the app | main thread blocked 273 / 547 / 900 ms per save (15k / 30k / 50k); the renderer 146 ms at 15k | 0 / 0 / 4.5 ms; renderer none over 50 ms at 15k | `step3/README.md` |
| P1-1b | Under sustained edits a save waited until the edits stopped | 15.9 s at 15k (edits every 400 ms) | ≤ 2.1 s | `step3/sustained-edits.txt` (#539) |
| — | A change made just before quitting was lost | not saved (3 of 3) | saved, 58–72 ms after quit asks (3 of 3) | `step3/quit-flush-*.txt` |
| P1-2 | Same-kind hop, then the next page didn't slide | no transition | slides | `step2/README.md` |
| P1-3 | Search picking the page already showing reopened the old search on Back | reopened | not | `step2/README.md` |
| P1-4 | A page jumped after it appeared (content late) | first frame at the top, then a 2,000 px jump; keys pressed meanwhile overruled | first frame at the remembered position, no move; the hand wins | `step4/README.md` |
| P1-5 | Artists ignored a click for 150 ms after the page stopped scrolling | opens from 180–240 ms after a wheel flick (15k; Step 4b and today) | from 120 ms; a click while the page still glides opens nothing, as before | `step4b/README.md` |
| P2-1 | Opening Artists froze one frame | 224 / 433 / 661 ms (15k / 30k / 50k) | 83 / 118 / 179 ms (Albums 64–73 / 102–107 / 156–159) | `step4b/`, `step5/open-times.md` |
| P3-1 | A click during the jewel-case morph was lost | Songs pressed during open / close: nothing | goes to Songs, once; nothing on the changing page plays | `step4/README.md` |
| P3-2 | Back on a busy machine replayed an arrival and dropped the scroll | "arrive", scroll 0 | "return", scroll kept | `step2/README.md` |
| P4-1 | Two brain pulls ran at once | 3–4 reads of homemini's ~68 MB files, a failed rename | one pull, no errors | `step5/brain-pull-race.txt` |
| P4-2 | Orphaned temp files | 14,282 files, 3.6 GB (deleted 2026-12-02 with Jake's yes); the writer still leaked | the writer fixed; a rule-based sweep a day later; backups never touched | `step5/` |
| P4-3 | The CD poll started a process every 2.5 s | ~24 a minute | ~2 a minute when nothing changes | `step5/cd-poll.txt` |
| — | Album covers the internet lacks re-asked every launch | 16 per launch, ~105–115 failures per desktop per week | remembered 30 days | `step5/usage-log-findings.txt` |
| — | Step 4b's End / Home on a page still drawing (found by Step 5's check) | End up to 2,000 px short of the bottom (50k), Home 96 px below the top (15k) | exact | `step5/artists-fill.txt` |
| — | Keys watched outside the app's one keyboard (CI rail, Step 5) | the scroll restore and the jump re-alignment listened on window; ⌘↓ (volume) could have scrolled Artists | through `keyboard.ts`; End / Home only | #542 |

## 3. Unchanged on purpose (checked at every step)

Pixels of every primary page (identical when shot the same day), the jewel case's motion (every
View Transition layer, duration, easing and keyframe, and the 24 case animations), the page slide,
the library file's bytes, every save refusal, backups, recovery files, the convert cache, artwork.

## 4. Known trade-offs

- **Artists draws in two parts.** The first frame draws the cards around where the page lands;
  the rest are drawn in idle batches (all real ~0.3 s after the first paint at 15k, ~0.9 s at
  50k), then each section is laid out once while idle (at 50k one idle frame of up to 77 ms, a big
  section, with nothing else happening). Until then the scrollbar's length is an estimate, and Tab
  moves only through drawn cards. End / Home follow the page's end for 2.5 s after the key. On the
  timing route the page stops changing up to 0.1 s later at 15k and 30k and 0.2 s later at 50k on
  a second visit (settled 622 → 717, 872 → 963, 1,140 → 1,312 ms), while it paints 0.1–0.5 s sooner.
- **A flick in the first second on Artists at 50k can drop a frame the original didn't.** In 1 of 7
  runs of the final build the flick right after opening had a 151 ms frame (four frames of
  92–149 ms); the other 6 stayed at 42–58 ms, and the original's 2 runs at 50 ms. Only 8–25 ms of
  each long frame was script and 5–10 ms style and layout: the rest was painting the cards coming
  on screen. Not reproduced again; the original pays a 614–669 ms frame before that flick can start.
  §6.3 checks it on a real Mac. (`final/artists-fill-50k.txt`)
- **The library save uses more memory for a moment:** the packing worker holds the library, its
  text and its bytes, then is let go after 30 s. Renderer, extra while a save runs: 15k +40 to
  +92 MB (original +6 to +33), 50k +259 to +444 MB (original +69 to +164), today's runs; Step 3
  measured +86 / +224 / +296 MB at 15k / 30k / 50k. Main: +105 / +141 / +368 MB (original +40 /
  +477 / +351). A 50k library is about 3.3 times Jake's.
- **A press during the jewel-case morph ends the morph at once** (the page slide always did).
- **Clicks during scrolling:** blocked while the grid moves and for 50 ms after; a tap that stops a
  glide still opens nothing.
- **Missing covers are not re-asked for 30 days** unless Get Info's "Get Album Artwork" is pressed.
- **The CD poll's answer can be 30 s old** when nothing in /Volumes changed.
- **Temp files** are cleared a day late, and only when they hold nothing anyone could need.
  Incomplete backups stay until Jake removes them. They are listed on their own line in the app's
  console output two minutes after launch, which a Mac shows only when the app is started from
  Terminal; the usage log doesn't carry it (backlog 12). Today's two are listed in
  `step5/temp-sweep-dry-run.txt`.

## 5. Remaining technical debt (the backlog)

Documented, deliberately not done:
1. The renderer's copy of the library to its packing worker: 66–103 ms at 30k / 50k (none over
   50 ms at 15k). Splitting it changes what a save snapshots. (Jake, 2026-12-02: keep, don't
   address prematurely.)
2. The parsed-library cache in main, re-read after a save when something reads it: 30 / 59 /
   107 ms (15k / 30k / 50k).
3. Grouping songs by artist runs again on every Artists open: 26 / 49 / 84 ms of its first frame.
   Albums' own grouping is 31 / 59 / 102 ms. A cache across opens would remove both from a re-open.
4. Artwork prefetch priority (F09 / F10 / F14), start-up ordering, predictive warming: reassessed in
   Step 5, still no evidence of a cost worth a change.
5. F07 / F12 (context re-render fan-out, indexes rebuilt on every tracks change): small at 15k;
   LibraryContext is protected.
6. F16 (virtual list start index not clamped): never reproduced; protected file.
7. `top1000:ties`: ~100 asks a day per desktop, p95 5 s at homemini; background only.
8. The idle layout pass lays out one whole section per frame; a very large section (> 600
   artists) could take a frame near 100 ms while idle.
9. The rig runs the real renderer on a fake main process: main-process changes are proven by unit
   tests, the save bench and the race harness, not by the rig. The rig's artwork is local and fast.
10. Android / phone: untouched by desktop Fluidity.
11. The paint-heavy frame on a flick in Artists' first second at 50k (1 of 7 rig runs, §4): look
    only if a real Mac shows it; a library that size doesn't exist yet.
12. The incomplete-backup line goes only to the console. If Jake wants to see it without looking,
    it can go to the usage log (one event at launch) so the Friday digest shows it.

## 6. Real-world verification across the three Macs

**Nothing in this report has been measured on a real Mac yet.** As of 2026-12-03 every Mac runs
a build from before Fluidity (MacBook and homemini `cbdf973b`, workmini `a47e18b4`), so each
"after" below is the rig's or a test's, and the real-world result is pending. The release
candidate reaches the Macs through the usual update offer, when Jake picks; nothing is installed
unasked. The install gate keeps the previous build, which is the way back.

### 6.1 Baseline, already recorded

`verify/usage-digest.py` reads homemini's usage log for each Mac, per hour the app ran (one
`memory.hour` event per running hour, so weeks of different use compare fairly). Every build in
this week is before Fluidity (checked against git). `verify/baseline-2026-11-26_12-02.txt`:

| Per hour the app ran | MacBook (146 h) | workmini (166 h) | homemini (165 h) |
|---|---|---|---|
| Renderer long tasks (p95, max) | 0.88 (212, 537 ms) | 1.14 (199, 2,216 ms) | 2.45 (214, 1,840 ms) |
| Library saves (p50 / p95) | 1.72 (233 / 352 ms) | 2.46 (232 / 284 ms) | 2.45 (297 / 346 ms) |
| Smart playlist open p95 (opens in the week) | 243 ms (16) | 290 ms (12) | — (0) |
| Cover lookups that failed | 0.77 | 0.69 | 0.64 |
| Save refusals (`external-write-conflict`, by design) | 0 | 0 | 5 in the week |

The audit's overlap figure (79% of the MacBook's renderer long tasks had a save running) comes
from `~/concert-repair/fluidity-2026-12-02/audit-work/background/overlay.py`.

### 6.2 After a week on the release candidate (automatic, nobody does anything)

Run `python3 -I verify/usage-digest.py <from> <to>` over the first full week each Mac runs the
candidate (the script prints the builds in the window; it must show only the candidate), keep the
output beside the baseline, and run `overlay.py` on the same week. Each line below is a pass or a
fail on that Mac; a fail goes to the backlog with its numbers, not into another optimization round.

| Check | Expected from the rig / tests | Pass on a real Mac |
|---|---|---|
| Long tasks while a save runs | a save makes none over 50 ms at 15k | ≤ 10% of renderer long tasks overlap a save (was 79% on the MacBook) |
| Renderer long tasks per running hour | fewer (save, Artists) | below the baseline on each Mac |
| Smart playlist open p95 | unchanged code path; the save stalls are gone | ≤ 200 ms, judged only once a Mac has 15+ opens |
| Library save refusals | same guards | only `external-write-conflict`, about as often as before |
| Cover lookups that failed | each missing cover asked once in 30 days | per hour falls to about the albums added that week |
| Memory (`memory.hour`) | a save adds up to ~90 MB to the window and ~105 MB to main at 15k, for 30 s | no climb across a day beyond the baseline week's range |
| Main thread held, CPU-bound | main-process save blocking 0 ms at 15k | no CPU-bound hold during a save |

### 6.3 Ten minutes by hand, once per Mac

On the MacBook (Jake's main Mac) all of it; on workmini and homemini the starred lines,
at their own library sizes. Each line names the defect it checks.

1. ★ **Artists (P2-1, P1-5):** open Artists: no visible hitch. Flick-scroll the moment it opens: no
   stutter (§4). Flick-scroll and click a card as it settles: the artist opens. Press End right
   after opening: the last artist; Home: the first.
2. ★ **Back keeps the place (P1-4, P3-2):** scroll Songs far down, open an album, press Back: the
   same rows, no jump.
3. ★ **The jewel case (P3-1):** open an album and click Songs while the case is moving: Songs opens.
4. **Wrong playlist (P0-1):** on an iPod playlist start Rename, click another iPod playlist: the
   field closes and neither name changes. Same with Delete's dialog.
5. **Quit (the save on quit):** change a song's stars and quit within a second; relaunch: the
   stars are kept.
6. **Relaunch (P0-4):** quit on a concert, then on an iPod playlist, then on a mix: each reopens on
   the same page.
7. ★ **Looks:** every page looks as it did; the slide and the jewel case move as they did.
8. **Leftover files (P4-2), a day after installing:** in `~/Library/Application Support/JakeTunes`
   the old `*.tmp` files are gone except whole ones the sweep keeps; `backups/` still holds every
   backup, including the incomplete one (`library-20261128-172158-14875tracks-save.json.tmp`).
9. **CD drive (P4-3), on the Mac with a drive:** insert a CD: it shows within a few seconds; eject:
   it goes. (How often the app asks the drive isn't in the usage log; the 24 → 2 a minute is the
   rig's and `cd-poll.test.ts`'s.)

Not checkable on a real Mac without new logging, so it stays proven by its harness only: the
single brain pull (`step5/brain-pull-race.txt`) and the ALAC cache identity (P0-3, its test).

### 6.4 When it is done

The release candidate is accepted when 6.2 passes on each Mac that had enough use and 6.3 passes
everywhere. The results go in `verify/` and §1 gains a "real Macs" column. Anything that fails is
written up with its numbers and goes on the backlog in §5.

## 7. Where everything is

`PROJECT-FLUIDITY.md` (the plan and status), `baselines/`, `step2/` … `step5/` (each step's report
and evidence), `CHECKPOINT.md` (the session log). Runs, pictures and traces:
`~/concert-repair/fluidity-2026-12-02/` on the MacBook. The standards that keep it this way:
`CLAUDE.md` → "Engineering Standards — Project Fluidity".
