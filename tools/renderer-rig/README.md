# Renderer rig

Runs the **real JakeTunes renderer** (`src/renderer`, unmodified) in an invisible Electron
window against a **fake `window.electronAPI`**, on a library of any size, and measures what a
person would feel: click → commit → paint → settled for every navigation (the app's own dx.nav
rows), long tasks (over 50 ms and over 200 ms), long animation frames, frame gaps, React
commits, layout shifts, memory. It records motion: every page fade and jewel-case handoff
(which kind, which way, how long, which curve, from where to where) and, when asked, every
other animation on the page; it can film one frame by frame, take screenshots for pixel
comparison, and quit and reopen the app mid-scenario.

No JakeTunes main-process code runs: nothing syncs, nothing touches the NAS, homemini, an iPod or
your library. The app name is `jt-renderer-rig` and its userData is `tools/renderer-rig/.out/userdata`.
The window is never shown, never focused, ignores your mouse and is muted.

Built for Project Fluidity (Dr. Claude/268-fluidity) and meant for every later project: any change
to navigation, a page, a transition or a page-level performance path should run its scenarios here.

## Use

```bash
npm run rig:fixtures                     # synthetic libraries: 15k, 30k, 50k tracks (deterministic)
npm run rig:build                        # API surface + renderer build (heavy: wrapped in ~/bin/jt-heavy on the MacBook)
npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/baseline.mjs --shots
node tools/renderer-rig/summarize.mjs tools/renderer-rig/.out/results/<label>/run.json
```

Everything the rig writes goes under `tools/renderer-rig/.out/` (gitignored).

Before / after a change:

```bash
# timing: label-<size>-<n> folders, medians across runs, B − A per step, every long task over 200 ms flagged
node tools/renderer-rig/compare.mjs before after --md compare.md --json compare.json
# pictures: pixel by pixel (Pillow); run the same build twice first to see the noise floor
python3 tools/renderer-rig/pixel-diff.py .out/results/pages-before .out/results/pages-after --out diffs/
python3 tools/renderer-rig/pixel-diff.py --hash .out/results/pages-before > pixels.json   # fingerprints to keep
# where a frame's time went: a scenario records a Chrome trace with h.trace(name, action); then
node tools/renderer-rig/trace-summary.mjs .out/results/<label>/trace-<name>.json --in-task --fn ArtistsView,groupTracksByArtist
```

