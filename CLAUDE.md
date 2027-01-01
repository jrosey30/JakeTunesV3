# JakeTunes V3 — Project Rules

## What This Is
A desktop iTunes replica for macOS built with Electron + React + TypeScript.
Vision: 2006 iTunes shell, 2040 brain inside. Every interaction must feel
intentional and finished. This is a personal app — polish matters as much
as functionality.

---

## Enforcement (2026-08-16 — rules are MACHINE-CHECKED now)

Jake: "all code rules need to be iron clad." The rules below are no longer
advisory prose — the load-bearing ones are enforced:

- **`npm run check`** — both tsconfigs at ZERO errors + the full test
  suite. This is the gate; run it before claiming anything works.
- **`tools/pre-commit`** (install once per clone: `./tools/install-git-hooks.sh`)
  blocks any commit that fails `npm run check`, and blocks staged
  **Do-Not-Touch** files unless you commit with `PROTECTED_OK=1` — which
  means you have Jake's explicit permission, not that you want to skip the
  dialog. `SKIP_CHECKS=1` is the emergency hatch and prints a loud mark.
- **`src/main/__tests__/structural-rails.test.ts`** — BANS (renderer
  dialogs, raw `ipcMain.handle` outside the registrar), RATCHETS
  (index.ts line count and silent-catch count are locked and may only
  shrink), and WIRING locks (doctrine functions must have live call
  sites). If a rail fails your build, the answer is almost never to edit
  the rail.
- The nightly auto-push robot commits without `--no-verify`, so its 23:00
  push is gated by the same hook: a tree that fails checks stays local
  and notifies instead of propagating breakage.

New sessions: run `./tools/install-git-hooks.sh` before your first commit.

---

## Diagnostic capture

When a bug or issue needs investigation, run `./scripts/vern "brief context note"`
from the repo root. It produces a single markdown file in `diagnostics/`
containing repo state, build health (tsc error counts), code structure, and
recent activity. Upload that one file to the AI advisor instead of running
individual grep/sed/cat/git/tsc commands manually.

The context note is optional — `./scripts/vern` alone works fine. Each run
is timestamped, so multiple captures in a session don't overwrite each other.
Diagnostics output is gitignored.

See Brief 017 for the v0 design. Future versions will add dev console
capture, screenshot integration, and live terminal tailing.

---

## Platform Rules — Electron Renderer (CRITICAL)

These APIs are silently blocked or broken in Electron renderer processes.
**Never use them. No exceptions.**

- `window.prompt()` — returns null silently. Use inline React input components instead.
- `window.alert()` — silently blocked. Use the existing `ConfirmDialog` component.
- `window.confirm()` — silently blocked. Use the existing `ConfirmDialog` component.
- `localStorage` / `sessionStorage` — use `electron-store` or IPC to main process instead.
- `navigator.clipboard` — use Electron's clipboard module via IPC instead.

**Before using any browser API, ask: "Does this work in Electron's renderer process?"**
If unsure — use IPC to main process, or check the existing codebase for the established pattern.

**Lint check:** If you add any of the above, the build will catch it. Run:
```bash
grep -r "window\.prompt\|window\.alert\|window\.confirm" src/renderer/
```
Zero results is the only acceptable output.

---

## React Hook Rules

**Never place a useEffect before the useState declaration of any variable
in its dependency array.**

Toolbar.tsx is 500+ lines with state declarations scattered throughout.
Before placing any new useEffect, scan downward from the proposed location.
If any dependency variable is declared below that location, move the
useEffect down until it is after all its dependencies. Violation causes
a JavaScript Temporal Dead Zone crash — grey screen, error boundary,
no useful console message.

**Every cancel/undo/stop path must reverse all side effects of the
corresponding start path.**
- If start fades volume → cancel must restore volume
- If start sets a ref → cancel must clear the ref
- If start sets a loading flag → cancel must clear the loading flag
- If start assigns an audio element → cancel must pause and null it
Audit cancel paths against start paths before submitting any fix.

---

## Brief & Build Rules

**Do not use browser dialogs for user input.** For any text input from the
user (naming a playlist, renaming, entering a search term), use an inline
React `<input>` component rendered in the UI — not a native OS dialog.

**Specify useEffect placement by line number or by dependency declaration,
never by proximity to another hook.** "Place alongside the X useEffect"
is not an acceptable location instruction in this codebase.

**Icon sizing must be specified as a ratio to the container, not just
absolute pixels.** "20×20 icon in a 28×28 button" is acceptable.
"20×20" alone is not — it will require correction rounds.

**Color and style specs must include a hex value and a visual reference.**
"Make it pop" is not a spec. "#e0812e with double-layer box-shadow glow"
is a spec.

