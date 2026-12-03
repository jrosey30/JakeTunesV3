# Project Fluidity — Step 4: scroll restoration and the jewel case's clicks (2026-12-02)

Before = main at `71f55214` (Step 3). After = this step. Every measurement is in the rig, 15k
library, both builds run the same way. Two new scenarios reproduce each defect on the Step 3
build first; the files below hold their raw output.

## P1-4: the page jumps after it appears

**Reproduced** (`scenarios/scroll-restore.mjs`). Record Shop → For You, scrolled to 2,000 px, then
relaunched with its feed held back (as after any relaunch: nothing is cached yet).

| Case | Before | After |
|---|---|---|
| feed 1.5 s late | first frame at **0** (page 627 px tall), then a **2,000 px jump** at 1.56 s | first frame at **2,000**, no move at all, ends at 2,000 |
| wheel up while it waits (feed 3 s late) | the wheel lands on an empty page at 0; the position is lost | starts at 2,000, ends where the wheel left it (1,512), never pulled back |
| Page Up with the focus outside the page | not counted as the hand: **pulled down 2,000 px** 3 s after the keys | nothing moves; ends at 2,000 |
| Page Up with the focus in the page | the page is at 0, nothing to scroll | ends where the keys left it (1,389), never pulled back |
| Space (play / pause, scrolls nothing) | jumps 0 → 2,000 at 1.57 s | at 2,000 from the first frame |

`scroll-restore-before-after.txt` has every case's frame-by-frame summary.

**What changed** (`hooks/useScrollPersistence.ts`; the rules, pure, in `renderer/scrollRestore.ts`):
- A position that can't be reached yet gets **room under the content**: an empty block after it
  (`styles/scroll-restore.css`, a `::after` that exists only while the restore waits). The first
  frame is already at the position; the content fills in where it belongs. The room only shrinks,
  and goes as soon as the content is tall enough (or after 4 s, the old loop's limit).
  Padding couldn't do it: the page's box has a fixed height that includes its padding, so padding
  grew the box (627 → 2,064 px) instead of the scroll. The room is measured again once in place,
  because a page shorter than its window reports the window's height (the first guess reached
  1,673 of 2,000).
- **The hand wins**: the first wheel, press, touch or key anywhere in the window makes the position
  the hand's. Nothing is re-applied after that, and the room shrinks to what keeps the hand's
  position reachable, so nothing moves under it. Before, only a wheel, press or key *on the page
  itself* counted.
- A scroller that already draws its own `::after`, or where the room didn't work, is restored the
  old way (re-applied as its content grows), with the new hand rule.
- Unchanged: positions that can be reached at once (every page in the timing route), the
  horizontal rows, 'arrive' starting at the top, and the guard that never records a position the
  restore is holding (the 2026-08-07 "pages don't remember where I was" fix). A restore that gives
  up still doesn't overwrite the remembered position.
- **The map is bounded**: every album, artist, playlist, concert and mix page has its own key, so
  the map grew with every page ever opened (145 entries in Jake's ui-state today). Pages' own keys
  ('home', 'songs'…) are always kept; of the pages with a subject, the 300 used most recently are
  kept, and the rest are removed from ui-state too.

## P3-1: clicks during the jewel-case morph

**Reproduced** (`scenarios/jewel-case-clicks.mjs`). Each case records where the app ends up, every
page change, and every call that plays something (the control, Play clicked on the album page,
shows 8 such calls, so the check can see playback).

| Case | Before | After |
|---|---|---|
| Songs in the sidebar, pressed while the disc grows into the album page | **lost**: stays on the album | Songs, one page change |
| Songs pressed while the album page shrinks back into the disc | **lost**: stays on Made for You | Songs; back on Made for You the cover opens again |
| the album page's Play, pressed while the page is still fading up | nothing | nothing plays, stays on the album |
| the cover clicked twice, 80 ms apart | one album page | one album page |
| Songs pressed while the case is still opening (before the morph) | Songs, the album never opens | the same |

**What changed** (`discHandoff.ts`): the morph arms the same click rescuer as the page slide
(`clickRescue.ts`). On Electron 30 every press during a View Transition goes to `<html>`; now a
press ends the morph at once and its click goes to what is under it, exactly once. A press on the
page that was changing (the album page still fading up, the shelf the case returns to) is dropped,
so nothing you couldn't see yet plays or opens. The rescuer's disarm now names the transition that
ended, so a page slide cut off by the morph can't disarm it.

## Nothing else moved

- **Jewel case motion** (`jewel-case-motion-step4-vs-step3.txt`): two runs of each build; every
  View Transition layer (duration, delay, easing, first and last keyframe) and all 24 case
  animations identical in all four. Open: 420 ms `cubic-bezier(0.2, 0.8, 0.2, 1)`; back: 260 ms
  `cubic-bezier(0.35, 0, 0.2, 1)`, as before.
- **Pixels** (`pixels-step4-vs-step3.md`): all 16 primary pages identical; the after build run twice
  is identical too.
- **Timing** (`timing-route-step4-vs-step3.md`): every step within noise; no long task in either;
  the only frames over 200 ms are the Artists page's own (P2-1, Step 4b), in both builds.
- **Steps 1–2 scenarios** (`scenarios-steps1-2.txt`): nav identity all pass on both builds, including
  Back with its scroll (P3-2) and every relaunch case; the iPod wrong-target case passes.

## Tests

- `src/main/__tests__/scroll-restore.test.ts` (17): the restore frame by frame over a fake
  scroller whose content arrives on a clock: first frame at the position, no move when content
  lands (all at once or in pieces), a page shorter than its window, wheel and keys while waiting
  never pulled back, a key that scrolls nothing, the room only ever shrinking, content that never
  comes, a scroller that doesn't count the room; and the map's bounds.
- `click-rescue.test.ts` +4: a slide ending late leaves the morph armed; the morph ending disarms it;
  a press on the changing page is dropped; one click per click.
- `motion-rules.test.ts`: the morph is armed and disarmed by its own transition, and its timing
  line is unchanged.
- Mutation-tested: letting the restore re-apply after the hand took over fails 3 tests; letting the
  room grow fails 1.
