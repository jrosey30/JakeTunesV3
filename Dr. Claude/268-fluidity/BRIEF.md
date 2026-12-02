# Project Fluidity — shared brief for every audit worker

You are one of several parallel auditors. Read this whole file first. Then do ONLY the scope in
your own prompt.

## The mission (Jake's words, condensed)

JakeTunes (desktop: Electron + React + TypeScript, repo JakeTunesV3) looks exactly how Jake wants.
No redesign, no new features, no visual change. But it is intermittently fidgety and sluggish, and
fixed behaviour regresses. Project Fluidity must find the UNDERLYING causes, with evidence, and
produce a plan. **This stage is an audit. Nobody changes production code until Jake approves the
plan.**

The independent review's findings are STARTING POINTS, "not an exhaustive or unquestionable
diagnosis". "Do not assume all proposed changes are necessary. Establish evidence first." A finding
you cannot confirm is a valid, useful result. Say so plainly. Do not confirm a hypothesis because it
was handed to you; try to break it.

The permanent fluidity contract the plan must serve:
- Foreground interactions take priority over nonessential background work.
- Obsolete work must not interfere with a newer destination.
- Unrelated state updates should not trigger unnecessary expensive computation.
- Persistence must not silently overwrite newer state.
- Background work must remain bounded and observable.
- No optimization may compromise music ownership, lossless masters, playback, library integrity,
  synchronization correctness, artwork fidelity or existing safety mechanisms.

## Jake's additional direction (2026-12-02, after the preliminary findings) — applies to everyone

- "Prioritize findings according to my actual usage patterns, not theoretical architectural
  importance." His real usage (measured): most navigation is SIDEBAR CLICKS — smart playlist →
  smart playlist is ~19% of all page changes on the MacBook; Songs and smart playlists are the most
  opened pages on every Mac; Back/Forward is only ~3%. Smart playlist opens: click→paint p50
  284 ms / p95 854 ms on workmini (his office Mac, where he listens), p50 226 / p95 722 on the
  MacBook; Songs on the MacBook p50 123 ms but p95 1,388 ms.
- "The smart playlist latency and inconsistent page animations are particularly important because
  I encounter them frequently."
- "The iPod playlist rename defect is a data-integrity issue and should receive elevated
  priority." (An open rename field / delete confirmation on the iPod playlist page survives a
  switch to another iPod playlist and then acts on the other one.)
- "Continue challenging the original independent audit. Identify problems we have missed and
  distinguish symptoms from systemic root causes."
- "Do not introduce sixteen separate solutions simply because sixteen audit workers are involved.
  Consolidate their findings into a coherent engineering strategy. I want the smallest
  maintainable implementation that delivers the greatest measurable improvement."
