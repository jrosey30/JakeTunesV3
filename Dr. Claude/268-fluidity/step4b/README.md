# Project Fluidity — Step 4b: the Artists page (P2-1, P1-5) (2026-12-03)

Before = main at `b7703275` (Step 4). After = this step. All in the rig, the real renderer, 15k /
30k / 50k libraries (1,775 / 3,484 / 5,863 artists). New tooling: Chrome traces from a scenario
(`h.trace`) and `tools/renderer-rig/trace-summary.mjs`, which splits the main thread into script,
GC, style, layout, pre-paint, paint, layerize, intersection observers, and counts image decodes on
every thread (`trace-breakdown-*.txt`).

## P2-1: why opening Artists froze the frame

**Root cause, measured** (`trace-breakdown-before.txt`): the page built and laid out every artist
card in its first frame. Albums draws 42 cards; Artists drew all of them.

| | 15k | 30k | 50k |
|---|---|---|---|
| Artists cards / elements on the page | 1,911 / 19,897 | 3,875 / 39,537 | 6,391 / 64,697 |
| Albums cards / elements | 42 / 1,318 | 42 / 1,321 | 42 / 1,318 |
| The one long task, before | 216 ms | 413 ms | 627 ms |
| — style | 45 | 90 | 142 |
| — layout | 63 | 125 | 175 |
| — pre-paint + layerize | 13 | 26 | 41 |
| — script | 84 | 151 | 241 |
| —— of which grouping the songs by artist (data) | 28 | 52 | 83 |
| —— of which building the cards' elements (React + DOM) | ~55 | ~100 | ~155 |
| — garbage collection | 8 | 17 | 21 |
| Image decodes in that window | 80, all off the main thread | 220, off | 260, off |
| Main-thread paint (whole window) | 11 | 18 | 24 |

- Artwork is not part of it: every photo decode ran on the raster threads, none on the main thread.
- Paint is small. Style + layout + pre-paint is 55% of the frame and grows with the card count.
- The style and layout run inside the scroll restore (setting scrollTop forces the layout of the
  whole new page), which is why the CPU profile charges ~110 ms to `useScrollPersistence`'s effect.
- Why every card: the page let off-screen letter sections skip layout (`content-visibility`) only
  two frames after mounting, on purpose: the first layout measured every section's real height
  so a remembered position landed on the same artist.

## What changed (`views/ArtistsView.tsx`; the rules, pure, in `renderer/artistsLazy.ts`)

- **The first frame draws real cards only around where the page lands** (a screen above, two
  below). Every other card is a one-element stand-in in its own grid cell, at a card's usual size
  (`styles/artists-grid.css` `.ag-card-ph`). One cell per card, so the columns are always right at
  any width, and nothing of the grid's own CSS changes.
- **The rest are drawn while the renderer is idle**, 64 cards a batch, nearest to the view first,
  each batch a React transition (it yields to input). Anything that comes within a screen of the
  view is drawn at once, before that frame is painted. When every card is drawn the page is the
  page it was; then nothing more runs.