`trace-summary.mjs` splits the renderer's main thread into script, GC, style, layout, pre-paint,
paint, layerize, intersection observers and hit testing (self time, nothing counted twice), lists
every task over 50 ms with its own split, counts image decodes on every thread, and reads the V8
CPU profile (`--in-task`: only inside the longest task; `--fn`: inclusive time for named
functions — the rig build is unminified, so the app's functions keep their names). A forced
layout shows up as script self time of the function that forced it.

To measure the code as it was, build it into its own folder from a clean checkout of that commit
(`vite build --config tools/renderer-rig/vite.config.mjs`, then copy `.out/dist` to `.out/dist-<name>`)
and pass `--build dist-<name>`.

Options for `npm run rig --`:

| Option | Meaning |
|---|---|
| `--library 15k\|30k\|50k\|<path>` | a generated fixture, or any library.json (e.g. a COPY of a real one) |
| `--scenario <file>` | the scenario module (below); without one: boot and a screenshot |
| `--label <name>` | results folder name (`.out/results/<name>/run.json`) |
| `--shots` | scenarios that support it save a screenshot per step |
| `--build dist\|dist-prof\|<dir>` | which renderer build (`JT_HARNESS_PROFILING=1 npm run rig:build` makes dist-prof: React profiling) |
| `--ui-state <file>` | the starting ui-state (default `fixtures/ui-state.json`) |
| `--art-index <file>`, `--state-dir <dir>` | optional artwork index / app state files |
| `--start-view home` | the first page |
| `--art-delay <ms>` | slow down every artwork answer |

Measuring: run rig measurements one at a time and NOT through `jt-heavy` (it puts the job on the
efficiency cores at background priority, which roughly triples every timing). Builds go through
`jt-heavy`. Record the machine's load (each run.json has it).

## Scenarios

A scenario is a module: `export default async function (h) { ... }`, and optionally
`export function setup(backend) { ... }`, which runs BEFORE the app boots (install fake answers
the first render needs). The driver `h`:

- `h.step(name, action, { expect, shot, preSettle })` — waits for a quiet page (unless
  `preSettle: false`: act now, in the middle of whatever is happening), runs an action, waits until the page is quiet, and
  records the navigation it caused (`expect` = the page key prefix it must reach) and its motion
  (`motion.transitions`: slide-in / slide-out / disc-open / disc-close with each animation;
  `motion.fades`: the page fade), and the renderer process's memory while it ran
  (`rendererMemoryMB`: start, peak, end — its Web Workers included).
- `h.click(spec)`, `h.clickAt(x, y)`, `h.clickText(text, { within })`, `h.key(key, ['meta'])`,
  `h.type(text)`, `h.wheel(spec)`, `h.move(x, y)` — real input events (`webContents.sendInputEvent`).
  `h.click` scrolls an off-screen target into view and then waits 250 ms before pressing, as a
  hand would (the Artists grid ignores clicks for 150 ms after a scroll).
- `h.page(js)` — evaluate in the page; `h.waitFor(js)`; `h.settle()`; `h.screenshot(name)`.
- `h.focus(spec)` — click into a field and give it focus as a focused window would (the rig's
  window is never focused, so Chromium sends no focus event; a search box would never open).
- `h.gcHeapMB()` — the page's JS heap after a full garbage collection (what is really held).
- `h.relaunch()` — quit and reopen the app: the renderer reloads and boots on what the fake main
  kept (the saved ui-state, the library), like a real relaunch.
- `h.film(name, action, { everyMs, forMs })` — a filmstrip of an animation (`film/<name>/`).
  Capturing slows the page: never film a step being timed.
- `h.page('__jtH.watchAnimations(true)')` — also record every other animation (the jewel case's
  lid, tray, disc) in each step's `motion.animations`. Off by default (it costs a little per frame).
- `h.backend.override(name, fnOrValue)` — answer an electronAPI method; `h.backend.picks` —
  things picked from the fixture by rule (largest artist, largest playlist, every artist name, …), so every run and
  every size clicks the same things; `h.note(name, value)` — put a fact in run.json.

| Scenario | What it guards |
|---|---|
| `baseline.mjs` | Jake's most-walked route, twice (first visits, then warm): Songs → smart playlists → a playlist → Artists → artist → album → Back → Back → Albums → album → Back → Home |
| `ipod-playlist-wrong-target.mjs` | P0-1: an iPod playlist's Rename… / Delete… never acts on another playlist |
| `pages.mjs` | a screenshot of every primary page (and an artist, an album, iPod lists and playlists) for pixel comparison |
| `nav-identity.mjs` | Step 2: the slide after a same-kind hop (P1-2), Back on a busy machine stays a return with its scroll (P3-2), a search that opened the page already showing (P1-3), Back to a mix, and relaunch on a concert / iPod playlist / mix (P0-4) |
| `library-save.mjs` | Step 3: what a library save costs the renderer (long tasks, frames, memory) and a page change landing on one; run with a real-size library (`tools/save-bench/.out/fixtures`), never `--shots` |
| `quit-flush.mjs` | Step 3: a change made just before quitting reaches main (main's before-quit asks for it) |
| `scroll-restore.mjs` | Step 4: a remembered position on a page whose content comes late (the Record Shop, relaunched with its feed held back), traced every frame from the first (`page-agent.js` `traceScroll`, armed through sessionStorage so it survives the relaunch): the first frame, every move no hand made, and what wheel / keys / Space during the wait do (P1-4) |
| `artists-open.mjs` | Step 4b: Songs → Artists and Songs → Albums, twice each, each as a Chrome trace plus the usual step (P2-1) |
| `artists-click.mjs` | Step 4b: does a click open an artist right after a mouse-wheel scroll (0–400 ms), during a trackpad-style glide (must not) and after it; a 1.5 s scroll's frames (P1-5). Clicks aim at the card's name (the photo's middle holds the hover ▶) |
| `artists-lazy.mjs` | Step 4b: Artists draws real cards near the view first: the same artist at the top after Back-through-the-sidebar and after a relaunch, the A–Z rail and a scrollbar jump at once after opening (no stand-in in view), ⌘F, and screenshots of five artists after a full layout pass (compare two builds pixel by pixel) |
| `artists-fill.mjs` | Step 5: the hand on Artists while its cards are still being drawn: a fast flick (a stand-in ever in view), End then Home (top and bottom reached), End once all is drawn, Tab ×40 (in order), the A–Z rail three times |
| `idle.mjs` | Step 5: five idle minutes on Home: every call to main (count, cadence), long tasks and frames, memory. Needs `--max-seconds 420` |
| `artist-pages.mjs` | Desktop Artist Experience (2026-12-04): 19 artist visits — first visits from a cold launch and by Related chips, Back/Forward, repeats, three rapid hops then Back ×3, a relaunch, offline — against a fake main in its `before` or `after` shape (`RIG_ARTIST_MAIN`). Records every picture the header SHOWED, when the bio / members / related / More from appeared, shifts, and the heap after a full GC (`h.gcHeapMB()`). Side by side: `node tools/renderer-rig/scenarios/artist-pages-report.mjs <before run.json> <after run.json>` |
| `artist-album-pages.mjs` | Pictures of the rebuilt artist and album pages (Brief 275, 2026-12-24): each page's first screen, scrolled and its end, the album's whole credits, the pager. A fake main gives one artist a made-up profile, extras, Top 1000 and album credits; every album gets a drawn cover. Notes say what each page shows, whether the name and title fit, whether anything is cut, and that the album's left column holds still. `RIG_PAGES_ARTIST` / `RIG_PAGES_ALBUM` pick the subject, `RIG_PAGES_BARE=1` gives it nothing to say. Run with `--shots`, at the default size and at `--width 1000`. |
| `artists-list.mjs` | Pictures of the rebuilt Artists list (Brief 275, 2026-12-24): open (the wall, Heavy rotation, New in your library), A to Z scrolled to the letters (tiles, then the index of names), a row pointed at, a row opened and Back, Most played (the chart), a filter typed. A fake main gives ten favourites and a month of plays, made up from the synthetic library. Run at 1440 and at `--width 900` (the smallest window) |
| `qobuz-songs.mjs` | Songs on a Qobuz album: the list opens beside the page (which shrinks), a clicked song says Downloading, a failed load offers Try again |
| `radio-dial.mjs` | Every station wears its FM number on the dial, its preset and the display, in the dial's order, and → goes to the next one along |
| `radio-cover.mjs` | The sidebar's bottom-left cover is the song on the radio while the radio is on, and the library's song again when it is off |
| `cover-flow.mjs` | Cover Flow under a trackpad, frame by frame: one motion per swipe, even steps, no standing still, frames missed. Give it `--art-index`, or the covers are blank |
| `full-set-pause.mjs` | A Full Set's button, on its card and on its page: play starts it and turns to the pause bars, pause pauses it and turns back |
| `ranked-playing-row.mjs` | The Top 1000 and Top 25 row that is playing keeps its rank and movement, with the speaker before them |
| `listening-context.mjs` | what keeping why songs start costs while a song plays (Brief 278), its queue the whole library. `RIG_LISTENING=on` is this Mac's switch on; without it, off, as it ships |
| `search-over-store.mjs` | The Bandcamp page is hidden while the search results are open, and back when they close |
| `search-typo.mjs` | A misspelled artist comes up in the box at the top and in "This page"; the right spelling shows what it always did |
| `home-one-page.mjs` | the Home as one page: the rows in order, the month row (one line, scrolls sideways, opens its playlist), no Made for You and no month sections in the sidebar |
| `ai-music.mjs` | AI Music (2027-01-01): Preferences › AI, the songs that sound AI-made: the list and its words, Keep, the songs kept and Put Back, Delete asked first, and homemini not answering. `AI_MUSIC_LIST=<json>` shows a real answer. |

Main-process repros live with the unit tests (they need no renderer): e.g.
`src/main/__tests__/stream-alac-cache-identity.test.ts` (P0-3, wrong song after an id is reused),
`src/main/__tests__/ui-state-patch.test.ts` (P0-2, settings undone by a concurrent write).

## Files

`main.mjs` (Electron main: window, protocols, boot, results) · `preload.cjs` (exposes the fake
`electronAPI` with the real preload's surface) · `gen-api.mjs` (reads `src/preload/index.ts` +
`src/renderer/types.ts` and writes `.out/api-surface.json`: every method, its kind, a type-shaped
default answer) · `lib/backend.mjs` (the fake main: fixtures, handlers, overrides; methods answered
by a default are listed in every run.json) · `lib/driver.mjs` (input + steps; `h.trace`, Chrome traces) · `lib/art.mjs`
(placeholder artwork) · `page-agent.js` (in-page observers) · `make-fixture.mjs` · `summarize.mjs`
(one run as a table) · `compare.mjs` (medians, before/after) · `pixel-diff.py` (pictures) ·
`trace-summary.mjs` (a trace, by kind of work).
