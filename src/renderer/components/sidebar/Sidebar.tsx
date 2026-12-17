import { Fragment, useState, useEffect, useCallback, useRef, useSyncExternalStore, useMemo } from 'react'
import { holdsEverything } from '../../../common/ipod-everything'
import { SMART_PLAYLIST_NAMES } from '../../utils/playlistMenu'
import { BEST_OF_YEAR_NAME } from '../../utils/smartPlaylists'
import { smartPlaylistCover } from '../../utils/playlistCovers'
import { useIpodPlaylistCover } from '../../utils/ipodCovers'
import { usePeriodPlaylistCover } from '../../utils/periodCovers'
import { IpodColorPicker } from '../IpodColorPicker'
import { chooseIpodPhoto, backToIpodDrawing, useHasIpodPhoto } from '../../ipodPhotoCovers'
import { photoKeyForPlaylist } from '../../../common/ipod-photo-covers'
import { parseIpodListPlaylistId } from '../../../common/ipod-list-doc'
import { entryColor } from '../../ipodLists'
import { useLibrary } from '../../context/LibraryContext'
import { subscribeQueue, getQueue } from '../../views/DownloadStore/downloadQueue'
import { downloadsPanelRows, panelSummary, downloadsDoor } from '../../../common/downloads-panel-model'
import { toggleDownloadsPanel, subscribeDownloadsPanelOpen, getDownloadsPanelOpen } from '../DownloadsPanel'
import { deviceFixtureRequested } from '../../syncTimeline'
import { usePlayback } from '../../context/PlaybackContext'
import { useAudio } from '../../hooks/useAudio'
import SidebarSection from './SidebarSection'
import SidebarItem from './SidebarItem'
import AlbumArtPanel from './AlbumArtPanel'
import ContextMenu from '../ContextMenu'
import ConfirmDialog from '../ConfirmDialog'
import type { ViewName, SmartPlaylistId, Track, Playlist } from '../../types'
import { isJustificationPlaylist, sortJustifications } from '../../utils/justification'
import { useReleaseMonths } from '../../releaseMonths'
import { useIpodLists, useIpodListsRole } from '../../ipodLists'
import { useIpodRegistry } from '../../ipodRegistry'
import { useTop1000List } from '../../top1000List'
import { useTop1000Name, renameTop1000 } from '../../top1000Name'
import { renameIpodList } from '../../ipodLists'
import ListRenameField from '../ListRenameField'
import { ipodSidebarRows, isIpodPlaylistId, TOP_1000_PLAYLIST_ID } from '../../../common/sidebar-ipods'
import { SIDEBAR_ORDER_KEY, DEFAULT_SECTION_ORDER, YEAR_PREFIX, parseSavedOrder, orderSections, moveSection, nudgeSection } from '../../../common/sidebar-order'
import { monthPlaylistId, monthPlaylistName, yearsOf } from '../../../common/release-months'
import { setNotice } from '../../activity'
import { setMixtapeId, getMixtapeId, getMixtapes, subscribeMixtapes, refreshMixtapes } from '../../mixtapes'
import { getAiMixtapes, subscribeAiMixtapes, ensureAiMixtapesLoaded, removeKeptAiTape } from '../../aiMixtapes'
import { keptAiTapes, type AiMixtape } from '../../../common/ai-mixtapes'
import { CD_PRESENCE_START, stepCdPresence } from '../../../common/auto-nav'
import { useNameTicker } from '../playback/lcdTicker'
import { quizDoorShown } from '../../../common/top1000-doc'
import { autoNavBlocked } from '../../utils/autoNavGuard'
import NewMixtapeSheet from '../NewMixtapeSheet'
import IpodPlaylistQuestion from '../IpodPlaylistQuestion'
import { getOpenIpodPlaylistKey, subscribeOpenIpodPlaylist, rememberIpod, useIpodPlaylists } from '../../ipodPlaylists'
import { ipodDeviceOf, ipodWords } from '../../../common/ipod-menu'
import { publishIpods, type KnownIpodRow } from '../../ipodMenu'
import { STORE_ROWS } from '../../../common/shop-names'
import { shuffle as shuffled } from '../../../common/shuffle'

const NO_IPOD_IDS: number[] = []

const LIBRARY_ICONS: Record<string, JSX.Element> = {
  home: <HomeIcon />,
  // Made for You (V7, 2026-11-24): a four-point sparkle, 14×14 in the row's 14px icon box.
  'made-for-you': (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.8 9.4 6.6 14.2 8 9.4 9.4 8 14.2 6.6 9.4 1.8 8 6.6 6.6z" />
    </svg>
  ),
  songs: <SongsIcon />,
  artists: <ArtistsIcon />,
  albums: <AlbumsIcon />,
  concerts: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="2" width="10" height="12" rx="1" />
      <path d="M8 4.4l0.85 1.75 1.95 0.28-1.4 1.37 0.33 1.93L8 8.79l-1.73 0.91 0.33-1.93-1.4-1.37 1.95-0.28z" />
    </svg>
  ),
  // JakeTunes Radio: a radio with its antenna, 14×14 in the row's 14px icon box.
  radio: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5.5 11.5 2" />
      <rect x="1.8" y="5.5" width="12.4" height="8.5" rx="1.4" />
      <circle cx="10.6" cy="9.75" r="2.1" />
      <path d="M4 8.3h3M4 10.1h3M4 11.9h3" />
    </svg>
  ),
  genres: <GenresIcon />,
  samples: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 11.5a5.2 5.2 0 1 1 7.5-7.2" />
      <circle cx="9.5" cy="9.5" r="5.2" />
      <circle cx="9.5" cy="9.5" r="1.6" />
    </svg>
  ),
  // The iPod menu (2026-12-13): an iPod, its screen and its wheel.
  'ipod-menu': (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      <rect x="3.5" y="1.5" width="9" height="13" rx="1.6" />
      <rect x="5" y="3" width="6" height="4.2" rx="0.5" />
      <circle cx="8" cy="10.6" r="2" />
    </svg>
  ),
  // Top 1000 Quiz: two bars facing off (this or that).
  top1000: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="4" height="8" rx="0.8" />
      <rect x="10" y="2" width="4" height="12" rx="0.8" />
      <path d="M8 4v8" strokeDasharray="1.2 1.6" />
    </svg>
  ),
  // STORE (2026-12-13): Qobuz, a black record; Bandcamp, its blue slant.
  qobuz: (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="#111" />
      <circle cx="8" cy="8" r="2.2" fill="#fff" />
      <circle cx="8" cy="8" r="0.8" fill="#111" />
    </svg>
  ),
  bandcamp: (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.2 3.5h9.3l-4.7 9H0.5z" fill="#1da0c3" />
    </svg>
  ),
}

const libraryItems: { label: string; view: ViewName; highlight?: string }[] = [
  // 4.4.19: Home/Dashboard. Surfaces Recently Added + Top Artists,
  // future ships add Listening Stats / Picks / Music News / Bandsintown.
  { label: 'Home', view: 'home' },
  // V7 (2026-11-24): what left the Home lives here — island albums, Now
  // digging, today's tapes, Rediscover, the Music Man's line, Year in Review
  // (common/home-layout.ts MOVED_OFF_HOME).
  { label: 'Made for You', view: 'made-for-you' },
  { label: 'Songs', view: 'songs' },
  { label: 'Artists', view: 'artists' },
  { label: 'Albums', view: 'albums' },
  { label: 'Full Sets', view: 'concerts' },
  // Radio (2026-12-13, Jake: "jaketunes radio enters jaketunes under full sets in side bar";
  // then "'jaketunes radio' should just say 'Radio'").
  { label: 'Radio', view: 'radio' },
  // The iPod menu (2026-12-13, common/ipod-menu.ts): every iPod's page. The Top 1000 is drawn right after it.
  { label: 'iPod', view: 'ipod-menu' },
  { label: 'Genres', view: 'genres' },
  { label: 'Samples', view: 'samples' },
  { label: 'Top 1000 Quiz', view: 'top1000' },
  // Backlog 2026-06-06: "Listen to the List" + "New for You" merged into one
  // teal "Discovery" entry (two-tab toggle inside). Teal is distinct from the
  // Music Man's #FC5501 below, which used to clash with New for You's orange.
  // 2026-08-07 rebrand: Discovery became the Record Shop; on 2026-12-13 the
  // Record Shop gave way to Qobuz and Bandcamp under STORE.
  { label: 'The Music Man', view: 'musicman', highlight: '#FC5501' },
]

