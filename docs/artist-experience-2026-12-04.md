# Desktop Artist Experience: measured, fixed, measured again (2026-12-04)

Jake: "an incorrect or unwanted photograph frequently appears for about 1.5 s before the correct one
replaces it", and the artist pages feel slow and flaky. He asked for the whole artist-page
experience, measured before and after, not just the photo flash.

Not deployed. The desktop rollout's comparison week (RC b1daf0f3) runs first; homemini's half
(JakeTunesMobile `feat/artist-profile-batch`) ships before or with this one.

## What was measured before

**The MacBook's own page timings** (dx.nav, 2026-11-10 to 12-04, 25 artist-page rows):

- First paint is quick: commit p50 125 ms, paint p50 138 ms.
- 7 of 25 visits changed the header picture after the first paint, all of them first visits.
- "More from" took up to 4.6 s, once on a Back.

**The usage log** (MacBook and workmini, 3 weeks): 21 artist visits, often small or new acts
reached from a Related chip. No ranking by plays or recency predicted them.

**The Mac's caches:**

- 124 artist profiles of homemini's 2,249.
- 89 credited header photos of 1,089.
- 29 of 46 saved discographies older than 7 days.
- Related lists in main's memory only.
- The MacBook disk is 96% full.

## Root causes

1. **Profiles.** The page's first frame reads the profile cached on this Mac, and the Mac only had
   profiles of artists opened before. So a first visit drew the app's own artist photo, and when
   homemini's profile landed it either swapped to the credited photo or, for heroNeedsPhoto
   artists, to the cover, after showing a photo of the wrong line-up. The bio, eyebrow and
   members also arrived after the first paint.
2. **Photo timing.** A profile's photos were fetched only after homemini answered the profile GET
   (a 304), and the header never waited for them.
3. **"More from".** A saved list past 7 days was thrown away and asked of MusicBrainz again, with
   the page waiting 1.5–5 s.
4. **Related lists.** They lived in main's memory, so every launch asked homemini again. Offline,
   the page waited out a 15 s timeout, then a Claude call that also failed, and the section never
   showed.

## What changed

**homemini** (JakeTunesMobile `feat/artist-profile-batch`): `POST /api/artist-profiles/batch`
answers up to 250 artists a request. An artist whose etag matches comes back as `same`, with no
body. It never queues a bio build: the per-artist GET does, and a Mac asking about every artist
would have pushed every unbuilt one to the front of the paid queue.

**Main (V3):**

- `artist-profile-client.ts` `syncAll` keeps every artist's profile on this Mac: 200 artists a
  request, changed ones only. A withdrawn profile is dropped. An older homemini without the route
  changes nothing.
- `artist-profile-sync.ts` runs it 30 s after the page's names arrive, then every 6 h, one run at
  a time, and pushes what changed.
- Review fixes:
  - **Unavailable is not missing.** homemini's `unavailable` keeps the Mac's copy.
  - **Deletion limit.** A sync drops at most 25 saved profiles at once; one whose answers would
    drop more drops none and says so.
  - **The newest-asked answer wins.** Every question to homemini is numbered when sent (a sync
    batch, a page's GET, the GET after Jake's member photo). An answer is saved only if no answer
    to a later question is already saved for that artist, one write per artist at a time. The
    page keeps the copy with the latest save time, so a sync's late push never replaces a newer
    refresh or a correction (`artist-profile-sync.test.ts`: four races, each failing without the
    guard).
- `refresh` starts a cached profile's photos at once, beside the revalidation.
- `prefetchHeroes` fetches the credited header photos of a page's owned related artists, at most
  8, two at a time.
- `related-artists.ts` keeps homemini's lists on disk. A list over a day old shows at once and is
  asked for again behind it.
- `artist-discography.ts` shows a list past its time (up to 180 days) at once and looks it up
  again behind it. An outage never replaces it with "no answer", and an unfinished lookup never
  replaces a finished one.

**The page:**

- The header waits in its own ink for a credited photo that is on its way: `HERO_WAIT_MS`
  = 700 ms, and homemini delivers one in 40–220 ms.
- The picture it has *shown* stays for the visit (`holdHeader`). It is let go only when it failed
  to draw, or when it is the app's photo and the profile says heroNeedsPhoto.
