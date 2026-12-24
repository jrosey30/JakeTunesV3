/**
 * Artists (Brief 275, built 2026-12-24 to Jake's approved drawing: "yes build it").
 * A dark page on plain ink (a list has no cover colour), in the kit the artist and album pages
 * share (styles/stage.css). Top to bottom:
 *   - "Artists", the count, the filter, and one "•••" that holds Group Artists
 *   - Your ten: the favourites as a wall of pictures (components/FavoriteArtistsRow.tsx)
 *   - Heavy rotation (last 30 days) beside New in your library, as rows (A–Z, no filter)
 *   - the orders as pills; scrolled, a slim bar rides along with the name, the pills, the filter
 *   - the sections. THE IDEA (common/artists-list-plan.ts): an artist Jake owns a record by is a
 *     picture tile; an artist he has a song or two by is a row in an index of names under the
 *     tiles, in columns that read down. Most played is a chart: three up front, the rest ranked.
 *
 * Kept: click opens the artist page, the ▶ plays in album order, right-click is the artist menu,
 * drag carries the songs (tiles and rows alike: both are the shared Card); every sort and its
 * sections; what the filter matches; ⌘F; End / Home; scroll memory by artist; staying mounted
 * under a detail page; the lazy fill (artistsLazy.ts); the A–Z rail.
 *
 * Photos come from main (artist-photo.ts), asked for as tiles come near the view. A row in the
 * index asks for no picture. No photo = an initials disc, never album art in a circle.
 */
import { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect, useSyncExternalStore, memo, startTransition } from 'react'
import { flushSync } from 'react-dom'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { useRegularLibraryTracks } from '../hooks/useRegularLibraryTracks'
import { useScrollPersistence, getSavedScrollAnchor, getSavedScrollTop, type ScrollAnchor } from '../hooks/useScrollPersistence'
import { useScrollingClass } from '../hooks/useScrollingClass'
import { sessionArtistImages, hashColor, initials } from '../utils/artistPortrait'
import { artistImageUrl } from '../artistPageModel'
import { compareNames, artistSectionLetter } from '../utils/artistSort'
import ScrollTopButton from '../components/ScrollTopButton'
import FindBar from '../components/FindBar'
import { useFindState } from '../hooks/useFindState'
import { consumeDrillIn } from '../utils/drillIn'
import Card from '../components/Card'
import ContextMenu, { type MenuEntry } from '../components/ContextMenu'
import { artistMenuEntries, artistRunningOrder } from '../utils/libraryMenus'
import { groupTracksByArtist } from '../utils/artistTracks'
import EmptyState from '../components/EmptyState'
import ArtistGroupingModal from '../components/ArtistGroupingModal'
// 2026-10-18 — 10 FAVORITE ARTISTS, synced with the phone through homemini.
import FavoriteArtistsRow, { type FavoriteCandidate } from '../components/FavoriteArtistsRow'
import { Track } from '../types'
import { artistIdentityKey, canonicalArtist, subscribeAliases, getAliasVersion } from '../utils/artistAlias'
import { GENRES } from '../../common/genre-vocab'
import { playsEverywhere } from '../../common/plays-elsewhere'
import {
  ownsARecord, letterParts, chartParts, rowBlocks, indexColumns, chartColumns, heavyRotation, newArrivals, arrivedWhen,
  INDEX_MAX_ROWS, CHART_MAX_ROWS,
} from '../../common/artists-list-plan'
import { playShare } from '../../common/album-page-plan'
import { usePlaysElsewhere } from '../playsElsewhere'
import { getPageFilter, setPageFilter, subscribePageFilter } from '../utils/pageFilter'
import { addKeyLayer } from '../keyboard'
import {
  allLive, anchorId, isAllLive, nextFill, noneLive, parseAnchorId, rangesLive, totalCards, windowAround, withLive,
  FILL_BATCH, SMALL_PAGE, type CardPlace, type CardRange, type Liveness, type SectionShape,
} from '../artistsLazy'
import '../styles/artists.css'
import '../styles/stage.css'
import '../styles/artists-grid.css'

const AZ_LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const FAMILY = new Map(GENRES.map((g) => [g.name, g.area]))
// Depth = ListenBrainz listeners (music fans), not Deezer fans — Deezer put
// Hayley Williams (510K) in the Tip with The Beatles and Television (20K)
// down in Below (Jake: "how does hayley williams end up with the beatles????").
const LAYERS: Array<[string, number]> = [['The Tip', 150_000], ['Just Below', 50_000], ['Below', 10_000], ['Deep Water', 1_000], ['The Abyss', 0]]
type SortId = 'az' | 'played' | 'added' | 'genre' | 'country' | 'depth'
const SORTS: Array<[SortId, string]> = [['az', 'A–Z'], ['played', 'Most played'], ['added', 'Recently added'], ['genre', 'Genre'], ['country', 'Country'], ['depth', 'Depth']]
/** The sort survives leaving the view (MainContent unmounts it). */
let lastSort: SortId = 'az'
/** Heavy rotation survives leaving the view too (2026-10-21): it loads async,
 *  and a shelf that pops in ABOVE the A–Z list after the scroll restore pushed
 *  every return through the sidebar one row past where you left. */
let lastHeavy: Array<{ artist: string; plays: number }> = []

interface ArtistCard {
  name: string
  tracks: Track[]
  albums: number
  plays: number
  added: string          // earliest dateAdded (YYYY-MM-DD) — when the artist arrived
  genre: string          // the shelf most of their songs are on
  family: string
  origin: string
  /** Jake owns a record by them (common/artists-list-plan.ts): a picture tile; else a row of the index. */
  record: boolean
}