---

## Code Hygiene — Twins, Destructive Ops, Sweep Before Ship

These rules exist because they have already been violated in costly ways.
See `docs/postmortems/2026-04-25-verify-repair-cascade.md` for what
happens when they aren't followed.

**Twin/sibling discovery is mandatory before declaring a fix done.**
When fixing any function named `normalize`, `compare`, `match`,
`canonicalize`, `dedupe`, `serialize`, `parse` — or any function whose
behavior is shared across language boundaries (Python ↔ TypeScript) —
grep the whole tree for implementations of the same name *before*
running any build:

```bash
grep -rn "function <name>\|const <name>\|^def <name>" src/ core/
```

If a twin exists, fix it in the same commit. Shipping one side of a
twin pair is the most expensive failure mode this codebase has seen.

**JakeTunesMobile is a twin surface for the brain.** Desktop is the
source of truth for mix / RAG / embedding behavior. Daily mixes,
decade gates, orbit quality floors, and `embeddings.bin` load semantics
MUST stay in lockstep with JakeTunesV3 — see
`src/common/mix-brain-twin.ts`. Generating tapes on homemini from soft
cosine alone while desktop hard-gates the same decision is a twin
violation (2026-08: Turnstile on a 1970s tape; RHCP in a Ginga orbit).
When you change a listed desktop file, the Mobile paths in that
contract file are updated in the same change set (or the change is
explicitly incomplete). Safety-net filtering on desktop hydration does
not replace generation-time twinning on Mobile.

**Twin functions must declare each other in code.** Any function with
a twin in another language **or repo** (Python ↔ TypeScript, or
JakeTunesV3 ↔ JakeTunesMobile) carries a `⚠️ TWIN: <path>` comment on
both sides, naming the file and reason. The first thing the next
editor sees is the link to the other implementation.

**Destructive operations may not gate on text comparison.** Deletion,
overwriting, sync abort, or any other irreversible/blocking operation
must gate on **identity** — binary fingerprint (`audioFingerprint`),
content hash, stable ID, exact path. Not on whether two strings
happen to normalize equal. If text comparison is the only signal
available, the operation requires explicit per-item user confirmation.
The verify-and-repair feature violated this rule and deleted user
tracks because "Pt." didn't equal "Part."

**Removing a feature requires a problem-space audit.** Before deleting
an IPC handler, menu entry, or feature module, list the sub-problems
that feature was solving and confirm each one is either still covered,
explicitly out of scope (with user sign-off), or replaced in the same
change. Don't orphan a sub-problem the user will hit five minutes
later.

**Sweep before ship.** Before `npx electron-builder`:
- Grep for related code paths (named twins, shared regex constants,
  shared comparators).
- Re-read the edited file end-to-end.
- Check that any new field on a `Track`, IPC type, or reducer action
  is consumed everywhere it needs to be.

The cycle is **edit → grep → reread → build → install**. Skipping
the middle two makes the user the test suite.

---

## Version numbering (don't inflate)

**`4.X` (minor) = feature milestone.** A new capability the user
notices. `4.5` = Bandcamp + squid stores with download → library
pipeline. Bump the minor when the *story* of the app changes, not
when code does.

**`4.X.Y` (patch) = real shipped bug fix on top of an
already-distributed build.** Only bump when:
1. A build was already handed to / installed by the user, AND
2. The fix is meaningful enough that the version label needs to track
   "before this fix" vs "after this fix" for future debugging.

**Dev iterations during one feature cycle stay on the same version.**
Rebuild the same dmg over and over; the version doesn't move. Five
fixes in an afternoon while the user is testing on the same dmg
filename = still the same version. Bumping every commit produces
version inflation that erodes the meaning of the number.

**Semver constraint:** electron-builder requires `X.Y.Z`. So `4.5`
is referred to colloquially but the package.json string is `4.5.0`.
The About dialog reads `4.5.0` — same thing.

When in doubt, don't bump. The user will tell you when a label
matters.

---

## Do Not Touch (without explicit permission)

These are working correctly. Do not change them unless a brief explicitly
says to and explains why:

- `src/renderer/context/PlaybackContext.tsx`
- `src/renderer/context/LibraryContext.tsx`
- `src/renderer/hooks/useAudio.ts`
- `src/renderer/hooks/useVirtualScroll.ts`
- `src/renderer/components/playback/NowPlaying.tsx` (scrubber drag logic)
- `src/renderer/views/GenresView.tsx`
- `src/renderer/views/CDImportView.tsx`
- `src/renderer/views/DeviceView.tsx`
- `core/` directory (Python and Swift — do not touch)

---

## Commit Rules