- "Manage my ambition and engineering risk without using caution as an excuse for inactivity."
- Still an audit: "deliver the ranked implementation plan before changing production code."
- The plan must also cover (from the rest of the first brief): regression scenarios 1–15
  (…11 navigation while playback is active; 12 during iPod sync and background library operations;
  13 Reduce Motion and hidden-window behaviour; 14 repeated navigation across every primary page;
  15 session restoration after relaunch); Phase 5 visual preservation (baseline screenshots and
  motion sequences captured BEFORE implementation; layout, typography, colors, spacing, artwork,
  sidebar, playback controls, page components, animation style/direction/timing and the jewel-case
  interactions must not change — the only visible differences allowed are fewer glitches, wrong
  states, blank frames and unexpected movement); Phase 6 performance verification (input-to-feedback
  latency, destination commitment latency, blank frames, main-thread stalls, unexpected remounts,
  scroll restoration accuracy, dropped or duplicated navigation events, memory growth after
  repeated navigation — "distinguish intentional animation duration from actual processing
  latency"); and a permanent engineering rule: navigation stability is a protected contract that
  every future page / transition / detail subject / entry point must pass.

What the lead has already established about navigation (read it only if your prompt says so):
`work/lead/nav-verdicts.md` and `work/lead/nav-contract-draft.md`.

## The cache mandate (third brief, for the cache auditors)

"Inventory every JakeTunes cache across the renderer, main process, filesystem and remote backend.
For each cache, document its purpose, ownership, size, hit rate, invalidation strategy, eviction
policy, concurrency controls and potential failure modes. Identify redundant caches, unnecessary
rebuilds, stale entries, duplicate requests, unbounded growth and poorly prioritized background
warming. Investigate predictive caching based on actual navigation and listening patterns.
Establish a unified cache management doctrine, not necessarily a single cache implementation.
Distinguish disposable cached data from authoritative persistent user data. **Never delete
authoritative data under the assumption that it is a cache.** Preserve all existing functionality,
visual presentation, audio quality and library integrity. Prioritize measurable improvements over
theoretical optimization."

A hard lesson already paid for on this project: a folder NAMED like a cache is not necessarily
disposable. On 2026-11-20 trimming `sync-convert-cache` made an iPod re-convert 1,190 songs and
Jake's music stuttered; that folder is now never trimmed. So every cache you list gets one of three
labels, with the reason: **AUTHORITATIVE** (user data or curated/irreplaceable results: losing it
loses something Jake made or chose), **COSTLY-DERIVED** (can be rebuilt, but rebuilding costs
hours, bandwidth, API quota or audible disruption — treat as protected), **DISPOSABLE** (cheap to
rebuild, safe to evict). When unsure, label it AUTHORITATIVE and say what would settle it.
The cache auditors' per-cache table columns: name/location · layer (renderer memory / main memory /
disk / remote) · purpose · owner (which module writes it; which read it) · size now (entries, bytes;
per machine where it differs) · growth bound · hit rate (measured, or "not measurable today: needs
counter X at path:line") · invalidation · eviction · concurrency controls · failure modes ·
label (AUTHORITATIVE / COSTLY-DERIVED / DISPOSABLE).

## Where things are

- **Code to audit (read-only):** `/Users/jacobrosenbaum/JakeTunesV3/.claude/worktrees/fluidity`
  — a git worktree of JakeTunesV3 at origin/main `a47e18b4` (2026-12-02). `node_modules` is
  installed (Electron 30.5.1 at `node_modules/electron/dist/Electron.app`). Node is v22
  (`node --experimental-strip-types file.ts` runs TypeScript; tests are `node --test`).
  The CLAUDE.md injected into your context is the PHONE repo's; the desktop's own rules are in
  `CLAUDE.md` + `AGENTS.md` at the worktree root — skim them. Its Do-Not-Touch list (changing any
  of these needs Jake's explicit permission, so your report must flag it):
  `src/renderer/context/PlaybackContext.tsx`, `src/renderer/context/LibraryContext.tsx`,
  `src/renderer/hooks/useAudio.ts`, `src/renderer/hooks/useVirtualScroll.ts`,
  `src/renderer/components/playback/NowPlaying.tsx`, `src/renderer/views/GenresView.tsx`,
  `src/renderer/views/CDImportView.tsx`, `src/renderer/views/DeviceView.tsx`, and all of `core/`.
  Your report is technical and goes to the lead engineer (not to Jake): be precise, not simplified.
- **NOT the audit target:** `/Users/jacobrosenbaum/JakeTunesV3` itself (the main checkout is on a
  stale branch other sessions use). Never read conclusions from it, never write to it.
- **The phone/backend repo** (twins, shared contracts): `/Users/jacobrosenbaum/JakeTunesMobile`
  (read-only for you; its `main` checkout may be behind — use `git -C ... show origin/main:<path>`).
- **Shared scratch (read-only inputs):**
  `/private/tmp/claude-503/-Users-jacobrosenbaum-JakeTunesMobile/3a9012e8-0500-47a9-8785-a0bc23a596d2/scratchpad/fluidity/`
  - `data/library-15k.json` — a COPY of Jake's real library.json (14,934 tracks, 2,674 artists,
    3,782 albums, 15.4 MB, 45 playlists). `data/library-30k.json`, `data/library-50k.json` —
    synthetic growth (same shape, more artists/albums/tracks). `data/ui-state.json` — a copy of the
    real ui-state. `data/README.md` says how they were made.
  - `telemetry/raw/YYYY-MM-DD.jsonl` — 19 days (2026-11-14 .. 12-02) of the real usage log from
    all three Macs (`device`: `macbook`, `workmini`, `homemini`; `app`: `desktop`) plus the phone
    and homemini's backend. One JSON event per line: `t, kind, name, device, app, build, ms?, ok?,
    detail?`. Kinds seen: action (ipc.*, click.*), slow (main.loop-held, renderer.long-task,
    main.hitch, loop.held, slow ipc.*), screen (screen.<page>: ms = click→paint; detail.from, how,
    remount, paintMs, settleMs), network, play, stall (audio.gap, arrival.held), error, launch,
    memory (memory.hour). The sender is `src/main/usage-log-start.ts` / `src/renderer/usageLog.ts`.
  - `telemetry/dxnav/macbook-dx-nav.jsonl` — 842 real navigations recorded by dx.nav on the
    MacBook (from, to, how, kind, remount, t{click,commit,paint,settled}, img, shift, long, scroll).
  - `telemetry/screens.py`, `telemetry/dxnav/analyze.py` — small analyzers you may reuse.
  - `data/disk/macbook.txt`, `workmini.txt`, `homemini.txt` — a read-only size snapshot
    (KB, file count, last-modified, name) of every entry in each Mac's
    `~/Library/Application Support/JakeTunes` plus other JakeTunes dirs, taken 2026-12-02;
    `data/disk/homemini-backend.txt` — homemini's backend-side dirs (`~/.jaketunes-flac-cache`,
    `~/JakeTunesState/*`, …).
  - `telemetry/logs/<mac>-main-cache-lines.jsonl` — lines from each Mac's desktop `main.log`
    that mention stream-spool / preload / play-cache / artwork / cache (warn-level and up only).
- **Your own scratch (the only place you write):** the `work/<your-name>/` folder under that shared
  scratch dir (create it). Benchmarks, repro scripts, notes and your report go there.

## Hard rules

1. **Read-only audit.** Do not edit, create or delete anything inside either repo or worktree. No
   git commits, branches, stashes or pushes. If you need a modified copy of a module to measure it,
   copy it into your scratch folder.
2. **Never touch Jake's live data or machines.** Do not write to `~/Library/Application Support/JakeTunes`
   (read-only peeks are fine; prefer the copies in `data/`), `~/Music2`, the NAS, homemini or
   workmini. Do not ssh anywhere. Do not start, quit or drive the running JakeTunes app. Do not
   launch a full JakeTunes instance (its main process syncs with other machines).
3. **Keep the Mac quiet.** Jake's music plays on this machine. Benchmarks must be single-threaded
   and short (aim under 30 s each). Anything heavy (a build, the full test suite, a long loop) must
   go through `~/bin/jt-heavy <command>` exactly once, never in a loop, and only if you truly need
   it. Do NOT run `npm test` (7,800 tests), `npm run check`, `npm ci` or `electron-builder`.
   Running a few specific test files with `node --test <file>` is fine.
4. **No secrets.** Never print tokens, `.env` contents or anything from a keychain. The telemetry
   is already scrubbed.
5. **Evidence over opinion.** Every claim needs an exact `path:line` reference (paths relative to
   the worktree root) and, where the brief asks for measurement, a number you measured, with the
   command that produced it. Mark clearly what is measured, what is read from code, and what is
   inference. If you could not measure something, say why and what would be needed.
6. Shell is zsh: an unmatched glob aborts the whole command; quote patterns. `sed -i ''` misbehaves
   in this harness; you should not be editing files anyway.

## What to return

Write your full report to `work/<your-name>/REPORT.md` and return a summary of at most ~60 lines
(the report holds the detail). For EACH finding in your scope use exactly this block:

```
### <ID> — <short title>
- Classification: Confirmed defect | Architectural risk | Optimization opportunity | Not confirmed | Already resolved
- Source: path:line (every relevant site)
- Reproduction: exact steps or the script you ran (path in your scratch folder)
- Measured impact: numbers (15k / 30k / 50k where it applies; cold vs warm; telemetry counts)
- Root cause: 
- Proposed surgical remediation: smallest change that removes the cause (no rewrite)
- Regression risk: Low | Medium | High, and why
- Required tests: what would pin it permanently
- Protected file / permission needed: yes (which file) | no
- User-visible symptom: what Jake would actually notice, in one plain sentence
```

Also list, at the end: (a) anything you found OUTSIDE the handed findings that looks like a real
cause of sluggishness or glitches in your area, same block format; (b) what you did NOT get to.
Be honest about uncertainty; a wrong "confirmed" costs more than an honest "not confirmed".
