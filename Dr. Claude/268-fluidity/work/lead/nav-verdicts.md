# Lead notes — navigation findings 1–6 (Phase 1 verification)

Code: JakeTunesV3 origin/main a47e18b4 (worktree .claude/worktrees/fluidity). All paths relative to
the worktree root. "Read" = proven by reading; "Measured" = from telemetry; "Repro" = to be run in
the harness (work/harness) — status noted per item.

## Real-use numbers (measured)

dx.nav on the MacBook (842 navigations, 2026-11-10..12-02; telemetry/dxnav):
- how/kind: click→arrive 811; back→return 26; swipe→return 1; swipe→arrive 4 (see N3-c).
- Back/Forward is 3.2% of navigations. smart→smart is 163 of 842 (19%).
- commit ms p50/p95: smart 173/403 (n=226); songs 116/1439 (n=214); discovery 147/301; playlist
  142/357; kept Artists/Albums first show 323/391, return 104/120; artist arrive 150/833, settled
  908/1433; album 114/140; home 169/289 (settled p95 1665).
- scroll: 285 navigations had a saved position; 39 were NOT at it after the first apply — all
  'arrive': discovery 19, download 13 (async content: clamped, then the 4 s chase), artist 4 (by
  design: arrive → top), smart 2, album 1. Returns with a saved position: 8, clamped 0.
Usage log screen events (all three Macs, 2026-11-14..12-02; telemetry/screens.py):
- workmini 173 opens (7 back): smart open click→paint p50 284 / p95 854 / max 988 ms; songs
  152/207/289; album 215/628.
- macbook 572 opens (21 back): songs 123/1388/1950; smart 226/722/1680; 10 opens ≥ 1 s (9 Songs).

## Finding 1 — Inconsistent page lifecycle (MainContent.tsx, keptView.ts)
Classification: CONFIRMED ARCHITECTURAL WEAKNESS (by design, documented in code) with defects that
follow from it (see N1-a..c).
- Three lifecycles: (1) remount by key — MainContent.tsx:257-258 `key={transitionKey}`; (2) kept
  roots Artists/Albums parked under detail pages — keptView.ts:28,44-48; MainContent.tsx:122-126,
  240-256; (3) MusicMan always mounted — MainContent.tsx:271-276.
- Kept only while inside the artist/album detail stack: nextKeptRoot returns null for any other
  view (keptView.ts:47), so Artists → artist → Home → Back → Back rebuilds Artists (measured
  rebuild 280–390 ms per keptView.ts:7; dx.nav: kept first show commit p50 323 ms vs return 104).
  => "sometimes Back to Artists is instant, sometimes it rebuilds" (N1-a, intermittent by design).
- Arrival kind reaches pages via NavArrivalContext ONLY for non-mode-bar pages:
  MainContent.tsx:259-268 wraps Songs / Playlist / Smart Playlist in `.view-with-mode-bar` WITHOUT
  the provider, so they always read the default 'arrive' (context/NavArrivalContext.ts:11) (N1-b).
- State preservation and animation replay are coupled through the React key: a key change is the
  only way to get a fresh page AND the only way to replay the entrance; `data-nav`/`data-slide`
  are frozen per key (MainContent.tsx:51-57,131-133). Pages not keyed by subject (N4) therefore get
  neither fresh state nor an entrance on a subject change.
- N1-c (Read; needs Repro): IpodPlaylistView holds `renaming`, `renameError`, `confirmDelete` in
  useState (views/IpodPlaylistView.tsx:59-61) with no reset on subject change, and the page key is
  the bare 'ipod-playlist' (keptView.ts:64-70). Switching to another iPod playlist (sidebar click:
  components/sidebar/IpodPlaylistsTree.tsx:174; or Back/Forward between two iPod-playlist entries:
  NavigationContext.tsx:95) keeps an open rename field / delete confirmation, now aimed at the NEW
  playlist (`own` is recomputed from the store: IpodPlaylistView.tsx:49). A typed-but-unsaved name
  survives the click (onBlur only closes it when unchanged: line 167); Enter then renames the other
  playlist (commitRename line 136-139). Wrong-target write. Highest-severity item in N1/N4.

