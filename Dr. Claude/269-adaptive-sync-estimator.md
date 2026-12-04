# Brief 269: Adaptive Sync Estimator (Personal and Alpha)

**Status: REGISTERED, plan only (Jake, 2026-12-04).** Nothing here is built until Jake approves it.
The desktop seven-day verification is running on every Mac (MacBook from 2026-12-04 15:53,
workmini and homemini from 15:47). This plan does not touch the sync or the audio conversion.

Shared by both editions: JakeTunes Personal (this repo) and JakeTunes Private Alpha 0.1. The
estimator is one pure module both apps use, with each edition's own words on screen.

## Why

Gen 1's first full sync (2026-12-04, 631 songs, 320k MP3, FireWire 400, 2001 hard drive):

| | Said | Happened |
|---|---|---|
| Before the sync | "about 9 minutes to 28 minutes" | about 90 minutes of converting alone, then the copy |
| Converting | not counted | 231 songs in 30 min, 434 in 60 min (about 7 songs a minute, ~9 s each, at background priority) |
| Copy, check, song list | the whole estimate | about 11 minutes (6.7 GB; 11.2 MB/s, then 8.2 MB/s with the old-drive pauses) |
| Total | 9 to 28 minutes | 98 minutes (16:01:37 to 17:39:52) |

`firstSyncEstimate` (src/common/ipod-onboarding.ts) divides the list's bytes by 12 MB/s and
4 MB/s. It does not count:
- converting,
- songs fetched from homemini,
- artwork,
- the song list (iTunesDB),
- the read-back check,
- the old-drive write pacing (Brief 260),
- what this Mac or this iPod measured last time.

Nothing records sync timings by phase today: the usage log gets one `ipod.sync` event per sync,
and `last-sync-report.json` / `activity-sync-ledger.jsonl` keep counts, not durations.

## Jake's requirements (2026-12-04)

1. An estimated total before the sync starts.
2. Live recalculation from the real processing and transfer speeds.
3. A progress bar and a time for each phase.
4. A history of measured speeds per computer and per physical iPod.
5. Ranges, never false precision.
6. When something is unexpectedly slow, say so and recalculate.
7. No extra scanning or expensive work.
8. The sync and the audio conversion behave exactly as they do now.

Benchmark predicted against actual on cold-cache, warm-cache, full and incremental syncs, on the
original hard-drive iPods and on the flash-modified ones.

## The phases (as the activity engine already reports them)

The engine already sends progress as `{ phase, current, total, title }` on `sync-progress`
(phases today: `preflight`, `copy`, `verify`, `db`; titles carry "Converting →", "Getting…",
"Preparing"). The estimator names these phases:

| Phase | Work | What decides its speed |
|---|---|---|
| Fetch | songs not on this Mac, from homemini (DeviceView's fetch-first, Brief 263) | network to homemini; bytes |
| Prepare: convert | songs needing a new MP3 / AAC / iPod-safe ALAC, not already in the convert cache or kept by the landed record | this Mac's CPU at background priority; seconds of audio; source kind (CD lossless, hi-res, lossy to MP3) |
| Prepare: the rest | songs that go on as they are; the swap plan | small and steady; per song |
| Clear | wipe or swap-out on the card | per file; drive kind |
| Copy | bytes to write | this iPod's measured write speed on this connection; pacing on old drives |
| Check | the read-back / remount verify | read speed; drive spin-up |
| Artwork | covers (colour iPods only) | images; per family |
| Song list | iTunesDB + playlists written and confirmed | per song; drive kind |
| Finish | seal, eject-ready | fixed |

## Design

### 1. One pure module: `src/common/sync-estimate.ts`

- `planWork(input)`: what this sync will do, in units:
  - songs to convert, as seconds of audio by source kind;
  - bytes to copy;
  - files to check;
  - artwork images;
  - songs in the song list.

  It is built only from what the sync already has:
  - the list's library rows (duration, size, file kind);
  - the swap plan and landed record (kept, moving, staying);
  - the convert cache's file names.

  The convert-cache names cost one `readdir` of the cache folder, which the engine already
  touches. No ffprobe, no hashing, no reading audio. For the estimate before Sync is pressed,
  only the library rows and that one `readdir`.
- `estimate(work, rates)`: per phase and in total, a low and a high, from the rates' spread (see
  §3). Rounded to what a person reads: "about 1¼ to 1¾ hours", "about 20 to 35 minutes",
  "under a minute". Never a single number. Never a second-level countdown.