- **Each letter section is its own memoized piece**, so a batch re-renders only the sections it
  touched (at 50k this cut the fill's script from 640 to 380 ms).
- **The page remembers its place by artist** (`useScrollPersistence` takes an optional anchor):
  "this artist, this far past the top of its card". Stand-ins above have estimated heights, so
  pixels alone would land on another artist. A place remembered only in pixels (from before this
  step) is restored the old way once (every card drawn), and its anchor is kept from then on.
- **A jump stays put** (`pinIntoView`: the A–Z rail, ⌘F, the drill-in from Home, following the
  playing artist): the cards around the target are drawn first, and the jump is re-aligned in the
  next frames' callbacks, before they are painted, since the sections just above it may lay out
  for real and move it. The hand's first wheel, press or key ends that.
- Unchanged: the card itself, the sorts, the shelves, the filter, photos (requested as cards come
  near, as before), `content-visibility` after the first layout, the A–Z rail, drag, menus.

## P1-5: the click after a scroll

**Root cause, reproduced** (`artists-click-*.txt`): the cards take no pointer while the grid is
"scrolling" (`.ag.is-scrolling .ag-card { pointer-events: none }`), and the grid kept calling itself
scrolling for 150 ms after its last scroll event (`useScrollingClass`). It was added on 2026-10-21
for smooth scrolling: a pointer parked over the grid restarted the hover transitions of every card
sliding under it. It also keeps a tap that stops a glide from opening the card under it. But the
150 ms ran after the page had visibly stopped: a click 108 ms after the last movement (wheel) or
119 ms after (a glide) was dropped.

**Fix:** the grid is "scrolling" until it has been still for 50 ms. While anything moves, scroll
events come every frame (8–17 ms), so a press during a glide, or during the wheel's own scroll
animation, is still ignored, and the hover stays off while scrolling.

## Results

**Opening the page** (`open-times.md`, medians of 2 runs each; the longest frame is what freezes):

| | Artists before | Artists after | Albums |
|---|---|---|---|
| 15k, first open: longest frame | 224 ms | **83 ms** | 64–73 ms |
| 15k, click → first paint | 276 ms | 148 ms | 118–128 ms |
| 30k, first open: longest frame | 433 ms | **123 ms** | 102–103 ms |
| 50k, first open: longest frame | 661 ms | **180 ms** | 156–158 ms |
| 50k, click → first paint | 713 ms | 241 ms | 212–216 ms |
| 50k, second open: longest frame | 626 ms | 161 ms | 158–165 ms |

Within 10–25 ms of Albums at every size. What is left (`trace-breakdown-after.txt`, the long task):
15k 73 ms = script 37 (grouping the songs 26 of it) + style 11 + layout 21; 50k 171 ms = script 106
(grouping 84) + style 29 + layout 26. The grouping (data processing) is the same work as before;
Albums' own grouping is 31 / 59 / 102 ms. Not changed in this step.

**The rest of the cards** are drawn in the background: every card is real about 0.3 s after the
page's first paint at 15k and 0.9 s at 50k ("settled" less its 300 ms of quiet). No task over 50 ms during that; the page answers throughout.
That is why "settled" (the DOM quiet for 300 ms) is unchanged or later on a re-open at 30k / 50k
(946 / 1,399 ms vs 788 / 1,043) while the page is usable from its first paint. Total main-thread
time for an open at 50k, the background drawing included: 691 ms (before 835–841 ms).

**Timing route** (`timing-route-step4b-vs-step4.md`, the baseline scenario, 15k ×3, 50k ×2):
Artists' longest frame 207 → 74 ms (15k) and 587 → 175 ms (50k); no frame over 200 ms anywhere
on the route after; every other step unchanged within noise (Back to Artists from an artist page:
21 ms, unchanged; the page is kept while you are on an artist).

**The click after a scroll** (`artists-click.txt`; clicks aimed at the artist's name):

| | 15k before | 15k after | 50k before | 50k after |
|---|---|---|---|---|
| mouse wheel: a click opens from | 240 ms | **120 ms** | 180 ms | **120 ms** |
| — ignored (the page still moving) | 0–180 ms | 0, 60 ms | 0–120 ms | 0, 60 ms |
| a click in the middle of a glide opens | no | **no** | no | **no** |
| after the glide: a click opens from | 100 ms | **30 ms** | 100 ms | **30 ms** |

"120 ms after the wheel" is about 40–60 ms after the page's last movement (the wheel's own scroll
animation runs ~100 ms). A 1.5 s scroll with the pointer parked on the grid: frames dropped and the
worst gap are within run-to-run noise on both builds (15k: 1–5 dropped before, 2–6 after; 50k: 14–19
before, 14–15 after).

**What a person would notice** (`artists-lazy.txt`, 15k and 50k, every check on the new build):
- back to Artists through the sidebar: the same artist at the top, the same distance into its card,
  on the very first frame; after a relaunch, the same (within 1 px);
- the A–Z rail pressed at once after opening: the letter at the top, real cards, no stand-in in view;
- a scrollbar jump to 80% at once after opening: real cards, no stand-in in view a frame later;
- ⌘F for an artist near the end: found, flashed, in view.

**Nothing else moved:**
- every primary page pixel-identical to the Step 4 build, Artists included, shot on the same day
  (`pixels-pages.md`; shots from the day before differ by the Music Man's line of the day);
- five artists brought to the top after a full layout pass: identical within the noise of the same
  build run twice (photos arriving, the sidebar's small playlist covers);
- nav identity (Back with its scroll, every relaunch case), scroll restore, the jewel case (motion
  and clicks), the iPod wrong-target case, quit flush, sustained edits (#539: 2.1 s): all pass
  (`scenarios-earlier-steps.txt`).

## Tests

- `src/main/__tests__/artists-lazy.test.ts` (10): the landing window (across sections, at the ends,
  clamped), nearest-first batches, every card drawn and then nothing left, merged ranges, copies
  only what changes, the anchor id. Mutation-checked: "nearest first" broken fails 3, writing past
  a section fails 2.
- The P1-5 rule and the page's behaviour (restore, jumps, ⌘F, clicks) are rig scenarios:
  `artists-click.mjs`, `artists-lazy.mjs`, `artists-open.mjs`.
- 250 tests across the affected files pass; both typechecks clean.

## Known, not done

- Grouping the songs by artist (26 / 49 / 84 ms of the remaining frame) runs again on every open;
  a cache across opens would remove it from a re-open. Same order as Albums' own; not needed to
  reach Albums.
- Until every card is drawn (about 0.9 s at 50k), the scrollbar's length is an estimate and Tab
  moves only through drawn cards.
