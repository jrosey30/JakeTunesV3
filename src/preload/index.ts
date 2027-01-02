import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpodDeviceMarker, IpodIdentity } from '../common/ipod-identity'
import type { IpodSetupLook } from '../common/ipod-onboarding'
import type { UpdateChoice, UpdateReadyState } from '../common/update-ready'
import type { DialogueInput, DialogueResult } from '../common/speech'
import type { AskResult, AskSubject } from '../common/music-man-packet'
import type { AlbumEditions, AlbumPreflight, AlbumPreflightRequest } from '../common/album-preflight'
import type { ShopSearchAnswer, ShopArtistAnswer } from '../common/shop-search'
import type { QobuzHit } from '../common/shop-lossless'
import type { PlanRow, QobuzPlan } from '../common/shop-qobuz-id'

const electronAPI = {
  loadTracks: (): Promise<{ tracks: unknown[]; playlists: { name: string; trackIds: number[] }[]; loadSeq?: number }> => ipcRenderer.invoke('load-tracks'),
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('get-app-version'),
  // One-way notify: tells main "playback state changed" so background
  // workers (audio analysis, prewarm) can yield while music is live.
  // Fire-and-forget — no return value needed, no async overhead.
  setPlaybackActive: (active: boolean): void => { ipcRenderer.send('set-playback-active', active) },
  onMenuAction: (callback: (action: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: string) => callback(action)
    ipcRenderer.on('menu-action', handler)
    return () => { ipcRenderer.removeListener('menu-action', handler) }
  },
  // Main → renderer transient notice, shown in the same strip as the queue
  // notices (App.tsx → setNotice). Pause-for-calls uses it: "Paused for your
  // Zoom call — it'll resume when the call ends" / "Call over — resumed".
  onAppNotice: (callback: (notice: { text: string; kind?: 'error' | 'info' | 'success'; durationMs?: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, notice: { text: string; kind?: 'error' | 'info' | 'success'; durationMs?: number }) => callback(notice)
    ipcRenderer.on('app-notice', handler)
    return () => { ipcRenderer.removeListener('app-notice', handler) }
  },
  // 2026-10-30 — "Update ready". The install gate (scripts/install/
  // jaketunes-install-gate.sh) stages a new build and writes update-ready.json
  // while it waits for a quiet moment; main (src/main/update-ready.ts) watches
  // it and pushes { sha, version, note } — or null once it stops counting.
  // installUpdateNow() pauses the music through the media-key path and writes
  // update-go, so the gate installs without waiting for 120 s of idle.
  // ⚠️ TWIN: src/renderer/types.ts (Window.electronAPI) declares these, and the
  // two below (decideUpdate / cancelUpdateDecision).
  onUpdateReady: (callback: (state: UpdateReadyState | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateReadyState | null) => callback(state)
    ipcRenderer.on('update-ready', handler)
    return () => { ipcRenderer.removeListener('update-ready', handler) }
  },
  getUpdateReady: (): Promise<{ ok: boolean; state: UpdateReadyState | null }> => ipcRenderer.invoke('update-ready:get'),
  installUpdateNow: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('install-update-now'),
  // 2026-11-14 — the weekly release: Jake's answer (now / at a time / skip to next week),
  // and taking back a now or an at before the install starts (main/update-ready.ts).
  decideUpdate: (choice: UpdateChoice): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('update-ready:decide', choice),
  cancelUpdateDecision: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('update-ready:cancel'),
  // The usage log (renderer/usageLog.ts → main/usage-log-start.ts). One-way, batched.
  usageLog: (events: unknown[]): void => { ipcRenderer.send('usage-log:events', events) },
  // Why songs start and end (renderer/listening.ts → main/listening-context.ts). One-way, batched;
  // main says once per load that it is on, and nothing at all while it is off.
  listeningContext: (events: unknown[]): void => { ipcRenderer.send('listening-context:events', events) },
  onListeningContext: (callback: () => void): void => { ipcRenderer.once('listening-context:on', () => callback()) },
  setLibraryContext: (ctx: string): Promise<void> => ipcRenderer.invoke('set-library-context', ctx),
  musicmanChat: (messages: { role: string; content: string }[], context?: string, subject?: AskSubject | null, nowPlayingId?: number | null): Promise<{ ok: boolean; text: string; textRaw: string; createdPlaylist?: { name: string; trackIds: number[] } | null }> =>
    ipcRenderer.invoke('musicman-chat', messages, context, subject, nowPlayingId),
  musicmanSpeak: (text: string, fast?: boolean, voiceId?: string): Promise<{ ok: boolean; audio?: string; error?: string }> =>
    ipcRenderer.invoke('musicman-speak', text, fast, voiceId),
  // A run of radio lines as one take (2026-11-06). Types: src/common/speech.ts.
  radioDialogue: (inputs: DialogueInput[]): Promise<DialogueResult> =>
    ipcRenderer.invoke('radio-dialogue', inputs),
  musicmanDj: (track: { title: string; artist: string; album: string; genre: string; year: string | number }, nextTrack?: { title: string; artist: string; album: string; genre: string; year: string | number }, persona?: 'mm' | 'stephen'): Promise<{ ok: boolean; text: string; transition?: 'talk' | 'scratch' | 'cut' }> =>
    ipcRenderer.invoke('musicman-dj', track, nextTrack, persona),
  // The mic button (2026-11-13): he answers about the page Jake is on, from what the app
  // knows about it, and Larry may add a line (main/music-man-ask.ts). `question` is the typed ask.
  musicmanAsk: (subject: AskSubject, question?: string, nowPlayingId?: number | null): Promise<AskResult> =>
    ipcRenderer.invoke('musicman-ask', subject, question, nowPlayingId),
  // 4.5: hover-prefetch from the mic button — warms the per-artist
  // facts cache so the streaming Claude call starts ~500-1500ms sooner
  // on the subsequent click. Fire-and-forget.
  musicmanPrefetchFacts: (track: { artist: string; album: string }): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('musicman-prefetch-facts', track),
  // 4.5: fired from main's before-quit handler, ~180ms before app
  // actually exits. Renderer uses this window to fade Howler volumes
  // to 0 so the OS doesn't snap audio buffers mid-waveform on cmd+Q.
  onAppQuitFade: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('app-quit-fade', handler)
    return () => { ipcRenderer.removeListener('app-quit-fade', handler) }
  },
  // 4.5: per-artist canonical discography from MusicBrainz, 7-day
  // disk cache. ArtistDetailView drill-down uses this to show
  // "owned vs not owned" per track for each album.
  getArtistDiscography: (artist: string): Promise<{ ok: boolean; albums?: Array<{ title: string; year: string; tracks: Array<{ title: string; position: number }>; mb?: { primaryType?: string; secondaryTypes?: string[] } }>; error?: string }> =>
    ipcRenderer.invoke('get-artist-discography', artist),
  // 2026-10-18: release-kinds.json — what each album IS (album / EP / single /
  // live / compilation), resolved in main; the artist page groups by it.
  loadReleaseKinds: (): Promise<{ ok: boolean; updatedAt: string; albums: Record<string, { kind: 'album' | 'ep' | 'single' | 'live' | 'compilation'; source: 'manual' | 'musicbrainz' | 'title' | 'shape' | 'default'; mbid?: string; checkedAt?: string }> }> =>
    ipcRenderer.invoke('release-kinds:load'),
  // 4.4.52: which persona the mic button speaks as right now ('mm' or
  // 'larry') — the toolbar speech bubble reads this to attribute and
  // colour itself correctly.
  getActiveHost: (): Promise<'mm' | 'larry'> =>
    ipcRenderer.invoke('get-active-host'),
  audioLog: (line: string): void => ipcRenderer.send('audio-log', line),
  reportCrash: (payload: { kind: string; message?: string; stack?: string; source?: string }): void => ipcRenderer.send('flight-record', payload),
  // Diagnostic rows (dx.*) into main.log — observation only, never load-bearing.
  dxRecord: (tag: string, detail?: unknown): void => ipcRenderer.send('dx-record', { tag, detail }),
  // dx.nav (renderer/navDx.ts): is JT_NAV_DX=1 set for this run? Off by default.
  navDxEnv: (): Promise<boolean> => ipcRenderer.invoke('nav-dx:env'),
  // 4.1.6: Radio Mode — between-song WJLR-style commentary, distinct
  // from one-shot DJ comment (mic click). Same shape, different system
  // prompt + voice.
  musicmanRadio: (
    track: { title: string; artist: string; album: string; genre: string; year: string | number },
    nextTrack?: { title: string; artist: string; album: string; genre: string; year: string | number },
    opener?: boolean,
    forceAnnouncer?: boolean,
    callerSegment?: boolean,
    djHandsSegment?: boolean,
    callerId?: string,
    archetypeId?: string,
    slot?: number,
    hourCounter?: number,
    miniId?: boolean,
  ): Promise<{ ok: boolean; text: string; error?: string }> =>
    ipcRenderer.invoke('musicman-radio', track, nextTrack, opener, forceAnnouncer, callerSegment, djHandsSegment, callerId, archetypeId, slot, hourCounter, miniId),
  musicmanDjSet: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number; bpm?: number | null; camelotKey?: string; keyRoot?: string; keyMode?: string }[], recentIds: number[]): Promise<{ ok: boolean; intro?: string; trackIds?: number[]; theme?: string; error?: string }> =>
    ipcRenderer.invoke('musicman-dj-set', tracks, recentIds),
  // 4.5: playlist track payload extended with playCount/rating/
  // lastPlayedAt/dateAdded so the Music Man can weight picks by your
  // actual taste, not just metadata. Optional on inbound so existing
  // call sites that haven't been updated still compile.
  musicmanPlaylist: (mood: string, tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number; playCount?: number; rating?: number; lastPlayedAt?: number; dateAdded?: string }[]): Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }> =>
    ipcRenderer.invoke('musicman-playlist', mood, tracks),
  // 4.5: "Your Mixes" — fetch the SAME daily mixes / on-demand vibe the iOS app
  // shows, from the mobile backend on homemini (one source of truth).
  getMobileMixes: (): Promise<{ ok: boolean; date?: string; mixes?: Array<{ id: string; title: string; subtitle: string; trackIds: number[] }>; error?: string }> =>
    ipcRenderer.invoke('get-mobile-mixes'),
  getMobileVibeMix: (vibe: string): Promise<{ ok: boolean; mix?: { id: string; title: string; subtitle: string; trackIds: number[] }; error?: string }> =>
    ipcRenderer.invoke('get-mobile-vibe-mix', vibe),
  // 4.5: Radio Mode show planner. Generates a curated set list with a
  // theme + throughline before Radio playback starts, replacing the
  // random library shuffle that produced "jumpy with genres" shows.
  musicmanRadioPlan: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number; playCount?: number; rating?: number; lastPlayedAt?: number; dateAdded?: string }[], recentPlayedIds: number[]): Promise<{ ok: boolean; theme?: string; throughline?: string; trackIds?: number[]; error?: string }> =>
    ipcRenderer.invoke('musicman-radio-plan', tracks, recentPlayedIds),
  // 4.5: persist the planner's output to main-side radio-memory so
  // per-segment commentary can reference theme + throughline + arc
  // position. Clear on Radio toggle OFF.
  radioSetShowPlan: (plan: { theme: string; throughline: string; setList: { id: number; title: string; artist: string }[] }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('radio-set-show-plan', plan),
  radioClearShowPlan: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('radio-clear-show-plan'),
  // 4.5 radioV2: fetch the unified cast registry (speaker id → tag / pill label / voice id).
  radioGetCast: (): Promise<{ ok: boolean; cast?: Array<{ id: string; tag: string; label: string; voiceId?: string; kind: string }> }> =>
    ipcRenderer.invoke('radio-get-cast'),
  // 4.4.48: optional `force` bypasses the main-process weekly cache
  // (the Regenerate button passes it). Omitted/false → main returns
  // this week's cached picks with no Claude call.
  musicmanPicks: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[], force?: boolean): Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }> =>
    ipcRenderer.invoke('musicman-picks', tracks, force),
  larryPicks: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[], force?: boolean): Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }> =>
    ipcRenderer.invoke('larry-picks', tracks, force),
  djHandsPicks: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[], force?: boolean): Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }> =>
    ipcRenderer.invoke('dj-hands-picks', tracks, force),
  saveRecordingMp3: (audioBytes: Uint8Array, mimeType: string): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> =>
    ipcRenderer.invoke('save-recording-mp3', audioBytes, mimeType),
  musicmanScanMetadata: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[]): Promise<{ ok: boolean; issues?: unknown[]; error?: string }> =>
    ipcRenderer.invoke('musicman-scan-metadata', tracks),
  musicmanRecommendations: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[]): Promise<{ ok: boolean; recommendations?: { title: string; artist: string; year: number; genre: string; source: string; why: string }[]; error?: string }> =>
    ipcRenderer.invoke('musicman-recommendations', tracks),
  // ── Cynthia (digital file archivist sub-agent) ──
  cynthiaInvestigate: (input: {
    userPrompt: string
    scope: {
      type: 'tracks' | 'album' | 'artist' | 'playlist'
      label: string
      tracks: Array<{ id: number; title: string; artist: string; album: string; albumArtist: string; trackNumber: number | string; trackCount: number | string; discNumber: number | string; discCount: number | string; year: number | string; genre: string; duration: number }>
    }
  }): Promise<{
    ok: boolean
    summary?: string
    fixes?: Array<{ trackId: number; field: string; oldValue: unknown; newValue: unknown; reason: string }>
    missingTracks?: Array<{ trackNumber: number; discNumber?: number; title: string; duration: number | null; reason: string }>
    rationale?: string
    error?: string
    text?: string
  }> => ipcRenderer.invoke('cynthia-investigate', input),
  cynthiaChat: (input: {
    scope: {
      type: 'tracks' | 'album' | 'artist' | 'playlist'
      label: string
      tracks: Array<{ id: number; title: string; artist: string; album: string; albumArtist: string; trackNumber: number | string; trackCount: number | string; discNumber: number | string; discCount: number | string; year: number | string; genre: string; duration: number }>
    }
    messages: { role: 'user' | 'assistant'; content: string }[]
  }): Promise<{
    ok: boolean
    text?: string
    investigation?: {
      summary: string
      fixes: Array<{ trackId: number; field: string; oldValue: unknown; newValue: unknown; reason: string }>
      missingTracks: Array<{ trackNumber: number; discNumber?: number; title: string; duration: number | null; reason: string }>
      rationale: string
    } | null
    error?: string
  }> => ipcRenderer.invoke('cynthia-chat', input),
  cynthiaReportToMusicMan: (payload: { rationale: string; summary?: string }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('cynthia-report-to-musicman', payload),
  // Cynthia overhaul — background-sweep surface: precomputed findings,
  // dismissals, the auto-apply ledger (+revert), sweep status, progress.
  cynthiaGetFindings: (albumKeys: string[]): Promise<{ ok: boolean; findings: Record<string, { albumKey: string; albumLabel: string; scannedAt: number; findings: Array<{ trackId: number; field: string; oldValue: string; newValue: string; reason: string; source: string; confidence: string; provable: boolean }>; missingTracks: Array<{ trackNumber: number; discNumber: number; title: string; duration: number | null; reason: string }>; flags: Array<{ kind: string; detail: string }>; autoAppliedCount: number }> }> =>
    ipcRenderer.invoke('cynthia-get-findings', albumKeys),
  cynthiaDismissFix: (fix: { trackId: number; field: string; newValue: string }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('cynthia-dismiss-fix', fix),
  cynthiaGetLedger: (limit?: number): Promise<{ ok: boolean; entries: Array<{ id: string; at: number; albumKey: string; albumLabel: string; trackId: number; field: string; oldValue: string; newValue: string; reason: string; source: string; reverted?: boolean }> }> =>
    ipcRenderer.invoke('cynthia-get-ledger', limit),
  cynthiaRevertLedgerEntry: (id: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('cynthia-revert-ledger-entry', id),
  cynthiaSweepStatus: (): Promise<{ ok: boolean; swept: number; queued: number; withFindings: number; autoAppliedTotal: number; lastSweptAt: number | null }> =>
    ipcRenderer.invoke('cynthia-sweep-status'),
  onCynthiaSweepProgress: (callback: (progress: { swept: number; total: number; withFindings: number; autoApplied: Array<{ trackId: number; field: string; newValue: string }>; currentAlbum?: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { swept: number; total: number; withFindings: number; autoApplied: Array<{ trackId: number; field: string; newValue: string }>; currentAlbum?: string }) => callback(progress)
    ipcRenderer.on('cynthia-sweep:progress', handler)
    return () => { ipcRenderer.removeListener('cynthia-sweep:progress', handler) }
  },
  // Genre filer (2026-10-11): songs it filed (live UPDATE_TRACKS) + Jake's check list.
  onGenreFilerApplied: (callback: (p: { updates: Array<{ trackId: number; field: string; newValue: string }> }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, p: { updates: Array<{ trackId: number; field: string; newValue: string }> }) => callback(p)
    ipcRenderer.on('genre-filer:applied', handler)
    return () => { ipcRenderer.removeListener('genre-filer:applied', handler) }
  },
  genreCheckList: (): Promise<Array<{ key: string; artist: string; album: string; ids: number[]; tag: string; suggested?: string; why: string; at: string; filedAs?: string; review?: boolean }>> =>
    ipcRenderer.invoke('genre-check:list'),
  genreCheckResolve: (key: string, genre: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('genre-check:resolve', key, genre),
  // Rock DNA (Rocksurgence step 2): userData/rock-dna.json, saved after every answer.
  // The Record Store (Brief 273): this Mac's copy, homemini's, and Not for me.
  recordStoreCached: (): Promise<unknown> => ipcRenderer.invoke('store-picks:cached'),
  recordStoreRefresh: (): Promise<unknown> => ipcRenderer.invoke('store-picks:refresh'),
  recordStoreNotForMe: (id: string, away: boolean): Promise<boolean> => ipcRenderer.invoke('store-picks:not-for-me', id, away),
  recordStoreSaved: (id: string): Promise<boolean> => ipcRenderer.invoke('store-picks:saved', id),
  recordStoreTracks: (id: string): Promise<unknown> => ipcRenderer.invoke('store-picks:tracks', id),
  // Friend share (2026-10-29): the message + links from homemini, and macOS's Share menu / clipboard / save for the card.
  friendShareInfo: (trackId: string | number, kind: 'song' | 'album'): Promise<unknown> => ipcRenderer.invoke('friend-share:info', trackId, kind),
  friendShareFriends: (): Promise<unknown> => ipcRenderer.invoke('friend-share:friends'),
  friendShareShare: (item: { text?: string; png?: string; name?: string }): Promise<{ ok: boolean }> => ipcRenderer.invoke('friend-share:share', item),
  friendShareCopy: (item: { text?: string; png?: string }): Promise<{ ok: boolean }> => ipcRenderer.invoke('friend-share:copy', item),
  friendShareSave: (item: { png: string; name?: string }): Promise<{ ok: boolean; path?: string; canceled?: boolean }> => ipcRenderer.invoke('friend-share:save', item),
  rockDnaLoad: (): Promise<{ state: unknown; exceptions: Array<{ artist: string; genre: string }> }> =>
    ipcRenderer.invoke('rock-dna:load'),
  rockDnaSave: (state: unknown): Promise<{ ok: boolean; state?: unknown; error?: string }> =>
    ipcRenderer.invoke('rock-dna:save', state),
  restoreXmlPickFile: (): Promise<{ ok: boolean; path?: string; canceled?: boolean }> =>
    ipcRenderer.invoke('restore-xml-pick-file'),
  restoreXmlScan: (xmlPath: string): Promise<{ ok: boolean; data?: unknown; error?: string }> =>
    ipcRenderer.invoke('restore-xml-scan', xmlPath),
  restoreXmlApply: (xmlPath: string, approvedIds: number[]): Promise<{ ok: boolean; data?: unknown; error?: string }> =>
    ipcRenderer.invoke('restore-xml-apply', xmlPath, approvedIds),
  loadMetadataOverrides: (): Promise<{ ok: boolean; overrides: Record<string, unknown> }> =>
    ipcRenderer.invoke('load-metadata-overrides'),
  saveMetadataOverride: (trackId: number, field: string, value: string, fingerprint?: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('save-metadata-override', trackId, field, value, fingerprint),
  // 4.5.0-81 — 2-way stars: renderer asks main for the merged set of
  // trackIds the mobile app has starred (read from mobile-stars.json
  // sidecar). Desktop App.tsx calls this on startup + after every
  // sync-success event and bumps each track's rating to ≥1 so the
  // Starred smart playlist + inline-star UI light up. Desktop-side
  // stars also write to the same file (via save-metadata-override's
  // hook in main), so the file is the single source of truth that
  // sync replicates bidirectionally.
  loadMobileStars: (): Promise<{ ok: boolean; trackIds: string[] }> =>
    ipcRenderer.invoke('load-mobile-stars'),
  // Brief 121's phone playlists / phone adds: no renderer API any more —
  // main folds them into load-playlists + playlists-updated (phone-playlist-sync.ts).
  // Brief 122 — "Listen to the List". Read mirrors recommendations.json
  // (next to library.json on the NAS); add/delete route through the Mini
  // backend so it stays the single writer.
  loadRecommendations: () => ipcRenderer.invoke('read-recommendations'),
  addRecommendation: (input: { song?: string; artist?: string; album?: string; note?: string; source?: 'user' | 'mm' | 'radar'; from?: string; link?: string; kind?: 'track' | 'album' | 'concert' }) =>
    ipcRenderer.invoke('add-recommendation', input),
  deleteRecommendation: (id: string) => ipcRenderer.invoke('delete-recommendation', id),
  // Brief 126 — main pushes when the mirror changed (60s timer / mutations);
  // the renderer refetches instead of polling.
  onRecommendationsUpdated: (callback: (info: { reason: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { reason: string }) => callback(info)
    ipcRenderer.on('recommendations-updated', handler)
    return () => { ipcRenderer.removeListener('recommendations-updated', handler) }
  },
  // Brief 122 — Music Man suggests 3 things to add to the list.
  suggestRecommendations: (opts?: { force?: boolean }) => ipcRenderer.invoke('suggest-recommendations', opts),
  // Brief 122 Phase 2 — iTunes Search autocomplete for the add form.
  searchItunes: (query: string) => ipcRenderer.invoke('search-itunes', query),
  itunesAlbumTracks: (ref: number | { artist?: string; album: string }) => ipcRenderer.invoke('itunes-album-tracks', ref),
  // A record's real editions, and the one a one-click Save album takes (Brief 255).
  listAlbumEditions: (artist: string, album: string): Promise<AlbumEditions> => ipcRenderer.invoke('list-album-editions', artist, album),
  // The Record Shop's grouped search, its artist page, and the lossless dot (Brief 256).
  shopSearch: (query: string): Promise<ShopSearchAnswer<Record<string, unknown>>> => ipcRenderer.invoke('shop-search', query),
  shopArtistReleases: (artistId: number, name: string): Promise<ShopArtistAnswer> => ipcRenderer.invoke('shop-artist-releases', artistId, name),
  shopQobuzLossless: (words: string, limit?: number): Promise<{ ok: boolean; hits: QobuzHit[] }> => ipcRenderer.invoke('shop-qobuz-lossless', words, limit),
  // Brief 261: rows on screen resolved to Qobuz ids, in the background.
  shopQobuzResolve: (rows: PlanRow[]): Promise<{ ok: boolean; plans: Record<string, QobuzPlan | null> }> => ipcRenderer.invoke('shop-qobuz-resolve', rows),
  // Artist-verified cover art for radar/discovery cards (no wrong covers).
  lookupRecoArtwork: (input: { artist: string; title: string }) => ipcRenderer.invoke('lookup-reco-artwork', input),
  lookupAlbumPreview: (input: { artist: string; album: string }): Promise<{ previewUrl?: string; trackTitle?: string }> => ipcRenderer.invoke('lookup-album-preview', input),
  // 4.5.0-115 — album detail page: factual credits + Music Man blurb.
  getAlbumInfo: (artist: string, album: string, year?: string) => ipcRenderer.invoke('get-album-info', artist, album, year),
  // 2026-10-30 — album page Personnel: who played and produced what (MusicBrainz, cached on disk).
  getAlbumPersonnel: (artist: string, album: string) => ipcRenderer.invoke('get-album-personnel', artist, album),
  getAlbumBlurb: (artist: string, album: string, year?: string | number) => ipcRenderer.invoke('get-album-blurb', artist, album, year),
  // 4.5.0-117 — library backup/restore (Phase 0).
  listBackups: () => ipcRenderer.invoke('list-backups'),
  createBackup: () => ipcRenderer.invoke('create-backup'),
  restoreBackup: (file: string) => ipcRenderer.invoke('restore-backup', file),
  // 4.5.0-118 — Discovery Brain Phase 1: taste fingerprint.
  getTasteFingerprint: () => ipcRenderer.invoke('get-taste-fingerprint'),
  loadArtistAliases: () => ipcRenderer.invoke('load-artist-aliases'),
  saveArtistAliases: (aliases: Record<string, string>) => ipcRenderer.invoke('save-artist-aliases', aliases),
  classifyArtistGroups: () => ipcRenderer.invoke('classify-artist-groups'),
  getRelatedArtists: (artist: string) => ipcRenderer.invoke('get-related-artists', artist),
  // 4.5.0-118 — Discovery Brain Phase 2: new-music radar.
  getNewMusicRadar: (force?: boolean) => ipcRenderer.invoke('get-new-music-radar', force),
  discoveryNotForMe: (artist: string, cardKey?: string): Promise<{ ok: boolean; scope?: string }> => ipcRenderer.invoke('discovery-not-for-me', artist, cardKey),
  discoveryAllowAgain: (artist: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('discovery-allow-again', artist),
  discoveryLearned: (): Promise<{ ok: boolean; summary?: unknown; error?: string }> => ipcRenderer.invoke('discovery-learned'),
  getFriends: (): Promise<{ ok: boolean; friends: Array<{ name: string; adds: number; got: number; tossed: number; lastAt: number; imported: number }> }> => ipcRenderer.invoke('get-friends'),
  tasteLedgerAppend: (events: Array<{ surface: string; verdict: string; key?: Record<string, unknown>; ctx?: Record<string, unknown> }>): Promise<{ ok: boolean; appended?: number }> =>
    ipcRenderer.invoke('taste-ledger-append', events),
  stripMemory: (playlistId: string, memberIds: number[]): Promise<{ ok: boolean; hidden: number[]; negatives: number[] }> =>
    ipcRenderer.invoke('strip-memory', playlistId, memberIds),
  getTasteState: (): Promise<{ ok: boolean; usable: boolean; builtAt?: string; why?: string; pct?: Record<string, number> }> =>
    ipcRenderer.invoke('get-taste-state'),
  getTop1000Scores: (): Promise<{ ok: boolean; usable: boolean; builtAt?: string; answered?: number; pct?: Record<string, number> }> =>
    ipcRenderer.invoke('get-top1000-scores'),
  getTasteIntent: (): Promise<{ ok: boolean; usable: boolean; adj?: Record<string, number> }> =>
    ipcRenderer.invoke('get-taste-intent'),
  getReleaseMonths: (): Promise<{ ok: boolean; builtAt?: string; months: string[]; tracks: Array<[string, string, string, 'mb' | 'added']> }> =>
    ipcRenderer.invoke('get-release-months'),
  getTasteWeights: (): Promise<{ ok: boolean; weights: Record<string, unknown> }> =>
    ipcRenderer.invoke('get-taste-weights'),
  getFriendStandings: (): Promise<{ ok: boolean; standings?: Array<{ name: string; points: number; adds: number; tossed: number; credits: Array<{ status: 'kept' | 'partial' | 'deleted' | 'legacy'; points: number; record: { kind: 'song' | 'album'; label: string; creditedAt: string } }> }>; error?: string }> => ipcRenderer.invoke('get-friend-standings'),
  sweepFriendImports: (): Promise<{ ok: boolean; credited: number }> => ipcRenderer.invoke('sweep-friend-imports'),
  // 2026-07-20 — the sync journal: fired at boot when the last iPod sync
  // died partway (stale device database until the user syncs again).
  getIpodSyncJournal: (): Promise<{ phase: string; at?: string } | null> => ipcRenderer.invoke('get-ipod-sync-journal'),
  inspectIpodTsaSeal: (): Promise<{
    ok: boolean
    sealed: boolean
    drifted: boolean
    unmounted?: boolean
    target: number
    present: number
    missing: Array<{ id: number; destPath: string; reason: string }>
    error?: string
  }> => ipcRenderer.invoke('inspect-ipod-tsa-seal'),
  // Which iPod is plugged in (2026-10-23, one Pool per iPod — step 1).
  getIpodDevice: (): Promise<{ ok: boolean; mounted?: boolean; identity?: IpodIdentity; error?: string }> =>
    ipcRenderer.invoke('get-ipod-device'),
  renameIpodDevice: (name: string): Promise<unknown> =>
    ipcRenderer.invoke('rename-ipod-device', name),
  ipodRegistryList: (): Promise<{ ok: boolean; devices: Array<{ id: string; name: string; color: string | null; primary: boolean }>; error?: string }> =>
    ipcRenderer.invoke('ipod-registry:list'),
  registerIpodDevice: (input: { asOriginal: boolean; name?: string; color?: string; purpose?: string }): Promise<{ ok: true; device: IpodDeviceMarker } | { ok: false; error: string }> =>
    ipcRenderer.invoke('register-ipod-device', input),
  // Setting up a new iPod (2026-11-13; main/ipc/ipod-onboarding-ipc.ts).
  ipodSetupLook: (arg?: { listId?: string | null; name?: string | null; typed?: string | null; recheck?: boolean }): Promise<IpodSetupLook> =>
    ipcRenderer.invoke('ipod-setup:look', arg),
  ipodSetupTest: (arg?: { listId?: string | null; name?: string | null }): Promise<{ ok: boolean; result?: { ok: boolean; bytes: number; reason?: string }; error?: string }> =>
    ipcRenderer.invoke('ipod-setup:test', arg),
  ipodSetupReadoptOriginal: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('ipod-setup:readopt-original'),
  ipodSetupCardProof: (): Promise<{ ok: boolean; error?: string; cardProof?: { status: 'pass' | 'fail' | 'waiting' | 'none'; line: string } }> =>
    ipcRenderer.invoke('ipod-setup:card-proof'),
  ipodSetupSameIpod: (arg: { typed: string }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('ipod-setup:same-ipod', arg),
  ipodSetupPrepare: (arg: { listId: string; name: string | null; color: string | null; typed: string | null; matchCover: boolean }): Promise<{ ok: boolean; error?: string; did?: string[]; notes?: string[] }> =>
    ipcRenderer.invoke('ipod-setup:prepare', arg),
  ipodSetupListened: (arg: { sound: 'clean' | 'off' | 'again' }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('ipod-setup:listened', arg),
  ipodSetupCovers: (arg: { family: string }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('ipod-setup:covers', arg),
  onIpodDeviceChanged: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('ipod-device-changed', handler)
    return () => { ipcRenderer.removeListener('ipod-device-changed', handler) }
  },
  // Brief 264: /Volumes changed (main's watcher, debounced) — check for an iPod now.
  onIpodVolumesChanged: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('ipod-volumes-changed', handler)
    return () => { ipcRenderer.removeListener('ipod-volumes-changed', handler) }
  },
  onIpodSyncIncomplete: (callback: (info: { phase: string; at?: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: { phase: string; at?: string }) => callback(info)
    ipcRenderer.on('ipod-sync-incomplete', handler)
    return () => { ipcRenderer.removeListener('ipod-sync-incomplete', handler) }
  },
  friendEvent: (name: string, ev: 'add' | 'got' | 'tossed'): Promise<{ ok: boolean }> => ipcRenderer.invoke('friend-event', name, ev),
  captureResolveLink: (url: string): Promise<{ ok: boolean; kind?: string; title?: string; artist?: string; raw?: string }> => ipcRenderer.invoke('capture-resolve-link', url),
  getContacts: (): Promise<{ ok: boolean; names: string[] }> => ipcRenderer.invoke('get-contacts'),
  // 2026-07-19 — iMessage capture: texted Spotify/Apple Music links auto-land
  // on the list. Status drives the one-time Full Disk Access setup hint.
  imessageCaptureStatus: (): Promise<{ ok: boolean; access: 'granted' | 'denied' | 'unknown'; lastScanAt?: string; error?: string; pending: number; recent: Array<{ url: string; song?: string; artist?: string; album?: string; from?: string; at: string; status: string }> }> =>
    ipcRenderer.invoke('imessage-capture-status'),
  imessageCaptureScanNow: (): Promise<{ ok: boolean; access: 'granted' | 'denied' | 'unknown' }> => ipcRenderer.invoke('imessage-capture-scan'),
  openFullDiskAccessSettings: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('open-full-disk-access-settings'),
  getDiscoverFeed: (force?: boolean): Promise<{ ok: boolean; lanes?: Array<{ id: string; title: string; cards: Array<{ lane: string; type: 'song' | 'album' | 'artist'; artist: string; title: string; year?: string; why: string; artUrl?: string; previewUrl?: string; brainPct?: number }> }>; generatedAt?: number; cached?: boolean; error?: string }> => ipcRenderer.invoke('get-discover-feed', force),
  // Phone song-info edits mirrored down from the NAS mid-session — the
  // renderer fingerprint-validates and applies them live (seamless sync).
  getMobileImports: (): Promise<{ tracks: unknown[]; overrides?: Record<string, { fp?: string; fields?: Record<string, string> }> }> => ipcRenderer.invoke('get-mobile-imports'),
  // Phone Qobuz downloads mirrored down from the NAS — the renderer absorbs
  // any it doesn't already have into the library (seamless sync, downloads leg).
  onMobileImportsUpdated: (callback: (p: { tracks: unknown[] }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { tracks: unknown[] }) => callback(p)
    ipcRenderer.on('mobile-imports-updated', handler)
    return () => { ipcRenderer.removeListener('mobile-imports-updated', handler) }
  },
  // 2026-10-08 hub catalog (replicas): the hub's upserts/removals, and the ack
  // that lets main remember the adopted version.
  onHubCatalogUpdated: (callback: (p: { full: boolean; version: string; upserts: unknown[]; removedIds: Array<string | number>; seenIds?: string[]; protectedIds?: string[]; adoptedAt?: string | null }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { full: boolean; version: string; upserts: unknown[]; removedIds: Array<string | number>; seenIds?: string[]; protectedIds?: string[]; adoptedAt?: string | null }) => callback(p)
    ipcRenderer.on('hub-catalog-updated', handler)
    return () => { ipcRenderer.removeListener('hub-catalog-updated', handler) }
  },
  hubCatalogAdopted: (ack: string | { version: string; protectedIds?: string[] }) => ipcRenderer.invoke('hub-catalog-adopted', ack),
  onMobileOverridesUpdated: (callback: (p: { overrides: Record<string, { fp?: string; fields?: Record<string, string> }> }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { overrides: Record<string, { fp?: string; fields?: Record<string, string> }> }) => callback(p)
    ipcRenderer.on('mobile-overrides-updated', handler)
    return () => { ipcRenderer.removeListener('mobile-overrides-updated', handler) }
  },
  // 2026-10-20 — field values the user-edit journal decided (main/user-edits-sync.ts):
  // on the hub, a replica's edit just absorbed; on a replica, the hub's verdict.
  onUserEditsApplied: (callback: (p: { updates: Array<{ id: number; field: string; value: string }> }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { updates: Array<{ id: number; field: string; value: string }> }) => callback(p)
    ipcRenderer.on('user-edits-applied', handler)
    return () => { ipcRenderer.removeListener('user-edits-applied', handler) }
  },
  onDiscoverFeedUpdated: (callback: (p: { lanes: Array<{ id: string; title: string; cards: Array<{ lane: string; type: 'song' | 'album' | 'artist'; artist: string; title: string; year?: string; why: string; artUrl?: string; previewUrl?: string; brainPct?: number }> }>; generatedAt: number }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { lanes: Array<{ id: string; title: string; cards: Array<{ lane: string; type: 'song' | 'album' | 'artist'; artist: string; title: string; year?: string; why: string; artUrl?: string; previewUrl?: string; brainPct?: number }> }>; generatedAt: number }) => callback(p)
    ipcRenderer.on('discover-feed-updated', handler)
    return () => { ipcRenderer.removeListener('discover-feed-updated', handler) }
  },
  // 4.5.0-82 — windowed play counts derived from the per-play event
  // log. Returns { trackIdString: count } for plays in the last
  // `windowMs` ms. Used by Top 25's Last Week / Last Month views to
  // rank by ACTUAL plays in the window, not lifetime playCount.
  getWindowedPlayCounts: (windowMs: number): Promise<{ ok: boolean; counts: Record<string, number> }> =>
    ipcRenderer.invoke('get-windowed-play-counts', windowMs),
  loadChatHistory: (): Promise<{ ok: boolean; conversations: unknown[] }> =>
    ipcRenderer.invoke('load-chat-history'),
  saveChatHistory: (conversations: unknown[]): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('save-chat-history', conversations),
  loadPlaylists: (): Promise<{ ok: boolean; playlists: unknown[] }> =>
    ipcRenderer.invoke('load-playlists'),
  savePlaylists: (playlists: unknown[]): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('save-playlists', playlists),
  getClaudeStats: (): Promise<{ ok: boolean; sessionCallCount: number; callsToday: number; dailyCeiling: number; lastResetDate: string; cachedKeys: string[] }> =>
    ipcRenderer.invoke('get-claude-stats'),
  analyzeTrack: (trackId: number, colonPath: string, fingerprint: string): Promise<{ ok: boolean; bpm?: number; keyRoot?: string; keyMode?: 'major' | 'minor' | ''; camelotKey?: string; error?: string }> =>
    ipcRenderer.invoke('analyze-track', trackId, colonPath, fingerprint),
  // Brief 010 Phase 3 + Brief 014a: subscribe to worker progress. Fires
  // once per completed job with the current remaining count AND the
  // per-track analysis result so the renderer can dispatch UPDATE_TRACKS
  // and the audioAnalysisCounts memo recomputes in real time. The
  // per-track fields are optional — a job skipped at the librosa gate
  // emits only `remaining`. Returns an unsubscribe function.
  onAudioAnalysisProgress: (callback: (p: {
    remaining: number
    trackId?: number
    audioAnalysisAt?: number
    bpm?: number | null
    keyRoot?: string | null
    keyMode?: 'major' | 'minor' | '' | null
    camelotKey?: string | null
    keyConfidence?: number | null
    ok?: boolean
  }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, p: {
      remaining: number
      trackId?: number
      audioAnalysisAt?: number
      bpm?: number | null
      keyRoot?: string | null
      keyMode?: 'major' | 'minor' | '' | null
      camelotKey?: string | null
      keyConfidence?: number | null
      ok?: boolean
    }) => callback(p)
    ipcRenderer.on('audio-analysis:progress', handler)
    return () => { ipcRenderer.removeListener('audio-analysis:progress', handler) }
  },
  // Brief 010 Phase 4: queue-based backfill. Renderer sends jobs with
  // colon-paths; main resolves to absolute paths and enqueues. Status
  // poll fills in playback-paused state (no event for that — the worker
  // just keeps polling its own gate).
  audioAnalysisEnqueueMany: (jobs: Array<{ trackId: number; colonPath: string; fingerprint: string }>): Promise<{ ok: boolean; enqueued: number; totalQueued: number }> =>
    ipcRenderer.invoke('audio-analysis:enqueue-many', jobs),
  audioAnalysisStatus: (): Promise<{ ok: boolean; queueLength: number; workerRunning: boolean; isPlaybackActive: boolean }> =>
    ipcRenderer.invoke('audio-analysis:status'),
  audioAnalysisClearQueue: (): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('audio-analysis:clear-queue'),
  loadAppSettings: (): Promise<{ ok: boolean; settings: Record<string, unknown> | null }> =>
    ipcRenderer.invoke('load-app-settings'),
  saveAppSettings: (settings: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('save-app-settings', settings),
  // 4.5: settings UI reads this on the Sync tab to show "Last backup:
  // X ago" instead of chirping every successful sync in the pill.
  getLastLibrarySync: (): Promise<{
    ok: boolean | null
    reason: string | null
    at: number | null
    durationMs: number | null
    error: string | null
    scriptPresent: boolean
  }> =>
    ipcRenderer.invoke('get-last-library-sync'),
  // 4.5.0-83 — count of user-locked covers. Surfaced in Settings →
  // Library so the user can verify their hand-set artwork is
  // protected without having to grep Console.app for the launch line.
  getArtworkLockCount: (): Promise<{ ok: boolean; count: number }> =>
    ipcRenderer.invoke('get-artwork-lock-count'),
  // 4.5.0-91 — Phase 2.5 storage-mode + conflict surface for the UI.
  getStateConflicts: (): Promise<{
    mode: 'NAS' | 'local-primary';
    nasDir: string;
    localDir: string;
    nasMounted: boolean;
    conflicts: Array<{ file: string; localMtimeMs: number; nasMtimeMs: number; localPath: string; nasPath: string; localSizeBytes: number }>;
  }> => ipcRenderer.invoke('get-state-conflicts'),
  reconcileStateConflicts: (): Promise<{ ok: boolean; pushed: number; backups: string[]; error?: string }> =>
    ipcRenderer.invoke('reconcile-state-conflicts'),
  onReconcileStateProgress: (callback: (p: {
    phase: 'backup' | 'push' | 'verify'
    file: string
    index: number
    total: number
    localSizeBytes?: number
    totalBytes: number
  }) => void): () => void => {
    const handler = (_e: unknown, p: {
      phase: 'backup' | 'push' | 'verify'
      file: string
      index: number
      total: number
      localSizeBytes?: number
      totalBytes: number
    }) => callback(p)
    ipcRenderer.on('reconcile-state-progress', handler)
    return () => ipcRenderer.removeListener('reconcile-state-progress', handler)
  },
  // 4.5.0-87 — RAG (per-track embeddings + cosine retrieval) status +
  // backfill controls. Settings → Library exposes both.
  embeddingStatus: (): Promise<{ configured: boolean; count: number; total: number; stale: number }> =>
    ipcRenderer.invoke('embedding-status'),
  embeddingBackfill: (opts?: { force?: boolean }): Promise<{ ok: boolean; embedded: number; total: number; error?: string }> =>
    ipcRenderer.invoke('embedding-backfill', opts),
  // 4.5: brain-driven playlist suggestions — the playlist's embedding centroid's
  // nearest library tracks (vibe match). PlaylistView's "Suggested" strip filters
  // these for freshness + diversity instead of the old artist-match heuristic.
  playlistSimilar: (playlistIds: number[], clusters?: number, hint?: string, memory?: { hidden?: number[]; negatives?: number[] }): Promise<{ ok: boolean; hits: Array<{ trackId: number; score: number; cluster: number }>; clusterSeeds?: number[] }> =>
    ipcRenderer.invoke('playlist-similar', playlistIds, clusters, hint, memory),
  onEmbeddingBackfillProgress: (callback: (p: { done: number; total: number }) => void): () => void => {
    const handler = (_e: unknown, p: { done: number; total: number }) => callback(p)
    ipcRenderer.on('embedding-backfill-progress', handler)
    return () => ipcRenderer.removeListener('embedding-backfill-progress', handler)
  },
  // Brief 023: removed exportLibrarySnapshot / mobileOverridesPickFile /
  // mobileOverridesApply — vestigial mobile-sync feature that never
  // shipped. Plex (via Brief 020 tag write-back) is the mobile path now.
  setClaudeDailyCeiling: (ceiling: number): Promise<{ ok: boolean; dailyCeiling: number }> =>
    ipcRenderer.invoke('set-claude-daily-ceiling', ceiling),
  fetchAlbumArt: (artist: string, album: string, force?: boolean): Promise<{ ok: boolean; key?: string; hash?: string; error?: string }> =>
    ipcRenderer.invoke('fetch-album-art', artist, album, force),
  setCustomArtwork: (artist: string, album: string, imagePath: string): Promise<{ ok: boolean; key?: string; hash?: string; error?: string }> =>
    ipcRenderer.invoke('set-custom-artwork', artist, album, imagePath),
  removeArtwork: (artist: string, album: string, force?: boolean): Promise<{ ok: boolean; key?: string; locked?: boolean; error?: string }> =>
    ipcRenderer.invoke('remove-artwork', artist, album, force),
  chooseArtworkFile: (): Promise<{ ok: boolean; path?: string }> =>
    ipcRenderer.invoke('choose-artwork-file'),
  getTrackLyrics: (trackId: number): Promise<{ ok: boolean; plain?: string; synced?: string; instrumental?: boolean }> =>
    ipcRenderer.invoke('get-track-lyrics', trackId),
  // Replica (workmini): homemini's lyrics.json landed (main/ipc/lyrics-ipc.ts).
  onLyricsUpdated: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('lyrics-updated', handler)
    return () => { ipcRenderer.removeListener('lyrics-updated', handler) }
  },
  loadArtworkMap: (): Promise<{ ok: boolean; map: Record<string, string> }> =>
    ipcRenderer.invoke('load-artwork-map'),
  // 4.5.0-51: server-authoritative artwork resolver — used when the
  // renderer's in-memory map misses for an (artist, album) pair. Main
  // runs the full chain (exact key → normalized → recompute hash + disk
  // existence check) and returns the hash if the JPG is reachable.
  resolveArtwork: (artist: string, album: string): Promise<{ ok: boolean; hash: string | null }> =>
    ipcRenderer.invoke('resolve-artwork', artist, album),
  migrateArtworkKey: (oldArtist: string, oldAlbum: string, newArtist: string, newAlbum: string): Promise<{ ok: boolean; migrated?: boolean; hash?: string }> =>
    ipcRenderer.invoke('migrate-artwork-key', oldArtist, oldAlbum, newArtist, newAlbum),
  checkIpodMounted: (): Promise<{ mounted: boolean; name: string | null }> =>
    ipcRenderer.invoke('check-ipod-mounted'),
  getIpodCapacity: (): Promise<{ ok: boolean; totalBytes?: number; freeBytes?: number; mount?: string; fsName?: string; error?: string }> =>
    ipcRenderer.invoke('get-ipod-capacity'),
  getMusicLibraryPath: (): Promise<string> =>
    ipcRenderer.invoke('get-music-library-path'),
  // Spotify-style offline "Download" (streaming/cache machines only)
  trackLocalState: (ipodPath: string): Promise<'local' | 'streamed' | 'unknown'> =>
    ipcRenderer.invoke('track-local-state', ipodPath),
  loadDownloadsState: (): Promise<{ pinned: string[]; streaming: boolean }> =>
    ipcRenderer.invoke('load-downloads-state'),
  downloadTrack: (ipodPath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('download-track', ipodPath),
  removeDownload: (ipodPath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('remove-download', ipodPath),
  ejectIpod: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('eject-ipod'),
  // 4.4.12: import results now include an `artwork` field when the
  // imported file(s) had embedded album art that we successfully saved.
  // import-tracks de-duplicates by key (10 tracks from one album → one
  // artwork record). The renderer dispatches ADD_ARTWORK for each.
  importTracks: (filePaths: string[], nextId: number, format?: string): Promise<{
    ok: boolean
    tracks: unknown[]
    skippedDupes?: Array<{ src: string; matchedTitle: string; matchedArtist: string }>
    artwork?: Array<{ key: string; hash: string }>
  }> =>
    ipcRenderer.invoke('import-tracks', filePaths, nextId, format),
  // Single-file import for the renderer-side queue. Failures are
  // returned (not thrown) so the queue can mark and retry per item.
  importTrack: (srcPath: string, id: number, format?: string): Promise<{
    ok: boolean
    track?: unknown
    dupe?: { src: string; matchedTitle: string; matchedArtist: string }
    error?: string
    artwork?: { key: string; hash: string }
  }> =>
    ipcRenderer.invoke('import-track', srcPath, id, format),
  // 4.4.12: one-shot backfill for tracks imported before the import-time
  // extractor landed. Status check is cheap (single fs.stat); the
  // backfill itself is a longer-running parseFile loop that fires
  // `artwork-backfill-progress` events along the way.
  artworkBackfillStatus: (): Promise<{ ok: boolean; done: boolean }> =>
    ipcRenderer.invoke('artwork-backfill-status'),
  backfillEmbeddedArtwork: (tracks: Array<{ path: string; artist: string; album: string }>): Promise<{
    ok: boolean
    artwork?: Array<{ key: string; hash: string }>
    error?: string
  }> =>
    ipcRenderer.invoke('backfill-embedded-artwork', tracks),
  onArtworkBackfillProgress: (callback: (progress: { processed: number; total: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { processed: number; total: number }) => callback(progress)
    ipcRenderer.on('artwork-backfill-progress', handler)
    return () => { ipcRenderer.removeListener('artwork-backfill-progress', handler) }
  },
  // Brief 020 per-edit write-back: the tag write rewrote this track's
  // file. New size and fingerprint, for the renderer to apply and save.
  onTagWritebackFileChanged: (callback: (m: { id: number; fileSize: number; audioFingerprint?: string; fileVersion?: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, m: { id: number; fileSize: number; audioFingerprint?: string; fileVersion?: string }) => callback(m)
    ipcRenderer.on('tag-writeback:file-changed', handler)
    return () => { ipcRenderer.removeListener('tag-writeback:file-changed', handler) }
  },
  // V7 nightly check (main/self-care.ts): sizes measured on disk, for the
  // renderer to apply (UPDATE_TRACKS) and save like any edit.
  onSelfCareMeasured: (callback: (measured: Array<{ id: number; fileSize: number; audioFingerprint?: string; fileVersion?: string }>) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, m: Array<{ id: number; fileSize: number; audioFingerprint?: string; fileVersion?: string }>) => callback(m)
    ipcRenderer.on('self-care:measured', handler)
    return () => { ipcRenderer.removeListener('self-care:measured', handler) }
  },
  selfCareStatus: (): Promise<{ lastRunAt: number | null; needsYou: { orphanFiles: number; orphanBytes: number; playCacheHeld: string | null } } | null> =>
    ipcRenderer.invoke('self-care-status'),
  // Settings › Storage (V7): the one switch, and bringing songs back.
  offloadCheck: (): Promise<{ ok: boolean; counts?: { ready: number; notYet: number; alreadyMoved: number }; error?: string }> =>
    ipcRenderer.invoke('offload-audio-dry-run'),
  offloadConfirm: (): Promise<{ ok: boolean; reason?: 'count-failed' | 'nothing-ready'; counts?: { ready: number; notYet: number; alreadyMoved: number } }> =>
    ipcRenderer.invoke('offload-audio-confirm'),
  offloadStart: (opts?: { settingJustSaved?: boolean }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('offload-audio-start', opts),
  offloadBringBack: (): Promise<{ ok: boolean; restored?: number; error?: string }> =>
    ipcRenderer.invoke('offload-audio-rehydrate'),
  // Resolve folders + glob filtering on the main side; renderer only
  // ever sees individual audio file paths in the queue.
  importResolvePaths: (paths: string[]): Promise<{ ok: boolean; paths?: string[]; error?: string }> =>
    ipcRenderer.invoke('import-resolve-paths', paths),
  importPickFiles: (): Promise<{ ok: boolean; paths?: string[]; canceled?: boolean }> =>
    ipcRenderer.invoke('import-pick-files'),
  /**
   * Grant drag-dropped File objects onto the session import allowlist.
   * Uses Electron's webUtils.getPathForFile so synthetic File objects
   * (no native path) cannot mint arbitrary filesystem grants. Paths
   * then flow through the same enqueue/import pipeline as the picker.
   */
  allowDroppedImportPaths: (files: File[]): Promise<{ ok: boolean; paths?: string[]; error?: string }> => {
    const paths: string[] = []
    for (const f of files) {
      try {
        const p = webUtils.getPathForFile(f)
        if (p) paths.push(p)
      } catch { /* skip non-native File */ }
    }
    return ipcRenderer.invoke('import-allow-dropped-paths', paths)
  },
  saveLibrary: (tracks: unknown[], playlists?: unknown[], force?: boolean, adoption?: boolean, baseSeq?: number): Promise<{ ok: boolean; deletedPaths?: number; preservedOrphanCount?: number; error?: string; seq?: number }> =>
    ipcRenderer.invoke('save-library', tracks, playlists, force, adoption === true, baseSeq),
  // Project Fluidity Step 3: the library as library.json's exact bytes (packed off the
  // renderer's main thread), so main never unpacks it. Same answer as saveLibrary.
  saveLibraryBytes: (bytes: Uint8Array, opts: { adoption?: boolean; baseSeq?: number }): Promise<{ ok: boolean; deletedPaths?: number; preservedOrphanCount?: number; error?: string; seq?: number }> =>
    ipcRenderer.invoke('save-library-bytes', bytes, { adoption: opts?.adoption === true, baseSeq: opts?.baseSeq }),
  // Quit: main asks for the save the renderer is holding; the renderer answers once it is sent.
  onLibrarySaveFlush: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('library-save-flush', handler)
    return () => { ipcRenderer.removeListener('library-save-flush', handler) }
  },
  librarySaveFlushed: (): void => { ipcRenderer.send('library-save-flushed') },
  syncIpod: (existingIds: number[]): Promise<{ ok: boolean; newTracks: unknown[]; playlists: { name: string; trackIds: number[] }[]; totalIpod: number; error?: string }> =>
    ipcRenderer.invoke('sync-ipod', existingIds),
  // 4.5: third arg `convertOptions` enables iTunes-style "Convert
  // higher bit rate songs to N kbps AAC" at sync time. Lossless
  // sources are transcoded + cached; their iPod destination filename
  // is rewritten to .m4a and the iTunesDB entry updated. Optional —
  // omitted means original-quality copy (legacy behavior).
  syncToIpod: (tracks: unknown[], playlists: unknown[], convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }, syncOpts?: { wipeFirst?: boolean; origin?: 'activity-click' | 'full-library-click' }): Promise<{ ok: boolean; copied?: number; copyErrors?: number; totalTracks?: number; target?: number; landed?: number; shortfall?: number; verifyAttempts?: number; error?: string; cancelled?: boolean; pathRewrites?: Array<{ id: number; newPath: string }> }> =>
    ipcRenderer.invoke('sync-to-ipod', tracks, playlists, convertOptions, syncOpts),
  // 4.5.0-109: cancel an in-flight sync. Main flips a flag; the copy
  // loop checks it between files and bails with cancelled:true.
  cancelSync: (): Promise<{ ok: boolean; wasRunning: boolean }> =>
    ipcRenderer.invoke('cancel-sync'),
  // One button per iPod (2026-11-07): what one Sync puts on the plugged-in iPod.
  planIpodSync: (tracks: unknown[]): Promise<unknown> =>
    ipcRenderer.invoke('plan-ipod-sync', tracks),
  // The playlists the next sync writes on the plugged-in iPod, in order (writes nothing).
  previewIpodPlaylists: (passed: unknown[], tracks: unknown[]): Promise<unknown> =>
    ipcRenderer.invoke('preview-ipod-playlists', passed, tracks),
  // iPod songs stay on this Mac (2026-11-08): is everything the plan needs here? / fetch now.
  ipodLocalCheck: (planIds: number[]): Promise<unknown> =>
    ipcRenderer.invoke('ipod-local:check', planIds),
  ipodLocalKick: (): Promise<unknown> =>
    ipcRenderer.invoke('ipod-local:kick'),
  // A list iPod's Sync fetches the songs it needs itself (Brief 263).
  ipodLocalFetchForSync: (planIds: number[], ipodName: string): Promise<unknown> =>
    ipcRenderer.invoke('ipod-local:fetch-for-sync', planIds, ipodName),
  ipodLocalFetchForSyncStop: (): Promise<unknown> =>
    ipcRenderer.invoke('ipod-local:fetch-for-sync-stop'),
  buildWorkoutSyncSet: (tracks: Array<{
    id: number; title?: string; artist?: string; album?: string; genre?: string; year?: string | number
    playCount?: number; skipCount?: number; rating?: number; bpm?: number | null; codec?: string; fileSize?: number
    path?: string; audioMissing?: boolean
  }>, opts?: { target?: number; brief?: Record<string, unknown>; saveProfile?: boolean; pool?: { ids: number[]; fill: boolean; pinnedIds?: number[] } }): Promise<{
    ok: boolean
    trackIds?: number[]
    reserveIds?: number[]
    requested?: number
    shortfall?: number
    name?: string
    commentary?: string
    alacCount?: number
    total?: number
    rotatedFrom?: number
    weather?: { tempF: number; condition: string; description: string; placeLabel: string } | null
    brief?: Record<string, unknown>
    error?: string
  }> => ipcRenderer.invoke('build-workout-sync-set', tracks, opts),
  listMixtapes: (): Promise<{ ok: boolean; mixtapes: unknown[] }> =>
    ipcRenderer.invoke('mixtapes-list'),
  buildMixtape: (tracks: unknown[], dedication?: string, note?: string): Promise<{ ok: boolean; title?: string; commentary?: string; tracks?: number[]; linerNotes?: Array<{ id: number; note: string }>; leftovers?: number[]; error?: string }> =>
    ipcRenderer.invoke('build-mixtape', tracks, dedication, note),
  saveMixtape: (tape: unknown): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('mixtape-save', tape),
  deleteMixtape: (id: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('mixtape-delete', id),
  // 2026-10-22 — homemini's daily AI tapes (the phone's rail + Keep). The
  // client and its cache live in main (src/main/ai-mixtapes-client.ts).
  aiMixtapesGet: (): Promise<unknown> => ipcRenderer.invoke('ai-mixtapes:get'),
  aiMixtapesKeep: (id: string, kept: boolean): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('ai-mixtapes:keep', id, kept),
  onAiMixtapesUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('ai-mixtapes-updated', handler)
    return () => { ipcRenderer.removeListener('ai-mixtapes-updated', handler) }
  },
  dubMixtape: (payload: unknown): Promise<{ ok: boolean; outputs?: string[]; dir?: string; error?: string }> =>
    ipcRenderer.invoke('dub-mixtape', payload),
  // Encoder priming for a file (iTunSMPB) so the seam scheduler can skip
  // it instead of playing ~48ms of silence at every track change.
  // Custom playlist cover: pick a file (jpg/png/heic/webp…), normalized to
  // JPEG and copied into userData so moving the original can't break it.
  playlistNotesGet: (): Promise<{ ok: boolean; notes: Record<string, string> }> =>
    ipcRenderer.invoke('playlist-notes-get'),
  playlistNoteSet: (playlistId: string, text: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('playlist-note-set', playlistId, text),
  playlistCoversMap: (): Promise<{ ok: boolean; covers: Record<string, number>; dir: string }> =>
    ipcRenderer.invoke('playlist-covers-map'),
  pickPlaylistCover: (playlistId: string): Promise<{ ok: boolean; path?: string; stamp?: number; canceled?: boolean; error?: string }> =>
    ipcRenderer.invoke('playlist-cover-pick', playlistId),
  copyPlaylistCover: (fromId: string, toId: string): Promise<{ ok: boolean; copied?: boolean; error?: string }> =>
    ipcRenderer.invoke('playlist-cover-copy', fromId, toId),
  clearPlaylistCover: (playlistId: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('playlist-cover-clear', playlistId),
  // Replica (workmini): a cover mirrored from homemini landed in the folder.
  onPlaylistCoversUpdated: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('playlist-covers-updated', handler)
    return () => { ipcRenderer.removeListener('playlist-covers-updated', handler) }
  },
  gaplessTrim: (absPath: string): Promise<{ delaySamples: number; paddingSamples: number; sampleRate: number; delaySec: number; paddingSec: number; originalSamples?: number } | null> =>
    ipcRenderer.invoke('gapless-trim', absPath),
  saveMixtapeIntro: (data: ArrayBuffer, voiceId?: string): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('save-mixtape-intro', data, voiceId),
  listMixtapeVoices: (): Promise<{ ok: boolean; voices: Array<{ id: string; name: string }> }> =>
    ipcRenderer.invoke('mixtape-voices'),
  previewIpodSync: (tracks: unknown[], convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }): Promise<{ ok: boolean; plan: Array<{ id: number; action: 'keep' | 'copy' }>; leaving: Array<{ path: string; title: string; artist: string }>; deviceFileCount?: number; error?: string }> =>
    ipcRenderer.invoke('preview-ipod-sync', tracks, convertOptions),
  commitWorkoutSyncSet: (payload: { trackIds: number[]; name: string; commentary: string; alacCount: number; brief: Record<string, unknown>; weather?: unknown; convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }; added?: Array<{ id: number; title: string; artist: string }>; removed?: Array<{ id: number; title: string; artist: string }> }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('commit-workout-sync-set', payload),
  getWorkoutSyncState: (): Promise<{ ok: boolean; state?: { trackIds: number[]; name: string; convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }; commentary: string; syncedAt: string; alacCount: number } | null }> =>
    ipcRenderer.invoke('get-workout-sync-state'),
  getActivityProfiles: (): Promise<{ ok: boolean; profiles?: Array<Record<string, unknown>> }> =>
    ipcRenderer.invoke('get-activity-profiles'),
  // iPod Pool (2026-09-02) — the hand-built activity set.
  getActivityPool: (): Promise<{ ok: boolean; ids?: number[]; names?: Record<string, { t: string; a: string }>; max?: number; readOnly?: boolean; managed?: boolean; note?: string | null; device?: { id: string | null; name: string; primary: boolean } }> =>
    ipcRenderer.invoke('activity-pool-get'),
  addToActivityPool: (candidates: Array<{ id: number; title?: string; artist?: string; duration?: number; genre?: string; playCount?: number; rating?: number }>): Promise<{ ok: boolean; ids?: number[]; names?: Record<string, { t: string; a: string }>; added?: number; dupes?: number; skits?: number; rolledOff?: number; overflow?: number; max?: number; blocked?: Array<{ id: number; by: string }>; device?: { id: string | null; name: string; primary: boolean }; error?: string }> =>
    ipcRenderer.invoke('activity-pool-add', candidates),
  swapInActivityPool: (args: { oldId: number; newId: number; name?: { t: string; a: string } }): Promise<{ ok: boolean; ids?: number[]; names?: Record<string, { t: string; a: string }>; error?: string }> =>
    ipcRenderer.invoke('activity-pool-swap', args),
  removeFromActivityPool: (ids: number[]): Promise<{ ok: boolean; ids?: number[] }> =>
    ipcRenderer.invoke('activity-pool-remove', ids),
  clearActivityPool: (): Promise<{ ok: boolean; ids?: number[] }> =>
    ipcRenderer.invoke('activity-pool-clear'),
  getActivityBrainContext: (): Promise<{ ok: boolean; context?: unknown; promptBlock?: string }> =>
    ipcRenderer.invoke('get-activity-brain-context'),
  previewPlaceWeather: (place: string): Promise<{ ok: boolean; weather?: { tempF: number; condition: string; description: string; placeLabel?: string } | null }> =>
    ipcRenderer.invoke('preview-place-weather', place),
  getSyncHistory: (): Promise<{ ok: boolean; entries: Array<Record<string, unknown>> }> =>
    ipcRenderer.invoke('get-sync-history'),
  ipodArtworkFamilies: (): Promise<Array<{ family: string; name: string }>> =>
    ipcRenderer.invoke('ipod-artwork-families'),
  rememberIpodArtworkFamily: (family: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('ipod-artwork-remember', family),
  refreshDeezerPreview: (artist: string, title: string): Promise<{ ok: boolean; previewUrl?: string }> =>
    ipcRenderer.invoke('refresh-deezer-preview', artist, title),
  onIpodRoundTrip: (callback: (payload: { updates: Array<{ id: number; field: string; value: number }>; summary: { plays: number; tracks: number; otgLists: number; restored?: boolean } }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { updates: Array<{ id: number; field: string; value: number }>; summary: { plays: number; tracks: number; otgLists: number; restored?: boolean } }) => callback(payload)
    ipcRenderer.on('ipod-roundtrip', handler)
    return () => { ipcRenderer.removeListener('ipod-roundtrip', handler) }
  },
  onSyncProgress: (callback: (progress: { phase: 'copy' | 'preflight' | 'verify' | 'db' | 'cancelled' | 'error'; current: number; total: number; title: string; mode?: 'swap' | 'full'; summary?: string; leftEnds?: [number, number] }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { phase: 'copy' | 'preflight' | 'verify' | 'db' | 'cancelled' | 'error'; current: number; total: number; title: string; mode?: 'swap' | 'full'; summary?: string; leftEnds?: [number, number] }) => callback(progress)
    ipcRenderer.on('sync-progress', handler)
    return () => { ipcRenderer.removeListener('sync-progress', handler) }
  },
  onStateSaveLocked: (callback: (info: { reason: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { reason: string }) => callback(info)
    ipcRenderer.on('state-save-locked', handler)
    return () => { ipcRenderer.removeListener('state-save-locked', handler) }
  },
  loadUiState: (): Promise<{ ok: boolean; state: Record<string, unknown> | null }> =>
    ipcRenderer.invoke('load-ui-state'),
  // Brief 265: the format of the iPod plugged in (stored per iPod), and the convert cache.
  getIpodAudioProfile: (): Promise<unknown> => ipcRenderer.invoke('ipod-audio-profile:get'),
  setIpodAudioProfile: (change: unknown): Promise<unknown> => ipcRenderer.invoke('ipod-audio-profile:set', change),
  getConvertCacheStatus: (): Promise<unknown> => ipcRenderer.invoke('sync-convert-cache:status'),
  setConvertCacheCap: (capGb: number | null): Promise<unknown> => ipcRenderer.invoke('sync-convert-cache:set-cap', { capGb }),
  clearConvertCache: (): Promise<unknown> => ipcRenderer.invoke('sync-convert-cache:clear'),
  saveUiState: (state: Record<string, unknown>): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('save-ui-state', state),
  // Field-level write: changes only the keys / map entries named (common/ui-state-patch.ts).
  patchUiState: (patch: { set?: Record<string, unknown>; entries?: Record<string, Record<string, unknown>> }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('patch-ui-state', patch),
  // Spotify connect (PKCE) + Discover Weekly pull.
  spotifyStatus: (): Promise<{ ok: boolean; hasClientId: boolean; connected: boolean; connectedAt?: string; lastPullAt?: string; redirectUri: string }> =>
    ipcRenderer.invoke('spotify-status'),
  spotifySetClientId: (clientId: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('spotify-set-client-id', clientId),
  spotifyConnect: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('spotify-connect'),
  spotifyDisconnect: (): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('spotify-disconnect'),
  spotifyPullNow: (): Promise<{ ok: boolean; tracks?: number; topArtists?: string[]; error?: string }> =>
    ipcRenderer.invoke('spotify-pull-now'),
  // Playlist hub push (final-form sync): main adopted new hub state —
  // the renderer swaps its list in place, no reboot needed.
  onPlaylistsUpdated: (callback: (p: { playlists: unknown[] }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { playlists: unknown[] }) => callback(p)
    ipcRenderer.on('playlists-updated', handler)
    return () => { ipcRenderer.removeListener('playlists-updated', handler) }
  },
  // Sidebar pins — synced sidecar, no longer part of per-machine ui-state.
  loadPlaylistPins: (): Promise<{ ok: boolean; pins: { pinnedPlaylists: string[]; updatedAt: string } | null }> =>
    ipcRenderer.invoke('load-playlist-pins'),
  savePlaylistPins: (pinnedPlaylists: string[]): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('save-playlist-pins', pinnedPlaylists),
  // CD drive
  checkCdDrive: (): Promise<{ hasCd: boolean; volumeName?: string; volumePath?: string; trackCount?: number; discId?: string }> =>
    ipcRenderer.invoke('check-cd-drive'),
  getCdInfo: (): Promise<{ ok: boolean; volumeName?: string; volumePath?: string; discId?: string; matched?: boolean; artist?: string; album?: string; year?: string; genre?: string; tracks?: { number: number; title: string; duration: number; filePath: string }[]; error?: string }> =>
    ipcRenderer.invoke('get-cd-info'),
  ripCdTracks: (tracks: { number: number; title: string; duration: number; filePath: string }[], metadata: { artist: string; album: string; year: string; genre: string }, nextId: number): Promise<{ ok: boolean; tracks?: unknown[]; error?: string }> =>
    ipcRenderer.invoke('rip-cd-tracks', tracks, metadata, nextId),
  onCdRipProgress: (callback: (progress: { current: number; total: number; trackNumber: number; trackTitle: string; track?: unknown; error?: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { current: number; total: number; trackNumber: number; trackTitle: string; track?: unknown; error?: string }) => callback(progress)
    ipcRenderer.on('cd-rip-progress', handler)
    return () => { ipcRenderer.removeListener('cd-rip-progress', handler) }
  },
  onImportProgress: (callback: (progress: { current: number; total: number; title: string; error?: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { current: number; total: number; title: string; error?: string }) => callback(progress)
    ipcRenderer.on('import-progress', handler)
    return () => { ipcRenderer.removeListener('import-progress', handler) }
  },
  ejectCd: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('eject-cd'),
  // V5 Live Concert Mode — merge a declared live album into one gapless
  // ALAC "live set" + per-song cue offsets; sidecar CRUD; scratch cleanup.
  liveSetMerge: (
    tracks: Array<{ id: number; title: string; artist: string; path: string; durationMs: number }>,
    album: { name: string; artist: string; genre?: string; year?: string | number },
  ): Promise<{ ok: boolean; mergedPath?: string; cues?: Array<{ trackId: number; title: string; artist: string; startMs: number; durationMs: number }>; totalDurationMs?: number; error?: string }> =>
    ipcRenderer.invoke('live-set-merge', tracks, album),
  onLiveSetProgress: (callback: (progress: { stage: 'decode' | 'concat' | 'encode'; current: number; total: number; label: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { stage: 'decode' | 'concat' | 'encode'; current: number; total: number; label: string }) => callback(progress)
    ipcRenderer.on('live-set-progress', handler)
    return () => { ipcRenderer.removeListener('live-set-progress', handler) }
  },
  loadLiveSets: (): Promise<{ ok: boolean; sets: Record<string, { mergedTrackId: number; cues: Array<{ trackId: number; title: string; artist: string; startMs: number; durationMs: number }>; totalDurationMs: number; createdAt: string }> }> =>
    ipcRenderer.invoke('load-live-sets'),
  saveLiveSet: (albumKey: string, entry: { mergedTrackId: number; cues: Array<{ trackId: number; title: string; artist: string; startMs: number; durationMs: number }>; totalDurationMs: number; createdAt: string }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('save-live-set', albumKey, entry),
  removeLiveSet: (albumKey: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('remove-live-set', albumKey),
  // Where Jake left off in each Full Set (common/fullset-resume.ts). null clears.
  loadFullSetPositions: (): Promise<{ ok: boolean; spots: Record<string, { positionMs: number; durationMs: number; savedAt: string }> }> =>
    ipcRenderer.invoke('fullset-positions:load'),
  saveFullSetPosition: (mergedTrackId: number, spot: { positionMs: number; durationMs: number; savedAt: string } | null): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('fullset-positions:save', mergedTrackId, spot),
  // The poster rule (src/common/concert-poster.ts): a show's poster sits under its own artwork key.
  setConcertPoster: (albumKey: string, imagePath: string): Promise<{ ok: boolean; hash?: string; fields?: { poster: string; posterSource: 'jake-pick' | 'gig-poster' | 'film-one-sheet' | 'built'; posterMatte: string }; existing?: boolean; error?: string }> =>
    ipcRenderer.invoke('set-concert-poster', albumKey, imagePath),
  ensureConcertPoster: (albumKey: string, show: { band: string; show: string; year?: string | number }): Promise<{ ok: boolean; hash?: string; fields?: { poster: string; posterSource: 'jake-pick' | 'gig-poster' | 'film-one-sheet' | 'built'; posterMatte: string }; existing?: boolean; error?: string }> =>
    ipcRenderer.invoke('ensure-concert-poster', albumKey, show),
  extractConcertCrowd: (mergedTrackId: number, colonPath: string, cueStartsMs: number[], totalMs: number): Promise<{ ok: boolean; error?: string; startSec?: number }> =>
    ipcRenderer.invoke('extract-concert-crowd', mergedTrackId, colonPath, cueStartsMs, totalMs),
  // 2026-10-19 replica concert mirror: main pulled a new live-sets.json and/or
  // concert poster keys from the hub (src/main/replica-concerts.ts).
  onLiveSetsUpdated: (callback: (p: { liveSets: boolean; artwork: Array<{ key: string; hash: string }> }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { liveSets: boolean; artwork: Array<{ key: string; hash: string }> }) => callback(p)
    ipcRenderer.on('live-sets-updated', handler)
    return () => { ipcRenderer.removeListener('live-sets-updated', handler) }
  },
  // 2026-10-19 full artwork mirror (src/main/replica-artwork-mirror.ts): one
  // event per landed BATCH — index entries to merge + hashes whose bytes changed.
  onArtworkMirrorUpdated: (callback: (p: { entries: Record<string, string>; bares: string[] }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { entries: Record<string, string>; bares: string[] }) => callback(p)
    ipcRenderer.on('artwork-mirror-updated', handler)
    return () => { ipcRenderer.removeListener('artwork-mirror-updated', handler) }
  },
  getConcertCrowd: (mergedTrackId: number): Promise<string | null> =>
    ipcRenderer.invoke('get-concert-crowd', mergedTrackId),
  saveCrowdTuning: (t: Record<string, number>): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('save-crowd-tuning', t),
  loadCrowdTuning: (): Promise<Record<string, number> | null> =>
    ipcRenderer.invoke('load-crowd-tuning'),
  liveSetCleanup: (absPath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('live-set-cleanup', absPath),
  openSoundSettings: (): Promise<void> =>
    ipcRenderer.invoke('open-sound-settings'),
  recordPlay: (track: { title: string; artist: string; album: string; genre: string; pct?: number }): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('record-play', track),
  recordSkip: (track: { title: string; artist: string; pct?: number }): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('record-skip', track),
  // Brain #1 — listening memory (streaks/habits computed from the play log).
  getListeningMemory: () => ipcRenderer.invoke('get-listening-memory'),
  // Brain — Rediscover: owned-but-overlooked library picks + Music Man's pitch.
  getRediscovery: (force?: boolean) => ipcRenderer.invoke('get-rediscovery', force),
  // SCOTUS Archive — Poppy's Beck v. Prupis exhibit (one-of-one, not a song).
  scotusGetArchive: () => ipcRenderer.invoke('scotus:get-archive'),
  scotusGetAudio: () => ipcRenderer.invoke('scotus:get-audio'),
  scotusAmicus: (input: { mode: 'explain' | 'ask'; time?: number; question?: string; history?: Array<{ role: string; text: string }> }) =>
    ipcRenderer.invoke('scotus:amicus', input),
  recordRating: (track: { title: string; artist: string; album: string; rating: number }): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('record-rating', track),
  listAudioDevices: (): Promise<{ ok: boolean; devices: { id: number; name: string; transport: string; isDefault: boolean }[] }> =>
    ipcRenderer.invoke('list-audio-devices'),
  setAudioDevice: (deviceId: number): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('set-audio-device', deviceId),
  // 4.4.51 — auto-route-on-call. Renderer arms the mic-activity watcher
  // while music is playing + the feature is on; main polls and fires
  // call-state-changed on each mic on↔off flip.
  setCallWatch: (armed: boolean): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('set-call-watch', armed),
  onCallStateChanged: (callback: (state: { onCall: boolean }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: { onCall: boolean }) => callback(state)
    ipcRenderer.on('call-state-changed', handler)
    return () => { ipcRenderer.removeListener('call-state-changed', handler) }
  },
  // 4.1 Library Maintenance: ALAC play-cache management. Replaces the
  // launch-time prewarm scanner with explicit user-triggered actions.
  prepareAlacCache: (): Promise<{ ok: boolean; processed?: number; transcoded?: number; total?: number; cancelled?: boolean; error?: string }> =>
    ipcRenderer.invoke('prepare-alac-cache'),
  cancelAlacCache: (): void => { ipcRenderer.send('cancel-alac-cache') },
  onPrepareAlacCacheProgress: (callback: (p: { processed: number; transcoded: number; total: number; title: string; artist: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, p: { processed: number; transcoded: number; total: number; title: string; artist: string }) => callback(p)
    ipcRenderer.on('prepare-alac-cache:progress', handler)
    return () => { ipcRenderer.removeListener('prepare-alac-cache:progress', handler) }
  },
  pruneAlacCache: (): Promise<{ ok: boolean; pruned?: number; bytesFreed?: number; error?: string }> =>
    ipcRenderer.invoke('prune-alac-cache'),
  scanLibraryOrphans: (): Promise<{
    ok: boolean
    trackCount?: number
    diskCount?: number
    orphanCount?: number
    orphanBytes?: number
    samples?: Array<{ basename: string; mtimeMs: number; size: number }>
    error?: string
  }> => ipcRenderer.invoke('scan-library-orphans'),
  purgeLibraryOrphans: (): Promise<{ ok: boolean; deleted?: number; bytesFreed?: number; error?: string; reason?: string }> =>
    ipcRenderer.invoke('purge-library-orphans'),
  scanDeadTracks: (): Promise<{
    ok: boolean
    count?: number
    tracks?: Array<{ id: number; title: string; artist: string; path: string }>
    error?: string
  }> => ipcRenderer.invoke('scan-dead-tracks'),
  removeDeadTracks: (): Promise<{ ok: boolean; removed?: number; error?: string; reason?: string }> =>
    ipcRenderer.invoke('remove-dead-tracks'),
  // Read the iPod's actual iTunesDB so the UI can show the real
  // device state (the "On This iPod" view from classic iTunes).
  brainStatus: (): Promise<Record<string, unknown> & { ok: boolean }> =>
    ipcRenderer.invoke('brain-status'),
  getIpodDbTracks: (): Promise<{ ok: boolean; tracks: unknown[]; playlists: { name: string; trackIds: number[] }[]; total: number; error?: string }> =>
    ipcRenderer.invoke('get-ipod-db-tracks'),
  // Fires when library.json is modified on disk by something other than
  // the running app (e.g. a core/ Python maintenance script). The
  // renderer responds by calling loadTracks() and dispatching the fresh
  // state — preventing the "app overwrote the repair" class of bug.
  onLibraryExternalChange: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('library-external-change', handler)
    return () => { ipcRenderer.removeListener('library-external-change', handler) }
  },

  // ── Bandcamp Store v4 (embedded WebContentsView lifecycle) ──
  bandcampMount: (bounds: { x: number; y: number; width: number; height: number }): Promise<{ ok: true }> =>
    ipcRenderer.invoke('bandcamp:mount', bounds),
  bandcampResize: (bounds: { x: number; y: number; width: number; height: number }): Promise<{ ok: true }> =>
    ipcRenderer.invoke('bandcamp:resize', bounds),
  bandcampSetVisible: (visible: boolean): Promise<{ ok: true }> =>
    ipcRenderer.invoke('bandcamp:set-visible', visible),
  bandcampUnmount: (): Promise<{ ok: true }> => ipcRenderer.invoke('bandcamp:unmount'),
  // 4.5.0-47: Bandcamp in-browser nav controls so the renderer can paint
  // a real back arrow above the embedded WebContentsView.
  bandcampNavState: (): Promise<{ ok: boolean; canGoBack: boolean; canGoForward: boolean; url: string; title: string }> =>
    ipcRenderer.invoke('bandcamp:nav-state'),
  bandcampGoBack: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('bandcamp:go-back'),
  bandcampGoForward: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('bandcamp:go-forward'),
  // ── The Qobuz window (2026-12-13): the same embedded window as Bandcamp ──
  qobuzMount: (bounds: { x: number; y: number; width: number; height: number }): Promise<{ ok: true }> =>
    ipcRenderer.invoke('qobuz:mount', bounds),
  qobuzResize: (bounds: { x: number; y: number; width: number; height: number }): Promise<{ ok: true }> =>
    ipcRenderer.invoke('qobuz:resize', bounds),
  qobuzSetVisible: (visible: boolean): Promise<{ ok: true }> => ipcRenderer.invoke('qobuz:set-visible', visible),
  qobuzUnmount: (): Promise<{ ok: true }> => ipcRenderer.invoke('qobuz:unmount'),
  qobuzNavState: (): Promise<{ ok: boolean; canGoBack: boolean; canGoForward: boolean; url: string; title: string }> =>
    ipcRenderer.invoke('qobuz:nav-state'),
  qobuzGoBack: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('qobuz:go-back'),
  qobuzGoForward: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('qobuz:go-forward'),
  qobuzOpenUrl: (url: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('qobuz:open-url', url),
  onQobuzUrlChanged: (callback: (p: { url: string; title: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { url: string; title: string }) => callback(p)
    ipcRenderer.on('qobuz:url-changed', handler)
    return () => { ipcRenderer.removeListener('qobuz:url-changed', handler) }
  },
  // ── streamrip download store (paste-a-link → rip CLI → import) ──
  streamripStatus: (): Promise<{ ok: boolean; installed?: boolean; version?: string; reason?: string }> =>
    ipcRenderer.invoke('streamrip:status'),
  streamripDownload: (url: string): Promise<{ ok: boolean; imported?: number; dupes?: number; error?: string }> =>
    ipcRenderer.invoke('streamrip:download', url),
  streamripSearch: (opts: { query: string; source?: string; mediaType?: string; numResults?: number }): Promise<{ ok: boolean; results?: Array<{ source: string; mediaType: string; id: string; desc: string }>; error?: string }> =>
    ipcRenderer.invoke('streamrip:search', opts),
  streamripDownloadId: (source: string, mediaType: string, id: string, addedVia?: string, jobId?: string): Promise<{ ok: boolean; imported?: number; dupes?: number; error?: string }> =>
    ipcRenderer.invoke('streamrip:download-id', source, mediaType, id, addedVia, jobId),
  qobuzAlbumSongs: (albumId: string): Promise<{ ok: boolean; songs?: Array<{ id: string; number: string; title: string; artist: string; guest: string; length: string; playable: boolean }>; error?: string }> =>
    ipcRenderer.invoke('streamrip:qobuz-album-songs', albumId),
  streamripDownloadByQuery: (opts: { artist?: string; askedArtist?: string; title?: string; song?: string; album?: string; durationMs?: number; cleanedSource?: boolean; explicitSource?: boolean; releaseYear?: number; collectionId?: number; trackCount?: number; sourceEdition?: unknown; addedVia?: string; forIpodList?: string; jobId?: string; qobuz?: { id: string; how: string } }): Promise<{ ok: boolean; imported?: number; dupes?: number; error?: string; matchDesc?: string; outcome?: string; alternatives?: Array<{ provider: string; desc: string; reason: string }>; via?: 'id' | 'walk'; how?: string; fellBack?: string }> =>
    ipcRenderer.invoke('streamrip:download-by-query', opts),
  // Does Qobuz have this album edition? Asked before an album job downloads (Brief 255).
  checkQobuzAlbum: (opts: AlbumPreflightRequest): Promise<AlbumPreflight> =>
    ipcRenderer.invoke('check-qobuz-album', opts),
  // A song not found anywhere isn't searched again the same way for a week (Brief 257).
  shopNotFound: {
    check: (key: string): Promise<{ at: number; outcome: string } | null> => ipcRenderer.invoke('shop-not-found:check', key),
    note: (key: string, outcome: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('shop-not-found:note', key, outcome),
    forget: (key: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('shop-not-found:forget', key),
  },
  streamripCancelActive: (jobId?: string): Promise<{ ok: boolean; killed: number }> =>
    ipcRenderer.invoke('streamrip:cancel-active', jobId),
  // Brief 258: an album's songs landing ("7 of 12"), and the saved Downloads list.
  onStreamripJobProgress: (callback: (p: { jobId: string; have: number; of: number; reset?: boolean }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { jobId: string; have: number; of: number; reset?: boolean }) => callback(p)
    ipcRenderer.on('streamrip:job-progress', handler)
    return () => { ipcRenderer.removeListener('streamrip:job-progress', handler) }
  },
  // A job's end, for a window that reloaded while main kept the job going (it re-attached instead of starting it again).
  onStreamripJobEnded: (callback: (p: { jobId: string; result: import('../common/download-lanes').JobEndResult }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { jobId: string; result: import('../common/download-lanes').JobEndResult }) => callback(p)
    ipcRenderer.on('streamrip:job-ended', handler)
    return () => { ipcRenderer.removeListener('streamrip:job-ended', handler) }
  },
  downloadQueueLoad: (): Promise<import('../common/download-lanes').SavedQueueDoc | null> =>
    ipcRenderer.invoke('download-queue:load'),
  downloadQueueSave: (jobs: unknown[]): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('download-queue:save', jobs),
  streamripGetQobuz: (): Promise<{ ok: boolean; configured: boolean; email?: string }> =>
    ipcRenderer.invoke('streamrip:get-qobuz'),
  streamripSetQobuz: (email: string, password: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('streamrip:set-qobuz', email, password),
  streamripSetQobuzToken: (userId: string, token: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('streamrip:set-qobuz-token', userId, token),

  // ── Record Shop (6.0): an item's catalogue identity + library ownership by recording identity ──
  recordShop: {
    resolve: (req: unknown): Promise<unknown> => ipcRenderer.invoke('record-shop:resolve', req),
  },
  /** Compare editions (read-only): the per-track judge behind a refused album. Acquires nothing. */
  nearEdition: {
    compare: (req: unknown): Promise<unknown> => ipcRenderer.invoke('near-edition:compare', req),
  },
  // ── Bandcamp Store v4 (download -> library events) ──
  onBandcampTrackImported: (callback: (track: { id?: number; title?: string; artist?: string; album?: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, t: { id?: number; title?: string; artist?: string; album?: string }) => callback(t)
    ipcRenderer.on('bandcamp:track-imported', handler)
    return () => { ipcRenderer.removeListener('bandcamp:track-imported', handler) }
  },
  onBandcampImportFailed: (callback: (reason: { filename: string; error: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, r: { filename: string; error: string }) => callback(r)
    ipcRenderer.on('bandcamp:import-failed', handler)
    return () => { ipcRenderer.removeListener('bandcamp:import-failed', handler) }
  },
  // 4.5.0-46: per-FILE failure inside a Bandcamp batch. The wholesale
  // `bandcamp:import-failed` above fires once per download (zip/single
  // failed before importOneFile got to run); this fires once per
  // INDIVIDUAL file that importOneFile rejected, so Jake sees the
  // actual codec/permission/etc. reason in the LCD pill.
  onBandcampPerFileFailed: (callback: (reason: { filename: string; error: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, r: { filename: string; error: string }) => callback(r)
    ipcRenderer.on('bandcamp:per-file-failed', handler)
    return () => { ipcRenderer.removeListener('bandcamp:per-file-failed', handler) }
  },
  // 4.5.0-48: every track in an album zip was already in the library
  // (clean re-purchase). Soft INFO notice, not an error — pre-fix
  // these triggered "import produced no tracks (all duplicates?)"
  // which was technically accurate but read as broken.
  onBandcampAllDuplicates: (callback: (info: { filename: string; dupeCount: number }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, i: { filename: string; dupeCount: number }) => callback(i)
    ipcRenderer.on('bandcamp:all-duplicates', handler)
    return () => { ipcRenderer.removeListener('bandcamp:all-duplicates', handler) }
  },
  // 4.4.85: per-file progress so the now-playing pill renders Bandcamp
  // batches via the same setImport() drag-drop uses. Fires once per file
  // (running:true) + a final running:false when the batch finishes, then
  // a zero-total event ~1.5s later to clear the pill.
  onBandcampBatchProgress: (callback: (p: { current: number; total: number; trackTitle: string; errors: number; running: boolean }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { current: number; total: number; trackTitle: string; errors: number; running: boolean }) => callback(p)
    ipcRenderer.on('bandcamp:batch-progress', handler)
    return () => { ipcRenderer.removeListener('bandcamp:batch-progress', handler) }
  },
  // 4.5: navigation context for the library-ownership header strip.
  // Fires on every page navigation inside the Bandcamp WebContentsView.
  // Artist/album slugs are null when the page isn't a per-artist URL
  // (bandcamp.com home, search, account pages, etc.).
  onBandcampUrlChanged: (callback: (p: { url: string; title: string; artistSlug: string | null; albumSlug: string | null }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, p: { url: string; title: string; artistSlug: string | null; albumSlug: string | null }) => callback(p)
    ipcRenderer.on('bandcamp:url-changed', handler)
    return () => { ipcRenderer.removeListener('bandcamp:url-changed', handler) }
  },

  // 4.4.13 — Inbox auto-import. Main-side chokidar watches a folder
  // (default ~/Music2/_inbox) and emits `inbox-files-detected` with a
  // batched array of audio file paths whenever new files appear. App.tsx
  // subscribes once on mount and calls the same enqueueFiles() that
  // drag-and-drop uses, with deleteSourceOnSuccess set so the queue
  // worker removes each file from the inbox after a successful import.
  onInboxFilesDetected: (callback: (paths: string[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, paths: string[]) => callback(paths)
    ipcRenderer.on('inbox-files-detected', handler)
    return () => { ipcRenderer.removeListener('inbox-files-detected', handler) }
  },
  // Called by the import queue worker after a successful (or dupe-skipped)
  // import of an inbox file. Main-side delete is path-gated to the
  // currently-watched inbox, so even a confused renderer can't ask main
  // to rm an arbitrary file.
  deleteInboxSource: (filePath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('delete-inbox-source', filePath),
  // SettingsModal uses this to show the resolved default path (~/Music2/_inbox)
  // as a placeholder when the user hasn't picked a custom location yet.
  getDefaultInboxPath: (): Promise<{ ok: boolean; path: string }> =>
    ipcRenderer.invoke('get-default-inbox-path'),
  // 4.4.18 — Library sync orchestrator status. Main fires this after
  // each sync run (post-import / post-metadata-edit / post-playlist /
  // 10-min safety-net tick). App.tsx maps the result to a setNotice
  // call so the user sees outcomes in NowPlaying's LCD-pill mode 4.
  onLibrarySyncStatus: (callback: (status: {
    ok: boolean
    reason: 'import' | 'metadata-edit' | 'playlist' | 'safety-net' | 'manual'
    error?: string
    /** Deferred by the NAS breaker — not a failure; retries on its own. */
    deferred?: boolean
    durationMs?: number
  }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: Parameters<typeof callback>[0]) => callback(status)
    ipcRenderer.on('library-sync-status', handler)
    return () => { ipcRenderer.removeListener('library-sync-status', handler) }
  },

  // 4.4.28 — Home view: structured music news + notable releases from
  // the existing RSS infrastructure (Pitchfork BNA / Stereogum /
  // The Quietus). Both share a one-hour parsed cache in main, so
  // calling both from HomeView is one network round-trip per hour.
  getMusicNews: (): Promise<{ ok: boolean; items: Array<{ title: string; link: string; source: string; pubDate: string; imageUrl?: string; isReleaseReview: boolean }> }> =>
    ipcRenderer.invoke('get-music-news'),
  getNotableReleases: (): Promise<{ ok: boolean; items: Array<{ title: string; link: string; source: string; pubDate: string; imageUrl?: string; isReleaseReview: boolean }> }> =>
    ipcRenderer.invoke('get-notable-releases'),
  openExternalUrl: (url: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('open-external-url', url),

  // 4.4.29 — Brooklyn weather for the Home view greeting (10-min cache
  // in main). Returns null weather if the OPENWEATHER_API_KEY isn't
  // configured; renderer should fall back to a date-only header.
  getBrooklynWeather: (): Promise<{ ok: boolean; weather: { tempF: number; condition: string; description: string } | null }> =>
    ipcRenderer.invoke('get-brooklyn-weather'),

  // 2026-10-19 — Home › Shows: homemini's ranked concerts feed
  // (GET /api/concerts + /discover), cached in main; Bandsintown + the venue
  // calendars when homemini and the cache are both away. get = no network;
  // refresh = one GET pair (throttled). See src/common/concerts-feed.ts.
  concertsGet: (): Promise<unknown> => ipcRenderer.invoke('concerts:get'),
  concertsRefresh: (): Promise<unknown> => ipcRenderer.invoke('concerts:refresh'),
  // 2026-10-29 — Going / I went + "What they've been playing" (setlist.fm),
  // on homemini (src/common/concerts-going.ts).
  concertsRsvps: (): Promise<unknown> => ipcRenderer.invoke('concerts:rsvps'),
  concertsSetGoing: (eventId: string, status: boolean | 'going' | 'interested' | null, show?: unknown): Promise<unknown> => ipcRenderer.invoke('concerts:set-going', eventId, status, show),
  concertsSetAttended: (eventId: string, answer: 'yes' | 'no' | null): Promise<unknown> => ipcRenderer.invoke('concerts:set-attended', eventId, answer),
  concertsLately: (artist: string): Promise<unknown> => ipcRenderer.invoke('concerts:lately', artist),
  onConcertsUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('concerts-updated', handler)
    return () => { ipcRenderer.removeListener('concerts-updated', handler) }
  },

  // 4.4.34 — Upcoming releases (not yet out) for the user's top library
  // artists, via MusicBrainz release-group queries. Batched 25-OR
  // clauses per request so 60 artists = ~3 requests. 24h aggregate
  // cache in main; cold call ~2-4 sec.
  getUpcomingReleasesPersonal: (): Promise<{ ok: boolean; items: Array<{ title: string; artist: string; releaseDate: string; mbid: string; coverUrl: string }> }> =>
    ipcRenderer.invoke('get-upcoming-releases-personal'),

  // Per-artist photo (Deezer, identity-confirmed — artist-photo.ts), 30-day
  // disk cache, single-flight in main. Returns
  // { ok: true, slug: '<slug>' | null }. The renderer loads photos via
  // the artist-image:// custom protocol scheme; this IPC just kicks
  // the fetch + tells the renderer when a slug is ready to render.
  getArtistImage: (artist: string): Promise<{ ok: boolean; slug: string | null }> =>
    ipcRenderer.invoke('get-artist-image', artist),
  // Genre Iceberg: listener counts that rank a genre's artists (artist-listeners.json).
  artistListeners: (): Promise<Record<string, number>> => ipcRenderer.invoke('artist-listeners'),
  // Year in Review: the nightly facts from homemini, mirrored locally (yir-mirror.ts).
  yirGet: (year?: number): Promise<Record<string, unknown> | null> => ipcRenderer.invoke('yir:get', year),
  // The Review's check on a saved artist photo (common/yir-photo.ts): size, detail, focus.
  // Instagram Story files (src/main/yir-export.ts): one card's index, or 'all'.
  yirExport: (which: number[] | 'all'): Promise<{ ok: boolean; dir?: string; stills?: string[]; videos?: string[]; note?: string; error?: string }> => ipcRenderer.invoke('yir:export', which),
  onYirExportProgress: (cb: (p: { done: number; total: number }) => void): (() => void) => {
    const h = (_e: unknown, p: { done: number; total: number }): void => cb(p)
    ipcRenderer.on('yir:export-progress', h)
    return () => { ipcRenderer.removeListener('yir:export-progress', h) }
  },
  yirPhotoQuality: (slug: string): Promise<{ width: number; height: number; detail: number; focus: number; ok: boolean } | null> => ipcRenderer.invoke('yir:photo-quality', slug),
  // 4.5: Wikipedia summary for artist detail page. 24h disk cache.
  getArtistWiki: (artist: string): Promise<{ ok: boolean; extract: string | null; pageUrl: string | null }> =>
    ipcRenderer.invoke('get-artist-wiki', artist),
  // 2026-10-20 — homemini's pre-built artist profile (bio, facts, members;
  // src/common/artist-profile.ts), cached in main. get = disk only, instant;
  // refresh = one GET (ETag) + member photos.
  artistProfileGet: (name: string): Promise<unknown> => ipcRenderer.invoke('artist-profile:get', name),
  artistProfileRefresh: (name: string): Promise<unknown> => ipcRenderer.invoke('artist-profile:refresh', name),
  // 2026-11-10 — the artist page's first frame: every cached profile, and which
  // artists have a photo on disk (no network either way). Main pushes
  // 'artist-profile:updated' (the new state) as each profile photo lands.
  artistProfileAll: (): Promise<unknown> => ipcRenderer.invoke('artist-profile:all'),
  artistPhotosKnown: (names: string[]): Promise<unknown> => ipcRenderer.invoke('artist-photos:known', names),
  onArtistProfileUpdated: (cb: (state: unknown) => void): (() => void) => {
    const handler = (_e: unknown, state: unknown): void => cb(state)
    ipcRenderer.on('artist-profile:updated', handler)
    return () => { ipcRenderer.removeListener('artist-profile:updated', handler) }
  },
  // 2026-12-04 — the Mac's copy of every artist's profile: the page's names go to main
  // once, main syncs with homemini and pushes 'artist-profile:synced' (changed states);
  // prefetch = the credited header photos of artists a page links to.
  artistProfileSync: (names: string[]): Promise<unknown> => ipcRenderer.invoke('artist-profile:sync', names),
  artistProfilePrefetch: (names: string[]): Promise<unknown> => ipcRenderer.invoke('artist-profile:prefetch', names),
  onArtistProfileSynced: (cb: (states: unknown) => void): (() => void) => {
    const handler = (_e: unknown, states: unknown): void => cb(states)
    ipcRenderer.on('artist-profile:synced', handler)
    return () => { ipcRenderer.removeListener('artist-profile:synced', handler) }
  },
  // 2026-12-24 (Brief 275) — homemini's extras for every artist, kept on this Mac (the
  // Top 1000 count, iPods, records not owned, nearest artists), and each cover's colour.
  artistExtrasAll: (): Promise<unknown> => ipcRenderer.invoke('artist-extras:all'),
  onArtistExtrasSynced: (cb: (extras: unknown) => void): (() => void) => {
    const handler = (_e: unknown, extras: unknown): void => cb(extras)
    ipcRenderer.on('artist-extras:synced', handler)
    return () => { ipcRenderer.removeListener('artist-extras:synced', handler) }
  },
  coverColoursAll: (): Promise<unknown> => ipcRenderer.invoke('cover-colours:all'),
  coverColoursLearn: (entries: Record<string, string>): Promise<unknown> => ipcRenderer.invoke('cover-colours:learn', entries),
  /** Jake's own photo of a band member: a dropped image File, or null to open a picker. */
  artistMemberPhotoSet: (artist: string, member: string, file: File | null): Promise<unknown> => {
    let path: string | null = null
    if (file) {
      // webUtils, so a synthetic File (no native path) can't name a file on disk.
      try { path = webUtils.getPathForFile(file) || null } catch { path = null }
      if (!path) return Promise.resolve({ ok: false, error: 'That picture has no file on this Mac. Save it first, then drop the file.' })
    }
    return ipcRenderer.invoke('artist-profile:set-member-photo', artist, member, path)
  },
  /** Jake's own photo of the artist (a picker), and the usual picture back (Brief 275). */
  artistPhotoSet: (artist: string): Promise<unknown> => ipcRenderer.invoke('artist-profile:set-artist-photo', artist),
  artistPhotoClear: (artist: string): Promise<unknown> => ipcRenderer.invoke('artist-profile:clear-artist-photo', artist),
  // 2026-10-18 — synced picks (TOP 20 ISLAND ALBUMS + 10 FAVORITE ARTISTS),
  // shared with the phone through homemini. kind = 'island-albums' |
  // 'favorite-artists'. get = cache only; refresh = GET + replay a queued
  // edit; save = queue + PUT. Main pushes 'synced-picks-updated' (the new
  // state) whenever what the shelf should draw changes.
  syncedPicksGet: (kind: string): Promise<unknown> => ipcRenderer.invoke('synced-picks:get', kind),
  syncedPicksRefresh: (kind: string): Promise<unknown> => ipcRenderer.invoke('synced-picks:refresh', kind),
  syncedPicksSave: (kind: string, values: unknown[], from?: { tailKnown: boolean }): Promise<unknown> => ipcRenderer.invoke('synced-picks:save', kind, values, from),
  onSyncedPicksUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('synced-picks-updated', handler)
    return () => { ipcRenderer.removeListener('synced-picks-updated', handler) }
  },
  // 2026-10-18 — launch page "G": the Home spotlight from homemini
  // (GET /api/home-spotlight), cached in main; this Mac's own history when
  // homemini is away. get = no network; refresh = one GET (throttled).
  homeSpotlightGet: (): Promise<unknown> => ipcRenderer.invoke('home-spotlight:get'),
  homeSpotlightRefresh: (): Promise<unknown> => ipcRenderer.invoke('home-spotlight:refresh'),
  onHomeSpotlightUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('home-spotlight-updated', handler)
    return () => { ipcRenderer.removeListener('home-spotlight-updated', handler) }
  },
  // 2026-10-20 — the three Home rows under G (GET /api/home-shelves), cached
  // in main; with no fresh copy the renderer builds them from this Mac's
  // library + play history (src/common/home-shelves-doc.ts).
  // The Top 1000 (2026-10-23) — homemini's /api/top1000.
  top1000List: (): Promise<unknown> => ipcRenderer.invoke('top1000:list'),
  // The blind check (2026-11-24) — homemini's /api/top1000/audit; answers queue on disk in main.
  top1000AuditNext: (): Promise<unknown> => ipcRenderer.invoke('top1000-audit:next'),
  top1000AuditAnswer: (input: { qid: string | number; choice: string }): Promise<unknown> => ipcRenderer.invoke('top1000-audit:answer', input),
  // Every non-Original iPod's list (2026-11-07) — homemini writes it; read-only here.
  ipodListsGet: (): Promise<unknown> => ipcRenderer.invoke('ipod-lists:get'),
  // The iPod menu's photo (2026-12-13), a data URL, or null on a Mac without it.
  ipodMenuPhoto: (): Promise<unknown> => ipcRenderer.invoke('ipod-menu-photo:get'),
  // The brain's picks waiting for Jake (2026-11-09): read, and Approve / Skip.
  ipodListProposals: (deviceId: string): Promise<unknown> => ipcRenderer.invoke('ipod-lists:proposals', deviceId),
  rocksurgenceWeek: (week?: string): Promise<unknown> => ipcRenderer.invoke('rocksurgence:week', week),
  ipodWantedShelf: (force?: boolean): Promise<unknown> => ipcRenderer.invoke('ipod-lists:wanted-shelf', force === true),
  ipodListDecide: (input: { deviceId: string; approve?: number[]; reject?: number[] }): Promise<unknown> => ipcRenderer.invoke('ipod-lists:decide', input),
  // "iPod color…" (2026-11-09): an iPod list's cover colour; and a custom-colour cover homemini drew.
  ipodListSetColor: (input: { deviceId: string; color: string }): Promise<unknown> => ipcRenderer.invoke('ipod-lists:set-color', input),
  ipodCoverGet: (key: string): Promise<unknown> => ipcRenderer.invoke('ipod-cover:get', key),
  // 2026-11-13: a month's or the year's cover, drawn by homemini.
  periodCoverGet: (remoteId: string, fresh?: boolean | 'kept'): Promise<unknown> => ipcRenderer.invoke('period-cover:get', remoteId, fresh === 'kept' ? 'kept' : fresh === true),
  // 2026-11-13: event covers. A month wears one only after Jake approves it.
  eventCoverGet: (ym: string): Promise<unknown> => ipcRenderer.invoke('event-cover:get', ym),
  eventCoverDecide: (input: { ym: string; decision: string }): Promise<unknown> => ipcRenderer.invoke('event-cover:decide', input),
  eventCoverTone: (input: { id: string; tone: string }): Promise<unknown> => ipcRenderer.invoke('event-cover:tone', input),
  eventCoverWish: (input: { ym: string; text: string }): Promise<unknown> => ipcRenderer.invoke('event-cover:wish', input),
  // Rename… (2026-11-09): an iPod list's name (never the iPod's), and the Top 1000's display name.
  ipodListRename: (input: { deviceId: string; name: string }): Promise<unknown> => ipcRenderer.invoke('ipod-lists:rename', input),
  // The playlists on one iPod (2026-11-14; main/ipc/ipod-playlists-ipc.ts).
  ipodPlaylistsGet: (device: string, opts?: { fresh?: boolean; ipodName?: string }): Promise<unknown> => ipcRenderer.invoke('ipod-playlists:get', device, opts),
  ipodPlaylistsSave: (input: { device: string; id?: string; name?: string; trackIds?: number[]; defaults: string[]; ipodName: string; alsoOnIpod?: number[] }): Promise<unknown> => ipcRenderer.invoke('ipod-playlists:save', input),
  ipodPlaylistsDelete: (input: { device: string; id: string }): Promise<unknown> => ipcRenderer.invoke('ipod-playlists:delete', input),
  ipodPlaylistsAnswer: (input: { device: string; id: string; choice: 'add' | 'drop' | 'rename'; name?: string; ipodName?: string; defaults?: string[] }): Promise<unknown> => ipcRenderer.invoke('ipod-playlists:answer', input),
  ipodPlaylistsBpm: (ids: number[]): Promise<unknown> => ipcRenderer.invoke('ipod-playlists:bpm', ids),
  top1000NameGet: (): Promise<unknown> => ipcRenderer.invoke('top1000-name:get'),
  top1000NameSet: (name: string | null): Promise<unknown> => ipcRenderer.invoke('top1000-name:set', name),
  // Headline… (2026-11-14): the line at the top of an iPod list's page (key = its id) or the Top 1000's ('top1000').
  ipodHeadlineSet: (input: { key: string; headline: string | null }): Promise<unknown> => ipcRenderer.invoke('ipod-headline:set', input),
  top1000HeadlineGet: (local?: boolean): Promise<unknown> => ipcRenderer.invoke('ipod-headline:top1000', local === true),
  // Photo covers (2026-11-09): the Top 1000's or an iPod list's photo over its drawn iPod.
  ipodPhotoGet: (key: string): Promise<unknown> => ipcRenderer.invoke('ipod-photo:get', key),
  ipodPhotoSync: (): Promise<unknown> => ipcRenderer.invoke('ipod-photo:sync'),
  onIpodPhotosChanged: (callback: (keys: string[]) => void) => {
    const handler = (_e: unknown, keys: string[]) => callback(keys)
    ipcRenderer.on('ipod-photos-changed', handler)
    return () => { ipcRenderer.removeListener('ipod-photos-changed', handler) }
  },
  ipodPhotoChoose: (key: string): Promise<unknown> => ipcRenderer.invoke('ipod-photo:choose', key),
  ipodPhotoDrawing: (key: string): Promise<unknown> => ipcRenderer.invoke('ipod-photo:drawing', key),
  homeShelvesGet: (): Promise<unknown> => ipcRenderer.invoke('home-shelves:get'),
  homeShelvesRefresh: (): Promise<unknown> => ipcRenderer.invoke('home-shelves:refresh'),
  homeShelvesLocalPlays: (): Promise<unknown> => ipcRenderer.invoke('home-shelves:local-plays'),
  onHomeShelvesUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('home-shelves-updated', handler)
    return () => { ipcRenderer.removeListener('home-shelves-updated', handler) }
  },
  // 2026-10-20 — the phone's and workmini's plays; see src/common/plays-elsewhere.ts.
  playsElsewhereGet: (): Promise<unknown> => ipcRenderer.invoke('plays-elsewhere:get'),
  onPlaysElsewhereUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('plays-elsewhere-updated', handler)
    return () => { ipcRenderer.removeListener('plays-elsewhere-updated', handler) }
  },
  // 2027-01-01: songs that sound AI-made, for Preferences (src/common/ai-music.ts).
  aiMusicGet: (): Promise<unknown> => ipcRenderer.invoke('ai-music:get'),
  aiMusicKeep: (input: { id: number; keep: boolean }): Promise<unknown> => ipcRenderer.invoke('ai-music:keep', input),
  // 2027-01-01: when a song was last heard here, finished or not (src/common/recently-heard.ts).
  recentlyHeardGet: (): Promise<unknown> => ipcRenderer.invoke('recently-heard:get'),
  recentlyHeardNote: (id: number): Promise<unknown> => ipcRenderer.invoke('recently-heard:note', id),
  // 2026-10-20 — Listen More Weekly: homemini's weekly playlist (song ids in
  // order), cached in main (src/main/listen-more-weekly-client.ts).
  listenMoreWeeklyGet: (): Promise<unknown> => ipcRenderer.invoke('listen-more-weekly:get'),
  listenMoreWeeklyRefresh: (): Promise<unknown> => ipcRenderer.invoke('listen-more-weekly:refresh'),
  onListenMoreWeeklyUpdated: (callback: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state)
    ipcRenderer.on('listen-more-weekly-updated', handler)
    return () => { ipcRenderer.removeListener('listen-more-weekly-updated', handler) }
  },
  // 2026-12-13 — JakeTunes Radio: homemini's stations and a station's live
  // plan (src/main/jaketunes-radio-client.ts).
  jtRadioStations: (): Promise<unknown> => ipcRenderer.invoke('jt-radio:stations'),
  jtRadioStation: (id: string): Promise<unknown> => ipcRenderer.invoke('jt-radio:station', id),
  jtRadioVoice: (key: string): Promise<Uint8Array | null> => ipcRenderer.invoke('jt-radio:voice', key),
}

contextBridge.exposeInMainWorld('electronAPI', electronAPI)