- Commit all prior uncommitted work before starting any new brief
- Polish work and feature work belong in separate commits
- A commit that mixes both makes the diff unreadable and the do-not-touch
  list unverifiable

---

## Testing Rules

- **P0 (Blocker):** App crashes, data lost, wrong output, security issue, or
  silent Electron API failure. Fix immediately before anything else.
- **P1 (Must fix):** Feature broken. Fix before moving on.
- **P2 (Should fix):** Cosmetic issue affecting usability. Fix in current session.
- **P3 (Nice to have):** Log it, do not block progress.

**Smoke test after every session:** Before closing, verify these basics:
- Every button in the sidebar does something when clicked
- Playback controls respond on first click
- Get Info modal opens, fields are editable and text is selectable
- DJ Mode starts and stops correctly, volume restores on cancel
- DJ sidebar button glows orange when DJ Mode is active

---

## Engineering Standards — Project Fluidity (2026-12-03)

Earned in Project Fluidity (`Dr. Claude/268-fluidity/`, Steps 0–5). Each rule names the defect it
prevents and the check that holds it. A change in one of these areas is not done until its check
passes. The rig is `tools/renderer-rig/` (README there); `npm run check` stays the commit gate.

### 1. Navigation identity and consistency
- A page's identity is view + subject (`renderer/keptView.ts` `viewTransitionKey` / `locationKey`).
  It is the React key, the history entry, the slide decision, the scroll key and the dx.nav row.
  Never decide by view alone (P0-1: a rename typed on playlist A was saved onto B).
- Every page with a subject (playlist, smart playlist, iPod playlist, concert, mixtape, mix, artist,
  album) carries it in the key. Dialogs acting on a subject (rename, delete) capture its id when
  opened and close when the subject changes.
- Back/Forward intent binds to the destination's key (`navIntent.ts`), never to a timer.
- **Every new page, subject, transition or entry point passes `scenarios/nav-identity.mjs` and
  `scenarios/ipod-playlist-wrong-target.mjs`**, relaunch cases included.

### 2. Non-blocking background processing
- Renderer: nothing over 50 ms on the main thread that the person didn't ask for; nothing over
  200 ms ever. Big pure work goes to a worker (`workers/libraryPack.worker.ts`) or to idle batches
  inside React transitions (`artistsLazy.ts`). The known exceptions, measured and accepted for now
  (the save's copy to its worker at 30k / 50k, Artists' idle layout pass at 50k) are on the backlog
  in `Dr. Claude/268-fluidity/COMPLETION.md` §5; a new one needs the same.
- Main process: nothing that can block the thread that answers IPC and `ipod-audio://` (big JSON
  parse/stringify, hashing, a stat on a network mount). The library save runs on a worker thread
  (`library-save-worker.ts`).
