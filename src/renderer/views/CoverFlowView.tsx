import { memo, useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { buildNormalizedArtworkIndex, lookupArtwork, queueArtworkResolutions } from '../utils/artworkLookup'
import { prefetchAlbumArtHashes } from '../utils/artworkPrefetch'
import AlbumArtImage from '../components/AlbumArtImage'
import ContextMenu, { MenuEntry } from '../components/ContextMenu'
import EmptyState from '../components/EmptyState'
import { albumKeyFromStrings } from '../utils/albumKey'
import { groupTracksInListOrder, type Album } from '../utils/albumGroups'
import type { Track } from '../types'
import '../styles/coverflow.css'
import { albumMenuEntries } from '../utils/libraryMenus'
import { ensureLiveSetsLoaded } from '../liveSets'
import type { SongTableCoverFlowLink, SongTableHandle } from '../components/SongTable'
import { coverFlowGeometry, coverWindow, visibleSides, type CoverFlowGeometry } from '../../common/cover-flow-stage'
import {
  albumAtRow, rowRuns, sameListAlbums, clampDivider, parseCoverFlowSplit,
  COVER_FLOW_SPLIT_DEFAULT, COVER_FLOW_SPLIT_KEY, type ListAlbumIndex,
} from '../../common/cover-flow-list'
import { CoverFlowEngine } from '../utils/coverFlowEngine'
import { useCoverFlowScroll } from '../hooks/useCoverFlowScroll'
import { useArrowKeyOwner } from '../hooks/useArrowKeyOwner'
import { dragClickGuard } from '../../common/drag-click'
import { overlayOpen } from '../utils/arrowKeyOwner'
import { isTypingTarget } from '../utils/trackListKeys'
import { motionMs } from '../motion'

/// Cover Flow, the iTunes 8-10 way (2026-12-13). Jake, on the jukebox arc it
/// replaces: "this is dumb. we should just have normal cover flow....better
/// graphics wise though. smooth flowing." Then: "yes do it the apple way".
///
/// The window splits in two, with a divider you can drag (remembered across
/// launches): covers on top, and below them the page's own song table, the one
/// SongTable list view draws, for whatever the page shows (the library, a
/// playlist, a smart playlist, a search), with its columns, sort and keys.
///
///   the covers  the list's albums in the order their first song appears in
///               the list as sorted and filtered (common/cover-flow-list.ts);
///               re-sort or filter the list and the covers follow. The centre
///               one faces you; the rest stand turned on either side
///               (common/cover-flow-stage.ts), each with its reflection on a
///               dark floor, the title and artist under the centre one and a
///               scroll bar under them all.
///   the motion  one fractional position painted on the compositor
///               (utils/coverFlowEngine.ts): a swipe moves the row with the
///               fingers, ←/→ and a mouse wheel's clicks step and glide
///               on one spring that keeps its speed from step to step, a drag
///               follows the finger and flings at its speed, a side cover's
///               click glides it to the middle, the scroll bar scrubs. Reduce
///               Motion: covers just appear.
///   together    once the covers stop, the list scrolls to the centre album's
///               songs and bands them (through the table's handle: no re-render of the
///               table, no focus taken); a click or ↑/↓ in the list glides the
///               covers to that song's album.
///   the rules   a side cover's click brings it to the middle; the middle
///               one's click (or Enter) opens the album (no ▶ on a cover:
///               Jake, 2026-12-21; right-click has Play); a song's
///               double-click plays it (the table's rule).
///
/// Only the covers near the middle exist (coverWindow), keyed by album, so a
/// cover that stays on screen keeps its node and its loaded picture.

interface CoverFlowViewProps {
  tracks: Track[]
  emptyNoun: string
  /** Position-memory key (per host view) — re-entering the flow returns
   *  to the album you left, not album #1. */
  stateKey?: string
  /** The page's song table, linked to the covers (pass `coverFlow={link}`). */
  list: (link: SongTableCoverFlowLink) => ReactNode
}

// Module-level memory: mode flips unmount this component, and losing your
// place on every list↔flow round-trip was the single most jarring part of
// switching. Kept by album, so a re-sorted list comes back to the same record.
const savedFlowKey = new Map<string, string>()

// The covers' height (the divider), read once per launch, saved on release.
let splitCache: number | null = null
let splitAsked = false

export default function CoverFlowView({ tracks, emptyNoun, stateKey = 'default', list }: CoverFlowViewProps) {
  const { state: lib, dispatch: libDispatch } = useLibrary()
  const { dispatch: pbDispatch } = usePlayback()
  const { playTrack } = useAudio()

  const grouped = useMemo(() => groupTracksInListOrder(tracks), [tracks])
  const { albums } = grouped
  // Every play and star makes a new `tracks`. While no song moved, the index
  // stays the same object, so the list keeps its scroll and a drag goes on.
  const kept = useRef(grouped.index)
  if (!sameListAlbums(kept.current, grouped.index)) kept.current = grouped.index
  const index = kept.current
  const startAt = (): number => {
    const saved = savedFlowKey.get(stateKey)
    const at = saved ? index.order.indexOf(saved) : -1
    return at >= 0 ? at : 0
  }
  /** Where the covers are going (the album the list shows). */
  const [idx, setIdx] = useState(startAt)
  /** The cover in the middle right now (the title under it). */
  const [centre, setCentre] = useState(startAt)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; album: Album } | null>(null)
  useEffect(() => {
    const key = index.order[idx]
    if (key) savedFlowKey.set(stateKey, key)
  }, [stateKey, idx, index])

  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const fanRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<CoverFlowEngine | null>(null)
  const [geom, setGeom] = useState<CoverFlowGeometry>(() => coverFlowGeometry(900, COVER_FLOW_SPLIT_DEFAULT))

  // ── The engine: made once the stage exists, fed the list's size and the band's.
  const indexRef = useRef<ListAlbumIndex>(index)
  indexRef.current = index
  const hasAlbums = albums.length > 0
  const onRestRef = useRef<(i: number) => void>(() => {})
  useLayoutEffect(() => {
    const fan = fanRef.current
    if (!fan) return
    const engine = new CoverFlowEngine({
      fan,
      track: trackRef.current,
      thumb: thumbRef.current,
      count: indexRef.current.order.length,
      position: idx,
      geometry: geom,
      glideMs: () => motionMs('slow'),
      onCentre: setCentre,
      onRest: (i) => onRestRef.current(i),
    })
    engineRef.current = engine
    return () => { engine.destroy(); engineRef.current = null }
    // Made once per stage; count, geometry and position are fed below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAlbums])

  // Who moved the covers last: when the list did, the list keeps its scroll
  // (its cursor is already in view) and only bands.
  const origin = useRef<'covers' | 'list'>('covers')

  // A new list (sorted, filtered, edited): the covers re-order with it and
  // stay on the album they were on, if it is still there.
  const lastOrder = useRef(index.order)
  useLayoutEffect(() => {
    const prev = lastOrder.current
    lastOrder.current = index.order
    const engine = engineRef.current
    if (!engine || prev === index.order) return
    const key = prev[engine.target]
    const at = key ? index.order.indexOf(key) : -1
    origin.current = 'covers'
    engine.setCount(index.order.length)
    const to = engine.jumpTo(at >= 0 ? at : engine.target)
    setIdx(to)
  }, [index])

  // The band's size → the covers' size, the number each way, the window.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const ro = new ResizeObserver(() => {
      const g = coverFlowGeometry(stage.clientWidth, stage.clientHeight)
      engineRef.current?.setGeometry(g)
      setGeom((cur) => (cur.size === g.size && cur.sides === g.sides && cur.top === g.top ? cur : g))
    })
    ro.observe(stage)
    return () => ro.disconnect()
  }, [hasAlbums])

  // Covers React mounts (the window slid) get their place before the browser draws.
  const radius = visibleSides(geom)
  const { from, to } = coverWindow(centre, albums.length, radius)
  useLayoutEffect(() => { engineRef.current?.paint() }, [from, to, albums])

  // ── Moving the covers.
  const pick = useCallback((i: number) => {
    const engine = engineRef.current
    if (!engine) return
    origin.current = 'covers'
    setIdx(engine.glideTo(i))
  }, [])
  const go = useCallback((delta: number) => {
    const engine = engineRef.current
    if (!engine) return
    pick(engine.target + delta)
  }, [pick])

  // ── The list under the covers ──
  const tableRef = useRef<SongTableHandle | null>(null)
  const idxRef = useRef(idx)
  idxRef.current = idx
  const showAlbumRows = useCallback((album: number, scroll: boolean) => {
    const rows = indexRef.current.rowsOf[album]
    tableRef.current?.showRows(rows ? rowRuns(rows) : [], scroll)
  }, [])
  const link = useMemo<SongTableCoverFlowLink>(() => ({
    attach: (handle) => {
      tableRef.current = handle
      if (handle) showAlbumRows(idxRef.current, true)
    },
    onFocusRow: (row) => {
      const a = albumAtRow(indexRef.current, row)
      const engine = engineRef.current
      if (a < 0 || !engine) return
      origin.current = 'list'
      setIdx(engine.glideTo(a))
    },
  }), [showAlbumRows])
  // The list's own move bands its album at once. A move by the covers waits for
  // them to stop: scrolling a list of thousands mid-glide costs them frames.
  useEffect(() => {
    if (origin.current === 'list') showAlbumRows(idx, false)
    else if (engineRef.current?.resting !== false) showAlbumRows(idx, true)
  }, [idx, index, showAlbumRows])
  onRestRef.current = (i) => showAlbumRows(i, origin.current === 'covers')
  // The same element while nothing about the list changed, so a cover passing
  // the middle doesn't draw the whole song table again.
  const songList = useMemo(() => list(link), [list, link])

  // ── Artwork: the same lookup + idle-resolution + prefetch chain as the
  // Albums view, for the covers around the middle (the window and a margin).
  const normalizedArtIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  const foundArt = useMemo(() => new Map<Album, string>(), [lib.artworkMap]) // eslint-disable-line react-hooks/exhaustive-deps
  const lookUpArt = useCallback((album: Album): string | undefined => {
    for (const artist of album.artists) {
      const hit = lookupArtwork(lib.artworkMap, normalizedArtIndex, artist, album.name)
      if (hit) return hit
    }
    return lookupArtwork(lib.artworkMap, normalizedArtIndex, album.artist, album.name)
  }, [lib.artworkMap, normalizedArtIndex])
  // Once per album and artwork map: every cover asks on every draw.
  const findArtHash = useCallback((album: Album): string | undefined => {
    const known = foundArt.get(album)
    if (known !== undefined) return known
    const hash = lookUpArt(album)
    if (hash) foundArt.set(album, hash)
    return hash
  }, [foundArt, lookUpArt])
  useEffect(() => {
    const around = albums.slice(Math.max(0, centre - radius - 12), Math.min(albums.length, centre + radius + 13))
    prefetchAlbumArtHashes(around.map(a => findArtHash(a)), 420)
    // Looking for a missing cover changes the library's artwork map, which every
    // page reads: only once the covers have stopped passing.
    const wait = window.setTimeout(() => {
      const missing = around.filter(a => !findArtHash(a))
      if (missing.length > 0) {
        queueArtworkResolutions(
          missing.map(a => ({ artist: a.artist || a.artists[0] || '', album: a.name })),
          libDispatch,
        )
      }
    }, 400)
    return () => window.clearTimeout(wait)
  }, [centre, radius, albums, findArtHash, libDispatch])

  // ── Input: the wheel and the trackpad (common/cover-flow-scroll.ts), ←/→ while
  // the covers are on screen (utils/arrowKeyOwner.ts), a drag, the scroll bar.
  useCoverFlowScroll(stageRef, {
    step: go,
    move: (covers) => { origin.current = 'covers'; engineRef.current?.scrollBy(covers) },
    settle: () => { const engine = engineRef.current; if (engine) setIdx(engine.scrollEnd()) },
    row: () => { const e = engineRef.current; return { position: e?.aim ?? 0, count: e?.count ?? 0, held: e?.scrolling ?? false } },
  }, albums.length > 0)
  useArrowKeyOwner(stageRef, { step: (d) => go(d) }, albums.length > 0)

  const drag = useRef<{ startX: number; startY: number; moved: boolean; pointerId: number } | null>(null)
  const clickGuard = useRef(dragClickGuard())
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return
    drag.current = { startX: e.clientX, startY: e.clientY, moved: false, pointerId: e.pointerId }
    clickGuard.current.down()
    engineRef.current?.dragStart(e.clientX, e.timeStamp)
  }, [])
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current
    const engine = engineRef.current
    if (!d || !engine) return
    if (!d.moved && Math.abs(e.clientX - d.startX) > 4) {
      d.moved = true
      clickGuard.current.moved()
      // Held by the stage until release, so the row keeps following outside it.
      try { e.currentTarget.setPointerCapture(d.pointerId) } catch { /* the pointer is gone */ }
    }
    if (d.moved) { origin.current = 'covers'; engine.dragMove(e.clientX, e.timeStamp) }
  }, [])
  // A drag lets go into a glide to a cover (a plain click leaves any glide be).
  const release = useCallback((at: number) => {
    const engine = engineRef.current
    if (!engine) return
    const before = engine.target
    const landing = engine.dragEnd(at)
    if (landing !== before || engine.position !== landing) setIdx(landing)
  }, [])
  // pointerup clears the drag before the browser's click arrives, so the
  // "moved" answer is kept by the guard until that click reads it.
  const onPointerUp = useCallback((e: React.PointerEvent) => { drag.current = null; clickGuard.current.up(); release(e.timeStamp) }, [release])

  const scrubbing = useRef(false)
  const onTrackDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    scrubbing.current = true
    origin.current = 'covers'
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the pointer is gone */ }
    engineRef.current?.scrubTo(e.clientX - e.currentTarget.getBoundingClientRect().left)
  }, [])
  const onTrackMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing.current) return
    engineRef.current?.scrubTo(e.clientX - e.currentTarget.getBoundingClientRect().left)
  }, [])
  const onTrackUp = useCallback(() => {
    if (!scrubbing.current) return
    scrubbing.current = false
    const engine = engineRef.current
    if (engine) pick(engine.scrubEnd())
  }, [pick])

  // Plain ←/→ step the covers when the view has focus (unfocused, the
  // on-screen flow still owns them through useArrowKeyOwner); ↑/↓ are the
  // list's (useTrackListKeys moves its selection and the covers follow), the
  // iTunes way. stopPropagation is LOAD-BEARING: App.tsx's transport takes
  // ←/→ as previous/next track. ⌘/Ctrl/⌥ + arrow is the transport's; with a
  // menu or dialog open the flow keeps its hands off.
  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || overlayOpen()) return
    if (isTypingTarget(e.target as HTMLElement)) return
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(1) }
    else if (e.key === 'Enter' && !e.defaultPrevented && !(e.target as HTMLElement).closest('button, a')) {
      // The list's Return plays its cursor row (and says so with preventDefault);
      // with no row picked, Return opens the album in the middle, like a click.
      e.preventDefault()
      e.stopPropagation()
      const album = albums[idx]
      if (album) libDispatch({ type: 'VIEW_ALBUM_DETAIL', albumKey: albumKeyFromStrings(album.artist, album.name) })
    }
  }, [go, albums, idx, libDispatch])

  // ── The divider ──
  const applySplit = useCallback((h: number) => {
    const root = rootRef.current
    const stage = stageRef.current
    if (!root || !stage) return h
    const v = clampDivider(h, root.clientHeight)
    stage.style.height = `${v}px`
    return v
  }, [])
  useLayoutEffect(() => {
    applySplit(splitCache ?? COVER_FLOW_SPLIT_DEFAULT)
    if (!splitAsked) {
      splitAsked = true
      void window.electronAPI.loadUiState().then((r) => {
        const saved = r?.ok && r.state ? parseCoverFlowSplit((r.state as Record<string, unknown>)[COVER_FLOW_SPLIT_KEY]) : null
        if (saved !== null && splitCache === null) {
          splitCache = saved
          applySplit(saved)
        }
      }, () => {})
    }
    // The window grew or shrank: the covers keep their height if it still fits.
    const root = rootRef.current
    if (!root) return
    const ro = new ResizeObserver(() => applySplit(splitCache ?? COVER_FLOW_SPLIT_DEFAULT))
    ro.observe(root)
    return () => ro.disconnect()
  }, [applySplit, hasAlbums])
  const split = useRef<{ startY: number; startH: number; h: number } | null>(null)
  const onDividerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the pointer is gone */ }
    const h = stageRef.current?.offsetHeight ?? COVER_FLOW_SPLIT_DEFAULT
    split.current = { startY: e.clientY, startH: h, h }
  }, [])
  const onDividerMove = useCallback((e: React.PointerEvent) => {
    const s = split.current
    if (!s) return
    s.h = applySplit(s.startH + e.clientY - s.startY)
  }, [applySplit])
  const onDividerUp = useCallback(() => {
    const s = split.current
    split.current = null
    if (!s || s.h === s.startH) return
    // Saved once, on release: one field of ui-state, nothing re-renders.
    splitCache = s.h
    void window.electronAPI.patchUiState({ set: { [COVER_FLOW_SPLIT_KEY]: s.h } }).catch(() => undefined)
  }, [])

  // V7: the Albums view's own album menu (utils/libraryMenus.ts).
  useEffect(() => { void ensureLiveSetsLoaded() }, [])
  const albumMenuItems = useCallback((album: Album): MenuEntry[] => albumMenuEntries({
    album, library: lib.tracks, playlists: lib.playlists, playTrack, libDispatch, pbDispatch,
  }), [lib.tracks, lib.playlists, playTrack, libDispatch, pbDispatch])
  const openAlbum = useCallback((album: Album) => {
    libDispatch({ type: 'VIEW_ALBUM_DETAIL', albumKey: albumKeyFromStrings(album.artist, album.name) })
  }, [libDispatch])
  const onCardClick = useCallback((i: number, album: Album, active: boolean) => {
    if (!clickGuard.current.click()) return
    if (!active) pick(i)
    else openAlbum(album)
  }, [pick, openAlbum])
  const onCardMenu = useCallback((e: React.MouseEvent, album: Album) => {
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY, album })
  }, [])

  if (albums.length === 0) {
    return <EmptyState query={lib.searchQuery} noun={emptyNoun} />
  }

  const shown = albums[Math.max(0, Math.min(albums.length - 1, centre))]
  const windowed = albums.slice(from, to)

  return (
    <div className="coverflow-view" ref={rootRef} tabIndex={0} onKeyDown={onKeyDown}>
      <div
        ref={stageRef}
        className="coverflow-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="coverflow-fan" ref={fanRef}>
          <div className="coverflow-floor" aria-hidden="true" />
          {windowed.map((album, wi) => {
            const i = from + wi
            return (
              <CoverFlowCard
                key={index.order[i]}
                album={album}
                index={i}
                artHash={findArtHash(album)}
                active={i === idx}
                near={Math.abs(i - centre) <= 2}
                onClick={onCardClick}
                onMenu={onCardMenu}
              />
            )
          })}
        </div>
        {/* Keyed by album: a new title fades in as its cover reaches the middle. */}
        <div className="coverflow-caption" key={index.order[centre]}>
          <div className="coverflow-caption-title">{shown.name}</div>
          <div className="coverflow-caption-artist">{shown.artist}</div>
        </div>
        <div className="coverflow-scroll">
          <div
            className="coverflow-scroll-track"
            ref={trackRef}
            onPointerDown={onTrackDown}
            onPointerMove={onTrackMove}
            onPointerUp={onTrackUp}
            onPointerCancel={onTrackUp}
          >
            <div className="coverflow-scroll-thumb" ref={thumbRef} />
          </div>
          <div className="coverflow-scroll-counter">{centre + 1} / {albums.length}</div>
        </div>
      </div>

      <div
        className="coverflow-divider"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drag to resize the covers"
        onPointerDown={onDividerDown}
        onPointerMove={onDividerMove}
        onPointerUp={onDividerUp}
        onPointerCancel={onDividerUp}
      />

      <div className="coverflow-list">{songList}</div>

      {ctxMenu && (
        <ContextMenu x={ctxMenu.x} y={ctxMenu.y} items={albumMenuItems(ctxMenu.album)} onClose={() => setCtxMenu(null)} />
      )}
    </div>
  )
}

