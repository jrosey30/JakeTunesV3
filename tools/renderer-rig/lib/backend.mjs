// The fake backend: everything `window.electronAPI` would have asked JakeTunes'
// main process, answered from fixtures and memory. No JakeTunes main code runs.
//
// Answers come from, in order:
//   1. a scenario override           h.backend.override(name, fn | value)
//   2. a handler written here        (boot + navigation need these)
//   3. the type-shaped default       (api-surface.json, generated from the
//                                     renderer's own declaration of the API)
// Every call is counted; calls answered by (3) are listed as "defaulted" so the
// gaps are visible in every run's output.
import { readFile } from 'node:fs/promises'
import { readFileSync, existsSync } from 'node:fs'

const clone = (v) => (v === undefined ? undefined : structuredClone(v))

const fnv = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
const slugOf = (name) => String(name).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x' + fnv(String(name)).toString(36)

export function createBackend({ surface, libraryPath, uiStatePath, artworkIndexPath, stateDir, startView = 'home', log = () => {} }) {
  const methods = surface.methods
  const counts = new Map()          // name → calls
  const defaulted = new Map()       // name → calls answered by the type default
  const unknown = new Map()         // name → calls for a name the real preload does not have
  const callLog = []                // { t, name, kind, ms?, bytesIn? } (capped)
  const dx = []                     // { t, tag, detail }
  const usage = []                  // usage-log events, as sent
  const audioLog = []
  const crashes = []
  const saves = { ui: [], library: [], playlists: [] }
  const subscriptions = new Map()   // on-name → live subscriber count
  const overrides = new Map()
  const delays = new Map()
  const t0 = Date.now()
  let loadSeq = 0

  // ── fixtures ──
  const uiState = JSON.parse(readFileSync(uiStatePath, 'utf-8'))
  uiState.navDx = true
  if (startView) {
    // A known first page, whatever Jake's copy of ui-state was last on.
    uiState.currentView = startView
    uiState.activePlaylistId = null
    uiState.activeSmartPlaylist = null
    uiState.activeArtist = null
    uiState.pendingAlbumKey = null
  }
  let playlists = null              // filled by the first loadTracks / loadPlaylists
  let libraryStats = null
  let artworkMap = null
  const baseArtIndex = artworkIndexPath && existsSync(artworkIndexPath) ? JSON.parse(readFileSync(artworkIndexPath, 'utf-8')) : {}

  // Small files copied from the app's own state folder (fixtures/state/): what main would have read.
  const stateFile = (name) => { try { return stateDir ? JSON.parse(readFileSync(`${stateDir}/${name}`, 'utf-8')) : null } catch { return null } }
  const liveSets = stateFile('live-sets.json')
  const releaseKinds = stateFile('release-kinds.json')
  const playlistPins = stateFile('playlist-pins.json')
  const releaseMonths = stateFile('release-months.json')
  // 82% of artists have a photo on Jake's disk (2,181 photos, 218 known misses, 2026-12-02): the same share here, by name.
  const hasPhoto = (name) => fnv(String(name).toLowerCase()) % 100 < 82

  // What scenarios may ask about the fixture (picked by rule, so every run and every size picks the same things).
  const picks = (() => {
    const lib = JSON.parse(readFileSync(libraryPath, 'utf-8'))
    const albumsOf = new Map()
    for (const t of lib.tracks || []) {
      if (!t.artist || !t.album) continue
      let m = albumsOf.get(t.artist); if (!m) albumsOf.set(t.artist, (m = new Map()))
      m.set(t.album, (m.get(t.album) ?? 0) + 1)
    }
    const artists = [...albumsOf.entries()].map(([name, m]) => ({ name, albums: m.size, tracks: [...m.values()].reduce((a, n) => a + n, 0) }))
      .sort((a, b) => b.albums - a.albums || b.tracks - a.tracks || (a.name < b.name ? -1 : 1))
    const pls = (lib.playlists || []).map((p) => ({ id: p.id, name: p.name, n: (p.trackIds || []).length })).sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1))
    // A whole album a scenario can declare as a live concert: the first album (by artist, then
    // title) with 4 to 20 songs, in track order. Its key is the app's album key, artist|||album.
    const byAlbum = new Map()
    for (const t of lib.tracks || []) {
      if (!t.artist || !t.album) continue
      const k = `${t.artist}|||${t.album}`
      let a = byAlbum.get(k); if (!a) byAlbum.set(k, (a = { artist: t.artist, album: t.album, tracks: [] }))
      a.tracks.push(t)
    }
    // (an album holding id 0 is skipped: 0 is falsy, not a fair test)
    const whole = [...byAlbum.entries()].filter(([, a]) => a.tracks.length >= 4 && a.tracks.length <= 20 && !a.tracks.some((t) => t.id === 0))
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))[0]?.[1] ?? null
    const albumTracks = whole ? whole.tracks.slice().sort((a, b) => (Number(a.trackNumber) || 0) - (Number(b.trackNumber) || 0)) : []
    const durMs = (t) => Math.round(Number(t.duration) > 10000 ? Number(t.duration) : (Number(t.duration) || 180) * 1000)
    let at = 0
    const liveAlbum = whole && {
      artist: whole.artist, album: whole.album, trackIds: albumTracks.map((t) => t.id),
      cues: albumTracks.map((t) => { const c = { trackId: t.id, title: t.title, artist: t.artist, startMs: at, durationMs: durMs(t) }; at += c.durationMs; return c }),
    }
    // Whole albums by key order (4 to 20 songs), for scenarios that need a few real albums (island picks).
    const albums = [...byAlbum.entries()].filter(([, a]) => a.tracks.length >= 4 && a.tracks.length <= 20).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).slice(0, 8).map(([, a]) => ({ artist: a.artist, album: a.album, n: a.tracks.length }))
    return { topArtists: artists.slice(0, 5), artistNames: artists.map((x) => x.name), playlistsBySize: pls, tracks: (lib.tracks || []).length, firstTrackIds: (lib.tracks || []).slice(0, 5).map((t) => t.id), liveAlbum, albums }
  })()

  async function readLibrary() {
    // What the real handler does on every call (src/main/index.ts:4684-4720): read the file, parse it.
    const raw = await readFile(libraryPath, 'utf-8')
    const lib = JSON.parse(raw)
    const tracks = lib.tracks || []
    if (!playlists) playlists = lib.playlists || []
    if (!libraryStats) libraryStats = { tracks: tracks.length, playlists: (lib.playlists || []).length, bytes: raw.length }
    if (!artworkMap) artworkMap = buildArtworkMap(tracks)
    return { tracks, playlists: lib.playlists || [] }
  }
  // Jake's real artwork index, plus an entry for each synthetic clone ("X (II)" / "Y [1]")
  // whose source album has one — so the grown libraries have the same share of covers.
  function buildArtworkMap(tracks) {
    const map = { ...baseArtIndex }
    const strip = (s) => (s || '').toLowerCase().trim().replace(/ \((?:ii|iii|iv|v|vi|vii|viii|ix|x)\)$/, '').replace(/ \[\d+\]$/, '')
    const key = (a, b) => `${(a || '').toLowerCase().trim()}|||${(b || '').toLowerCase().trim()}`
    let added = 0
    for (const t of tracks) {
      for (const artist of [t.artist, t.albumArtist]) {
        if (!artist) continue
        const k = key(artist, t.album)
        if (map[k]) continue
        const base = `${strip(artist)}|||${strip(t.album)}`
        if (base !== k && baseArtIndex[base]) { map[k] = baseArtIndex[base]; added++ }
      }
    }
    log(`[backend] artwork map: ${Object.keys(baseArtIndex).length} real entries + ${added} for synthetic albums`)
    return map
  }

  // ── handlers (invoke-kind) ──
  const handlers = {
    async loadTracks() {
      const { tracks, playlists: pl } = await readLibrary()
      return { tracks, playlists: pl, noDataSource: tracks.length === 0, loadSeq: ++loadSeq }
    },
    async loadPlaylists() {
      if (!playlists) await readLibrary()
      return { ok: true, playlists }
    },
    async savePlaylists(list) { playlists = list; saves.playlists.push({ t: Date.now() - t0, n: Array.isArray(list) ? list.length : 0 }); return { ok: true } },
    async saveLibrary(tracks, pl, force, adoption, baseSeq) {
      saves.library.push({ t: Date.now() - t0, kind: 'objects', tracks: Array.isArray(tracks) ? tracks.length : 0, playlists: Array.isArray(pl) ? pl.length : null, force: !!force, adoption: !!adoption, baseSeq: baseSeq ?? null })
      return { ok: true, seq: ++loadSeq }
    },
    // Project Fluidity Step 3: the library as library.json's exact bytes (main forwards them unread).
    async saveLibraryBytes(bytes, opts) {
      saves.library.push({ t: Date.now() - t0, kind: 'bytes', bytes: bytes?.byteLength ?? null, adoption: !!opts?.adoption, baseSeq: opts?.baseSeq ?? null })
      return { ok: true, seq: ++loadSeq }
    },
    async loadUiState() { return { ok: true, state: uiState } },
    async saveUiState(partial) {
      // the real one shallow-merges onto what is on disk (src/main/ipc/ui-state-ipc.ts:23-62)
      const keys = partial && typeof partial === 'object' ? Object.keys(partial) : []
      Object.assign(uiState, partial || {})
      saves.ui.push({ t: Date.now() - t0, keys: keys.length, bytes: JSON.stringify(partial ?? null).length })
      return { ok: true }
    },
    async patchUiState(patch) {
      // the real one: src/common/ui-state-patch.ts (set replaces named keys; entries change named
      // entries of one map, null removes; undefined is skipped), applied to what is stored now
      if (!patch || typeof patch !== 'object') return { ok: false, error: 'not an object' }
      const set = patch.set || {}
      const entries = patch.entries || {}
      for (const [k, v] of Object.entries(set)) if (v !== undefined) uiState[k] = v
      for (const [k, m] of Object.entries(entries)) {
        const map = uiState[k] && typeof uiState[k] === 'object' && !Array.isArray(uiState[k]) ? { ...uiState[k] } : {}
        for (const [e, v] of Object.entries(m || {})) { if (v === null) delete map[e]; else if (v !== undefined) map[e] = v }
        uiState[k] = map
      }
      saves.ui.push({ t: Date.now() - t0, patch: true, keys: Object.keys(set).length + Object.keys(entries).length, bytes: JSON.stringify(patch).length })
      return { ok: true }
    },
    async navDxEnv() { return true },
    async getAppVersion() { return '6.0.0' },
    async loadAppSettings() { return { ok: true, settings: null } },
    async saveAppSettings() { return { ok: true } },
    async loadArtworkMap() {
      if (!artworkMap) await readLibrary()
      return { ok: true, map: artworkMap }
    },
    async loadMetadataOverrides() { return { ok: true, overrides: {} } },
    async loadMobileStars() { return { ok: true, trackIds: [] } },
    async loadArtistAliases() { return { ok: true, aliases: {} } },
    async getActiveHost() { return 'mm' },
    async getMusicLibraryPath() { return '/harness/Music/JakeTunesLibrary' },
    async loadLiveSets() { return { ok: true, sets: liveSets ?? {} } },
    async loadReleaseKinds() { return releaseKinds ? { ok: true, updatedAt: releaseKinds.updatedAt, albums: releaseKinds.albums } : { ok: true, updatedAt: '', albums: {} } },
    async loadPlaylistPins() { return { ok: true, pins: playlistPins ?? null } },
    async getReleaseMonths() {
      return releaseMonths ? { ok: true, builtAt: releaseMonths.builtAt, from: releaseMonths.from, months: releaseMonths.months, tracks: releaseMonths.tracks, pending: releaseMonths.pending } : { ok: true, months: [], tracks: [] }
    },
    // src/main/index.ts:2341 — name → slug for the artists with a photo on disk, the rest in `none`.
    async artistPhotosKnown(names) {
      const slugs = {}, versions = {}, none = []
      for (const n of Array.isArray(names) ? names : []) {
        if (typeof n !== 'string' || !n) continue
        if (hasPhoto(n)) { const s = slugOf(n); slugs[n] = s; versions[s] = 1 } else none.push(n)
      }
      return { ok: true, slugs, versions, none }
    },
    async getArtistImage(artist) { return hasPhoto(artist) ? { ok: true, slug: slugOf(artist), v: 1 } : { ok: true, slug: null } },
  }

  const sendHandlers = {
    dxRecord(tag, detail) { dx.push({ t: Date.now() - t0, tag, detail }) },
    usageLog(events) { if (Array.isArray(events)) for (const e of events) usage.push(e) },
    audioLog(line) { if (audioLog.length < 500) audioLog.push(String(line).slice(0, 300)) },
    reportCrash(payload) { crashes.push({ t: Date.now() - t0, ...payload }); log(`[backend] reportCrash ${JSON.stringify(payload).slice(0, 400)}`) },
    setPlaybackActive() {},
    cancelAlacCache() {},
    $subscribe(name) { subscriptions.set(name, (subscriptions.get(name) ?? 0) + 1) },
    $unsubscribe(name) { subscriptions.set(name, Math.max(0, (subscriptions.get(name) ?? 0) - 1)) },
  }

  const bump = (map, name) => map.set(name, (map.get(name) ?? 0) + 1)
  const note = (name, kind, extra) => { if (callLog.length < 20000) callLog.push({ t: Date.now() - t0, name, kind, ...extra }) }

  async function invoke(name, args) {
    bump(counts, name)
    const began = Date.now()
    const delay = delays.get(name)
    if (delay) await new Promise((r) => setTimeout(r, delay))
    let result
    let kind = 'handler'
    if (overrides.has(name)) {
      const o = overrides.get(name)
      result = typeof o === 'function' ? await o(...(args || [])) : clone(o)
      kind = 'override'
    } else if (handlers[name]) {
      result = await handlers[name](...(args || []))
    } else {
      const m = methods[name]
      if (!m) { bump(unknown, name); kind = 'unknown'; result = { ok: false } }
      else {
        kind = 'default'
        if (!defaulted.has(name)) log(`[backend] defaulted: ${name}  →  ${m.defaultUndefined ? 'undefined' : JSON.stringify(m.default)?.slice(0, 120)}`)
        bump(defaulted, name)
        result = m.defaultUndefined ? undefined : clone(m.default)
      }
    }
    note(name, kind, { ms: Date.now() - began })
    return result
  }

  function send(name, args) {
    if (name !== 'dxRecord' && name !== 'usageLog' && name[0] !== '$') { bump(counts, name); note(name, 'send') }
    else if (name[0] !== '$') bump(counts, name)
    const h = typeof overrides.get(name) === 'function' ? overrides.get(name) : sendHandlers[name]
    if (h) h(...(args || []))
    else if (!methods[name]) bump(unknown, name)
  }

  return {
    invoke, send,
    surfaceForPreload: () => ({ methods: Object.fromEntries(Object.entries(methods).filter(([, m]) => m.kind !== 'declared-only').map(([n, m]) => [n, { kind: m.kind, cbIndex: m.cbIndex ?? 0 }])) }),
    override: (name, fnOrValue) => { overrides.set(name, fnOrValue) },
    setDelay: (name, ms) => { if (ms) delays.set(name, ms); else delays.delete(name) },
    uiState: () => uiState,
    /** Date.now() when the backend started: saves[].t, callLog[].t are ms after it. */
    t0,
    dx, usage, callLog, saves, crashes, audioLog, subscriptions,
    navRows: (from = 0) => dx.slice(from).filter((r) => r.tag === 'nav').map((r) => r.detail),
    libraryStats: () => libraryStats,
    picks,
    summary: () => ({
      calls: Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1])),
      defaulted: Object.fromEntries([...defaulted.entries()].sort((a, b) => b[1] - a[1])),
      unknown: Object.fromEntries(unknown),
      subscriptions: Object.fromEntries([...subscriptions.entries()].filter(([, n]) => n > 0)),
      saves: { ui: saves.ui.length, library: saves.library.length, playlists: saves.playlists.length },
      dxTags: dx.reduce((a, r) => { a[r.tag] = (a[r.tag] ?? 0) + 1; return a }, {}),
      usageKinds: usage.reduce((a, e) => { const k = `${e.kind}:${e.name}`; a[k] = (a[k] ?? 0) + 1; return a }, {}),
      crashes: crashes.length,
    }),
  }
}
