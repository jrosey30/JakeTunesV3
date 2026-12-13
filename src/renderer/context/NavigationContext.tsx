import { createContext, useContext, useRef, useState, useEffect, useCallback, useSyncExternalStore, ReactNode } from 'react'
import { useLibrary } from './LibraryContext'
import { recordLocation, locationOf, restoreActionFor, canGoBack as histCanBack, canGoForward as histCanForward } from '../nav-history'
import { locationKey } from '../keptView'
import { getConcertKey, subscribeConcertKey } from '../concertNav'
import { getMixtapeId, subscribeMixtapes } from '../mixtapes'
import { getOpenIpodPlaylistKey, subscribeOpenIpodPlaylist } from '../ipodPlaylists'
import { getActiveMixId, subscribeActiveMix } from '../utils/activeMix'
import { enterSubjectOf } from '../navSubjects'
import { noteNavHow } from '../navDxDom'
import type { NavLocation, NavHistory } from '../nav-history'
import { reopenSearch } from '../searchNav'
import { markHistoryNavigation, clearHistoryNavigation } from '../navIntent'
import { HistorySwipeTracker, mouseButtonNav } from '../historySwipe'

/**
 * Browser-style back/forward history for the app's views.
 *
 * Deliberately an OBSERVER on top of LibraryContext (do-not-touch): it watches
 * the navigable fields of lib.state, records a history stack (pure logic in
 * nav-history.ts), and replays entries via the EXISTING actions (SET_VIEW /
 * VIEW_PLAYLIST / VIEW_SMART_PLAYLIST / VIEW_ARTIST_DETAIL / VIEW_ALBUM_DETAIL —
 * restoreActionFor, the same step the startup restore in App.tsx reopens the
 * saved page with). No reducer changes. goBack/goForward move the index first,
 * then dispatch a restore — so the resulting location change is recognized as
 * a landing (recordLocation returns the same state) rather than a new push.
 */

interface NavigationApi {
  canGoBack: boolean
  canGoForward: boolean
  goBack: () => void
  goForward: () => void
  /** Where goBack() will land (null at the start of history) — so a back
   *  button can name the page it actually returns to. */
  backTo: NavLocation | null
  /** goBack() will re-open a search instead (detail opened from search). */
  backToSearch: boolean
  /** Mark that the next navigation opens a detail FROM a search result, so the
   *  first back out of it re-opens the search dropdown with this query. */
  recordSearch: (query: string) => void
  /** The UI is up (App.tsx, uiReady): the page showing now is the FIRST page.
   *  Forgets the placeholder recorded before the saved page was restored (the
   *  reducer's initial view, which only ever showed behind the splash) —
   *  otherwise every launch offers Back, and the title bar's ‹, to a page nobody
   *  saw. */
  beginHistory: () => void
}

const NavigationContext = createContext<NavigationApi | null>(null)