## Finding 2 — Fragile scroll restoration (hooks/useScrollPersistence.ts)
Classification: CONFIRMED REPRODUCIBLE DEFECT (visible late correction; measured) + weaknesses.
- The 4 s rAF chase: lines 126-149. First apply clamps when async content is not there (line 124),
  page paints at the clamped position, then jumps when `scrollHeight >= saved.top + clientHeight`
  (line 141). Measured: 32 of 135 arrivals at Discovery/Download (24%) were clamped at first apply.
- Cancel listens on the element for wheel / pointerdown / keydown (lines 145-147). keydown only
  bubbles from a focused descendant: with focus on <body>, Page Down / Space / arrows scroll the
  page natively without cancelling the chase, and the chase then yanks back (Read; Repro pending).
  During the chase the recorder ignores scroll events (line 157) so the user's own scroll is not
  remembered either.
- Horizontal: left is applied with top (line 115) but "reached" only checks top (lines 124,142);
  a clamped scrollLeft with top already right is never retried (Read).
- Arrival semantics are per call site: only ArtistDetailView passes `arrival`
  (views/ArtistDetailView.tsx:201). Every other caller restores on every mount, including fresh
  clicks (AlbumDetailView.tsx:136, ConcertDetailView.tsx:89, MixDetailView.tsx:49, SongTable.tsx:295,
  HomeView.tsx:61, …25 call sites). That is the documented legacy behaviour ("as it always was",
  lines 81-87) — keep unless Jake says otherwise; but it is inconsistent across detail pages
  (artist: top on arrive; album/concert: where you left it).
- 'arrive' DELETES the remembered position (lines 108-111). Combined with N3-b (mark expiry) a Back
  can erase the position it should restore.
- Key collisions: MixtapeView uses one key for every mixtape ('mixtapes-page', views/MixtapeView.tsx:106);
  GenresView columns fixed keys (fine). Per-subject keys never evicted: real ui-state has 145
  entries (artist-detail 35, album-detail 33, playlist 23, smart 17, mix-detail 17, concert 5) and
  the WHOLE map is rewritten to ui-state after every scroll pause (lines 43-70) (see F11 worker).
- Persistence race: flushScrollCacheToUiState is load→merge→save (lines 51-70) racing App.tsx's own
  load→spread→save (App.tsx:1415-1437, 1440-1449) — owned by the ui-state worker.
- Session restore ('restore') keeps scroll (artistPageModel.ts:210-212).

## Finding 3 — Transient global navigation intent (navIntent.ts)
Classification: CONFIRMED ARCHITECTURAL WEAKNESS; two reproducible misbehaviours (Read; Repro pending);
low measured frequency (Back is 3% of navigations; 0 of 26 logged backs lost their mark).
- Module state + 500 ms timer: navIntent.ts:16-28. Consumed during render: MainContent.tsx:51-56
  (`takeHistoryNavigation()` inside a ref initialiser in the component body).
- N3-a LEAK: a history move between two entries with the SAME page key consumes nothing
  (useNavArrival only takes when the key changes: MainContent.tsx:53). Same-key history moves exist
  today: concert↔concert, mixtape↔mixtape, iPod playlist↔iPod playlist (N4), and any Back that
  lands on the page already showing. For 500 ms the mark (and `peekHistoryDirection`, read by the
  slide at discHandoff.ts:207) belongs to whatever navigates next: that page mounts as a 'return'
  (no entrance, scroll restored instead of top on the artist page) and slides the wrong way.
- N3-b EXPIRY: the mark is taken when the destination first renders, which for a slide/handoff is
  inside the View Transition's update callback (discHandoff.ts:207-213, pageSlide.ts:84), i.e. after
  the old page was held for a frame and captured. If that takes > 500 ms (main thread busy: Songs
  commits at p95 1.4 s on the MacBook) the page mounts as 'arrive': entrance replays, the artist page
  opens at the top and its saved position is deleted (useScrollPersistence.ts:108-111).
- N3-c DIAGNOSTICS: `noteNavHow` (navDxDom.ts:81-85) is only cleared when a page commits
  (line 91). A swipe/back that navigates nowhere (history start) or lands on the same key leaves
  `pendingHow`, so the NEXT click is logged as 'swipe'/'back'. Measured: 4 of 5 'swipe' rows are
  kind 'arrive' with a click timestamp. The usage log's `how` is derived from kind only
  (usageLog.ts:116).
