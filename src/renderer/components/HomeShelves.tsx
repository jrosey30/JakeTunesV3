/**
 * The Home's song rows: On Repeat and Recently Added, five songs each, with
 * `between` (New Music, Month by Month) drawn between them. Listen More was
 * the first row until 2026-12-21; its playlist, Listen More Weekly, is in the
 * sidebar.
 *
 *   On Repeat            most plays in 30 days, with the count
 *   Recently Added       newest songs, with the date added
 *
 * V7 — click opens, ▶ plays (common/card-rules.ts): a click opens the song's
 * album; the ▶ on hover plays the song with the whole playlist behind the row
 * queued after it (On Repeat's 30, Recently Added's newest 100). "See All"
 * opens the playlist.
 *
 * Like a library row (Jake, 2026-10-20): right-click a song for the Songs
 * view's song menu (HomeItemMenus); drag it onto Up Next, a sidebar playlist
 * or the iPod Pool (the library's drag payload, utils/trackDrag.ts).
 *
 * The rows come from homemini's merged-history document (renderer/
 * homeShelves.ts), this Mac's own when homemini is away. The cards are Home's
 * album card (.home-album-card), with names that wrap instead of clipping.
 */
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import AlbumArtImage from './AlbumArtImage'
import { useHomeShelves } from '../homeShelves'
import { albumKeyOf } from '../utils/albumKey'
import { lookupArtwork, queueArtworkResolutions } from '../utils/artworkLookup'
import { prefetchAlbumArtHashes } from '../utils/artworkPrefetch'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { useHomeItemMenus } from './HomeItemMenus'
import Card from './Card'
import { HOME_ROW_TITLE, SEE_ALL } from '../../common/card-rules'
import { SHELF_SHOWN, playsLabel, addedLabel, recentlyAddedSongs, recentlyAddedPlay, shelfQueue } from '../../common/home-shelves'
import { isTop25Rankable } from '../../common/top25-rankable'
import type { Track } from '../types'
import { noteStart } from '../listening'

type ShelfAction =
  | { type: 'VIEW_SMART_PLAYLIST'; id: 'recently-added' | 'on-repeat' }
  | { type: 'VIEW_ALBUM_DETAIL'; albumKey: string }
  | { type: 'ADD_ARTWORK'; key: string; hash: string }

interface Props {
  /** The whole library (ids resolve here). */
  tracks: Track[]
  /** HomeView's REGULAR projection — a declared concert's songs never show. */
  regularTracks: Track[]
  artworkMap: Record<string, string>
  artIndex: Map<string, string>
  dispatch: (action: ShelfAction) => void
  playTrack: (track: Track, queue?: Track[], queueIndex?: number, djTransition?: boolean, freshContext?: boolean, preserveOrder?: boolean) => void
  /** Drawn between the two rows. */
  between?: ReactNode
}

interface SongCard { track: Track; note: string; count: boolean }

function Placeholder(): JSX.Element {
  return (
    <div className="home-album-art-placeholder">
      <svg width="32" height="32" viewBox="0 0 40 40" fill="none" stroke="#999" strokeWidth="1.5" aria-hidden="true">
        <circle cx="20" cy="20" r="18" />
        <circle cx="20" cy="20" r="6" />
        <circle cx="20" cy="20" r="2" fill="#999" />
      </svg>
    </div>
  )
}

