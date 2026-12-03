/**
 * Artists (2026-10-11 redesign — Jake: "we gotta make the artist page way way
 * way way better… this is shit"). A photo grid instead of a list of initials:
 * every card carries the artist's genre shelf, country and how much of them
 * is here; six sorts; Heavy rotation + New in your library on top of A–Z.
 *
 * Kept from the list: click → the artist page, drag → the whole discography,
 * the filter, ✦ Group artists, the A–Z rail, ⌘F find, scroll memory, drill-in
 * from Home, auto-follow of the playing artist. The inline album expander and
 * its right-click menu had been unreachable since the artist page shipped (4.5).
 *
 * Photos come from main (artist-photo.ts: Deezer, confirmed against Jake's own
 * albums/songs), requested as cards scroll near the viewport. No photo = an
 * initials disc — never album art in a circle (Jake, twice: "that's an album
 * picture not an artist").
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
import { compareNames, artistSectionLetter } from '../utils/artistSort'
import ScrollTopButton from '../components/ScrollTopButton'
import FindBar from '../components/FindBar'
import { useFindState } from '../hooks/useFindState'
import { consumeDrillIn } from '../utils/drillIn'
import Card from '../components/Card'
import ContextMenu from '../components/ContextMenu'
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
import { usePlaysElsewhere } from '../playsElsewhere'
import { getPageFilter, setPageFilter, subscribePageFilter } from '../utils/pageFilter'
import { addKeyLayer } from '../keyboard'
import {
  allLive, anchorId, isAllLive, nextFill, noneLive, parseAnchorId, rangesLive, totalCards, windowAround, withLive,
  FILL_BATCH, SMALL_PAGE, type CardPlace, type CardRange, type Liveness, type SectionShape,
} from '../artistsLazy'
import '../styles/artists.css'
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
}

const plural = (n: number, w: string): string => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`
const top = (m: Map<string, number>): string => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
const monthOf = (d: string): string => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'Date unknown')
const PHOTO_CONCURRENCY = 4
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

/** The grid cell (card or stand-in) for card `index` of section `sec`. */
function gridCell(root: HTMLElement, sec: number, index: number): HTMLElement | null {
  const grid = sectionEls(root).find((el) => el.dataset.secI === String(sec))?.querySelector(':scope > .ag-grid')
  return (grid?.children[index] as HTMLElement | undefined) ?? null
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
 * The card at `dy` px below the top of the view: its section, its index, and how far the view's
 * top is past the top of its cell (null above the first section: the shelves, the favourites).
 */
function gridPlaceAt(root: HTMLElement, dy: number): (CardPlace & { offset: number }) | null {
  const y = root.getBoundingClientRect().top + dy
  const secs = sectionEls(root)
  if (!secs.length || secs[0].getBoundingClientRect().top > y) return null
  const si = Math.min(firstBelow(secs, y), secs.length - 1)
  const grid = secs[si].querySelector('.ag-grid')
  if (!grid || !grid.children.length) return null
  const index = Math.min(firstBelow(grid.children, y), grid.children.length - 1)
  const sec = Number(secs[si].dataset.secI)
  return { sec, index, offset: y - (grid.children[index] as Element).getBoundingClientRect().top }
}

/** The cards whose cells lie from `above` px over the view's top to `below` px under its bottom. */
function gridRangesNear(root: HTMLElement, above: number, below: number): CardRange[] {
  const r = root.getBoundingClientRect()
  const y0 = r.top - above
  const y1 = r.bottom + below
  const out: CardRange[] = []
  for (const sec of sectionEls(root)) {
    const sr = sec.getBoundingClientRect()
    if (sr.bottom < y0 || sr.top > y1) continue
    const grid = sec.querySelector('.ag-grid')
    if (!grid || !grid.children.length) continue
    const from = firstBelow(grid.children, y0)
    let to = firstBelow(grid.children, y1)
    // include the whole last row that starts above y1
    while (to < grid.children.length && (grid.children[to] as Element).getBoundingClientRect().top <= y1) to++
    if (to > from) out.push({ sec: Number(sec.dataset.secI), from, to })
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

interface ArtistCardProps {
  a: ArtistCard
  slug: string | null | undefined
  chip?: string
  wide?: boolean
  hideOrigin: boolean
  observe: (el: HTMLElement | null) => void
  onOpen: (name: string) => void
  onPlay: (a: ArtistCard) => void
  onMenu: (e: React.MouseEvent, a: ArtistCard) => void
}

/** One artist card. Memoized (2026-10-21): a playback tick or one arriving
 *  photo used to re-render all ~1,940 cards (26 ms per tick; 30–120 ms per
 *  photo burst while scrolling into unseen letters) — now only the card whose
 *  photo arrived re-renders. */
const ArtistCardView = memo(function ArtistCardView({ a, slug, chip, wide, hideOrigin, observe, onOpen, onPlay, onMenu }: ArtistCardProps) {
  const meta = [a.genre, hideOrigin ? '' : a.origin].filter(Boolean).join(' · ')
  // V7 (components/Card.tsx): click opens, the hover ▶ plays (the white disc
  // with the orange play, Jake's pick 2026-10-21), right-click is the artist
  // menu, drag carries the artist's songs.
  return (
    <Card
      kind="artist"
      innerRef={observe}
      name={a.name}
      className="ag-card"
      extraClassName={wide ? 'ag-card--shelf' : undefined}
      artClassName="ag-ph"
      data={{ 'artist-name': a.name }}
      title={a.name}
      onOpen={() => onOpen(a.name)}
      onPlay={() => onPlay(a)}
      onMenu={(e) => onMenu(e, a)}
      dragIds={() => a.tracks.map((t) => t.id)}
      art={<>
        {slug
          ? <img src={`artist-image://${slug}.jpg`} alt="" draggable={false} loading="lazy" decoding="async" />
          : <div className="ag-ini" style={{ background: hashColor(a.name) }}>{initials(a.name.replace(/^the\s+/i, ''))}</div>}
        <span className="ag-scrim" aria-hidden="true" />
      </>}
    >
      <div className="ag-name">{a.name}</div>
      {meta && <div className="ag-meta">{meta}</div>}
      <div className="ag-meta">{a.albums ? `${plural(a.albums, 'album')} · ` : ''}{plural(a.tracks.length, 'song')}</div>
      {chip && <div className="ag-chip">{chip}</div>}
    </Card>
  )
})

interface GridSection { id?: string; title: string; sub?: string; items: ArtistCard[]; chip?: (a: ArtistCard) => string }

interface ArtistSectionProps {
  s: GridSection
  si: number
  /** One flag per card: drawn or a stand-in; null = all drawn. */
  flags: Uint8Array | null
  photos: Map<string, string | null>
  hideOrigin: boolean
  observe: (el: HTMLElement | null) => void
  onOpen: (name: string) => void
  onPlay: (a: ArtistCard) => void
  onMenu: (e: React.MouseEvent, a: ArtistCard) => void
}

/** One letter (or sort group) of the grid. Memoized (Fluidity 4b): a batch of cards being drawn
 *  re-renders only the sections it touched, not all ~6,400 cards' slots. */
const ArtistSection = memo(function ArtistSection({ s, si, flags, photos, hideOrigin, observe, onOpen, onPlay, onMenu }: ArtistSectionProps) {
  return (
    <section className="ag-sec" data-letter={s.id} data-sec-i={si}>
      <h2 className="ag-h2">{s.title} <small>{s.sub ? `${s.sub} · ` : ''}{plural(s.items.length, 'artist')}</small></h2>
      <div className="ag-grid">{s.items.map((a, i) => (!flags || flags[i]
        ? <ArtistCardView key={a.name} a={a} slug={photos.get(a.name)} chip={s.chip?.(a)} hideOrigin={hideOrigin}
            observe={observe} onOpen={onOpen} onPlay={onPlay} onMenu={onMenu} />
        // a card not drawn yet: its cell, at a card's usual size (artists-grid.css)
        : <div key={a.name} className="ag-card-ph" aria-hidden="true"><div className="ag-card-ph-art" /></div>))}</div>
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
  const sectionsRef = useRef<Array<{ title: string; items: ArtistCard[] }>>([])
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
      return { name, tracks, albums: albums.size, plays, added, genre, family: FAMILY.get(genre) ?? '', origin: top(origins) }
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
    const rotation = heavy.map((h) => ({ card: byKey.get(artistIdentityKey(canonicalArtist(h.artist))), plays: h.plays }))
      .filter((x): x is { card: ArtistCard; plays: number } => !!x.card).slice(0, 12)
    const fresh = artists.filter((a) => a.added).sort((a, b) => b.added.localeCompare(a.added)).slice(0, 12)
    return { rotation, fresh }
  }, [sort, q, heavy, byKey, artists])

  const sections = useMemo((): GridSection[] => {
    const group = (key: (a: ArtistCard) => string): Map<string, ArtistCard[]> => {
      const m = new Map<string, ArtistCard[]>()
      for (const a of visible) { const k = key(a); m.set(k, [...(m.get(k) ?? []), a]) }
      return m
    }
    if (sort === 'played') return [{ title: 'Most Played', sub: 'all-time plays', items: [...visible].sort((a, b) => b.plays - a.plays || b.tracks.length - a.tracks.length), chip: (a) => (a.plays ? plural(a.plays, 'play') : '') }]
    if (sort === 'added') {
      return [...group((a) => monthOf(a.added)).entries()].sort((x, y) => (y[1][0].added || '').localeCompare(x[1][0].added || ''))
        .map(([k, v]) => ({ title: k, items: v.sort((a, b) => b.added.localeCompare(a.added)) }))
    }
    if (sort === 'genre') {
      return [...group((a) => a.family || 'Unfiled').entries()].sort((x, y) => y[1].length - x[1].length)
        .map(([k, v]) => ({ title: k, items: v.sort((a, b) => a.genre.localeCompare(b.genre) || compareNames(a.name, b.name)) }))
    }
    if (sort === 'country') {
      return [...group((a) => a.origin || 'Origin unknown').entries()].sort((x, y) => Number(x[0] === 'Origin unknown') - Number(y[0] === 'Origin unknown') || y[1].length - x[1].length)
        .map(([k, v]) => ({ title: k, items: v }))
    }
    if (sort === 'depth') {
      const layer = (a: ArtistCard): string => { const f = fans[a.name]; return f === undefined ? 'Not placed yet' : LAYERS.find(([, min]) => f >= min)![0] }
      const order = (k: string): number => (k === 'Not placed yet' ? 99 : LAYERS.findIndex(([n]) => n === k))
      return [...group(layer).entries()].sort((x, y) => order(x[0]) - order(y[0]))
        .map(([k, v]) => ({ title: k, sub: k === 'Not placed yet' ? 'no listener count yet' : 'by ListenBrainz listeners', items: v.sort((a, b) => (fans[b.name] ?? 0) - (fans[a.name] ?? 0)), chip: (a) => (fans[a.name] !== undefined ? `${fans[a.name].toLocaleString()} listeners` : '') }))
    }
    const m = group((a) => artistSectionLetter(a.name))
    return AZ_LETTERS.filter((L) => m.has(L)).map((L) => ({ id: L, title: L, items: m.get(L)! }))
  }, [sort, visible, fans])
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
    const keyOf = (el: HTMLElement): string => `${sortRef.current}|${sectionsRef.current[Number(el.dataset.secI)]?.title ?? ''}|${el.querySelector(':scope > .ag-grid')?.children.length ?? 0}`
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
  const flashCard = useCallback((name: string, block: ScrollLogicalPosition = 'center') => {
    // Its card may still be a stand-in (Fluidity 4b): draw it and its neighbours first.
    const secs = sectionsRef.current
    for (let sec = 0; sec < secs.length; sec++) {
      const index = secs[sec].items.findIndex((a) => a.name === name)
      if (index >= 0) { makeLive(windowAround(liveRef.current.shapes, { sec, index }), true); break }
    }
    // The artist's place in the list, not its copy in a shelf at the top
    // (Heavy rotation / New in your library) — a follow used to yank the page
    // up to the shelf (2026-10-21, measured: back landed at 694 px from 48,694).
    const sel = `.ag-card[data-artist-name="${CSS.escape(name)}"]`
    const el = (viewRootRef.current?.querySelector(`.ag-sec ${sel}`) ?? viewRootRef.current?.querySelector(sel)) as HTMLElement | null
    if (!el) return
    autoScrollAtRef.current = Date.now()
    pinIntoView(el, block)
    el.classList.add('find-hit')
    window.setTimeout(() => el.classList.remove('find-hit'), 1400)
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
  const hideOrigin = sort === 'country'
  const card = (a: ArtistCard, chip?: string, wide?: boolean): JSX.Element => (
    <ArtistCardView key={a.name} a={a} slug={photos.get(a.name)} chip={chip} wide={wide} hideOrigin={hideOrigin}
      observe={observe} onOpen={openArtist} onPlay={playArtist} onMenu={openArtistMenu} />
  )
  // The shelves + A–Z sections as ONE memoized element tree (2026-10-21): a
  // render for any other reason (a playback tick, the find bar) reuses it, so
  // React skips all ~1,940 cards instead of diffing them.
  const body = useMemo(() => (
    <>
      {shelves && shelves.rotation.length > 0 && (
        <section className="ag-shelf">
          <h2 className="ag-h2">Heavy rotation <small>last 30 days</small></h2>
          <div className="ag-row">{shelves.rotation.map(({ card: a, plays }) => card(a, plural(plays, 'play'), true))}</div>
        </section>
      )}
      {shelves && shelves.fresh.length > 0 && (
        <section className="ag-shelf">
          <h2 className="ag-h2">New in Your Library</h2>
          <div className="ag-row">{shelves.fresh.map((a) => card(a, new Date(`${a.added}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), true))}</div>
        </section>
      )}
      {sections.map((s, si) => (
        <ArtistSection key={s.title} s={s} si={si} flags={live.all ? null : live.flags[si]} photos={photos} hideOrigin={hideOrigin}
          observe={observe} onOpen={openArtist} onPlay={playArtist} onMenu={openArtistMenu} />
      ))}
    </>
    // card() closes over exactly these:
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [shelves, sections, live, photos, hideOrigin, observe, openArtist, playArtist, openArtistMenu])

  return (
    <div className={`artists-view ag${skipOffscreen ? ' ag--skip-offscreen' : ''}`} ref={viewRootRef} onClickCapture={noteActivity} onWheelCapture={noteActivity} onKeyDownCapture={noteActivity}>
      <div className="ag-head">
        <h1 className="ag-title">Artists<span>{plural(visible.length, 'artist')}</span></h1>
        <div className="artists-toolbar ag-tools">
          <div className="list-filter">
            <span className="list-filter-icon" aria-hidden="true">⌕</span>
            <input className="list-filter-input" type="text" placeholder="Filter by artist, genre or country" value={listFilter}
              onChange={(e) => setListFilter(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setListFilter('') }} spellCheck={false} aria-label="Filter artists" />
            {listFilter && <button className="list-filter-clear" onClick={() => setListFilter('')} aria-label="Clear filter" title="Clear">×</button>}
          </div>
          <button className="artists-group-btn" onClick={() => setGroupingOpen(true)}>Group Artists</button>
        </div>
      </div>
      <div className="ag-sorts" role="tablist" aria-label="Sort artists">
        {SORTS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={sort === id} className={`ag-sort${sort === id ? ' ag-sort--on' : ''}`}
            onClick={() => { setSort(id); viewRootRef.current?.scrollTo({ top: 0 }) }}>{label}</button>
        ))}
      </div>
      <ScrollTopButton targetRef={viewRootRef} />
      {find.open && (
        <FindBar query={find.query} onQuery={find.setQuery} current={find.cursor} total={findMatches.length}
          onNext={() => stepFind(1)} onPrev={() => stepFind(-1)} onClose={find.close} placeholder="Find artist…" />
      )}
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
      {/* Top of the page in every sort; hidden only while a filter narrows it. */}
      {!q && (
        <FavoriteArtistsRow artists={favCandidates} onOpenArtist={(name) => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: name })} />
      )}
      {body}
      {groupingOpen && <ArtistGroupingModal onClose={() => setGroupingOpen(false)} />}
      {ctxMenu && (
        <ContextMenu x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)}
          items={artistMenuEntries({ name: ctxMenu.a.name, tracks: ctxMenu.a.tracks, playlists: lib.playlists, playTrack, libDispatch, pbDispatch })} />
      )}
    </div>
  )
}