// 4.4.0: split into two sections so the WJLR Picks panel stands out as
// the featured/curated content, separate from the standard system smart
// playlists. Picks render with a distinct background tint, slightly
// taller rows, and bolder labels — see styles/sidebar.css.

const smartPlaylists: { label: string; id: SmartPlaylistId }[] = [
  // homemini's weekly playlist (2026-10-20). Sidebar only — not in
  // BUILTIN_SMART_PLAYLISTS, so it never goes to the iPod.
  { label: 'Listen More Weekly', id: 'listen-more-weekly' },
  // On Repeat (2026-10-28): homemini's ON REPEAT row, 30 deep — the Home
  // row's "See All". Sidebar only, like Listen More Weekly: never to the iPod.
  // ⚠️ TWIN: JakeTunesMobile ios PlaylistGroups.smartOrder (same order).
  { label: 'On Repeat', id: 'on-repeat' },
  { label: BEST_OF_YEAR_NAME, id: 'best-of-year' },
  { label: 'Recently Added', id: 'recently-added' },
  { label: 'Recently Played', id: 'recently-played' },
  { label: 'Top 25 Most Played', id: 'top-25' },
  // Top 1000 (homemini's quiz ranking) moved to the iPODS section on 2026-11-07:
  // it is the Original iPod's list. Since 2026-12-13 it is its own LIBRARY row,
  // after "iPod", whose menu has every other iPod's list.
  { label: 'Starred', id: 'top-rated' },
  // Where a song came from (2026-11-01): TikTok / Savant (Bandcamp retired 2026-12-13: iBandcamp is that list), newest
  // import first (src/common/source-playlists.ts). Sidebar only — never to
  // the iPod. ⚠️ TWIN: JakeTunesMobile ios PlaylistGroups.smartOrder (same order).
  { label: 'TikTok', id: 'tiktok' },
  { label: 'Savant', id: 'savant' },
]

// iPod playlists with these names duplicate the built-in smart playlists — hide them.
// Moved to utils/playlistMenu so the "Add to Playlist" submenu offers exactly the
// playlists this section shows. Two copies would eventually disagree, and the menu
// would list a playlist the sidebar doesn't.
// (SMART_PLAYLIST_NAMES is imported above.)

// iTunes 8 sidebar icons stayed COLORED (the monochrome conversion didn't
// happen until iTunes 10). Each icon takes a category-tied color:
// blue music notation, purple gear/playlist, green genre grid, etc.
const ICON_BLUE   = '#4a7fbf'   // Songs / Albums (Music)
const ICON_PURPLE = '#a557a6'   // Artists (person silhouette)
const ICON_GREEN  = '#5b9b54'   // Genres (category grid)
const ICON_PLAYLIST_PURPLE = '#7351a3'   // Playlist + Smart Playlist gear
// 4.4.47: the brand orange, sampled from the app logo (#FC5501). Used
// for the Home icon and the Music Man sidebar entry's icon + highlight.
const ICON_HOME_ORANGE = '#FC5501'  // Home — warm color, distinct from the cooler library icons.
// Backlog 2026-06-06: Discovery's cool teal — deliberately unlike Music Man's #FC5501.
const ICON_DISCOVERY_TEAL = '#1f7a8c'

function HomeIcon() {
  // Simple gable-roof house silhouette — instantly readable at 12 px,
  // doesn't fight the existing library icon set.
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill={ICON_HOME_ORANGE}>
      <path d="M6 1.2 1 5.4V10.5a.6.6 0 0 0 .6.6h2.6V7.6h3.6V11.1h2.6a.6.6 0 0 0 .6-.6V5.4Z" />
    </svg>
  )
}

function SongsIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill={ICON_BLUE}>
      <path d="M10 1.5v7a1.75 1.75 0 11-1.2-1.6V3L5 4v5.5a1.75 1.75 0 11-1.2-1.6V2.5L10 1.5z" />
    </svg>
  )
}

function ArtistsIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill={ICON_PURPLE}>
      <circle cx="6" cy="4" r="2.2" />
      <path d="M2 10.5c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5" />
    </svg>
  )
}

function AlbumsIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill={ICON_BLUE}>
      <circle cx="6" cy="6" r="5" fill="none" stroke={ICON_BLUE} strokeWidth="1.2" />
      <circle cx="6" cy="6" r="2" fill="none" stroke={ICON_BLUE} strokeWidth="1" />
      <circle cx="6" cy="6" r="0.8" />
    </svg>
  )
}

function GenresIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke={ICON_GREEN} strokeWidth="1.2">
      <rect x="1" y="1" width="4.5" height="4.5" rx="0.8" />
      <rect x="6.5" y="1" width="4.5" height="4.5" rx="0.8" />
      <rect x="1" y="6.5" width="4.5" height="4.5" rx="0.8" />
      <rect x="6.5" y="6.5" width="4.5" height="4.5" rx="0.8" />
    </svg>
  )
}

function DiscoveryIcon() {
  // Compass — "Discovery". Teal needle (NE filled pointer / SW faded tail)
  // reads cool, distinct from the Music Man's warm orange sparkle.
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke={ICON_DISCOVERY_TEAL} strokeWidth="1.2">
      <circle cx="7" cy="7" r="5.6" />
      <path d="M7 7L10 4L8.1 7.8Z" fill={ICON_DISCOVERY_TEAL} stroke="none" />
      <path d="M7 7L4 10L5.9 6.2Z" fill={ICON_DISCOVERY_TEAL} stroke="none" opacity="0.4" />
    </svg>
  )
}

function PlaylistIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke={ICON_PLAYLIST_PURPLE} strokeWidth="1.2">
      <path d="M1 3h8M1 6h8M1 9h5" strokeLinecap="round" />
    </svg>
  )
}

function CassetteIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <circle cx="8" cy="12" r="2.2" />
      <circle cx="16" cy="12" r="2.2" />
      <path d="M10.2 12h3.6" />
    </svg>
  )
}

/** A smart playlist's icon: its own cover when it has one (Listen More Weekly,
 *  Best of <year> — Jake: "needs its own distinct logo"), else the gear list. */
function SmartIcon({ id, planned = false }: { id: SmartPlaylistId; planned?: boolean }) {
  // Top 1000 and every iPod list wear their own iPod (2026-11-09, utils/ipodCovers.ts).
  const ipodCover = useIpodPlaylistCover(id)
  // A month and the year wear the cover homemini drew (2026-11-13, utils/periodCovers.ts).
  const periodCover = usePeriodPlaylistCover(id)
  const cover = ipodCover ?? periodCover ?? smartPlaylistCover(id)
  return cover
    ? <img src={cover} alt="" className={`sidebar-cover-icon${planned ? ' sidebar-cover-icon--planned' : ''}`} draggable={false} />
    : <SmartPlaylistIcon />
}

function SmartPlaylistIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      {/* Playlist lines */}
      <path d="M1 2.5h5M1 5h4" stroke={ICON_PLAYLIST_PURPLE} strokeWidth="1.2" strokeLinecap="round" />
      {/* Gear */}
      <g transform="translate(8,8)">
        <circle cx="0" cy="0" r="1.2" stroke={ICON_PLAYLIST_PURPLE} strokeWidth="0.7" fill="none" />
        <path d="M0-2.8v1M0 1.8v1M-2.8 0h1M1.8 0h1M-2-2 l.7.7M1.3 1.3 l.7.7M2-2 l-.7.7M-1.3 1.3 l-.7.7"
              stroke={ICON_PLAYLIST_PURPLE} strokeWidth="0.7" strokeLinecap="round" />
      </g>
    </svg>
  )
}


// Larry picks gets a vinyl too — same shape so the picks pair reads as a
// pair, but in a teal/blue tone to differentiate him from MM's orange.

// DJ Hands picks — vinyl in deep purple, the third color in the picks
// trio. Beats / electronic / hip-hop tone.

function EjectIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="#555">
      <path d="M5 1L1 6h8zM1 8h8v1.5H1z" />
    </svg>
  )
}

function IpodIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#555" strokeWidth="1">
      <rect x="2" y="1" width="8" height="10" rx="1" />
      <rect x="3" y="2" width="6" height="4" rx="0.5" fill="#555" opacity="0.2" />
      <circle cx="6" cy="8.5" r="1.5" />
    </svg>
  )
}

function CdIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <circle cx="6" cy="6" r="5" fill="none" stroke="#555" strokeWidth="1" />
      <circle cx="6" cy="6" r="2" fill="none" stroke="#555" strokeWidth="0.7" />
      <circle cx="6" cy="6" r="0.6" fill="#555" />
    </svg>
  )
}

/** Keeps one iPod's own playlists read (focus, every 5 minutes, the library poll; ipodPlaylists.ts)
 *  for "Add to iPod Playlist" and its page. Draws nothing. */
function IpodWatch({ device, ipodName }: { device: string; ipodName: string }): null {
  useIpodPlaylists(device, ipodName)
  return null
}

/** The sidebar's one-line names: every row's label but a wrapping one's. */
export const SIDEBAR_NAME_LINES = '.sidebar-item:not(.sidebar-item--wrap) > .sidebar-item-label'
const SIDEBAR_TICKER = { fadeOnChange: false, still: 'wrap', refitOnClass: true } as const

