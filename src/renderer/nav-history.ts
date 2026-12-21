/**
 * Pure history-stack logic for NavigationContext, extracted so the tricky
 * "new navigation vs back/forward landing" decision can be unit-tested (the
 * React context + effect that drive it can't be exercised headlessly).
 *
 * `view` is kept as a plain string here to stay dependency-free at runtime
 * (the only import is types); restoreActionFor casts back to ViewName /
 * SmartPlaylistId when it builds the dispatch (every value stored originated
 * from those typed fields). A location's page identity is keptView.ts locationKey.
 */
import type { ViewName, SmartPlaylistId } from './types'

export interface NavLocation {
  view: string
  playlistId: string | null
  smartPlaylistId: string | null
  artist: string | null
  albumKey: string | null
  /**
   * Which concert (its album key), mixtape (its id), iPod playlist
   * (`device/id`) or mix (its id) a detail view shows. Those pages are routed
   * by the generic SET_VIEW and keep their subject in a module store
   * (concertNav.ts, mixtapes.ts, ipodPlaylists.ts, utils/activeMix.ts), so
   * until 2026-11-10 history held only the view: concert A → artist → concert
   * B → Back → Back landed on B, the store's last value. Mixes joined on
   * 2026-12-02 (Project Fluidity P0-4: Back to mix A showed mix B).
   */
  detailKey: string | null
}

/** The subjects that live outside the library state, as they are right now. */
export interface DetailSubjects {
  concertKey?: string | null
  mixtapeId?: string | null
  /** The iPod playlist page's `${device}/${id}` (renderer/ipodPlaylists.ts). */
  ipodPlaylistKey?: string | null
  /** The mix page's mix id (utils/activeMix.ts). */
  mixId?: string | null
}

export interface NavHistory {
  history: NavLocation[]
  index: number
}

export function sameLoc(a: NavLocation | undefined, b: NavLocation | undefined): boolean {
  return (
    !!a && !!b &&
    a.view === b.view &&
    a.playlistId === b.playlistId &&
    a.smartPlaylistId === b.smartPlaylistId &&
    a.artist === b.artist &&
    a.albumKey === b.albumKey &&
    (a.detailKey ?? null) === (b.detailKey ?? null)
  )
}

/**
 * Record a location change. If it equals the entry at the current index (a
 * back/forward landing, or a redundant re-dispatch), returns the SAME state
 * object unchanged (identity-comparable). Otherwise it's a NEW navigation:
 * drop any forward entries and push, capping the stack length.
 */
export function recordLocation(state: NavHistory, loc: NavLocation, max = 100): NavHistory {
  if (sameLoc(loc, state.history[state.index])) return state
  const next = state.history.slice(0, state.index + 1)
  next.push(loc)
  const trimmed = next.length > max ? next.slice(next.length - max) : next
  return { history: trimmed, index: trimmed.length - 1 }
}

export function canGoBack(state: NavHistory): boolean {
  return state.index > 0
}

export function canGoForward(state: NavHistory): boolean {
  return state.index < state.history.length - 1
}

/** The navigable slice of LibraryState a location is read from. */
export interface NavigableState {
  currentView: string
  activePlaylistId: string | null
  activeSmartPlaylist: string | null
  activeArtist: string | null
  pendingAlbumKey: string | null
}

/**
 * Where the app is, read from the library state. Each subject is captured ONLY
 * while its own view is showing: the reducer leaves activePlaylistId /
 * activeArtist / pendingAlbumKey lingering after you navigate away (SET_VIEW
 * only swaps currentView), so reading them unconditionally would make two
 * visits to e.g. Albums look like different places and corrupt the stack —
 * and would let a playlist you visited an hour ago define where you are now.
 */
export function locationOf(s: NavigableState, subjects: DetailSubjects = {}): NavLocation {
  return {
    view: s.currentView,
    playlistId: s.currentView === 'playlist' ? s.activePlaylistId : null,
    smartPlaylistId: s.currentView === 'smart-playlist' ? s.activeSmartPlaylist : null,
    artist: s.currentView === 'artist-detail' ? s.activeArtist : null,
    albumKey: s.currentView === 'album-detail' ? s.pendingAlbumKey : null,
    detailKey:
      s.currentView === 'concert-detail' ? (subjects.concertKey || null)
        : s.currentView === 'mixtape-detail' ? (subjects.mixtapeId || null)
          : s.currentView === 'ipod-playlist' ? (subjects.ipodPlaylistKey || null)
            : s.currentView === 'mix-detail' ? (subjects.mixId || null)
              : null,
  }
}


/**
 * The module store a history entry's subject goes back into BEFORE its
 * restore action is dispatched, so Back / Forward to a concert or a mixtape
 * opens the one that entry was, not the one opened last. Null: the entry has
 * no such subject (or was recorded without one — the store is left as it is).
 */
export function detailSubjectFor(t: NavLocation): { store: 'concert' | 'mixtape' | 'ipod-playlist' | 'mix'; key: string } | null {
  if (!t.detailKey) return null
  if (t.view === 'concert-detail') return { store: 'concert', key: t.detailKey }
  if (t.view === 'mixtape-detail') return { store: 'mixtape', key: t.detailKey }
  if (t.view === 'ipod-playlist') return { store: 'ipod-playlist', key: t.detailKey }
  if (t.view === 'mix-detail') return { store: 'mix', key: t.detailKey }
  return null
}

