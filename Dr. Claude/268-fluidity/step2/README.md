# Project Fluidity — Step 2: destination identity and intent (2026-12-02)

Before = the Step 1 build (main at `45b26313`, frozen as `dist-step1-frozen`). After = this step.
Same rig, same fixtures, same machine as `../baselines/README.md`.

## Each defect, shown failing first, then passing

`tools/renderer-rig/scenarios/nav-identity.mjs` — `repro-before.txt` → `repro-after.txt`:

| | Defect | Before | After |
|---|---|---|---|
| P1-2 | Playlist A → playlist B → Artists: no slide | no transition | slide-in (as from one playlist) |
| P3-2 | Back while the machine is busy for 700 ms | arrival "arrive"; the artist page's remembered 1,615 px thrown away (back at 0) | "return"; back at 1,616 px; slides out to the right |
| P1-3 | Search picks the page already showing, then Albums, then Back | the old search reopened | not reopened |
| P0-4 | Back to mix A (after mix B) | showed mix B | shows mix A |
| P0-4 | Relaunch on a concert | "This live album is no longer available." | the concert |
| P0-4 | Relaunch on an iPod playlist | reopened on Songs | the playlist |
| P0-4 | Relaunch on a mix | an empty page | the mix, rebuilt from its songs |

Not reproduced in the rig, fixed the same way: relaunch on a mixtape (the fixture has no
mixtapes). Its page, and the concert page, no longer say a tape or a show is gone before their
lists have been read.

## Nothing else moved

- **Pixels:** every primary page identical to Step 1 (`pixels-step2-vs-step1.md`).
- **Slides on the timing route:** every step the same transition as Step 1
  (`route-motion-step1-vs-step2.txt`; that route has no same-kind hop, so P1-2 doesn't show there).
- **Jewel case:** the Island Albums disc handoff, open and close, recorded with every transition
  and every case animation (lid, tray, disc, shadows): all definitions identical to Step 1
  (`jewel-case-motion.json`); filmstrips `film-case-open.jpg`, `film-case-close.jpg`.
- **Motion test:** pass (`frames-step2.txt`).
- **Timing:** `timing-step2-vs-step1.md`, 15k / 30k / 50k × 3 runs: no new long task or long frame;
  the only frames over 200 ms are Artists' (P2-1, as before). One step moved one tick of the
  app's 100 ms settle poll in 2 of 3 runs (15k Artists, paint unchanged); the old build did the
  same in an earlier run (966 ms).
- **P0-1** (Step 1's wrong-playlist guard) still passes (`ipod-wrong-target-step2.txt`).
- Typecheck clean; 1,249 tests across the 52 affected files pass.

## What changed

- One page identity: `keptView.ts` `locationKey` gives a history entry the same key MainContent
  gives the page on screen. Mixes became a subject (`utils/activeMix.ts` remembers each mix
  opened this session; history, the page key and the saved page carry its id).
- The Back / Forward mark names its destination (`navIntent.ts`): only that page takes it, any
  other navigation drops it, no timer. Read purely during render, cleared after the page commits.
- `discHandoff.ts`: a change of subject within one kind of page updates the page shown (P1-2);
  Back's slide direction is asked for by the destination's key.
- The search return is bound to the history entry its click created (`NavigationContext.tsx`).
- A relaunch saves the subject (`detailKey`, plus a mix's songs) and puts it back through the
  same step as Back / Forward (`navSubjects.ts`).

## The rig, extended

Motion capture (every slide and jewel-case transition: kind, direction, duration, curve,
keyframes; optionally every animation on the page), filmstrips, relaunch mid-scenario, focus as a
focused window would give it, and the fake main's patchUiState. Scenarios `nav-identity.mjs`,
`jewel-case.mjs`. Pictures, filmstrips and runs: `~/concert-repair/fluidity-2026-12-02/step2/`.
