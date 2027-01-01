import { useEffect, useState, useCallback, useRef, useSyncExternalStore } from 'react'
import { LibraryProvider, useLibrary } from './context/LibraryContext'
import { installKeyboard } from './keyboard'
import { useEscape } from './hooks/useKeyboard'
import GoAnywhere from './components/GoAnywhere'
import KeyboardShortcutsSheet from './components/KeyboardShortcutsSheet'
import { primeColumnCacheFromUiState, primeScreenColumns } from './utils/columnState'
import { keepCounter } from '../common/play-counters'
import { useRecentlyHeard } from './recentlyHeard'
import { savedSongsSort } from './utils/songTableRules'
import { PlaybackProvider, usePlayback } from './context/PlaybackContext'
import { CynthiaProvider } from './context/CynthiaContext'
import { NavigationProvider, useNavigation } from './context/NavigationContext'
import { ViewModeProvider } from './context/ViewModeContext'
import { useAudio } from './hooks/useAudio'
import { radioTransportNow, songPlayingNow } from './jtRadio'
import { stepVolume } from './audio/volumeModel'
import Toolbar from './components/playback/Toolbar'
import Sidebar from './components/sidebar/Sidebar'
import MainContent from './components/MainContent'
import TapeMonitor from './components/TapeMonitor'
import DeckBar from './components/DeckBar'
import Visualizer from './components/Visualizer'
import SplashScreen from './components/SplashScreen'
import QueuePanel, { type QueuePanelHandle } from './components/playback/QueuePanel'
import LyricsPanel, { type LyricsPanelHandle } from './components/playback/LyricsPanel'
import { lyricsFor } from './lyricsStore'
import MusicManDrawer, { type MusicManDrawerHandle } from './components/MusicManDrawer'
import { openDrawer, toggleDrawer, type DrawerStep, type DrawersOpen } from './rightDrawers'
import DownloadsPanel, { DOWNLOADS_PANEL_EVENT, setDownloadsPanelOpen, type DownloadsPanelHandle } from './components/DownloadsPanel'
// Brief 257: the closest-edition offers are Needs you's one-tap fix (registers itself in NeedsYouSlot).
import './views/DownloadStore/OfferButtons'
import { OPEN_PREFERENCES_EVENT } from './views/DownloadStore/credential-notice-store'
import { ingestSyncEvent } from './syncTimeline'
import ImportConvertModal from './components/ImportConvertModal'
import ShowDuplicatesModal from './components/ShowDuplicatesModal'
import NeedsYouSheet from './components/NeedsYouSheet'
import OrphanCleanupModal from './components/OrphanCleanupModal'
import SettingsModal, { type SettingsTab } from './components/SettingsModal'
import ImportQueuePanel from './components/ImportQueuePanel'
import Breadcrumb from './components/chrome/Breadcrumb'
import StatusBar from './components/chrome/StatusBar'
import { FriendShareHost } from './components/FriendShareDialog'
import BandcampImportToast from './components/BandcampImportToast'
import { initRecentlyAdded, isRecentlyAdded } from './state/recentlyAdded'
import {
  enqueueFiles,
  onTrackImported,
  setNextLibraryId,
  subscribe as subscribeImportQueue,
  getQueueState,
  getActiveItem,
  getPendingCount,
  getDoneCount,
  getFailedCount,
  getDupeCount,
} from './importQueue'
import { setImport } from './activity'
import { setCrossfadeSettings, fadeAllForQuit } from './hooks/useAudio'
import { lookupArtworkOneShot, queueArtworkResolutions } from './utils/artworkLookup'
import { setEqSettings, setAudioOutputSink, getAudioOutputSink } from './audio/eq'
import { setEnhanceConfig } from './audio/audioEnhance'
import { setUserAliases } from './utils/artistAlias'
import { initDownloads } from './utils/downloadStore'
import { ensureLiveSetsLoaded, reloadLiveSets } from './liveSets'
import { useFullSetResume } from './fullsetResume'
import { hydrateScrollCacheFromUiState } from './hooks/useScrollPersistence'
import { restoreActionFor, savedLocation, locationOf } from './nav-history'
import { enterSubjectOf } from './navSubjects'
import { packLibrary } from './libraryPack'
import { saveDelay } from './librarySaveTiming'
import { getConcertKey, subscribeConcertKey } from './concertNav'
import { getMixtapeId, subscribeMixtapes } from './mixtapes'
import { getOpenIpodPlaylistKey, subscribeOpenIpodPlaylist } from './ipodPlaylists'
import { getActiveMix, getActiveMixId, subscribeActiveMix, mixFromSaved, openMix, savedMixOf } from './utils/activeMix'
import { initNavDx } from './navDxDom'
import { noteLaunch, usage } from './usageLog'
import { AppSettings, DEFAULT_APP_SETTINGS, type Playlist, type SmartPlaylistId, type Track } from './types'
import { parseOpenIpodListAction } from '../common/ipod-list-proposals'
import { ipodListPlaylistId } from '../common/ipod-list-doc'
import { setNotice } from './activity'
import { autoNavBlocked } from './utils/autoNavGuard'
import { fetchArtForArrivals, countInRecentlyAdded } from './utils/newArrivals'
import { idleImportBatch, stepImportBatch, arrivalsMessage } from '../common/arrivals'
import { applyStarToggle } from './components/StarRating'
import { requestShowNowPlaying } from './nowPlayingNav'
import './styles/variables.css'
import './styles/lion-controls.css'
import './styles/primitives.css'
import './styles/motion.css'
import './styles/reset.css'
import './styles/name-ticker.css'
import './styles/scrollbars.css'
import './styles/app.css'
import './styles/toolbar.css'
import './styles/sidebar.css'
import { mergeHubCatalog, ABSORBED_IMPORT_PREFIX } from '../common/hub-catalog-merge'
import { ackVersionAfterSave, hubAdoptAfterMerge, trackIdKey } from '../common/hub-catalog-ack'
import { phoneOverlayFields } from '../common/genre-vocab'
import { measuredFileUpdates } from '../common/library-file-sizes'
import { noteMeasuredVersions } from './audio/audioUrlVersion'
import { songTitleOnly } from '../common/sync-progress-model'
import { syncFailureCopy } from '../common/sync-failure-copy'
import { bumpArtRevisions } from './artRevision'
import { createLibrarySaveBase } from './librarySaveBase'
import type { MergeRefusal } from '../common/library-edit-merge'
import { noteAutoPause, noteControl, noteEnding } from './listening'
import { useListeningContext } from './useListeningContext'

// What each library save was built on: a save refused for another writer's changes keeps its edits (librarySaveBase.ts).
const saveBase = createLibrarySaveBase<Track>()
/** A merge that couldn't run is said, in the console and the usage log, never dropped quietly. */
function noteMergeRefused(why: MergeRefusal, id?: string): void {
  console.warn(`[save-library] couldn't merge this Mac's edits with the disk copy: ${why}${id ? ` (song ${id})` : ''}`)
  usage('error', 'library.merge-refused', { ok: false, detail: { why } })
}

// Session cap — startup must not walk every missing album via fetchAlbumArt.
const STARTUP_NETWORK_ART_CAP = 16
const STARTUP_NETWORK_ART_CONCURRENCY = 2
let startupNetworkArtStarted = false
// Set once the disk library has been dispatched. Hub payloads that arrive
// before that would merge onto [] and the save effect would treat the
// result as the initial load and skip the write — then an early ack would
// strand the version. Main resends while this stays false.
let hubCatalogMayApply = false

/** ⌘F with no page find bar, and "/": the toolbar's Search. */
function focusSearchPill(): void {
  const el = document.querySelector<HTMLInputElement>('.search-pill .search-input')
  if (el) { el.focus(); el.select() }
}