- `relive(estimate, observed)`: during the sync, each phase's remaining time from its remaining
  work and a blend of the expected rate and the rate seen so far. The observed rate weighs more
  as the phase gets further along. A finished phase shows its real time.
- `delay(observed, expected)`: a phase is "slower than expected" when either:
  - no progress has come for 3× the slowest expected time per unit (at least 60 s);
  - the rate seen over the last 2 minutes is under ⅓ of the low end.

  It returns the reason when the engine's own progress says one: waiting on homemini, the
  old-drive pause, a drive that dropped and came back (Brief 260), or the Mac busy (the convert
  rate falls while another heavy job runs). The new total is shown with "slower than expected:
  <reason>". It is recalculated from the new rate, not stretched.

Pure and clock-injected, so `node --test` runs it, and Alpha imports the same file.

### 2. An observer, never a participant

- Main wraps the `sendProgress` callback it already hands the activity engine. Each event goes
  to the renderer as now, and also to `createSyncTimer()`, which timestamps it and keeps
  per-phase counters.
- Nothing in `ipod-activity-engine.ts`, `buildMp3Mirror`, `buildAacMirror`,
  `buildIpodSafeAlacMirror` or the full-library engine changes.
- A structural test pins that:
  - the engine's files don't import the estimator;
  - the converters' arguments are unchanged.

### 3. History: `sync-timing-history.json` (this Mac's state dir)

- **Keys:**
  - per computer: hostname plus a stable machine id (this Mac's state dir is already per
    computer);
  - per physical iPod: the set-up record's serial, else the ID file.
- **Rates kept:**
  - convert: seconds of audio per second of wall time, by source kind and target format;
  - fetch: bytes per second;
  - copy write: bytes per second;
  - check read: bytes per second;
  - song list: songs per second;
  - artwork: images per second.

  Each rate is kept with the conditions it was measured under:
  - the connection (USB 2, FireWire 400/800, from the set-up facts already gathered);
  - the drive kind (see §4);
  - whether pacing was on.
- **Retention:** the last 20 samples per key, oldest dropped. Written once, when the sync
  ends — finished, failed or stopped. A stopped sync keeps the phases it finished.
- **Never written:** on the iPod, the NAS or homemini.
- **The spread** is the 20th to 80th percentile of the samples. Below three samples it falls
  back to the prior (below) and widens it.
- **Priors** (before any history), a small table by hardware family × drive kind ×
  connection:
  - copy speed: e.g. a 1G on FireWire 400 with its hard drive, a mini on USB 2 with its
    microdrive, a flash-modded mini or Video, a nano;
  - convert rate per Mac model: Apple silicon vs Intel.

  Every prior is replaced by measurement after one sync.

### 4. Hard drive or flash, without a new scan

- **From facts set-up and the plug-in check already read:** the SysInfo family and
  generation, the card's capacity against that model's original sizes, and what `diskutil
  info` reports for "Solid State". Examples:
  - a 128 GB mini is a flash mod;
  - a 10 GB 1G is its hard drive.
- **When the facts disagree or say nothing:** the drive kind is "unknown". The first sync's
  measured write speed settles it for that iPod.

### 5. On screen

- **Set-up strip:** before the first sync, the total range replaces `firstSyncEstimate`'s
  line. The five-song test (Brief 266 follow-up) gets its own small estimate.
- **Device page sync box:** the phase steps it already draws (Get ready, Clear, Copy, Check,
  Song list, Finish) each get a time range under them, and the total sits beside the elapsed
  time. ⚠️ DeviceView is do-not-touch: the per-phase times need Jake's approval for that file,
  or go in the step strip component it renders.
