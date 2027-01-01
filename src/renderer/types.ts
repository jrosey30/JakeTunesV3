export interface Track {
  id: number
  title: string
  path: string
  album: string
  artist: string
  albumArtist: string
  genre: string
  year: number | string
  duration: number
  dateAdded: string
  playCount: number
  trackNumber: number | string
  trackCount: number | string
  discNumber: number | string
  discCount: number | string
  fileSize: number
  rating: number
  // Brief 031 Phase 4: derived from `artist` and the approved
  // collab-split map. For sole-artist tracks: [artist]. For tracks
  // whose `artist` field is a collab string (e.g., "JAY-Z & Linkin
  // Park"): the array of contributing canonical artists (e.g.,
  // ["JAY-Z", "Linkin Park"]). Renderer (ArtistsView, GenresView,
  // SongsView's Artist Radio) filters tracks by
  // `contributingArtists.includes(X)` rather than `artist === X` so
  // a collab track surfaces on every contributing artist's page.
  // Optional in the type so legacy tracks from iPod sync or pre-
  // Brief-031 library.json files still typecheck — the fallback
  // pattern `(t.contributingArtists ?? [t.artist]).includes(X)`
  // makes the field defensive at every read site.
  contributingArtists?: string[]
  // 4.4.85: codec recorded at import time so the ipod-audio:// protocol
  // handler can skip the ~200-500 ms ffprobe call on every first-play.
  // Value is the AudioFormat the encoder produced ('aac-256', 'alac',
  // 'wav', etc.); protocol handler only branches on === 'alac' (cache
  // hit) vs anything else (serve raw). Legacy tracks (pre-this-fix)
  // have it undefined and fall through to the ffprobe path.
  codec?: string
  // Identity-based per-file fingerprint set at import time. Used by the
  // silent post-sync verifier (main/index.ts::verifyAndHealTracks) to
  // detect cross-linked paths without text matching.
  audioFingerprint?: string
  // Set by the verifier when the track's path resolves to nothing on
  // any known mount AND no other file with the same fingerprint can be
  // found. Recoverable by re-import; the entry is never deleted.
  audioMissing?: boolean
  // Background-only signals (4.0). Not surfaced in any UI. Persisted via
  // metadata-overrides.json so they survive across sessions. Consumed by
  // recommendation flows in main/index.ts.
  // Epoch ms of the most recent natural completion (onend). Skip-ended
  // plays do not update this.
  lastPlayedAt?: number
  // Count of times the user skipped this track within the first 30s.
  // Distinct from listenerProfile.artistSkips (artist-aggregate, 80% gate).
  skipCount?: number
  // Audio analysis enrichment (4.0 §2.4). Computed once per track via
  // core/audio_analysis.py (aubio + librosa). Not surfaced in any UI in
  // Phase 0 — consumed by Music Man v2, Auto-DJ, and (stretch) smart
  // playlists. Stored as overrides; analyze-once, persist forever.
  bpm?: number                                 // beats per minute (~±1; octave-arbitrated)
  keyRoot?: string                             // pitch class: C, C#, D, ..., B
  keyMode?: 'major' | 'minor'                  // tonality
  camelotKey?: string                          // Camelot wheel position: "1A"-"12B"
  keyConfidence?: number                       // 0..1 Essentia vote agreement; brain omits weak keys
  // Epoch ms of the last analysis attempt. Set on success AND failure so
  // we don't re-analyze every session. Re-tried after audioAnalysisRetryAfter
  // (see consumer) when audio_analysis.py rolls forward.
  audioAnalysisAt?: number
  // 4.5: user-set channel-mode tag. Background-only metadata — not
  // surfaced in the track title, song row, or playback engine. Lives
  // in Get Info as a dropdown (blank / 'mono' / 'stereo') so the
  // user can tag tracks for future categorization without affecting
  // playback. Persisted via metadata-overrides.json like the rest of
  // the user-editable fields.
  channelMode?: 'mono' | 'stereo' | ''
  // 4.5: AI taxonomy (additive, applied from metadata-overrides). subgenre = the
  // broad subgenre shown in the Song View column; subgenrePath = the full
  // general→specific path (hover tooltip); subgenreLean = the runner-up "web" link.
  subgenre?: string
  /** Where the artist is from (MusicBrainz), e.g. "United Kingdom". Blank when unknown — never guessed. */
  origin?: string
  subgenrePath?: string
  subgenreLean?: string
  // 4.5: epoch-ms timestamp of the most recent star toggle ON. Drives
  // the Starred smart playlist's default sort (recent-first). Cleared
  // is OK — legacy starred tracks without this field sort to the
  // bottom (undefined → 0). Updated on every star action (per-cell
  // toggle, right-click bulk Star, Get Info checkbox).
  starredAt?: number
  // Where the song came from (2026-11-01; src/common/source-playlists.ts).
  // `source` = the store the desktop importer pulled the file from
  // ('bandcamp' | 'streamrip' | 'squid'; main/import-pipeline.ts stamps it).
  // `addedVia` = how it was asked for on the phone ('tiktok' | 'instagram' |
  // 'savant' | 'search' | …), stamped by whoever downloads the Listen List
  // row: homemini on the import row (absorbed with it), or this app on import.
  // Both feed the TikTok / Bandcamp / Savant playlists.
  // ⚠️ TWIN: JakeTunesMobile backend/src/types.ts Track.source / addedVia.
  source?: string
  addedVia?: string
}

/** Brief 265: the format of the iPod plugged in (main/ipc/ipod-profile-ipc.ts). */
export interface IpodAudioProfileView { codec: 'alac' | 'aac' | 'mp3'; kbps?: number; enabled: boolean }
export type IpodAudioProfileAnswer =
  | { ok: true; ipod: { id: string; name: string; primary: boolean } | null; profile: IpodAudioProfileView | null; source: 'stored' | 'seed' | 'device-page' }
  | { ok: false; error: string }
/** Brief 265 Part 5: the iPod convert cache (main/ipc/sync-cache-ipc.ts). */
export type ConvertCacheAnswer =
  | { ok: true; files: number; bytes: number; partials: number; capGb: number | null; note?: string }
  | { ok: false; error: string }

/** One of the first ten Justifications, as it was when they became one playlist (utils/justification.ts). */
export interface PlaylistEdition { n: number; name: string; trackIds: number[] }

export interface Playlist {
  id: string
  name: string
  trackIds: number[]
  commentary?: string
  // Brief 121 — playlists synced from the iOS app. Renderer can use this
  // to badge or order them differently; absence = V3-owned.
  source?: 'mobile'
  /** The Justification playlist's first ten editions. Carried through every save, never edited here. */
  editions?: PlaylistEdition[]
}

// Mixtapes (2026-07-18) — a group of songs turned into a REAL cassette:
// C60/C90/C120, Music Man-sequenced Side A/B that fit the tape, J-card
// liner notes, and optionally Jake's own voice intro processed to sound
// like 1979. Stored main-side in mixtapes.json (not library.json).
export interface Mixtape {
  id: string
  title: string
  commentary: string
  dedication?: string
  // The tape in play order — THE field as of 2026-08-08 (no more sides,
  // 25 songs max). Always read it via tapeTracks() from common/tape-physics
  // so tapes recorded under the two-sided rules keep playing.
  tracks?: number[]
  // Legacy, two-sided era. Read for old tapes; never written anew.
  tapeLength: 60 | 90 | 120
  sideA: number[]
  sideB: number[]
  // Tape ran out mid-song: ms into the LAST song of that side where the
  // cassette ends. Playback stops the song right there (TapeMonitor).
  sideACutMs?: number
  sideBCutMs?: number
  linerNotes: Array<{ id: number; note: string }>
  introPath?: string
  // Voice recorded WITH the music (TALK button while REC armed) — plays
  // over the song at atMs into that side during tape playback.
  talkovers?: Array<{ side: 'A' | 'B'; atMs: number; path: string }>
  // REC pressed mid-song: that song recorded FROM this ms (sparse map,
  // keyed by track id as string). Playback seeks there; dub trims there.
  startOffsets?: Record<string, number>
  createdAt: string
  inkColor?: string
  // Season tape marker ('YYYY-MM') — Music Man's monthly auto-dub.
  seasonal?: string
}

export type ViewName = 'home' | 'songs' | 'artists' | 'artist-detail' | 'albums' | 'album-detail' | 'genres' | 'musicman' | 'playlist' | 'smart-playlist' | 'device' | 'cd-import' | 'scotus' | 'rock-dna' | 'listen-to-the-list' | 'record-store' | 'qobuz' | 'bandcamp' | 'mix-detail' | 'concerts' | 'concert-detail' | 'mixtape-detail' | 'dj' | 'year-in-review' | 'top1000' | 'ipod-playlist' | 'ipod-menu' | 'music-news' | 'shows' | 'radio'

// V5 Live Concert Mode — a declared album's merged "live set". Key'd by
// albumKey (artist|||album) in live-sets.json; the merged file is a REAL
// library track (mergedTrackId) so it plays on desktop + mobile alike.
// Cues are EXACT per-song offsets derived from PCM byte counts at merge
// time — the pill maps playhead position → current setlist song with them.
// ⚠️ TWIN: src/main/index.ts LiveSetEntry (the sidecar's writer-side type).
export interface LiveSetCue {
  trackId: number
  title: string
  artist: string
  startMs: number
  durationMs: number
}
export interface LiveSetEntry {
  mergedTrackId: number
  cues: LiveSetCue[]
  totalDurationMs: number
  createdAt: string
  // Constituent track ids the user has "reimported" back into the regular
  // library (right-click a setlist song → Add to Library). A declared concert
  // hides its merged track + all constituents from the regular library; a
  // promoted id is exempted so that one song shows as a normal track again.
  promotedTrackIds?: number[]
  // Concert-native metadata (the "poster universe"). Grounded from tags/user,
  // never fabricated. Optional + back-compat: older sidecar rows omit it.
  concert?: ConcertMeta
}
/** What the poster IPCs answer. `fields` are saved with updateConcertMeta (src/renderer/liveSets.ts). */
export interface ConcertPosterResult {
  ok: boolean
  hash?: string
  fields?: { poster: string; posterSource: PosterSource; posterMatte: string }
  /** The show already had a poster: nothing was made. */
  existing?: boolean
  error?: string
}
export interface ConcertMeta {
  venue?: string
  city?: string
  date?: string        // display string, e.g. "May 15–16, 1980"
  poster?: string      // the poster's bare artwork hash: its own key, never the album's (common/concert-poster.ts)
  posterSource?: PosterSource  // what the poster is: jake-pick, gig-poster, film-one-sheet or built
  posterMatte?: string // '#rrggbb', the poster's own edge colour: the frame's background
  blurb?: string       // one-line summary for the Live Concerts index (grounded; falls back to facts[0])
  crowd?: boolean      // Crowd ambience remembered PER SHOW (an acoustic taping stays off; an arena can stay on)
  // Companion panel (tour-book layer). All grounded or user-authored, never
  // fabricated. facts = short grounded blurbs; notes = the user's own memories;
  // source/label = recording lineage; merchUrl = a real store link.
  facts?: string[]
  notes?: string
  source?: string
  label?: string
  merchUrl?: string
  /** Grounded set-structure dividers rendered on the printed setlist —
   *  e.g. { before: 15, label: 'Encore' } draws — ENCORE — above track 15.
   *  ⚠️ TWIN: src/main/index.ts LiveSetEntry.concert carries the same shape. */
  segments?: Array<{ before: number; label: string }>
}

// Brief 122 — a "Listen to the List" recommendation. User-authored "jot
// it down" entries, owned by the mobile backend (recommendations.json on
// the NAS, next to library.json) and mirrored to desktop. The optional
// matched* / *Url fields are filled by the backend's iTunes Search
// resolve at creation time (Brief 094); absent when no confident match.
// Metadata hierarchy Phase 2 — one AI classification of an artist tag.
export interface ArtistGroupProposal {
  tag: string
  type: 'persona' | 'collaboration' | 'standalone'
  canonical?: string
  contributors?: string[]
  why?: string
}

// Related-artists graph — a distinct artist linked to this one (associate,
// not merge): a band, its members, side projects, key collaborators.
export interface RelatedArtist {
  name: string
  relation: string // 'band' | 'member' | 'sideProject' | 'bandmate' | 'collaborator' | 'related'
}

export interface Recommendation {
  id: string
  song?: string
  artist?: string
  album?: string
  note?: string
  createdAt: string
  artworkUrl?: string
  appleMusicUrl?: string
  previewUrl?: string
  matchedTitle?: string
  matchedArtist?: string
  matchedAlbum?: string
  resolvedAt?: string
  // Who added it: 'user' = you jotted it; 'mm' = a Music Man suggestion you
  // accepted; 'radar' = added from New for You. Legacy rows have no source →
  // shown under "Your jots". Drives the Your List sections.
  source?: 'user' | 'mm' | 'radar'
  // Brief 126 — sync protocol v2: what the jot wants + stable external id
  // (archive.org concert item). Fulfillment fields land via the sweep.
  // 'artist' / 'playlist' (2026-11-10): a link a friend sent that is not one
  // song, named by homemini. A playlist's name is in `album`, its songs in
  // `tracks`. ⚠️ TWIN: JakeTunesMobile backend/src/util/recoTypes.ts.
  kind?: 'track' | 'album' | 'concert' | 'artist' | 'playlist'
  externalId?: string
  // homemini's structured friend attribution: who sent it, and the link.
  from?: string
  link?: string
  tracks?: Array<{ title: string; artist: string }>
  owned?: boolean
  ownedAt?: string
  ownedVia?: string
  ownedDesc?: string
  // Where the phone's add came from (2026-11-01): the share source key
  // ('tiktok' | 'savant' | …, common/source-playlists.ts). A download of this
  // row stamps it on the library row as `addedVia`.
  // ⚠️ TWIN: JakeTunesMobile backend/src/util/recoTypes.ts Recommendation.via.
  via?: string
}

