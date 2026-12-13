import { useLibrary } from '../context/LibraryContext'
import HomeView from '../views/HomeView'
import SongsView from '../views/SongsView'
import ArtistsView from '../views/ArtistsView'
import ArtistDetailView from '../views/ArtistDetailView'
import AlbumsView from '../views/AlbumsView'
import AlbumDetailView from '../views/AlbumDetailView'
import ConcertsView from '../views/ConcertsView'
import ShowsView from '../views/ShowsView'
import ConcertDetailView from '../views/ConcertDetailView'
import MixtapeView from '../views/MixtapeView'
import MixDetailView from '../views/MixDetailView'
import IpodPlaylistView from '../views/IpodPlaylistView'
import GenresPage from '../views/GenresPage'
import QobuzView from '../views/QobuzStore/QobuzView'
import StoreView from '../views/BandcampStore/StoreView'
import ListenToTheListView from '../views/ListenToTheListView'
import DJView from '../views/DJView'
import MusicManView from '../views/MusicManView'
import PlaylistView from '../views/PlaylistView'
import SmartPlaylistView from '../views/SmartPlaylistView'
import DeviceView from '../views/DeviceView'
import IpodIdentityBar from './IpodIdentityBar'
import CDImportView from '../views/CDImportView'
import ScotusView from '../views/ScotusView'
import RockDnaView from '../views/RockDnaView'
import YearInReviewView from '../views/YearInReviewView'
import MadeForYouView from '../views/MadeForYouView'
import NewsView from '../views/NewsView'
import Top1000QuizView from '../views/Top1000QuizView'
import ViewModeToggle from './ViewModeToggle'
import { useDiscHandoffView } from '../discHandoff'
import { pageSlideRunning } from '../pageSlide'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { nextKeptRoot, viewTransitionKey, type KeptRoot } from '../keptView'
import { NavArrivalContext } from '../context/NavArrivalContext'
import { prewarmArtistLibraryIndex } from '../artistLibraryIndex'
import { primeArtistPage } from '../artistPageSeed'
import { subscribeAliases, getAliasVersion } from '../utils/artistAlias'
import { foldName } from '../releaseKinds'
import { navDxNavigated } from '../navDxDom'
import { noteScreen } from '../usageLog'
import { isHistoryArrival, settleHistoryNavigation, pageArrival } from '../navIntent'
import { useNavigation } from '../context/NavigationContext'
import { getConcertKey, subscribeConcertKey } from '../concertNav'
import { getMixtapeId, subscribeMixtapes } from '../mixtapes'
import { getOpenIpodPlaylistKey, subscribeOpenIpodPlaylist } from '../ipodPlaylists'
import { getActiveMixId, subscribeActiveMix } from '../utils/activeMix'
import { useBackLabel } from '../hooks/useBackLabel'
import { reservesBackStrip, showsSharedBack } from '../backPill'
import BackButton from './chrome/BackButton'
import RadioView from '../views/RadioView'
import JakeTunesRadioBridge from './JakeTunesRadioBridge'
import '../styles/main-content.css'

/**
 * Arrive vs return, decided ONCE per mounted page (its key) and then held for that page's
 * lifetime — flipping data-nav later would restart the very entrance animations the return
 * switched off. `destination` is the page's identity as history knows it (keptView.ts
 * locationKey; a kept grid is 'kept:artists' on screen and 'artists' in history). Reading the
 * Back / Forward mark is pure; it is cleared only once the page it was for is on screen
 * (navIntent.ts, Project Fluidity R2).
 */
function useNavArrival(key: string, destination: string): 'return' | 'arrive' | 'restore' {
  const ref = useRef<{ key: string; kind: 'return' | 'arrive' | 'restore' } | null>(null)
  if (!ref.current || ref.current.key !== key) {
    ref.current = { key, kind: pageArrival(ref.current === null, isHistoryArrival(destination)) }
  }
  useLayoutEffect(() => {
    if (ref.current?.kind === 'return') settleHistoryNavigation(destination)
  }, [key, destination])
  return ref.current.kind
}

function renderKeptRoot(root: KeptRoot): JSX.Element {
  switch (root) {
    case 'artists': return <ArtistsView />
    case 'albums': return <AlbumsView />
  }
}