/** The existing reducer actions that re-enter a page (no reducer changes). */
export type RestoreAction =
  | { type: 'SET_VIEW'; view: ViewName }
  | { type: 'VIEW_PLAYLIST'; id: string }
  | { type: 'VIEW_SMART_PLAYLIST'; id: SmartPlaylistId }
  | { type: 'VIEW_ARTIST_DETAIL'; artistName: string }
  | { type: 'VIEW_ALBUM_DETAIL'; albumKey: string }

/**
 * The ONE action that re-enters `t` — Back / Forward replay a history entry
 * with it, and the startup restore (App.tsx) reopens the saved page with it,
 * so a history entry and a saved page re-enter identically. A detail page
 * whose subject is missing can't be re-entered: it falls back to the browse
 * root it belongs to (Albums / Artists / Songs).
 */
export function restoreActionFor(t: NavLocation): RestoreAction {
  switch (t.view) {
    case 'playlist':
      return t.playlistId ? { type: 'VIEW_PLAYLIST', id: t.playlistId } : { type: 'SET_VIEW', view: 'songs' }
    case 'smart-playlist':
      return t.smartPlaylistId
        ? { type: 'VIEW_SMART_PLAYLIST', id: t.smartPlaylistId as SmartPlaylistId }
        : { type: 'SET_VIEW', view: 'songs' }
    case 'artist-detail':
      return t.artist ? { type: 'VIEW_ARTIST_DETAIL', artistName: t.artist } : { type: 'SET_VIEW', view: 'artists' }
    case 'album-detail':
      return t.albumKey ? { type: 'VIEW_ALBUM_DETAIL', albumKey: t.albumKey } : { type: 'SET_VIEW', view: 'albums' }
    case 'ipod-playlist':
      // Its subject lives in a module store: no subject, no page.
      return t.detailKey ? { type: 'SET_VIEW', view: 'ipod-playlist' } : { type: 'SET_VIEW', view: 'songs' }
    // The same for a concert, a mixtape and a mix (2026-12-02, P0-4: a concert reopened as
    // "This live album is no longer available.", a mix as an empty page).
    case 'concert-detail':
      return t.detailKey ? { type: 'SET_VIEW', view: 'concert-detail' } : { type: 'SET_VIEW', view: 'concerts' }
    case 'mixtape-detail':
      return t.detailKey ? { type: 'SET_VIEW', view: 'mixtape-detail' } : { type: 'SET_VIEW', view: 'home' }
    case 'mix-detail':
      return t.detailKey ? { type: 'SET_VIEW', view: 'mix-detail' } : { type: 'SET_VIEW', view: 'home' }
    default:
      return { type: 'SET_VIEW', view: t.view as ViewName }
  }
}

/**
 * The page to reopen on, from the saved ui-state (App.tsx writes currentView
 * plus the subjects of the views that have one; `detailKey` is the subject of
 * a concert, mixtape, iPod playlist or mix page, saved since 2026-12-02). Read with the same rule as
 * locationOf — a subject counts only for the view that was showing — because
 * the lingering ids are saved too: an album page saved next to the id of a
 * playlist you visited earlier must reopen as that album, not as the playlist
 * (Jake 2026-10-30: "I flip from Perfecth to a playlist page, and I don't have
 * any way of going back to the Perfecth page"). No saved view → Home. The
 * Record Store room was removed (2026-11-09), so a session saved there
 * reopens on Songs (4.5.0-63). A session saved on a retired shop page reopens
 * where retiredShopView says.
 */
export function savedLocation(ui: Record<string, unknown> | null | undefined): NavLocation {
  const str = (k: string): string | null => { const v = ui?.[k]; return typeof v === 'string' ? v : null }
  const saved = str('currentView')
  const view = saved === null ? 'home' : saved === 'recordstore' ? 'songs' : retiredShopView(saved) ?? saved
  const detailKey = str('detailKey')
  return locationOf({
    currentView: view,
    activePlaylistId: str('activePlaylistId'),
    activeSmartPlaylist: str('activeSmartPlaylist'),
    activeArtist: str('activeArtist'),
    pendingAlbumKey: str('pendingAlbumKey'),
  }, { concertKey: detailKey, mixtapeId: detailKey, ipodPlaylistKey: detailKey, mixId: detailKey })
}

/**
 * Where a session saved on a retired shop page reopens. The STORE became
 * Qobuz, Bandcamp and Downloads (2026-12-13): the old Bandcamp Store view
 * ('store') is the Bandcamp page and the old Download page ('download') is the
 * Qobuz window; the Record Shop ('discovery') and its For You ('new-for-you')
 * are gone, so those reopen on Home, and so does Made for You, which became
 * part of it (2026-12-21). Null for every other view.
 */
export function retiredShopView(saved: string | null | undefined): 'bandcamp' | 'qobuz' | 'home' | null {
  switch (saved) {
    case 'store': return 'bandcamp'
    case 'download': return 'qobuz'
    case 'discovery': case 'new-for-you': case 'made-for-you': return 'home'
    default: return null
  }
}