// Brief 126 — sync state the UI renders instead of silent empty lists.
export interface RecoSyncMeta {
  source: 'backend' | 'cache' | 'nas-fallback'
  backendReachable: boolean
  syncedAt: number | null
  pendingOps: number
}

// Brief 122 Phase 2 — an iTunes Search autocomplete suggestion for the
// "Listen to the List" add form.
/** ⚠️ TWIN: src/main/index.ts (ItunesSuggestion). Crosses IPC — a field added
 *  on one side only is silently dropped, never caught. Change both together. */
/** What the brain has learned, as reported by main/discovery-learned.ts. */
export interface DiscoveryLearned {
  discoverSignals: number
  accepts: number
  rejects: number
  totalSignals: number
  stripSignals: number
  lanes: Array<{ lane: string; accepts: number; rejects: number }>
  stoppedShowing: Array<{ artist: string; at: number }>
  confidence: 'none' | 'thin' | 'growing' | 'solid'
  headline: string
  learnedAt?: string
  daysCovered: number
}

export interface ItunesSuggestion {
  song: string
  artist: string
  album?: string
  artworkUrl?: string
  previewUrl?: string
  appleMusicUrl?: string
  /** Release year, and the collection's real track count — what lets the
   *  Download list say "EP · 2019" instead of a hardcoded "ALBUM" with no
   *  date (Jake, 2026-08-09). Absent when the source can't state it (the
   *  Deezer failover has no release date), and a blank beats a guess. */
  releaseYear?: number
  trackCount?: number
  /** iTunes' primaryGenreName — a third real fact for a release card. */
  genre?: string
  /** 'explicit' | 'cleaned' | 'notExplicit' — so a censored edition can say so
   *  BEFORE it is downloaded (Jake, 2026-08-09). */
  explicitness?: string
  /** iTunes album (collection) id — lets the Download view expand an album
   *  into its FULL tracklist via itunesAlbumTracks (2026-07-23). */
  collectionId?: number
  /** Track position within its album (from the album-tracks lookup). */
  trackNumber?: number
  /** Track length in seconds (from the album-tracks lookup). */
  durationSecs?: number
}
export type SmartPlaylistId = 'recently-added' | 'recently-played' | 'top-25' | 'top-rated' | 'youd-star' | 'best-of-year' | 'musicman-picks' | 'larry-picks' | 'dj-hands-picks' | 'listen-more-weekly' | 'on-repeat'
  // 2026-11-01 — where a song came from (src/common/source-playlists.ts)
  | 'tiktok' | 'bandcamp' | 'savant'
  // 2026-11-02 — the Top 1000 as a playlist (src/renderer/top1000List.ts)
  | 'top-1000'
  // 2026-10-24 — one per month of this year's releases ('month-2026-09'; src/common/release-months.ts)
  | `month-${string}`
  // 2026-11-07 — each non-Original iPod's list from homemini ('ipod-list-<marker id>'; src/renderer/ipodLists.ts)
  | `ipod-list-${string}`

export interface ChatConversation {
  id: string
  title: string
  messages: { role: 'user' | 'assistant'; content: string }[]
  createdAt: string
}

export interface MetadataIssue {
  type: 'misspelling' | 'inconsistent' | 'generic' | 'missing' | 'genre'
  trackIds: number[]
  altTrackIds?: number[]
  field: string
  current: string
  altCurrent?: string
  suggested: string
  commentary: string
}

// Cynthia's report on a single right-click investigation. fixes[] are
// proposed metadata edits the user approves before they hit the library;
// missingTracks[] are tracks Cynthia confirmed should be on the album
// but aren't in the user's files (the user has to source those manually).
export interface CynthiaFix {
  trackId: number
  field: string
  oldValue: unknown
  newValue: unknown
  reason: string
  // Cynthia overhaul — every fix cites the source that proved it (the
  // parser drops unsourced fixes main-side) + a confidence grade.
  source?: 'musicbrainz' | 'discogs' | 'wikidata' | 'file-tags' | 'internal-consistency'
  confidence?: 'high' | 'medium'
}

// Album page Personnel (2026-10-30): who played and produced what on an album,
// from MusicBrainz relationships, as 'get-album-personnel' returns it.
// ⚠️ TWIN: src/main/album-personnel.ts AlbumPerson / AlbumPersonnel (main-side
// originals). Crosses IPC — a field added on one side only is silently
// dropped, never caught. Change both together.
export interface AlbumPerson {
  /** As credited on this release when MusicBrainz records that ("Natasha
   *  Shneider"), else the MusicBrainz artist name (which may be in another
   *  script — "Наташа Шнайдер"). */
  name: string
  /** Lowercase, deduped. Performer roles ("guitar", "lead vocals") come before
   *  production roles ("producer", "mixing"); within each, the most frequent first. */
  roles: string[]
  /** Recordings on the release this person is credited on. 0 = credited on
   *  the release as a whole only (mastering, say). */
  tracks: number
  /** Each role's tracks: the same label as in `roles`, and the 1-based track
   *  numbers it is credited on, counted across the release's media in order
   *  (the album's track numbers), ascending. [] = credited on the release as
   *  a whole — the part covers the whole record. */
  credits: Array<{ role: string; tracks: number[] }>
  /** A member of the album's artist (artist-members.json, MusicBrainz-grounded)
   *  or the artist themselves — the sleeve lists the band first. Set when read,
   *  never cached. */
  member?: boolean
}
export interface AlbumPersonnel {
  ok: boolean
  people: AlbumPerson[]
  /** How many tracks the release has — what "on every track" is measured
   *  against. 0 when nothing is known. */
  trackCount: number
  /** The MusicBrainz release the credits were read from. */
  releaseMbid?: string
  /** Stable renderer-safe code ('api-failed', 'rate-limited', 'invalid-input'). */
  error?: string
}

// Cynthia overhaul — background-sweep surface types.
// ⚠️ TWIN: src/main/cynthia-scan.ts CynthiaFinding / cynthia-sweep.ts
// CynthiaAlbumFindings + CynthiaLedgerEntry (main-side originals).
export interface CynthiaSweepFinding {
  trackId: number
  field: string
  oldValue: string
  newValue: string
  reason: string
  source: string
  confidence: string
  provable: boolean
}
export interface CynthiaAlbumFindings {
  albumKey: string
  albumLabel: string
  scannedAt: number
  findings: CynthiaSweepFinding[]
  missingTracks: CynthiaMissingTrack[]
  flags: Array<{ kind: string; detail: string }>
  autoAppliedCount: number
}
export interface CynthiaLedgerEntry {
  id: string
  at: number
  albumKey: string
  albumLabel: string
  trackId: number
  field: string
  oldValue: string
  newValue: string
  reason: string
  source: string
  reverted?: boolean
}
export interface CynthiaMissingTrack {
  trackNumber: number
  discNumber?: number
  title: string
  duration: number | null
  reason: string
}
export interface CynthiaScope {
  type: 'tracks' | 'album' | 'artist' | 'playlist'
  label: string
  tracks: Array<{
    id: number; title: string; artist: string; album: string; albumArtist: string
    trackNumber: number | string; trackCount: number | string
    discNumber: number | string; discCount: number | string
    year: number | string; genre: string; duration: number
  }>
}
export interface CynthiaResult {
  ok: boolean
  summary?: string
  fixes?: CynthiaFix[]
  missingTracks?: CynthiaMissingTrack[]
  rationale?: string
  error?: string
  text?: string
}

export interface RestoreDiff {
  id: number
  dbid: number
  path: string
  xmlPersistentId: string
  xmlTrackId: number
  matchMethod: 'duration' | 'duration+artist' | 'duration+album' | 'duration+track#'
  old: Record<string, string | number>
  new: Record<string, string | number>
  changed: string[]
  groupKey: string
  groupAlbum: string
  groupArtist: string
}

export interface RestoreUnmatched {
  id: number
  dbid: number
  path: string
  duration: number
  currentTitle: string
  currentArtist: string
  currentAlbum: string
}

export interface RestoreScanResult {
  ipodMount: string
  xmlPath: string
  total: number
  changed: number
  unchanged: number
  unmatched: RestoreUnmatched[]
  ambiguous: RestoreUnmatched[]
  diffs: RestoreDiff[]
}

export interface RestoreApplyResult {
  ok: boolean
  backup?: string
  tracksApproved?: number
  tracksRestored?: number
  tracksSkipped?: number
  tracksWritten?: number
  error?: string
}
// User preferences (4.0 §6.7+). Persisted to userData/app-settings.json
// via electronAPI.loadAppSettings / saveAppSettings. New fields added
// here should also be reflected in DEFAULT_APP_SETTINGS so renderer
// fallback is total.
export type ImportFormatChoice = import('../common/import-format').ImportFormat

// EQ (4.0 §6.5). Type lives in audio/eq.ts but is re-exported here so
// it's reachable through the same single types module the rest of the
// app already imports from. `import type` keeps types.ts free of a
// runtime dep on howler.
import type { EqSettings } from './audio/eq'
import type { PosterSource } from '../common/concert-poster'
import type { IpodDeviceMarker, IpodIdentity } from '../common/ipod-identity'
import type { UpdateReadyState } from '../common/update-ready'
import type { DialogueInput, DialogueResult } from '../common/speech'
export type { EqSettings } from './audio/eq'
export type { UpdateReadyState } from '../common/update-ready'

export interface AppSettings {
  crossfade: {
    enabled: boolean
    seconds: number   // 1..12, iTunes-default 6
  }
  library: {
    defaultImportFormat: ImportFormatChoice   // new imports; lossless sources use this (default ALAC)
    // Hub only. Missing or false: this Mac keeps every file local.
    // True: new imports enqueue stream-convert and a symlink plays from
    // homemini. Does not set streamSource and does not start the bulk
    // migration of files already on disk.
    offloadAudioToHomemini?: boolean
  }
  sync: {
    autoSyncOnConnect: boolean        // auto-fire sync when iPod is mounted
    autoRemoveDeletedFromIpod: boolean // gate the existing debounced delete-sync
  }
  ai: {
    musicManVoiceEnabled: boolean   // when off, skip ElevenLabs and chat in text only
    // 2026-11-13: after the Music Man answers the mic, Larry may add one line (main/music-man-ask.ts). Absent = on.
    larryChimesIn?: boolean
    claudeDailyCeiling: number      // mirrored to claude-stats.json on save
    aiHost: 'mm' | 'larry'          // 4.2.5: which persona is the solo host. Radio Mode always co-hosts both regardless.
    /** Draft-only: typed key to save. Never returned by load-app-settings. */
    exaApiKey?: string
    /** True when main has an Exa key in env / prior settings (secret not exposed). */
    exaConfigured?: boolean
    /** When true on save, clears the stored Exa key. */
    clearExaKey?: boolean
  }
  eq: EqSettings   // 10-band parametric EQ (4.0 §6.5)
  // 4.4.13 — Inbox auto-import. Main-side chokidar watches `path` and
  // forwards new audio files to the renderer queue. Source files are
  // deleted after successful import (the iPod_Control copy is the
  // canonical version). Empty `path` falls back to ~/Music2/_inbox.
  inbox: {
    enabled: boolean
    path: string
  }
  // 2026-10-30 — pause for video calls. Main watches which processes are
  // using the microphone (CoreAudio per-process state via native/micwatch,
  // so FaceTime / Zoom / Teams / Webex / Meet-in-a-browser all count, and
  // JakeTunes' own mic use never does). While this is on, music that was
  // playing pauses when a call starts and resumes once the call is
  // confirmed over. A missing key reads as ON (older settings files). Main
  // stands down while audio.callRouteEnabled + a speaker are set — the user
  // asked for the music to MOVE during calls, not stop.
  calls: {
    pauseForCalls: boolean
  }
  // 4.4.51 — auto-route-on-call. When `callRouteEnabled` is on and music
  // is playing, JakeTunes watches the mic; when a call starts it routes
  // its OWN audio output (AudioContext.setSinkId — system default
  // untouched) to the device named in `callRouteDeviceLabel`, then
  // routes back when the call ends. Stored by device NAME because
  // Web Audio deviceIds are unstable across sessions/replug.
  audio: {
    callRouteEnabled: boolean
    callRouteDeviceLabel: string   // '' = not configured yet
    // 4.5: opt-in master-output stereo-width enhancer. 1.0 = off (transparent);
    // up to ~1.8 widens panned content while preserving the mono center.
    // Kept for settings-file migration — the band controls below supersede it.
    stereoWidth: number
    // 2026-08-06 band-split width: Linkwitz-Riley crossovers at 250 Hz / 5 kHz,
    // independent width per band. Low defaults to hard mono (0) — bass side
    // content only destabilizes the low end.
    widthOn: boolean
    widthLow: number      // 0 = mono … 1 = natural (max 1.2)
    widthMid: number      // 1 = natural … 1.5
    widthHigh: number     // 1 = natural … 2.2
    // bs2b-style headphone crossfeed: separate toggle, one amount control.
    crossfeedOn: boolean
    crossfeedAmount: number   // 0..1 of the standard 700 Hz / −4.5 dB feed
    // 2026-09-02: the mid/high widths are CEILINGS applied in proportion to
    // how narrow the source measures; wide mixes are left alone.
    adaptiveWidth: boolean
  }
  // Brief 023: removed `mobile.snapshotExportPath`. The mobile-sync
  // feature (Export Snapshot for Mobile / Apply Mobile Overrides) is
  // gone. Plex via Brief 020 tag write-back is the mobile path now.
  // Old settings.json files may still have a `mobile.snapshotExportPath`
  // key on disk; it's silently ignored — JSON tolerates extra fields.
}