// V5 facelift: views that get the List / Grid / Cover Flow mode bar.
// Only the flat-table views — Albums is already the grid metaphor;
// Artists / Genres have their own browse structures.
const MODE_ELIGIBLE = new Set(['songs', 'playlist', 'smart-playlist'])

export default function MainContent() {
  const { state } = useLibrary()
  const isMusicMan = state.currentView === 'musicman'

  // The view on screen. Normally the current one; for the Island Albums
  // disc handoff (Home ↔ the album page that came out of the jewel case's
  // disc) the previous view is held for the frame the View Transition
  // captures it, then swapped inside the transition (discHandoff.ts).
  // pageKey / keyNow (V7 page slide): the page held for the slide's picture
  // renders with the NEW state, so it slides only if it would still show its
  // own subject (a deleted playlist would be a blank page sliding away).
  // The subjects that live in module stores (concert, mixtape, iPod playlist, mix): part of
  // the page's identity, so a page of one never shows another's state (keptView.ts).
  const concertKey = useSyncExternalStore(subscribeConcertKey, getConcertKey)
  const mixtapeId = useSyncExternalStore(subscribeMixtapes, getMixtapeId)
  const ipodPlaylistKey = useSyncExternalStore(subscribeOpenIpodPlaylist, getOpenIpodPlaylistKey)
  const mixId = useSyncExternalStore(subscribeActiveMix, getActiveMixId)   // set before its SET_VIEW, in the same click (MadeForYou.tsx)
  const subjects = { concertKey, mixtapeId, ipodPlaylistKey, mixId }
  const keyNow = (v: string): string => viewTransitionKey(v, {
    activePlaylistId: state.activePlaylistId,
    activeSmartPlaylist: state.activeSmartPlaylist,
    activeArtist: state.activeArtist,
    albumKey: v === 'album-detail' ? state.pendingAlbumKey : null,
    ...subjects,
  })
  const shown = useDiscHandoffView({
    view: state.currentView,
    albumKey: state.currentView === 'album-detail' ? state.pendingAlbumKey : null,
    pageKey: keyNow(state.currentView),
    keyNow,
  })
  const view = shown.view

  // Jake, 2026-10-30 ("never used those arrows. make going back obvious on
  // every page"): the shared back pill, in a strip above whatever view is
  // showing, on every page without a back control of its own (backPill.ts) —
  // hidden when there is nothing to go back to. Its label is the page Back
  // lands on (useBackLabel: ONE naming with the album / artist / concert
  // pages' own pills).
  const { canGoBack, goBack } = useNavigation()
  const backLabel = useBackLabel()
  const backStrip = showsSharedBack(view, canGoBack) && backLabel !== null

  // For PlaylistView and SmartPlaylistView the "identity" of the view
  // is the active playlist id — we want a fresh fade-in when the user
  // clicks a different playlist, not just when they switch view type.
  const transitionKey = viewTransitionKey(view, {
    activePlaylistId: state.activePlaylistId,
    activeSmartPlaylist: state.activeSmartPlaylist,
    activeArtist: state.activeArtist,
    albumKey: shown.albumKey,
    ...subjects,
  })

  // 2026-10-21: the grid you came from (Artists / Albums) stays mounted,
  // hidden, under the artist and album pages — back is an unhide, not a
  // rebuild (keptView.ts has the measurements). Follows the view ON SCREEN
  // (the disc handoff may hold the previous one for a frame). Derived during
  // render ("adjust state while rendering"), so the very first render of a
  // new view already knows what to keep.
  const [kept, setKept] = useState<KeptRoot | null>(() => nextKeptRoot(view, null))
  const wantKept = nextKeptRoot(view, kept)
  if (wantKept !== kept) setKept(wantKept)
  const keptActive = wantKept !== null && view === wantKept
  const activeKey = keptActive ? `kept:${wantKept}` : transitionKey
  const arrival = useNavArrival(activeKey, transitionKey)
  // V7: a page mounted inside a page slide arrives by the slide; its own fade
  // stays off for its lifetime (main-content.css [data-slide]). Fixed once per
  // page, like data-nav, so the fade never starts late.
  const slideRef = useRef<{ key: string; slid: boolean } | null>(null)
  if (!slideRef.current || slideRef.current.key !== activeKey) slideRef.current = { key: activeKey, slid: pageSlideRunning() }
  const slid = slideRef.current.slid ? '' : undefined
  // The kept page's data-nav is fixed at ITS mount (see useNavArrival).
  const keptArrivalRef = useRef<{ root: KeptRoot; kind: 'return' | 'arrive' | 'restore' } | null>(null)
  if (wantKept && keptActive && keptArrivalRef.current?.root !== wantKept) keptArrivalRef.current = { root: wantKept, kind: arrival }
  if (!wantKept) keptArrivalRef.current = null
  // The artist page's per-library answers (which tracks are whose, every
  // album's facts) are built in idle time whenever the library or the alias
  // map changes, never on the click that opens an artist (artistLibraryIndex.ts);
  // the first build also fetches what the page's first frame draws from disk.
  const aliasVersion = useSyncExternalStore(subscribeAliases, getAliasVersion)
  useEffect(() => prewarmArtistLibraryIndex(state.tracks, foldName, primeArtistPage), [state.tracks, aliasVersion])
  // dx.nav (off unless flagged on): one row per page shown.
  const lastKeyRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    const from = lastKeyRef.current
    lastKeyRef.current = activeKey
    if (from !== null) navDxNavigated({ from, to: activeKey, kind: arrival === 'return' ? 'return' : 'arrive', remount: !keptActive })
    // The usage log takes every page, dx.nav or not (usageLog.ts).
    if (from !== null) noteScreen({ from, to: activeKey, kind: arrival === 'return' ? 'return' : 'arrive', remount: !keptActive })
  }, [activeKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Parking a page must not leave keyboard focus on one of its cards — Space /
  // Enter on a hidden artist card would navigate from under the detail page.
  const keptBoxRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = document.activeElement
    if (!keptActive && el instanceof HTMLElement && keptBoxRef.current?.contains(el)) el.blur()
  }, [keptActive])

  // Brief 023: MusicManView stays MOUNTED across navigation — its
  // wrapper is just toggled visible/hidden based on currentView. This
  // preserves chat history, in-flight analysis state, caller selection,
  // scroll position, and DJ Mode state when the user clicks Songs /
  // Albums / etc. and comes back. The previous unmount-on-switch
  // pattern erased the whole conversation on a single Songs-view trip.
  //
  // Other views still mount/unmount per their existing fade-on-switch
  // behavior — none of them have session-local state worth preserving,
  // and unmount-on-switch keeps the React tree from accumulating
  // background work in views the user isn't looking at.
  let viewElement: JSX.Element | null = null
  if (!keptActive) switch (view) {
    case 'home': viewElement = <HomeView />; break
    case 'songs': viewElement = <SongsView />; break
    case 'artists': viewElement = <ArtistsView />; break
    case 'artist-detail': viewElement = <ArtistDetailView />; break
    case 'albums': viewElement = <AlbumsView />; break
    case 'album-detail': viewElement = <AlbumDetailView />; break
    case 'concerts': viewElement = <ConcertsView />; break
    case 'radio': viewElement = <RadioView />; break   // JakeTunes Radio (2026-12-13)
    case 'shows': viewElement = <ShowsView />; break   // V7: Home's Shows See All
    case 'year-in-review': viewElement = <YearInReviewView />; break
    case 'made-for-you': viewElement = <MadeForYouView />; break
    case 'music-news': viewElement = <NewsView />; break
    case 'top1000': viewElement = <Top1000QuizView />; break
    case 'concert-detail': viewElement = <ConcertDetailView />; break
    case 'mixtape-detail': viewElement = <MixtapeView />; break
    case 'ipod-playlist': viewElement = <IpodPlaylistView />; break
    case 'mix-detail': viewElement = <MixDetailView />; break
    case 'genres': viewElement = <GenresPage />; break   // Browse (GenresView, untouched) | Icebergs
    // STORE (2026-12-13): Qobuz and Bandcamp are the real sites in the
    // embedded window. The Record Shop page and its For You are gone; a session
    // saved on either reopens on Home (nav-history.ts savedLocation).
    case 'qobuz': viewElement = <QobuzView />; break
    case 'bandcamp': viewElement = <StoreView />; break
    case 'dj': viewElement = <DJView />; break
    // The Listening List is its own page (it was a Record Shop tab).
    case 'listen-to-the-list': viewElement = <ListenToTheListView />; break
    case 'musicman': break  // handled by the always-mounted wrapper below
    case 'playlist': viewElement = <PlaylistView />; break
    case 'smart-playlist': viewElement = <SmartPlaylistView />; break
    // Which iPod this is sits above the Device page (DeviceView is do-not-touch).
    case 'device': viewElement = (
      <div className="view-with-mode-bar">
        <IpodIdentityBar />
        <div className="view-mode-bar-content"><DeviceView /></div>
      </div>
    ); break
    case 'cd-import': viewElement = <CDImportView />; break
    case 'scotus': viewElement = <ScotusView />; break
    // Rock DNA left the Record Shop's tabs (2026-11-09): a quiz, not a place
    // to shop. The shop's "What I've learned" strip links here.
    case 'rock-dna': viewElement = <RockDnaView />; break
    default: viewElement = <SongsView />
  }

  // 4.4.24: subtle 140ms fade-in on view switch. The `key` forces a
  // re-mount of the non-MusicMan wrapper on every transition so the
  // CSS animation replays. The MusicMan wrapper deliberately does NOT
  // have a transition key — it never re-mounts after first render, so
  // its fade-in fires once at app start and that's it. State
  // preservation > re-fade on every visit.
  // The shell is a flex column: the back strip (flex: none) ABOVE the view's
  // box (flex: 1 1 auto, min-height: 0), so the view's own height: 100% root
  // keeps scrolling itself and the kept grid's absolute box sits under the
  // strip, never behind it (main-content.css).
  return (
    <div className="main-content-shell">
      {/* JakeTunes Radio plays on every page; this follows the volume and ends it when the library plays. */}
      <JakeTunesRadioBridge />
      {/* The strip keeps its height whether or not the pill shows (backPill.ts
          reservesBackStrip), so a page doesn't jump when history appears. */}
      {reservesBackStrip(view) && (
        <div className="view-back-strip">
          {backStrip && <BackButton label={backLabel} onClick={goBack} />}
        </div>
      )}
      <div className="main-content-shell-view">
        {wantKept && (
          // Always the same box (absolute, full size) whether shown or parked:
          // swapping display types on park would rebuild its layout, and
          // display:none costs a full relayout on unhide (measured 93 ms on
          // Artists, 70 ms on Albums). Parked = visibility:hidden — the laid-out
          // page stays, scroll intact (main-content.css says why not
          // content-visibility).
          <div
            className={`main-content-view main-content-view--kept${keptActive ? '' : ' main-content-view--parked'}`}
            key={`kept:${wantKept}`}
            ref={keptBoxRef}
            data-nav={keptArrivalRef.current?.kind === 'return' ? 'return' : undefined}
            aria-hidden={keptActive ? undefined : true}
          >
            {renderKeptRoot(wantKept)}
          </div>
        )}
        {viewElement !== null && (
          <div className="main-content-view" key={transitionKey} data-nav={arrival === 'return' ? 'return' : undefined} data-slide={slid}>
            {MODE_ELIGIBLE.has(view) ? (
              // V5 facelift: thin chrome strip above the view hosting the
              // segmented view-mode toggle, right-aligned (iTunes 10 kept
              // this control top-right). Flex column so the view below
              // keeps its height:100% behavior.
              <div className="view-with-mode-bar">
                <div className="view-mode-bar"><ViewModeToggle /></div>
                <div className="view-mode-bar-content">{viewElement}</div>
              </div>
            ) : <NavArrivalContext.Provider value={arrival}>{viewElement}</NavArrivalContext.Provider>}
          </div>
        )}
        <div
          className="main-content-view"
          style={isMusicMan ? undefined : { display: 'none' }}
        >
          <MusicManView />
        </div>
      </div>
    </div>
  )
}
