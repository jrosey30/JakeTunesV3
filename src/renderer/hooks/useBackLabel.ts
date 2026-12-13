import { useMemo } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { useNavigation } from '../context/NavigationContext'
import { backLabelForLocation } from '../utils/albumBackLabel'
import { albumTitleForKey } from '../artistLibraryIndex'
import { SMART_PLAYLIST_TITLES } from '../utils/smartPlaylists'
import { useTop1000Name } from '../top1000Name'

/**
 * The name of the page Back lands on, as the title bar's ‹ says it
 * (components/chrome/Breadcrumb.tsx; it was the pages' back pill until
 * 2026-12-13). ONE place resolves the names a history step only holds ids
 * for — the album's title from its key, the playlist's name from its id —
 * and hands them to utils/albumBackLabel.ts, the single naming. Null when
 * there is nothing to go back to (the ‹ is dimmed then).
 */
export function useBackLabel(): string | null {
  const { canGoBack, backTo, backToSearch } = useNavigation()
  const { state: lib } = useLibrary()
  // The Top 1000 can be renamed (2026-11-09).
  const top1000Name = useTop1000Name()
  const albumKey = backTo?.view === 'album-detail' ? backTo.albumKey : null
  // The key is lowercased, so the title comes from the owning track (the
  // titlebar breadcrumb resolves it the same way). Memoized on the key.
  // (A map built once per library — artistLibraryIndex.ts — not a scan of
  // every track each time the page Back lands on changes.)
  const album = useMemo(() => (albumKey ? albumTitleForKey(lib.tracks, albumKey) : null), [albumKey, lib.tracks])
  const playlist = backTo?.view === 'playlist' && backTo.playlistId
    ? lib.playlists.find((p) => p.id === backTo.playlistId)?.name ?? null
    : backTo?.view === 'smart-playlist' && backTo.smartPlaylistId
      ? (backTo.smartPlaylistId === 'top-1000' ? top1000Name : SMART_PLAYLIST_TITLES[backTo.smartPlaylistId] ?? null)
      : null
  if (!canGoBack) return null
  return backLabelForLocation(backTo, backToSearch, { album, playlist })
}
