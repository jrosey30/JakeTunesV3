/**
 * The Top 1000's blind check, on a page of its own (2026-12-19). The quiz it used to open from is
 * retired (Brief 272: homemini publishes the list from what Jake plays and what he has already
 * answered). The sidebar shows the row only while there are questions left.
 */
import { useCallback, useMemo } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { albumKeyOf } from '../utils/albumKey'
import { buildNormalizedArtworkIndex, lookupArtwork } from '../utils/artworkLookup'
import type { Track } from '../types'
import Top1000AuditPanel from './Top1000AuditPanel'
import '../styles/top1000-check.css'

export default function Top1000CheckView(): JSX.Element {
  const { state: lib } = useLibrary()
  const byId = useMemo(() => new Map(lib.tracks.map((t) => [t.id, t])), [lib.tracks])
  const artIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  const artFor = useCallback((t: Track | undefined): string | undefined => {
    if (!t) return undefined
    return lib.artworkMap[albumKeyOf(t)]
      || lookupArtwork(lib.artworkMap, artIndex, t.albumArtist || t.artist || '', t.album || '')
  }, [lib.artworkMap, artIndex])

  return (
    <div className="t1k-view">
      <Top1000AuditPanel byId={byId} artFor={artFor} />
    </div>
  )
}