function AppInner() {
  const { state: libState, dispatch } = useLibrary()
  const { beginHistory, goBack, goForward } = useNavigation()
  // Brief 033c: App is the single "primary" useAudio consumer — it owns
  // the heartbeat diagnostic/recovery interval. App never unmounts, so
  // exactly one interval runs regardless of how many other components
  // call useAudio() for accessor functions. See useAudio.ts heartbeat
  // effect for the full rationale.
  const { togglePlayPause, nextTrack: skipOn, prevTrack: skipBack, seek, setVolume, stopPlayback } = useAudio({ primary: true })
  // Every Next and Previous that comes through here is his: keys, media keys, menu, the macOS widget (listening.ts).
  const nextTrack = useCallback(() => { noteControl('next'); skipOn() }, [skipOn])
  const prevTrack = useCallback(() => { noteControl('previous'); skipBack() }, [skipBack])
  // Full Sets pick up where Jake left off (fullsetResume.ts); songs are untouched.
  useFullSetResume(seek)
  const { state: pbState } = usePlayback()
  // Live isPlaying for the 'pause' / 'play' menu actions below (pause-for-
  // calls in main sends those and expects them to be idempotent; useAudio
  // only exposes the toggle, so the branch happens here on fresh state).
  const isPlayingRef = useRef(pbState.isPlaying)
  isPlayingRef.current = pbState.isPlaying
  const [sidebarWidth, setSidebarWidth] = useState(170)
  const [showQueue, setShowQueue] = useState(false)
  const queueRef = useRef<QueuePanelHandle>(null)
  // The Music Man drawer (2026-09-02) shares the right-hand slot with Up
  // Next — opening one closes the other.
  const [showMusicMan, setShowMusicMan] = useState(false)
  const musicManRef = useRef<MusicManDrawerHandle>(null)
  // Lyrics (parity audit #6): the phone's Now Playing lyric sheet, in the
  // same right-hand slot — still one drawer at a time.
  const [showLyrics, setShowLyrics] = useState(false)
  const lyricsRef = useRef<LyricsPanelHandle>(null)
  // Downloads panel (Record Shop step 5 slice 3): one right-hand drawer at a
  // time — opening it closes the play queue / Music Man, and vice versa.
  const [showDownloads, setShowDownloads] = useState(false)
  const downloadsRef = useRef<DownloadsPanelHandle>(null)
  const showDownloadsRef = useRef(false)
  showDownloadsRef.current = showDownloads
  useEffect(() => { setDownloadsPanelOpen(showDownloads) }, [showDownloads])
  useEffect(() => {
    const onToggle = (e: Event) => {
      const action = (e as CustomEvent<'toggle' | 'open' | 'close'>).detail ?? 'toggle'
      const cur = showDownloadsRef.current
      const next = action === 'toggle' ? !cur : action === 'open'
      if (next === cur) return
      if (next) { queueRef.current?.requestClose(); musicManRef.current?.requestClose(); lyricsRef.current?.requestClose(); setShowDownloads(true) }
      else downloadsRef.current?.requestClose()
    }
    window.addEventListener(DOWNLOADS_PANEL_EVENT, onToggle)
    return () => window.removeEventListener(DOWNLOADS_PANEL_EVENT, onToggle)
  }, [])
  // One rule for every drawer door (rightDrawers.ts): the toolbar buttons and
  // the View menu call the same toggles, through refs below, so both read the
  // drawers as they are now.
  const drawersNow = (): DrawersOpen => ({ queue: showQueue, musicMan: showMusicMan, lyrics: showLyrics, downloads: showDownloads })
  const runDrawerStep = (step: DrawerStep) => {
    const handles = { queue: queueRef, musicMan: musicManRef, lyrics: lyricsRef, downloads: downloadsRef }
    for (const d of step.close) handles[d].current?.requestClose()
    if (step.open === 'queue') setShowQueue(true)
    else if (step.open === 'musicMan') setShowMusicMan(true)
    else if (step.open === 'lyrics') setShowLyrics(true)
    else if (step.open === 'downloads') setShowDownloads(true)
  }
  // Toolbar Lyrics button and View → Lyrics (⇧⌘L). Like the phone's button,
  // it opens only when the playing song has a sheet; open, it always closes.
  const toggleLyrics = () => {
    if (!showLyrics && lyricsFor(pbState.nowPlaying?.id) == null) return
    runDrawerStep(toggleDrawer('lyrics', drawersNow()))
  }
  const toggleLyricsRef = useRef(toggleLyrics)
  toggleLyricsRef.current = toggleLyrics
  // The sidebar's Lyrics button (2026-12-13) asks by event and is told whether the panel is open.
  useEffect(() => {
    const onToggle = (): void => toggleLyricsRef.current()
    window.addEventListener('toggle-lyrics', onToggle)
    return () => window.removeEventListener('toggle-lyrics', onToggle)
  }, [])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('lyrics-panel-state', { detail: { open: showLyrics } }))
  }, [showLyrics])
  // Up Next (⌥⌘U, the toolbar button) and the Music Man (⇧⌘M): one drawer at
  // a time. Menu actions reach these through refs, so they read today's state.
  const toggleQueue = () => runDrawerStep(toggleDrawer('queue', drawersNow()))
  const toggleQueueRef = useRef(toggleQueue)
  toggleQueueRef.current = toggleQueue
  const toggleMusicMan = () => runDrawerStep(toggleDrawer('musicMan', drawersNow()))
  const toggleMusicManRef = useRef(toggleMusicMan)
  toggleMusicManRef.current = toggleMusicMan
  // Escape closes the top-most surface (keyboard.ts). The drawers sit beside
  // the page, so they don't silence its lists (modal: false).
  useEscape('up-next', showQueue, () => queueRef.current?.requestClose(), { modal: false })
  useEscape('music-man', showMusicMan, () => musicManRef.current?.requestClose(), { modal: false })
  useEscape('downloads', showDownloads, () => downloadsRef.current?.requestClose(), { modal: false })
  useEscape('lyrics', showLyrics, () => lyricsRef.current?.requestClose(), { modal: false })
  // ⌘K Go Anywhere and ⌘/ Keyboard Shortcuts (menu-wired, common/keymap.ts).
  const [goAnywhereOpen, setGoAnywhereOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [importConvertOpen, setImportConvertOpen] = useState(false)
  const [needsYouOpen, setNeedsYouOpen] = useState(false)
  const [orphanCleanupOpen, setOrphanCleanupOpen] = useState(false)
  const [showDuplicatesOpen, setShowDuplicatesOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // A notice can ask for Preferences on a specific tab (Music Sources).
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>(undefined)
  useEffect(() => {
    const onOpen = (e: Event) => { setSettingsTab((e as CustomEvent<{ tab?: 'Music Sources' }>).detail?.tab); setSettingsOpen(true) }
    window.addEventListener(OPEN_PREFERENCES_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, onOpen)
  }, [])
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  useListeningContext(appSettings.crossfade)
  useRecentlyHeard()
  // Bug #1 data-loss guard: shown when NAS reconnects mid-session while
  // we're in local-fallback mode. Saves get refused in main until restart.
  const [saveLockReason, setSaveLockReason] = useState<string | null>(null)
  const [preservedOrphanBanner, setPreservedOrphanBanner] = useState<number | null>(null)
  useEffect(() => {
    return window.electronAPI.onStateSaveLocked(({ reason }) => setSaveLockReason(reason))
  }, [])
  // 4.5: the "local state is ahead of NAS" banner is gone — the NAS backup now
  // pushes automatically + silently in the background (main: autoBackupStateToNas).
  const [uiReady, setUiReady] = useState(false)
  // The page the startup restore lands on is the FIRST page: the history
  // forgets the reducer's initial view, which only ever showed behind the
  // splash — otherwise every launch offers Back (and the title bar's ‹) to a page
  // nobody saw. Runs in the commit that reveals the UI, after the restore.
  useEffect(() => { if (uiReady) beginHistory() }, [uiReady, beginHistory])
  // dx.nav (navDx.ts): reads its flag once; off by default, and then a no-op.
  useEffect(() => { void initNavDx() }, [])
  // 4.4.39: minimum splash display time. Even on a warm cache where the
  // library Promise.all settles in <500ms, we hold the splash for ≥1400ms
  // so the wordmark/greeting/EQ-bars actually get to land — otherwise
  // it's a strobe. App becomes interactive only when BOTH the library is
  // loaded AND the min-time has elapsed.
  const [splashMinElapsed, setSplashMinElapsed] = useState(false)
  useEffect(() => {
    // 4.5: bumped 1400 → 2800ms. The splash is a grand welcome — Jake's
    // direction — and 1.4s wasn't enough room for the logo entrance,
    // halo pulse, and floating notes to actually read as a scene.
    // Library still loads in parallel; this just holds the splash for
    // the visual beat to land before AppInner shows.
    // 2026-11-02: 2800 → 3600ms. The boot walks every logo we have had
    // (SplashScreen.tsx, the lineage) and settles at ~2.9 s; the settled
    // mark gets most of a second before AppInner shows, as it did before.
    const t = window.setTimeout(() => setSplashMinElapsed(true), 3600)
    return () => window.clearTimeout(t)
  }, [])
  // Usage log (renderer/usageLog.ts): the library is loaded (uiReady), and the
  // first frame with it on screen (the splash gone).
  useEffect(() => { if (uiReady) noteLaunch('launch.library-loaded') }, [uiReady])
  useEffect(() => { if (uiReady && splashMinElapsed) noteLaunch('launch.library-painted') }, [uiReady, splashMinElapsed])

  // Load persisted settings once on mount and push to the audio layer.
  useEffect(() => {
    window.electronAPI.loadAppSettings().then(r => {
      const raw = (r.settings || {}) as Partial<AppSettings>
      const merged: AppSettings = {
        ...DEFAULT_APP_SETTINGS,
        ...raw,
        crossfade: { ...DEFAULT_APP_SETTINGS.crossfade, ...(raw.crossfade || {}) },
        library:   { ...DEFAULT_APP_SETTINGS.library,   ...(raw.library || {}) },
        sync:      { ...DEFAULT_APP_SETTINGS.sync, ...(raw.sync || {}), autoSyncOnConnect: false, autoRemoveDeletedFromIpod: false },
        ai:        { ...DEFAULT_APP_SETTINGS.ai,        ...(raw.ai || {}) },
        eq:        { ...DEFAULT_APP_SETTINGS.eq,        ...(raw.eq || {}) },
        inbox:     { ...DEFAULT_APP_SETTINGS.inbox,     ...(raw.inbox || {}) },
        audio:     { ...DEFAULT_APP_SETTINGS.audio,     ...(raw.audio || {}) },
        calls:     { ...DEFAULT_APP_SETTINGS.calls,     ...(raw.calls || {}) },
      }
      setAppSettings(merged)
      setCrossfadeSettings(merged.crossfade)
      setEqSettings(merged.eq)
      setEnhanceConfig(merged.audio)
    })
  }, [])

  // Load the user/AI artist-alias map once on boot so canonicalArtist groups
  // (Wings, Paul & Linda McCartney → Paul McCartney) from the very first render.
  useEffect(() => {
    window.electronAPI.loadArtistAliases?.().then((r) => {
      if (r?.ok) setUserAliases(r.aliases)
    }).catch(() => { /* no overrides — the curated baseline still applies */ })
  }, [])

  // Init the offline-download (pin) store app-wide so the Download controls work
  // in any song-list view (not just Songs), even if a playlist is the first view
  // opened after launch. Idempotent (guarded inside initDownloads).
  useEffect(() => { void initDownloads() }, [])

  // Load declared live concerts at boot so the regular-library projection
  // (Songs/Albums/Artists/count) excludes concert tracks on first paint,
  // not after a flash. Idempotent (first caller wins inside the store).
  useEffect(() => { void ensureLiveSetsLoaded() }, [])
  // Replicas (2026-10-19): main mirrored the laptop's live-sets.json and/or a
  // concert's poster key from the hub (src/main/replica-concerts.ts).
  useEffect(() => window.electronAPI.onLiveSetsUpdated?.((u) => {
    if (u.liveSets) void reloadLiveSets()
    for (const a of u.artwork) dispatch({ type: 'ADD_ARTWORK', key: a.key, hash: a.hash })
  }), [dispatch])

  // Subscribe the renderer-side recently-added store to the main-process
  // Bandcamp download-router events. Idempotent.
  useEffect(() => { initRecentlyAdded() }, [])

  // Mirror the drag-drop importQueue pattern (see line below): each
  // Bandcamp/squid purchase track produced by importOneFile lands in
  // the library state the same way a manually-dropped file does.
  // Wrapped in try/catch because a 20-track squid Drake-Views import
  // (4.5.0) crashed the renderer mid-burst with a SIGTRAP; without a
  // catch a malformed payload would tear down the entire UI.
  useEffect(() => {
    return window.electronAPI.onBandcampTrackImported((t) => {
      try {
        dispatch({ type: 'ADD_IMPORTED_TRACKS', tracks: [t] })
      } catch (err) {
        console.error('[bandcamp:track-imported handler] crash-guard:', err, t)
      }
    })
  }, [dispatch])

  // 4.4.85: Bandcamp batch imports feed the same pill the drag-drop
  // bridge below uses. Main emits per-file events so the bar advances
  // visibly (vs the previous "all 11 finish before any UI feedback"
  // experience). Final running:false + zero-total clears the pill.
  useEffect(() => {
    return window.electronAPI.onBandcampBatchProgress((p) => {
      try {
        if (p.total === 0) {
          setImport(null)
          return
        }
        setImport({
          active: true,
          current: p.current,
          total: p.total,
          trackTitle: p.trackTitle,
          errors: p.errors,
          barFraction: Math.min(1, (p.current + (p.running ? 0.5 : 0)) / p.total),
        })
      } catch (err) {
        console.error('[bandcamp:batch-progress handler] crash-guard:', err, p)
      }
    })
  }, [])

  // 4.5.0-46: surface Bandcamp per-file failures in the LCD pill so the
  // user sees the actual reason (codec, ENOENT, transcode failure) the
  // moment it happens — matches the drag-drop importQueue behavior.
  useEffect(() => {
    return window.electronAPI.onBandcampPerFileFailed((r) => {
      import('./activity').then(a => {
        a.setNotice(`Can't import "${r.filename}" — ${r.error}`, { kind: 'error', durationMs: 9000 })
      }).catch(() => {})
    })
  }, [])

  // 4.5.0-46: same for the WHOLESALE Bandcamp failures (zip with no
  // audio, download interrupted, all-dupes batch). These never even hit
  // importOneFile so the per-file handler above wouldn't catch them.
  useEffect(() => {
    return window.electronAPI.onBandcampImportFailed((r) => {
      import('./activity').then(a => {
        a.setNotice(`Bandcamp: "${r.filename}" — ${r.error}`, { kind: 'error', durationMs: 9000 })
      }).catch(() => {})
    })
  }, [])

  // 4.5.0-48: clean re-purchase — every track in the zip was already
  // in the library. INFO notice (not error) so Jake knows nothing
  // broke; this is just "you already own this album".
  useEffect(() => {
    return window.electronAPI.onBandcampAllDuplicates((info) => {
      import('./activity').then(a => {
        a.setNotice(
          `Already in your library: "${info.filename}" — all ${info.dupeCount} song${info.dupeCount === 1 ? '' : 's'} skipped`,
          { kind: 'info', durationMs: 6000 }
        )
      }).catch(() => {})
    })
  }, [])

  // Bridge the importQueue (drag-drop) state into the activity store so
  // the now-playing pill surfaces "Importing X of N" progress at the top
  // of the window — instead of (only) the bottom-corner ImportQueuePanel,
  // which is now hidden during normal progress and shows up only on
  // failures (where retry UX matters).
  useEffect(() => {
    return subscribeImportQueue(() => {
      const pending = getPendingCount()
      if (pending === 0) {
        setImport(null)
        return
      }
      const items = getQueueState().items
      const active = getActiveItem()
      const trackTitle = active ? (active.srcPath.split('/').pop() || active.srcPath) : ''
      // current = integer done count (drives the "X of N" label).
      // total subtracts both dupes and failures so the visible count
      // reflects what'll actually land in the library — neither is "being
      // imported" in the sense the user means.
      // barFraction = a smooth 0..1 fill for the bar that also credits
      // half a step for the file currently being encoded, so the bar
      // doesn't sit frozen for the 10-30 s an ALAC two-step takes.
      const doneCount = getDoneCount()
      const total = Math.max(1, items.length - getDupeCount() - getFailedCount())
      const inFlight = active && active.status === 'running' ? 0.5 : 0
      setImport({
        active: true,
        current: doneCount,
        total,
        trackTitle,
        errors: getFailedCount(),
        barFraction: Math.min(1, (doneCount + inFlight) / total),
      })
    })
  }, [])

  // 4.4.13: Inbox auto-import subscription. Main-side chokidar watches
  // ~/Music2/_inbox (or wherever the user pointed it) and fires this
  // event with a batched array of newly-arrived audio file paths. We
  // route them through the EXACT same enqueueFiles() drag-and-drop uses
  // — full per-file queue state, dupe detection, retry — and set
  // deleteSourceOnSuccess so each file gets removed from the inbox once
  // its iPod_Control copy is in place. Format is left undefined so the
  // main-side import-track handler falls back to the user's
  // AppSettings.library.defaultImportFormat. Subscription is always-on;
  // the watcher itself is the on/off gate via Settings.
  useEffect(() => {
    const cleanup = window.electronAPI.onInboxFilesDetected((paths) => {
      if (!paths || paths.length === 0) return
      void enqueueFiles(paths, undefined, { deleteSourceOnSuccess: true })
    })
    return cleanup
  }, [])

  // 4.4.51: auto-route-on-call. While the call-route setting is on AND
  // music is playing, arm main's mic-activity watcher. When a call
  // starts (the mic goes live — Teams/Zoom/etc. all grab it), route
  // JakeTunes' OWN audio output to the configured speaker via
  // AudioContext.setSinkId — the macOS system default is never touched,
  // so the call app keeps using whatever the OS has it on. Route back
  // when the call ends. Solves "I don't want to pause music every time
  // I hop on a Teams call" without the AirPlay-latency problem of
  // playing to two devices at once (it's always one device at a time).
  useEffect(() => {
    const cfg = appSettings.audio
    if (!cfg?.callRouteEnabled || !cfg.callRouteDeviceLabel || !pbState.isPlaying) {
      window.electronAPI.setCallWatch(false)
      return
    }
    window.electronAPI.setCallWatch(true)
    let savedSink = ''
    let routed = false
    const cleanup = window.electronAPI.onCallStateChanged(async ({ onCall }) => {
      try {
        if (onCall && !routed) {
          // Resolve the configured device's Web Audio sink id. We store
          // the device by NAME (Web Audio ids churn across sessions) and
          // match it against enumerateDevices() at route time.
          const devices = await navigator.mediaDevices.enumerateDevices()
          const target = devices.find(d => d.kind === 'audiooutput' && d.label === cfg.callRouteDeviceLabel)
          if (!target) {
            setNotice(`Call started — couldn't find "${cfg.callRouteDeviceLabel}" to move music to.`, { kind: 'error', durationMs: 6000 })
            return
          }
          savedSink = getAudioOutputSink()
          const ok = await setAudioOutputSink(target.deviceId)
          if (ok) {
            routed = true
            setNotice(`On a call — music moved to ${cfg.callRouteDeviceLabel}.`, { kind: 'info', durationMs: 4000 })
          } else {
            setNotice('Couldn’t move the music to the other speaker.', { kind: 'error', durationMs: 6000 })
          }
        } else if (!onCall && routed) {
          await setAudioOutputSink(savedSink)
          routed = false
          setNotice('Call ended — music back on your speakers.', { kind: 'info', durationMs: 3000 })
        }
      } catch { /* best-effort routing — never throw into the IPC handler */ }
    })
    return () => {
      cleanup()
      window.electronAPI.setCallWatch(false)
      // Disabling / unmounting mid-route: put the sink back so we don't
      // leave music stranded on the call speaker.
      if (routed) void setAudioOutputSink(savedSink)
    }
  }, [appSettings.audio?.callRouteEnabled, appSettings.audio?.callRouteDeviceLabel, pbState.isPlaying])

  // 4.4.53: macOS "Now Playing" integration. Without this the Control
  // Center / lock-screen widget just shows the app name ("JakeTunes
  // V3") — Chromium surfaces the <audio> element to the OS but has no
  // track metadata to hand it. MediaSession is the bridge.
  //
  // (1) Metadata — title / artist / album / artwork, refreshed on every
  // track change. Title/artist/album are set immediately; artwork is
  // fetched and upgraded in asynchronously.
  //
  // 4.4.54: MediaSession will NOT load a custom-scheme (album-art://)
  // URL as artwork — even though the scheme is registered with
  // supportFetchAPI. So we fetch the image ourselves and hand it a
  // blob: URL, which Chromium's media layer does accept. Key scheme
  // matches AlbumArtPanel (`${artist}|||${album}`, lowercased).
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const np = pbState.nowPlaying
    if (!np) {
      navigator.mediaSession.metadata = null
      return
    }
    let blobUrl: string | null = null
    let cancelled = false
    const apply = (artwork: MediaImage[]) => {
      if (cancelled) return
      navigator.mediaSession.metadata = new MediaMetadata({
        title: np.title || 'Unknown Track',
        artist: np.artist || 'Unknown Artist',
        album: np.album || '',
        artwork,
      })
    }
    apply([]) // show title/artist/album immediately; art upgrades below
    // 4.5: lookupArtworkOneShot — normalized + fuzzy fallback so the
    // MediaSession cover (lock-screen, Now-Playing widget) sticks
    // even when album/artist drift between import and play time.
    const artHash = lookupArtworkOneShot(libState.artworkMap, np.artist || '', np.album || '')
    if (artHash) {
      fetch(`album-art://${artHash}.jpg`)
        .then(r => (r.ok ? r.blob() : Promise.reject(new Error('artwork not found'))))
        .then(blob => {
          if (cancelled) return
          blobUrl = URL.createObjectURL(blob)
          apply([{ src: blobUrl, sizes: '512x512', type: 'image/jpeg' }])
        })
        .catch(() => { /* no cached cover — metadata already set without art */ })
    }
    return () => {
      cancelled = true
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [pbState.nowPlaying, libState.artworkMap])

  // (2) Transport controls — route the widget's buttons back into
  // JakeTunes' own playback logic. togglePlayPause already branches on
  // play/pause state, so it's correct for both actions. seek() takes a
  // 0-1 fraction; the OS hands us absolute seconds.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { ms.setActionHandler(action, handler) } catch { /* action unsupported in this runtime */ }
    }
    set('play', () => togglePlayPause())
    set('pause', () => togglePlayPause())
    set('previoustrack', () => prevTrack())
    set('nexttrack', () => nextTrack())
    set('seekto', (details) => {
      if (details.seekTime != null && pbState.duration > 0) {
        seek(details.seekTime / pbState.duration)
      }
    })
    return () => {
      for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'] as MediaSessionAction[]) {
        set(a, null)
      }
    }
  }, [togglePlayPause, nextTrack, prevTrack, seek, pbState.duration])

  // (3) Keep the widget's play/pause indicator + scrubber in sync.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = pbState.nowPlaying
      ? (pbState.isPlaying ? 'playing' : 'paused')
      : 'none'
    const { position, duration } = pbState
    if (duration > 0 && position >= 0 && position <= duration) {
      try {
        navigator.mediaSession.setPositionState({ duration, position, playbackRate: 1 })
      } catch { /* setPositionState rejects odd values — ignore */ }
    }
  }, [pbState.isPlaying, pbState.position, pbState.duration, pbState.nowPlaying])

  // 4.4.18 / 4.5: Library sync orchestrator status. Only FAILURES
  // surface in the now-playing pill — success info lives in Settings →
  // Sync ("Last backup: X minutes ago"). Pre-4.5 the import/metadata/
  // playlist success cases each chirped the pill; turned out to be too
  // chatty given the orchestrator now debounces at 5s and the safety
  // net fires every 10 min. The user only wants to know when something
  // is actually broken; routine "boom it synced" became visual noise
  // and was disabled in 4.5.
  useEffect(() => {
    const cleanup = window.electronAPI.onLibrarySyncStatus((status) => {
      if (status.ok) return
      // 2026-09-02 (Jake: "why do i keep seeing this??"): a sync DEFERRED by
      // the NAS breaker is not a failure — away from home the mount rides
      // the tailnet and the probe misses now and then; four metadata edits
      // in 40s posted four identical banners. Automatic triggers stay quiet
      // (Settings → Sync shows the waiting state); only a sync Jake asked
      // for himself, or a real failure, reaches the pill.
      if (status.deferred && status.reason !== 'manual') return
      setNotice(
        status.deferred
          ? 'Sync is waiting. It catches up when you’re home.'
          : 'Couldn’t sync.',
        { kind: status.deferred ? 'info' : 'error', durationMs: 6000 },
      )
    })
    return cleanup
  }, [])

  // 4.5: fade-on-quit. Main intercepts cmd+Q, fires 'app-quit-fade'
  // and waits ~180ms before actually exiting. We ramp every live Howl
  // to 0 in that window so the OS audio buffer isn't snapped from
  // mid-waveform amplitude — eliminates the speaker-cone pop on quit.
  useEffect(() => {
    return window.electronAPI.onAppQuitFade?.(() => {
      void fadeAllForQuit(140)
    }) || (() => {})
  }, [])

  // 4.5: clear stale sync activity from the pill when the iPod ejects.
  // Pre-fix the "Writing iTunesDB..." sync-progress message lingered
  // long after the device was gone, because main kept emitting sync-
  // progress events even though the writes were failing. Listening
  // for the eject event and proactively clearing the sync activity
  // gives the user honest UI: if the iPod's gone, no sync banner.
  useEffect(() => {
    const onEject = () => {
      import('./activity').then(a => a.setSync(null)).catch(() => {})
    }
    window.addEventListener('jaketunes-ipod-ejected', onEject)
    return () => window.removeEventListener('jaketunes-ipod-ejected', onEject)
  }, [])

  // Plug-in is inspect-only (TSA). Sidebar dispatches
  // 'jaketunes-ipod-mounted' on each false→true transition.
  const libStateRef = useRef(libState)
  libStateRef.current = libState
  // Replicas (2026-10-19): the full artwork mirror (src/main/replica-artwork-
  // mirror.ts) landed a BATCH — re-request covers whose bytes changed, and
  // merge the new index entries in ONE dispatch (not one per file). Placed
  // after libStateRef: the merge reads the current map through it.
  useEffect(() => window.electronAPI.onArtworkMirrorUpdated?.((u) => {
    bumpArtRevisions(u.bares)
    if (Object.keys(u.entries).length) dispatch({ type: 'SET_ARTWORK_MAP', map: { ...libStateRef.current.artworkMap, ...u.entries } })
  }), [dispatch])
  // Brief 016: playback state ref so closures (the library-external-change
  // reload handler in particular) can read the currently playing track id
  // without staleness. The reload handler protects the playing track's
  // libState entry from being overwritten during playback — otherwise the
  // overwrite cascades into UI desync (stale now-playing title, frozen
  // scrubber) because the playback engine has the source of truth for
  // that track's playback state.
  const pbStateRef = useRef(pbState)
  pbStateRef.current = pbState

  // ⇧⌘S (and Controls → Star Current Song): star / unstar the playing song
  // from anywhere. Same writer as the right-click Star entry, so starredAt
  // is stamped identically. Reads the LIBRARY row — nowPlaying is a copy
  // whose rating can be stale.
  const starNowPlaying = useCallback(() => {
    const id = songPlayingNow(pbStateRef.current.nowPlaying?.id)
    if (id == null) return
    const track = libStateRef.current.tracks.find((t) => t.id === id)
    if (!track) return
    const target = applyStarToggle([track], dispatch)
    const who = track.artist ? ` — ${track.artist}` : ''
    setNotice(`${target > 0 ? 'Starred' : 'Unstarred'}: ${track.title}${who}`, target > 0 ? { kind: 'success' } : undefined)
  }, [dispatch])
  const starNowPlayingRef = useRef(starNowPlaying)
  starNowPlayingRef.current = starNowPlaying

  // ⌘L "Go to Current Song" from ANY view. SongsView handles it in place
  // when it's showing; from anywhere else, switch to Songs and leave a
  // pending flag that SongsView takes after its scroll restore.
  useEffect(() => {
    const onShowNowPlaying = () => {
      if (libStateRef.current.currentView === 'songs') return
      if (!pbStateRef.current.nowPlaying) return
      requestShowNowPlaying()
      dispatch({ type: 'SET_VIEW', view: 'songs' })
    }
    window.addEventListener('jaketunes-show-now-playing', onShowNowPlaying)
    return () => window.removeEventListener('jaketunes-show-now-playing', onShowNowPlaying)
  }, [dispatch])

  // ONE KEYBOARD (V7). The app's only window keyboard listeners are the
  // keyboard host's (keyboard.ts); what each key means is common/keymap.ts.
  // Here: what the keymap-wired shortcuts DO. Menu-wired ones (⌘I, ⌘L, ⌘K,
  // ⌘1–⌘6, ⌘[ ⌘] …) arrive as menu actions below and never as keys.
  const keyActionsRef = useRef<Record<string, () => void>>({})
  keyActionsRef.current = {
    // While the Radio is on these are its: power, and the station before / after.
    'play-pause': () => { if (!radioTransportNow('play-pause')) togglePlayPause() },
    'previous': () => { if (!radioTransportNow('previous')) prevTrack() },
    'next': () => { if (!radioTransportNow('next')) nextTrack() },
    'volume-up': () => setVolume(stepVolume(pbStateRef.current.volume, 1)),
    'volume-down': () => setVolume(stepVolume(pbStateRef.current.volume, -1)),
    // ⌘[ ⌘] are the renderer's, so they never fire while typing.
    'back': () => goBack(),
    'forward': () => goForward(),
    'search': () => focusSearchPill(),
    // ⌘T: never mid-word in a text field (the host's typing rule).
    'visualizer': () => window.dispatchEvent(new CustomEvent('toggle-visualizer')),
  }
  useEffect(() => installKeyboard({
    shortcut: (id) => keyActionsRef.current[id]?.(),
    // Escape with nothing open (or out of a field): one stroke clears Search.
    clearSearch: () => { if (libStateRef.current.searchQuery) dispatch({ type: 'SET_SEARCH', query: '' }) },
  }), [dispatch])

  // Plug-in is inspect-only. Auto-repair used to start a second writer on
  // remount (500/500 → 492 / 33). TSA sealed the last Activity Sync; if
  // songs have drifted, tell Jake — do not copy, convert, or wipe.
  useEffect(() => {
    // "Open JakeTunes when this iPod is connected" (Device page options,
    // saved by the Device page as ui-state `optOpenOnConnect`) was
    // saved but never read (2026-10-17). On: the plug-in opens the Device
    // page — unless a sync, a rip or a modal is in flight (autoNavGuard).
    // Navigation only; nothing here touches the device.
    const openDeviceIfAsked = async () => {
      try {
        const r = await window.electronAPI.loadUiState()
        if (!r?.ok || r.state?.optOpenOnConnect !== true) return
        if (libStateRef.current.currentView === 'device' || autoNavBlocked()) return
        dispatch({ type: 'SET_VIEW', view: 'device' })
      } catch (err) {
        console.warn('[ipod-open-on-connect] skipped:', err)
      }
    }
    const onIpodMounted = async () => {
      void openDeviceIfAsked()
      try {
        const r = await window.electronAPI.inspectIpodTsaSeal?.()
        if (!r?.ok || !r.sealed || r.unmounted) return
        const missing = (r.target ?? 0) - (r.present ?? 0)
        if (r.drifted && missing > 0) {
          setNotice(
            missing === 1 ? '1 song is missing from the iPod. Sync to put it back.' : `${missing.toLocaleString()} songs are missing from the iPod. Sync to put them back.`,
            { kind: 'error', durationMs: 12000 },
          )
        }
      } catch (err) {
        console.warn('[ipod-tsa] inspect failed:', err)
      }
    }
    window.addEventListener('jaketunes-ipod-mounted', onIpodMounted)
    return () => window.removeEventListener('jaketunes-ipod-mounted', onIpodMounted)
  }, [])

  // Brief 197: ids of phone downloads this machine absorbed from the
  // sidecar (see absorbMobileImports below). Unioned into the hub-adoption
  // merge context and re-synced from each merge result, so the set main
  // persists via the ack is exactly the set the merge still protects.
  const absorbedImportIdsRef = useRef<Set<string>>(new Set())

  // 2026-10-20 ("i deleted it"): fingerprints of tracks that just LEFT the
  // library, held 15s. Main filters deleted phone downloads out of every
  // absorb (track-tombstones.ts), but it learns of a delete only when the
  // debounced save lands — a phone-import push inside that second would
  // otherwise absorb the song straight back. Deps declared above (libState, line 89).
  const goneFingerprintsRef = useRef<Map<string, number>>(new Map())
  const prevTracksForGoneRef = useRef<typeof libState.tracks | null>(null)
  useEffect(() => {
    const prev = prevTracksForGoneRef.current
    prevTracksForGoneRef.current = libState.tracks
    if (!prev || prev === libState.tracks) return
    const now = Date.now()
    for (const [fp, at] of goneFingerprintsRef.current) if (now - at > 15_000) goneFingerprintsRef.current.delete(fp)
    if (libState.tracks.length >= prev.length) return
    const ids = new Set(libState.tracks.map((t) => t.id))
    for (const t of prev) {
      const fp = typeof t.audioFingerprint === 'string' ? t.audioFingerprint : ''
      if (fp && !ids.has(t.id)) goneFingerprintsRef.current.set(fp, now)
    }
  }, [libState.tracks])

  // Phone Qobuz DOWNLOADS arriving from the NAS sidecar (main mirrors +
  // pushes every 5 minutes and once at boot). Absorb any track the library
  // doesn't have — by id AND path, so a row whose id was independently
  // taken by a desktop import is skipped (the mobile backend re-ids those
  // itself within a minute and the next push absorbs the corrected row).
  // ADD_IMPORTED_TRACKS + the debounced saveLibrary make the adoption
  // CANONICAL: it lands in library.json, publishes to the NAS, homemini
  // pulls it, and the mobile backend drops its now-redundant sidecar row.
  const absorbMobileImports = useCallback((rows: unknown[], overrides?: Record<string, { fp?: string; fields?: Record<string, string> }>) => {
    try {
      // The library hasn't loaded: anything absorbed now is wiped when it lands, and the row is
      // only offered again later. The pull below runs once it has.
      if (libStateRef.current.tracks.length === 0) return
      const existingIds = new Set(libStateRef.current.tracks.map((t) => t.id))
      const existingPaths = new Set(libStateRef.current.tracks.map((t) => t.path))
      const justDeleted = (fp: unknown) => typeof fp === 'string' && Date.now() - (goneFingerprintsRef.current.get(fp) ?? 0) < 15_000
      let eligible = (rows || []).filter((raw): raw is import('./types').Track => {
        const t = raw as { id?: unknown; path?: unknown; audioFingerprint?: unknown }
        return typeof t?.id === 'number' && typeof t?.path === 'string' &&
          !existingIds.has(t.id) && !existingPaths.has(t.path as string) && !justDeleted(t.audioFingerprint)
      })
      // Phone Get Info edits ride in with the absorb (boot-pull path): the
      // boot overlay ran BEFORE these tracks existed, so without this the
      // absorbed songs showed raw file tags until the next restart ("the
      // info didnt change from what i changed it to on mobile").
      if (overrides) {
        eligible = eligible.map((t) => {
          const entry = overrides[String(t.id)]
          if (!entry?.fields) return t
          const fp = `${(t.title || '').toLowerCase().trim()}|${(t.artist || '').toLowerCase().trim()}|${t.duration || 0}`
          if (entry.fp !== fp) return t
          return { ...t, ...entry.fields }
        })
      }
      if (eligible.length) {
        // Brief 197: register the absorbed ids so hub adoption protects
        // them. They ride the next adoption ack's protectedIds with the
        // 'absorbed:' prefix (see ../common/hub-catalog-merge.ts), keyed
        // on THIS absorb — the row's backend dateAdded predates any
        // adoption and cannot be the protection key. Without this, a hub
        // full snapshot that omits the id (a cross-lineage publish erased
        // it from the canonical before the canonical absorbed it) deletes
        // this replica's absorbed copy as a "real deletion".
        for (const t of eligible) absorbedImportIdsRef.current.add(String(t.id))
        // dateAdded arrives VERBATIM from the phone's import moment — the
        // absorbed songs slot into date-added history where they were
        // actually downloaded, never as the library's newest (Jake:
        // "they should not show up as the newest").
        console.log(`[phone-sync] absorbing ${eligible.length} phone download(s) into the library`)
        // Counted before the dispatch re-renders: the library as it was,
        // plus these (countInRecentlyAdded unions them).
        const landed = arrivalsMessage('phone', {
          landed: eligible.length,
          inRecentlyAdded: countInRecentlyAdded(eligible, libStateRef.current.tracks),
        })
        dispatch({ type: 'ADD_IMPORTED_TRACKS', tracks: eligible })
        // 2026-10-17: say they landed (and whether they ride the next
        // Activity Sync), and give their albums covers — phone downloads
        // used to arrive with no art pass at all.
        if (landed) setNotice(landed.message, { kind: landed.kind, durationMs: 7000 })
        const arrived = eligible
        window.setTimeout(() => fetchArtForArrivals(arrived, () => libStateRef.current.artworkMap, dispatch), 1500)
      }
    } catch (err) {
      console.error('[phone-imports absorb] crash-guard:', err)
    }
  }, [dispatch])

  // Mid-session pushes (mirror tick sees the sidecar change).
  useEffect(() => {
    const off = window.electronAPI.onMobileImportsUpdated?.((p) => absorbMobileImports(p.tracks))
    return () => { off?.() }
  }, [absorbMobileImports])

  // Boot-time absorb: PULL once the library is actually loaded. The old
  // boot PUSH raced this component's mount and vanished (2026-08-07 live).
  const importsPulledRef = useRef(false)
  useEffect(() => {
    if (importsPulledRef.current || libState.tracks.length === 0) return
    importsPulledRef.current = true
    window.electronAPI.getMobileImports?.().then((p) => absorbMobileImports(p.tracks, p.overrides)).catch(() => {})
  }, [libState.tracks.length, absorbMobileImports])

  // Phone song-info edits arriving MID-SESSION (main mirrors the NAS file
  // every 5 minutes and pushes fresh entries here). Same fingerprint rule as
  // the boot apply below: an entry only applies if its fp still matches the
  // track at that id — never on faith. The reducer coerces numeric fields.
  useEffect(() => {
    const off = window.electronAPI.onMobileOverridesUpdated?.((p) => {
      const updates: { id: number; field: string; value: string | boolean }[] = []
      const byId = new Map(libStateRef.current.tracks.map((t) => [String(t.id), t]))
      for (const [id, entry] of Object.entries(p.overrides || {})) {
        if (!entry || typeof entry !== 'object' || !entry.fields) continue
        const t = byId.get(id)
        if (!t) continue
        const fp = `${(t.title || '').toLowerCase().trim()}|${(t.artist || '').toLowerCase().trim()}|${t.duration || 0}`
        if (entry.fp !== fp) continue
        // Off-list phone genres never mask the desktop's shelf (genre-vocab.ts).
        for (const [field, value] of Object.entries(phoneOverlayFields(entry.fields as Record<string, string>))) {
          updates.push({ id: t.id, field, value })
        }
      }
      if (updates.length) {
        console.log(`[phone-sync] applying ${updates.length} field edit(s) from the phone live`)
        dispatch({ type: 'UPDATE_TRACKS', updates })
      }
    })
    return () => { off?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2026-10-20 — field values the user-edit journal decided (main/user-edits-sync.ts):
  // on the MacBook, a star or Get Info edit made on workmini; on workmini, the
  // MacBook's verdict on one. Ids only — the reducer coerces numeric fields.
  useEffect(() => {
    const off = window.electronAPI.onUserEditsApplied?.((p) => {
      const known = new Set(libStateRef.current.tracks.map((t) => t.id))
      const updates = (p.updates || []).filter((u) => known.has(u.id))
      if (updates.length) {
        console.log(`[user-edits] applying ${updates.length} field edit(s) from another Mac`)
        dispatch({ type: 'UPDATE_TRACKS', updates })
      }
    })
    return () => { off?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    Promise.all([
      window.electronAPI.loadTracks(),
      window.electronAPI.loadMetadataOverrides(),
      window.electronAPI.loadPlaylists(),
      window.electronAPI.loadUiState(),
      // 4.5.0-81 — 2-way star sync. Pulled alongside the other startup
      // reads so the first render of any list already shows mobile-set
      // stars without a re-render flash. Empty set if file missing.
      window.electronAPI.loadMobileStars?.().catch(() => ({ ok: false, trackIds: [] as string[] })),
      // Brief 121's phone playlists + phone adds used to be merged HERE, at
      // every launch — which re-added songs the Mac had since deleted. Main
      // now folds the phone's playlist edits in before load-playlists answers
      // (src/main/phone-playlist-sync.ts, newest edit wins per track) and
      // pushes later ones live through playlists-updated.
    ]).then(([dbResult, overridesResult, playlistsResult, uiResult, mobileStarsResult]) => {
      if (uiResult.ok && uiResult.state) {
        hydrateScrollCacheFromUiState(uiResult.state as Record<string, unknown>)
      }
      const tracks = dbResult.tracks || []
      const ipodPlaylists = dbResult.playlists || []

      // Apply saved metadata overrides.
      //
      // v2 entries carry a fingerprint ("title|artist|duration_ms") that
      // matches the track they were saved against. If the fingerprint no
      // longer matches the track at that ID, skip it — IDs shift when
      // the iTunesDB track set changes, and stale overrides were the
      // root cause of the hybrid-row metadata bug.
      //
      // v1 entries (no fingerprint, fields at top level) have no way to
      // be validated, so we ignore them rather than risk mis-applying.
      // Numeric override fields are persisted as strings (saveMetadataOverride
      // signature is value: string), but the Track interface declares them as
      // numbers. Coerce on apply so consumers don't have to wrap every read in
      // Number(). Existing JS coercion masked this for playCount/rating;
      // 4.0's lastPlayedAt/skipCount need correct types for arithmetic.
      const NUMERIC_OVERRIDE_FIELDS = new Set([
        'playCount', 'rating', 'duration', 'fileSize',
        'year', 'trackNumber', 'trackCount', 'discNumber', 'discCount',
        'lastPlayedAt', 'skipCount',
        'bpm', 'audioAnalysisAt',
      ])
      let appliedCount = 0, skippedStale = 0, skippedLegacy = 0
      if (overridesResult.ok && overridesResult.overrides) {
        const ov = overridesResult.overrides as Record<string, unknown>
        for (const t of tracks) {
          const entry = ov[String(t.id)] as { fp?: string; fields?: Record<string, string> } | undefined
          if (!entry || typeof entry !== 'object') continue
          if (!('fields' in entry) || !entry.fields) {
            skippedLegacy++
            continue
          }
          const fp = `${(t.title || '').toLowerCase().trim()}|${(t.artist || '').toLowerCase().trim()}|${t.duration || 0}`
          if (entry.fp !== fp) {
            skippedStale++
            continue
          }
          // The override payload is intentionally schema-loose — Cynthia
          // and the user can edit any of Track's stringy fields and
          // we replay them by name. Track is a closed interface so we
          // route through `unknown` to satisfy tsc; field names are
          // validated by Cynthia's emitter, not here.
          const tr = t as unknown as Record<string, unknown>
          for (const [field, value] of Object.entries(entry.fields)) {
            const coerced = NUMERIC_OVERRIDE_FIELDS.has(field) && typeof value === 'string'
              ? (Number(value) || 0)
              : value
            tr[field] = keepCounter(field, tr[field], coerced)
          }
          appliedCount++
        }
        if (skippedStale || skippedLegacy) {
          console.warn(`metadata overrides: applied ${appliedCount}, skipped ${skippedStale} stale and ${skippedLegacy} legacy entries`)
        }
      }
      // 4.5.0-81 — apply mobile-set stars on top of overrides. The
      // mobile-stars.json sidecar is the canonical truth-of-record for
      // binary star state across desktop ↔ mobile (Brief 054 on the
      // iOS side, hooked from save-metadata-override on desktop). Any
      // trackId in the set gets its rating bumped to ≥ 1 so the
      // existing Starred smart-playlist filter (rating > 0) and inline
      // star widget light up. This pass only RAISES, so multi-star desktop
      // ratings are preserved. Un-stars ("unstar everywhere", 2026-10-22) are
      // lowered in main — user-edits-sync.ts applyPhoneUnstars writes rating 0
      // through the override writer and pushes it here — and a song with a
      // newer tombstone is not in this set, so nothing re-raises it at boot.
      if (mobileStarsResult?.ok && Array.isArray(mobileStarsResult.trackIds) && mobileStarsResult.trackIds.length > 0) {
        const mobileStarred = new Set(mobileStarsResult.trackIds.map(String))
        let mobileBumped = 0
        for (const t of tracks) {
          if (mobileStarred.has(String(t.id))) {
            const cur = Number(t.rating) || 0
            if (cur < 1) {
              const tr = t as unknown as Record<string, unknown>
              tr.rating = 5
              mobileBumped++
            }
          }
        }
        if (mobileBumped > 0) {
          console.log(`[mobile-stars] applied ${mobileBumped} mobile-set stars on top of overrides (${mobileStarsResult.trackIds.length} total in sidecar)`)
        }
      }
      saveBase.adoptNextState(dbResult.loadSeq)
      dispatch({ type: 'SET_TRACKS', tracks })
      hubCatalogMayApply = true

      // Merge iPod playlists with user-saved playlists (only on first load).
      // Respect tombstones: if the user explicitly deleted an iPod-sourced
      // playlist in a previous session, don't re-add it from the iPod DB
      // on the next mount/load.
      const savedPlaylists: import('./types').Playlist[] =
        (playlistsResult.ok && playlistsResult.playlists) ? playlistsResult.playlists : []

      const tombstones = new Set<string>(
        Array.isArray(uiResult?.state?.deletedIpodPlaylistNames)
          ? uiResult.state.deletedIpodPlaylistNames as string[]
          : []
      )
      dispatch({ type: 'LOAD_DELETED_IPOD_PLAYLISTS', names: Array.from(tombstones) })
      if (ipodPlaylists.length > 0) {
        const savedNames = new Set(savedPlaylists.map(p => p.name))
        const merged = [...savedPlaylists]
        for (const ip of ipodPlaylists) {
          if (savedNames.has(ip.name)) continue
          if (tombstones.has(ip.name)) continue  // user explicitly deleted this one
          merged.push({
            id: `ipod-${ip.name.toLowerCase().replace(/\s+/g, '-')}`,
            name: ip.name,
            trackIds: ip.trackIds,
          })
        }
        dispatch({ type: 'LOAD_PLAYLISTS', playlists: merged })
      } else {
        dispatch({ type: 'LOAD_PLAYLISTS', playlists: savedPlaylists })
      }
      // Restore UI state
      if (uiResult.ok && uiResult.state) {
        const ui = uiResult.state
        if (typeof ui.sidebarWidth === 'number') setSidebarWidth(ui.sidebarWidth)
        // Reopen on the page you were on, with the SAME step Back / Forward use
        // to re-enter a history entry (nav-history.ts restoreActionFor): an
        // album page comes back as that album (its key is saved below), an
        // artist page as that artist, a playlist as that playlist. First open
        // (no saved view) lands on Home, the welcome dashboard; the hidden
        // Record Store placeholder (Brief 037) reopens on Songs (4.5.0-63).
        //
        // Until 2026-10-30 this replayed the view by NAME, then VIEW_PLAYLIST
        // for whatever activePlaylistId was saved — an id that lingers in the
        // state long after you leave the playlist. Reopening the window from
        // an album page therefore landed on a playlist visited earlier, behind
        // an album entry with no album under it: Back could only reach Albums.
        // Jake: "page memory sucks … no way of going back to the Perfecth page."
        // A session saved on a retired shop page reopens where
        // nav-history.ts retiredShopView says (savedLocation reads it).
        // A concert, mixtape, iPod playlist or mix page reopens on its own subject
        // (Project Fluidity P0-4, 2026-12-02: a concert reopened as "This live album is no
        // longer available.", an iPod playlist as Songs, a mix as an empty page). A mix is
        // rebuilt from its saved songs; with none left, the page falls back to the Home.
        const savedLoc = savedLocation(ui)
        if (savedLoc.view === 'mix-detail' && savedLoc.detailKey) {
          const mix = mixFromSaved(ui.openMix, tracks)
          if (mix && mix.id === savedLoc.detailKey) openMix(mix, 'home')
        }
        dispatch(restoreActionFor(enterSubjectOf(savedLoc)))
        // The Songs sort as it was saved — Original Order (null) included (V7).
        const savedSort = savedSongsSort(ui)
        if (savedSort !== undefined) dispatch({ type: 'SET_SORT_STATE', sort: savedSort })
        // Column state: PRIME the shared cache first, then fire the event.
        //
        // The event alone never worked on a cold launch. We are inside the
        // startup load here, so this component is still rendering
        // <SplashScreen/> (see the `!uiReady` return) and SongsView — which
        // owns the listener — is not mounted. The event went into an empty
        // room, SongsView later seeded from its hardcoded defaults, and its
        // save effect then wrote those defaults over the user's real layout.
        // That is why bpm/camelotKey vanished on every restart while
        // ui-state.json still listed them in columnOrder.
        //
        // Priming a module-scope cache that SongsView seeds from is
        // order-independent, so it works whenever the view mounts. The event
        // stays for live updates.
        // Each list's own columns (2026-12-13), before any table mounts.
        if (ui.columnsByScreen) primeScreenColumns(ui.columnsByScreen)
        if (ui.colWidthMap || ui.hiddenCols || ui.columnOrder) {
          primeColumnCacheFromUiState({
            colWidthMap: ui.colWidthMap, hiddenCols: ui.hiddenCols, columnOrder: ui.columnOrder, colsV: ui.colsV,
          })
          window.dispatchEvent(new CustomEvent('jaketunes-restore-columns', {
            detail: { colWidthMap: ui.colWidthMap, hiddenCols: ui.hiddenCols, columnOrder: ui.columnOrder, colsV: ui.colsV }
          }))
        }
      } else {
        dispatch({ type: 'SET_VIEW', view: 'home' })
      }
      setUiReady(true)
      // Load artwork map, then auto-fetch any missing album art in background
      if (typeof window.electronAPI.loadArtworkMap === 'function') {
        window.electronAPI.loadArtworkMap().then((r) => {
          if (!r?.ok) return
          const map = r.map || {}
          dispatch({ type: 'SET_ARTWORK_MAP', map })

          // 4.4.12: ONE-SHOT EMBEDDED-ART BACKFILL — deferred so first paint
          // never waits on parseFile across the whole library. Fire-and-forget
          // after an idle window; views resolve disk misses on demand.
          const scheduleIdle = typeof requestIdleCallback === 'function'
            ? (cb: () => void, ms: number) => requestIdleCallback(cb, { timeout: ms })
            : (cb: () => void, ms: number) => window.setTimeout(cb, Math.min(ms, 32))
          scheduleIdle(() => {
            void (async () => {
              try {
                const status = await window.electronAPI.artworkBackfillStatus?.()
                if (!status?.ok || status.done) return
                const candidates = tracks
                  .filter(t => t.artist && t.album && t.path)
                  .map(t => ({ path: t.path, artist: t.artist, album: t.album }))
                if (candidates.length === 0) return
                const result = await window.electronAPI.backfillEmbeddedArtwork(candidates)
                if (result?.ok && result.artwork) {
                  for (const a of result.artwork) {
                    dispatch({ type: 'ADD_ARTWORK', key: a.key, hash: a.hash })
                  }
                }
              } catch { /* backfill best-effort */ }
            })()
          }, 12_000)

          // Missing-art enrichment: disk resolve first (cheap), then a tiny
          // capped network sample. Pre-fix walked EVERY missing album sequentially
          // at launch — thousands of fetchAlbumArt IPCs pinned the main process.
          if (startupNetworkArtStarted) return
          startupNetworkArtStarted = true
          scheduleIdle(() => {
            const albums = new Map<string, { artist: string; album: string }>()
            for (const t of tracks) {
              if (t.artist && t.album) {
                const k = `${t.artist.toLowerCase().trim()}|||${t.album.toLowerCase().trim()}`
                if (!albums.has(k)) albums.set(k, { artist: t.artist, album: t.album })
              }
            }
            const missing: { artist: string; album: string }[] = []
            for (const [k, v] of albums) {
              if (!map[k]) missing.push(v)
            }
            if (missing.length === 0) return
            queueArtworkResolutions(missing.slice(0, 48), dispatch)
            const networkBatch = missing.slice(0, STARTUP_NETWORK_ART_CAP)
            void (async () => {
              for (let i = 0; i < networkBatch.length; i += STARTUP_NETWORK_ART_CONCURRENCY) {
                const chunk = networkBatch.slice(i, i + STARTUP_NETWORK_ART_CONCURRENCY)
                await Promise.all(chunk.map(async ({ artist, album }) => {
                  try {
                    const result = await window.electronAPI.fetchAlbumArt(artist, album)
                    if (result.ok && result.key && result.hash) {
                      dispatch({ type: 'ADD_ARTWORK', key: result.key, hash: result.hash })
                    }
                  } catch { /* ignore individual failures */ }
                }))
                await new Promise(r => window.setTimeout(r, 400))
              }
            })()
          }, 8_000)
        }).catch(() => {})
      }
      // 4.4.41: Music Man library summary now includes skipCount signals.
      // Jake: "music man should know that if i have no plays on a song....
      // that doesnt mean i didnt skip it." Previously the context was just
      // top artists by track count + top genres — Music Man had no way to
      // tell the difference between "Jake never heard this" and "Jake
      // skipped this every time it came on." Both showed playCount: 0.
      //
      // New profile dimensions:
      //   • topArtistsByTracks  — what's in the library (catalog signal)
      //   • topArtistsByPlays   — what Jake actually engages with
      //   • topArtistsBySkips   — what Jake actively rejects
      //   • heardButSkipped     — artists with skips>0 AND plays==0
      //                           ("Jake's heard it; he just doesn't want it")
      //   • activeDislikeTracks — specific tracks with skipCount≥3 AND
      //                           playCount==0 (a strong "don't recommend")
      //
      // Plus an explicit NOTE telling Music Man not to treat playCount==0
      // as "unfamiliar" without checking the skip signals.
      const artistsByTracks: Record<string, number> = {}
      const artistsByPlays: Record<string, number> = {}
      const artistsBySkips: Record<string, number> = {}
      const heardButSkipped = new Set<string>()
      const activeDislikeTracks: string[] = []
      const genres: Record<string, number> = {}
      for (const t of tracks) {
        const a = t.artist
        const plays = Number((t as { playCount?: number }).playCount) || 0
        const skips = Number((t as { skipCount?: number }).skipCount) || 0
        if (a) {
          artistsByTracks[a] = (artistsByTracks[a] || 0) + 1
          artistsByPlays[a] = (artistsByPlays[a] || 0) + plays
          artistsBySkips[a] = (artistsBySkips[a] || 0) + skips
          if (skips > 0 && plays === 0) heardButSkipped.add(a)
        }
        if (t.genre) genres[t.genre] = (genres[t.genre] || 0) + 1
        if (skips >= 3 && plays === 0 && t.title) {
          activeDislikeTracks.push(`"${t.title}" by ${a || 'Unknown'}`)
        }
      }
      const fmtPairs = (rec: Record<string, number>, n: number) =>
        Object.entries(rec)
          .filter(([, c]) => c > 0)
          .sort((a, b) => b[1] - a[1])
          .slice(0, n)
          .map(([name, c]) => `${name} (${c})`)
          .join(', ')
      const topByTracks = fmtPairs(artistsByTracks, 50)
      const topByPlays = fmtPairs(artistsByPlays, 30)
      const topBySkips = fmtPairs(artistsBySkips, 20)
      const heardSkippedList = Array.from(heardButSkipped).sort().slice(0, 30).join(', ')
      const dislikedTracksList = activeDislikeTracks.slice(0, 30).join(', ')
      const topGenres = fmtPairs(genres, 20)

      const ctxParts: string[] = [
        `${tracks.length} total tracks.`,
        `Top artists by track count: ${topByTracks}`,
        `Top genres: ${topGenres}`,
      ]
      if (topByPlays) ctxParts.push(`Most-played artists (engagement signal — total playCount across their tracks): ${topByPlays}`)
      if (topBySkips) ctxParts.push(`Most-skipped artists (rejection signal — total skipCount across their tracks): ${topBySkips}`)
      if (heardSkippedList) ctxParts.push(`Heard-but-skipped artists (skipCount > 0, playCount == 0 — the user has heard them and chosen NOT to play through): ${heardSkippedList}`)
      if (dislikedTracksList) ctxParts.push(`Specific actively-rejected tracks (skipped ≥3 times AND never played through): ${dislikedTracksList}`)
      ctxParts.push(
        `IMPORTANT REASONING NOTE: A track with playCount == 0 is NOT necessarily unfamiliar to the user. Always check skipCount first. If a track or artist appears in the "Heard-but-skipped" or "actively-rejected" lists above, the user has heard it and chosen to skip — do not surface it as a "discovery" or "you should try this." The true preference signal is roughly (playCount − 0.5 × skipCount), not playCount alone.`
      )
      window.electronAPI.setLibraryContext(ctxParts.join('\n'))
    }).catch((err) => {
      console.error('Failed to load tracks:', err)
    })
  }, [dispatch])

  // Persist playlists whenever they change
  const playlistsLoaded = useRef(false)
  useEffect(() => {
    if (!playlistsLoaded.current) {
      if (libState.playlists.length > 0 || libState.tracks.length > 0) playlistsLoaded.current = true
      return
    }
    window.electronAPI.savePlaylists(libState.playlists)
  }, [libState.playlists])

  // Playlist hub push (2026-08-28, final-form sync): the main process
  // converged with homemini and adopted new state — swap the list in
  // place. The echo save this triggers diffs clean against the already-
  // adopted cache, so nothing loops and nothing tombstones.
  useEffect(() => {
    return window.electronAPI.onPlaylistsUpdated(({ playlists }) => {
      if (Array.isArray(playlists)) {
        dispatch({ type: 'LOAD_PLAYLISTS', playlists: playlists as Playlist[] })
      }
    })
  }, [dispatch])

  // Persist library (tracks + playlists) whenever tracks change (debounced)
  const libTracksRef = useRef(libState.tracks)
  libTracksRef.current = libState.tracks
  const libraryLoaded = useRef(false)
  const librarySaveRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Hub version whose merged tracks are in memory but not yet confirmed on
  // disk. Cleared only when a save of exactly those ids returns ok.
  const pendingHubAdopt = useRef<{ version: string; idKey: string; protectedIds: string[] } | null>(null)

  // Project Fluidity Step 3 (2026-12-02): a save is packed into library.json's bytes off this
  // thread (libraryPack.ts) and main forwards them to its save worker. One save is in flight at
  // a time; while it is, only the NEWEST waiting save is kept (each save is the whole library,
  // so an older waiting one holds nothing the newer one lacks). Saves reach main in the order
  // they were made, and main runs them in that order.
  interface SaveJob { run: () => Promise<void>; sent: Promise<void> }
  const saveInFlight = useRef<SaveJob | null>(null)
  const saveWaiting = useRef<SaveJob | null>(null)
  const saveTimerFire = useRef<(() => void) | null>(null)

  function makeSaveJob(tracks: typeof libState.tracks, playlists: typeof libState.playlists, built: ReturnType<typeof saveBase.forSave>): SaveJob {
    let markSent: () => void = () => undefined
    const sent = new Promise<void>((resolve) => { markSent = resolve })
    const run = async (): Promise<void> => {
      try {
        const launched = pendingHubAdopt.current
        // Fourth arg, not third: third is `force` and would bypass the shrink
        // refusal. An adoption save must not unlink audio for the rows it drops.
        const adoption = launched != null
        const bytes = await packLibrary(tracks, playlists)
        const answer = bytes
          ? window.electronAPI.saveLibraryBytes(bytes, { adoption, baseSeq: built.baseSeq })
          : window.electronAPI.saveLibrary(tracks, playlists, undefined, adoption, built.baseSeq)
        markSent()   // handed to main: it is on the save chain now
        const r = await answer
        if (r.ok) saveBase.landed(tracks, r.seq)
        else if (r.error === 'external-write-conflict') void keepEditsAfterConflict({ ...built, tracks })
        if (r.ok && (r.preservedOrphanCount ?? 0) > 0) {
          setPreservedOrphanBanner(r.preservedOrphanCount ?? 0)
        }
        const ack = ackVersionAfterSave({
          ok: r.ok === true,
          savedIdKey: trackIdKey(tracks.map((t) => t.id)),
          launched,
          current: pendingHubAdopt.current,
        })
        if (ack) {
          const protectedIds = pendingHubAdopt.current?.protectedIds
          pendingHubAdopt.current = null
          void window.electronAPI.hubCatalogAdopted?.({ version: ack, protectedIds })
        }
      } catch { /* the save failed in transit: the list stays as it is and the next change saves it */ } finally {
        markSent()
      }
    }
    return { run, sent }
  }

  function startSave(job: SaveJob): void {
    saveInFlight.current = job
    void job.run().finally(() => {
      if (saveInFlight.current === job) saveInFlight.current = null
      const next = saveWaiting.current
      saveWaiting.current = null
      if (next) startSave(next)
    })
  }

  // When the oldest change not yet sent was made: a save goes out no later than
  // SAVE_MAX_WAIT_MS after it, however fast changes keep coming (librarySaveTiming.ts).
  const savePendingSince = useRef<number | null>(null)
  function scheduleLibrarySave(tracks: typeof libState.tracks, playlists: typeof libState.playlists) {
    if (librarySaveRef.current) clearTimeout(librarySaveRef.current)
    // The list this one was built on, taken with it (librarySaveBase.ts).
    const built = saveBase.forSave()
    const now = Date.now()
    if (savePendingSince.current === null) savePendingSince.current = now
    const fire = (): void => {
      librarySaveRef.current = null
      saveTimerFire.current = null
      savePendingSince.current = null
      const job = makeSaveJob(tracks, playlists, built)
      if (saveInFlight.current) saveWaiting.current = job
      else startSave(job)
    }
    saveTimerFire.current = fire
    librarySaveRef.current = setTimeout(fire, saveDelay(now, savePendingSince.current))
  }

  // Quit (main's before-quit): the save still in its debounce goes now, a waiting save goes
  // without waiting for the one in flight (main's chain keeps their order), and main hears
  // once both are in its hands. Before this, a quit inside the debounce lost that last change.
  useEffect(() => window.electronAPI.onLibrarySaveFlush?.(() => {
    void (async () => {
      if (librarySaveRef.current) { clearTimeout(librarySaveRef.current); librarySaveRef.current = null }
      const fire = saveTimerFire.current
      if (fire) fire()
      const waiting = saveWaiting.current
      if (waiting) { saveWaiting.current = null; void waiting.run() }
      await Promise.all([saveInFlight.current?.sent, waiting?.sent])
      window.electronAPI.librarySaveFlushed()
    })()
  }), [])

  // A save refused for another writer's changes: after the reload it set off, its edits go on
  // the fresh copy, and the merged list is saved like any other change (common/library-edit-merge.ts).
  // The list on screen is what carries the edits: a reload merges onto it, and a refused save's
  // edits go back onto it only if a reload had to put disk's values over them.
  async function keepEditsAfterConflict(save: Parameters<typeof saveBase.afterRefusal>[0]) {
    await saveBase.afterReload()
    // The reload's list isn't rendered yet, so the refs still hold the old one: the tracks
    // effect handles this refusal on the rendered state (saveBase.takeQueued), then saves it.
    if (saveBase.renderPending()) { saveBase.queueRefused(save); return }
    // Nothing dispatched since the last render: the refs are the state.
    const back = saveBase.afterRefusal(save, libTracksRef.current, noteMergeRefused)
    if (back) {
      console.log('[save-library] another writer saved first: this Mac\'s edits put back on the list')
      saveBase.willRender()
      dispatch({ type: 'SET_TRACKS', tracks: back })
      return   // the new state schedules its own save
    }
    // Refused for a read the list hasn't taken in yet (main removed songs, say): take it in first.
    if (saveBase.stillOn(save.baseSeq)) await reloadKeepingEdits()
    if (saveBase.renderPending()) return   // the reload's render saves the list
    // Saved again on the new base (never on the refused one, which would only be refused again).
    if (!saveBase.stillOn(save.baseSeq)) scheduleLibrarySave(libTracksRef.current, libStateRef.current.playlists)
  }

  /** Read the disk copy and merge it with the list on screen (librarySaveBase.ts reloadOnto). */
  async function reloadKeepingEdits(): Promise<void> {
    const r = await window.electronAPI.loadTracks().catch(() => null)
    if (!r?.tracks) return
    const kept = saveBase.reloadOnto(libTracksRef.current, r.tracks, r.loadSeq, pbStateRef.current.nowPlaying?.id, noteMergeRefused)
    if (kept) {
      if (kept.changed) { saveBase.willRender(); dispatch({ type: 'SET_TRACKS', tracks: kept.tracks }) }
      return
    }
    saveBase.reloadFellBack()
    saveBase.adoptNextState(r.loadSeq)
    dispatch({ type: 'SET_TRACKS', tracks: r.tracks })
  }

  // 2026-10-08 hub catalog (replicas): merge homemini's upserts/removals into
  // the live library. The version is acked only after the save that contains
  // it returns ok — a refused save (locked, shrink, conflict) or a quit
  // inside the debounce leaves the cursor so the next poll retries.
  useEffect(() => {
    const off = window.electronAPI.onHubCatalogUpdated?.((p) => {
      if (!hubCatalogMayApply) return
      // Merge against the CURRENT list (ref, not a stale closure) and hand the
      // result to SET_TRACKS — LibraryContext itself stays untouched.
      const r = mergeHubCatalog(libTracksRef.current, {
        full: p.full, version: p.version,
        upserts: p.upserts as import('../common/hub-catalog-merge').HubTrackLike[],
        removedIds: p.removedIds,
      }, {
        seenIds: p.seenIds,
        // Brief 197: union the persisted protectedIds with the imports
        // this session absorbed (prefixed) — the merge's result set,
        // acked below, is what main persists for the next round.
        protectedIds: [
          ...(p.protectedIds ?? []),
          ...[...absorbedImportIdsRef.current].map((id) => `${ABSORBED_IMPORT_PREFIX}${id}`),
        ],
        adoptedAt: p.adoptedAt,
      })
      const decision = hubAdoptAfterMerge({
        changed: r.changed,
        ignoredReason: r.ignoredReason,
        hasUnpersistedMerge: pendingHubAdopt.current != null,
      })
      if (decision === 'hold') {
        console.log(`[hub-catalog] holding ${p.version} (${r.ignoredReason ?? 'unpersisted'}) — next poll retries`)
        return
      }
      // Brief 197: adopt the merge's surviving absorbed set (an explicit
      // removal or a local delete prunes it there first).
      absorbedImportIdsRef.current = new Set(
        r.protectedIds
          .filter((x) => x.startsWith(ABSORBED_IMPORT_PREFIX))
          .map((x) => x.slice(ABSORBED_IMPORT_PREFIX.length)),
      )
      if (decision === 'ack-now') {
        // Nothing in the track list changed, but a replica-local song may
        // have just become protected. Persist that set with the ack or the
        // next full snapshot (adoptedAt moved forward) drops it.
        void window.electronAPI.hubCatalogAdopted?.({ version: p.version, protectedIds: r.protectedIds })
        return
      }
      pendingHubAdopt.current = {
        version: p.version,
        idKey: trackIdKey(r.tracks.map((t) => t.id)),
        protectedIds: r.protectedIds,
      }
      if (r.changed) {
        console.log(`[hub-catalog] merged ${p.full ? 'FULL' : 'delta'} ${p.version}: +${r.added} ~${r.updated} -${r.removed}`)
        dispatch({ type: 'SET_TRACKS', tracks: r.tracks })
      }
      scheduleLibrarySave(r.tracks, libStateRef.current.playlists)
    })
    return () => { off?.() }
  }, [dispatch])
  useEffect(() => {
    saveBase.noteState(libState.tracks)
    // A refusal that came in before this render: its edits go on the state as rendered (librarySaveBase.ts).
    const back = saveBase.takeQueued(libState.tracks, noteMergeRefused)
    if (back) {
      saveBase.willRender()
      dispatch({ type: 'SET_TRACKS', tracks: back })
      return   // that state saves itself
    }
    if (!libraryLoaded.current) {
      if (libState.tracks.length > 0) libraryLoaded.current = true
      return
    }
    scheduleLibrarySave(libState.tracks, libState.playlists)
  }, [libState.tracks, libState.playlists])

  // Save UI state on changes (debounced). Merges into the existing
  // ui-state file instead of overwriting it, because SongsView writes
  // colWidthMap/hiddenCols separately via the save-columns event.
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The subjects kept in module stores, so a concert / mixtape / iPod playlist / mix page is
  // saved as itself (nav-history.ts savedLocation reads detailKey back).
  const concertKey = useSyncExternalStore(subscribeConcertKey, getConcertKey)
  const mixtapeId = useSyncExternalStore(subscribeMixtapes, getMixtapeId)
  const ipodPlaylistKey = useSyncExternalStore(subscribeOpenIpodPlaylist, getOpenIpodPlaylistKey)
  const mixId = useSyncExternalStore(subscribeActiveMix, getActiveMixId)
  const detailKey = locationOf(libState, { concertKey, mixtapeId, ipodPlaylistKey, mixId }).detailKey
  useEffect(() => {
    if (!uiReady) return
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    saveTimeoutRef.current = setTimeout(() => {
      // Only this page's own keys, as a patch (common/ui-state-patch.ts): until 2026-12-02
      // it saved a loaded copy of the WHOLE file, which undid any write that landed in
      // between (a scroll flush, the column layout) — Project Fluidity P0-2.
      const uiState: Record<string, unknown> = {
        sidebarWidth,
        currentView: libState.currentView,
        // The subjects of the pages that have one, so the saved page reopens
        // as ITSELF (nav-history.ts savedLocation reads each only for the
        // view that was showing — they linger in the state after you leave).
        pendingAlbumKey: libState.pendingAlbumKey,
        activeArtist: libState.activeArtist,
        activePlaylistId: libState.activePlaylistId,
        activeSmartPlaylist: libState.activeSmartPlaylist,
        sortColumn: libState.sortColumn,
        sortDirection: libState.sortDirection,
        deletedIpodPlaylistNames: Array.from(libState.deletedIpodPlaylistNames),
        detailKey,
      }
      // A mix isn't in the library: its songs go with it, so a relaunch can rebuild it.
      if (libState.currentView === 'mix-detail') uiState.openMix = savedMixOf(getActiveMix())
      void window.electronAPI.patchUiState({ set: uiState }).catch(() => undefined)
    }, 500)
  }, [uiReady, sidebarWidth, libState.currentView, libState.pendingAlbumKey, libState.activeArtist, libState.activePlaylistId, libState.activeSmartPlaylist, libState.sortColumn, libState.sortDirection, libState.deletedIpodPlaylistNames, detailKey])

  // Expose saveUiState for SongsView to piggyback column state
  useEffect(() => {
    const handler = (e: Event) => {
      const { colWidthMap, hiddenCols, columnOrder, colsV } = (e as CustomEvent).detail
      // The column layout's own keys, as a patch (P0-2): never a re-save of a loaded copy.
      const set: Record<string, unknown> = { colWidthMap, hiddenCols, columnOrder }
      if (colsV !== undefined) set.colsV = colsV
      void window.electronAPI.patchUiState({ set }).catch(() => undefined)
    }
    window.addEventListener('jaketunes-save-columns', handler)
    return () => window.removeEventListener('jaketunes-save-columns', handler)
  }, [])

  // If the track that's currently playing gets deleted from the library,
  // stop playback. The DELETE_TRACKS reducer only removes the track from
  // state.tracks — it doesn't touch PlaybackContext, and the underlying
  // Howl keeps streaming audio from the now-ghost source. This effect
  // watches for the disappearance and hard-stops (unloads) the Howl.
  useEffect(() => {
    const playingId = pbState.nowPlaying?.id
    if (playingId == null) return
    const stillExists = libState.tracks.some(t => t.id === playingId)
    if (!stillExists) noteEnding('interrupted')
    if (!stillExists) stopPlayback()
  }, [libState.tracks, pbState.nowPlaying, stopPlayback])

  // Track accumulated error count across a single rip session.
  const ripErrorsRef = useRef(0)
  const ripHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Global file-import progress listener. When the user drops
  // FLAC/WAV/folder contents onto the app, main emits per-file
  // progress events; mirror them into the activity store so the
  // LCD pill shows 'Importing N/M' just like a CD rip.
  const importHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const cleanup = window.electronAPI.onImportProgress((progress) => {
      import('./activity').then(a => {
        const active = progress.current < progress.total
        a.setRip({
          active,
          current: progress.current,
          total: progress.total,
          trackTitle: progress.title || '',
          errors: 0,
        })
        if (!active) {
          if (importHideTimerRef.current) clearTimeout(importHideTimerRef.current)
          importHideTimerRef.current = setTimeout(() => a.setRip(null), 4000)
        }
      }).catch(() => {})
    })
    return cleanup
  }, [])

  // Global sync-progress listener. DeviceView's sync handlers seed an
  // initial "Preparing..." state into the activity store, but the
  // per-file + db-write progress during an active sync comes from the
  // main process as 'sync-progress' events. Refine the store's `step`
  // text to show real numbers ("Copying 12/30 to iPod — <title>")
  // instead of a perpetually indeterminate pulse.
  useEffect(() => {
    // 4.5.0-109: auto-clear the activity pill when the sync genuinely
    // ends. Pre-fix the 'iTunesDB written' message stuck forever for
    // auto-syncs (DeviceView's 4-sec timeout only runs for manual ones),
    // which is why Jake saw "Syncing..." after sync was actually done.
    // We clear after the same 4-sec dwell so the user sees the final
    // status briefly, then the pill drops.
    let clearTimer: ReturnType<typeof setTimeout> | null = null
    const cleanup = window.electronAPI.onSyncProgress((progress) => {
      if (clearTimer) { clearTimeout(clearTimer); clearTimer = null }
      // The device page's phase strip reads every event as-is (Activity
      // Sync front end); the LCD text below is unchanged.
      ingestSyncEvent(progress)
      import('./activity').then(a => {
        if (progress.phase === 'copy') {
          a.setSync({
            active: true,
            // Plain words (2026-11-19): a song's name, never the engine's working sentence.
            step: progress.total > 0
              ? `Copying ${progress.current.toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}${songTitleOnly('copy', progress.title) ? ' — ' + songTitleOnly('copy', progress.title) : ''}`
              : 'Copying to the iPod…',
            current: progress.current,
            total: progress.total,
            leftEnds: progress.leftEnds,
            at: Date.now(),
          })
        } else if (progress.phase === 'preflight') {
          a.setSync({
            active: true,
            step: 'Getting ready…',
            current: progress.current,
            total: progress.total,
            leftEnds: progress.leftEnds,
            at: Date.now(),
          })
        } else if (progress.phase === 'verify') {
          // Landing-proof + TSA are the longest stretch of an activity
          // sync; no auto-clear here — DeviceView's terminal status
          // always replaces this step.
          a.setSync({ active: true, step: 'Checking the iPod…' })
        } else if (progress.phase === 'db') {
          const done = progress.current >= progress.total
          a.setSync({
            active: true,
            step: done ? 'Song list written' : 'Writing the song list…',
          })
          if (done) {
            clearTimer = setTimeout(() => { a.setSync(null) }, 4000)
          }
        } else if (progress.phase === 'cancelled') {
          a.setSync({ active: true, step: 'Sync stopped' })
          clearTimer = setTimeout(() => { a.setSync(null) }, 3000)
        } else if (progress.phase === 'error') {
          a.setSync({
            active: true,
            step: syncFailureCopy(progress.title || '').happened,
          })
          clearTimer = setTimeout(() => { a.setSync(null) }, 8000)
        }
      }).catch(() => {})
    })
    return () => { if (clearTimer) clearTimeout(clearTimer); cleanup() }
  }, [])

  // Round Trip (6.0): the iPod brought home offline listens. Apply the
  // absolute play-count/last-played updates through the normal reducer +
  // debounced save flow, and say so in the pill. Main already deduped,
  // delta'd, and ledgered — this is pure application.
  useEffect(() => {
    const cleanup = window.electronAPI.onIpodRoundTrip?.((payload) => {
      if (payload.updates.length > 0) {
        // Reducer's action type carries string values; NUMERIC_FIELDS
        // coerces playCount/lastPlayedAt back to numbers on apply.
        // The one-time repair (Brief 283) read the saved library: a play this window hasn't saved yet stays.
        const held = payload.summary.restored ? new Map(libStateRef.current.tracks.map(t => [t.id, t as unknown as Record<string, unknown>])) : null
        dispatch({ type: 'UPDATE_TRACKS', updates: payload.updates.map(u => ({ ...u, value: String(held ? keepCounter(u.field, held.get(u.id)?.[u.field], u.value) : u.value) })) })
      }
      import('./activity').then(a => {
        const s = payload.summary
        if (s.restored) {
          a.setNotice(`Put back ${s.plays.toLocaleString()} iPod play${s.plays === 1 ? '' : 's'} that had gone missing.`, { kind: 'success', durationMs: 8000 })
          return
        }
        a.setNotice(`iPod brought home ${s.plays} play${s.plays === 1 ? '' : 's'} across ${s.tracks} song${s.tracks === 1 ? '' : 's'}`,
          { kind: 'success', durationMs: 6000 })
      }).catch(() => {})
    })
    return () => { cleanup?.() }
  }, [dispatch])

  // Global CD-rip progress listener. Lives at the App level so it survives
  // when the user navigates away from the CD Import view mid-rip — the
  // main process keeps ripping regardless, and tracks continue to appear
  // in the library one by one as each finishes. ADD_IMPORTED_TRACKS
  // dedupes by id, so the final batched return from ripCdTracks is a
  // no-op if we've already streamed everything in here.
  //
  // Also mirrors progress into the activity store so the LCD pill in
  // the toolbar can surface it.
  useEffect(() => {
    const cleanup = window.electronAPI.onCdRipProgress((progress) => {
      if (progress.track) {
        dispatch({ type: 'ADD_IMPORTED_TRACKS', tracks: [progress.track as import('./types').Track] })
      }
      import('./views/CDImportView').then(m => m.noteCdRipProgress(progress)).catch(() => {})
      if (progress.error) ripErrorsRef.current += 1
      if (progress.current === 0 && progress.total === 0) ripErrorsRef.current = 0
      const active = progress.current < progress.total
      import('./activity').then(a => a.setRip({
        active,
        current: progress.current,
        total: progress.total,
        trackTitle: progress.trackTitle || '',
        errors: ripErrorsRef.current,
      })).catch(() => {})
      // Auto-clear a few seconds after the rip finishes so the LCD
      // isn't permanently stuck on "Import complete".
      if (!active) {
        if (ripHideTimerRef.current) clearTimeout(ripHideTimerRef.current)
        ripHideTimerRef.current = setTimeout(() => {
          import('./activity').then(a => a.setRip(null)).catch(() => {})
          ripErrorsRef.current = 0
        }, 6000)
      }
    })
    return cleanup
  }, [dispatch])

  useEffect(() => {
    const cleanup = window.electronAPI.onMenuAction((action: string) => {
      // "punkPod: 10 picks to review" (2026-11-09): the notification opens that iPod's list
      const pickedIpod = parseOpenIpodListAction(action)
      if (pickedIpod) { dispatch({ type: 'VIEW_SMART_PLAYLIST', id: ipodListPlaylistId(pickedIpod) as SmartPlaylistId }); return }
      switch (action) {
        case 'play-pause': if (!radioTransportNow('play-pause')) togglePlayPause(); break
        // Distinct, idempotent pause / play — sent by pause-for-calls (main)
        // through the same media-key path a hardware key uses. A call turns the Radio off too.
        case 'pause': if (isPlayingRef.current) noteAutoPause(); if (!radioTransportNow('play-pause') && isPlayingRef.current) togglePlayPause(); break
        case 'play': if (!isPlayingRef.current) togglePlayPause(); break
        case 'next-track': if (!radioTransportNow('next')) nextTrack(); break
        case 'prev-track': if (!radioTransportNow('previous')) prevTrack(); break
        case 'volume-up': setVolume(stepVolume(pbStateRef.current.volume, 1)); break
        case 'volume-down': setVolume(stepVolume(pbStateRef.current.volume, -1)); break
        case 'get-info': window.dispatchEvent(new Event('jaketunes-get-info')); break
        case 'new-playlist': window.dispatchEvent(new Event('jaketunes-new-playlist')); break
        case 'import-files': window.dispatchEvent(new Event('jaketunes-import-files')); break
        case 'show-now-playing': window.dispatchEvent(new Event('jaketunes-show-now-playing')); break
        case 'star-current-song': starNowPlayingRef.current(); break
        // Go → ⌘1–⌘6 (common/keymap.ts), plus Genres.
        case 'view-home': dispatch({ type: 'SET_VIEW', view: 'home' }); break
        case 'view-songs': dispatch({ type: 'SET_VIEW', view: 'songs' }); break
        case 'view-artists': dispatch({ type: 'SET_VIEW', view: 'artists' }); break
        case 'view-albums': dispatch({ type: 'SET_VIEW', view: 'albums' }); break
        case 'view-concerts': dispatch({ type: 'SET_VIEW', view: 'concerts' }); break
        case 'view-qobuz': dispatch({ type: 'SET_VIEW', view: 'qobuz' }); break
        case 'view-genres': dispatch({ type: 'SET_VIEW', view: 'genres' }); break
        case 'view-radio': dispatch({ type: 'SET_VIEW', view: 'radio' }); break
        case 'view-ipod-menu': dispatch({ type: 'SET_VIEW', view: 'ipod-menu' }); break
        case 'view-record-store': dispatch({ type: 'SET_VIEW', view: 'record-store' }); break
        case 'view-bandcamp': dispatch({ type: 'SET_VIEW', view: 'bandcamp' }); break
        // Edit → Find… (⌘F, the menu's key): offered to the page's own find bar
        // first, as a key through the host; if none takes it, Search.
        case 'find': {
          const asked = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, bubbles: true, cancelable: true })
          if (window.dispatchEvent(asked)) focusSearchPill()
          break
        }
        case 'go-anywhere': setShortcutsOpen(false); setGoAnywhereOpen((o) => !o); break
        case 'keyboard-shortcuts': setGoAnywhereOpen(false); setShortcutsOpen((o) => !o); break
        case 'toggle-up-next': toggleQueueRef.current(); break
        case 'toggle-downloads': window.dispatchEvent(new CustomEvent(DOWNLOADS_PANEL_EVENT, { detail: 'toggle' })); break
        case 'view-device': dispatch({ type: 'SET_VIEW', view: 'device' }); break   // the "ready for an updated sync" notification
        case 'toggle-visualizer': window.dispatchEvent(new CustomEvent('toggle-visualizer')); break
        // Controls → Radio Mode (⇧⌘R) / DJ Mode (⇧⌘D). Toolbar owns both
        // modes (and keeps them mutually exclusive); these are the same
        // window events its buttons and the sidebar vinyl already use.
        case 'toggle-radio-mode': window.dispatchEvent(new CustomEvent('toggle-radio-mode')); break
        case 'toggle-dj-mode': window.dispatchEvent(new CustomEvent('toggle-dj-mode')); break
        case 'toggle-music-man': toggleMusicManRef.current(); break
        case 'toggle-lyrics': toggleLyricsRef.current(); break
        case 'open-import-convert': setImportConvertOpen(true); break
        case 'show-needs-you':      setNeedsYouOpen(true); break
        case 'show-duplicates':     setShowDuplicatesOpen(true); break
        case 'open-preferences':    setSettingsTab(undefined); setSettingsOpen(true); break
        // Brief 023: 'export-mobile-snapshot' and 'apply-mobile-overrides'
        // removed — vestigial mobile-sync feature that never shipped.
        // Tag write-back (Brief 020) is the path Plex/mobile consume now.
      }
    })
    // Main process watches library.json on disk and fires this when
    // something OTHER than us writes it. Reload automatically so the UI
    // stays consistent with disk and save-library doesn't overwrite the
    // external edit later.
    const reloadHandler = () => {
      saveBase.reloading(window.electronAPI.loadTracks().then((r) => {
        if (!r.tracks) return
        // This Mac's edits stay, saved or not: the disk copy is merged with the list on screen,
        // the playing song's row kept as shown (librarySaveBase.ts reloadOnto).
        const kept = saveBase.reloadOnto(libStateRef.current.tracks, r.tracks, r.loadSeq, pbStateRef.current.nowPlaying?.id, noteMergeRefused)
        if (kept) {
          console.log('[lib-reload] merged the disk copy with the list on screen', { reapplied: kept.merge.reapplied, added: kept.merge.added, changed: kept.changed })
          if (kept.changed) { saveBase.willRender(); dispatch({ type: 'SET_TRACKS', tracks: kept.tracks }) }
          return
        }
        // The merge couldn't run (said above): disk's values go on screen as before, and the next
        // refused save puts its edits back.
        saveBase.reloadFellBack()
        // Brief 016: compute a diff against the current in-memory library
        // and dispatch a partial UPDATE_TRACKS for small changes instead
        // of a full SET_TRACKS that replaces the entire 6195-element
        // array. Full replacement cascades through every memo and view
        // watching libState.tracks, clobbering playback UI state (stale
        // now-playing title, frozen scrubber) — that was the proximate
        // cause of the "auto-repeat" symptom Brief 015 instrumented.
        //
        // The currently playing track is never overwritten during
        // playback — the audio engine has the source of truth for that
        // track's playback state.
        const currentTracks = libStateRef.current.tracks
        // Rescue just-imported tracks the disk copy doesn't have yet. A
        // Bandcamp/squid import adds the track to memory immediately but
        // only persists via the 1s-debounced saveLibrary; if an external
        // write (NAS/Mini sync, or the import's own write) fires the
        // library watcher inside that window, this reload reads a
        // library.json WITHOUT the fresh track and the count-mismatch
        // branch below would SET_TRACKS it away — the "album appears then
        // disappears post-download" bug. recentlyAdded marks imports for
        // 10s (well past the 1s save), so keep any such track that's
        // missing from disk; the next reload after the save has it and
        // this is a no-op.
        const diskIds = new Set(r.tracks.map(t => t.id))
        const rescued = currentTracks.filter(t => !diskIds.has(t.id) && isRecentlyAdded(t.id))
        if (rescued.length > 0) {
          console.log('[lib-reload] rescued', rescued.length, 'just-imported track(s) missing from disk reload')
        }
        const newTracks = rescued.length > 0 ? [...r.tracks, ...rescued] : r.tracks
        const nowPlayingId = pbStateRef.current.nowPlaying?.id
        // What this reload puts on screen is the next save's base; a rescued import isn't on disk, so it stays an add.
        saveBase.adoptNextState(r.loadSeq, rescued.map((t) => t.id))

        // Large structural change → fall back to SET_TRACKS so things
        // like fresh imports or iPod-sync arrivals work as before.
        if (newTracks.length !== currentTracks.length) {
          console.log('[dx.repeat.lib-reload]', {
            message: 'track count changed, dispatching SET_TRACKS',
            oldCount: currentTracks.length,
            newCount: newTracks.length,
            protectedNowPlaying: nowPlayingId,
          })
          dispatch({ type: 'SET_TRACKS', tracks: newTracks })
          return
        }

        // Same count → compute per-field diff.
        const currentById = new Map(currentTracks.map(t => [t.id, t]))
        const changed: Array<{ id: number; field: string; value: string | boolean }> = []
        let needFullReload = false
        for (const newTrack of newTracks) {
          const oldTrack = currentById.get(newTrack.id)
          if (!oldTrack) {
            // Same total count but a new id appeared — id set is
            // disjoint, partial merge isn't safe. Fall back to full.
            needFullReload = true
            break
          }
          // Protect the currently playing track entirely.
          if (nowPlayingId !== undefined && newTrack.id === nowPlayingId) continue
          const keys = new Set([
            ...Object.keys(oldTrack as unknown as Record<string, unknown>),
            ...Object.keys(newTrack as unknown as Record<string, unknown>),
          ])
          for (const key of keys) {
            const oldVal = (oldTrack as unknown as Record<string, unknown>)[key]
            const newVal = (newTrack as unknown as Record<string, unknown>)[key]
            if (oldVal === newVal) continue
            // UPDATE_TRACKS values are string | boolean; coerce numeric
            // and undefined uniformly. Functions/objects aren't valid
            // track fields, so skipping them is safe.
            if (typeof newVal === 'boolean') {
              changed.push({ id: newTrack.id, field: key, value: newVal })
            } else if (newVal === undefined || newVal === null) {
              changed.push({ id: newTrack.id, field: key, value: '' })
            } else if (typeof newVal === 'string' || typeof newVal === 'number') {
              changed.push({ id: newTrack.id, field: key, value: String(newVal) })
            }
            // arrays/objects skipped — Track has none of those today
          }
        }

        if (needFullReload) {
          console.log('[dx.repeat.lib-reload]', {
            message: 'disjoint id set, falling back to SET_TRACKS',
            count: newTracks.length,
            protectedNowPlaying: nowPlayingId,
          })
          dispatch({ type: 'SET_TRACKS', tracks: newTracks })
          return
        }

        if (changed.length === 0) {
          console.log('[dx.repeat.lib-reload]', {
            message: 'no detectable diff, skipping dispatch',
            protectedNowPlaying: nowPlayingId,
          })
          saveBase.setBase(currentTracks, r.loadSeq, rescued.map((t) => t.id))
          return
        }

        // Threshold: huge diffs are cheaper as a single SET_TRACKS
        // dispatch. 200 was chosen as the rough boundary between
        // "incremental analysis result" (1–10 fields) and "large
        // external rewrite" (hundreds of fields).
        if (changed.length > 200) {
          console.log('[dx.repeat.lib-reload]', {
            message: 'large diff, falling back to SET_TRACKS',
            changedFields: changed.length,
            protectedNowPlaying: nowPlayingId,
          })
          dispatch({ type: 'SET_TRACKS', tracks: newTracks })
          return
        }

        console.log('[dx.repeat.lib-reload]', {
          message: 'dispatching partial UPDATE_TRACKS',
          changedFields: changed.length,
          protectedNowPlaying: nowPlayingId,
        })
        dispatch({ type: 'UPDATE_TRACKS', updates: changed })
      }))
    }
    const unsubExt = window.electronAPI.onLibraryExternalChange(() => {
      console.log('library.json changed externally, reloading in-memory state')
      reloadHandler()
    })
    return () => {
      cleanup()
      unsubExt()
    }
  }, [togglePlayPause, nextTrack, prevTrack, setVolume, dispatch])

  // Transient notices pushed from main (pause-for-calls: "Paused for your
  // Zoom call — it'll resume when the call ends"). Same strip the queue
  // notices use — nothing new on screen.
  useEffect(() => {
    const off = window.electronAPI.onAppNotice?.((n) => {
      setNotice(n.text, { kind: n.kind ?? 'info', durationMs: n.durationMs })
    })
    return () => { off?.() }
  }, [])

  const handleSidebarDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(120, Math.min(350, ev.clientX))
      setSidebarWidth(w)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  // ── Drag-and-drop file import ──
  // Routes through the import queue (importQueue.ts) so each dropped
  // file gets its own pending/running/done/failed state and back-to-
  // back drops accumulate cleanly instead of racing. The user gets
  // per-item visibility + retry on every failure.
  const [dropActive, setDropActive] = useState(false)

  // Keep the queue's nextId in sync with the library so each import
  // gets a fresh, non-colliding library id.
  //
  // We seed from the MAX of two sources, not just `max(track.id)`:
  //
  //   (1) max library id — the obvious one
  //   (2) max imported_NNNN seen in any track's `path` field
  //
  // (2) matters because Import N to Library can pull tracks back from
  // the iPod whose paths were generated in a prior epoch (when the
  // library had different state). Those paths can carry imported_NNNN
  // numbers higher than any current library.id. Without including (2),
  // a fresh drag-drop import gets a library-id whose path slot is
  // already taken on disk — the file gets overwritten and the library
  // ends up with two entries pointing at the same path. (Apr 26
  // 78-collision postmortem; the import-track main handler now also
  // has a defensive `findFreeImportedId` second line of defense.)
  useEffect(() => {
    if (libState.tracks.length > 0) {
      const maxId = Math.max(0, ...libState.tracks.map(t => t.id))
      const maxPathNum = Math.max(0, ...libState.tracks.map(t => {
        const m = (t.path || '').match(/imported_(\d+)/)
        return m ? parseInt(m[1], 10) : 0
      }))
      setNextLibraryId(Math.max(maxId, maxPathNum) + 1)
    }
  }, [libState.tracks])

  // As the queue worker finishes each item, push it into the library
  // immediately. The user sees their drop landing one track at a time.
  // 4.4.12: if the import handler extracted embedded album art, dispatch
  // ADD_ARTWORK in the same React batch so the cover shows up alongside
  // the track on first render (instead of one render of "no art" then a
  // second render after a per-track IPC).
  useEffect(() => {
    return onTrackImported((t, artwork) => {
      dispatch({ type: 'ADD_IMPORTED_TRACKS', tracks: [t] })
      if (artwork) {
        dispatch({ type: 'ADD_ARTWORK', key: artwork.key, hash: artwork.hash })
      }
    })
  }, [dispatch])

  // New arrivals (2026-10-17). When an import batch finishes (the queue
  // goes busy → empty), one toast says how many landed — and that they're
  // in Recently Added, so they ride the next Activity Sync — with the
  // duplicate / failed counts for THIS batch (common/arrivals.ts tracks the
  // delta). Then the albums still without a cover get the resolve → fetch
  // pass; the short wait lets the embedded art dispatched above land first.
  useEffect(() => {
    let batch = idleImportBatch<Track>()
    return subscribeImportQueue(() => {
      const step = stepImportBatch(batch, getQueueState().items)
      batch = step.batch
      const done = step.finished
      if (!done) return
      const msg = arrivalsMessage('import', {
        landed: done.imported,
        inRecentlyAdded: countInRecentlyAdded(done.tracks, libStateRef.current.tracks),
        dupes: done.dupes,
        gone: done.gone,
        failed: done.failed,
      })
      if (msg) setNotice(msg.message, { kind: msg.kind, durationMs: done.failed ? 9000 : 7000 })
      if (done.tracks.length) {
        window.setTimeout(() => fetchArtForArrivals(done.tracks, () => libStateRef.current.artworkMap, dispatch), 1500)
      }
    })
  }, [dispatch])

  // Cynthia overhaul — when the background sweep auto-applies a provable
  // fix (main process, overrides file), mirror it into the in-memory
  // library so the UI reflects it live instead of after next relaunch.
  useEffect(() => {
    if (!window.electronAPI.onCynthiaSweepProgress) return
    return window.electronAPI.onCynthiaSweepProgress((p) => {
      if (p.autoApplied.length === 0) return
      dispatch({
        type: 'UPDATE_TRACKS',
        updates: p.autoApplied.map(f => ({ id: f.trackId, field: f.field, value: f.newValue })),
      })
    })
  }, [dispatch])

  // Genre filer (2026-10-11): a song the main process just filed (genre /
  // origin) shows its new shelf right away instead of after a relaunch.
  useEffect(() => {
    if (!window.electronAPI.onGenreFilerApplied) return
    return window.electronAPI.onGenreFilerApplied((p) => {
      if (!p.updates.length) return
      dispatch({ type: 'UPDATE_TRACKS', updates: p.updates.map((u) => ({ id: u.trackId, field: u.field, value: u.newValue })) })
    })
  }, [dispatch])

  // Per-edit tag write-back (Brief 020) rewrote a track's file in the
  // background: apply its new size and fingerprint so save-library
  // writes them. libTracksRef is declared above (scheduleLibrarySave).
  useEffect(() => {
    return window.electronAPI.onTagWritebackFileChanged((m) => {
      const updates = measuredFileUpdates(libTracksRef.current, [m])
      if (updates.length) dispatch({ type: 'UPDATE_TRACKS', updates })
      noteMeasuredVersions(libTracksRef.current, [m])   // the next load of it is a new URL (audioUrlVersion.ts)
    })
  }, [dispatch])
  // The nightly check (main/self-care.ts) measured sizes on disk: applied
  // here so the library's own save writes them, like any edit.
  useEffect(() => {
    return window.electronAPI.onSelfCareMeasured((measured) => {
      const sizeUpdates = measuredFileUpdates(libTracksRef.current, measured)
      if (sizeUpdates.length) dispatch({ type: 'UPDATE_TRACKS', updates: sizeUpdates })
      noteMeasuredVersions(libTracksRef.current, measured)
    })
  }, [dispatch])

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDropActive(false)

    const files = Array.from(e.dataTransfer.files)
    if (files.length === 0) return
    // Session allowlist grant via webUtils (preload) — raw File.path
    // strings are no longer enough to import.
    const granted = await window.electronAPI.allowDroppedImportPaths(files).catch(() => null)
    const droppedPaths = granted?.ok && granted.paths ? granted.paths : []
    if (droppedPaths.length === 0) return

    // No format: main uses Settings › Library's, the one import format.
    void enqueueFiles(droppedPaths)
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer.types.includes('Files')) {
      setDropActive(true)
    }
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
      setDropActive(false)
    }
  }, [])

  // File → Import… (⌘O): native file picker feeding the EXACT same
  // enqueueFiles() pipeline as drag-and-drop (Settings' format, dedupe,
  // queue panel progress).
  useEffect(() => {
    const handler = async () => {
      const r = await window.electronAPI.importPickFiles()
      if (!r?.ok || !r.paths || r.paths.length === 0) return
      void enqueueFiles(r.paths)
    }
    const listener = () => { void handler() }
    window.addEventListener('jaketunes-import-files', listener)
    return () => window.removeEventListener('jaketunes-import-files', listener)
  }, [])

  // 4.4.39: hold splash until BOTH library is loaded AND minimum display
  // time has elapsed. Pass isReady so the splash can pop progress to 100%
  // + status to "Ready." once the data side has resolved but before the
  // min-time releases — gives a satisfying finish frame instead of a snap.
  if (!uiReady || !splashMinElapsed) {
    return <SplashScreen isReady={uiReady} />
  }

  return (
    <div
      className="app-shell"
      style={{ gridTemplateColumns: `${sidebarWidth}px 1fr` } as React.CSSProperties}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      {saveLockReason && (
        <div className="state-save-locked-banner" role="alert">
          <strong>Changes aren’t being saved.</strong> {saveLockReason}
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      )}
      {preservedOrphanBanner != null && preservedOrphanBanner > 0 && (
        <div className="state-save-locked-banner" role="alert">
          <strong>{preservedOrphanBanner === 1 ? 'A removed song’s file is still on this Mac.' : `${preservedOrphanBanner} removed songs’ files are still on this Mac.`}</strong>
          <button onClick={() => { setOrphanCleanupOpen(true); setPreservedOrphanBanner(null) }}>Review</button>
          <button onClick={() => setPreservedOrphanBanner(null)}>Dismiss</button>
        </div>
      )}
      {/* One way back: the ‹ at the left of the crumb (Breadcrumb.tsx), ⌘[ ⌘], Go → Back / Forward, the mouse and the swipe. */}
      <div className="titlebar">
        <Breadcrumb />
      </div>
      <div className="toolbar-area">
        <Toolbar
          onToggleQueue={toggleQueue}
          onOpenQueue={() => runDrawerStep(openDrawer('queue', drawersNow()))}
          showQueue={showQueue}
          onToggleMusicMan={toggleMusicMan}
          showMusicMan={showMusicMan}
        />
      </div>
      <div className="sidebar-area" style={{ width: sidebarWidth }}>
        <Sidebar />
        <div className="sidebar-resize-handle" onMouseDown={handleSidebarDrag} />
      </div>
      <div className="content-area" style={{ position: 'relative' }}>
        <MainContent />
        <TapeMonitor />
        <DeckBar />
        {showQueue && <QueuePanel ref={queueRef} onClose={() => setShowQueue(false)} />}
        {showMusicMan && <MusicManDrawer ref={musicManRef} onClose={() => setShowMusicMan(false)} />}
        {showDownloads && <DownloadsPanel ref={downloadsRef} onClose={() => setShowDownloads(false)} />}
        {showLyrics && <LyricsPanel ref={lyricsRef} onClose={() => setShowLyrics(false)} />}
        {importConvertOpen && <ImportConvertModal onClose={() => setImportConvertOpen(false)} />}
        {orphanCleanupOpen && (
          <OrphanCleanupModal
            onClose={() => setOrphanCleanupOpen(false)}
            onLibraryChanged={() => { void reloadKeepingEdits() }}
          />
        )}
        {settingsOpen && (
          <SettingsModal
            initial={appSettings}
            initialTab={settingsTab}
            onClose={() => setSettingsOpen(false)}
            onApplied={(next) => setAppSettings(next)}
            onSaved={(next) => {
              setAppSettings(next)
              setCrossfadeSettings(next.crossfade)
              setEqSettings(next.eq)
              setEnhanceConfig(next.audio)
              setSettingsOpen(false)
            }}
          />
        )}
        {showDuplicatesOpen && (
          <ShowDuplicatesModal
            tracks={libState.tracks}
            onClose={() => setShowDuplicatesOpen(false)}
            onDelete={(id) => dispatch({ type: 'DELETE_TRACKS', ids: [id] })}
          />
        )}
        {needsYouOpen && (
          <NeedsYouSheet
            onClose={() => setNeedsYouOpen(false)}
            onShowDuplicates={() => { setNeedsYouOpen(false); setShowDuplicatesOpen(true) }}
            onShowOrphans={() => { setNeedsYouOpen(false); setOrphanCleanupOpen(true) }}
          />
        )}
      </div>
      {/* 4.4.42: import queue moved out of the floating bottom-right
          overlay into its own grid row, docked above the status bar.
          When the queue is empty the panel returns null and the row
          collapses to 0 height — same UX outcome as before, no
          modality, never covers content. */}
      <div className="imports-area">
        <ImportQueuePanel />
      </div>
      <div className="statusbar-area">
        <StatusBar />
      </div>
      {dropActive && (
        <div className="app-drop-overlay">
          <div className="app-drop-message">Drop to import</div>
        </div>
      )}
      <BandcampImportToast />
      <FriendShareHost />
      <Visualizer />
      {goAnywhereOpen && <GoAnywhere onClose={() => setGoAnywhereOpen(false)} onOpenSettings={(tab) => { setSettingsTab(tab); setSettingsOpen(true) }} />}
      {shortcutsOpen && <KeyboardShortcutsSheet onClose={() => setShortcutsOpen(false)} />}
    </div>
  )
}

export default function App() {
  return (
    <LibraryProvider>
      <NavigationProvider>
        {/* V5 facelift: view-mode (List/Grid/CoverFlow) observer — reads
            LibraryContext only, so it sits above PlaybackProvider. */}
        <ViewModeProvider>
          <PlaybackProvider>
            <CynthiaProvider>
              <AppInner />
            </CynthiaProvider>
          </PlaybackProvider>
        </ViewModeProvider>
      </NavigationProvider>
    </LibraryProvider>
  )
}