- One run at a time for background jobs, owned before the first `await` (`main/single-flight.ts`
  `singleFlight`; P4-1: two brain pulls read homemini's files twice). A writer that saves the whole
  of something on every change coalesces (`latestWins`).
- A poll is cheap when nothing changed (`cd-poll.ts`: no process per poll); a poll that can hang
  shares one look and has a budget (`ipod-mount-check.ts`).

### 3. Library persistence and crash recovery
- `library.json` is written only through `main/library-save.ts`: one chain in arrival order, the NAS
  copy latest-wins, the bytes from `common/library-file.ts` (byte-identical format).
- Never weaken: saves-locked, stale-base and newer-on-disk refusals, the shrink refusal, staging
  `library.json.partial.json` + fsync + rename + directory fsync, verify-by-hash + heal, tombstones,
  the 30-minute snapshot. Crash recovery reads `.partial.json` / `.new`: nothing deletes them.
- Quit flushes the renderer's pending save; under sustained edits a change reaches disk within
  ~2 s (`renderer/librarySaveTiming.ts` `SAVE_MAX_WAIT_MS`).
- Checks: `library-save.test.ts` (durability: kill mid-write, NAS away, thread death…),
  `library-save-timing.test.ts`, `backup.test.ts`; rig `quit-flush.mjs`, `sustained-edits.mjs`,
  `library-save.mjs`; main-process cost `tools/save-bench`.

### 4. Cache ownership, identity, retention and eviction
- Every store is labelled AUTHORITATIVE, COSTLY-DERIVED or DISPOSABLE, with its owner and bound
  (`Dr. Claude/268-fluidity/step5/stores.md`). A new store gets a row there.
- A cache key carries content identity (fingerprint, or path + size + mtime), never a reusable id
  (P0-3: the ALAC cache served another song under a reused id).
- Bounded: owner, cap and eviction order declared; unbounded only as a deliberate, written decision.
- Automatic deletion only of DISPOSABLE data and only by rule (`temp-sweep.ts`: a day old AND
  empty, superseded or cut off). **Never automatically:** backups of any kind (whole, cut off or
  empty: reported instead, Jake 2026-12-03), `.bak` files, `sync-convert-cache`, artwork, crash
  recovery files.
- Atomic JSON writes go through `writeJsonAtomic` (unique staging, removed on failure). No
  hand-rolled tmp + rename (P4-2: 14,282 orphaned files).
- A negative answer that costs network is remembered (`artwork-misses.ts`).

### 5. Rendering scalability
- A page's first frame must not grow with the library beyond its own data processing: draw what is
  near the view (virtualized lists; Artists' landing window, one-element stand-ins, idle fill),
  `content-visibility` for sections off screen.
- Bar: a page's longest frame on opening comparable to Albums at 15k / 30k / 50k (2026-12-03:
  Albums 64–73 / 102–107 / 156–159 ms; Artists 83 / 118 / 179 ms).
- A lazy page keeps exact behaviour: it comes back to the same item (`useScrollPersistence`
  `ScrollAnchor`), jumps draw first and re-align before the paint (`pinIntoView`), its real geometry
  is restored in idle time (Artists' layout pass), End and Home reach the ends.
- Memoize per section / row so a background batch re-renders only what it touched.

### 6. User input takes precedence over background operations
- The hand wins: any wheel, press, touch or key ends a scroll restore (`useScrollPersistence`), a
  jump's re-alignment and End/Home following; nothing moves under it afterwards.
- A click during a View Transition is never lost (`clickRescue.ts`: the page fade and the jewel
  case's disc morph), delivered once; a click on content still changing is dropped.
- A guard that blocks input while something moves ends when the movement ends (Artists: 50 ms of
  rest), not after a fixed long delay (P1-5: clicks dropped 150 ms after the page had stopped).
- Background batches yield (transitions, `requestIdleCallback`); idle passes wait while the page
  scrolls or is hidden.

### 7. Animation and visual preservation
- Performance work changes no pixel, timing or easing unless Jake asked for it. Proof before merge:
  `pixel-diff.py` on `scenarios/pages.mjs` shots taken the same day (the Music Man's line changes
  daily), `scenarios/jewel-case.mjs` motion (every View Transition layer, duration, easing,
  keyframes) and `motion-rules.test.ts`.
- Run the same build twice for the noise floor before calling a difference real.

### 8. Mandatory behavioral regression testing
- Reproduce first: a defect gets a failing test or rig scenario on the current build before the fix.
- Before merging a change to navigation, rendering, persistence, caches or background jobs: the rig
  scenarios that cover it (README lists each) and every unit test that reads the changed files. CI
  runs the unit tests; the rig runs locally (it needs Electron and a display).
- A new rule is mutation-checked: break it, see a test fail.
- Rig pitfalls: aim an artist click at the name (the photo's ▶ plays); `compare.mjs` reads
  `<label>-<size>-<n>` folders, so use a fresh label; long scenarios need `--max-seconds`.

### 9. Performance testing at 15k, 30k and 50k songs
- Fixtures: `npm run rig:fixtures`. Timing route: `scenarios/baseline.mjs` ×3 at 15k and ×2 at 30k
  and 50k per build, `compare.mjs` before / after. Where a frame's time goes: `h.trace` +
  `trace-summary.mjs` (script, style, layout, paint, image decodes, CPU profile).
- Main-process save cost: `tools/save-bench` on a copy of the real library and its 30k / 50k
  scalings, at normal priority (never under `~/bin/jt-heavy`).
- Budgets: no frame over 200 ms on the timing route at any size; main-process blocking under 20 ms
  per save at 15k; a page whose first frame grows with library size needs a measured reason.

---

## Proving ground, then simplify: Personal and Alpha (permanent, Jake, 2026-12-04)

Jake: "Personal is the proving ground. Alpha inherits mature, validated functionality without
unnecessary experimental procedures." Registered the day Gen 1 (a 2001 iPod) synced 631 songs
after a five-song listening test. That was the second big breakthrough, after the mini reached
its 500 / 1000 song targets reliably.

**The rule.** New behaviour is engineered thoroughly in Personal first: tests, instrumentation,
extra checks, a test on the real device, Jake's confirmation. Once it is proven, its workflow is
reassessed on purpose. The extra steps that development needed don't stay forever by default.
Alpha gets the proven, simplified version, never the experimental procedure.

**When a feature is proven, look for:**
- verification steps that repeat what another check already proves;
- disk reads and writes nobody needs (re-reading, re-hashing, re-writing unchanged files);
- calculations and conversions done more than once (cache by content identity, Standard 4);
- confirmations that ask what is already known;
- waiting periods that no longer protect anything;
- compatibility knowledge already established that can be reused instead of re-proven. One
  example: an iPod's `verifiedFormats` means the five-song test never runs again for that format
  on that iPod;
- checks that can safely run in the background instead of in front of the person.

Apply what is found to both editions where it fits.

**What never goes:**
- Essential data protection: the library save rules (Standard 3), backups before a write,
  tombstones, the iTunesDB backup, the shrink refusal, never trimming the convert cache.
- The rule that different hardware or firmware is NOT assumed to behave the same without
  evidence. A proof covers the device, format and firmware it was made on. Example: Gen 1's MP3
  proof does not prove another 1st-gen with another firmware, and an AAC proof on the nano does not
  prove AAC on a Video.

**How it is planned:**
- Every brief that ships new device or data behaviour says what it adds for proving and when that
  is reassessed: after which evidence, on which devices.
- A simplification is its own brief. It names the safeguard, the evidence that made it redundant,
  and what still protects the data. It is reviewed like any change, with tests showing the
  protection that remains.
- Do not confuse thorough initial engineering with permanent operational complexity. The goal is
  steady improvement in speed, simplicity, reliability and autonomy.

No implementation comes from this section by itself; it shapes future plans.

---

## Streaming / workmini playback (CRITICAL)

See `docs/postmortems/2026-08-11-workmini-playback-smb.md`.

On any machine with `library.streamRoot` set (workmini's cache-farm) or
`library.streamSource=homemini`:

- **Playback goes through homemini HTTP first** — same path as the phone.
- **Never** put SMB / `streamRoot` / symlink-follow / `realpath` of those
  links on the `ipod-audio://` hot path. When the mount wedges, the player
  hangs in the kernel with no useful error.
- If homemini is down, **fail closed** (404 + boot warning). Do not "fix"
  by reading the NAS.
- Policy lives in `src/main/stream-playback.ts`. Source-shape locks live in
  `src/main/__tests__/stream-playback-path.test.ts`. If those tests fail,
  the path changed on purpose or by accident — decide before updating them.

---

## Architecture Notes

**State communication between Toolbar and AlbumArtPanel:**
These components are in separate React tree branches (toolbar vs sidebar).
They communicate via CustomEvents on `window`:
- `toggle-dj-mode` — fired by AlbumArtPanel to start/stop DJ Mode
- `dj-mode-state` — fired by Toolbar when `djModeActive` changes (detail: `{ active: boolean }`)
- `musicman-dj-cancel` — fired when DJ Mode is cancelled by user track selection
- `musicman-speaking-start` / `musicman-speaking-end` — fired by Music Man speech events
- `musicman-dj-transition` — fired by useAudio when auto-DJ needs to transition
- `musicman-dj-set-ended` — fired by useAudio when the DJ set queue is exhausted

Do not lift DJ state to a shared context — the CustomEvent bridge is intentional
and keeps Toolbar's internal state self-contained.

**Toolbar.tsx is the most complex file in the codebase (~500 lines).**
It manages: transport controls, now-playing pill, volume, DJ one-shot comments,
auto-DJ mode, DJ Mode (Spotify-style set), AirPlay device selection, queue toggle,
and search. Be surgical when editing it.

---

## Out of Scope (current phase)
- AirPlay auto-detection via Bonjour/mDNS
- Intel Mac universal binary testing
- Listener profile data in Get Info modal
- Double-click to rename playlists (deferred)
- Select-all on playlist input focus (deferred)

---

## Plays that stay, and Recently Played (Brief 283, 2027-01-01)

- **Counters only go up at launch.** `common/play-counters.ts` `keepCounter`: playCount, lastPlayedAt
  and skipCount take the higher of the library's and the override's. The overrides hold the count as of
  the song's last finish on this Mac; laid over the library as they were, they undid every play an iPod
  had brought home since. Every other field is Jake's edit and the override stands.
- **The lost ones are put back once** (`main/ipod-plays-restore.ts`, 45 s and 6 min after start): read
  from the iPods' ledgers, only plays that came home after the override's last Mac play, absolute numbers
  written to `ipod-plays-restored.json` (with what stood before) before they are sent, so a quit halfway
  can't add twice. A record that won't read stops it.
- **Recently Played shows what was listened to, finished or not.** `common/recently-heard.ts`: 30 s, or
  half of a short song (⚠️ TWIN of the phone's `playCountThreshold`), counted in seconds that
  sounded. It is a time, never a play: nothing in those files may write a count, a play event or the
  library (`recently-heard.test.ts`).
- **Last Played is a column on Recently Played always, and anywhere else only if he turns it on**
  (`columnState.ts` `LIST_COLUMN`, colsV 6).
- **The EQ makes its own room** (`renderer/audio/eqRoom.ts`): the preamp gives back the curve's loudest
  point plus 1.5 dB, so a boost can't square a song off at full volume. One level, no limiter; EQ off
  takes nothing.
- **Stereo Width is after the EQ and moves only the side** (`renderer/audio/stereoWidth.ts`, 2027-01-01;
  ⚠️ TWIN of the phone's `bandSplitWiden`). It did nothing from August to here. The song goes straight
  through and width adds its difference beside it, left plus and right minus, so the middle and a mono
  speaker get the song sample for sample. Never add split bands back into the song. Off, it isn't
  connected. Its room (up to 2.5 dB at a full slider) is shared with the EQ's, never added to it.
  Headphone Crossfeed is gone (Jake: "take crossfeed out").
- **No machine names on screen.** The one network word is "Offline" (`plain-words.test.ts`).
  DeviceView is exempt until Jake says it may be touched.

## The Music Man answers when asked, from facts (2026-11-13)

Jake, on an album page that read "I don't know Twisted Teens…": "music man
cant suck at knowing the twisted teens. he also should only give his opinion
if i ask. make it work off of the mic button."

- **No page writes or shows a take.** `get-album-take` and the album page's
  box are gone. His opinion comes from the mic button (and the chat drawer).
- **The mic asks about the page Jake is on** (`renderer/musicManSubject.ts`):
  an album, an artist, a playlist, an iPod's list; anywhere else, the song
  playing. Main gathers what the app already knows about it
  (`main/music-man-gather.ts`: library rows, brain descriptors, homemini's
  artist profile, album credits / personnel / history, Top 1000, iPod lists,
  who sent it) and lays it out as facts (`common/music-man-packet.ts`).
- **He never says he doesn't know something in the library**
  (`common/non-answer.ts`): such a reply is thrown away, he is asked once more
  (once, never more) with more to go on, and failing that the checked facts
  are said plainly. Nothing he says through the mic is kept on disk. The rule
  looks for the claim itself: not knowing, by the speaker, about the subject's
  own names or a word standing for them. "I've never heard a band commit this
  hard" is an opinion; "Never heard of them" is not. Where it can't tell, the
  small model is asked one yes/no. `scripts/non-answer-eval.ts` measures both.
- **A typed question about something else is answered as asked.** If it names
  another artist or record in the library, the facts are for that one. If it
  names something Jake doesn't own, "never heard of them" is an honest reply
  and stands.
- **What the app found is data.** Biography, history, press and song
  descriptions go into the prompt inside `<reference>` tags with their angle
  brackets removed, and the prompt says nothing inside is an instruction.
- **One thing about a friend leaves the Mac:** the first name of whoever sent
  a song ("Sent to him by: Lorin"), to the model provider, with the packet.
- **Larry may add one line** after him (`main/music-man-ask.ts`): only when he
  has one, rate-limited, off in Settings → AI → "Larry chimes in".
- **Twins.** `common/non-answer.ts`, `music-man-packet.ts` and
  `music-man-ask-prompt.ts` are the same files, byte for byte, in
  JakeTunesMobile `backend/src/util/`. `music-man-twins.test.ts` pins their
  sha256 in both repos.
- To hear how he sounds on real records: `node --experimental-strip-types
  scripts/music-man-eval.ts` (writes a Markdown file; speaks nothing).

## Concert posters (2026-11-06)

One image per show, on every surface, in one 961:1292 frame, whole, never
cropped; what it leaves over gets a matte from the poster's own edge colour;
nothing is drawn on top. `src/common/concert-poster.ts` is the rule.

- A poster sits under its OWN artwork key (`concert poster|||<band> · <show>`),
  with its bare hash in `concert.poster`, its source in `concert.posterSource`
  (`jake-pick`, `gig-poster`, `film-one-sheet`, `built`) and its matte in
  `concert.posterMatte`. **Never `setCustomArtwork` for a poster:** it writes the
  album's key, which is how Unplugged and Stop Making Sense lost their covers.
  The merged row's `(live set)` key points at the poster.
- A built poster is one flat JPEG, made once, at declare time
  (`ensure-concert-poster`), or headlessly with
  `scripts/concert/concert-posters.mts build`. It draws through `osascript` +
  AppKit (`src/main/concert-poster-render.ts`): no window, and Homebrew's ffmpeg
  has no drawtext.
- `scripts/concert/concert-posters.mts migrate` moved the 13 shows declared before
  the rule. It has a dry run, backs up, and is safe to run twice. A run that stops
  part-way leaves `backups/concert-posters.in-progress.json`; run it again and it
  finishes, keeping the first backup. Quit the app first: it holds live-sets.json
  and the artwork index in memory.

## The playlists on each iPod (2026-11-14)

Jake approved ~/concert-repair/ipod-playlists-plan.md: "default playlists on top,
on the go, then the per ipod playlists in a to z order".

- **Where:** under each iPod's row in the sidebar's iPODS section
  (`components/sidebar/IpodPlaylistsTree.tsx`). The triangle left of the iPod
  opens it; opening the iPod or one of its playlists opens it too. Each opens
  `views/IpodPlaylistView.tsx` (view `'ipod-playlist'`, subject in
  `renderer/ipodPlaylists.ts`).
- **Defaults** are the sync's own code run on the iPod's list
  (`renderer/utils/ipodDeviceDefaults.ts`: `assembleSyncPlaylists` +
  `devicePlaylistSet`), so they are exactly what the sync writes: the iPod's own
  list only on the Original (the Top 1000), the 90% rule on every one.
  Read-only, like On-The-Go.
- **Twins:** `common/ipod-device-playlists.ts` is byte for byte JakeTunesMobile
  `backend/src/util/ipodDevicePlaylists.ts`, and
  `src/main/__tests__/fixtures/ipod-default-playlists.fixture.json` is the same
  file there; both repos pin both sha256s (`ipod-playlist-screens.test.ts`).
  homemini names the same defaults for the phone (`GET /api/ipod-playlists/defaults`).
- **Jake's own** go through `main/ipod-playlists-outbox.ts`: on this Mac's disk
  first (`ipod-playlists-pending.json`), one lock, `writeJsonAtomic`, one send at
  a time per iPod, cleared only if unchanged (`rev`), a "put it on the iPod too"
  sent before the playlists. homemini's 409s HOLD the playlist and ask
  (`not-on-ipod`: "Add it to punkPod too?"; `name-taken`: rename). A full iPod
  takes the song back out and says so on the playlist. The Original never takes
  a song by hand. `renderer/ipodPlaylistAdd.ts` is the one way songs are added
  (sidebar drop, "Add to <iPod> Playlist ▸" on every song menu, the page).

## The artist page and the album page (Brief 275, 2026-12-24)

Built to Jake's approved drawings ("yes build it"); the phone's artist page is the twin for the
rules (JakeTunesMobile `ArtistPagePlan.swift`, `ArtistPageTint`).

- **One dark page in the cover's colour.** `src/common/page-tint.ts` (⚠️ TWIN of the phone's
  `ArtistPageTint.dark` and `ArtworkColorExtractor`): hue kept, saturation capped at 0.62,
  brightness 0.135 for hues 40 to 190 and 0.165 elsewhere, grey gives `#121214`, unknown gives
  `#0B0B0A`. A cover's colour is measured once in the renderer and kept by main
  (`cover-colours.json`), so the next visit has it on the first frame.
- **pix Chicago never cuts a name.** `src/common/pix-chicago.ts` sizes the name from the font's
  own widths (`pix-chicago-widths.ts`, generated by `scripts/pix-chicago-widths.mjs --write`),
  stepping down, then wrapping between words.
- **What the page says is a plan** (`src/common/artist-page-plan.ts`, pure, tested): the line
  above the name, the numbers, the story, the record groups, the band, the nearest artists, the
  facts. A section with nothing to say is left out, heading and all. No sentence is written to
  fill space: there is no "No biography yet.", no "Looking up…", and no Wikipedia stand-in.
  Nothing under the name. Nothing said twice. Albums, EPs, Singles and Compilations each get
  their own group.
  After a one-sentence opening the story's first two sentences go under it (`artistStory`), and
  the link opens the rest. A play or a star must not run the page again: the nearest artists are
  kept while they say the same thing (`keepIfSame`), and their pictures are fetched once per set
  of names. "All N songs" draws 40 rows, then 80 more each idle turn, a stand-in a row tall
  until then (`nextFillCount`); a row's chapter is a map built once (`personaByTrack`).
- **The page is decided when it opens**, from what this Mac holds. Nothing that arrives during
  the visit moves what is on screen: a picture lands in its own box, the page colour fades in
  once if it was not known, and the rest is for the next visit.
- **homemini's extras are a copy on this Mac** (`artist-extras.json`, `src/main/artist-extras-client.ts`):
  Top 1000 count, iPods, records not owned, nearest artists, from `POST /api/artist-extras/batch`
  on the profile sync's turn, so the phone and the Mac say the same numbers.
  **Never loop over artists calling `GET /api/artist/:name/profile`**: a 404 there queues a paid
  bio build on homemini. Batch routes only.
- **"Use a Photo…" / "Use the Usual Picture"** (the ••• menu) are homemini's `PUT` / `DELETE
  /api/artist/:name/photo`. Nothing is saved on this Mac unless homemini said yes. The page
  sends the artist and nothing else: main opens the picker and reads only the file picked there
  (`src/main/artist-photo-pick.ts`, which has no argument for a path).
- **The shared dark kit is `src/renderer/styles/stage.css`** (class `.jt-stage`, the `--ad-*`
  colours, pix Chicago, the buttons, numbers, section titles, tiles, member tiles, facts). A dark
  page takes the class and sets `--ad-page`; its own stylesheet holds layout only. No second copy
  of the font or the colours.
- **The album page** (`AlbumDetailView.tsx`, `styles/album-stage.css`): the photographed jewel
  case (300 px cover), the small line, the title and Play / Shuffle / ••• hold still on the left
  (452 px, sticky; a narrow window gets a smaller case, then, under 860 px of page, one column,
  so the song table never runs off the side); the pager line, the songs, his numbers, the story,
  the band and credits and "More by" pass on the right. The band's heading sits above the row
  that holds the tiles and the credits: beside the tiles the credits start level with them, and
  credits that do not fit go under with no spacer. What it
  says is `src/common/album-page-plan.ts` (⚠️ TWIN of the phone's `AlbumPagePlan.swift`). The
  songs are still the one song table, in the page's skin, with three props added for it:
  `rowHeight`, `columnWidths` and `playLine` (the orange line and "N plays"). The story, band and
  credits come from the same three asks as before (`get-album-blurb`, `get-album-info`,
  `get-album-personnel`), painted on the first frame from the session's copy
  (`src/renderer/albumPageInfo.ts`); an answer that lands late is always kept, page open or
  not, laid over what is kept already (`albumAnswers`), and shown only where nothing on screen
  moves (`mayShowInfo`). A declared concert's one long file ("… (Live Set)") is not a record: it
  has no tile in "More by" and no place in the pager. The song table listens for other devices'
  plays at table level only when it draws play lines (`usePlaysElsewhereWhen`); the Songs list
  must not be redrawn by them. The Top 1000 count is read once at
  open. The band's pictures are peeked from the artist page's kept copy: the album page never
  asks homemini for an artist page. Declare Full Set is in the •••; Play Full Set and Remove
  Concert sit under the buttons on a declared record. Gone: the brushed-metal header, the facts
  line, the status line, "Loading album history…". The concert page still wears the old header
  (`.apd-head` and friends in `album-page.css`).
- **The Artists list** (`ArtistsView.tsx`, `styles/artists-grid.css`): the same dark kit on plain
  ink `#111113` (a list has no cover colour). "Artists", the count, the filter and one "•••"
  (Group Artists); "Your ten", the favourites as a wall of pictures (`FavoriteArtistsRow.tsx`,
  `styles/synced-picks.css`: 7 columns, #1 four cells, #2 two; under 860 px of room 4 columns
  with #1 and #2 four cells each); Heavy rotation beside New in your library as rows (A to Z, no
  filter); the orders as pills, and a slim bar with them once the page is scrolled. **An artist
  he owns a record by is a picture tile; an artist he has a song or two by is a row in an index
  of names under the tiles**, in columns that read down, in blocks of at most 24 rows. The rule
  is `src/common/artists-list-plan.ts` (pure, tested): a record is one album with 4 or more of
  the artist's songs. A row is the same `Card` as a tile (open, play, the artist menu, drag) and
  **asks for no picture**. Most played is a chart: three up front, then ranked rows. A section's
  artists stay ONE ordered list (tiles first, then rows), so the lazy fill, the scroll memory
  and End / Home (`artistsLazy.ts`) work as before; the DOM helpers treat a block of rows as a
  unit and live in `src/renderer/artistsGridDom.ts`, tested on a page of plain objects. **The
  number of columns is one CSS variable on the page (`--ax-cols`), never a prop of every
  section:** tiles are their own memo and never hear it, the chart's rows are cut nine to a
  column at every width (`chartBlocks`) and set side by side by the sheet (subgrid keeps the
  rows level), and a block of names whose artists did not change is not visited. A kept page
  under an artist page is only `visibility: hidden`, so "is it on screen?" is `isPutAway`,
  never `offsetParent` alone. Heavy rotation shows six and never one artist twice, so main sends twelve
  (`listening-memory.ts`). Orange is the only accent: no teal on the page or in Group Artists.
  Under 1000 px of page (`ag--tight`) the margins are 32 px, the slim bar is two lines, and the
  letter rail gets its own room (`ag--rail`): no name runs under it, it starts under the bar,
  and the back-to-top button stands beside it. Sections and artists carry `scroll-margin-top`,
  so a letter, a Find hit or a follow never lands under the bar. A flash has one timer per
  element (`flashTimers`): each key typed in Find restarts it instead of ending it early.

