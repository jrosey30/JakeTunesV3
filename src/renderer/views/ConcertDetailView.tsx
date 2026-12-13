/**
 * ConcertDetailView — one Full Set's page. Reworked 2026-12-13 (Jake: "we need
 * to rework the full set page its very AI sloppy and not neat"; on the page it
 * replaced: "it just looks cheap"). The album page is the model:
 *
 *   • A brushed-metal header like the album page's: the poster in the one frame
 *     every surface uses (common/concert-poster.ts: 961:1292, whole, on a matte
 *     of its own edge colour, nothing drawn on top), and beside it the band, the
 *     show's title with its parentheses on a quiet line, one facts line, Play
 *     Full Set, and where Jake left off (common/fullset-resume.ts).
 *   • The setlist: a plain numbered list, title and time, the playing song
 *     marked with the speaker the song table uses.
 *   • Everything else is in the menu (the … button, or right-click): choose a
 *     poster (a dropped image still works), notes when there are some, go to
 *     the artist or the album, keep the songs, remove the Full Set.
 *
 * Every word is in ConcertWords (common/concert-words.ts). A click on a song
 * plays the show, never a jump to that song (common/concert-start.ts).
 */
import React, { useMemo, useEffect, useState, useRef, useSyncExternalStore, useCallback } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { planConcertStart } from '../../common/concert-start'
import { useAudio } from '../hooks/useAudio'
import { subscribeLiveSets, getLiveSetsSnapshot, ensureLiveSetsLoaded, liveSetFor, cueAt, promoteTrackToLibrary, keepEverySongInLibrary, unregisterLiveSet, updateConcertMeta, cleanLiveTitle as cleanTitle } from '../liveSets'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { useNavigation } from '../context/NavigationContext'
import { useBackLabel } from '../hooks/useBackLabel'
import BackButton from '../components/chrome/BackButton'
import { getConcertKey, subscribeConcertKey } from '../concertNav'
import { buildNormalizedArtworkIndex, lookupArtwork } from '../utils/artworkLookup'
import { albumKeyOf } from '../utils/albumKey'
import { canonicalArtist } from '../utils/artistAlias'
import AlbumArtImage from '../components/AlbumArtImage'
import ContextMenu, { type MenuEntry } from '../components/ContextMenu'
import { songsNotKept } from '../../common/concert-keep-songs'
import RemoveConcertDialog from '../components/RemoveConcertDialog'
import type { LiveSetCue, Track } from '../types'
import '../styles/concerts.css'
import '../styles/concert-detail.css'
import '../styles/album-page.css'
import '../styles/concert-stage.css'
import { posterMatte } from '../../common/concert-poster'
import { ConcertWords, showTitleParts, showFacts, showTitleSize } from '../../common/concert-words'
import { bumpArtRevisions } from '../artRevision'
import { setNotice } from '../activity'
import { PlayIcon } from '../components/TransportIcons'
import { SpeakerPlayingIcon } from '../assets/icons/SpeakerIcon'
import { subscribeFullSetSpots, getFullSetSpots, ensureFullSetSpotsLoaded, requestFullSetStartFromTop } from '../fullsetResume'

function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
function parseMeta(show: string, sampleTitle: string, override?: { venue?: string; date?: string }): { venue?: string; date?: string } {
  if (override && (override.venue || override.date)) return { venue: override.venue, date: override.date }
  let venue: string | undefined, date: string | undefined
  const m = /\(live\s+(?:at|from)\s+([^,]+),\s*(.+?)\)\s*$/i.exec(sampleTitle || '')
  if (m) { venue = m[1].trim(); date = m[2].trim() }
  if (!date) { const d = /([A-Z][a-z]+\.?\s+\d[\d\s&,–-]*\d{4})/.exec(show || ''); if (d) date = d[1].trim() }
  return { venue, date }
}