// EQ default is duplicated from audio/eq.ts::DEFAULT_EQ rather than
// imported as a value, to avoid pulling howler into types.ts. The two
// must stay in sync — App.tsx merges by field anyway, so the source of
// truth at runtime is whichever is more permissive (the eq module).
export const DEFAULT_APP_SETTINGS: AppSettings = {
  crossfade: { enabled: false, seconds: 6 },
  calls: { pauseForCalls: true },
  library: { defaultImportFormat: 'alac', offloadAudioToHomemini: false },
  sync: { autoSyncOnConnect: false, autoRemoveDeletedFromIpod: false },
  ai: { musicManVoiceEnabled: true, claudeDailyCeiling: 200, aiHost: 'mm', exaApiKey: '', exaConfigured: false },
  eq: {
    enabled: false,
    preamp: 0,
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    preset: 'Flat',
  },
  // Default-on with empty path → main resolves to ~/Music2/_inbox.
  inbox: { enabled: true, path: '' },
  // Off until the user picks a speaker in Preferences → Audio.
  audio: {
    callRouteEnabled: false, callRouteDeviceLabel: '', stereoWidth: 1.3,
    // Width ON by default at the migration of the old 1.3 broadband default:
    // mono bass, gentle body, open air.
    widthOn: true, widthLow: 0, widthMid: 1.15, widthHigh: 1.6,
    crossfeedOn: false, crossfeedAmount: 1.0, adaptiveWidth: true,
  },
}

export type RepeatMode = 'off' | 'all' | 'one'
// Brain #1 — Listening Memory. Mirrors ListeningMemoryInsights in
// src/main/listening-memory.ts (the IPC payload shape).
// ── SCOTUS Archive (Beck v. Prupis) — mirrors src/main/scotus-archive ──
export interface ScotusSegment { start: number; stop: number; speaker: string; role: string; text: string }
export interface ScotusJustice {
  name: string; slug: string; title: string; vote: string; note: string; portrait: string | null
  nominatedBy?: string; service?: string; died?: string; bio?: string
}
export interface ScotusAdvocate { name: string; role: string; side: string; note: string; slug?: string; photo?: string | null }
export interface ScotusCase {
  name: string; citation: string; docket: string; argued: string; decided: string
  court: string; poppy: string; vote: string; opinionBy: string
  question: string; background: string; holding: string; significance: string
}
export interface ScotusQuote { title: string; time: number; note?: string; lines: Array<{ speaker: string; text: string }> }
// The decision — verbatim slip-opinion text (mirrors OpinionData in
// src/main/scotus-archive/index.ts; sourced from vault opinion.json).
export interface ScotusOpinionDoc {
  label: string; author: string; slug: string; joined: string
  blocks: Array<{ kind: 'opener' | 'head' | 'p' | 'end'; text: string }>
  notes: Array<{ n: number; text: string }>
}
export interface ScotusOpinion { source: string; decided: string; lineup: string; majority: ScotusOpinionDoc; dissent: ScotusOpinionDoc }
export interface ScotusArchiveData {
  exists: boolean
  case?: ScotusCase
  advocates?: ScotusAdvocate[]
  justices?: ScotusJustice[]
  segments?: ScotusSegment[]
  quotes?: ScotusQuote[]
  opinion?: ScotusOpinion | null
}

// Brain — Rediscover pick (mirrors RediscoveryPick in src/main/rediscovery.ts).
export interface RediscoveryPick {
  artist: string
  album: string
  genre: string
  ownedTracks: number
  plays: number
  rating: number
  addedAt: string
  reason: string
}

export interface ListeningMemoryData {
  insights: {
    totals: { plays: number; skips: number; skipRatePct: number; distinctArtists: number; daysActive: number; sinceTs: string | null }
    streak: { currentDays: number; bestDays: number; bestEndedOn: string | null }
    clock: { byHour: number[]; byWeekday: number[]; peakHourLabel: string | null; peakWeekdayLabel: string | null }
    topArtists7d: Array<{ artist: string; plays: number }>
    topArtists30d: Array<{ artist: string; plays: number }>
    rising: { artist: string; plays7d: number } | null
    comeback: { artist: string; gapDays: number } | null
    binge: { artist: string; plays: number; date: string } | null
  }
  lifetime: { totalPlays: number; firstSeen: string }
  observations: string[]
  /** The Music Man's one-line Listening Memory quote — the phone's line
   *  (common/listening-quote.ts); null while there's nothing to say. */
  quote?: string | null
}

export type SortColumn = 'title' | 'time' | 'artist' | 'album' | 'genre' | 'origin' | 'subgenre' | 'year' | 'dateAdded' | 'lastPlayedAt' | 'playCount' | 'rating' | 'channelMode' | 'bpm' | 'camelotKey' | 'edition'
export type SortDirection = 'asc' | 'desc'