- **The activity bar:** one line, "Gen 1: about 40 to 55 minutes left".
- **Alpha:** the same numbers, its own plainer words.

### 6. Both editions

The pure module and its tests are one file in both apps: a twin, pinned by sha256 in each
app's test, as the music-man files are. The observer and the history file are each edition's
own, because the state dirs differ. Alpha's plan (Private Alpha 0.1, Step 0) lists this as a
shared component.

## Benchmark

Measured by the recorder (Phase 0) on real syncs, never by deleting caches. The convert cache
is never trimmed to make a cold run (Jake, 2026-11-20: deleting it made the punkPod re-convert
1,190 songs and music popped). Cold-cache data comes from syncs that are cold anyway:
- first syncs;
- a format change;
- a new list;
- a cold-cache simulation that replays a recorded timeline with the cache hits removed.

| Device | Drive | Connection | Full | Incremental | Cold cache | Warm cache |
|---|---|---|---|---|---|---|
| Gen 1 (1G, 10 GB) | original hard drive | FireWire 400 | 2026-12-04 (this sync, cold) | next weekly sync | ✓ | next resync |
| Y2KPod (3G, 40 GB) | original hard drive | FireWire/USB | next resync | weekly | when its profile changes | weekly |
| Original, punkPod (minis) | flash mods (128 / 256 GB) | USB 2 | next resync | weekly | ALAC: no converting | ✓ |
| iBANDCAMP (Video, 256 GB) | flash mod | USB 2 | next resync | weekly | ALAC | ✓ |
| IndieSleaze (nano 2G) | flash (native) | USB 2 | next resync | weekly | AAC 256 | ✓ |

Scored per sync:
- Did the range given before the sync contain the actual time?
- The median absolute error of the middle of the range.
- The live estimate's error at 10 / 25 / 50 / 75 % done.
- How long an unexpected stall took to be named.
- The cost: the estimator's own CPU and disk time, which should be under a second for a whole
  sync.

Target: the range before the sync holds the real time on 8 of 10 syncs once an iPod has three
syncs of history. Until then the range is wider, and says so ("first sync on this iPod: rough").

## Phases (each its own PR, after Jake's approval)

0. **Recorder only.** The observer and the history file, nothing on screen. Two weeks of real
   syncs on every iPod give the priors and the benchmark's baseline.
1. **The estimate before Sync.** The pure module, priors from Phase 0, the set-up strip and the
   Device page total.
2. **Live per-phase times and the delay notice.**
3. **Benchmark report**, against the table above.
4. **Alpha:** the shared module, its words, its own history.

## What does not change

- The sync engines, the converters, their settings and their order.
- The convert cache: never trimmed, never pre-warmed by this work.
- No new ffprobe, hashing or scanning.
- What is written to the iPod.

## Data from 2026-12-04 (Gen 1, cold cache, full)

- Test sync (5 songs): pressed about 15:54, sealed 15:55:17.
- Full sync: pressed 16:01:37; 631 songs, all converted (cold), full copy ("626 of 631 songs are
  changing, so a full copy is simpler").
  - Convert, 87 min (16:01:37 to about 17:28:55):
    - 231 / 631 at 30 min, 434 / 631 at 60 min, 631 at about 87 min;
    - about 7.3 songs a minute: ~8.3 s of wall time per ~4 min song, roughly 29× real time at
      background priority on the MacBook.
  - Copy, 6.7 GB:
    - 513 MB at 17:29:36, 3,898 MB at 17:34:37, 6,356 MB at 17:39:37;
    - 11.2 MB/s, then 8.2 MB/s.
  - Check and song list: under a minute.
  - Sealed 17:39:52: 631 landed, 0 copy errors, 0 left off, 1 verify pass.
- **The estimate missed by about 3.5× to 11×**, and converting was 89 % of the time. A warm-cache
  resync of the same list would be about the 11 minutes of copying alone.
- Follow-ups seen on the same run, not built:
  - Sync refused for the test showed "The sync stopped", not its reason.
  - The set-up strip still said "Press Sync Gen 1 to put the rest on" after the full sync sealed,
    until it was looked at again.