function SongRow({ title, scrollKey, cards, artFor, playTrack, openAll, fullQueue, openAlbum }: {
  title: string
  scrollKey: string
  cards: SongCard[]
  artFor: (t: Track) => string | undefined
  playTrack: Props['playTrack']
  /** "See All" opens this playlist; with none there is no See All (V7: See
   *  All always opens a page, it never grows the row in place). */
  openAll?: () => void
  /** The ▶ queues this whole list (the row shows its first few); default: the shown cards. */
  fullQueue?: Track[]
  /** A click opens the song's album. */
  openAlbum: (t: Track) => void
}): JSX.Element {
  const menus = useHomeItemMenus()
  const rowRef = useRef<HTMLDivElement>(null)
  useScrollPersistence(scrollKey, rowRef)
  const shown = cards.slice(0, SHELF_SHOWN)
  const queue = fullQueue ?? shown.map((c) => c.track)
  return (
    <section className="home-section home-shelves-row" aria-label={title}>
      <div className="home-section-header">
        <h2 className="home-section-title">{title}</h2>
        {openAll && (
          <button type="button" className="home-section-more" onClick={openAll}>{SEE_ALL}</button>
        )}
      </div>
      <div className="home-card-row" role="list" ref={rowRef}>
        {shown.map((c, i) => {
          const hash = artFor(c.track)
          const go = recentlyAddedPlay(queue, i)
          const play = () => {
            if (!go) return
            noteStart(go.queue[go.start], { sel: 'song', from: 'home' })
            playTrack(go.queue[go.start]!, go.queue, go.start, undefined, true, true)
          }
          // V7: click opens the song's album; the hover ▶ plays it with the
          // rest of the list after it (it used to play on a plain click).
          return (
            <Card
              key={c.track.id}
              kind="song"
              role="listitem"
              name={c.track.title}
              className="home-album-card home-album-card--shelf"
              artClassName="home-album-art"
              onOpen={() => openAlbum(c.track)}
              onPlay={play}
              playTitle={`Play ${c.track.title}, with the rest of this list after it`}
              onMenu={(e) => menus?.openSongMenu(e, c.track, play, queue, i)}
              dragIds={() => [c.track.id]}
              title={`${c.track.title} — ${c.track.artist}`}
              art={hash ? <AlbumArtImage hash={hash} alt={c.track.album || c.track.title} onLoad={(e) => e.currentTarget.classList.add('home-album-art-loaded')} /> : <Placeholder />}
            >
              <div className="home-album-info">
                <div className="home-album-title">{c.track.title}</div>
                <div className="home-album-artist">{c.track.artist}</div>
                <div className={`home-shelves-note${c.count ? ' home-shelves-note--count' : ''}`}>{c.note}</div>
              </div>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

export default function HomeShelves({ tracks, regularTracks, artworkMap, artIndex, dispatch, playTrack, between }: Props): JSX.Element {
  const { shelves } = useHomeShelves(tracks, regularTracks)

  const byId = useMemo(() => {
    const m = new Map<number, Track>()
    for (const t of regularTracks) m.set(t.id, t)
    return m
  }, [regularTracks])

  const artFor = useCallback((t: Track): string | undefined => {
    const key = albumKeyOf(t)
    if (artworkMap[key]) return artworkMap[key]
    return lookupArtwork(artworkMap, artIndex, t.albumArtist || t.artist || '', t.album || '')
  }, [artworkMap, artIndex])

  const heavy = useMemo((): SongCard[] => (shelves?.listeningALot ?? [])
    .map((h) => { const track = byId.get(h.id); return track ? { track, note: playsLabel(h.plays), count: true } : null })
    .filter((c): c is SongCard => c !== null), [shelves, byId])
  // A click plays through the whole playlist behind the row, not the cards on screen.
  const listOf = useCallback((ids: readonly number[] | undefined): Track[] => (ids ?? [])
    .map((id) => byId.get(id))
    .filter((t): t is Track => t !== undefined), [byId])
  const heavyQueue = useMemo(() => shelfQueue(heavy.map((c) => c.track), listOf(shelves?.onRepeat)), [heavy, shelves, listOf])
  // Recently Added is SONGS (Jake, 2026-10-22): the newest 100 by date added;
  // the row draws 5 and a click queues all 100. Computed from the library, so
  // it is the same list whether or not homemini's document has arrived.
  // Phone twin: ios/JakeTunesMobile/HomeShelves.swift RecentlyAddedShelf.
  const recentSongs = useMemo((): Track[] => recentlyAddedSongs(
    regularTracks, { hidden: new Set<string>(), rankable: (t) => isTop25Rankable(t) },
  ), [regularTracks])
  const recent = useMemo((): SongCard[] => recentSongs.map((track) => ({
    track, note: addedLabel(Date.parse(track.dateAdded || '')), count: false,
  })), [recentSongs])

  // Covers the artwork map doesn't know yet: ask main to resolve them, and
  // warm the ones it does (the same two steps the old Recently Added row took).
  useEffect(() => {
    const firsts = [...heavy.map((c) => c.track), ...recent.slice(0, SHELF_SHOWN).map((c) => c.track)]
    const missing = firsts.filter((t) => !artFor(t)).map((t) => ({ artist: t.albumArtist || t.artist || '', album: t.album || '' }))
    if (missing.length) queueArtworkResolutions(missing, dispatch)
    prefetchAlbumArtHashes(firsts.map(artFor), 320)
  }, [heavy, recent, artFor, dispatch])

  const openAlbum = useCallback((t: Track) => dispatch({ type: 'VIEW_ALBUM_DETAIL', albumKey: albumKeyOf(t) }), [dispatch])
  // V7: each row is named for the playlist its See All opens.
  return (
    <>
      {heavy.length > 0 && (
        <SongRow title={HOME_ROW_TITLE['on-repeat']} scrollKey="home-row-listening-a-lot" cards={heavy} artFor={artFor} playTrack={playTrack} openAlbum={openAlbum}
          fullQueue={heavyQueue} openAll={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: 'on-repeat' })} />
      )}
      {between}
      {recent.length > 0 && (
        <SongRow title={HOME_ROW_TITLE['recently-added']} scrollKey="home-row-recent" cards={recent} artFor={artFor} playTrack={playTrack} openAlbum={openAlbum}
          fullQueue={recentSongs} openAll={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: 'recently-added' })} />
      )}
    </>
  )
}