export default function Sidebar() {
  const { state, dispatch } = useLibrary()
  const { state: pb, dispatch: pbDispatch } = usePlayback()
  const { playTrack } = useAudio()
  const [ipodMounted, setIpodMounted] = useState(false)
  const [ipodName, setIpodName] = useState('iPod')
  const [cdMounted, setCdMounted] = useState(false)
  const [cdName, setCdName] = useState('Audio CD')
  // Read by the drive poll below (an effect with no deps) to skip a
  // redundant SET_VIEW when the CD Import page is already showing.
  const currentViewRef = useRef(state.currentView)
  currentViewRef.current = state.currentView
  const [plCtxMenu, setPlCtxMenu] = useState<{ x: number; y: number; playlistId: string; playlistName: string; kind: 'user' | 'smart' } | null>(null)
  // "iPod color…" (2026-11-09) from an iPod list's row.
  const [ipodColorAt, setIpodColorAt] = useState<{ x: number; y: number; deviceId: string } | null>(null)
  // "Use a photo…" / "Use the drawing" (2026-11-09) from the Top 1000's or an iPod list's row.
  const ctxHasPhoto = useHasIpodPhoto(plCtxMenu?.playlistId)
  // This year's releases by month (2026-10-24): a section per year, a smart playlist per month.
  const releaseMonths = useReleaseMonths()
  // iPODS (2026-11-07, Jake: "the ipod pool for each ipod is in the playlists area...they should
  // have their own section"). One row per iPod this Mac has met: the Original opens its Top 1000,
  // every other iPod opens its list on homemini (src/renderer/ipodLists.ts) — what each one's Sync
  // button puts on it (PR #372). common/sidebar-ipods.ts builds the rows. Since 2026-12-13 the
  // section is one "iPod" row opening the iPod menu (views/IpodMenuView.tsx), and the Top 1000
  // its own row after it (common/ipod-menu.ts).
  // One place (2026-11-09): every list homemini keeps, on every Mac, and nowhere else in the
  // sidebar. On a replica (homemini's, workmini's app) they are plain playlists; only the hub
  // (the MacBook, which syncs iPods) shows the registry's dots and "planned".
  const ipodLists = useIpodLists()
  const ipodListsRole = useIpodListsRole()
  const ipodRegistry = useIpodRegistry()
  const top1000Ids = useTop1000List()
  const top1000Name = useTop1000Name()
  // Rename… on an iPODS row (2026-11-09, Jake: "allow me to rename the ipod playlists too!! if i
  // want"): the row being renamed (its playlist id), drawn as an inline box (components/ListRenameField.tsx).
  const [renamingIpodRow, setRenamingIpodRow] = useState<string | null>(null)
  const libraryIds = useMemo(() => new Set(state.tracks.map((t) => t.id)), [state.tracks])
  // Pinned playlists (2026-08-07, Jake: "pin 3 and only 3 playlists to the
  // very tippy top above defaults....i can absolutely pin a default").
  // Raw ids — user playlists ('pl-…'/'mm-…') and smart ids never collide.
  // 2026-08-28: pins moved OUT of per-machine ui-state into the synced
  // playlist-pins.json sidecar ("same pins" across machines — the workmini
  // harvest exchanges it, newest save wins). load-playlist-pins migrates a
  // machine's old ui-state pins on first read, so nothing is lost.
  // The quiz door (2026-11-03, Jake: "the quiz should only be an option to me when theres a genuine
  // tie between songs"): homemini counts the open ties; the row shows only while there is one
  // (common/top1000-doc.ts quizDoorShown). Read on launch, every 10 minutes, on focus, and on the way
  // in and out of the quiz, so the row goes once he has settled the last tie.
  const onQuiz = state.currentView === 'top1000'
  const [quizTies, setQuizTies] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const read = () => {
      void window.electronAPI.top1000Ties?.()
        .then((r) => { if (live && r?.ok) setQuizTies(r.value) })
        .catch(() => {})
    }
    read()
    const every = window.setInterval(read, 10 * 60_000)
    window.addEventListener('focus', read)
    return () => { live = false; window.clearInterval(every); window.removeEventListener('focus', read) }
  }, [onQuiz])

  const [pinned, setPinned] = useState<string[]>([])
  const ipodRows = useMemo(() => ipodSidebarRows({
    role: ipodListsRole === 'hub' ? 'hub' : 'replica',
    devices: ipodRegistry,
    lists: ipodLists,
    top1000Ids,
    inLibrary: (id) => libraryIds.has(id),
    pinned,
    top1000Name,
  }), [ipodListsRole, ipodRegistry, ipodLists, top1000Ids, libraryIds, pinned, top1000Name])
  // Which iPods there are (2026-12-13): the iPod menu, each iPod's page and "Add to iPod
  // Playlist" read them (ipodMenu.ts, ipodPlaylists.ts knownIpod). The sidebar is always
  // mounted, so it says, and keeps each iPod's playlists read (IpodWatch below).
  const knownIpods = useMemo((): KnownIpodRow[] => ipodRows.map((r) => {
    const device = ipodDeviceOf(r)
    const w = ipodWords(r, ipodRegistry.find((d) => d.id === device)?.name)
    return {
      device,
      playlistId: r.playlistId,
      name: r.name,
      detail: r.detail,
      count: r.count,
      planned: r.planned,
      ipodName: w.ipodName,
      setName: w.setName,
      ipodIds: device === 'top1000' ? (top1000Ids ?? NO_IPOD_IDS) : (ipodLists.find((l) => l.id === device)?.ids ?? NO_IPOD_IDS),
      everything: holdsEverything(ipodLists.find((l) => l.id === device) ?? {}),
    }
  }), [ipodRows, ipodRegistry, top1000Ids, ipodLists])
  useEffect(() => {
    publishIpods(knownIpods)
    for (const k of knownIpods) rememberIpod({ device: k.device, ipodName: k.ipodName, setName: k.setName, ipodIds: k.ipodIds, defaultNames: null })
  }, [knownIpods])
  // A playlist on one iPod is showing ('ipod-playlist'): which iPod's.
  const openIpodKey = useSyncExternalStore(subscribeOpenIpodPlaylist, getOpenIpodPlaylistKey)
  const onIpodPlaylistOf = (device: string): boolean => state.currentView === 'ipod-playlist' && (openIpodKey ?? '').startsWith(`${device}/`)
  // The iPod row is lit on the menu, on any iPod's page but the Top 1000's, and on their playlists.
  const ipodMenuLit = state.currentView === 'ipod-menu'
    || (state.currentView === 'smart-playlist' && parseIpodListPlaylistId(state.activeSmartPlaylist) !== null)
    || (state.currentView === 'ipod-playlist' && !!openIpodKey && !onIpodPlaylistOf('top1000'))
  // A pin on an iPod list moves it up in the iPod menu; it is never drawn under PLAYLISTS
  // (isIpodPlaylistId). Jake: "why are there 2 places".
  useEffect(() => {
    void window.electronAPI.loadPlaylistPins().then((r) => {
      if (r?.ok && r.pins) setPinned(r.pins.pinnedPlaylists.slice(0, 3))
    })
  }, [])
  const persistPins = useCallback(async (next: string[]) => {
    setPinned(next)
    await window.electronAPI.savePlaylistPins(next)
  }, [])
  const togglePin = useCallback((id: string) => {
    setPlCtxMenu(null)
    if (pinned.includes(id)) { void persistPins(pinned.filter(p => p !== id)); return }
    if (pinned.length >= 3) {
      setNotice('3 pins max — unpin one first', { kind: 'error', durationMs: 4000 })
      return
    }
    void persistPins([...pinned, id])
  }, [pinned, persistPins])
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; name: string } | null>(null)
  const [creatingPlaylist, setCreatingPlaylist] = useState(false)
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null)
  const newPlaylistRef = useRef<HTMLInputElement>(null)
  const renameRef = useRef<HTMLInputElement>(null)
  const mixtapes = useSyncExternalStore(subscribeMixtapes, getMixtapes)
  const activeMixtapeId = useSyncExternalStore(subscribeMixtapes, getMixtapeId)
  const [showBlankTape, setShowBlankTape] = useState(false)
  // 2026-10-22 — the shelf also carries homemini's daily tapes kept on this
  // Mac or the phone (the phone shelf's KEPT FROM THE DAILIES band, after
  // the tapes dubbed here — the phone's band order).
  const aiTapes = useSyncExternalStore(subscribeAiMixtapes, getAiMixtapes)
  const keptTapes = keptAiTapes(aiTapes)
  // Right-click on a shelf tape — the phone shelf's long-press menu.
  const [tapeCtxMenu, setTapeCtxMenu] = useState<{ x: number; y: number; own?: { id: string; title: string }; kept?: AiMixtape } | null>(null)
  const [tapeDeleteConfirm, setTapeDeleteConfirm] = useState<{ id: string; title: string } | null>(null)

  useEffect(() => { void refreshMixtapes() }, [])
  useEffect(() => { ensureAiMixtapesLoaded() }, [])
  // Placement audit 9/2 — "Download" carries a live count of jobs in flight
  // (downloading + queued), so downloads are visible
  // from anywhere without opening the page. `getQueue` returns the same array
  // reference until the queue changes, which is what useSyncExternalStore wants.
  const downloadQueue = useSyncExternalStore(subscribeQueue, getQueue)
  // Step 5 slice 3 — the row carries a persistent door to the Downloads
  // panel; the count inside it reads in-flight while jobs move, "N done"
  // once they settle, and is hidden when the queue is empty.
  const downloadsDoorNow = downloadsDoor(panelSummary(downloadsPanelRows(downloadQueue, Date.now())))
  const downloadsPanelOpen = useSyncExternalStore(subscribeDownloadsPanelOpen, getDownloadsPanelOpen)
  // Section order (2026-11-07, Jake: "i want to be able to have the side bar categories
  // customizeable as to where i place them, click and drag and drop"). Per machine, in
  // ui-state.json; main merges the one key into what's on disk. common/sidebar-order.ts has the rules.
  const [savedOrder, setSavedOrder] = useState<string[]>([])
  useEffect(() => {
    void window.electronAPI.loadUiState()
      .then((r) => { if (r?.ok && r.state) setSavedOrder(parseSavedOrder(r.state[SIDEBAR_ORDER_KEY])) })
      .catch(() => {})
  }, [])
  const persistOrder = useCallback((next: string[]) => {
    setSavedOrder(next)
    void window.electronAPI.saveUiState({ [SIDEBAR_ORDER_KEY]: next })
  }, [])
  const [sectionCtxMenu, setSectionCtxMenu] = useState<{ x: number; y: number; key: string } | null>(null)
  const [justificationOpen, setJustificationOpen] = useState(true)

  useEffect(() => {
    if (creatingPlaylist) {
      const t = setTimeout(() => newPlaylistRef.current?.select(), 0)
      return () => clearTimeout(t)
    }
  }, [creatingPlaylist])

  useEffect(() => {
    if (editingPlaylistId) {
      const t = setTimeout(() => renameRef.current?.select(), 0)
      return () => clearTimeout(t)
    }
  }, [editingPlaylistId])

  const handleNewPlaylist = useCallback(() => {
    setCreatingPlaylist(true)
  }, [])

  // File → New Playlist (⌘N) arrives here via App's menu-action bridge.
  useEffect(() => {
    const handler = () => handleNewPlaylist()
    window.addEventListener('jaketunes-new-playlist', handler)
    return () => window.removeEventListener('jaketunes-new-playlist', handler)
  }, [handleNewPlaylist])

  // ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/PlaylistsView.swift
  // createPlaylist (the New Playlist row) — an empty phone playlist this Mac
  // adopts from mobile-playlists.json (main/phone-playlist-edits.ts).
  const handleNewPlaylistSubmit = useCallback((name: string) => {
    setCreatingPlaylist(false)
    if (!name.trim()) return
    const playlist = { id: `pl-${Date.now()}`, name: name.trim(), trackIds: [] as number[] }
    dispatch({ type: 'ADD_PLAYLIST', playlist })
    dispatch({ type: 'VIEW_PLAYLIST', id: playlist.id })
  }, [dispatch])

  // Double-click a playlist row / right-click Play or Shuffle: play the
  // playlist's songs in its own (stored) order from the top, or shuffled.
  // Same playTrack call as PlaylistView's Play All. Rule-driven smart
  // playlists compute their songs inside SmartPlaylistView, so this is
  // for playlists that carry trackIds.
  const playPlaylist = useCallback((playlistId: string, shuffle = false) => {
    const pl = state.playlists.find(p => p.id === playlistId)
    if (!pl) return
    const byId = new Map(state.tracks.map(t => [t.id, t]))
    const list = pl.trackIds.map(id => byId.get(id)).filter((t): t is Track => t !== undefined)
    const q = shuffle ? shuffled(list) : list
    if (q.length) playTrack(q[0], q, 0, undefined, true)
  }, [state.playlists, state.tracks, playTrack])

  const handlePlaylistContextMenu = useCallback((e: React.MouseEvent, id: string, name: string, kind: 'user' | 'smart' = 'user') => {
    e.preventDefault()
    e.stopPropagation()
    setPlCtxMenu({ x: e.clientX, y: e.clientY, playlistId: id, playlistName: name, kind })
  }, [])

  // One row of a hand-made playlist (rename inline, drop, drag, context menu) — the PLAYLISTS
  // section and its Justification subgroup draw the same row.
  const userPlaylistRow = (pl: Playlist) => (
    editingPlaylistId === pl.id ? (
      <div key={pl.id} className="sidebar-item" style={{ paddingLeft: 22 }}>
        <span className="sidebar-item-icon"><PlaylistIcon /></span>
        <input
          ref={renameRef}
          className="sidebar-inline-input"
          defaultValue={pl.name}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleRenameSubmit(pl.id, e.currentTarget.value)
            if (e.key === 'Escape') setEditingPlaylistId(null)
          }}
          onBlur={(e) => handleRenameSubmit(pl.id, e.currentTarget.value)}
        />
      </div>
    ) : (
      <div key={pl.id} onContextMenu={(e) => handlePlaylistContextMenu(e, pl.id, pl.name)}>
        <SidebarItem
          label={pl.name}
          icon={<PlaylistIcon />}
          selected={state.currentView === 'playlist' && state.activePlaylistId === pl.id}
          onClick={() => dispatch({ type: 'VIEW_PLAYLIST', id: pl.id })}
          onDoubleClick={() => playPlaylist(pl.id)}
          droppable
          onDrop={(trackIds) => dispatch({ type: 'ADD_TRACKS_TO_PLAYLIST', playlistId: pl.id, trackIds })}
          dragTrackIds={pl.trackIds}
        />
      </div>
    )
  )
  // JUSTIFICATION (Jake, 2026-10-24): his "I would never have found this on Spotify" playlists,
  // still regular playlists, grouped in numeral order (a subgroup of PLAYLISTS since 2026-11-07). A pin moves one up.
  const justifications = sortJustifications(state.playlists.filter(pl => isJustificationPlaylist(pl.name) && !pinned.includes(pl.id)))

  // The inline box for an iPODS row being renamed. A name never matches another list's (the Top
  // 1000's included). On the hub a list an iPod carries says once that the iPod keeps its own name.
  const ipodRenameField = (playlistId: string) => {
    const deviceId = parseIpodListPlaylistId(playlistId)
    const entry = deviceId ? ipodLists.find((l) => l.id === deviceId) : null
    const isTop = playlistId === TOP_1000_PLAYLIST_ID
    if (!isTop && !entry) return null
    const hub = ipodListsRole === 'hub'
    const carried = hub && (isTop || entry?.registered === true)
    return (
      <ListRenameField
        variant="sidebar"
        initial={isTop ? top1000Name : entry!.name}
        others={isTop ? ipodLists.map((l) => l.name) : [...ipodLists.filter((l) => l.id !== deviceId).map((l) => l.name), top1000Name]}
        hint={carried ? 'Renames the playlist. The iPod keeps its own name.' : null}
        onSave={async (name) => {
          const r = isTop ? await renameTop1000(name) : await renameIpodList(deviceId!, name)
          if (r.ok && r.homemini === 'later') setNotice(`Renamed to ${r.name}.`, { kind: 'info', durationMs: 5000 })
          return r.ok ? { ok: true } : r
        }}
        onDone={() => setRenamingIpodRow(null)}
      />
    )
  }

  const handleRenamePlaylist = useCallback(() => {
    if (!plCtxMenu) return
    setEditingPlaylistId(plCtxMenu.playlistId)
    setPlCtxMenu(null)
  }, [plCtxMenu])

  // ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/PlaylistsView.swift
  // PlaylistsView.commitRename (a row's long-press "Rename…").
  const handleRenameSubmit = useCallback((id: string, name: string) => {
    setEditingPlaylistId(null)
    if (!name.trim()) return
    dispatch({ type: 'RENAME_PLAYLIST', id, name: name.trim() })
  }, [dispatch])

  const handleDeletePlaylist = useCallback(() => {
    if (!plCtxMenu) return
    setDeleteConfirm({ id: plCtxMenu.playlistId, name: plCtxMenu.playlistName })
    setPlCtxMenu(null)
  }, [plCtxMenu])

  useEffect(() => {
    // Counts consecutive polls where the iPod check came back "not
    // mounted". We only flip ipodMounted -> false after two in a row
    // so a transient stat() miss during heavy CD activity doesn't
    // kick the user off the Device page (which reads as "the iPod
    // auto-ejected").
    let ipodMissStreak = 0
    let prevMounted = false
    // New audio CD → CD Import page (2026-10-17), the way iTunes did. Only a
    // disc that APPEARS counts (one in the drive at launch is the baseline),
    // a one-poll flicker mid-rip is not a new disc, and the page never moves
    // during an iPod sync, a rip, or with a modal open (common/auto-nav.ts).
    let cdPresence = CD_PRESENCE_START
    const check = () => {
      window.electronAPI.checkIpodMounted().then(r => {
        if (r.mounted) {
          ipodMissStreak = 0
          setIpodMounted(true)
          if (!prevMounted) {
            // 4.0: notify app-level listeners (e.g. auto-sync-on-connect).
            // Dispatched only on the false→true transition so a user who
            // ejects + replugs gets exactly one event per session.
            window.dispatchEvent(new Event('jaketunes-ipod-mounted'))
          }
          prevMounted = true
          if (r.name) setIpodName(r.name)
        } else {
          ipodMissStreak += 1
          if (ipodMissStreak >= 2) {
            setIpodMounted(false)
            // 4.5: dispatch eject event on the true→false transition
            // so App-level listeners (sync-pill cleanup) can react.
            // Pre-fix only the explicit Eject button fired this event;
            // a physical unplug left stale sync banners in the pill.
            if (prevMounted) {
              window.dispatchEvent(new Event('jaketunes-ipod-ejected'))
            }
            prevMounted = false
          }
        }
      }).catch(() => {
        // Treat IPC error same as a miss, with the same debouncing.
        ipodMissStreak += 1
        if (ipodMissStreak >= 2) {
          setIpodMounted(false)
          if (prevMounted) {
            window.dispatchEvent(new Event('jaketunes-ipod-ejected'))
          }
          prevMounted = false
        }
      })
      window.electronAPI.checkCdDrive().then(r => {
        setCdMounted(r.hasCd)
        if (r.volumeName) setCdName(r.volumeName)
        const step = stepCdPresence(cdPresence, r.hasCd)
        cdPresence = step.next
        if (step.newDisc && currentViewRef.current !== 'cd-import' && !autoNavBlocked()) {
          dispatch({ type: 'SET_VIEW', view: 'cd-import' })
        }
      }).catch(() => {})
    }
    check()
    // 4.5: 5s → 2.5s. The 5s gap meant a user plugging in a freshly-
    // mounted iPod could wait up to 5s for the sidebar entry. 2.5s
    // halves that worst case without adding meaningful main-process
    // load (a stat + readdir per tick is negligible).
    const interval = setInterval(check, 2500)
    // Brief 264: main watches /Volumes and says when it changed (debounced
    // there), so a plugged-in iPod is checked at once; the poll is the backup.
    const offVolumes = window.electronAPI.onIpodVolumesChanged?.(() => check())
    // Listen for eject events so sidebar updates immediately. Explicit
    // eject resets the miss streak and forces an unmounted state.
    const onIpodEject = () => { ipodMissStreak = 2; setTimeout(check, 500) }
    const onCdEject = () => setTimeout(check, 500)
    window.addEventListener('jaketunes-ipod-ejected', onIpodEject)
    window.addEventListener('jaketunes-cd-ejected', onCdEject)
    return () => {
      clearInterval(interval)
      offVolumes?.()
      window.removeEventListener('jaketunes-ipod-ejected', onIpodEject)
      window.removeEventListener('jaketunes-cd-ejected', onCdEject)
    }
  }, [])

  // If iPod is unmounted while viewing device page, switch to songs
  useEffect(() => {
    if (!ipodMounted && state.currentView === 'device' && !deviceFixtureRequested()) {
      dispatch({ type: 'SET_VIEW', view: 'songs' })
    }
  }, [ipodMounted, state.currentView, dispatch])

  // If CD is ejected while viewing cd-import page, switch to songs
  useEffect(() => {
    if (!cdMounted && state.currentView === 'cd-import') {
      dispatch({ type: 'SET_VIEW', view: 'songs' })
    }
  }, [cdMounted, state.currentView, dispatch])

  // Right-click Play / Shuffle grey out on a playlist with no songs.
  const ctxPlaylistEmpty = !plCtxMenu || !state.playlists.find(p => p.id === plCtxMenu.playlistId)?.trackIds.length
  // Every top-level section, by its stable key (common/sidebar-order.ts). null = not showing now.
  const sectionProps = (key: string) => ({ sectionKey: key, onSectionDrop: dropSection, onHeaderContextMenu: openSectionMenu, onNudge: nudge })
  // A section dropped on another: before it, or after it (= before the one that follows it).
  const dropSection = (dragged: string, target: string, where: 'before' | 'after') => {
    const rest = drawnSections.filter((k) => k !== dragged)
    const at = rest.indexOf(target)
    if (at === -1) return
    persistOrder(moveSection(drawnSections, savedOrder, dragged, where === 'before' ? target : (rest[at + 1] ?? null)))
  }
  const nudge = (key: string, step: -1 | 1) => persistOrder(nudgeSection(drawnSections, savedOrder, key, step))
  const openSectionMenu = (e: React.MouseEvent, key: string) => setSectionCtxMenu({ x: e.clientX, y: e.clientY, key })
  // The Top 1000 is the exception (Jake, 2026-12-13: "the top 1000....however. should be the
  // exception to the rule"): its own row, right after "iPod", opening its page; not in the menu.
  // No count on it (Jake: "no shit this has 1000 songs").
  const top1000Row = ipodRows.filter((r) => r.playlistId === TOP_1000_PLAYLIST_ID).map((r) => renamingIpodRow === r.playlistId ? (
    <div key={`${r.key}-rename`}>{ipodRenameField(r.playlistId)}</div>
  ) : (
    <div key={r.key} onContextMenu={(e) => handlePlaylistContextMenu(e, r.playlistId, top1000Name, 'smart')}>
      <SidebarItem
        label={top1000Name}
        icon={<SmartIcon id={r.playlistId as SmartPlaylistId} />}
        selected={(state.currentView === 'smart-playlist' && state.activeSmartPlaylist === r.playlistId) || onIpodPlaylistOf('top1000')}
        onClick={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: r.playlistId as SmartPlaylistId })}
      />
    </div>
  ))[0] ?? null
  const sectionNodes: Array<[string, JSX.Element | null]> = [
    ['library', (
      <SidebarSection key={'library'} {...sectionProps('library')} title="LIBRARY">
        {libraryItems.filter((item) => item.view !== 'top1000' || quizDoorShown(quizTies, onQuiz)).map((item) => (
          <Fragment key={item.view}>
            <SidebarItem
              label={item.label}
              icon={LIBRARY_ICONS[item.view]}
              highlight={item.highlight}
              selected={item.view === 'ipod-menu' ? ipodMenuLit : state.currentView === item.view}
              onClick={() => dispatch({ type: 'SET_VIEW', view: item.view })}
            />
            {item.view === 'ipod-menu' && top1000Row}
          </Fragment>
        ))}
      </SidebarSection>
    )],
    ['store', (
      <SidebarSection key={'store'} {...sectionProps('store')} title="STORE">
        {/* STORE is where you get more (LIBRARY is what you own): Qobuz,
            Bandcamp and Downloads, nothing else (Jake, 2026-12-13;
            common/shop-names.ts STORE_ROWS). Qobuz and Bandcamp are the real
            sites in the embedded window; the Record Shop page is gone. */}
        <SidebarItem
          label={STORE_ROWS[0]}
          icon={LIBRARY_ICONS['qobuz']}
          selected={state.currentView === 'qobuz'}
          onClick={() => dispatch({ type: 'SET_VIEW', view: 'qobuz' })}
        />
        <SidebarItem
          label={STORE_ROWS[1]}
          icon={LIBRARY_ICONS['bandcamp']}
          selected={state.currentView === 'bandcamp'}
          onClick={() => dispatch({ type: 'SET_VIEW', view: 'bandcamp' })}
        />
        {/* Placement audit P1 (approved): the Downloads row IS the panel's door —
            the whole row toggles it; the glyph stays visible when the queue is
            empty and the count rides inside it. Brief 253: the old Download page
            is gone (the panel is the one place for progress and failures). */}
        <SidebarItem
          label={STORE_ROWS[2]}
          icon={(
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="#7a5ca8" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2.5v6" />
              <path d="M5.5 6 8 8.7 10.5 6" />
              <path d="M3 11.5h10" />
            </svg>
          )}
          className={downloadsPanelOpen ? 'sidebar-item--panel-open' : undefined}
          onClick={() => toggleDownloadsPanel('toggle')}
          door={{
            title: downloadsDoorNow.title,
            onClick: () => toggleDownloadsPanel('toggle'),
            badge: downloadsDoorNow.badge,
            alert: downloadsDoorNow.alert,
            icon: (
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1.5" y="2" width="9" height="8" rx="1.2" />
                <path d="M7 2v8" />
              </svg>
            ),
          }}
        />
        {/* DJ booth — nav entry HIDDEN 2026-08-04 at Jake's request ("it needs to
            be on the shelf for a little bit"). The feature is intact and the 'dj'
            route stays wired in MainContent, so restoring this SidebarItem is the
            whole job when it comes back. Same treatment as the Record Store entry.
        
            <SidebarItem
            label="DJ"
            icon={(
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="#F9864C" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="4.6" cy="5.4" r="2.9" />
            <circle cx="11.4" cy="5.4" r="2.9" />
            <path d="M2 12.4h12" />
            <path d="M8 10.9v3" />
            </svg>
            )}
            selected={state.currentView === 'dj'}
            onClick={() => dispatch({ type: 'SET_VIEW', view: 'dj' })}
            />
        */}
      </SidebarSection>
    )],
    // Placement audit 9/2 — Beck v. Prupis is a private archive (never a
    // track, never public), not a store. Its own one-row section says so.
    ['archive', (
      <SidebarSection key={'archive'} {...sectionProps('archive')} title="ARCHIVE">
        <SidebarItem
          label="Beck v. Prupis"
          icon={(
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="#9a7b3a" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 6 8 2.3 14 6" />
              <path d="M2.6 6.6v6M6 6.6v6M10 6.6v6M13.4 6.6v6" />
              <path d="M1.4 13h13.2" />
            </svg>
          )}
          selected={state.currentView === 'scotus'}
          onClick={() => dispatch({ type: 'SET_VIEW', view: 'scotus' })}
        />
      </SidebarSection>
    )],
    ['devices', (ipodMounted || cdMounted || deviceFixtureRequested()) ? (
      <SidebarSection key={'devices'} {...sectionProps('devices')} title="DEVICES">
        {(ipodMounted || deviceFixtureRequested()) && (
          <li
            className={`sidebar-item sidebar-device-row ${state.currentView === 'device' ? 'sidebar-item--selected' : ''}`}
            onClick={() => dispatch({ type: 'SET_VIEW', view: 'device' })}
          >
            <span className="sidebar-item-icon"><IpodIcon /></span>
            <span className="sidebar-item-label"><span className="sidebar-item-name">{ipodName}</span></span>
            <button className="sidebar-eject-btn" title="Eject" onClick={async (e) => {
              e.stopPropagation()
              // If we're playing a track from the iPod, the file handle
              // would prevent diskutil eject from succeeding. STOP unloads
              // the Howl which closes the ipod-audio:// streaming read.
              // 500ms is comfortably more than the unload takes locally
              // and shorter than the user's perceptible delay budget.
              const playingFromIpod = pb.isPlaying && pb.nowPlaying?.path?.startsWith('iPod_Control:')
              if (playingFromIpod) {
                pbDispatch({ type: 'STOP' })
                await new Promise((resolve) => setTimeout(resolve, 500))
              }
              const r = await window.electronAPI.ejectIpod()
              if (r.ok) {
                window.dispatchEvent(new Event('jaketunes-ipod-ejected'))
              } else {
                setNotice(`Couldn't eject — ${r.error || 'the disk did not respond'}`, { kind: 'error', durationMs: 6000 })
              }
            }}><EjectIcon /></button>
          </li>
        )}
        {cdMounted && (
          <li
            className={`sidebar-item sidebar-device-row ${state.currentView === 'cd-import' ? 'sidebar-item--selected' : ''}`}
            onClick={() => dispatch({ type: 'SET_VIEW', view: 'cd-import' })}
          >
            <span className="sidebar-item-icon"><CdIcon /></span>
            <span className="sidebar-item-label"><span className="sidebar-item-name">{cdName}</span></span>
            <button className="sidebar-eject-btn" title="Eject CD" onClick={(e) => { e.stopPropagation(); window.electronAPI.ejectCd().then(() => window.dispatchEvent(new Event('jaketunes-cd-ejected'))) }}><EjectIcon /></button>
          </li>
        )}
      </SidebarSection>
    ) : null],
    // 2026-07-18 — mixtapes: real cassettes made from a song
    // selection. Module store (mixtapes.ts) mirrors concertNav;
    // detail view routes via generic SET_VIEW.
    ['mixtapes', (
      <SidebarSection key={'mixtapes'} {...sectionProps('mixtapes')} title="MIXTAPES">
        <SidebarItem
          label="New Mixtape…"
          icon={<CassetteIcon />}
          selected={false}
          onClick={() => setShowBlankTape(true)}
        />
        {mixtapes.map((m) => (
          <div key={m.id} onContextMenu={(e) => { e.preventDefault(); setTapeCtxMenu({ x: e.clientX, y: e.clientY, own: { id: m.id, title: m.title } }) }}>
            <SidebarItem
              label={m.title}
              icon={<CassetteIcon />}
              selected={state.currentView === 'mixtape-detail' && activeMixtapeId === m.id}
              onClick={() => { setMixtapeId(m.id); dispatch({ type: 'SET_VIEW', view: 'mixtape-detail' }) }}
            />
          </div>
        ))}
        {keptTapes.map((t) => (
          <div key={t.id} onContextMenu={(e) => { e.preventDefault(); setTapeCtxMenu({ x: e.clientX, y: e.clientY, kept: t }) }}>
            <SidebarItem
              label={t.title}
              icon={<CassetteIcon />}
              selected={state.currentView === 'mixtape-detail' && activeMixtapeId === t.id}
              onClick={() => { setMixtapeId(t.id); dispatch({ type: 'SET_VIEW', view: 'mixtape-detail' }) }}
            />
          </div>
        ))}
      </SidebarSection>
    )],
    // This year's releases month by month (2026-10-24): homemini dates every album on
    // MusicBrainz (singles off an unreleased album sit in the album's month). One section
    // per year, months in order, a smart playlist each. Sidebar only — not synced to the iPod.
    ...yearsOf(releaseMonths).map((year): [string, JSX.Element] => [`${YEAR_PREFIX}${year}`, (
      <SidebarSection key={`${YEAR_PREFIX}${year}`} {...sectionProps(`${YEAR_PREFIX}${year}`)} title={year}>
        {(releaseMonths?.months ?? []).filter((ym) => ym.startsWith(year)).map((ym) => (
          <SidebarItem
            key={ym}
            label={monthPlaylistName(ym)}
            icon={<SmartPlaylistIcon />}
            selected={state.currentView === 'smart-playlist' && state.activeSmartPlaylist === monthPlaylistId(ym)}
            onClick={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: monthPlaylistId(ym) })}
          />
        ))}
      </SidebarSection>
    )]),
    ['playlists', (
      <SidebarSection key={'playlists'} {...sectionProps('playlists')} title="PLAYLISTS">
        {/* Pinned first (max 3, any mix of defaults + user playlists),
            then the remaining defaults, then user playlists A–Z. A pin
            MOVES its entry up — no duplicate below. Stale pins (deleted
            playlists) simply resolve to nothing. */}
        {pinned.filter((id) => !isIpodPlaylistId(id)).map((id) => {
          const sp = smartPlaylists.find(x => x.id === id)
          if (sp) return (
            <div key={`pin-${id}`} onContextMenu={(e) => handlePlaylistContextMenu(e, sp.id, sp.label, 'smart')}>
              <SidebarItem
                label={sp.label}
                icon={<SmartIcon id={sp.id} />}
                selected={state.currentView === 'smart-playlist' && state.activeSmartPlaylist === sp.id}
                onClick={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: sp.id })}
              />
            </div>
          )
          const pl = state.playlists.find(x => x.id === id)
          if (!pl) return null
          return (
            <div key={`pin-${id}`} onContextMenu={(e) => handlePlaylistContextMenu(e, pl.id, pl.name)}>
              <SidebarItem
                label={pl.name}
                icon={<PlaylistIcon />}
                selected={state.currentView === 'playlist' && state.activePlaylistId === pl.id}
                onClick={() => dispatch({ type: 'VIEW_PLAYLIST', id: pl.id })}
                onDoubleClick={() => playPlaylist(pl.id)}
                droppable
                onDrop={(trackIds) => dispatch({ type: 'ADD_TRACKS_TO_PLAYLIST', playlistId: pl.id, trackIds })}
                dragTrackIds={pl.trackIds}
              />
            </div>
          )
        })}
        {smartPlaylists.filter(sp => !pinned.includes(sp.id)).map((sp) => (
          <div key={sp.id} onContextMenu={(e) => handlePlaylistContextMenu(e, sp.id, sp.label, 'smart')}>
            <SidebarItem
              label={sp.label}
              icon={<SmartIcon id={sp.id} />}
              selected={state.currentView === 'smart-playlist' && state.activeSmartPlaylist === sp.id}
              onClick={() => dispatch({ type: 'VIEW_SMART_PLAYLIST', id: sp.id })}
            />
          </div>
        ))}
        {/* JUSTIFICATION (Jake, 2026-11-07: "justification should also be a subgroup of
            playlists"): his "I would never have found this on Spotify" playlists, in numeral
            order, folded under PLAYLISTS. A pin still moves one to the top. */}
        {justifications.length > 0 && (
          <li className="sidebar-subgroup">
            <button type="button" className="sidebar-subgroup-header" aria-expanded={justificationOpen} onClick={() => setJustificationOpen((o) => !o)}>
              <svg className={`sidebar-chevron ${justificationOpen ? 'open' : ''}`} width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
                <path d="M2 1l4 3-4 3z" />
              </svg>
              <span>Justification</span>
            </button>
            {justificationOpen && <ul className="sidebar-subgroup-items">{justifications.map(userPlaylistRow)}</ul>}
          </li>
        )}
        {state.playlists
          .filter(pl => !SMART_PLAYLIST_NAMES.has(pl.name) && !pinned.includes(pl.id) && !isJustificationPlaylist(pl.name))
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
          .map(userPlaylistRow)}
        {creatingPlaylist && (
          <div className="sidebar-item" style={{ paddingLeft: 22 }}>
            <span className="sidebar-item-icon"><PlaylistIcon /></span>
            <input
              ref={newPlaylistRef}
              className="sidebar-inline-input"
              placeholder="Playlist name"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleNewPlaylistSubmit(e.currentTarget.value)
                if (e.key === 'Escape') setCreatingPlaylist(false)
              }}
              onBlur={(e) => handleNewPlaylistSubmit(e.currentTarget.value)}
            />
          </div>
        )}
      </SidebarSection>
    )],
  ]
  const sectionByKey = new Map(sectionNodes.filter((e): e is [string, JSX.Element] => e[1] !== null))
  const drawnSections = orderSections([...sectionByKey.keys()], savedOrder, DEFAULT_SECTION_ORDER)

  // Names never clip (Jake's rule): a playlist or mixtape name longer than its
  // row ticks past like the toolbar pill's (lcdTicker.ts). Rows that wrap
  // (iPods) are left to wrap. Refs and constants only — no state deps.
  const sidebarRef = useRef<HTMLDivElement>(null)
  useNameTicker(sidebarRef, SIDEBAR_NAME_LINES, SIDEBAR_TICKER)

  return (
    <div className="sidebar" ref={sidebarRef}>
      <div className="sidebar-scroll">
        {drawnSections.map((key) => sectionByKey.get(key))}
      </div>

      <AlbumArtPanel onNewPlaylist={handleNewPlaylist} />
      {knownIpods.map((k) => <IpodWatch key={k.device} device={k.device} ipodName={k.ipodName} />)}

      {sectionCtxMenu && (() => {
        const i = drawnSections.indexOf(sectionCtxMenu.key)
        return (
          <ContextMenu
            x={sectionCtxMenu.x}
            y={sectionCtxMenu.y}
            items={[
              { label: 'Move Up', disabled: i <= 0, onClick: () => nudge(sectionCtxMenu.key, -1) },
              { label: 'Move Down', disabled: i === -1 || i >= drawnSections.length - 1, onClick: () => nudge(sectionCtxMenu.key, 1) },
              { separator: true as const },
              { label: 'Reset Sidebar Order', disabled: savedOrder.length === 0, onClick: () => persistOrder([]) },
            ]}
            onClose={() => setSectionCtxMenu(null)}
          />
        )
      })()}
      {plCtxMenu && (
        <ContextMenu
          x={plCtxMenu.x}
          y={plCtxMenu.y}
          items={[
            ...(plCtxMenu.kind === 'user' ? [
              { label: 'Play', disabled: ctxPlaylistEmpty, onClick: () => playPlaylist(plCtxMenu.playlistId) },
              { label: 'Shuffle', disabled: ctxPlaylistEmpty, onClick: () => playPlaylist(plCtxMenu.playlistId, true) },
              { separator: true as const },
            ] : []),
            { label: pinned.includes(plCtxMenu.playlistId) ? 'Unpin from Top' : 'Pin to Top', onClick: () => togglePin(plCtxMenu.playlistId) },
            // Rename… an iPod list or the Top 1000 (2026-11-09): the playlist's name, on every screen.
            ...(isIpodPlaylistId(plCtxMenu.playlistId) ? [
              { separator: true as const },
              { label: 'Rename…', onClick: () => { setRenamingIpodRow(plCtxMenu.playlistId); setPlCtxMenu(null) } },
            ] : []),
            ...(photoKeyForPlaylist(plCtxMenu.playlistId) ? [
              { separator: true as const },
              ...(parseIpodListPlaylistId(plCtxMenu.playlistId) ? [
                { label: 'iPod color…', onClick: () => {
                  const deviceId = parseIpodListPlaylistId(plCtxMenu.playlistId)
                  if (deviceId) setIpodColorAt({ x: plCtxMenu.x, y: plCtxMenu.y, deviceId })
                  setPlCtxMenu(null)
                } },
              ] : []),
              { label: 'Use a photo…', onClick: () => {
                const { playlistId, playlistName } = plCtxMenu
                setPlCtxMenu(null)
                void chooseIpodPhoto(playlistId, playlistName.split(' · ')[0]).then((r) => {
                  if (r.line) setNotice(r.line, { kind: r.ok ? 'info' : 'error', durationMs: 6000 })
                })
              } },
              { label: 'Use the drawing', disabled: !ctxHasPhoto, onClick: () => {
                const { playlistId, playlistName } = plCtxMenu
                setPlCtxMenu(null)
                void backToIpodDrawing(playlistId, playlistName.split(' · ')[0]).then((r) => {
                  if (r.line) setNotice(r.line, { kind: r.ok ? 'info' : 'error', durationMs: 6000 })
                })
              } },
            ] : []),
            ...(plCtxMenu.kind === 'user' ? [
              { separator: true as const },
              { label: 'Rename…', onClick: handleRenamePlaylist },
              { separator: true as const },
              { label: 'Delete Playlist', onClick: handleDeletePlaylist },
            ] : []),
          ]}
          onClose={() => setPlCtxMenu(null)}
        />
      )}
      {ipodColorAt && (() => {
        const entry = ipodLists.find((l) => l.id === ipodColorAt.deviceId)
        return entry ? (
          <IpodColorPicker
            deviceId={entry.id}
            ipodName={entry.name}
            current={entryColor(entry)}
            x={ipodColorAt.x}
            y={ipodColorAt.y}
            onClose={() => setIpodColorAt(null)}
            onSaved={(line) => setNotice(line, { kind: 'info', durationMs: 5000 })}
          />
        ) : null
      })()}
      {tapeCtxMenu && (
        <ContextMenu
          x={tapeCtxMenu.x}
          y={tapeCtxMenu.y}
          items={tapeCtxMenu.kept
            // A kept daily tape leaves the shelf by un-keeping: it rejoins
            // the dailies and the next batch clears it — said plainly,
            // never called "delete" (homemini refuses to delete daily tapes).
            ? [{ label: 'Remove from Mixtapes', onClick: () => { const t = tapeCtxMenu.kept; if (t) void removeKeptAiTape(t) } }]
            : [{ label: 'Delete Tape…', onClick: () => { if (tapeCtxMenu.own) setTapeDeleteConfirm(tapeCtxMenu.own) } }]}
          onClose={() => setTapeCtxMenu(null)}
        />
      )}
      {tapeDeleteConfirm && (
        // The tape page's own delete, word for word (MixtapeView): gated on
        // the tape's stable id, tombstoned so it stays gone everywhere.
        <ConfirmDialog
          message={`Throw out “${tapeDeleteConfirm.title}”?`}
          detail="The tape and its recorded intro are deleted. The songs stay in your library."
          confirmLabel="Delete Tape"
          onConfirm={() => {
            const { id } = tapeDeleteConfirm
            setTapeDeleteConfirm(null)
            const wasOpen = state.currentView === 'mixtape-detail' && getMixtapeId() === id
            void window.electronAPI.deleteMixtape?.(id)
              .then(() => refreshMixtapes())
              // V7: tapes live on Made for You, so a thrown-out open tape lands there.
              .then(() => { if (wasOpen) dispatch({ type: 'SET_VIEW', view: 'made-for-you' }) })
          }}
          onCancel={() => setTapeDeleteConfirm(null)}
        />
      )}
      {showBlankTape && <NewMixtapeSheet onClose={() => setShowBlankTape(false)} />}
      {/* "Add it to punkPod too?" — one dialog for every way into an iPod playlist (ipodPlaylistAdd.ts). */}
      <IpodPlaylistQuestion />
      {deleteConfirm && (
        <ConfirmDialog
          message={`Delete the playlist "${deleteConfirm.name}"?`}
          detail="The songs will remain in your library."
          confirmLabel="Delete"
          onConfirm={() => {
            dispatch({ type: 'REMOVE_PLAYLIST', id: deleteConfirm.id })
            if (deleteConfirm.id.startsWith('mm-')) {
              void window.electronAPI.tasteLedgerAppend?.([{
                surface: 'mm-playlist', verdict: 'reject',
                key: { playlistId: deleteConfirm.id },
                ctx: { name: deleteConfirm.name },
              }])
            }
            setDeleteConfirm(null)
          }}
          onCancel={() => setDeleteConfirm(null)}
        />
      )}
    </div>
  )
}