- StrictMode is on (main.tsx:23); dev-only double render is survivable here because the ref holds
  the decision, but a discarded concurrent render would consume the mark. No transitions/Suspense
  are used on this path today (to verify in harness).

## Finding 4 — Inconsistent destination identity
Classification: CONFIRMED REPRODUCIBLE DEFECT (several).
- History identity: nav-history.ts:13-27,93-106 = view + playlistId + smartPlaylistId + artist +
  albumKey + detailKey(concert | mixtape | ipod-playlist).
- Render identity: keptView.ts:58-71 = view + playlist | smart | album | artist. concert-detail,
  mixtape-detail, ipod-playlist, mix-detail are bare view names.
- Transition identity: sameHandoffLoc (common/jewel-case.ts:288-290) = view + albumKey; the effect
  deps are [now.view, now.albumKey] (discHandoff.ts:231).
- Scroll identity: per call site (see Finding 2).
- Diagnostics identity: activeKey (MainContent.tsx:126,145-152) — all concerts are one page in dx.nav
  and the usage log.
- Persistence identity (relaunch): savedLocation reads only the four reducer subjects
  (nav-history.ts:170-181) and App saves only those (App.tsx:1420-1432). No detailKey.
- mix-detail has NO identity anywhere: the mix lives in a plain module variable with no
  subscription (utils/activeMix.ts:18-27), is not in NavLocation, not in the key.
Consequences (Read; Repro pending unless noted):
- N4-a same-view subject change does not remount concert/mixtape/ipod-playlist pages → inherited
  local state (N1-c), no entrance, scroll position carried into the new subject where the scroll
  key is shared (MixtapeView) or simply left where it was.
- N4-b Back to a 'mix-detail' entry shows whichever mix was opened last (the pre-2026-11-10
  concert bug, nav-history.ts:19-25, still present for mixes). Two mixes are one place in history
  (recordLocation no-op → the second mix is not even a new entry when opened from the same view).
- N4-c Relaunch on a concert page: saved view 'concert-detail' with no key → store starts ''
  (concertNav.ts:5) → "This live album is no longer available." (views/ConcertDetailView.tsx:213-219).
  mixtape-detail and mix-detail likewise reopen without their subject. ipod-playlist falls back to
  Songs (nav-history.ts:149-151) — handled on purpose.
- N4-d STALE-SLIDE (see Finding 5, N5-a) is an identity bug: the transition hook tracks view+albumKey
  while its slide guard compares full page keys.

## Finding 5 — Transition lifecycle and races (discHandoff.ts, pageSlide.ts)
Classification: CONFIRMED REPRODUCIBLE DEFECT (N5-a) + CONFIRMED ARCHITECTURAL WEAKNESS.
- N5-a NO SLIDE AFTER A SAME-VIEW SUBJECT CHANGE (Read, deterministic; Repro pending). shownRef is
  refreshed only by the effect (deps [now.view, now.albumKey], discHandoff.ts:195-231) or a release.
  playlist A → playlist B (or smart → smart, artist → artist): no effect run, shownRef keeps A's
  loc with pageKey 'playlist:A'. Next navigation to another view: `slides(shown, now)` compares
  `now.keyNow('playlist')` = 'playlist:B' with shown.pageKey 'playlist:A' (discHandoff.ts:177-179)
  → false → the page just appears (fade), no slide. smart→smart is 19% of real navigations, so the
  very next page change after browsing playlists loses its slide: "sometimes it slides, sometimes
  it doesn't". Also affects the disc handoff? No: discHandoffKind uses view+albumKey only.
- N5-b The held page renders with the NEW global state (MainContent.tsx:82-93; `holding`
  discHandoff.ts:193,233). Guarded for the four keyed subjects by `slides()`; NOT guarded for
  history-derived chrome: the back strip/pill reads live history (MainContent.tsx:102-104,234-237)
  while `view` is the held one, so for the captured frame the outgoing page wears the NEW back
  label / pill visibility (Read; Repro pending — one-frame flicker captured into the slide's "old"
  picture only if inside jt-page; the strip is outside `.main-content-shell-view`, so it cross-cuts
  instantly while the page still shows the old view).