export default function ConcertDetailView() {
  const { state: lib, dispatch: libDispatch } = useLibrary()
  const { state: pb, dispatch: pbDispatch } = usePlayback()
  const { playTrack, togglePlayPause } = useAudio()
  useEffect(() => { void ensureLiveSetsLoaded(); void ensureFullSetSpotsLoaded() }, [])
  const liveSetsLoaded = useSyncExternalStore(subscribeLiveSets, getLiveSetsSnapshot).loaded
  const spots = useSyncExternalStore(subscribeFullSetSpots, getFullSetSpots).spots
  const albumKey = useSyncExternalStore(subscribeConcertKey, getConcertKey)
  const normalizedArtIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  const concertPageRef = useRef<HTMLDivElement>(null)
  useScrollPersistence(`concert:${albumKey}`, concertPageRef)

  const liveSet = liveSetFor(albumKey, lib.tracks)
  const mergedTrack = liveSet ? (lib.tracks.find((t) => t.id === liveSet.mergedTrackId) ?? null) : null
  const sourceTrack = liveSet ? (lib.tracks.find((t) => t.id === liveSet.cues[0]?.trackId) ?? null) : null

  const meta = useMemo(() => {
    if (!liveSet) return { band: '', show: '', venue: undefined as string | undefined, date: undefined as string | undefined, artHash: undefined as string | undefined }
    const band = liveSet.cues[0]?.artist || sourceTrack?.artist || ''
    const show = sourceTrack?.album?.replace(/\s*\(Live Set\)\s*$/i, '') || albumKey.split('|||')[1] || ''
    const { venue, date } = parseMeta(show, liveSet.cues[0]?.title || '', liveSet.concert)
    const artHash = liveSet.concert?.poster || lookupArtwork(lib.artworkMap, normalizedArtIndex, band, show)
    return { band, show, venue, date, artHash }
  }, [liveSet, sourceTrack, lib.artworkMap, normalizedArtIndex, albumKey])

  const setPlaying = !!(mergedTrack && pb.nowPlaying?.id === mergedTrack.id)
  const activeCue = liveSet && setPlaying ? cueAt(liveSet, pb.position * 1000) : null

  // Every click on this page's songs and the Play button runs this one rule
  // (common/concert-start.ts): not playing → play the show; already the current
  // track → nothing, except that a paused show carries on. Where it starts is
  // fullset-resume's: where Jake left off, or the top.
  const startShow = useCallback(() => {
    if (!mergedTrack) return
    if (setPlaying && !pb.isPlaying) { togglePlayPause(); return }
    const plan = planConcertStart({ showIsCurrent: setPlaying, repeat: pb.repeat })
    if (plan.action === 'none') return
    // A stale repeat-one would loop the entire merged set.
    if (plan.clearRepeatOne) pbDispatch({ type: 'SET_REPEAT', mode: 'off' })
    const sets = Object.values(getLiveSetsSnapshot().sets)
      .filter((e) => lib.tracks.some((t) => t.id === e.mergedTrackId))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    const queue = sets.map((e) => lib.tracks.find((t) => t.id === e.mergedTrackId)).filter(Boolean) as Track[]
    const idx = Math.max(0, queue.findIndex((t) => t.id === mergedTrack.id))
    playTrack(mergedTrack, queue.length ? queue : [mergedTrack], idx, undefined, true)
  }, [mergedTrack, setPlaying, pb.isPlaying, pb.repeat, pbDispatch, lib.tracks, playTrack, togglePlayPause])
  const startFromTop = useCallback(() => {
    if (!mergedTrack) return
    requestFullSetStartFromTop(mergedTrack.id)
    startShow()
  }, [mergedTrack, startShow])

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [cueCtx, setCueCtx] = useState<{ x: number; y: number; cue: LiveSetCue } | null>(null)
  // Notes are kept as they were; the page shows them only when asked (the menu's Notes…).
  const savedNotes = liveSet?.concert?.notes ?? ''
  const [notesDraft, setNotesDraft] = useState('')
  const [notesOpen, setNotesOpen] = useState(false)
  useEffect(() => { setNotesDraft(savedNotes) }, [savedNotes])
  useEffect(() => { setNotesOpen(false) }, [albumKey])
  const saveNotes = useCallback(() => {
    if (notesDraft !== savedNotes) void updateConcertMeta(albumKey, { notes: notesDraft })
  }, [notesDraft, savedNotes, albumKey])
  const [confirmRemove, setConfirmRemove] = useState(false)

  // A poster is Jake's pick, under the show's OWN artwork key (common/concert-poster.ts).
  // A replaced poster keeps its name, so its bytes need the revision bump (artRevision.ts).
  const [posterDrag, setPosterDrag] = useState(false)
  const applyPoster = useCallback(async (path: string) => {
    if (!path) return
    const r = await window.electronAPI.setConcertPoster(albumKey, path)
    if (r.ok && r.fields && r.hash) {
      await updateConcertMeta(albumKey, r.fields)
      bumpArtRevisions([r.hash])
    } else {
      if (r.error) console.warn('[concert] poster refused:', r.error)
      setNotice(ConcertWords.posterFailed, { kind: 'error' })
    }
  }, [albumKey])
  const onPosterDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setPosterDrag(false)
    const f = e.dataTransfer.files?.[0] as (File & { path?: string }) | undefined
    if (f && f.type.startsWith('image/') && f.path) void applyPoster(f.path)
  }, [applyPoster])
  const choosePoster = useCallback(async () => {
    const file = await window.electronAPI.chooseArtworkFile()
    if (file.ok && file.path) void applyPoster(file.path)
  }, [applyPoster])
  const handleUndeclare = useCallback(async () => {
    if (!liveSet) return
    libDispatch({ type: 'DELETE_TRACKS', ids: [liveSet.mergedTrackId] })
    await unregisterLiveSet(albumKey)
    libDispatch({ type: 'SET_VIEW', view: 'concerts' })
  }, [liveSet, albumKey, libDispatch])

  // Back names and returns to the page you came from (useBackLabel, the one
  // naming every back pill shares). With no history, the list.
  const { canGoBack, goBack: navBack } = useNavigation()
  const navBackLabel = useBackLabel()
  const backLabel = (canGoBack && navBackLabel) || ConcertWords.back
  const goBack = useCallback(() => {
    if (canGoBack) navBack()
    else libDispatch({ type: 'SET_VIEW', view: 'concerts' })
  }, [canGoBack, navBack, libDispatch])

  // Until the live albums are read, nothing is known to be gone: an empty stage, not
  // "no longer here" (a relaunch onto this page read them after the first frame).
  if (!liveSetsLoaded && !liveSet) return <div className="concert-detail fs-page" ref={concertPageRef} />
  if (!liveSet || !mergedTrack) {
    return (
      <div className="concert-detail fs-page" ref={concertPageRef}>
        <BackButton label={backLabel} onClick={goBack} className="concert-back" />
        <div className="concerts-empty">{ConcertWords.gone}</div>
      </div>
    )
  }

  const c = liveSet.concert || {}
  const parts = showTitleParts(meta.show)
  const facts = showFacts({ title: parts.title, quiet: parts.quiet, venue: meta.venue, city: c.city, date: meta.date, songs: liveSet.cues.length, totalMs: liveSet.totalDurationMs })
  const promoted = new Set(liveSet.promotedTrackIds || [])
  const bandLc = meta.band.toLowerCase().trim()
  const dividers = new Map<number, string>()
  for (const s of c.segments || []) {
    if (s && typeof s.before === 'number' && s.label) dividers.set(s.before, s.label)
  }
  const spot = spots[String(mergedTrack.id)] ?? null
  const showSpotLine = !!spot && !(setPlaying && pb.isPlaying)
  const notKept = songsNotKept(liveSet)
  const openMenu = (e: React.MouseEvent): void => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }) }
  const openMenuAt = (e: React.MouseEvent<HTMLButtonElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({ x: r.left, y: r.bottom + 4 })
  }
  const pageMenu: MenuEntry[] = [
    { label: ConcertWords.choosePoster, onClick: choosePoster },
    ...(savedNotes ? [{ label: ConcertWords.notes, onClick: () => setNotesOpen(true) }] : []),
    { separator: true as const },
    ...(meta.band ? [{ label: ConcertWords.goToArtist, onClick: () => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: canonicalArtist(meta.band) }) }] : []),
    ...(sourceTrack ? [{ label: ConcertWords.goToAlbum, onClick: () => libDispatch({ type: 'VIEW_ALBUM_DETAIL', albumKey: albumKeyOf(sourceTrack) }) }] : []),
    ...(notKept > 0 ? [{ label: ConcertWords.addAll(liveSet.cues.length), onClick: () => { void keepEverySongInLibrary(albumKey) } }] : []),
    { separator: true as const },
    { label: ConcertWords.remove, onClick: () => setConfirmRemove(true) },
  ]

  return (
    <div className="concert-detail fs-page" ref={concertPageRef}>
      <header className="apd-head fs-head" onContextMenu={openMenu}>
        <div className="album-page-topbar apd-top">
          <BackButton label={backLabel} onClick={goBack} className="concert-back" />
        </div>
        <div className="fs-sleeve">
          <div
            className={`cd-poster${posterDrag ? ' is-drag' : ''}`}
            style={{ background: posterMatte(c) }}
            onDrop={onPosterDrop}
            onDragOver={(e) => { e.preventDefault(); if (!posterDrag) setPosterDrag(true) }}
            onDragLeave={() => setPosterDrag(false)}
          >
            {meta.artHash
              ? <AlbumArtImage hash={meta.artHash} alt={meta.show} className="cd-poster-img" size={640} priority />
              : <div className="cd-poster-noart" aria-hidden="true" />}
          </div>
          <div className="apd-meta fs-meta">
            {meta.band && (
              <button type="button" className="apd-artist" onClick={() => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: canonicalArtist(meta.band) })}>{meta.band}</button>
            )}
            <h1 className={`apd-title fs-title fs-title--${showTitleSize(parts.title)}`}>{parts.title}</h1>
            {parts.quiet && <div className="fs-quiet">{parts.quiet}</div>}
            <div className="apd-facts">{facts.map((f, i) => <span key={i}>{f}</span>)}</div>
            <div className="apd-ctrls">
              <button type="button" className="apd-btn apd-btn--orange" onClick={startShow}>
                <PlayIcon size={10} />{setPlaying && pb.isPlaying ? ConcertWords.playing : ConcertWords.play}
              </button>
              {spot && <button type="button" className="apd-btn" onClick={startFromTop}>{ConcertWords.startOver}</button>}
              <button type="button" className="apd-btn fs-more" onClick={openMenuAt} aria-label={ConcertWords.more} title={ConcertWords.more}>…</button>
            </div>
            {showSpotLine && spot && <div className="fs-resume">{ConcertWords.paused(spot, liveSet.cues, cleanTitle)}</div>}
          </div>
        </div>
      </header>

      {notesOpen && (
        <div className="fs-notes">
          <textarea className="fs-notes-text" value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} onBlur={saveNotes} autoFocus />
          <button type="button" className="apd-btn" onClick={() => { saveNotes(); setNotesOpen(false) }}>{ConcertWords.notesDone}</button>
        </div>
      )}

      <ol className="fs-songs">
        {liveSet.cues.map((cue, i) => {
          const playing = activeCue?.index === i
          const guest = (cue.artist || '').toLowerCase().trim() !== bandLc ? cue.artist : null
          const divider = dividers.get(i + 1)
          return (
            <React.Fragment key={`${cue.trackId}-${i}`}>
              {divider && <li className="fs-divider">{divider}</li>}
              <li
                className={`fs-song${playing ? ' is-playing' : ''}`}
                onClick={startShow}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCueCtx({ x: e.clientX, y: e.clientY, cue }) }}
              >
                <span className="fs-song-num">{playing ? <SpeakerPlayingIcon /> : i + 1}</span>
                <span className="fs-song-name">{cleanTitle(cue.title)}{guest && <span className="fs-song-guest">{guest}</span>}</span>
                <span className="fs-song-time">{mmss(cue.durationMs)}</span>
              </li>
            </React.Fragment>
          )
        })}
      </ol>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={pageMenu} onClose={() => setMenu(null)} />}

      {cueCtx && (
        <ContextMenu
          x={cueCtx.x}
          y={cueCtx.y}
          items={[
            ...(promoted.has(cueCtx.cue.trackId)
              ? [{ label: ConcertWords.inLibrary, onClick: () => {}, disabled: true }]
              : [{ label: ConcertWords.addSong(cleanTitle(cueCtx.cue.title)), onClick: () => { void promoteTrackToLibrary(albumKey, cueCtx.cue.trackId) } }]),
            ...(notKept > 0 ? [{ label: ConcertWords.addAll(liveSet.cues.length), onClick: () => { void keepEverySongInLibrary(albumKey) } }] : []),
          ]}
          onClose={() => setCueCtx(null)}
        />
      )}

      {confirmRemove && (
        <RemoveConcertDialog
          name={meta.show || albumKey}
          onConfirm={() => { setConfirmRemove(false); void handleUndeclare() }}
          onCancel={() => setConfirmRemove(false)}
        />
      )}
    </div>
  )
}