declare global {
  interface Window {
    electronAPI: {
      loadTracks: () => Promise<{ tracks: Track[]; playlists: { name: string; trackIds: number[] }[]; loadSeq?: number }>
      getAppVersion: () => Promise<string>
      onMenuAction: (callback: (action: string) => void) => () => void
      onAppNotice: (callback: (notice: { text: string; kind?: 'error' | 'info' | 'success'; durationMs?: number }) => void) => () => void
      // 2026-10-30 — "Update ready": a staged build waiting at the install gate.
      // ⚠️ TWIN: src/preload/index.ts (onUpdateReady / getUpdateReady / installUpdateNow / decideUpdate / cancelUpdateDecision).
      onUpdateReady: (callback: (state: UpdateReadyState | null) => void) => () => void
      getUpdateReady: () => Promise<{ ok: boolean; state: UpdateReadyState | null }>
      installUpdateNow: () => Promise<{ ok: boolean; error?: string }>
      decideUpdate: (choice: import('../common/update-ready').UpdateChoice) => Promise<{ ok: boolean; error?: string }>
      cancelUpdateDecision: () => Promise<{ ok: boolean; error?: string }>
      // The usage log (renderer/usageLog.ts). ⚠️ TWIN: src/preload/index.ts usageLog.
      usageLog?: (events: unknown[]) => void
      // Why songs start and end (renderer/listening.ts). ⚠️ TWIN: src/preload/index.ts.
      listeningContext?: (events: unknown[]) => void
      onListeningContext?: (callback: () => void) => void
      setLibraryContext: (ctx: string) => Promise<void>
      musicmanChat: (messages: { role: string; content: string }[], context?: string, subject?: import('../common/music-man-packet').AskSubject | null, nowPlayingId?: number | null) => Promise<{ ok: boolean; text: string; textRaw: string; createdPlaylist?: { name: string; trackIds: number[] } | null }>
      musicmanSpeak: (text: string, fast?: boolean, voiceId?: string) => Promise<{ ok: boolean; audio?: string; error?: string }>
      // A run of radio lines as one take (2026-11-06). Types: src/common/speech.ts.
      radioDialogue: (inputs: DialogueInput[]) => Promise<DialogueResult>
      musicmanDj: (track: { title: string; artist: string; album: string; genre: string; year: string | number }, nextTrack?: { title: string; artist: string; album: string; genre: string; year: string | number }, persona?: 'mm' | 'stephen') => Promise<{ ok: boolean; text: string; transition?: 'talk' | 'scratch' | 'cut' }>
      // 4.4.52: active mic-button persona ('mm' | 'larry') for speech-bubble attribution
      getActiveHost: () => Promise<'mm' | 'larry'>
      audioLog: (line: string) => void
      // 2026-08-21 reliability P0: renderer crash net → main flight recorder.
      dxRecord?: (tag: string, detail?: unknown) => void
      navDxEnv?: () => Promise<boolean>
      reportCrash: (payload: { kind: string; message?: string; stack?: string; source?: string }) => void
      // 4.1.6: Radio Mode — between-song WJLR-style commentary (distinct from
      // the one-shot mic-click `musicmanDj`). Forwards to ipcMain 'musicman-radio'.
      musicmanRadio: (track: { title: string; artist: string; album: string; genre: string; year: string | number }, nextTrack?: { title: string; artist: string; album: string; genre: string; year: string | number }, opener?: boolean, forceAnnouncer?: boolean, callerSegment?: boolean, djHandsSegment?: boolean, callerId?: string, archetypeId?: string, slot?: number, hourCounter?: number, miniId?: boolean) => Promise<{ ok: boolean; text: string; error?: string }>
      musicmanDjSet: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number; bpm?: number | null; camelotKey?: string; keyRoot?: string; keyMode?: string }[], recentIds: number[]) => Promise<{ ok: boolean; intro?: string; trackIds?: number[]; theme?: string; error?: string }>
      musicmanPlaylist: (mood: string, tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number; playCount?: number; rating?: number; lastPlayedAt?: number; dateAdded?: string }[]) => Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }>
      getMobileMixes: () => Promise<{ ok: boolean; date?: string; mixes?: Array<{ id: string; title: string; subtitle: string; trackIds: number[] }>; error?: string }>
      getMobileVibeMix: (vibe: string) => Promise<{ ok: boolean; mix?: { id: string; title: string; subtitle: string; trackIds: number[] }; error?: string }>
      musicmanRadioPlan: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number; playCount?: number; rating?: number; lastPlayedAt?: number; dateAdded?: string }[], recentPlayedIds: number[]) => Promise<{ ok: boolean; theme?: string; throughline?: string; trackIds?: number[]; error?: string }>
      radioSetShowPlan: (plan: { theme: string; throughline: string; setList: { id: number; title: string; artist: string }[] }) => Promise<{ ok: boolean; error?: string }>
      radioClearShowPlan: () => Promise<{ ok: boolean; error?: string }>
      // 4.5 radioV2: unified cast registry (speaker id → tag / pill label / voice id).
      radioGetCast: () => Promise<{ ok: boolean; cast?: Array<{ id: string; tag: string; label: string; voiceId?: string; kind: string }> }>
      // The mic button (2026-11-13): asks about the page Jake is on (main/music-man-ask.ts).
      musicmanAsk: (subject: import('../common/music-man-packet').AskSubject, question?: string, nowPlayingId?: number | null) => Promise<import('../common/music-man-packet').AskResult>
      musicmanPrefetchFacts: (track: { artist: string; album: string }) => Promise<{ ok: boolean }>
      onAppQuitFade: (callback: () => void) => () => void
      getArtistDiscography: (artist: string) => Promise<{ ok: boolean; albums?: Array<{ title: string; year: string; tracks: Array<{ title: string; position: number }>; mb?: { primaryType?: string; secondaryTypes?: string[] } }>; incomplete?: boolean; error?: string }>
      loadReleaseKinds?: () => Promise<{ ok: boolean; updatedAt: string; albums: import('../common/release-kind').ReleaseKindsFile['albums'] }>
      musicmanPicks: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[], force?: boolean) => Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }>
      larryPicks: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[], force?: boolean) => Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }>
      djHandsPicks: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[], force?: boolean) => Promise<{ ok: boolean; name?: string; commentary?: string; trackIds?: number[]; error?: string }>
      saveRecordingMp3: (audioBytes: Uint8Array, mimeType: string) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>
      musicmanScanMetadata: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[]) => Promise<{ ok: boolean; issues?: MetadataIssue[]; error?: string }>
      musicmanRecommendations: (tracks: { id: number; title: string; artist: string; album: string; genre: string; year: string | number }[]) => Promise<{ ok: boolean; recommendations?: { title: string; artist: string; year: number; genre: string; source: string; why: string; artUrl?: string }[]; error?: string }>
      cynthiaInvestigate: (input: { userPrompt: string; scope: CynthiaScope }) => Promise<CynthiaResult>
      cynthiaChat: (input: { scope: CynthiaScope; messages: { role: 'user' | 'assistant'; content: string }[] }) => Promise<{
        ok: boolean
        text?: string
        investigation?: { summary: string; fixes: CynthiaFix[]; missingTracks: CynthiaMissingTrack[]; rationale: string } | null
        error?: string
      }>
      cynthiaReportToMusicMan: (payload: { rationale: string; summary?: string }) => Promise<{ ok: boolean; error?: string }>
      // Cynthia overhaul — background-sweep surface.
      cynthiaGetFindings: (albumKeys: string[]) => Promise<{ ok: boolean; findings: Record<string, CynthiaAlbumFindings> }>
      cynthiaDismissFix: (fix: { trackId: number; field: string; newValue: string }) => Promise<{ ok: boolean; error?: string }>
      cynthiaGetLedger: (limit?: number) => Promise<{ ok: boolean; entries: CynthiaLedgerEntry[] }>
      cynthiaRevertLedgerEntry: (id: string) => Promise<{ ok: boolean; error?: string }>
      cynthiaSweepStatus: () => Promise<{ ok: boolean; swept: number; queued: number; withFindings: number; autoAppliedTotal: number; lastSweptAt: number | null }>
      onGenreFilerApplied?: (callback: (p: { updates: Array<{ trackId: number; field: string; newValue: string }> }) => void) => () => void
      genreCheckList?: () => Promise<Array<{ key: string; artist: string; album: string; ids: number[]; tag: string; suggested?: string; why: string; at: string; filedAs?: string; review?: boolean }>>
      genreCheckResolve?: (key: string, genre: string) => Promise<{ ok: boolean; error?: string }>
      rockDnaLoad?: () => Promise<{ state: unknown; exceptions: Array<{ artist: string; genre: string }> }>
      rockDnaSave?: (state: unknown) => Promise<{ ok: boolean; state?: unknown; error?: string }>
      onCynthiaSweepProgress: (callback: (progress: { swept: number; total: number; withFindings: number; autoApplied: Array<{ trackId: number; field: string; newValue: string }>; currentAlbum?: string }) => void) => () => void
      restoreXmlPickFile: () => Promise<{ ok: boolean; path?: string; canceled?: boolean }>
      restoreXmlScan: (xmlPath: string) => Promise<{ ok: boolean; data?: RestoreScanResult; error?: string }>
      restoreXmlApply: (xmlPath: string, approvedIds: number[]) => Promise<{ ok: boolean; data?: RestoreApplyResult; error?: string }>
      loadChatHistory: () => Promise<{ ok: boolean; conversations: ChatConversation[] }>
      saveChatHistory: (conversations: ChatConversation[]) => Promise<{ ok: boolean }>
      loadMetadataOverrides: () => Promise<{ ok: boolean; overrides: Record<string, unknown> }>
      saveMetadataOverride: (trackId: number, field: string, value: string, fingerprint?: string) => Promise<{ ok: boolean }>
      loadMobileStars: () => Promise<{ ok: boolean; trackIds: string[] }>
      // Brief 122 — "Listen to the List". Read mirrors recommendations.json
      // from the NAS state dir; add/delete route through the Mini backend
      // so it stays the single writer (cache-coherent + iTunes-enriched).
      loadRecommendations: () => Promise<{ ok: boolean; recommendations: Recommendation[]; meta?: RecoSyncMeta }>
      onRecommendationsUpdated?: (callback: (info: { reason: string }) => void) => () => void
      addRecommendation: (input: { song?: string; artist?: string; album?: string; note?: string; source?: 'user' | 'mm' | 'radar'; from?: string; link?: string; kind?: 'track' | 'album' | 'concert' }) => Promise<{ ok: boolean; recommendation?: Recommendation; error?: string; savedLocally?: boolean; deduped?: boolean }>
      deleteRecommendation: (id: string) => Promise<{ ok: boolean; error?: string }>
      suggestRecommendations: (opts?: { force?: boolean }) => Promise<{ ok: boolean; suggestions?: Array<{ song: string; artist: string; note: string }>; error?: string }>
      searchItunes: (query: string) => Promise<{ ok: boolean; results: ItunesSuggestion[] }>
      /** A record's real editions and the one Save album takes (Brief 255). */
      listAlbumEditions?: (artist: string, album: string) => Promise<import('../common/album-preflight').AlbumEditions>
      /** The Record Shop's grouped search (Brief 256): artists, albums, songs. */
      shopSearch?: (query: string) => Promise<{ ok: boolean; songs: ItunesSuggestion[]; artists: import('../common/shop-search').ShopArtist[]; albums: import('../common/shop-search').ShopAlbum[]; songsOk?: boolean; albumsOk: boolean }>
      shopArtistReleases?: (artistId: number, name: string) => Promise<{ ok: boolean; artist?: import('../common/shop-search').ShopArtist; releases: import('../common/shop-search').ArtistReleases }>
      /** One Qobuz catalogue search for a page's lossless dots; the token never leaves main. */
      shopQobuzLossless?: (words: string, limit?: number) => Promise<{ ok: boolean; hits: import('../common/shop-lossless').QobuzHit[] }>
      shopQobuzResolve?: (rows: import('../common/shop-qobuz-id').PlanRow[]) => Promise<{ ok: boolean; plans: Record<string, import('../common/shop-qobuz-id').QobuzPlan | null> }>
      itunesAlbumTracks: (ref: number | { artist?: string; album: string }) => Promise<{ ok: boolean; tracks: ItunesSuggestion[]; album?: string; artist?: string; artworkUrl?: string; releaseYear?: number; trackCount?: number; genre?: string; explicitness?: string; collectionId?: number }>
      /** Record Shop (6.0): resolve an item's catalogue selection + ownership (src/common/record-shop-live.ts types). */
      recordShop?: { resolve: (req: import('../common/record-shop-live').ShopResolveRequest) => Promise<import('../common/record-shop-live').ShopResolveResult> }
      nearEdition?: { compare: (req: import('../common/near-edition-types').CompareEditionsRequest) => Promise<import('../common/near-edition-types').CompareEditionsResult | { ok: false; error: string }> }
      // Artist-verified cover art for radar/discovery cards — returns art only
      // when an iTunes row's artist matches the candidate, else {} (no art).
      lookupRecoArtwork: (input: { artist: string; title: string }) => Promise<{ artworkUrl?: string; previewUrl?: string }>
      lookupAlbumPreview?: (input: { artist: string; album: string }) => Promise<{ previewUrl?: string; trackTitle?: string }>
      // Album detail page (4.5.0-115): factual credits (MusicBrainz + iTunes,
      // honest gaps where unknown) and a grounded Music Man blurb.
      getAlbumInfo: (artist: string, album: string, year?: string) => Promise<{ ok: boolean; credits?: { released?: string; label?: string; producer?: string; recorded?: string }; error?: string }>
      // Album page Personnel (2026-10-30): MusicBrainz credits, remembered across
      // restarts. people is always present ([] = none known); ok:false = MusicBrainz
      // did not answer this time (nothing cached, the next visit retries).
      // ⚠️ TWIN: src/main/album-personnel.ts AlbumPersonnel (the handler's return type).
      getAlbumPersonnel: (artist: string, album: string) => Promise<AlbumPersonnel>
      getAlbumBlurb: (artist: string, album: string, year?: string | number) => Promise<{ ok: boolean; blurb?: string; error?: string }>
      // 4.5.0-117 — library backup/restore (Phase 0).
      listBackups: () => Promise<{ ok: boolean; backups: Array<{ file: string; date: string; mtimeMs: number; trackCount: number; sizeBytes: number; reason: string }> }>
      createBackup: () => Promise<{ ok: boolean; backup?: { file: string; date: string; trackCount: number }; error?: string }>
      restoreBackup: (file: string) => Promise<{ ok: boolean; trackCount?: number; error?: string }>
      // 4.5.0-118 — Discovery Brain Phase 1: taste fingerprint.
      getTasteFingerprint: () => Promise<{ ok: boolean; fingerprint?: { totalTracks: number; totalPlays: number; summary: string; spines: Array<{ name: string; tracks: number; weight: number }>; topGenres: Array<{ genre: string; tracks: number; plays: number; weight: number }>; topArtists: Array<{ artist: string; tracks: number; plays: number }>; peakDecade: number | null; ownedArtists: string[] }; error?: string }>
      loadArtistAliases: () => Promise<{ ok: boolean; aliases: Record<string, string> }>
      saveArtistAliases: (aliases: Record<string, string>) => Promise<{ ok: boolean; error?: string }>
      classifyArtistGroups: () => Promise<{ ok: boolean; proposals?: ArtistGroupProposal[]; candidateCount?: number; error?: string }>
      // source: 'homemini' = the list both devices share; 'local' = this Mac's own ask, used only while homemini is away.
      getRelatedArtists: (artist: string) => Promise<{ ok: boolean; related?: RelatedArtist[]; source?: 'homemini' | 'local'; error?: string }>
      // 4.5.0-118 — Discovery Brain Phase 2: new-music radar. anchor/anchors/
      // fingerprintSummary feed the "Seeded from" chips + "because you play X" reasoning.
      getNewMusicRadar: (force?: boolean) => Promise<{ ok: boolean; candidates?: Array<{ artist: string; title: string; genre: string; year: string; why: string; anchor?: string; score: number; brainPct?: number; reasons: string[] }>; generatedAt?: number; cached?: boolean; fingerprintSummary?: string; anchors?: Array<{ artist: string; plays: number; tracks: number; primaryGenre: string }>; error?: string }>
      discoveryNotForMe: (artist: string, cardKey?: string) => Promise<{ ok: boolean; scope?: string }>
      discoveryAllowAgain?: (artist: string) => Promise<{ ok: boolean }>
      discoveryLearned?: () => Promise<{ ok: boolean; summary?: DiscoveryLearned; error?: string }>
      getFriends: () => Promise<{ ok: boolean; friends: Array<{ name: string; adds: number; got: number; tossed: number; lastAt: number; imported: number }> }>
      tasteLedgerAppend?: (events: Array<{ surface: string; verdict: string; key?: Record<string, unknown>; ctx?: Record<string, unknown> }>) => Promise<{ ok: boolean; appended?: number }>
      stripMemory?: (playlistId: string, memberIds: number[]) => Promise<{ ok: boolean; hidden: number[]; negatives: number[] }>
      getTasteState?: () => Promise<{ ok: boolean; usable: boolean; builtAt?: string; why?: string; pct?: Record<string, number> }>
      getTop1000Scores?: () => Promise<{ ok: boolean; usable: boolean; builtAt?: string; answered?: number; pct?: Record<string, number> }>
      getTasteIntent?: () => Promise<{ ok: boolean; usable: boolean; adj?: Record<string, number> }>
      // 2026-10-24 — this year's releases by month (src/main/release-months.ts) for the sidebar's month playlists.
      getReleaseMonths?: () => Promise<{ ok: boolean; builtAt?: string; months: string[]; tracks: Array<[string, string, string, 'mb' | 'added']> }>
      getTasteWeights?: () => Promise<{ ok: boolean; weights: Record<string, unknown> }>
      getFriendStandings: () => Promise<{ ok: boolean; standings?: Array<{ name: string; points: number; adds: number; tossed: number; credits: Array<{ status: 'kept' | 'partial' | 'deleted' | 'legacy'; points: number; record: { kind: 'song' | 'album'; label: string; creditedAt: string } }> }>; error?: string }>
      sweepFriendImports: () => Promise<{ ok: boolean; credited: number }>
      imessageCaptureStatus: () => Promise<{ ok: boolean; access: 'granted' | 'denied' | 'unknown'; lastScanAt?: string; error?: string; pending: number; recent: Array<{ url: string; song?: string; artist?: string; album?: string; from?: string; at: string; status: string }> }>
      openFullDiskAccessSettings: () => Promise<{ ok: boolean }>

      friendEvent: (name: string, ev: 'add' | 'got' | 'tossed') => Promise<{ ok: boolean }>
      captureResolveLink: (url: string) => Promise<{ ok: boolean; kind?: string; title?: string; artist?: string; raw?: string }>
      getContacts: () => Promise<{ ok: boolean; names: string[] }>
      getDiscoverFeed: (force?: boolean) => Promise<{ ok: boolean; lanes?: Array<{ id: string; title: string; cards: Array<{ lane: string; type: 'song' | 'album' | 'artist'; artist: string; title: string; year?: string; why: string; artUrl?: string; previewUrl?: string; brainPct?: number }> }>; generatedAt?: number; cached?: boolean; error?: string }>
      getMobileImports?: () => Promise<{ tracks: unknown[]; overrides?: Record<string, { fp?: string; fields?: Record<string, string> }> }>
  onMobileImportsUpdated?: (callback: (p: { tracks: unknown[] }) => void) => () => void
  onHubCatalogUpdated?: (callback: (p: {
    full: boolean
    version: string
    upserts: unknown[]
    removedIds: Array<string | number>
    seenIds?: string[]
    protectedIds?: string[]
    adoptedAt?: string | null
  }) => void) => () => void
  hubCatalogAdopted?: (ack: string | { version: string; protectedIds?: string[] }) => Promise<{ ok: boolean }>
  onMobileOverridesUpdated?: (callback: (p: { overrides: Record<string, { fp?: string; fields?: Record<string, string> }> }) => void) => () => void
  onUserEditsApplied?: (callback: (p: { updates: Array<{ id: number; field: string; value: string }> }) => void) => () => void
      onDiscoverFeedUpdated: (callback: (p: { lanes: Array<{ id: string; title: string; cards: Array<{ lane: string; type: 'song' | 'album' | 'artist'; artist: string; title: string; year?: string; why: string; artUrl?: string; previewUrl?: string; brainPct?: number }> }>; generatedAt: number }) => void) => () => void
      getWindowedPlayCounts: (windowMs: number) => Promise<{ ok: boolean; counts: Record<string, number> }>
      loadPlaylists: () => Promise<{ ok: boolean; playlists: Playlist[] }>
      savePlaylists: (playlists: Playlist[]) => Promise<{ ok: boolean }>
      getClaudeStats: () => Promise<{ ok: boolean; sessionCallCount: number; callsToday: number; dailyCeiling: number; lastResetDate: string; cachedKeys: string[] }>
      // Declared to match src/preload/index.ts:240-241. Both the preload
      // method and the main handler exist; only this type surface had drifted,
      // which made the renderer typecheck report them as missing.
      getIpodSyncJournal: () => Promise<{ phase: string; at?: string } | null>
      inspectIpodTsaSeal?: () => Promise<{
        ok: boolean
        sealed: boolean
        drifted: boolean
        unmounted?: boolean
        target: number
        present: number
        missing: Array<{ id: number; destPath: string; reason: string }>
        error?: string
      }>
      onIpodSyncIncomplete: (callback: (info: { phase: string; at?: string }) => void) => () => void
      getIpodDevice?: () => Promise<{ ok: boolean; mounted?: boolean; identity?: IpodIdentity; error?: string }>
      renameIpodDevice?: (name: string) => Promise<
        | { ok: true; device: IpodDeviceMarker; mount: string; driveNote: string | null; homemini: 'saved' | 'later' | 'n/a' }
        | { ok: false; error: string }>
      registerIpodDevice?: (input: { asOriginal: boolean; name?: string; color?: string; purpose?: string }) => Promise<{ ok: true; device: IpodDeviceMarker } | { ok: false; error: string }>
      // Setting up a new iPod (2026-11-13; main/ipc/ipod-onboarding-ipc.ts).
      ipodSetupLook?: (arg?: { listId?: string | null; name?: string | null; typed?: string | null; recheck?: boolean }) => Promise<import('../common/ipod-onboarding').IpodSetupLook>
      ipodSetupTest?: (arg?: { listId?: string | null; name?: string | null }) => Promise<{ ok: boolean; result?: { ok: boolean; bytes: number; reason?: string }; error?: string }>
      ipodSetupReadoptOriginal?: () => Promise<{ ok: boolean; error?: string }>
      ipodSetupCardProof?: () => Promise<{ ok: boolean; error?: string; cardProof?: { status: 'pass' | 'fail' | 'waiting' | 'none'; line: string } }>
      ipodSetupSameIpod?: (arg: { typed: string }) => Promise<{ ok: boolean; error?: string }>
      ipodSetupPrepare?: (arg: { listId: string; name: string | null; color: string | null; typed: string | null; matchCover: boolean }) => Promise<{ ok: boolean; error?: string; did?: string[]; notes?: string[] }>
      ipodSetupListened?: (arg: { sound: 'clean' | 'off' | 'again' }) => Promise<{ ok: boolean; error?: string }>
      ipodSetupCovers?: (arg: { family: string }) => Promise<{ ok: boolean; error?: string }>
      onIpodDeviceChanged?: (callback: () => void) => () => void
      onIpodVolumesChanged?: (callback: () => void) => () => void
      analyzeTrack: (trackId: number, colonPath: string, fingerprint: string) => Promise<{ ok: boolean; bpm?: number; keyRoot?: string; keyMode?: 'major' | 'minor' | ''; camelotKey?: string; error?: string }>
      // Brief 010 Phase 3 + Brief 014a: audio-analysis worker progress
      // subscription. Per-track fields are populated on completed jobs;
      // a skipped-no-librosa emission carries only `remaining`.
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
      }) => void) => () => void
      // Brief 010 Phase 4: queue-based backfill IPCs.
      audioAnalysisEnqueueMany: (jobs: Array<{ trackId: number; colonPath: string; fingerprint: string }>) => Promise<{ ok: boolean; enqueued: number; totalQueued: number }>
      audioAnalysisStatus: () => Promise<{ ok: boolean; queueLength: number; workerRunning: boolean; isPlaybackActive: boolean }>
      audioAnalysisClearQueue: () => Promise<{ ok: boolean }>
      loadAppSettings: () => Promise<{ ok: boolean; settings: Record<string, unknown> | null }>
      saveAppSettings: (settings: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>
      // 4.5 — last homemini sync snapshot for Settings → Sync panel.
      getLastLibrarySync: () => Promise<{
        ok: boolean | null
        reason: string | null
        at: number | null
        durationMs: number | null
        error: string | null
        scriptPresent: boolean
      }>
      getArtworkLockCount: () => Promise<{ ok: boolean; count: number }>
      getStateConflicts: () => Promise<{
        mode: 'NAS' | 'local-primary'
        nasDir: string
        localDir: string
        nasMounted: boolean
        conflicts: Array<{ file: string; localMtimeMs: number; nasMtimeMs: number; localPath: string; nasPath: string; localSizeBytes: number }>
      }>
      reconcileStateConflicts: () => Promise<{ ok: boolean; pushed: number; backups: string[]; error?: string }>
      onReconcileStateProgress: (callback: (p: {
        phase: 'backup' | 'push' | 'verify'
        file: string
        index: number
        total: number
        localSizeBytes?: number
        totalBytes: number
      }) => void) => () => void
      embeddingStatus: () => Promise<{ configured: boolean; count: number; total: number; stale: number }>
      embeddingBackfill: (opts?: { force?: boolean }) => Promise<{ ok: boolean; embedded: number; total: number; error?: string }>
      // 4.5: brain-driven playlist suggestions — centroid nearest library tracks.
      playlistSimilar: (playlistIds: number[], clusters?: number, hint?: string, memory?: { hidden?: number[]; negatives?: number[] }) => Promise<{ ok: boolean; hits: Array<{ trackId: number; score: number; cluster: number }>; clusterSeeds?: number[] }>
      onEmbeddingBackfillProgress: (callback: (p: { done: number; total: number }) => void) => () => void
      // Brief 023: removed exportLibrarySnapshot / mobileOverridesPickFile
      // / mobileOverridesApply types — vestigial mobile-sync feature gone.
      setClaudeDailyCeiling: (ceiling: number) => Promise<{ ok: boolean; dailyCeiling: number }>
      fetchAlbumArt: (artist: string, album: string, force?: boolean) => Promise<{ ok: boolean; key?: string; hash?: string; error?: string }>
      setCustomArtwork: (artist: string, album: string, imagePath: string) => Promise<{ ok: boolean; key?: string; hash?: string; error?: string }>
      removeArtwork: (artist: string, album: string, force?: boolean) => Promise<{ ok: boolean; key?: string; locked?: boolean; error?: string }>
      chooseArtworkFile: () => Promise<{ ok: boolean; path?: string }>
      getTrackLyrics: (trackId: number) => Promise<{ ok: boolean; plain?: string; synced?: string; instrumental?: boolean }>
      onLyricsUpdated?: (callback: () => void) => () => void
      loadArtworkMap: () => Promise<{ ok: boolean; map: Record<string, string> }>
      resolveArtwork: (artist: string, album: string) => Promise<{ ok: boolean; hash: string | null }>
      migrateArtworkKey: (oldArtist: string, oldAlbum: string, newArtist: string, newAlbum: string) => Promise<{ ok: boolean; migrated?: boolean; hash?: string }>
      checkIpodMounted: () => Promise<{ mounted: boolean; name: string | null }>
      getIpodCapacity: () => Promise<{ ok: boolean; totalBytes?: number; freeBytes?: number; mount?: string; fsName?: string; error?: string }>
      getMusicLibraryPath: () => Promise<string>
      trackLocalState: (ipodPath: string) => Promise<'local' | 'streamed' | 'unknown'>
      loadDownloadsState: () => Promise<{ pinned: string[]; streaming: boolean }>
      downloadTrack: (ipodPath: string) => Promise<{ ok: boolean; error?: string }>
      removeDownload: (ipodPath: string) => Promise<{ ok: boolean; error?: string }>
      ejectIpod: () => Promise<{ ok: boolean; error?: string }>
      importTracks: (filePaths: string[], nextId: number, format?: string) => Promise<{ ok: boolean; tracks: Track[]; skippedDupes?: Array<{ src: string; matchedTitle: string; matchedArtist: string }>; artwork?: Array<{ key: string; hash: string }> }>
      importTrack: (srcPath: string, id: number, format?: string) => Promise<{ ok: boolean; track?: Track; dupe?: { src: string; matchedTitle: string; matchedArtist: string }; error?: string; artwork?: { key: string; hash: string } }>
      artworkBackfillStatus: () => Promise<{ ok: boolean; done: boolean }>
      backfillEmbeddedArtwork: (tracks: Array<{ path: string; artist: string; album: string }>) => Promise<{ ok: boolean; artwork?: Array<{ key: string; hash: string }>; error?: string }>
      onArtworkBackfillProgress: (callback: (progress: { processed: number; total: number }) => void) => () => void
      onTagWritebackFileChanged: (callback: (m: { id: number; fileSize: number; audioFingerprint?: string; fileVersion?: string }) => void) => () => void
      // V7 nightly check (main/self-care.ts).
      onSelfCareMeasured: (callback: (measured: Array<{ id: number; fileSize: number; audioFingerprint?: string; fileVersion?: string }>) => void) => () => void
      selfCareStatus: () => Promise<{ lastRunAt: number | null; needsYou: { orphanFiles: number; orphanBytes: number; playCacheHeld: string | null } } | null>
      // Settings › Storage (V7).
      offloadCheck: () => Promise<{ ok: boolean; counts?: { ready: number; notYet: number; alreadyMoved: number }; error?: string }>
      offloadConfirm: () => Promise<{ ok: boolean; reason?: 'count-failed' | 'nothing-ready'; counts?: { ready: number; notYet: number; alreadyMoved: number } }>
      offloadStart: (opts?: { settingJustSaved?: boolean }) => Promise<{ ok: boolean; error?: string }>
      offloadBringBack: () => Promise<{ ok: boolean; restored?: number; error?: string }>
      importResolvePaths: (paths: string[]) => Promise<{ ok: boolean; paths?: string[]; error?: string }>
      importPickFiles: () => Promise<{ ok: boolean; paths?: string[]; canceled?: boolean }>
      allowDroppedImportPaths: (files: File[]) => Promise<{ ok: boolean; paths?: string[]; error?: string }>
      saveLibrary: (tracks: Track[], playlists?: Playlist[], force?: boolean, adoption?: boolean, baseSeq?: number) => Promise<{ ok: boolean; deletedPaths?: number; preservedOrphanCount?: number; error?: string; seq?: number }>
      /** The library as library.json's exact bytes (Project Fluidity Step 3; renderer/libraryPack.ts). */
      saveLibraryBytes: (bytes: Uint8Array, opts: { adoption?: boolean; baseSeq?: number }) => Promise<{ ok: boolean; deletedPaths?: number; preservedOrphanCount?: number; error?: string; seq?: number }>
      onLibrarySaveFlush: (callback: () => void) => () => void
      librarySaveFlushed: () => void
      syncIpod: (existingIds: number[]) => Promise<{ ok: boolean; newTracks: Track[]; playlists: { name: string; trackIds: number[] }[]; totalIpod: number; error?: string }>
      syncToIpod: (tracks: Track[], playlists: Playlist[], convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }, syncOpts?: { wipeFirst?: boolean; origin?: 'activity-click' | 'full-library-click' }) => Promise<{
        ok: boolean
        copied?: number
        copyErrors?: number
        totalTracks?: number
        // Verified-count truth (2026-07-24): target = number picked, landed =
        // number that actually committed to the card (unmount/remount-verified),
        // shortfall = target - landed, verifyAttempts = passes it took.
        target?: number
        landed?: number
        shortfall?: number
        verifyAttempts?: number
        error?: string
        cancelled?: boolean
        alreadyRunning?: boolean
        // Full-library sync: songs left off because they couldn't be converted, and songs
        // kept as they were on the iPod (sync-engine/index.ts; said on the Device page, Brief 266).
        notConverted?: Array<{ id: number; title: string; artist: string }>
        notReplaced?: Array<{ id: number; title: string; artist: string }>
        notUpdated?: Array<{ id: number; title: string; artist: string }>
        pathRewrites?: Array<{ id: number; newPath: string }>
        // Updates from the silent post-sync identity verifier. Renderer
        // applies these as UPDATE_TRACKS so library.json reflects the
        // verified state and the UI can show audioMissing flags.
        verificationUpdates?: Array<{ id: number; audioFingerprint?: string; path?: string; audioMissing?: boolean }>
      }>
      cancelSync: () => Promise<{ ok: boolean; wasRunning: boolean }>
      getSyncHistory: () => Promise<{ ok: boolean; entries: Array<{
    kind: 'sync' | 'roundtrip'; when: string; target?: number; landed?: number
    sealedOk?: boolean; aborted?: boolean; pickedCount?: number
    added?: Array<{ id: number; t?: string; a?: string }>
    removed?: Array<{ id: number; t?: string; a?: string }>
    requested?: number
    leftOff?: Array<{ id: number; t?: string; a?: string; why?: string }>
    plays?: Array<{ id: number; delta: number }>; otgLists?: number; unmatched?: number
    artwork?: { images: number; model: string | null; ask: boolean; skipped: string | null }
  }> }>
      /** The colour iPods the artwork table knows, for "Which iPod is this?". */
      ipodArtworkFamilies?: () => Promise<Array<{ family: string; name: string }>>
      /** Remember which iPod the plugged-in one is ('none' = no colour screen). */
      rememberIpodArtworkFamily?: (family: string) => Promise<{ ok: boolean; error?: string }>
  refreshDeezerPreview: (artist: string, title: string) => Promise<{ ok: boolean; previewUrl?: string }>
  onIpodRoundTrip: (callback: (payload: { updates: Array<{ id: number; field: string; value: number }>; summary: { plays: number; tracks: number; otgLists: number; restored?: boolean } }) => void) => () => void
  onSyncProgress: (callback: (progress: { phase: 'copy' | 'preflight' | 'db' | 'verify' | 'cancelled' | 'error'; current: number; total: number; title: string; mode?: 'swap' | 'full'; summary?: string; leftEnds?: [number, number] }) => void) => () => void
      onStateSaveLocked: (callback: (info: { reason: string }) => void) => () => void
      planIpodSync?: (tracks: Array<{
        id: number; title?: string; artist?: string; path?: string; codec?: string; audioMissing?: boolean
        duration?: number; genre?: string; rating?: number; playCount?: number; lastPlayedAt?: unknown; dateAdded?: unknown
      }>) => Promise<import('../common/ipod-one-sync-plan').OneSyncPlan>
      previewIpodPlaylists?: (
        passed: Array<{ id: string; name: string; trackIds: number[] }>,
        tracks: Array<{ id: number; year?: number | string | null }>,
      ) => Promise<{ names: string[]; notes: string[] } | null>
      ipodLocalCheck?: (planIds: number[]) => Promise<{ ok: true; ready: import('../common/ipod-ready-on-mac').ReadyOnMac } | { ok: false; error: string }>
      ipodLocalKick?: () => Promise<{ ok: boolean }>
      ipodLocalFetchForSync?: (planIds: number[], ipodName: string) => Promise<{ ok: true; landed: number[]; gone: number[]; unclean?: number[]; failed: number[]; stopped: boolean; reason?: string | null } | { ok: false; error: string }>
      ipodLocalFetchForSyncStop?: () => Promise<{ ok: boolean }>
      buildWorkoutSyncSet?: (tracks: Array<{
        id: number; title?: string; artist?: string; album?: string; genre?: string; year?: string | number
        playCount?: number; skipCount?: number; rating?: number; bpm?: number | null; codec?: string; fileSize?: number
        path?: string; audioMissing?: boolean
      }>, opts?: { target?: number; brief?: {
        id?: string; profileName?: string; activity: string; intensity: string; setting: string
        place: string; social: string; note?: string
      }; saveProfile?: boolean; pool?: { ids: number[]; fill: boolean; pinnedIds?: number[] }  }) => Promise<{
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
        error?: string
      }>
      listMixtapes?: () => Promise<{ ok: boolean; mixtapes: Mixtape[] }>
      buildMixtape?: (tracks: unknown[], dedication?: string, note?: string) => Promise<{ ok: boolean; title?: string; commentary?: string; tracks?: number[]; linerNotes?: Array<{ id: number; note: string }>; leftovers?: number[]; error?: string }>
      saveMixtape?: (tape: Mixtape) => Promise<{ ok: boolean; error?: string }>
      deleteMixtape?: (id: string) => Promise<{ ok: boolean; error?: string }>
      aiMixtapesGet?: () => Promise<{ ok: boolean; state?: import('../common/ai-mixtapes').AiMixtapesState }>
      aiMixtapesKeep?: (id: string, kept: boolean) => Promise<{ ok: boolean; error?: string }>
      onAiMixtapesUpdated?: (callback: (state: import('../common/ai-mixtapes').AiMixtapesState) => void) => () => void
      dubMixtape?: (payload: { title: string; sides: Array<{ label: 'A' | 'B'; songs: Array<{ absPath: string; cutMs?: number }>; talkovers: Array<{ atMs: number; path: string }>; introPath?: string }> }) => Promise<{ ok: boolean; outputs?: string[]; dir?: string; error?: string }>
      playlistNotesGet?: () => Promise<{ ok: boolean; notes: Record<string, string> }>
      playlistNoteSet?: (playlistId: string, text: string) => Promise<{ ok: boolean; error?: string }>
      playlistCoversMap?: () => Promise<{ ok: boolean; covers: Record<string, number>; dir: string }>
      pickPlaylistCover?: (playlistId: string) => Promise<{ ok: boolean; path?: string; stamp?: number; canceled?: boolean; error?: string }>
      copyPlaylistCover?: (fromId: string, toId: string) => Promise<{ ok: boolean; copied?: boolean; error?: string }>
      clearPlaylistCover?: (playlistId: string) => Promise<{ ok: boolean; error?: string }>
      onPlaylistCoversUpdated?: (callback: () => void) => () => void
      gaplessTrim?: (absPath: string) => Promise<{ delaySamples: number; paddingSamples: number; sampleRate: number; delaySec: number; paddingSec: number; originalSamples?: number } | null>
      saveMixtapeIntro?: (data: ArrayBuffer, voiceId?: string) => Promise<{ ok: boolean; path?: string; error?: string }>
      listMixtapeVoices?: () => Promise<{ ok: boolean; voices: Array<{ id: string; name: string }> }>
      previewIpodSync?: (tracks: Track[], convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }) => Promise<{ ok: boolean; plan: Array<{ id: number; action: 'keep' | 'copy' }>; leaving: Array<{ path: string; title: string; artist: string }>; deviceFileCount?: number; error?: string }>
      commitWorkoutSyncSet?: (payload: { trackIds: number[]; name: string; commentary: string; alacCount: number; brief: Record<string, unknown>; weather?: unknown; convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }; added?: Array<{ id: number; title: string; artist: string }>; removed?: Array<{ id: number; title: string; artist: string }> }) => Promise<{ ok: boolean; error?: string }>
      getWorkoutSyncState?: () => Promise<{ ok: boolean; state?: { trackIds: number[]; name: string; convertOptions?: { enabled: boolean; targetKbps: 128 | 192 | 256 | 320; codec?: 'aac' | 'mp3' }; commentary: string; syncedAt: string; alacCount: number } | null }>
      getActivityProfiles?: () => Promise<{ ok: boolean; profiles?: Array<Record<string, unknown>> }>
      // iPod Pool (2026-09-02)
      getActivityPool?: () => Promise<{ ok: boolean; ids?: number[]; names?: Record<string, { t: string; a: string }>; max?: number; readOnly?: boolean; managed?: boolean; note?: string | null; device?: { id: string | null; name: string; primary: boolean } }>
      addToActivityPool?: (candidates: Array<{ id: number; title?: string; artist?: string; duration?: number; genre?: string; playCount?: number; rating?: number }>) => Promise<{ ok: boolean; ids?: number[]; names?: Record<string, { t: string; a: string }>; added?: number; dupes?: number; skits?: number; rolledOff?: number; overflow?: number; max?: number; blocked?: Array<{ id: number; by: string }>; device?: { id: string | null; name: string; primary: boolean }; error?: string }>
      swapInActivityPool?: (args: { oldId: number; newId: number; name?: { t: string; a: string } }) => Promise<{ ok: boolean; ids?: number[]; names?: Record<string, { t: string; a: string }>; error?: string }>
      removeFromActivityPool?: (ids: number[]) => Promise<{ ok: boolean; ids?: number[] }>
      clearActivityPool?: () => Promise<{ ok: boolean; ids?: number[] }>
      getActivityBrainContext?: () => Promise<{ ok: boolean; context?: unknown; promptBlock?: string }>
      previewPlaceWeather?: (place: string) => Promise<{ ok: boolean; weather?: { tempF: number; condition: string; description: string; placeLabel?: string } | null }>
      loadUiState: () => Promise<{ ok: boolean; state: Record<string, unknown> | null }>
      getIpodAudioProfile?: () => Promise<IpodAudioProfileAnswer>
      setIpodAudioProfile?: (change: ({ codec: 'alac' | 'aac' | 'mp3'; kbps?: number; enabled?: boolean } | { reset: true }) & { expectedId: string }) => Promise<IpodAudioProfileAnswer>
      getConvertCacheStatus?: () => Promise<ConvertCacheAnswer>
      setConvertCacheCap?: (capGb: number | null) => Promise<ConvertCacheAnswer>
      clearConvertCache?: () => Promise<{ ok: true; removed: number; freedBytes: number; kept: number } | { ok: false; error: string }>
      saveUiState: (state: Record<string, unknown>) => Promise<{ ok: boolean }>
      /** Field-level write: changes only what it names (common/ui-state-patch.ts). Prefer it to saveUiState. */
      patchUiState: (patch: import('../common/ui-state-patch').UiStatePatch) => Promise<{ ok: boolean; error?: string }>
      // Spotify connect + Discover Weekly
      spotifyStatus: () => Promise<{ ok: boolean; hasClientId: boolean; connected: boolean; connectedAt?: string; lastPullAt?: string; redirectUri: string }>
      spotifySetClientId: (clientId: string) => Promise<{ ok: boolean; error?: string }>
      spotifyConnect: () => Promise<{ ok: boolean; error?: string }>
      spotifyDisconnect: () => Promise<{ ok: boolean }>
      spotifyPullNow: () => Promise<{ ok: boolean; tracks?: number; topArtists?: string[]; error?: string }>
      // Playlist hub push — main adopted new hub state
      onPlaylistsUpdated: (callback: (p: { playlists: unknown[] }) => void) => () => void
      // Sidebar pins — synced sidecar (playlist-pins.json), not per-machine ui-state
      loadPlaylistPins: () => Promise<{ ok: boolean; pins: { pinnedPlaylists: string[]; updatedAt: string } | null }>
      savePlaylistPins: (pinnedPlaylists: string[]) => Promise<{ ok: boolean }>
      // CD drive
      checkCdDrive: () => Promise<{ hasCd: boolean; volumeName?: string; volumePath?: string; trackCount?: number; discId?: string }>
      getCdInfo: () => Promise<{ ok: boolean; volumeName?: string; volumePath?: string; discId?: string; matched?: boolean; artist?: string; album?: string; year?: string; genre?: string; tracks?: { number: number; title: string; duration: number; filePath: string }[]; error?: string }>
      ripCdTracks: (tracks: { number: number; title: string; duration: number; filePath: string }[], metadata: { artist: string; album: string; year: string; genre: string }, nextId: number) => Promise<{ ok: boolean; tracks?: Track[]; error?: string }>
      onCdRipProgress: (callback: (progress: { current: number; total: number; trackNumber: number; trackTitle: string; track?: Track; error?: string }) => void) => () => void
      onImportProgress: (callback: (progress: { current: number; total: number; title: string; error?: string }) => void) => () => void
      ejectCd: () => Promise<{ ok: boolean; error?: string }>
      // V5 Live Concert Mode — merge/sidecar/cleanup family (see
      // src/main/live-set-merge.ts + the live-set-* handlers in main).
      liveSetMerge: (
        tracks: Array<{ id: number; title: string; artist: string; path: string; durationMs: number }>,
        album: { name: string; artist: string; genre?: string; year?: string | number },
      ) => Promise<{ ok: boolean; mergedPath?: string; cues?: LiveSetCue[]; totalDurationMs?: number; error?: string }>
      onLiveSetProgress: (callback: (progress: { stage: 'decode' | 'concat' | 'encode'; current: number; total: number; label: string }) => void) => () => void
      loadLiveSets: () => Promise<{ ok: boolean; sets: Record<string, LiveSetEntry> }>
      saveLiveSet: (albumKey: string, entry: LiveSetEntry) => Promise<{ ok: boolean; error?: string }>
      // The poster rule (common/concert-poster.ts). Both write the artwork store only and
      // hand back the concert.* fields, which the caller saves through updateConcertMeta.
      setConcertPoster: (albumKey: string, imagePath: string) => Promise<ConcertPosterResult>
      ensureConcertPoster: (albumKey: string, show: { band: string; show: string; year?: string | number }) => Promise<ConcertPosterResult>
      removeLiveSet: (albumKey: string) => Promise<{ ok: boolean; error?: string }>
      // Where Jake left off in each Full Set (common/fullset-resume.ts). null clears.
      loadFullSetPositions: () => Promise<{ ok: boolean; spots: Record<string, import('../common/fullset-resume').SavedSpot> }>
      saveFullSetPosition: (mergedTrackId: number, spot: import('../common/fullset-resume').SavedSpot | null) => Promise<{ ok: boolean; error?: string }>
      extractConcertCrowd: (mergedTrackId: number, colonPath: string, cueStartsMs: number[], totalMs: number) => Promise<{ ok: boolean; error?: string; startSec?: number }>
      onLiveSetsUpdated?: (callback: (p: { liveSets: boolean; artwork: Array<{ key: string; hash: string }> }) => void) => () => void
      onArtworkMirrorUpdated?: (callback: (p: { entries: Record<string, string>; bares: string[] }) => void) => () => void
      getConcertCrowd: (mergedTrackId: number) => Promise<string | null>
      saveCrowdTuning: (t: Record<string, number>) => Promise<{ ok: boolean }>
      loadCrowdTuning: () => Promise<Record<string, number> | null>
      liveSetCleanup: (absPath: string) => Promise<{ ok: boolean; error?: string }>
      openSoundSettings: () => Promise<void>
      // Music Man taste-learning telemetry. The main process records these
      // into the listener profile; renderer fires-and-forgets, so the
      // bridge functions are optional from the renderer's POV (preload
      // may not have wired them in older builds — we soft-call with `?.`).
      recordPlay?: (track: { title: string; artist: string; album: string; genre: string; pct?: number }) => Promise<{ ok: boolean }>
      recordSkip?: (track: { title: string; artist: string; pct?: number }) => Promise<{ ok: boolean }>
      recordRating?: (track: { title: string; artist: string; album: string; rating: number }) => Promise<{ ok: boolean }>
      getListeningMemory?: () => Promise<{ ok: boolean; error?: string } & Partial<ListeningMemoryData>>
      getRediscovery?: (force?: boolean) => Promise<{ ok: boolean; picks?: RediscoveryPick[]; error?: string }>
      scotusGetArchive?: () => Promise<{ ok: boolean } & ScotusArchiveData>
      scotusGetAudio?: () => Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }>
      scotusAmicus?: (input: { mode: 'explain' | 'ask'; time?: number; question?: string; history?: Array<{ role: string; text: string }> }) => Promise<{ ok: boolean; answer?: string; cues?: Array<{ time: number; label: string }>; speaker?: string; error?: string }>
      listAudioDevices: () => Promise<{ ok: boolean; devices: { id: number; name: string; transport: string; isDefault: boolean }[] }>
      setAudioDevice: (deviceId: number) => Promise<{ ok: boolean; error?: string }>
      setCallWatch: (armed: boolean) => Promise<{ ok: boolean }>
      onCallStateChanged: (callback: (state: { onCall: boolean }) => void) => () => void
      // 4.1 Library Maintenance: ALAC play-cache management (replaces launch-time prewarm)
      prepareAlacCache: () => Promise<{ ok: boolean; processed?: number; transcoded?: number; total?: number; cancelled?: boolean; error?: string }>
      cancelAlacCache: () => void
      onPrepareAlacCacheProgress: (callback: (p: { processed: number; transcoded: number; total: number; title: string; artist: string }) => void) => () => void
      pruneAlacCache: () => Promise<{ ok: boolean; pruned?: number; bytesFreed?: number; error?: string }>
      scanLibraryOrphans: () => Promise<{
        ok: boolean
        trackCount?: number
        diskCount?: number
        orphanCount?: number
        orphanBytes?: number
        samples?: Array<{ basename: string; mtimeMs: number; size: number }>
        error?: string
      }>
      purgeLibraryOrphans: () => Promise<{ ok: boolean; deleted?: number; bytesFreed?: number; error?: string; reason?: string }>
      scanDeadTracks: () => Promise<{
        ok: boolean
        count?: number
        tracks?: Array<{ id: number; title: string; artist: string; path: string }>
        error?: string
      }>
      removeDeadTracks: () => Promise<{ ok: boolean; removed?: number; error?: string; reason?: string }>
      brainStatus?: () => Promise<{ ok: boolean; tracks?: number; subgenred?: number; starred?: number; descriptors?: number; themed?: number; descriptorsMtime?: number; lyrics?: number; embeddingsMtime?: number; embeddingsBytes?: number; syncs?: number; syncEdits?: number; lastSync?: string | null }>
      getIpodDbTracks: () => Promise<{ ok: boolean; tracks: Track[]; playlists: { name: string; trackIds: number[] }[]; total: number; error?: string }>
      onLibraryExternalChange: (callback: () => void) => () => void
      // ── Bandcamp Store v4 (embedded WebContentsView lifecycle) ──
      bandcampMount: (bounds: { x: number; y: number; width: number; height: number }) => Promise<{ ok: true }>
      bandcampResize: (bounds: { x: number; y: number; width: number; height: number }) => Promise<{ ok: true }>
      bandcampUnmount: () => Promise<{ ok: true }>
      bandcampSetVisible?: (visible: boolean) => Promise<{ ok: true }>
      bandcampNavState: () => Promise<{ ok: boolean; canGoBack: boolean; canGoForward: boolean; url: string; title: string }>
      bandcampGoBack: () => Promise<{ ok: boolean }>
      bandcampGoForward: () => Promise<{ ok: boolean }>
      // ── The Qobuz window (2026-12-13): the same embedded window as Bandcamp ──
      qobuzMount?: (bounds: { x: number; y: number; width: number; height: number }) => Promise<{ ok: true }>
      qobuzResize?: (bounds: { x: number; y: number; width: number; height: number }) => Promise<{ ok: true }>
      qobuzUnmount?: () => Promise<{ ok: true }>
      qobuzSetVisible?: (visible: boolean) => Promise<{ ok: true }>
      qobuzNavState?: () => Promise<{ ok: boolean; canGoBack: boolean; canGoForward: boolean; url: string; title: string }>
      qobuzGoBack?: () => Promise<{ ok: boolean }>
      qobuzGoForward?: () => Promise<{ ok: boolean }>
      qobuzOpenUrl?: (url: string) => Promise<{ ok: boolean }>
      onQobuzUrlChanged?: (callback: (p: { url: string; title: string }) => void) => () => void
      // ── streamrip download store (paste-a-link → rip CLI → import) ──
      streamripStatus: () => Promise<{ ok: boolean; installed?: boolean; version?: string; reason?: string }>
      streamripDownload: (url: string) => Promise<{ ok: boolean; imported?: number; dupes?: number; error?: string }>
      streamripSearch?: (opts: { query: string; source?: string; mediaType?: string; numResults?: number }) => Promise<{ ok: boolean; results?: Array<{ source: string; mediaType: string; id: string; desc: string }>; error?: string }>
      qobuzAlbumSongs?: (albumId: string) => Promise<{ ok: boolean; songs?: Array<{ id: string; number: string; title: string; artist: string; guest: string; length: string; playable: boolean }>; error?: string }>
      streamripDownloadId?: (source: string, mediaType: string, id: string, addedVia?: string, jobId?: string) => Promise<{ ok: boolean; imported?: number; dupes?: number; error?: string }>
      /** Does Qobuz have this album edition? Asked before an album job downloads (Brief 255). */
      checkQobuzAlbum?: (opts: import('../common/album-preflight').AlbumPreflightRequest) => Promise<import('../common/album-preflight').AlbumPreflight>
      /** A song not found anywhere isn't searched again the same way for a week (Brief 257). */
      shopNotFound?: {
        check: (key: string) => Promise<{ at: number; outcome: string } | null>
        note: (key: string, outcome: string) => Promise<{ ok: boolean }>
        forget: (key: string) => Promise<{ ok: boolean }>
      }
      streamripDownloadByQuery?: (opts: { artist?: string; askedArtist?: string; title?: string; song?: string; album?: string; durationMs?: number; cleanedSource?: boolean; explicitSource?: boolean; releaseYear?: number; collectionId?: number; trackCount?: number ; sourceEdition?: import('../common/source-edition').SourceEdition; addedVia?: string; forIpodList?: string; jobId?: string; qobuz?: { id: string; how: import('../common/shop-qobuz-id').PlanHow } }) => Promise<{ ok: boolean; imported?: number; dupes?: number; error?: string; matchDesc?: string; outcome?: string; alternatives?: Array<{ provider: string; desc: string; reason: string }>; via?: 'id' | 'walk'; how?: import('../common/shop-qobuz-id').PlanHow; fellBack?: import('../common/shop-qobuz-id').ByIdFallback }>
      streamripCancelActive?: (jobId?: string) => Promise<{ ok: boolean; killed: number }>
      onStreamripJobProgress?: (callback: (p: { jobId: string; have: number; of: number; reset?: boolean }) => void) => () => void
      onStreamripJobEnded?: (callback: (p: { jobId: string; result: import('../common/download-lanes').JobEndResult }) => void) => () => void
      downloadQueueLoad?: () => Promise<import('../common/download-lanes').SavedQueueDoc | null>
      downloadQueueSave?: (jobs: unknown[]) => Promise<{ ok: boolean }>
      streamripGetQobuz?: () => Promise<{ ok: boolean; configured: boolean; email?: string }>
      streamripSetQobuz?: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>
      streamripSetQobuzToken?: (userId: string, token: string) => Promise<{ ok: boolean; error?: string }>
      // ── Bandcamp Store v4 (download -> library events) ──
      // Payload is the full Track record minted by importOneFile() — same
      // shape the drag-drop importQueue delivers. App.tsx dispatches it
      // into LibraryContext; recentlyAdded.ts uses just id/title/album.
      onBandcampTrackImported: (callback: (track: Track) => void) => () => void
      onBandcampImportFailed: (callback: (reason: { filename: string; error: string }) => void) => () => void
      onBandcampPerFileFailed: (callback: (reason: { filename: string; error: string }) => void) => () => void
      onBandcampAllDuplicates: (callback: (info: { filename: string; dupeCount: number }) => void) => () => void
      // 4.4.85: per-file progress for the now-playing pill's import mode.
      onBandcampBatchProgress: (callback: (p: { current: number; total: number; trackTitle: string; errors: number; running: boolean }) => void) => () => void
      // 4.5 — Bandcamp navigation context for the library-ownership header.
      onBandcampUrlChanged: (callback: (p: { url: string; title: string; artistSlug: string | null; albumSlug: string | null }) => void) => () => void
      // 4.4.13 — Inbox auto-import (Qobuz → JakeTunes pipeline).
      onInboxFilesDetected: (callback: (paths: string[]) => void) => () => void
      deleteInboxSource: (filePath: string) => Promise<{ ok: boolean; error?: string }>
      getDefaultInboxPath: () => Promise<{ ok: boolean; path: string }>
      // 4.4.18 — Library sync orchestrator status (laptop → homemini).
      onLibrarySyncStatus: (callback: (status: {
        ok: boolean
        reason: 'import' | 'metadata-edit' | 'playlist' | 'safety-net' | 'manual'
        error?: string
        /** Deferred by the NAS breaker — not a failure; retries on its own. */
        deferred?: boolean
        durationMs?: number
      }) => void) => () => void
      // 4.4.28 — Home view: music news + notable releases.
      getMusicNews: () => Promise<{ ok: boolean; items: MusicNewsItem[] }>
      getNotableReleases: () => Promise<{ ok: boolean; items: MusicNewsItem[] }>
      rocksurgenceWeek?: (week?: string) => Promise<{ week: string; weeks: string[]; cards: Array<{ lane: string; type: 'song'; artist: string; title: string; year: string; why: string; sourceUrl: string; artUrl?: string; previewUrl?: string; brainPct?: number }> } | null>
      openExternalUrl: (url: string) => Promise<{ ok: boolean; error?: string }>
      // 4.4.29 — Brooklyn weather for the Home view greeting.
      getBrooklynWeather: () => Promise<{ ok: boolean; weather: { tempF: number; condition: string; description: string } | null }>
      // 2026-10-19 — Home › Shows: homemini's ranked concerts feed; see src/common/concerts-feed.ts.
      concertsGet?: () => Promise<{ ok: boolean; state?: import('../common/concerts-feed').ConcertsFeedState }>
      concertsRsvps?: () => Promise<{ ok: boolean; items: import('../common/concerts-going').RsvpEntry[] }>
      concertsSetGoing?: (eventId: string, status: boolean | 'going' | 'interested' | null, show?: import('../common/concerts-going').RsvpShow) => Promise<{ ok: boolean }>
      concertsSetAttended?: (eventId: string, answer: 'yes' | 'no' | null) => Promise<{ ok: boolean }>
      concertsLately?: (artist: string) => Promise<{ ok: boolean; lately: import('../common/concerts-going').Lately | null }>
      concertsRefresh?: () => Promise<{ ok: boolean; state?: import('../common/concerts-feed').ConcertsFeedState }>
      onConcertsUpdated?: (callback: (state: import('../common/concerts-feed').ConcertsFeedState) => void) => () => void
      // 4.4.34 — MusicBrainz upcoming releases (not yet out) for top
      // library artists.
      getUpcomingReleasesPersonal: () => Promise<{ ok: boolean; items: UpcomingRelease[] }>

      // 4.4.40 — Per-artist photo slug; renderer loads via the
      // artist-image:// protocol scheme.
      getArtistImage: (artist: string) => Promise<{ ok: boolean; slug: string | null; v?: number }>
      artistListeners?: () => Promise<Record<string, number>>
      yirGet?: (year?: number) => Promise<(import('../common/year-in-review').YearInReview & { builtAt?: string }) | null>
      yirExport?: (which: number[] | 'all') => Promise<{ ok: boolean; dir?: string; stills?: string[]; videos?: string[]; note?: string; error?: string }>
      onYirExportProgress?: (cb: (p: { done: number; total: number }) => void) => () => void
      yirPhotoQuality?: (slug: string) => Promise<{ width: number; height: number; detail: number; focus: number; ok: boolean } | null>
      // 4.5 — Wikipedia summary for the artist detail page. 24h disk
      // cache in main; both fields null on no-result so UI can fall
      // back to photo + name only.
      getArtistWiki: (artist: string) => Promise<{ ok: boolean; extract: string | null; pageUrl: string | null }>
      // 2026-10-20 — homemini's pre-built artist profile; see src/common/artist-profile.ts.
      artistProfileGet?: (name: string) => Promise<{ ok: boolean; state?: import('../common/artist-profile').ArtistProfileState }>
      artistProfileRefresh?: (name: string) => Promise<{ ok: boolean; state?: import('../common/artist-profile').ArtistProfileState }>
      artistProfileAll?: () => Promise<{ ok: boolean; states?: import('../common/artist-profile').ArtistProfileState[]; complete?: boolean }>
      artistPhotosKnown?: (names: string[]) => Promise<{ ok: boolean; slugs?: Record<string, string>; versions?: Record<string, number>; none?: string[] }>
      onArtistProfileUpdated?: (cb: (state: import('../common/artist-profile').ArtistProfileState) => void) => () => void
      artistProfileSync?: (names: string[]) => Promise<{ ok: boolean }>
      artistProfilePrefetch?: (names: string[]) => Promise<{ ok: boolean; started?: number }>
      onArtistProfileSynced?: (cb: (states: import('../common/artist-profile').ArtistProfileState[]) => void) => () => void
      artistExtrasAll?: () => Promise<{ ok: boolean; extras?: Record<string, import('../common/artist-extras').ArtistExtras> }>
      onArtistExtrasSynced?: (cb: (extras: Record<string, import('../common/artist-extras').ArtistExtras>) => void) => () => void
      coverColoursAll?: () => Promise<{ ok: boolean; colours?: Record<string, string> }>
      coverColoursLearn?: (entries: Record<string, string>) => Promise<{ ok: boolean; changed?: number }>
      artistMemberPhotoSet?: (artist: string, member: string, file: File | null) => Promise<
        { ok: true; state: import('../common/artist-profile').ArtistProfileState } | { ok: false; canceled?: boolean; error?: string }>
      artistPhotoSet?: (artist: string) => Promise<
        { ok: true; state: import('../common/artist-profile').ArtistProfileState } | { ok: false; canceled?: boolean; error?: string }>
      artistPhotoClear?: (artist: string) => Promise<
        { ok: true; state: import('../common/artist-profile').ArtistProfileState } | { ok: false; canceled?: boolean; error?: string }>
      // 2026-10-18 — synced picks (Island Albums + Favorite Artists) via
      // homemini; see src/common/synced-picks.ts + renderer/syncedPicks.ts.
      syncedPicksGet?: (kind: import('../common/synced-picks').PicksKind) => Promise<import('../common/synced-picks').PicksReply>
      syncedPicksRefresh?: (kind: import('../common/synced-picks').PicksKind) => Promise<import('../common/synced-picks').PicksReply>
      syncedPicksSave?: (kind: import('../common/synced-picks').PicksKind, values: unknown[], from?: { tailKnown: boolean }) => Promise<import('../common/synced-picks').PicksReply>
      onSyncedPicksUpdated?: (callback: (state: import('../common/synced-picks').AnyPicksState) => void) => () => void
      // 2026-10-18 — launch page "G" spotlight; see src/common/home-spotlight-doc.ts.
      homeSpotlightGet?: () => Promise<{ ok: boolean; state?: import('../common/home-spotlight-doc').HomeSpotlightState }>
      homeSpotlightRefresh?: () => Promise<{ ok: boolean; state?: import('../common/home-spotlight-doc').HomeSpotlightState }>
      onHomeSpotlightUpdated?: (callback: (state: import('../common/home-spotlight-doc').HomeSpotlightState) => void) => () => void
      // 2026-10-20 — the three Home rows under G; see src/common/home-shelves-doc.ts.
      // The Record Store (Brief 273); see src/common/record-store-doc.ts.
      recordStoreCached?: () => Promise<import('../common/record-store-doc').StorePage | null>
      recordStoreRefresh?: () => Promise<import('../common/record-store-doc').StorePage | null>
      recordStoreNotForMe?: (id: string, away: boolean) => Promise<boolean>
      recordStoreSaved?: (id: string) => Promise<boolean>
      recordStoreTracks?: (id: string) => Promise<import('../common/record-store-doc').StoreTracksAnswer>
      // 2026-10-29 — friend share; see src/common/friend-share-doc.ts.
      friendShareInfo?: (trackId: string | number, kind: 'song' | 'album') => Promise<{ ok: true; value: import('../common/friend-share-doc').ShareInfo } | { ok: false; error: string }>
      friendShareFriends?: () => Promise<{ ok: true; value: import('../common/friend-services-doc').FriendPerson[] } | { ok: false; error: string }>
      friendShareShare?: (item: { text?: string; png?: string; name?: string }) => Promise<{ ok: boolean }>
      friendShareCopy?: (item: { text?: string; png?: string }) => Promise<{ ok: boolean }>
      friendShareSave?: (item: { png: string; name?: string }) => Promise<{ ok: boolean; path?: string; canceled?: boolean }>
      top1000List?: () => Promise<{ ok: true; value: { progress: import('../common/top1000-doc').QuizProgress; list: import('../common/top1000-doc').QuizListEntry[]; comparedTo?: string | null } } | { ok: false; error: string }>
      // 2026-11-07 — every non-Original iPod's list (homemini writes it; src/main/ipc/ipod-lists-ipc.ts)
      ipodRegistryList?: () => Promise<{ ok: boolean; devices?: Array<{ id: string; name: string; color: string | null; primary: boolean }>; error?: string }>
      ipodMenuPhoto?: () => Promise<{ ok: boolean; photo: string | null }>
      ipodListsGet?: () => Promise<{ ok: boolean; role?: 'hub' | 'replica'; lists?: Array<{ id: string; name: string; color: string | null; model?: string; purpose: string | null; ids: number[]; source: 'homemini' | 'local' | 'cache'; note: string | null; updatedAt: string | null; registered?: boolean; headline?: string | null; story?: string | null; cap?: number | null; lastSyncedAt?: string | null; songCount?: number | null; artistCount?: number | null; monthPlaylists?: boolean }> }>
      ipodWantedShelf?: (force?: boolean) => Promise<{ ok: boolean; shelves?: Array<{ listId: string; listName: string; title: string; cards: Array<{ lane: 'ipod-wanted'; type: 'album' | 'song'; artist: string; title: string; year?: string; why: string; artUrl?: string; previewUrl?: string }> }>; error?: string }>
      ipodListProposals?: (deviceId: string) => Promise<{ ok: boolean; proposals?: Array<{ id: number; why: string; at: string; artist?: string; title?: string; album?: string }>; proposedAt?: string | null; queued?: number; offline?: boolean; error?: string }>
      ipodListDecide?: (input: { deviceId: string; approve?: number[]; reject?: number[] }) => Promise<{ ok: boolean; sent?: boolean; error?: string }>
      // 2026-11-09 — "iPod color…" and custom-colour covers (src/main/ipod-colors.ts, ipod-cover-cache.ts)
      ipodListSetColor?: (input: { deviceId: string; color: string }) => Promise<{ ok: true; color: string; homemini: 'saved' | 'later'; registry: boolean } | { ok: false; error: string }>
      ipodCoverGet?: (key: string) => Promise<{ ok: boolean; url: string | null }>
      // 2026-11-13 — a month's or the year's cover from homemini (src/main/period-cover-cache.ts)
      periodCoverGet?: (remoteId: string, fresh?: boolean | 'kept') => Promise<{ ok: boolean; url: string | null }>
      // 2026-11-13 — event covers (src/common/event-covers.ts, src/main/event-cover-client.ts)
      eventCoverGet?: (ym: string) => Promise<{ ok: boolean; away?: boolean; proposal?: import('../common/event-covers').EventCoverProposal | null; tones?: Record<string, import('../common/event-covers').PhotoTone>; preview?: string | null }>
      eventCoverTone?: (input: { id: string; tone: import('../common/event-covers').PhotoTone }) => Promise<{ ok: boolean; away?: boolean; error?: string }>
      eventCoverDecide?: (input: { ym: string; decision: import('../common/event-covers').EventCoverDecision }) => Promise<{ ok: boolean; away?: boolean; error?: string }>
      eventCoverWish?: (input: { ym: string; text: string }) => Promise<{ ok: boolean; away?: boolean; error?: string }>
      // 2026-11-09 — Rename… an iPod list (src/main/ipod-list-rename.ts) and the Top 1000 (src/main/top1000-name.ts)
      ipodListRename?: (input: { deviceId: string; name: string }) => Promise<{ ok: true; name: string; homemini: 'saved' | 'later' } | { ok: false; error: string }>
      // The playlists on one iPod (2026-11-14; main/ipc/ipod-playlists-ipc.ts, common/ipod-playlists-view.ts).
      ipodPlaylistsGet?: (device: string, opts?: { fresh?: boolean; ipodName?: string }) => Promise<import('../common/ipod-playlists-view').IpodPlaylistsAnswer>
      ipodPlaylistsSave?: (input: { device: string; id?: string; name?: string; trackIds?: number[]; defaults: string[]; ipodName: string; alsoOnIpod?: number[] }) => Promise<import('../common/ipod-playlists-view').IpodPlaylistWriteAnswer>
      ipodPlaylistsDelete?: (input: { device: string; id: string }) => Promise<import('../common/ipod-playlists-view').IpodPlaylistWriteAnswer>
      ipodPlaylistsAnswer?: (input: { device: string; id: string; choice: 'add' | 'drop' | 'rename'; name?: string; ipodName?: string; defaults?: string[] }) => Promise<import('../common/ipod-playlists-view').IpodPlaylistWriteAnswer>
      ipodPlaylistsBpm?: (ids: number[]) => Promise<{ ok: true; bpm: Record<string, number>; known: boolean }>
      top1000NameGet?: () => Promise<{ ok: true; name: string; custom: string | null; pending: boolean } | { ok: false; error: string }>
      top1000NameSet?: (name: string | null) => Promise<{ ok: true; name: string; custom: string | null; homemini: 'saved' | 'later' } | { ok: false; error: string }>
      // Headline… (2026-11-14, common/ipod-ad.ts): the line at the top of an iPod's page. key = the list's id, or 'top1000'.
      ipodHeadlineSet?: (input: { key: string; headline: string | null }) => Promise<{ ok: true; headline: string | null; homemini: 'saved' | 'later' } | { ok: false; error: string }>
      top1000HeadlineGet?: (local?: boolean) => Promise<{ ok: true; headline: string | null; story?: string | null; pending: boolean; counts?: { songCount: number; artistCount: number } | null } | { ok: false; error: string }>
      // 2026-11-09 — photo covers (src/main/ipod-photo-covers.ts)
      ipodPhotoGet?: (key: string) => Promise<{ ok: boolean; shown: 'kept' | 'bundled' | 'drawing'; url: string | null }>
      ipodPhotoSync?: () => Promise<{ ok: boolean }>
      onIpodPhotosChanged?: (callback: (keys: string[]) => void) => () => void
      ipodPhotoChoose?: (key: string) => Promise<{ ok: true; homemini: 'saved' | 'later' } | { ok: false; error?: string; cancelled?: boolean }>
      ipodPhotoDrawing?: (key: string) => Promise<{ ok: true; homemini: 'saved' | 'later' } | { ok: false; error: string }>
      // The blind check (2026-11-24; common/top1000-audit-doc.ts, main/top1000-audit-outbox.ts).
      top1000AuditNext?: () => Promise<{ ok: true; value: import('../common/top1000-audit-doc').AuditState & { waiting: number } } | { ok: false; error: string }>
      top1000AuditAnswer?: (input: { qid: string | number; choice: import('../common/top1000-audit-doc').AuditChoice }) => Promise<{ ok: true; value: { progress: import('../common/top1000-audit-doc').AuditProgress | null; waiting: number } } | { ok: false; error: string }>
      homeShelvesGet?: () => Promise<{ ok: boolean; state?: import('../common/home-shelves-doc').HomeShelvesState }>
      homeShelvesRefresh?: () => Promise<{ ok: boolean; state?: import('../common/home-shelves-doc').HomeShelvesState }>
      homeShelvesLocalPlays?: () => Promise<{ ok: boolean; plays?: Array<{ id: number | string; ts: number }> }>
      onHomeShelvesUpdated?: (callback: (state: import('../common/home-shelves-doc').HomeShelvesState) => void) => () => void
      // 2026-10-20 — the phone's and workmini's plays, display only; see src/common/plays-elsewhere.ts.
      recentlyHeardGet?: () => Promise<{ ok: boolean; heard: Record<string, number> }>
      recentlyHeardNote?: (id: number) => Promise<{ ok: boolean }>
      playsElsewhereGet?: () => Promise<{ ok: boolean; state?: import('../common/plays-elsewhere').PlaysElsewhereState }>
      onPlaysElsewhereUpdated?: (callback: (state: import('../common/plays-elsewhere').PlaysElsewhereState) => void) => () => void
      // 2026-10-20 — Listen More Weekly (homemini's weekly playlist); see src/main/listen-more-weekly-client.ts.
      listenMoreWeeklyGet?: () => Promise<{ ok: boolean; state?: import('../common/listen-more-weekly').ListenMoreWeeklyState }>
      listenMoreWeeklyRefresh?: () => Promise<{ ok: boolean; state?: import('../common/listen-more-weekly').ListenMoreWeeklyState }>
      onListenMoreWeeklyUpdated?: (callback: (state: import('../common/listen-more-weekly').ListenMoreWeeklyState) => void) => () => void
      // 2026-12-13 — JakeTunes Radio; see src/main/jaketunes-radio-client.ts.
      jtRadioStations?: () => Promise<import('../common/jaketunes-radio').RadioStationsResult>
      jtRadioStation?: (id: string) => Promise<import('../common/jaketunes-radio').RadioStationResult>
      jtRadioVoice?: (key: string) => Promise<Uint8Array | null>
    }
  }
}

// 4.4.28 — News item shape for Home view's News and Releases sections.
// Mirrors src/main/external.ts MusicNewsItem.
export interface MusicNewsItem {
  title: string
  link: string
  source: string
  pubDate: string
  imageUrl?: string
  isReleaseReview: boolean
  /** Release reviews only — enriched from the review page (artist + genre). */
  artist?: string
  genre?: string
}

// 4.4.34 — Upcoming-release shape from MusicBrainz.
export interface UpcomingRelease {
  title: string
  artist: string
  /** May be partial: "2026", "2026-09", "2026-09-15" */
  releaseDate: string
  mbid: string
  coverUrl: string
}
