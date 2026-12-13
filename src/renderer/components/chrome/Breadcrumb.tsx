import { useMemo, useRef, useSyncExternalStore } from 'react'
import { useNameTicker } from '../playback/lcdTicker'
import { useLibrary } from '../../context/LibraryContext'
import { useNavigation } from '../../context/NavigationContext'
import { useBackLabel } from '../../hooks/useBackLabel'
import { albumKeyFromStrings } from '../../utils/albumKey'
import { albumTitleForKey } from '../../artistLibraryIndex'
import { SMART_PLAYLIST_TITLES } from '../../utils/smartPlaylists'
import { useTop1000Name } from '../../top1000Name'
import { getConcertKey, subscribeConcertKey } from '../../concertNav'
import { getActiveMix, getMixReturnView, subscribeActiveMix } from '../../utils/activeMix'
import { knownIpod, useOpenIpodPlaylist } from '../../ipodPlaylists'
import { backChevron, concertTitle, crumbParts, type CrumbTarget } from '../../titlebarNav'
import type { SmartPlaylistId } from '../../types'

/**
 * The title bar's way back and where you are (Jake, 2026-12-13: "it should be
 * on top bar. make it logical up there"). A "‹" that goes back in history,
 * the same step as ⌘[, the mouse's back button and the swipe — dimmed when
 * there is nowhere to go — then the crumb (Albums › Unplugged), each part
 * before the last a way up to that level. The rules are titlebarNav.ts; this
 * resolves the names and dispatches the same actions the rest of the app uses
 * (a pure observer on LibraryContext, do-not-touch). No page draws a back of
 * its own any more.
 */

export const CRUMB_LINES = '.titlebar-crumb-link, .titlebar-crumb-current'

// A 9×10 chevron in the 22×18 button (app.css .titlebar-back).
const ICON_BACK = (
  <svg width="9" height="10" viewBox="0 0 9 10" aria-hidden="true"><path d="M6 1L2 5l4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
)

export default function Breadcrumb() {
  const { state: lib, dispatch } = useLibrary()
  const { canGoBack, goBack } = useNavigation()
  const back = backChevron(canGoBack, useBackLabel())
  const top1000Name = useTop1000Name()
  const concertKey = useSyncExternalStore(subscribeConcertKey, getConcertKey)
  const mix = useSyncExternalStore(subscribeActiveMix, getActiveMix)
  const openIpodPlaylist = useOpenIpodPlaylist()
  const v = lib.currentView

  // The album key is lowercased, so resolve the display artist + name from the
  // owning track. Only runs on album-detail; memoized on the key.
  const albumInfo = useMemo(() => {
    if (v !== 'album-detail' || !lib.pendingAlbumKey) return null
    const t = lib.tracks.find(tk => albumKeyFromStrings(tk.albumArtist || tk.artist, tk.album) === lib.pendingAlbumKey)
    return t ? { artist: t.albumArtist || t.artist || 'Unknown Artist', album: t.album || 'Unknown Album' } : null
  }, [v, lib.pendingAlbumKey, lib.tracks])
  // A show's title, from its merged row's album (a map built once per library).
  const concert = useMemo(
    () => (v === 'concert-detail' && concertKey ? concertTitle(albumTitleForKey(lib.tracks, concertKey)) : null),
    [v, concertKey, lib.tracks],
  )

  const parts = crumbParts({
    view: v,
    artist: lib.activeArtist,
    album: albumInfo ? { title: albumInfo.album, artist: albumInfo.artist, fromArtist: lib.albumDetailReturnView === 'artist-detail' } : null,
    playlist: v === 'playlist'
      ? lib.playlists.find(p => p.id === lib.activePlaylistId)?.name ?? null
      : v === 'smart-playlist' && lib.activeSmartPlaylist
        ? (lib.activeSmartPlaylist === 'top-1000' ? top1000Name : SMART_PLAYLIST_TITLES[lib.activeSmartPlaylist] ?? null)
        : null,
    concert,
    mix: mix ? { title: mix.title, from: getMixReturnView() } : null,
    ipod: (() => {
      const device = openIpodPlaylist?.device
      const ipod = device ? knownIpod(device) : null
      return device && ipod ? { name: ipod.ipodName, listId: device === 'top1000' ? 'top-1000' : `ipod-list-${device}` } : null
    })(),
  })

  const go = (to: CrumbTarget): void => {
    if (to.kind === 'view') dispatch({ type: 'SET_VIEW', view: to.view })
    else if (to.kind === 'artist') dispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: to.name })
    else dispatch({ type: 'VIEW_SMART_PLAYLIST', id: to.id as SmartPlaylistId })
  }
  const crumbs = parts.map(({ label, to }) => ({ label, onClick: to ? () => go(to) : undefined }))

  // Names never clip (Jake's rule): the title bar has one line, so a name
  // longer than its crumb ticks past like the toolbar pill's (lcdTicker.ts).
  const navRef = useRef<HTMLElement>(null)
  useNameTicker(navRef, CRUMB_LINES)

  return (
    <nav className="titlebar-crumbs" aria-label="Location" ref={navRef}>
      <button
        type="button"
        className="titlebar-back"
        onClick={goBack}
        disabled={!back.enabled}
        aria-label={back.label}
        title={back.label}
      >
        {ICON_BACK}
      </button>
      {crumbs.map((c, i) => (
        <span className="titlebar-crumb-seg" key={`${i}-${c.label}`}>
          {i > 0 && <span className="titlebar-crumb-sep" aria-hidden="true">›</span>}
          {c.onClick
            ? <button type="button" className="titlebar-crumb-link" onClick={c.onClick} title={`Go to ${c.label}`}><span>{c.label}</span></button>
            : <span className="titlebar-crumb-current" title={c.label}><span>{c.label}</span></span>}
        </span>
      ))}
    </nav>
  )
}
