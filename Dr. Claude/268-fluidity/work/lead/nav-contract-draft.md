# Navigation contract — DRAFT for approval (Phase 3)

Nothing here is implemented. It is the proposed single lifecycle that the existing pieces
(LibraryContext view fields, NavigationContext, navIntent, keptView, discHandoff, pageSlide,
useScrollPersistence, searchNav, App's ui-state save/restore, backPill, dx.nav/usage log) would all
answer to. LibraryContext.tsx stays untouched (protected): the contract is a layer that READS its
view fields, exactly as NavigationContext does today.

## 1. Destination identity — one definition, used everywhere
`Destination = { view, subject }` where subject is the one thing that makes two pages of the same
view different: playlist id, smart-playlist id, artist name, album key, concert key, mixtape id,
iPod-playlist key (`device/id`), mix id; null for pages without one.
- ONE pure reader `destinationOf(libraryViewFields, subjectStores)` (replaces locationOf's field
  logic, viewTransitionKey's inputs, HandoffLoc/SlideLoc, savedLocation's inputs).
- ONE key `destinationKey(d)` (`view` or `view:subject`). It is: the React key of the page; the
  equality used by history; the identity the transition coordinator compares; the prefix of every
  scroll / page-state key; the page name in dx.nav and the usage log; what ui-state saves.
- Rule: a destination change ALWAYS produces a fresh page instance (new key) unless the page is a
  declared kept root being re-shown. No page may show a new subject with the old instance's state.
- Rule: every ViewName is listed in one table saying whether it has a subject and where the
  subject lives. A test fails when a ViewName is missing from the table (audit: mix-detail,
  concert-detail, mixtape-detail, ipod-playlist are the gaps today).

## 2. Navigation intent — bound to a destination and a transaction
- `navigate(dest, opts?)` is the ONE way to go somewhere new: it sets a subject store (when the
  view keeps its subject outside the reducer) and dispatches the existing reducer action in the
  same synchronous step. Call sites stop pairing `setXKey(...)` + `dispatch(SET_VIEW)` by hand.
- Every destination change is a `NavTransaction { id, to, cause: open | back | forward | restore,
  fromSearch? }`. Back/Forward register `{ targetKey, direction }` BEFORE dispatching; the
  transaction that commits that exact key takes it. No timer. A history move that produces no
  change clears its own registration in the same tick; a different destination committing first
  supersedes and clears it.
- The page reads its transaction from context (arrival kind, direction). Nothing is "taken" during
  render: reading is idempotent, clearing happens after commit. Every page receives it (today the
  mode-bar pages are outside the provider).

## 3. Source and destination state
- While a transition captures the outgoing page, that page must render exactly what it showed:
  anything derived from "where we are" (back pill label/visibility, breadcrumb, selection chrome)
  is computed for the SHOWN destination, not the newest one.
- The destination page is rendered once, for its own transaction; a superseded destination that
  never became visible is not mounted.

## 4. History commitment
- A history entry = destination + per-entry metadata (`fromSearch`, saved scroll, page state).
- An entry is pushed when its transaction commits; Back/Forward move the index and replay with the
  same `restoreActionFor` step as today.
- An entry that can no longer be entered (deleted playlist, missing album/concert/mix) is resolved
  to its fallback BEFORE dispatch and the entry is REPLACED (not pushed), so forward history
  survives.
- Search return lives ON the entry created by the click from the search panel. Back from that
  entry reopens the search with its query — whenever you come back to it, however deep you went.
  If the click produced no new entry, nothing is recorded.

## 5. Transition ownership and cancellation
- ONE coordinator owns "what is on screen": a pure state machine (events: navigated, released,
  finished, unsupported, watchdog) driving both the page slide and the jewel-case handoff. The
  animations, durations, easing and choreography are untouched; only the bookkeeping is shared.
- It compares full destination keys (fixes the lost slide after playlist→playlist).
- Newest wins, deterministically: a navigation during capture is shown at release; one during the
  animation starts the next transition; cleanup of an old run never touches a newer run (one run
  id for both kinds).
- Both kinds get the same safety net: click rescue, `updateCallbackDone` recovery, and a watchdog
  that releases the held page if the browser has not called back within a bound.
- Direction comes from the transaction (cause), never from a global flag.

## 6. Page-state persistence (separate from animation replay)
- `data-nav` (no entrance on return) stays the animation rule. State is separate: a bounded
  per-destination store (`usePageState(name, initial)`) that a page opts into for tab, filter,
  sort, expanded sections, carousel offsets. 'arrive' starts fresh; 'return' and 'restore' get
  what the page had. Keeping Artists/Albums mounted remains a deliberate, listed exception
  (the jewel-case handoff and keyboard-ownership constraints on Made for You stay as they are).
- Which pages opt in is decided from the Phase 2 matrix; nothing changes how a control looks.

## 7. Scroll restoration
- Each scroll container declares its policy in one table: `arrive: top | remembered`,
  `return: remembered`, `restore: remembered` (today's per-page behaviour is recorded as is; no
  intentional fresh-arrival behaviour changes).
- Restoration is tied to content readiness, not to a 4 s polling loop: the saved record holds
  `{ top, left, height }`; on return the container gets an invisible min-height so the position is
  correct on the first painted frame; the reservation is dropped when real content reaches that
  height, on user input, or at a cap.
- The user always wins: wheel, pointer, scroll keys (from anywhere) or any scroll we did not make
  ends restoration at once and is recorded.
- Keys come from the destination key (no shared key across subjects); the store is bounded (LRU)
  and written with field-level patches (see F11), never a whole-ui-state snapshot.

## 8. Input ownership
- Only the destination on screen owns the keyboard and receives pointer input. Parked pages
  (kept roots, the always-mounted Music Man) hold no window-level key handlers while hidden and
  never keep focus.
- During a transition, a press is never lost: it ends the transition and is delivered once (both
  transition kinds), except onto the page area that is being replaced.

## 9. Content readiness
- A page may register "ready" (first rows / hero image painted) with a small cap. The coordinator
  waits for it (bounded) before the incoming picture is captured, as the jewel-case handoff already
  does for its image. Pages that paint complete on frame 1 never wait. The cap is tuned by
  measurement in the harness; default off until measured.

## 10. Error recovery
- A page that throws while mounting shows its own error state inside the content area; history
  and the sidebar keep working; Back leaves it.
- A transition that fails or is skipped always ends on the newest destination.
- Relaunch: the saved destination (view + subject, including concert / mixtape / iPod playlist)
  is restored; a missing subject falls back to that view's root, never an empty detail page.

## 11. Diagnostics
- dx.nav and the usage log record the transaction: id, from/to destination keys, cause, whether
  the page was remounted, slide or handoff or none, readiness wait, scroll policy applied.
  `how` is the transaction's cause (no separate pending flag).

## Tests that pin the contract (Phase 4)
Pure: destination table completeness; key equality; transaction matching (no timer); coordinator
state machine (supersession, cleanup isolation, watchdog); history entry replace-vs-push; search
return on the entry; scroll policy table.
Application-level (the real renderer in the harness, fake backend): the brief's scenarios 1–10
(+ whatever 11+ say), each asserting: the page on screen is the destination; its key; arrival
kind; slide/handoff kind and direction; scroll position at first paint; no stale subject content;
focus/keyboard owner; history index and back label.
