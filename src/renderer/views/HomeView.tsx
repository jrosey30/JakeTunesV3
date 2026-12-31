/**
 * Home — the desktop launch page (first view after splash).
 *
 * One page since 2026-12-21: V7 had split it into Home and Made for You, and
 * Jake asked for them "remarried and watered down slightly" (2026-12-13; he
 * agreed to this list):
 *
 *   1. Tonight on JakeTunes       one album, ▶ Play and Shuffle (components/HomeHero.tsx)
 *   2. Daily Mixes                the day's mixes, Make me a vibe (components/MadeForYou.tsx)
 *   3. On Repeat                  (components/HomeShelves.tsx)
 *   4. New Music, Month by Month  the release months (components/HomeMonthRow.tsx)
 *   5. Recently Added             (components/HomeShelves.tsx)
 *   6. Shows                      upcoming shows, "Were you there?" (components/HomeShows.tsx)
 *   7. one Music News headline with See All
 *
 * Year in Review joins in December only. Which sections may draw is
 * common/home-layout.ts homeSections. An empty library gets the welcome instead.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { useAudio } from '../hooks/useAudio'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { getCached, setCached } from '../homeCache'
import { useRegularLibraryTracks } from '../hooks/useRegularLibraryTracks'
import ScrollTopButton from '../components/ScrollTopButton'
import { buildNormalizedArtworkIndex } from '../utils/artworkLookup'
import YirHomeCard from '../components/yir/YirHomeCard'
import HomeHero from '../components/HomeHero'
import HomeShelves from '../components/HomeShelves'
import HomeMonthRow from '../components/HomeMonthRow'
import MadeForYou from '../components/MadeForYou'
import { HomeItemMenusProvider, useHomeItemMenusHost } from '../components/HomeItemMenus'
import HomeShows from '../components/HomeShows'
import { asConcertsState, type ConcertsFeedState } from '../../common/concerts-feed'
import { homeSections } from '../../common/home-layout'
import { useMusicNews } from '../musicNews'
import '../styles/home.css'

export default function HomeView() {
  const { state: lib, dispatch } = useLibrary()

  // Home's rows use the REGULAR library: a declared concert's songs never
  // count here (2026-08-08). Same projection every other list wraps its source in.
  const regularTracks = useRegularLibraryTracks(lib.tracks)
  const { playTrack } = useAudio()
  // Right-click menus for the Home's songs and albums (components/HomeItemMenus.tsx).
  const homeMenus = useHomeItemMenusHost(playTrack, 'home')

  // Scroll position survives leaving the view (4.4.13 hook).
  const rootRef = useRef<HTMLDivElement>(null)
  useScrollPersistence('home', rootRef)

  // Shows: homemini's ranked concerts feed, cached in main, with Bandsintown +
  // the venue calendars as main's fallback (ipc/concerts-ipc.ts). get = instant
  // from main's cache; refresh = one GET pair, throttled in main; the push keeps
  // an open Home current. The hero reads it too (its show line).
  const [concerts, setConcerts] = useState<ConcertsFeedState | null>(() => getCached('concerts') ?? null)
  useEffect(() => {
    let cancelled = false
    const take = (raw: unknown): void => {
      const s = asConcertsState(raw)
      if (cancelled || !s) return
      setCached('concerts', s)
      setConcerts(s)
    }
    void (async () => {
      try {
        take((await window.electronAPI.concertsGet?.())?.state)
        take((await window.electronAPI.concertsRefresh?.())?.state)
      } catch (err) {
        console.warn('[home] concerts lane failed:', err)
      }
    })()
    const off = window.electronAPI.onConcertsUpdated?.((state) => { take(state) })
    return () => { cancelled = true; off?.() }
  }, [])

  const openLink = useCallback((url: string) => {
    void window.electronAPI.openExternalUrl(url)
  }, [])
  const openImport = useCallback(() => {
    window.dispatchEvent(new Event('jaketunes-import-files'))
  }, [])

  const normalizedArtIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  // Music News: one headline under Shows (the phone's Tonight news line);
  // See All opens the full list ('music-news').
  const news = useMusicNews(lib.tracks)
  const headline = news?.[0] ?? null

  const heroShows = useMemo(() => (concerts ? [...concerts.items, ...concerts.discover] : []), [concerts])

  const sections = homeSections({
    now: new Date(),
    libraryEmpty: lib.tracks.length === 0,
    shows: concerts ? concerts.items.length + concerts.discover.length : 0,
    news: news?.length ?? 0,
  })

  return (
    // Right-click + drag on the Home's songs and albums (HomeItemMenus): the
    // menus and sheets render beside .home-view, outside its stacking context.
    <HomeItemMenusProvider value={homeMenus.api}>
    <div className="home-view" ref={rootRef}>
      {sections.includes('welcome') && (
        <section className="home-welcome-empty" aria-label="Start your library">
          <div className="home-welcome-empty-mark" aria-hidden="true">
            <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
              <circle cx="20" cy="20" r="18" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="20" cy="20" r="6" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="20" cy="20" r="2" fill="currentColor" />
            </svg>
          </div>
          <h2 className="home-welcome-empty-title">The Shelves Are Empty</h2>
          <p className="home-welcome-empty-body">
            Drop a folder of music onto this window, or import files to start a library.
            JakeTunes will take it from there.
          </p>
          <div className="home-welcome-empty-actions">
            <button type="button" className="home-featured-btn home-featured-btn--primary" onClick={openImport}>
              Import music…
            </button>
            <button type="button" className="home-featured-btn" onClick={() => dispatch({ type: 'SET_VIEW', view: 'qobuz' })}>
              Browse Qobuz
            </button>
          </div>
        </section>
      )}

      {sections.includes('hero') && (
        <HomeHero tracks={regularTracks} allTracks={lib.tracks} artworkMap={lib.artworkMap} artIndex={normalizedArtIndex} shows={heroShows} dispatch={dispatch} playTrack={playTrack} />
      )}

      {/* December only (common/home-layout.ts). */}
      {sections.includes('year-in-review') && <YirHomeCard />}

      {sections.includes('mixtapes') && <MadeForYou />}

      {sections.includes('shelves') && (
        <HomeShelves tracks={lib.tracks} regularTracks={regularTracks} artworkMap={lib.artworkMap} artIndex={normalizedArtIndex} dispatch={dispatch} playTrack={playTrack}
          between={<HomeMonthRow tracks={regularTracks} dispatch={dispatch} playTrack={playTrack} />} />
      )}

      {sections.includes('shows') && concerts !== null && (
        <section className="home-section home-section--shows">
          <div className="home-section-header">
            <h2 className="home-section-title">Shows</h2>
          </div>
          <HomeShows state={concerts} openLink={openLink} />
        </section>
      )}

      {sections.includes('news') && headline && (
        <div className="home-news-line" role="group" aria-label="Music News">
          <span className="home-news-line-label">NEWS</span>
          <button type="button" className="home-news-line-title" onClick={() => openLink(headline.link)} title={headline.title}>{headline.title}</button>
          <button type="button" className="home-section-more" onClick={() => dispatch({ type: 'SET_VIEW', view: 'music-news' })}>See All</button>
        </div>
      )}
    </div>
    {/* Fixed bottom-right; kept outside .home-view (an isolated stacking
        context, home.css) so it layers against the queue panel as in every
        other view. */}
    <ScrollTopButton targetRef={rootRef} />
    {homeMenus.overlays}
    </HomeItemMenusProvider>
  )
}
