/**
 * ConcertsView — the Full Sets list. Reworked 2026-12-13 with the show page
 * (Jake: "very AI sloppy and not neat"): posters in a grid like the Albums tab,
 * each in the one frame (common/concert-poster.ts), the show and the band under
 * it, nothing more. Bands A→Z, ties in chronological order (Jake). Click opens
 * the show, the hover ▶ plays it, right-click is the concert menu (V7 Card).
 * Every word is in ConcertWords (common/concert-words.ts).
 */
import { useMemo, useRef, useState, useSyncExternalStore, useCallback } from 'react'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { useLibrary } from '../context/LibraryContext'
import { subscribeLiveSets, getLiveSetsSnapshot } from '../liveSets'
import { buildNormalizedArtworkIndex, lookupArtwork } from '../utils/artworkLookup'
import { artistSortName, NAME_COLLATOR } from '../utils/artistSort'
import AlbumArtImage from '../components/AlbumArtImage'
import { setConcertKey } from '../concertNav'
import type { LiveSetEntry, Track } from '../types'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import Card from '../components/Card'
import ContextMenu from '../components/ContextMenu'
import { concertMenuEntries } from '../utils/libraryMenus'
import { declaredConcerts } from '../../common/concert-meta'
import { posterMatte } from '../../common/concert-poster'
import { ConcertWords, showTitleParts } from '../../common/concert-words'
import '../styles/albums.css'
import '../styles/concerts.css'
import '../styles/concert-stage.css'
import { noteStart } from '../listening'

interface ConcertRow {
  albumKey: string
  entry: LiveSetEntry
  band: string
  show: string
  artHash?: string
  when: number   // sortable date (ms); NaN-safe
}

/** Sort key for the band: drop a leading "The " so The Postal Service files under P. */
function bandKey(band: string): string {
  return artistSortName(band)
}

export default function ConcertsView() {
  const { state: lib, dispatch: libDispatch } = useLibrary()
  const { state: pb, dispatch: pbDispatch } = usePlayback()
  const { playTrack, togglePlayPause } = useAudio()
  const snap = useSyncExternalStore(subscribeLiveSets, getLiveSetsSnapshot)
  const normalizedArtIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])

  const concerts = useMemo((): ConcertRow[] => {
    // Band and show come from the shared reading the artist
    // page's Live wall uses too (common/concert-meta.ts).
    const byId = new Map(lib.tracks.map((t) => [t.id, t] as const))
    const out: ConcertRow[] = declaredConcerts(snap.sets, (id) => byId.get(id)).map((c) => ({
      albumKey: c.albumKey, entry: c.entry, band: c.band, show: c.show,
      artHash: c.poster || lookupArtwork(lib.artworkMap, normalizedArtIndex, c.band, c.show), when: c.when,
    }))
    return out.sort((a, b) => NAME_COLLATOR.compare(bandKey(a.band), bandKey(b.band)) || (a.when - b.when) || a.show.localeCompare(b.show))
  }, [snap, lib.tracks, lib.artworkMap, normalizedArtIndex])

  const byId = useMemo(() => new Map(lib.tracks.map((t) => [t.id, t] as const)), [lib.tracks])
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; row: ConcertRow; merged: Track } | null>(null)
  const openConcert = useCallback((albumKey: string) => {
    setConcertKey(albumKey)
    libDispatch({ type: 'SET_VIEW', view: 'concert-detail' })
  }, [libDispatch])

  const concertsPageRef = useRef<HTMLDivElement>(null)
  useScrollPersistence('concerts-page', concertsPageRef)
  return (
    <div className="concerts-view albums-view" ref={concertsPageRef}>
      {concerts.length === 0 ? (
        <div className="concerts-empty">{ConcertWords.listEmpty}</div>
      ) : (
        <div className="albums-grid fs-grid">
          {concerts.map((c) => {
            const merged = byId.get(c.entry.mergedTrackId)
            const title = showTitleParts(c.show).title
            // The show that is on: the button pauses it, and carries on from there when paused.
            const current = !!merged && pb.nowPlaying?.id === merged.id
            return (
              <Card
                key={c.albumKey}
                kind="concert"
                name={title}
                className="fs-tile"
                artClassName="fs-tile-art"
                artStyle={{ background: posterMatte(c.entry.concert) }}
                data={{ 'album-key': c.albumKey }}
                onOpen={() => openConcert(c.albumKey)}
                playing={current && pb.isPlaying}
                onPlay={merged ? () => { if (!current) noteStart(merged, { sel: 'song' }); if (current) togglePlayPause(); else playTrack(merged, [merged], 0, undefined, true) } : undefined}
                onMenu={merged ? (e) => setCtxMenu({ x: e.clientX, y: e.clientY, row: c, merged }) : undefined}
                dragIds={merged ? () => [merged.id] : undefined}
                art={c.artHash
                  ? <AlbumArtImage hash={c.artHash} alt={title} className="fs-tile-img" size={320} />
                  : <div className="fs-tile-noart" aria-hidden="true" />}
              >
                <div className="fs-tile-title">{title}</div>
                <div className="fs-tile-band">{c.band}</div>
              </Card>
            )
          })}
        </div>
      )}
      {ctxMenu && (
        <ContextMenu x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)}
          items={concertMenuEntries({
            merged: ctxMenu.merged, band: ctxMenu.row.band, open: () => openConcert(ctxMenu.row.albumKey),
            playlists: lib.playlists, playTrack, libDispatch, pbDispatch,
          })} />
      )}
    </div>
  )
}