interface CoverFlowCardProps {
  album: Album
  index: number
  artHash: string | undefined
  /** The album the covers are on: its click opens it. */
  active: boolean
  /** Near the middle: its picture loads first. */
  near: boolean
  onClick: (index: number, album: Album, active: boolean) => void
  onMenu: (e: React.MouseEvent, album: Album) => void
}

// Memoized: a window slide or a new centre re-renders only the covers whose
// props changed. The engine owns transform, opacity and stacking; React never
// writes them, so a re-render can't fight a glide.
const CoverFlowCard = memo(function CoverFlowCard({ album, index: i, artHash, active, near, onClick, onMenu }: CoverFlowCardProps) {
  // Decided once, when the cover mounts: AlbumArtImage's fade-in is set up
  // for one mode, and switching it mid-load could leave a cover unseen.
  const [eager] = useState(near)
  return (
    // V7: a side cover's click brings it to the front; the front cover's
    // click OPENS the album.
    <div
      data-index={i}
      role="button"
      tabIndex={-1}
      className={`jt-card coverflow-card${active ? ' coverflow-card--active' : ''}`}
      data-card-kind="album"
      onClick={() => onClick(i, album, active)}
      onContextMenu={(e) => onMenu(e, album)}
      // Never draggable: a drag across the covers moves the row.
      draggable={false}
      title={active ? `Open "${album.name}"` : album.name}
      aria-label={album.name}
    >
      <span className="coverflow-face">
        {artHash ? (
          // Only the covers around the middle are mounted (coverWindow); the
          // nearest load first, the rest lazily, each fading in on decode.
          <AlbumArtImage hash={artHash} alt={album.name} className="coverflow-cover" priority={eager} size={420} />
        ) : (
          <span className="coverflow-blank">
            <svg width="44" height="44" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <circle cx="16" cy="16" r="14" stroke="#8a8378" strokeWidth="1" />
              <circle cx="16" cy="16" r="5" stroke="#8a8378" strokeWidth="1" />
              <circle cx="16" cy="16" r="1.5" fill="#8a8378" />
            </svg>
          </span>
        )}
        <span className="coverflow-gloss" aria-hidden="true" />
        <span className="coverflow-shade coverflow-shade--l" aria-hidden="true" />
        <span className="coverflow-shade coverflow-shade--r" aria-hidden="true" />
      </span>
    </div>
  )
})