- Back and Forward open on the picture you left (`heroMemo`).
- A second after the related list shows, the owned related artists' header photos are prefetched.
- The design, the cross-fade, the rise animations and the reserved boxes are unchanged.

## After: the renderer rig

`tools/renderer-rig/scenarios/artist-pages.mjs` plays main with the timings measured above and
records every picture the header actually showed. It runs 19 visits:

- first visits from a cold launch, including related hops
- Back and Forward
- repeat visits
- three rapid hops, then Back three times
- a relaunch, then first and repeat visits
- an offline relaunch

At 50,000 tracks (15,000 gives the same picture):

| | before | after |
|---|---|---|
| header pictures swapped after one showed | 6 | 0 |
| visits that opened on the wrong picture | 6 | 0 |
| first visits: first picture, median ms (rig) | 731 | 738 |
| first visits: bio, median ms | 815 | 723 |
| first visits: members, median ms | 809 | 705 |
| a saved "More from" past 7 days (first C) | 2,759 ms | 834 ms |
| offline: related shown | 0 of 4 | 3 of 4 |
| offline: bio shown | 3 of 4 | 4 of 4 |
| layout shifts after first paint | 0 | 0 |
| long tasks during visits | 0 | 0 |
| rapid hops, then 3× Back, land on the right page | yes | yes |
| JS heap held after GC, MB | 75.5 | 88.8 |
| boot: library loaded / painted / settled ms | 725 / 4,133 / 5,629 | 636 / 4,069 / 5,569 |

The rig's absolute times include its own picture pipeline (it draws every JPEG it serves); compare
the columns, not the numbers with the MacBook's.

On memory, the heap after a full GC is flat across every visit and both relaunches (no growth). The
+13 MB is the rig's 5,863 synthetic profiles. Jake's real 2,249 hold about 6 MB in all, about +4 MB
over the 600 the page held before.

## After: real data

- **homemini's batch route** on a copy of its 2,249 real profiles: a first copy is 12 requests,
  187 ms and 3.4 MB; a refresh with nothing changed is 12 requests, 120 ms and 62 KB.
- **The real `syncAll`** for the MacBook library's 2,890 artist names: 2,232 profiles and 644
  "none yet". The first copy takes 32 s in the background (2,876 small files, each written safely);
  a refresh takes 4.3 s.
- **`readAll`** for every profile: 390 ms off the page, 3.6 MB to the page once.
- **Jake's own recent visits** would all open on their right picture from the first frame. Twisted
  Teens, Star's Revenge and Bruiser Wolf open on the cover (heroNeedsPhoto); Charli XCX,
  Descendents, Geese and Angels & Airwaves on the credited photo once saved.
- **Opening Geese against the real homemini**: the profile answered in 74 ms and the credited photo
  landed 213 ms after the page opened, inside the 700 ms wait.
- **Prefetching Charli XCX's four owned related artists**: under 1 s, 2.9 MB.

## Cost

| | |
|---|---|
| Network | a 3.4 MB first copy, then about 62 KB every 6 hours. Photos only for pages opened and their owned related artists (~0.3 MB each). No bulk photo download: the 1,089 credited photos are 398 MB and no ranking predicted the visits. |
| Disk | about 9 MB of profile files; related lists about 1 KB each. |
| Memory | about +4 MB in the page for the real library. |
| Startup | unchanged: the copy starts 30 s after launch, off the page. |

## Not changed, and why

- **"More from" on an artist's very first visit** still waits on MusicBrainz (1.5–5 s, collapsed
  row, no layout shift measured). Prefetching it needs a prediction of the next visit that the
  usage log does not support.
- **A credited photo not on this Mac when homemini is slow or away**: the header waits 700 ms, then
  shows the app's photo (or the cover) and keeps it for the visit. The credited photo is on the
  first frame from the next visit.
- **workmini's dx.nav** stays off until the rollout's comparison ends (no desktop changes during it).

## Tests

- `artist-profile-sync.test.ts` (new): sync, early photos, prefetch, the scheduler.
- `artist-page-frame-one.test.ts`: the wait, the hold, the store's merge.
- `related-artists.test.ts`: the disk copy.
- `discography-pick.test.ts`: stale-while-revalidate.
- `artist-page.test.ts`: the wiring.
- homemini `routes/__tests__/artistProfile.test.ts`: the batch route never queues a build.
- Each new rule was broken on purpose and its test failed.
