# Project Fluidity — baselines (2026-12-02)

Measured before Step 1 changed anything, on the renderer as it was at `781d21ca` (main at
`a47e18b4` plus the Fluidity docs), with the permanent rig (`tools/renderer-rig/`). These are the
numbers every later step is compared against.

## What was measured

| File | What |
|---|---|
| `timing-before.md` / `.json` | Jake's most-walked route (`scenarios/baseline.mjs`), every page twice (first visit, then warm), at 15k / 30k / 50k songs, 3 runs each, medians. Per step: click→commit / →paint / →settled, long tasks over 50 ms and over 200 ms, long animation frames (LoAF) over 50 ms and over 200 ms, worst frame gap. |
| `pixels-before.json` | Fingerprints (sha256 of the decoded RGB pixels) of a screenshot of every primary page (`scenarios/pages.mjs`, 15k) and of the 13 route screenshots at each size. |
| `frames-before.txt` | `npm run test:frames`: the page slide, forward and back, and Reduce Motion. |
| `ipod-wrong-target-before.txt` | P0-1 reproduced on the old build (the rig's `ipod-playlist-wrong-target.mjs`). |
| `artists-scroll-click-probe.txt` | New finding P1-5: Artists clicks ignored for 150 ms after a scroll (old build). |
| `timing-after-vs-before.md` / `.json` | Step 1 against the baseline, same route, same sizes, 3 runs each. |
| `pixels-after.md` / `pixels-after.json` | Pixel comparison: the noise floor (old build vs itself), every page and every route screen old vs new, and why the three small differences are a scrollbar fade. |
| `frames-after.txt`, `album-open-frames.txt` | Motion test after Step 1; dropped frames while albums open and close (the jewel-case morph), before and after. |
| `ipod-wrong-target-after.txt` | P0-1 on the new build: nothing written to the wrong playlist. |

## Conditions

- MacBook (Apple M5, 10 cores, 24 GB, macOS 26.6.2), display 1512×982 at 2×, 120 Hz.
- Electron 30.5.1 (Chromium 124.0.6367.243), the app's own; window 1440×900, invisible, unfocused, muted.
- Renderer build `index-aUr_R7LD.js` (2,853,363 bytes), production mode, no React profiling.
- Library: the rig's deterministic synthetic fixtures (`npm run rig:fixtures`), 15,000 / 30,000 /
  50,000 songs, 45 playlists; placeholder artwork. No real library, no network, no NAS, no homemini.
- Runs one at a time at normal priority, never under `jt-heavy` (its background priority roughly
  triples every timing) and never while a `jt-heavy` job held the lock. Load average at the start
  of each run is in each run.json (3–5 on this machine during the baseline: other sessions were working).

## How to read the numbers

- **commit / paint**: from the click to React's commit, and to the first frame painted after it,
  from the app's own navigation telemetry (dx.nav).
- **settled**: when the app considers the page done. It includes the app's own 300 ms quiet
  window, so ~300 ms of every settled number is that wait, not work.
- **long >50 / >200**: script tasks over 50 / 200 ms (Long Tasks API), summed over the 3 runs.
- **LoAF >50 / >200**: frames that took over 50 / 200 ms from their first task to their paint,
  summed over the 3 runs. These include style, layout and paint, which the Long Tasks API
  does not see: the Artists page has no long task but one frame of 218 ms (15k) to 717 ms (50k).
- A step that failed shows `ok` below its run count and is listed under its table.

## Where the pictures are

The PNGs are not in git (about 0.45 MB each). Kept on the MacBook in
`~/concert-repair/fluidity-2026-12-02/`:

- `shots/` — every screenshot (old build twice, new build once, route screens at each size), with each run's run.json;
- `runs/` — the run.json of all 18 timing runs;
- `builds/dist-baseline-781d21ca` — the old renderer exactly as measured (`--build` can point the rig at a copy of it), and `builds/dist-step1`;
- `audit-work/` — the audit's raw evidence (`Dr. Claude/268-fluidity/work/`, 220 MB, never committed).

They can also be made again: two runs of the same build give identical pixels on every page
(`pixels-after.md`), so a rebuild of `781d21ca` reproduces them.

## What these runs can't show

- The motion test (`npm run test:frames`) times the page slide only. The jewel-case morph is
  covered by the rig's frame counts while albums open and close (`album-open-frames.txt`), not
  by a recording.
- The fixtures are synthetic: the same sizes as a real library, not Jake's own songs and covers.
  Real-world numbers (V7's usage logs) stay the reference for smart-list timing.
