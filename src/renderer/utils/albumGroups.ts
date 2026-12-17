import type { Track } from '../types'
import { albumKeyOf } from './albumKey'
import { sortAlbumTracks } from './albumTrackOrder'
import { compareNames } from './artistSort'
import { listAlbumOrder, type ListAlbumIndex } from '../../common/cover-flow-list'

/// V5 facelift: the album-grouping logic extracted verbatim from
/// AlbumsView.tsx so three consumers share ONE implementation instead of
/// three drifting copies: AlbumsView (whole library), TrackGridView
/// (Grid mode over any track list), CoverFlowView (Cover Flow carousel).
/// Grouping key = albumKeyOf (canonical artist|||album); track order
/// within an album = sortAlbumTracks; album order = compareNames.

export interface Album {
  name: string
  artist: string
  artists: string[]   // all unique artist variants for art lookup
  year: string | number
  tracks: Track[]
}

function newAlbum(t: Track): Album {
  return {
    name: t.album || 'Unknown Album',
    artist: t.albumArtist || t.artist || 'Unknown Artist',
    artists: [],
    year: t.year || '',
    tracks: [],
  }
}

function addToAlbum(album: Album, t: Track): void {
  album.tracks.push(t)
  const a = (t.artist || '').trim()
  if (a && !album.artists.includes(a)) album.artists.push(a)
  if (t.albumArtist) {
    const aa = t.albumArtist.trim()
    if (aa && !album.artists.includes(aa)) album.artists.push(aa)
  }
  if (!album.year && t.year) album.year = t.year
}

export function groupTracksIntoAlbums(tracks: Track[]): Album[] {
  const map = new Map<string, Album>()
  for (const t of tracks) {
    const key = albumKeyOf(t)
    let album = map.get(key)
    if (!album) {
      album = newAlbum(t)
      map.set(key, album)
    }
    addToAlbum(album, t)
  }
  for (const album of map.values()) {
    album.tracks = sortAlbumTracks(album.tracks)
  }
  return Array.from(map.values()).sort((a, b) => compareNames(a.name, b.name))
}

/**
 * Cover Flow over a song list (the iTunes 8-10 split): the same albums, in
 * the order their first song appears in the list as sorted and filtered, with
 * the row lookups that tie each cover to its songs (common/cover-flow-list.ts).
 * `index.order[i]` is album i's key.
 */
export function groupTracksInListOrder(tracks: Track[]): { albums: Album[]; index: ListAlbumIndex } {
  const index = listAlbumOrder(tracks.map(albumKeyOf))
  const albums = index.rowsOf.map((rows) => {
    const album = newAlbum(tracks[rows[0]])
    for (const r of rows) addToAlbum(album, tracks[r])
    album.tracks = sortAlbumTracks(album.tracks)
    return album
  })
  return { albums, index }
}