- N5-c Two lifecycles, different recovery: pageSlide has a click rescuer and
  `updateCallbackDone.catch(() => doRelease())` (pageSlide.ts:91-98); the disc handoff has neither
  (discHandoff.ts:137-160). On Electron 30 (Chromium 124) every pointer event during a View
  Transition goes to <html> (clickRescue.ts:4-7), so clicks during the 420 ms open morph / 260 ms
  return morph (+ up to 180 ms image wait, common/jewel-case.ts:80,91-95) are swallowed.
  Inside the sliding page area a rescued click is dropped by design (clickRescue.ts:107).
- N5-d Content readiness: the slide captures the NEW page one frame after flushSync
  (pageSlide.ts:84) with no readiness wait (the disc handoff waits for its image:
  discHandoff.ts:92-103,148). Whatever the new page has not painted in its first frame (async
  lists, covers not yet decoded) slides in missing and pops in after the 200 ms. Measured settle
  after commit: smart p50 ≈ 370 ms, artist ≈ 750 ms, home ≈ 440 ms (dx.nav settled − commit).
- N5-e Supersession: a navigation during the hold is shown at release (latestRef) — fine; one
  arriving during the 200 ms animation starts a new transition that skips the old one — fine by
  reading; each run has its own `runSeq` (pageSlide.ts:28, discHandoff.ts:49) but the two modules'
  classes can overlap for a microtask when a handoff interrupts a slide. Rapid input Repro pending.
- N5-f `busyRef` is cleared only by release; release is reached through the update callback, the
  sync catch, or (slide only) updateCallbackDone.catch. A View Transition whose callback is delayed
  (window not rendering) holds the old page until frames resume — acceptable, but the disc path has
  no equivalent of pageSlide.ts:98.

## Finding 6 — History and search-return reliability
Classification: CONFIRMED REPRODUCIBLE DEFECT (N6-a) + CONFIRMED ARCHITECTURAL WEAKNESS.
- N6-a STALE SEARCH RETURN (Read, deterministic; Repro pending). recordSearch stores
  `{query, atIndex: index + 1}` (NavigationContext.tsx:71-74) assuming the click pushes exactly one
  entry. It is cleared only by goBack and beginHistory (lines 83,118,129), never by a new push or
  goForward. If the result is the page already showing (same artist/album/playlist; the Record Shop
  row while on Discovery — SearchPanel.tsx:169-175,188-191) nothing is pushed, and the NEXT
  unrelated navigation lands on index+1: its back pill says "Search" and Back reopens the dropdown
  with the old query (lines 115-127, 200).
- N6-b Going deeper kills the return: search → artist → album → Back clears searchReturnRef
  (line 129) → Back again goes to the origin page without reopening search (Read).
- N6-c History entries past the cap shift indexes (nav-history.ts:60-66 slices from the front) but
  atIndex is absolute (Read; needs 100 entries).
- N6-d The recorder is an observer effect on six location fields (NavigationContext.tsx:102-109).
  A restore that cannot land on the stored entry (deleted playlist → reducer keeps 'playlist' with
  a dead id? or restoreActionFor's fallback to Songs/Albums/Artists: nav-history.ts:137-155) is
  seen as a NEW navigation: forward history is truncated and a new entry pushed (the existing test
  "an album entry with no album under it … Forward is lost" documents it for albums).
- N6-e History is recorded at dispatch, the page is shown at release: the back label/pill update
  one frame before the page (see N5-b).
- N6-f Subject store + dispatch are separate calls at every call site; all current ones are in the
  same synchronous step (GoAnywhere.tsx:102, MadeForYou.tsx:159-160, Sidebar.tsx:894,904,
  ArtistDetailView.tsx:300-303, ConcertsView.tsx:77-80, IpodPlaylistsTree.tsx:168,174,
  MixtapeSheet.tsx:162-163 after an await, NavigationContext.tsx:92-96) so React batches them; the
  contract is unenforced (nothing fails if someone awaits between them → phantom history entry).

## Not found / already resolved
- Concert/mixtape history identity (detailKey) — resolved 2026-11-10 for history only
  (nav-history tests "Back to a concert opens THAT concert").
- Launch placeholder entry — resolved (beginHistory, NavigationContext.tsx:81-85; back-pill test).
- Deleted playlist sliding a blank page — guarded (motion-rules test), and that guard is what N5-a
  trips over.