export function NavigationProvider({ children }: { children: ReactNode }) {
  const { state: lib, dispatch } = useLibrary()
  // Each subject is captured ONLY while its view is showing (locationOf says
  // why: the reducer leaves pendingAlbumKey / activeArtist / activePlaylistId
  // lingering after you navigate away).
  // A concert's and a mixtape's subject live in module stores (those pages are
  // routed by SET_VIEW); read here so two concerts are two places in history.
  const concertKey = useSyncExternalStore(subscribeConcertKey, getConcertKey)
  const mixtapeId = useSyncExternalStore(subscribeMixtapes, getMixtapeId)
  const ipodPlaylistKey = useSyncExternalStore(subscribeOpenIpodPlaylist, getOpenIpodPlaylistKey)
  const mixId = useSyncExternalStore(subscribeActiveMix, getActiveMixId)
  const loc: NavLocation = locationOf(lib, { concertKey, mixtapeId, ipodPlaylistKey, mixId })

  // History in a ref (synchronous read/write across the observer + handlers);
  // `tick` just forces a repaint so derived canGoBack/Forward update.
  const navRef = useRef<NavHistory>({ history: [loc], index: 0 })
  const [, tick] = useState(0)
  const repaint = useCallback(() => tick((n) => n + 1), [])

  // Side-channel for search-as-destination: search isn't a view, so it can't
  // live in the history stack. Instead we remember the query and the history
  // ENTRY the search-opened page created; the first back from that entry
  // restores the origin view AND re-opens the search dropdown.
  //
  // 2026-12-02 (Project Fluidity P1-3): it remembered "the next index" instead,
  // assuming the click would add an entry. A result that was the page already
  // showing added none, so the next unrelated page took the search return, and
  // Back from it reopened an old search. Now the click's search waits for the
  // entry its own navigation creates (in the same commit) and is dropped if
  // there is none.
  const searchReturnRef = useRef<{ query: string; entry: NavLocation } | null>(null)
  const pendingSearchRef = useRef<string | null>(null)
  const [searchClicks, bumpSearchClicks] = useState(0)
  const recordSearch = useCallback((query: string) => {
    pendingSearchRef.current = query
    bumpSearchClicks((n) => n + 1)
  }, [])

  // The latest location, for beginHistory — called from a child's effect,
  // which runs before this provider's own recording effect in the same commit,
  // so the entry it starts from is the restored page.
  const locRef = useRef(loc)
  locRef.current = loc
  const beginHistory = useCallback(() => {
    navRef.current = { history: [locRef.current], index: 0 }
    searchReturnRef.current = null
    pendingSearchRef.current = null
    repaint()
  }, [repaint])

  // One rule for re-entering a page (nav-history.ts) — shared with the startup
  // restore in App.tsx, so a history entry and a saved page land identically.
  const restore = useCallback((t: NavLocation) => {
    // The entry's own concert / mixtape / iPod playlist / mix goes back into its
    // store first, so the page opens on the one that entry was (navSubjects.ts).
    dispatch(restoreActionFor(enterSubjectOf(t)))
  }, [dispatch])

  // Back / Forward to `t`: name the page it is going to (navIntent.ts), unless
  // it is the page already showing (nothing will mount to take the mark).
  const markFor = useCallback((t: NavLocation, direction: 'back' | 'forward') => {
    const key = locationKey(t)
    if (key !== locationKey(locRef.current)) markHistoryNavigation(direction, key)
  }, [])

  // Record location changes. recordLocation returns the SAME object on a
  // back/forward landing (index already moved) or a no-op → identity check
  // tells us whether anything actually changed.
  useEffect(() => {
    const prev = navRef.current
    const next = recordLocation(prev, loc)
    if (next === prev) return
    navRef.current = next
    // A new navigation: a Back / Forward mark still waiting is not for it.
    clearHistoryNavigation()
    // A search result opened this page: the search returns from THIS entry.
    if (pendingSearchRef.current !== null) {
      searchReturnRef.current = { query: pendingSearchRef.current, entry: next.history[next.index] }
      pendingSearchRef.current = null
    }
    repaint()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.view, loc.playlistId, loc.smartPlaylistId, loc.artist, loc.albumKey, loc.detailKey])

  // After the search click's commit (the effect above has run): no new entry
  // means the result was the page already showing — there is nothing for the
  // search to return from.
  useEffect(() => {
    pendingSearchRef.current = null
  }, [searchClicks])

  const goBack = useCallback(() => {
    noteNavHow('back')
    const s = navRef.current
    const sr = searchReturnRef.current
    if (sr && sr.entry === s.history[s.index]) {
      // On a detail opened from search → first back returns to the results:
      // restore the underlying origin view, then re-open the search dropdown.
      searchReturnRef.current = null
      if (s.index > 0) {
        navRef.current = { history: s.history, index: s.index - 1 }
        repaint()
        const t = navRef.current.history[navRef.current.index]
        markFor(t, 'back')
        restore(t)
      }
      reopenSearch(sr.query)
      return
    }
    if (s.index <= 0) return
    searchReturnRef.current = null
    navRef.current = { history: s.history, index: s.index - 1 }
    repaint()
    const t = navRef.current.history[navRef.current.index]
    markFor(t, 'back')
    restore(t)
  }, [restore, repaint, markFor])

  const goForward = useCallback(() => {
    noteNavHow('forward')
    const s = navRef.current
    if (s.index >= s.history.length - 1) return
    navRef.current = { history: s.history, index: s.index + 1 }
    repaint()
    const t = navRef.current.history[navRef.current.index]
    markFor(t, 'forward')
    restore(t)
  }, [restore, repaint, markFor])

  // ⌘[ / ⌘] are the keyboard host's (common/keymap.ts; never while typing),
  // and App runs goBack / goForward for them. Go → Back / Forward picked with
  // the mouse sends 'history-back' / 'history-forward', as the swipe below does.

  // 2026-10-21 — parity with the phone's swipe-back. Every input below runs
  // the same goBack/goForward as the title bar's ‹ and ⌘[ ⌘] (so the same smooth return).
  useEffect(() => {
    const go = (d: 'back' | 'forward' | null): void => { if (d === 'back') goBack(); else if (d === 'forward') goForward() }
    // Mouse side buttons (MX Master's thumb buttons): button 3 / 4. Swallow
    // the press too, so Chromium's own history default never runs.
    const onMouseDown = (e: MouseEvent): void => { if (mouseButtonNav(e.button)) e.preventDefault() }
    const onMouseUp = (e: MouseEvent): void => {
      const d = mouseButtonNav(e.button)
      if (!d) return
      e.preventDefault()
      go(d)
    }
    // Two-finger horizontal swipe (historySwipe.ts has the rules). Never when
    // the gesture belongs to something under the pointer: Cover Flow's side
    // scroll preventDefaults it, and horizontal carousels scroll it.
    const tracker = new HistorySwipeTracker()
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey) return   // pinch-zoom
      // Only a sideways-dominant event pays for the ancestor walk (it reads
      // layout) — ordinary vertical scrolling stays free.
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      const consumed = e.defaultPrevented || (sideways && insideHorizontalScroller(e.target))
      const d = tracker.push({ t: e.timeStamp, dx: e.deltaX, dy: e.deltaY, consumed })
      if (d) noteNavHow('swipe')
      go(d)
    }
    // Main relays the older-style macOS 'swipe' (and Windows/Linux
    // browser-backward/forward app-commands) as menu actions.
    const offMenu = window.electronAPI.onMenuAction?.((action: string) => {
      if (action === 'history-back') goBack()
      else if (action === 'history-forward') goForward()
    })
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('wheel', onWheel)
      offMenu?.()
    }
  }, [goBack, goForward])

  const api: NavigationApi = {
    canGoBack: histCanBack(navRef.current),
    canGoForward: histCanForward(navRef.current),
    goBack,
    goForward,
    backTo: navRef.current.index > 0 ? navRef.current.history[navRef.current.index - 1] : null,
    backToSearch: !!searchReturnRef.current && searchReturnRef.current.entry === navRef.current.history[navRef.current.index],
    recordSearch,
    beginHistory,
  }

  return <NavigationContext.Provider value={api}>{children}</NavigationContext.Provider>
}

/** Is `target` inside something that scrolls sideways (a carousel, a shelf row)? */
function insideHorizontalScroller(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX
      if (ox === 'auto' || ox === 'scroll') return true
    }
  }
  return false
}

export function useNavigation(): NavigationApi {
  const ctx = useContext(NavigationContext)
  if (!ctx) throw new Error('useNavigation must be inside NavigationProvider')
  return ctx
}