const plural = (n: number, w: string): string => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`
const top = (m: Map<string, number>): string => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
const monthOf = (d: string): string => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'Date unknown')
const PHOTO_CONCURRENCY = 4
/** The widths asked of artist-image:// (2x of what is drawn): a tile, a small round picture, the chart's top three. */
const TILE_PHOTO = 320
const ROW_PHOTO = 96
const PODIUM_PHOTO = 320
/** A page narrower than this (px) has the narrow margins, and the chart's top three stack. */
const TIGHT_PX = 1000
/** The page's side margins (artists-grid.css --ag-gutter): the room the sections have is the page less two of them. */
const gutterFor = (pageWidth: number): number => (pageWidth < TIGHT_PX ? 32 : 48)
/** The page's width, known before its first frame: the columns of names are part of the layout the
 *  scroll memory lands in, so they must be right on the frame it lands. Kept across leaving the
 *  view; the first time, it is the pane the page is about to fill. */
let lastPageWidth = 0
const pageWidthNow = (): number => lastPageWidth || document.querySelector('.main-content-shell-view')?.clientWidth || 1214
const todayYmd = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
/**
 * The grid is "scrolling" (cards take no pointer: no hover restarting under a parked pointer, and a
 * press that stops a glide opens nothing) until the page has been still this long (Project
 * Fluidity P1-5, 2026-12-02). It was 150 ms, so a click up to 150 ms after the page had visibly
 * stopped was dropped: in the rig a wheel flick ignored a click made 108 ms after the last
 * movement, and a glide one made 119 ms after. While anything moves, scroll events come every
 * frame (8–17 ms), so 50 ms still means "moving".
 */
const SCROLL_REST_MS = 50

/** Liveness of the grid's cards (artistsLazy.ts), for the sections it was worked out for. */
interface GridLiveness { shapes: SectionShape[]; flags: Liveness; all: boolean }

/** A section's cells in item order: its tiles (one grid), then its rows in blocks that read down. */
function sectionCells(sec: Element): { grid: Element | null; blocks: HTMLElement[] } {
  let grid: Element | null = null
  const blocks: HTMLElement[] = []
  for (const el of sec.children) {
    if (el.classList.contains('ag-grid')) grid = el
    else if (el.classList.contains('ax-index')) for (const b of el.children) blocks.push(b as HTMLElement)
  }
  return { grid, blocks }
}

/** The cell (tile, row or stand-in) for item `index` of section `sec`. */
function gridCell(root: HTMLElement, sec: number, index: number): HTMLElement | null {
  const el = sectionEls(root).find((x) => x.dataset.secI === String(sec))
  if (!el) return null
  const { grid, blocks } = sectionCells(el)
  const tiles = grid?.children.length ?? 0
  if (index < tiles) return (grid!.children[index] as HTMLElement | undefined) ?? null
  for (const b of blocks) {
    const from = Number(b.dataset.from)
    if (index >= from && index < from + b.children.length) return b.children[index - from] as HTMLElement
  }
  return null
}

/**
 * Bring `el` into view and keep it there for the next frames (Fluidity 4b). A jump draws the cards
 * around it and lets the sections near it lay out for real; any of those above `el` that were
 * standing in at an estimated height then move it. Each re-alignment runs in a frame callback,
 * after the scroll handlers that drew them and before the paint, so the jump is never seen to
 * miss. The hand's first wheel, press or key ends it.
 */
function pinIntoView(el: Element, block: ScrollLogicalPosition): void {
  el.scrollIntoView({ block })
  let frames = 3
  let handMoved = false
  const hand = (): void => { handMoved = true }
  const events = ['wheel', 'pointerdown'] as const
  for (const t of events) window.addEventListener(t, hand, { capture: true, passive: true, once: true })
  // keys through the app's one keyboard (keyboard.ts): watched, never taken
  const releaseKeys = addKeyLayer('artists-pin', () => { hand() })
  const again = (): void => {
    if (!handMoved && el.isConnected) el.scrollIntoView({ block })
    if (--frames > 0 && !handMoved) requestAnimationFrame(again)
    else { for (const t of events) window.removeEventListener(t, hand, true); releaseKeys() }
  }
  requestAnimationFrame(again)
}

/** The grid's sections, in page order (the page's own children: no search through every card). */
function sectionEls(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const el of root.children) if (el instanceof HTMLElement && el.dataset.secI !== undefined) out.push(el)
  return out
}

/** The first child of `parent` whose bottom is below `y` (children in page order). */
function firstBelow(children: HTMLCollection | Element[], y: number): number {
  let lo = 0
  let hi = children.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((children[mid] as Element).getBoundingClientRect().bottom > y) hi = mid; else lo = mid + 1
  }
  return lo
}

/**
 * The item at `dy` px below the top of the view: its section, its index, and how far the view's
 * top is past the top of its cell (null above the first section: the wall, the shelves). Among the
 * rows it is the first item of the block there: a block reads down its columns, so its rows are
 * not in page order, and a block's first row sits at the block's top.
 */
function gridPlaceAt(root: HTMLElement, dy: number): (CardPlace & { offset: number }) | null {
  const y = root.getBoundingClientRect().top + dy
  const secs = sectionEls(root)
  if (!secs.length || secs[0].getBoundingClientRect().top > y) return null
  const si = Math.min(firstBelow(secs, y), secs.length - 1)
  const { grid, blocks } = sectionCells(secs[si])
  const sec = Number(secs[si].dataset.secI)
  const tiles = grid?.children.length ?? 0
  const inRows = blocks.length > 0 && (tiles === 0 || blocks[0].getBoundingClientRect().top <= y)
  if (inRows) {
    const b = blocks[Math.min(firstBelow(blocks, y), blocks.length - 1)]
    return { sec, index: Number(b.dataset.from), offset: y - b.getBoundingClientRect().top }
  }
  if (!grid || !tiles) return null
  const index = Math.min(firstBelow(grid.children, y), tiles - 1)
  return { sec, index, offset: y - (grid.children[index] as Element).getBoundingClientRect().top }
}

/** The items whose cells lie from `above` px over the view's top to `below` px under its bottom. */
function gridRangesNear(root: HTMLElement, above: number, below: number): CardRange[] {
  const r = root.getBoundingClientRect()
  const y0 = r.top - above
  const y1 = r.bottom + below
  const out: CardRange[] = []
  for (const secEl of sectionEls(root)) {
    const sr = secEl.getBoundingClientRect()
    if (sr.bottom < y0 || sr.top > y1) continue
    const sec = Number(secEl.dataset.secI)
    const { grid, blocks } = sectionCells(secEl)
    if (grid && grid.children.length) {
      const from = firstBelow(grid.children, y0)
      let to = firstBelow(grid.children, y1)
      // include the whole last row that starts above y1
      while (to < grid.children.length && (grid.children[to] as Element).getBoundingClientRect().top <= y1) to++
      if (to > from) out.push({ sec, from, to })
    }
    // a block of rows near the view is drawn whole (at most a screen of names)
    for (const b of blocks) {
      const br = b.getBoundingClientRect()
      if (br.bottom < y0 || br.top > y1) continue
      const from = Number(b.dataset.from)
      out.push({ sec, from, to: from + b.children.length })
    }
  }
  return out
}

/** Map a liveness onto a new set of sections: a section with the same name and size keeps its flags. */
function remapLiveness(prev: GridLiveness, shapes: SectionShape[]): GridLiveness {
  if (totalCards(shapes) <= SMALL_PAGE) return { shapes, flags: allLive(shapes), all: true }
  const byKey = new Map(prev.shapes.map((sh, i) => [sh.key, { sh, flags: prev.flags[i] }]))
  const flags = shapes.map((sh) => { const old = byKey.get(sh.key); return old && old.sh.count === sh.count ? old.flags : new Uint8Array(sh.count) })
  return { shapes, flags, all: isAllLive(flags) }
}

interface CellProps {
  a: ArtistCard
  onOpen: (name: string) => void
  onPlay: (a: ArtistCard) => void
  onMenu: (e: React.MouseEvent, a: ArtistCard) => void
}
interface PictureProps extends CellProps {
  slug: string | null | undefined
  observe: (el: HTMLElement | null) => void
}

/** The artist's photo, or the initials disc: never album art. */
function Portrait({ name, slug, size }: { name: string; slug: string | null | undefined; size: number }): JSX.Element {
  return slug
    ? <img src={artistImageUrl(slug, size)} alt="" draggable={false} loading="lazy" decoding="async" />
    : <div className="ag-ini" style={{ background: hashColor(name) }}>{initials(name.replace(/^the\s+/i, ''))}</div>
}

/** A picture tile: an artist Jake owns a record by. Memoized (2026-10-21): a playback tick or
 *  one arriving photo re-renders only the tile whose photo arrived, not every tile.
 *  V7 (components/Card.tsx): click opens, the hover ▶ plays, right-click is the artist menu,
 *  drag carries the artist's songs. */
const ArtistTile = memo(function ArtistTile({ a, slug, chip, observe, onOpen, onPlay, onMenu }: PictureProps & { chip?: string }) {
  return (
    <Card
      kind="artist"
      innerRef={observe}
      name={a.name}
      className="ag-card"
      artClassName="ag-ph"
      data={{ 'artist-name': a.name }}
      title={a.name}
      onOpen={() => onOpen(a.name)}
      onPlay={() => onPlay(a)}
      onMenu={(e) => onMenu(e, a)}
      dragIds={() => a.tracks.map((t) => t.id)}
      art={<>
        <Portrait name={a.name} slug={slug} size={TILE_PHOTO} />
        <span className="ag-scrim" aria-hidden="true" />
      </>}
    >
      <div className="ag-name">{a.name}</div>
      <div className="ag-meta">{a.albums ? `${plural(a.albums, 'album')} · ` : ''}{plural(a.tracks.length, 'song')}</div>
      {chip && <div className="ag-chip">{chip}</div>}
    </Card>
  )
})

/** A row of the index: an artist Jake has a song or two by. Everything a tile does (it is the
 *  same Card), and no picture is asked for. Pointed at, it lights and a small ▶ appears. */
const ArtistRow = memo(function ArtistRow({ a, onOpen, onPlay, onMenu }: CellProps) {
  return (
    <Card
      kind="artist"
      name={a.name}
      className="ax-row"
      artClassName="ax-play"
      data={{ 'artist-name': a.name }}
      onOpen={() => onOpen(a.name)}
      onPlay={() => onPlay(a)}
      onMenu={(e) => onMenu(e, a)}
      dragIds={() => a.tracks.map((t) => t.id)}
      art={null}
    >
      <span className="ax-name">{a.name}</span>
      <span className="ax-count">{plural(a.tracks.length, 'song')}</span>
    </Card>
  )
})

/** A ranked row: a number (when it has one), a small round picture, the name, a note ("12
 *  plays", "3 songs · today") and, with a share, the orange bar. The chart, Heavy rotation and
 *  New in your library are all this row. */
const RankRow = memo(function RankRow({ a, slug, rank, note, share, observe, onOpen, onPlay, onMenu }: PictureProps & { rank?: number; note: string; share?: number }) {
  return (
    <Card
      kind="artist"
      innerRef={observe}
      name={a.name}
      className="rk-row"
      extraClassName={rank === undefined ? 'rk-row--plain' : undefined}
      artClassName="rk-ph"
      data={{ 'artist-name': a.name }}
      onOpen={() => onOpen(a.name)}
      onPlay={() => onPlay(a)}
      onMenu={(e) => onMenu(e, a)}
      dragIds={() => a.tracks.map((t) => t.id)}
      art={<Portrait name={a.name} slug={slug} size={ROW_PHOTO} />}
    >
      {rank !== undefined && <span className="rk-rank">{rank}</span>}
      <span className="rk-name">{a.name}</span>
      <span className="rk-note">{note}</span>
      <span className="rk-track" aria-hidden="true">{share !== undefined && <span className="rk-bar" style={{ width: `${Math.round(share * 1000) / 10}%` }} />}</span>
    </Card>
  )
})

/** One of the chart's top three: the picture, a big number, the name, the plays and the bar. */
const PodiumCard = memo(function PodiumCard({ a, slug, rank, share, observe, onOpen, onPlay, onMenu }: PictureProps & { rank: number; share: number }) {
  return (
    <Card
      kind="artist"
      innerRef={observe}
      name={a.name}
      className="pd"
      artClassName="pd-ph"
      data={{ 'artist-name': a.name }}
      onOpen={() => onOpen(a.name)}
      onPlay={() => onPlay(a)}
      onMenu={(e) => onMenu(e, a)}
      dragIds={() => a.tracks.map((t) => t.id)}
      art={<Portrait name={a.name} slug={slug} size={PODIUM_PHOTO} />}
    >
      <div className="pd-text">
        <span className="pd-rank">{rank}</span>
        <span className="pd-name">{a.name}</span>
        <span className="pd-plays">{plural(a.plays, 'play')}</span>
        <span className="rk-track" aria-hidden="true"><span className="rk-bar" style={{ width: `${Math.round(share * 1000) / 10}%` }} /></span>
      </div>
    </Card>
  )
})

/** One section of the page. `items` is its artists in the order they are drawn: the first
 *  `tiles` of them as pictures, the rest as rows under the pictures. */
interface GridSection { id?: string; title: string; sub?: string; items: ArtistCard[]; tiles: number; chart?: boolean; chip?: (a: ArtistCard) => string }

interface ArtistSectionProps extends Omit<PictureProps, 'a' | 'slug'> {
  s: GridSection
  si: number
  /** One flag per item: drawn or a stand-in; null = all drawn. */
  flags: Uint8Array | null
  photos: Map<string, string | null>
  /** Columns of rows at this width. */
  cols: number
}

/** One letter (or sort group). Memoized (Fluidity 4b): a batch of items being drawn re-renders
 *  only the sections it touched. */
const ArtistSection = memo(function ArtistSection({ s, si, flags, photos, cols, observe, onOpen, onPlay, onMenu }: ArtistSectionProps) {
  const drawn = (i: number): boolean => !flags || !!flags[i]
  const rows = s.items.length - s.tiles
  const blocks = rowBlocks(rows, cols, s.chart ? CHART_MAX_ROWS : INDEX_MAX_ROWS)
  const most = s.chart ? (s.items[0]?.plays ?? 0) : 0
  const hands = { observe, onOpen, onPlay, onMenu }
  return (
    <section className={`ag-sec${s.chart ? ' ag-sec--chart' : ''}`} data-letter={s.id} data-sec-i={si}>
      {s.chart
        ? <h2 className="ag-lab">Most played <small>every play, on every device</small></h2>
        : <h2 className="ag-h2"><span>{s.title}</span> <small>{s.sub ? `${s.sub} · ` : ''}{plural(s.items.length, 'artist')}</small></h2>}
      {s.tiles > 0 && (
        <div className={`ag-grid${s.chart ? ' ag-grid--podium' : ''}`}>{s.items.slice(0, s.tiles).map((a, i) => {
          // an item not drawn yet: its cell, at its usual size (artists-grid.css)
          if (!drawn(i)) return <div key={a.name} className={s.chart ? 'pd-stand' : 'ag-card-ph'} aria-hidden="true">{!s.chart && <div className="ag-card-ph-art" />}</div>
          return s.chart
            ? <PodiumCard key={a.name} a={a} slug={photos.get(a.name)} rank={i + 1} share={playShare(a.plays, most) ?? 0} {...hands} />
            : <ArtistTile key={a.name} a={a} slug={photos.get(a.name)} chip={s.chip?.(a)} {...hands} />
        })}</div>
      )}
      {rows > 0 && !s.chart && <h3 className="ax-sub">A song or two{s.tiles > 0 && <small>{plural(rows, 'artist')}</small>}</h3>}
      {rows > 0 && (
        <div className={`ax-index${s.chart ? ' ax-index--chart' : ''}`} style={{ '--ax-cols': cols } as React.CSSProperties}>
          {blocks.map((b) => (
            <div key={b.from} className="ax-block" data-from={s.tiles + b.from} style={{ gridTemplateRows: `repeat(${b.rows}, auto)` }}>
              {s.items.slice(s.tiles + b.from, s.tiles + b.to).map((a, k) => {
                const i = s.tiles + b.from + k
                if (!drawn(i)) return <div key={a.name} className={s.chart ? 'rk-row-ph' : 'ax-row-ph'} aria-hidden="true" />
                return s.chart
                  ? <RankRow key={a.name} a={a} slug={photos.get(a.name)} rank={i + 1} note={plural(a.plays, 'play')} share={playShare(a.plays, most) ?? 0} {...hands} />
                  : <ArtistRow key={a.name} a={a} onOpen={onOpen} onPlay={onPlay} onMenu={onMenu} />
              })}
            </div>
          ))}
        </div>
      )}
    </section>
  )
})

export default function ArtistsView(): JSX.Element {
  const { state: lib, dispatch: libDispatch } = useLibrary()
  const { state: pb, dispatch: pbDispatch } = usePlayback()
  const { playTrack } = useAudio()
  const [sort, setSortState] = useState<SortId>(lastSort)
  const setSort = (s: SortId): void => { lastSort = s; setSortState(s) }
  const [photos, setPhotos] = useState<Map<string, string | null>>(() => new Map(sessionArtistImages))
  const [fans, setFans] = useState<Record<string, number>>({})   // ListenBrainz listeners, for Depth
  const [heavy, setHeavy] = useState<Array<{ artist: string; plays: number }>>(lastHeavy)
  const [groupingOpen, setGroupingOpen] = useState(false)
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null)
  // The room the sections have (px): how many columns the names are set in.
  const [pageWidth, setPageWidth] = useState(pageWidthNow)
  const listWidth = pageWidth - 2 * gutterFor(pageWidth)
  // Scrolled past the pills, a slim bar rides along with the name, the pills and the filter.
  const [barOn, setBarOn] = useState(false)
  const [barHeld, setBarHeld] = useState(false)   // its filter is being typed in: it stays
  const sortsRef = useRef<HTMLDivElement>(null)
  // One filter (Brief 254): this box and the toolbar search in "This page"
  // mode write the same value (utils/pageFilter.ts); cleared when the page
  // unmounts (not under an artist or album page, which keep it mounted).
  const listFilter = useSyncExternalStore(subscribePageFilter, () => getPageFilter('artists'))
  const setListFilter = useCallback((v: string) => setPageFilter('artists', v), [])
  useEffect(() => () => setPageFilter('artists', ''), [])
  const aliasVersion = useSyncExternalStore(subscribeAliases, getAliasVersion)
  const regularTracks = useRegularLibraryTracks(lib.tracks)
  // 2026-10-20 — "Most played" counts the phone's and workmini's plays too. Display only.
  const elsewhere = usePlaysElsewhere()
  const viewRootRef = useRef<HTMLDivElement>(null)
  // The grid's place is remembered by artist (Fluidity 4b): cards above the fold may still be
  // stand-ins of an estimated height when the page comes back, so pixels alone would land on
  // another artist. The anchor names the card at the top of the page and how far past its top.
  const sectionsRef = useRef<GridSection[]>([])
  const sortRef = useRef<SortId>(sort)
  sortRef.current = sort
  const scrollAnchor = useMemo((): ScrollAnchor => ({
    read: (el) => {
      const at = gridPlaceAt(el, 0)
      if (!at) return null
      const s = sectionsRef.current[at.sec]
      const a = s?.items[at.index]
      return s && a ? { id: anchorId(sortRef.current, s.title, a.name), offset: at.offset } : null
    },
    resolve: (el, mark) => {
      const m = parseAnchorId(mark.id)
      if (!m || m.sort !== sortRef.current) return null
      const sec = sectionsRef.current.findIndex((s) => s.title === m.section)
      const index = sec >= 0 ? sectionsRef.current[sec].items.findIndex((a) => a.name === m.artist) : -1
      const cell = index >= 0 ? gridCell(el, sec, index) : null
      if (!cell) return null
      return cell.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop + mark.offset
    },
  }), [])
  useScrollPersistence('artists', viewRootRef, undefined, scrollAnchor)
  // Scroll cost (2026-10-21, measured off-screen at 120 Hz on the Artists
  // flick: 92 fps → 117 with both): hover is off while scrolling
  // (useScrollingClass), and letter sections out of view skip rendering
  // (content-visibility, artists-grid.css). Sections render fully on mount —
  // the scroll restore lands exactly and every section's real height is
  // remembered (contain-intrinsic-size: auto) — and only then start skipping.
  useScrollingClass(viewRootRef, 'is-scrolling', SCROLL_REST_MS)
  const [skipOffscreen, setSkipOffscreen] = useState(false)
  useEffect(() => {
    let r2 = 0
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setSkipOffscreen(true)) })
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2) }
  }, [])

  // One card per canonical artist; a collab track counts for every contributor.
  const artists = useMemo((): ArtistCard[] => {
    // (the grouping rule lives in utils/artistTracks.ts — shared with the Home)
    const map = groupTracksByArtist(regularTracks)
    return [...map.values()].map(({ name, tracks }) => {
      const albums = new Set<string>(), genres = new Map<string, number>(), origins = new Map<string, number>()
      let plays = 0, added = ''
      for (const t of tracks) {
        if (t.album) albums.add(t.album)
        if (t.genre) genres.set(t.genre, (genres.get(t.genre) ?? 0) + 1)
        if (t.origin) origins.set(t.origin, (origins.get(t.origin) ?? 0) + 1)
        plays += playsEverywhere(t, elsewhere)
        const d = String(t.dateAdded || '').slice(0, 10)
        if (d && (!added || d < added)) added = d
      }
      const genre = top(genres)
      return { name, tracks, albums: albums.size, plays, added, genre, family: FAMILY.get(genre) ?? '', origin: top(origins), record: ownsARecord(tracks) }
    }).sort((a, b) => compareNames(a.name, b.name))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regularTracks, aliasVersion, elsewhere])

  // The one filter: name, genre, family, country, or one of their albums or songs
  // (what the toolbar pill and the box each matched before Brief 254).
  const q = listFilter.trim().toLowerCase()
  const visible = useMemo(() => !q ? artists : artists.filter((a) =>
    a.name.toLowerCase().includes(q) || a.genre.toLowerCase().includes(q) || a.family.toLowerCase().includes(q) || a.origin.toLowerCase().includes(q) ||
    a.tracks.some((t) => (t.album || '').toLowerCase().includes(q) || (t.title || '').toLowerCase().includes(q))
  ), [artists, q])

  // Heavy rotation: the last 30 days of plays (listening memory), mapped onto cards.
  useEffect(() => {
    let live = true
    window.electronAPI.getListeningMemory?.().then((m) => { const top = m.ok ? m.insights?.topArtists30d : undefined; if (live && top) { lastHeavy = top; setHeavy(top) } }).catch(() => {})
    return () => { live = false }
  }, [])
  // Depth reads the ListenBrainz listener counts (artist-listeners.json).
  useEffect(() => {
    if (sort !== 'depth') return
    let live = true
    window.electronAPI.artistListeners?.().then((f) => { if (live) setFans(f) }).catch(() => {})
    return () => { live = false }
  }, [sort])

  const byKey = useMemo(() => new Map(artists.map((a) => [artistIdentityKey(a.name), a])), [artists])
  const favCandidates = useMemo((): FavoriteCandidate[] => artists.map((a) => ({ name: a.name, albums: a.albums, songs: a.tracks.length })), [artists])
  const shelves = useMemo(() => {
    if (sort !== 'az' || q) return null
    // up to six, never the same artist twice (two spellings are one row), newest six arrivals
    const rotation = heavyRotation(heavy, (artist) => byKey.get(artistIdentityKey(canonicalArtist(artist))))
    const fresh = newArrivals(artists)
    return { rotation, fresh, today: todayYmd() }
  }, [sort, q, heavy, byKey, artists])

  const sections = useMemo((): GridSection[] => {
    type Raw = Omit<GridSection, 'tiles'>
    // A section as it is drawn: pictures for the artists he owns a record by, then the index of
    // names; the chart's first three up front, then the ranked rows (common/artists-list-plan.ts).
    const lay = (raw: Raw[]): GridSection[] => raw.map((r) => {
      const parts = r.chart ? chartParts(r.items) : letterParts(r.items, (a) => a.record)
      return { ...r, items: [...parts.tiles, ...parts.rows], tiles: parts.tiles.length }
    })
    const group = (key: (a: ArtistCard) => string): Map<string, ArtistCard[]> => {
      const m = new Map<string, ArtistCard[]>()
      for (const a of visible) { const k = key(a); m.set(k, [...(m.get(k) ?? []), a]) }
      return m
    }
    if (sort === 'played') return lay([{ title: 'Most Played', chart: true, items: [...visible].sort((a, b) => b.plays - a.plays || b.tracks.length - a.tracks.length) }])
    if (sort === 'added') {
      return lay([...group((a) => monthOf(a.added)).entries()].sort((x, y) => (y[1][0].added || '').localeCompare(x[1][0].added || ''))
        .map(([k, v]) => ({ title: k, items: v.sort((a, b) => b.added.localeCompare(a.added)) })))
    }
    if (sort === 'genre') {
      return lay([...group((a) => a.family || 'Unfiled').entries()].sort((x, y) => y[1].length - x[1].length)
        .map(([k, v]) => ({ title: k, items: v.sort((a, b) => a.genre.localeCompare(b.genre) || compareNames(a.name, b.name)) })))
    }
    if (sort === 'country') {
      return lay([...group((a) => a.origin || 'Origin unknown').entries()].sort((x, y) => Number(x[0] === 'Origin unknown') - Number(y[0] === 'Origin unknown') || y[1].length - x[1].length)
        .map(([k, v]) => ({ title: k, items: v })))
    }
    if (sort === 'depth') {
      const layer = (a: ArtistCard): string => { const f = fans[a.name]; return f === undefined ? 'Not placed yet' : LAYERS.find(([, min]) => f >= min)![0] }
      const order = (k: string): number => (k === 'Not placed yet' ? 99 : LAYERS.findIndex(([n]) => n === k))
      return lay([...group(layer).entries()].sort((x, y) => order(x[0]) - order(y[0]))
        .map(([k, v]) => ({ title: k, sub: k === 'Not placed yet' ? 'no listener count yet' : 'by ListenBrainz listeners', items: v.sort((a, b) => (fans[b.name] ?? 0) - (fans[a.name] ?? 0)), chip: (a: ArtistCard) => (fans[a.name] !== undefined ? `${fans[a.name].toLocaleString()} listeners` : '') })))
    }
    const m = group((a) => artistSectionLetter(a.name))
    return lay(AZ_LETTERS.filter((L) => m.has(L)).map((L) => ({ id: L, title: L, items: m.get(L)! })))
  }, [sort, visible, fans])
  const cols = sort === 'played' ? chartColumns(listWidth) : indexColumns(listWidth)
  sectionsRef.current = sections

  // ── Which cards are drawn (Fluidity 4b, artistsLazy.ts) ──
  // The first frame draws real cards only around where the page lands; the rest are one-element
  // stand-ins in their grid cells, made real in idle batches (nearest first) and at once when they
  // come near the screen. Before, the first frame built and laid out every card: 216 ms at 15k,
  // 627 ms at 50k (rig traces).
  const shapes = useMemo((): SectionShape[] => sections.map((s) => ({ key: s.title, count: s.items.length })), [sections])
  const [liveness, setLiveness] = useState<GridLiveness>(() => {
    if (totalCards(shapes) <= SMALL_PAGE) return { shapes, flags: allLive(shapes), all: true }
    const mark = getSavedScrollAnchor('artists')
    const m = mark ? parseAnchorId(mark.id) : null
    const sec = m && m.sort === sort ? sections.findIndex((x) => x.title === m.section) : -1
    const index = sec >= 0 ? sections[sec].items.findIndex((a) => a.name === m!.artist) : -1
    if (index >= 0) return { shapes, flags: withLive(noneLive(shapes), windowAround(shapes, { sec, index })), all: false }
    // A place remembered only in pixels (before the anchor existed) is put back exactly the old
    // way, every card drawn, once; from then on the anchor is kept.
    if (getSavedScrollTop('artists') > 400) return { shapes, flags: allLive(shapes), all: true }
    return { shapes, flags: withLive(noneLive(shapes), windowAround(shapes, { sec: 0, index: 0 })), all: false }
  })
  let live = liveness
  if (liveness.shapes !== shapes) {
    // new sections (a sort, the filter, the library changed): keep what is drawn where it still applies
    live = remapLiveness(liveness, shapes)
    setLiveness(live)
  }
  const liveRef = useRef(live)
  liveRef.current = live
  /** Make `ranges` real now (before this frame is painted, when called from an event). */
  const makeLive = useCallback((ranges: CardRange[], sync: boolean) => {
    const cur = liveRef.current
    if (cur.all || !ranges.length || rangesLive(cur.flags, ranges)) return
    const update = (): void => setLiveness((prev) => {
      if (prev.all || prev.shapes !== cur.shapes) return prev
      const flags = withLive(prev.flags, ranges)
      return { shapes: prev.shapes, flags, all: isAllLive(flags) }
    })
    if (sync) flushSync(update); else update()
  }, [])
  // Anything within a screen above and two below the view is drawn before it is painted: after
  // every commit (a sort, the filter, the restore) and on every scroll.
  const nearRanges = useCallback((): CardRange[] => {
    const root = viewRootRef.current
    if (!root || liveRef.current.all) return []
    return gridRangesNear(root, root.clientHeight, 2 * root.clientHeight)
  }, [])
  // The page's width, for the columns of names (a parked page under a detail page has none: kept).
  useLayoutEffect(() => {
    const root = viewRootRef.current
    if (!root) return
    const measure = (): void => { const w = root.clientWidth; if (w > 0) { lastPageWidth = w; setPageWidth(w) } }
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    measure()
    return () => ro.disconnect()
  }, [])
  // A new order starts where the hand is: the pills stay under the pointer (the shelves above
  // them come and go with A–Z), and from the slim bar the list starts just under the bar.
  const sortJumpRef = useRef<{ y: number; fromBar: boolean } | null>(null)
  const pickSort = (id: SortId, fromBar: boolean): void => {
    const root = viewRootRef.current
    const row = sortsRef.current
    if (root && row) sortJumpRef.current = { y: row.getBoundingClientRect().top - root.getBoundingClientRect().top, fromBar }
    setSort(id)
  }
  useLayoutEffect(() => {
    const jump = sortJumpRef.current
    const root = viewRootRef.current
    const row = sortsRef.current
    sortJumpRef.current = null
    if (!jump || !root || !row) return
    const top = row.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop
    root.scrollTop = jump.fromBar ? top - 12 : Math.max(0, top - jump.y)
  }, [sort])
  // A filter typed into the slim bar: the wall and the shelves above the list go (and come back
  // when it is cleared), so the list is put just under the bar instead of wherever that left it.
  const barShownRef = useRef(false)
  const filteringRef = useRef(!!q)
  useLayoutEffect(() => {
    const was = filteringRef.current
    filteringRef.current = !!q
    const root = viewRootRef.current
    const row = sortsRef.current
    if (was === !!q || !barShownRef.current || !root || !row) return
    root.scrollTop = row.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12
  }, [q])
  useLayoutEffect(() => {
    const root = viewRootRef.current
    if (!root) return
    const look = (): void => {
      const row = sortsRef.current
      setBarOn(!!row && row.getBoundingClientRect().bottom < root.getBoundingClientRect().top + 8)
    }
    look()
    root.addEventListener('scroll', look, { passive: true })
    return () => root.removeEventListener('scroll', look)
  }, [sort, q])
  useLayoutEffect(() => {
    if (live.all) return
    makeLive(nearRanges(), false)   // a setState in a layout effect is rendered before the paint
  })
  useEffect(() => {
    const root = viewRootRef.current
    if (!root || live.all) return
    const onScroll = (): void => makeLive(nearRanges(), true)
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => root.removeEventListener('scroll', onScroll)
  }, [live.all, makeLive, nearRanges])
  // Every section laid out once, one a frame while nothing moves (Project Fluidity Step 5). Cards
  // drawn while their section was off screen were never laid out, so the section kept the height
  // its stand-ins had: End stopped 924 px short of the bottom at 50k, and a fast flick paid a
  // section's first layout as it came into view (a 115 ms frame). Laid out once with its real
  // cards, a section remembers its real height (content-visibility's `auto` size) and is skipped
  // again; the page is then the page it was before Step 4b, without the first frame's cost.
  const measuredRef = useRef(new Set<string>())
  useEffect(() => {
    const root = viewRootRef.current
    if (!root || !live.all || !skipOffscreen) return
    const idle = (cb: () => void): number => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 500 }) : window.setTimeout(cb, 50))
    const cancelIdle = (h: number): void => { if (typeof cancelIdleCallback === 'function') cancelIdleCallback(h); else clearTimeout(h) }
    const keyOf = (el: HTMLElement): string => { const sec = sectionsRef.current[Number(el.dataset.secI)]; return `${sortRef.current}|${sec?.title ?? ''}|${sec?.items.length ?? 0}|${el.querySelectorAll(':scope > .ax-index > .ax-block').length}` }
    let stopped = false
    let handle = 0
    let raf = 0
    let current: HTMLElement | null = null
    const step = (): void => {
      if (stopped) return
      // the hand first: not while the page moves, nor while it is put away (kept under an artist page)
      if (root.classList.contains('is-scrolling') || root.offsetParent === null) { handle = idle(step); return }
      const next = sectionEls(root).find((el) => !measuredRef.current.has(keyOf(el)))
      if (!next) return
      current = next
      next.classList.add('ag-sec--measure')
      // laid out in the next frame (its height recorded there), let go in the one after
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          next.classList.remove('ag-sec--measure')
          measuredRef.current.add(keyOf(next))
          current = null
          handle = idle(step)
        })
      })
    }
    handle = idle(step)
    return () => {
      stopped = true
      cancelIdle(handle)
      cancelAnimationFrame(raf)
      current?.classList.remove('ag-sec--measure')
    }
  }, [live.all, skipOffscreen, sections])

  // End means the last artist and Home the first (Project Fluidity Step 5). Until every section has
  // been laid out once (above), sections grow as the scroll passes them: End stopped 843 px short of
  // the bottom at 50k in the first seconds after opening, and Home 33–128 px below the top. After
  // either key, for up to 2.5 s and until the hand does anything else, the page goes on to its end
  // once the scroll comes to rest short of it. (⌘↑ / ⌘↓ are the volume here, as in iTunes.) The key
  // is watched through the app's one keyboard (keyboard.ts), never taken: the page still scrolls.
  useEffect(() => {
    const root = viewRootRef.current
    if (!root) return
    let until = 0
    let raf = 0
    const stop = (): void => { until = 0; cancelAnimationFrame(raf) }
    const onKey = (e: KeyboardEvent): void => {
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      const toEnd = e.key === 'End' && plain
      const toTop = e.key === 'Home' && plain
      const t = e.target as HTMLElement | null
      if ((!toEnd && !toTop) || root.offsetParent === null || (t && t.closest('input, textarea, select, [contenteditable="true"]'))) { stop(); return }
      until = performance.now() + 2500
      let last = -1
      let still = 0
      cancelAnimationFrame(raf)
      const follow = (): void => {
        if (performance.now() > until) return
        if (root.scrollTop === last) still++; else { still = 0; last = root.scrollTop }
        const target = toEnd ? root.scrollHeight - root.clientHeight : 0
        // once the scroll has come to rest short of an end that moved, go on to it
        if (still >= 3 && Math.abs(root.scrollTop - target) > 2) { root.scrollTo({ top: target, behavior: 'smooth' }); still = 0 }
        raf = requestAnimationFrame(follow)
      }
      raf = requestAnimationFrame(follow)
    }
    const releaseKeys = addKeyLayer('artists-end-home', (e) => { onKey(e) })
    root.addEventListener('wheel', stop, { passive: true })
    root.addEventListener('pointerdown', stop, { passive: true })
    return () => {
      stop()
      releaseKeys()
      root.removeEventListener('wheel', stop)
      root.removeEventListener('pointerdown', stop)
    }
  }, [])

  // The rest, a batch at a time while the renderer is idle, nearest to the view first.
  useEffect(() => {
    if (live.all) return
    const idle = (cb: () => void): number => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 250 }) : window.setTimeout(cb, 16))
    const cancel = (h: number): void => { if (typeof cancelIdleCallback === 'function') cancelIdleCallback(h); else clearTimeout(h) }
    const handle = idle(() => {
      const cur = liveRef.current
      if (cur.all) return
      const root = viewRootRef.current
      const near: CardPlace = (root && gridPlaceAt(root, 0)) || { sec: 0, index: 0 }
      const ranges = nextFill(cur.shapes, cur.flags, near, FILL_BATCH)
      startTransition(() => setLiveness((prev) => {
        if (prev.all || prev.shapes !== cur.shapes) return prev
        if (!ranges.length) return { ...prev, all: true }
        const flags = withLive(prev.flags, ranges)
        return { shapes: prev.shapes, flags, all: isAllLive(flags) }
      }))
    })
    return () => cancel(handle)
  }, [live])

  // Chromium decides a content-visibility:auto section is on screen one frame
  // LATE: a far jump (the smooth scroll-to-top, a scrollbar drag) painted
  // sections still skipped — 2 empty frames per jump, 12 on scroll-to-top
  // (off-screen harness, 2026-10-22). Sections within a screen of the
  // viewport are marked .ag-sec--near synchronously on every scroll event
  // (scroll events run before paint, in the same frame) and render whatever
  // Chromium's relevance says.
  useEffect(() => {
    const root = viewRootRef.current
    if (!root || !skipOffscreen) return
    let near = new Set<Element>()
    const update = (): void => {
      const rt = root.getBoundingClientRect().top
      const vh = root.clientHeight
      const next = new Set<Element>()
      for (const sec of root.querySelectorAll('.ag-sec')) {
        const r = sec.getBoundingClientRect()
        if (r.bottom - rt > -vh && r.top - rt < 2 * vh) next.add(sec)
      }
      for (const sec of near) if (!next.has(sec)) sec.classList.remove('ag-sec--near')
      for (const sec of next) if (!near.has(sec)) sec.classList.add('ag-sec--near')
      near = next
    }
    update()
    root.addEventListener('scroll', update, { passive: true })
    return () => {
      root.removeEventListener('scroll', update)
      for (const sec of near) sec.classList.remove('ag-sec--near')
    }
  }, [skipOffscreen, sections])

  // ── Photos, requested as cards come near the viewport ──
  // Arrivals are batched (2026-10-21): photos resolve four at a time as you
  // scroll into unseen letters, and each one used to be its own full re-render.
  const pendingPhotosRef = useRef(new Map<string, string | null>())
  const photoFlushRef = useRef(0)
  const queuePhoto = useCallback((name: string, slug: string | null) => {
    pendingPhotosRef.current.set(name, slug)
    if (photoFlushRef.current) return
    photoFlushRef.current = window.setTimeout(() => {
      photoFlushRef.current = 0
      const batch = pendingPhotosRef.current
      pendingPhotosRef.current = new Map()
      setPhotos((prev) => { const next = new Map(prev); for (const [n, sl] of batch) next.set(n, sl); return next })
    }, 80)
  }, [])
  useEffect(() => () => { if (photoFlushRef.current) clearTimeout(photoFlushRef.current) }, [])
  const queueRef = useRef<string[]>([])
  const askedRef = useRef(new Set<string>(sessionArtistImages.keys()))
  const activeRef = useRef(0)
  const pump = useCallback(() => {
    const api = window.electronAPI
    while (activeRef.current < PHOTO_CONCURRENCY && queueRef.current.length) {
      const name = queueRef.current.shift()!
      activeRef.current++
      api.getArtistImage(name).then((r) => r.ok ? r.slug : null).catch(() => null).then((slug) => {
        sessionArtistImages.set(name, slug)
        queuePhoto(name, slug)
      }).finally(() => { activeRef.current--; pump() })
    }
  }, [queuePhoto])
  const observerRef = useRef<IntersectionObserver | null>(null)
  // Card refs run before effects: cards that mount first wait here for the observer.
  const pendingRef = useRef(new Set<HTMLElement>())
  useEffect(() => {
    observerRef.current = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        const name = (e.target as HTMLElement).dataset.artistName
        observerRef.current?.unobserve(e.target)
        if (!name || askedRef.current.has(name) || name === 'Unknown Artist') continue
        askedRef.current.add(name)
        queueRef.current.push(name)
      }
      pump()
    }, { root: viewRootRef.current, rootMargin: '600px 0px' })
    for (const el of pendingRef.current) observerRef.current.observe(el)
    pendingRef.current.clear()
    return () => observerRef.current?.disconnect()
  }, [pump])
  const observe = useCallback((el: HTMLElement | null) => {
    if (!el) return
    if (observerRef.current) observerRef.current.observe(el); else pendingRef.current.add(el)
  }, [])

  const playArtist = useCallback((a: ArtistCard) => {
    const list = artistRunningOrder(a.tracks)
    if (list.length) playTrack(list[0], list, 0, undefined, true)
  }, [playTrack])
  // V7: the artist menu (utils/libraryMenus.ts) — the grid had none.
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; a: ArtistCard } | null>(null)
  const openArtistMenu = useCallback((e: React.MouseEvent, a: ArtistCard) => setCtxMenu({ x: e.clientX, y: e.clientY, a }), [])

  // ⌘F find + drill-in + auto-follow all land on a card the same way.
  const lastActivityRef = useRef(0)
  const autoScrollAtRef = useRef(0)
  const noteActivity = useCallback(() => { if (Date.now() - autoScrollAtRef.current > 200) lastActivityRef.current = Date.now() }, [])
  // One timer per flashed element: a second flash of the same artist (each key typed in Find
  // flashes the first match) restarts its 1.4 s instead of being ended by the first one's timer.
  const flashTimers = useRef(new WeakMap<HTMLElement, number>())
  const flashCard = useCallback((name: string, block: ScrollLogicalPosition = 'center') => {
    // Its card may still be a stand-in (Fluidity 4b): draw it and its neighbours first.
    const secs = sectionsRef.current
    for (let sec = 0; sec < secs.length; sec++) {
      const index = secs[sec].items.findIndex((a) => a.name === name)
      if (index >= 0) { makeLive(windowAround(liveRef.current.shapes, { sec, index }), true); break }
    }
    // The artist's place in the list (a tile or a row of the index), not its copy in a shelf at
    // the top (Heavy rotation / New in your library) — a follow used to yank the page up to the
    // shelf (2026-10-21, measured: back landed at 694 px from 48,694).
    const sel = `[data-artist-name="${CSS.escape(name)}"]`
    const el = (viewRootRef.current?.querySelector(`.ag-sec ${sel}`) ?? viewRootRef.current?.querySelector(sel)) as HTMLElement | null
    if (!el) return
    autoScrollAtRef.current = Date.now()
    pinIntoView(el, block)
    window.clearTimeout(flashTimers.current.get(el))
    el.classList.add('find-hit')
    flashTimers.current.set(el, window.setTimeout(() => el.classList.remove('find-hit'), 1400))
  }, [makeLive])
  const find = useFindState(lib.currentView === 'artists')   // a kept-alive (hidden) grid never answers ⌘F
  const findMatches = useMemo(() => {
    const t = find.query.trim().toLowerCase()
    return t ? visible.filter((a) => a.name.toLowerCase().includes(t)).map((a) => a.name) : []
  }, [visible, find.query])
  useEffect(() => {
    if (find.open && findMatches.length) flashCard(findMatches[Math.min(find.cursor, findMatches.length - 1)])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find.open, find.query, findMatches.length])
  const stepFind = (d: number): void => {
    if (!findMatches.length) return
    const c = (find.cursor + d + findMatches.length) % findMatches.length
    find.setCursor(c); flashCard(findMatches[c])
  }
  useEffect(() => {
    const requested = consumeDrillIn('artist')
    if (!requested) return
    const hit = artists.find((a) => a.name === requested) ?? artists.find((a) => a.name.toLowerCase() === requested.toLowerCase())
    if (hit) requestAnimationFrame(() => flashCard(hit.name, 'start'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Follow the playing artist when the TRACK CHANGES while this page is up and
  // idle — never on mount or on a return. The activity clock starts at 0 on
  // every mount, so the old "idle for 5 s" test passed instantly and every back
  // to Artists jumped away from the restored position (2026-10-21).
  const followedIdRef = useRef(pb.nowPlaying?.id)
  useEffect(() => {
    const id = pb.nowPlaying?.id
    if (id === followedIdRef.current) return
    followedIdRef.current = id
    if (lib.currentView !== 'artists' || !pb.nowPlaying || Date.now() - lastActivityRef.current < 5000) return
    const name = canonicalArtist(pb.nowPlaying.artist || '')
    if (visible.some((a) => a.name === name)) requestAnimationFrame(() => flashCard(name, 'nearest'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pb.nowPlaying?.id, lib.currentView])

  const openArtist = useCallback((name: string) => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: name }), [libDispatch])
  const hands = { observe, onOpen: openArtist, onPlay: playArtist, onMenu: openArtistMenu }
  // The shelves + the sections as ONE memoized element tree (2026-10-21): a render for any other
  // reason (a playback tick, the find bar) reuses it, so React skips every tile and row instead
  // of diffing them.
  const body = useMemo(() => (
    <>
      {shelves && (shelves.rotation.length > 0 || shelves.fresh.length > 0) && (
        <div className="ag-shelves">
          {shelves.rotation.length > 0 && (
            <section className="ag-shelf">
              <h2 className="ag-lab">Heavy rotation <small>last 30 days</small></h2>
              <div className="rk-rows">{shelves.rotation.map(({ card: a, plays }, i) => (
                <RankRow key={a.name} a={a} slug={photos.get(a.name)} rank={i + 1} note={plural(plays, 'play')} share={playShare(plays, shelves.rotation[0].plays) ?? 0} {...hands} />
              ))}</div>
            </section>
          )}
          {shelves.fresh.length > 0 && (
            <section className="ag-shelf">
              <h2 className="ag-lab">New in your library</h2>
              <div className="rk-rows">{shelves.fresh.map((a) => (
                <RankRow key={a.name} a={a} slug={photos.get(a.name)} note={[plural(a.tracks.length, 'song'), arrivedWhen(a.added, shelves.today)].filter(Boolean).join(' · ')} {...hands} />
              ))}</div>
            </section>
          )}
        </div>
      )}
    </>
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [shelves, photos, observe, openArtist, playArtist, openArtistMenu])
  const list = useMemo(() => (
    <>
      {sections.map((s, si) => (
        <ArtistSection key={s.title} s={s} si={si} flags={live.all ? null : live.flags[si]} photos={photos} cols={cols} {...hands} />
      ))}
    </>
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [sections, live, photos, cols, observe, openArtist, playArtist, openArtistMenu])

  const pills = (fromBar: boolean): JSX.Element => (
    <div className="ag-pills" role="tablist" aria-label="Sort artists">
      {SORTS.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={sort === id} className={`ag-sort${sort === id ? ' ag-sort--on' : ''}`}
          onClick={() => pickSort(id, fromBar)}>{label}</button>
      ))}
    </div>
  )
  const filterBox = (placeholder: string, inBar: boolean): JSX.Element => (
    <div className="list-filter">
      <input className="list-filter-input" type="text" placeholder={placeholder} value={listFilter}
        onChange={(e) => setListFilter(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setListFilter('') }} spellCheck={false} aria-label="Filter artists"
        onFocus={inBar ? () => setBarHeld(true) : undefined} onBlur={inBar ? () => setBarHeld(false) : undefined} />
      {listFilter && <button className="list-filter-clear" onClick={() => setListFilter('')} aria-label="Clear filter" title="Clear">×</button>}
    </div>
  )
  const moreItems: MenuEntry[] = [{ label: 'Group Artists…', onClick: () => setGroupingOpen(true) }]
  const showBar = barOn || barHeld
  barShownRef.current = showBar

  return (
    <div className={`artists-view ag jt-stage${pageWidth < TIGHT_PX ? ' ag--tight' : ''}${sort === 'az' && visible.length > 0 ? ' ag--rail' : ''}${skipOffscreen ? ' ag--skip-offscreen' : ''}`} ref={viewRootRef} onClickCapture={noteActivity} onWheelCapture={noteActivity} onKeyDownCapture={noteActivity}>
      {/* Scrolled past the pills: the name, the orders and the filter ride along. It lies over the
          top of the page and takes no room, so nothing moves when it comes. */}
      <div className="ag-bar-anchor">
        {showBar && (
          <div className="ag-bar">
            <span className="ag-bar-name">Artists</span>
            {pills(true)}
            <span className="ag-bar-gap" />
            {filterBox('Filter', true)}
          </div>
        )}
      </div>
      <div className="ag-head">
        <h1 className="ag-title">Artists</h1>
        <span className="ag-count" aria-label={plural(visible.length, 'artist')}>{visible.length.toLocaleString('en-US')}</span>
        <div className="ag-tools">
          {filterBox('Filter by artist, genre or country', false)}
          <button
            type="button"
            className="ag-more"
            aria-label="More"
            title="More"
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMoreMenu({ x: r.right - 160, y: r.bottom + 6 }) }}
          >•••</button>
        </div>
      </div>
      <ScrollTopButton targetRef={viewRootRef} />
      {find.open && (
        <FindBar query={find.query} onQuery={find.setQuery} current={find.cursor} total={findMatches.length}
          onNext={() => stepFind(1)} onPrev={() => stepFind(-1)} onClose={find.close} placeholder="Find artist…" />
      )}
      {/* Top of the page in every sort; hidden only while a filter narrows it. */}
      {!q && (
        <FavoriteArtistsRow artists={favCandidates} onOpenArtist={(name) => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: name })} />
      )}
      {body}
      <div className="ag-sorts" ref={sortsRef}>{pills(false)}</div>
      {visible.length === 0 && <EmptyState query={listFilter} noun="artists" />}
      {sort === 'az' && visible.length > 0 && (
        <div className="artists-az-anchor">
          <div className="artists-az-rail">
            {AZ_LETTERS.map((L) => (
              <button key={L} type="button" className="artists-az-letter" disabled={!sections.some((s) => s.id === L)}
                onClick={() => { autoScrollAtRef.current = Date.now(); const sec = viewRootRef.current?.querySelector(`[data-letter="${L}"]`); if (sec) pinIntoView(sec, 'start') }}>{L}</button>
            ))}
          </div>
        </div>
      )}
      {list}
      {groupingOpen && <ArtistGroupingModal onClose={() => setGroupingOpen(false)} />}
      {moreMenu && <ContextMenu x={moreMenu.x} y={moreMenu.y} items={moreItems} onClose={() => setMoreMenu(null)} />}
      {ctxMenu && (
        <ContextMenu x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)}
          items={artistMenuEntries({ name: ctxMenu.a.name, tracks: ctxMenu.a.tracks, playlists: lib.playlists, playTrack, libDispatch, pbDispatch })} />
      )}
    </div>
  )
}
