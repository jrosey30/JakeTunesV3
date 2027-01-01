// ════════════════════════════════════════════════════════════════════════
//  sync-engine — the iPod sync pipeline, extracted from index.ts
//  (6.0 Phase 1 / renovation-roadmap P1C2, 2026-09-01).
//
//  MOVE-ONLY cut: function bodies are verbatim from index.ts except the
//  enumerated substitutions (MUSIC_DIR → host.getMusicDir(),
//  detectedIpodMount/Volume reads+writes → host.getMount()/setMount()).
//  Behavior changes do NOT ride along with structure moves — roadmap rule.
//
//  Mutable state shared with the main process arrives through
//  SyncEngineHost suppliers; the engine owns its own in-flight/cancel
//  state and exposes accessors for it.
// ════════════════════════════════════════════════════════════════════════

import { convertOptionsForProfile, describeProfile } from '../../common/ipod-audio-format.ts'
import { profileForSync, profileStorePath, profileStoreRefusal } from '../ipod-audio-profiles.ts'
import { ipodModelLook, readLastSync, readOnboardingRecords } from '../ipod-onboarding.ts'
import { readListenTest, writeListenTest } from '../ipod-listen-test-store.ts'
import { LISTEN_TEST_PENDING, listenTestState, listenTestSyncRefusal, pickListenTestSongs } from '../../common/ipod-listen-test.ts'
import { app } from 'electron'
import { spawn } from 'child_process'
import { pythonEnv } from '../python-env.ts'
import { createHash } from 'crypto'
import { copyFile, lstat, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { IS_MAC, IS_WINDOWS, PYTHON_CMD, PYTHON_INSTALL_HINT, TAG_PYTHON_CMD, findIpodMount, isIpodMount, remountVolume } from '../platform'
import { STATE_DIR } from '../state-dir'
import { writeJsonAtomic } from '../atomic-write'
import { safeIpcError } from '../safe-ipc-error'
import { normalize } from '../normalize'
import { refuseIpodSyncUnlessUserClick, type IpodSyncOpts } from '../ipod-sync-origin'
import { refuseUnlessOriginalIpod, resolveIpodState } from '../ipod-identity.ts'
import { ipodListsCachePath, readListsCache } from '../ipod-lists-gather.ts'
import type { IpodModel } from '../../common/ipod-covers.ts'
import type { SyncConvertOptions } from '../ipc/sync-ipc.ts'
import { bindActivityReplacements, runActivitySync } from '../ipod-activity-engine.ts'
import { ensureContiguousDb } from '../ipod-db-contiguity.ts'
import { artworkFamilyByUsb, clearLocalArtwork, coversFollowSongList, installArtworkOnIpod, prepareArtworkArgs, retireCoversIndex } from '../ipod-artwork.ts'
import { realIpodSetupSystem } from '../ipod-onboarding-system.ts'
import { resolveArtworkFile } from '../artwork-engine.ts'
import { orderForIpodCatalog, conformCatalogIdOrder } from '../ipod-catalog-order.ts'
import { finishSongList, readSongListHead, songListPreflightForSync, type FinishSongListForSync, type PreflightFile, type PreflightSongListForSync } from '../ipod-song-list-finish.ts'
import {
  ACTIVITY_WIPE_MAX_PASSES, activitySetProven, activityWipeEmptyStreak, activityWipeProvenEmpty,
  catalogBytesMatch, catalogOnCardProven, fileSizeForItunesDb, ipodFirmwareWillList,
  exceedsIpodPlayableCeiling, ipodPlayableDestPath, needsIpodAlacTranscode, sampleRateForItunesDb,
} from '../ipod-reconcile.ts'
import { confirmWriteOnCard, flushCardCaches, remountVerifyEntries, retireIpodFirmwareScratch } from '../ipod-sync-card.ts'
import { isAacConvertFailed, isAacEncoderMissing } from '../aac-mirror-recipe.ts'
import { keepCardCopyFor, keptCardCopy } from '../ipod-card-kept-copy.ts'
import { deleteLandedRecord } from '../ipod-landed-record.ts'
import { keepListedOnCard, readCardListing } from '../ipod-replace-waves.ts'
import { applyFileStamps, createFileStampCache, fileToStamp } from '../ipod-file-stamps.ts'
import { backupItunesDb, backupRefusal } from '../ipod-db-backup.ts'

/** userData folders for Brief 265 Part 3: the Mac-side iTunesDB backups and the remembered file stamps. */
const IPOD_DB_BACKUP_SUBDIR = 'ipod-db-backups'
const IPOD_FILE_STAMPS_FILE = 'ipod-file-stamps.json'
import { securePlaysBeforeSync } from '../ipod-plays-archive.ts'
import { uniqueTmpPath, type RoundTripHost } from './roundtrip.ts'
import { deviceKeyOf } from '../../common/ipod-device-playlists.ts'
import { applyDevicePlaylists, type ForSyncInput, type ForSyncResult } from '../ipod-device-playlists-run.ts'
import { promotePlannedPlaylists } from '../ipod-playlist-rule.ts'
import { namesForIpodDatabase, readIpodNameTranslations } from '../ipod-hebrew-names.ts'
import type { IpodDeviceMarker } from '../../common/ipod-identity.ts'
import { recordSerials, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { CLASSIC_ON_TRIAL, type IpodCapabilities, type IpodHardware } from '../../common/ipod-capabilities.ts'
import { IPOD_CHANGED_LINE, IPOD_GONE_LINE, IPOD_SWAPPED_LINE, IPOD_UNSURE_LINE, bindIpod, boundIpodRefusal, type BoundIpod } from '../ipod-sync-binding.ts'
import {
  tsaActivityOk, tsaAllClear, tsaBoardPassenger, tsaDestCollisions,
  tsaNormalizeColonPath, tsaRelFromColon, tsaScreen, tsaSealFromScreen,
  type TsaPassenger, type TsaScreen,
} from '../ipod-sync-tsa.ts'
import { classifyActivitySyncTracks, formatHomeminiPullRefuse, formatSyncSetFileRefuse } from '../activity-boardable.ts'
import { toSongId } from '../../common/song-id.ts'
import {
  diskWriteWouldBreachFloor,
  formatFreeSpaceRefuse,
  type StageTrackResult,
} from '../ipod-sync-materialize.ts'

// Contract of the silent post-sync verifier (implementation stays in the
// main process; these shapes moved here with its only caller).
export interface VerifyTrackInput {
  id: number
  path: string
  duration: number
  audioFingerprint?: string
  // Current flag, so a track that is fine again can have it RETRACTED.
  audioMissing?: boolean
}
export interface VerifyTrackUpdate {
  id: number
  audioFingerprint?: string
  path?: string
  audioMissing?: boolean
}

export interface SyncEngineHost {
  /** The ID number of the one Classic being tried (ipod-classic-trial.ts), or null. Absent = no trial. */
  classicTrial?: () => Promise<string | null>
  LOSSLESS_EXTS: Set<string>
  LOSSLESS_CODECS: Set<string>
  codecByAbsPath: Map<string, string>
  getMusicDir: () => string
  getMount: () => string | null
  /** Sets the detected mount AND derives the volume name — the exact
   *  two-write pattern every extracted call site used. */
  setMount: (m: string | null) => void
  buildAacMirror: (srcPath: string, targetKbps: number, codec?: 'aac' | 'mp3') => Promise<string | null>
  buildIpodSafeAlacMirror: (srcPath: string) => Promise<string | null>
  candidateMusicMounts: () => Promise<string[]>
  cleanOrphansOnMusicRoot: (musicRoot: string, tracks: Array<{ path?: string }>, protectMtimeAfterMs?: number) => Promise<{ deleted: number; bytesFreed: number; protected: number }>
  computeAudioFingerprint: (absPath: string, durationMs: number) => Promise<string | null>
  getConcertOwnedTrackIds: () => Promise<Set<number>>
  /** #47 fill-to-N: the library the activity engine pulls replacements from. */
  getLibraryTracks: () => Promise<{ tracks?: Array<Record<string, unknown>> }>
  isStreamedTrackFile: (absPath: string) => Promise<boolean>
  /** Range probe. A 404 is known before any copy. No bytes are written. */
  probeHomeminiTrack: (trackId: number | string) => Promise<{ ok: boolean; error?: string; bytes?: number }>
  /** One song into a temp file for the iPod copy. Never replaces the library symlink. */
  stageLibraryTrack: (colonPath: string, trackId: number | string) => Promise<StageTrackResult>
  freeBytes: () => Promise<number>
  readIpodDatabase: () => Promise<{ tracks: Array<Record<string, unknown>>; playlists: Array<{ name: string; trackIds: number[] }> }>
  resolveTrackAbsPath: (colonPath: string, mounts: string[]) => Promise<string | null>
  scheduleDbRebuild: (deletedPaths: string[]) => void
  sendToRenderer: (channel: string, ...args: unknown[]) => void
  verifyAndHealTracks: (inputs: VerifyTrackInput[], mounts: string[]) => Promise<VerifyTrackUpdate[]>
  walkAudioFilesUnder: (root: string) => Promise<string[]>
  /** The plays round trip, pointed at one iPod's state dir (the pre-sync gate uses it). */
  roundTripHost: (stateDir: string, ipod?: IpodDeviceMarker | null) => RoundTripHost
  /**
   * The playlists this iPod carries (2026-11-13, common/ipod-device-playlists.ts):
   * the defaults (the Original's Top 1000 among them), On-The-Go, then what is
   * assigned to it. The library's general playlists are left off. Throws to stop the sync.
   */
  devicePlaylists: (input: ForSyncInput) => Promise<ForSyncResult>
  /** Tests only: the drive-id and USB lookups (a temp folder has neither). Production leaves it unset. */
  deviceProbe?: { driveId: (mount: string) => Promise<string | null>; usb: (mount: string) => Promise<IpodUsbFacts | null> }
}

/** Tests only: stand-ins a simulated sync can't do without. Production passes nothing. */
export interface SyncEngineTesting {
  /** In place of the real finishing step (ipod-song-list-finish.ts). */
  finishSongList?: typeof finishSongList
  /**
   * In place of the model check's look at the iPod (ipodModelLook). A test hands back the real
   * look with its refusal taken out, to see what the later checks do with a kind the model
   * check stops.
   */
  modelLook?: typeof ipodModelLook
  /**
   * In place of the capability table's row for the kind the sync was let through as: a row that
   * says the song-list signature is written (no kind in the shipped table says so). Given to
   * the preflight and to the finishing step alike.
   */
  capabilitiesFor?: (kind: IpodHardware) => IpodCapabilities | undefined
  /** In place of the app's own cover lookup (artwork-engine.ts resolveArtworkFile). */
  resolveArtworkFile?: typeof resolveArtworkFile
}

export function createSyncEngine(host: SyncEngineHost, testing: SyncEngineTesting = {}) {
  const {
    LOSSLESS_EXTS, LOSSLESS_CODECS, codecByAbsPath,
    buildAacMirror, buildIpodSafeAlacMirror, candidateMusicMounts, cleanOrphansOnMusicRoot,
    computeAudioFingerprint, getConcertOwnedTrackIds, getLibraryTracks, isStreamedTrackFile,
    probeHomeminiTrack, stageLibraryTrack, freeBytes, readIpodDatabase, resolveTrackAbsPath, scheduleDbRebuild,
    sendToRenderer, verifyAndHealTracks, walkAudioFilesUnder,
  } = host

  async function handleSyncIpodFromDevice(existingIds: number[]): Promise<unknown> {
    try {
      // Importing songs off any iPod but the original would pull another
      // iPod's catalog into the library (2026-10-23, multi-iPod step 1).
      const fromMount = host.getMount() || await findIpodMount()
      const notOriginal = fromMount ? await refuseUnlessOriginalIpod(fromMount, STATE_DIR) : null
      if (notOriginal) return { ok: false, error: notOriginal, tracks: [], playlists: [] }
      const ipodData = await readIpodDatabase()
      const knownIds = new Set(existingIds)
      const newTracks = ipodData.tracks.filter(t => !knownIds.has(t.id as number))
      // Backfill audioFingerprint for the incoming tracks so the
      // post-sync verifier on subsequent flows has something to compare
      // against. Only computes for files that exist; missing files are
      // left alone (the verifier will flag them on next sync if the user
      // actually wants those tracks).
      const LOCAL_MOUNT = host.getMusicDir().replace(/[/\\]iPod_Control[/\\]Music$/, '')
      const mounts = [host.getMount(), LOCAL_MOUNT].filter((m): m is string => !!m)
      for (const t of newTracks) {
        if (typeof t.audioFingerprint === 'string' && t.audioFingerprint) continue
        const colon = String(t.path || '')
        if (!colon) continue
        const abs = await resolveTrackAbsPath(colon, mounts)
        if (!abs) continue
        const fp = await computeAudioFingerprint(abs, Number(t.duration || 0))
        if (fp) t.audioFingerprint = fp
      }
      return { ok: true, newTracks, playlists: ipodData.playlists, totalIpod: ipodData.tracks.length }
    } catch (err) {
      return { ok: false, error: safeIpcError(err, 'io-failed'), newTracks: [], playlists: [], totalIpod: 0 }
    }
  }


  // ── Sync library TO iPod ──
  //
  // Content-safety invariant: this handler will REFUSE to commit the
  // iTunesDB if any library entry's path points at audio whose embedded
  // tags disagree with what the library claims the track is.
  //
  // That used to happen when filename-only smart-matching linked a
  // library entry to the wrong file (e.g. a Beatles entry ended up
  // playing Pink Floyd because both files had the same basename
  // "imported_3713.m4a"). The smart-match step in this handler now
  // tag-verifies, AND the preflight below verifies every remaining
  // track's existing path too, so even a library.json that got
  // corrupted by some OTHER flow can't write incorrect paths into the
  // iPod database.
  // Module-level lock so a second sync-to-ipod invocation can't fire
  // while one is already in flight. Without this, two paths can race:
  // (1) the user clicks Sync, (2) the auto-sync-on-mount listener in
  // App.tsx fires when the iPod momentarily ejects/remounts during the
  // running sync. The race manifests as the preflight progress
  // counter running up to ~1600/4530 then jumping back to 0/4530, plus
  // random write failures from two writers stomping the same iTunesDB.
  // 4.5: also tracks WHEN the sync started so a hung sync auto-clears
  // after SYNC_HANG_TIMEOUT_MS (2 hours). Pre-fix, a sync that hung
  // (network volume gone, disk full, panic) left the flag permanently
  // set; every subsequent Sync click failed with "A sync is already in
  // progress" until the app was relaunched. The watchdog still exists
  // as a last resort — but 5 minutes was too short for a 500-song
  // activity sync and released the lock while the first writer was live.
  let syncInFlight = false
  let syncStartedAt = 0
  // 2 hours, not 5 minutes. A 500-song activity sync (copy + convert + two
  // cold remounts) routinely runs past 5 minutes. The old watchdog released
  // the lock mid-copy, auto-repair started a second writer, and the Mini
  // indexed a random subset (33 / 111 / 340…). Cancel is the user abort.
  const SYNC_HANG_TIMEOUT_MS = 2 * 60 * 60 * 1000
  // 4.5.0-109: cancellation flag. Set by the cancel-sync IPC handler;
  // checked by the copy loop between each file. The renderer's Cancel
  // button calls cancel-sync, which flips this on; runSyncToIpod bails
  // out at the next file-copy boundary and returns ok:false, cancelled:true.
  // Reset to false at the top of every new runSyncToIpod call.
  const deviceProbe = host.deviceProbe ?? { driveId: realIpodSetupSystem.driveId, usb: realIpodSetupSystem.usb }
  let syncCancelRequested = false
  /** This sync put an iPod's playlist plan on disk (ipod-playlists-planned.json). */
  let playlistsPlanned = false



  async function handleSyncToIpod(tracks: Array<Record<string, unknown>>, playlists: Array<Record<string, unknown>>, convertOptions?: SyncConvertOptions, syncOpts?: IpodSyncOpts): Promise<unknown> {
    // Same guard as save-library: this one writes to the iPod.
    // Full live concerts NEVER sync to the main iPod (Jake keeps a separate iPod
    // for full concerts). Drop the merged concert track AND any of its constituent
    // songs not individually reimported (promoted). A promoted song is a normal
    // library track again and syncs as usual. Enforced main-side so the rule can't
    // be bypassed. ⚠️ mirrors libraryHiddenTrackIds in src/renderer/liveSets.ts.
    // (Shared with the workout-sync picker — getConcertOwnedTrackIds — so the
    // Music Man can't PICK what the sync would drop.)
    try {
      const concertOwned = await getConcertOwnedTrackIds()
      if (concertOwned.size) {
        const before = tracks.length
        tracks = tracks.filter((t) => !concertOwned.has(Number(t.id)))
        if (tracks.length !== before) console.log(`sync-to-ipod: kept ${before - tracks.length} full-concert track(s) OFF the iPod`)
      }
    } catch { /* no live sets → nothing to exclude */ }
    const refused = refuseIpodSyncUnlessUserClick(syncOpts)
    if (refused) {
      console.error(`sync-to-ipod: REFUSED — ${refused.error}`)
      return refused
    }
    if (syncInFlight) {
      const ageMs = Date.now() - syncStartedAt
      if (ageMs > SYNC_HANG_TIMEOUT_MS) {
        console.warn(`[sync] previous syncInFlight has been pending for ${Math.round(ageMs/1000)}s — assuming hung, releasing the lock`)
        syncInFlight = false
      } else {
        // 4.5.0-109: iTunes behavior — clicking Sync while a sync is
        // already running silently no-ops instead of throwing an error
        // toast. The existing sync continues; the user's intent ("I want
        // it to be syncing") is already satisfied. Pre-fix this returned
        // ok:false with an error string, which the renderer surfaced as
        // a "Sync failed" notice — confusing, since nothing actually
        // failed. The renderer's syncing state is already true, so a
        // benign ok:true with a flag is sufficient.
        console.log(`[sync] click suppressed — already running (${Math.round(ageMs/1000)}s in)`)
        return { ok: true, alreadyRunning: true, copied: 0, copyErrors: 0 }
      }
    }
    syncInFlight = true
    syncStartedAt = Date.now()
    // Do not stamp the copy journal until a writer actually mutates the
    // card. A preflight refuse used to leave phase:copy on disk, and the
    // LCD / iPod page kept showing a failed sync that never wrote a byte.
    try {
      playlistsPlanned = false
      const result = await runSyncToIpod(tracks, playlists, convertOptions, syncOpts)
      if ((result as { ok?: boolean })?.ok) {
        await writeSyncJournal(null)
        // The sync verified and sealed: the playlists it planned are now what the iPod
        // holds. A refused, failed or cancelled sync never gets here, so the record a
        // later sync falls back on only ever describes a sync that finished.
        if (playlistsPlanned) await promotePlannedPlaylists(syncStateDir)
      } else {
        const err = String((result as { error?: string }).error || 'Sync failed')
        sendToRenderer('sync-progress', {
          phase: 'error', current: 0, total: 0, title: err,
        })
      }
      return result
    } finally {
      syncInFlight = false
      syncStartedAt = 0
    }
  }

  interface SyncReport {
    syncedAt: string
    target: number
    landed: number
    shortfall: number
    verifyPasses: number
    copied: number
    copyErrors: number
    failed: Array<{ id: number; title: string; artist: string; path: string }>
  }
  /**
   * A durable record of what a sync LOST.
   *
   * The journal next door answers "did the last sync finish"; this answers "what
   * did it drop, and was it the same songs as last time". Keeps the previous
   * report alongside the current one, because the whole diagnostic value is in
   * the comparison: identical failures point at those files, a different set
   * every run points at the card dropping writes.
   */
  /** ONE SYNC STATE PER iPOD (step 2b, 2026-10-27): every file below lives in the plugged-in
   *  iPod's state dir — the root for the Original, ipod-pools/<id>/ for any other — set at the
   *  top of each sync from its identity (resolveIpodState). Syncs never overlap (isSyncInFlight),
   *  so one slot is enough. */
  let syncStateDir = STATE_DIR
  const IPOD_SYNC_REPORT_FILE = () => join(syncStateDir, 'last-sync-report.json')
  const IPOD_SYNC_REPORT_PREV = () => join(syncStateDir, 'prev-sync-report.json')
  async function writeSyncReport(r: SyncReport): Promise<void> {
    try {
      await copyFile(IPOD_SYNC_REPORT_FILE(), IPOD_SYNC_REPORT_PREV()).catch(() => {})
      await writeJsonAtomic(IPOD_SYNC_REPORT_FILE(), r)
      if (r.shortfall > 0) {
        console.warn(`sync-to-ipod: SHORT — ${r.shortfall} of ${r.target} never committed. Report: ${IPOD_SYNC_REPORT_FILE()}`)
      }
    } catch { /* diagnostics must never break a sync */ }
  }

  // confirmWriteOnCard / remountVerifyEntries / retireIpodFirmwareScratch live
  // in ipod-sync-card.ts (shared by activity rebuild and full-library sync).
  // Every retire keeps a copy in THIS iPod's state dir first (2026-10-28).
  // Never on another iPod than the one the sync checked (`differentIpodNow`, set per sync).
  let differentIpodNow: (mount: string, quick?: boolean) => Promise<string | null> = async () => null
  const retireScratch = async (m: string, why: string): Promise<number> =>
    (await differentIpodNow(m)) ? 0 : retireIpodFirmwareScratch(m, { stateDir: syncStateDir, reason: `sync: ${why}` })

  const IPOD_SYNC_JOURNAL_FILE = () => join(syncStateDir, 'ipod-sync-journal.json')
  const IPOD_TSA_SEAL_FILE = () => join(syncStateDir, 'ipod-activity-tsa-seal.json')

  async function clearTsaSeal(): Promise<void> {
    try { await unlink(IPOD_TSA_SEAL_FILE()) } catch { /* no prior seal */ }
  }

  async function writeTsaSealFile(seal: { version: 1; sealedAt: string; target: number; passengers: unknown[] }): Promise<void> {
    const path = IPOD_TSA_SEAL_FILE()
    const tmp = uniqueTmpPath(path)
    await writeFile(tmp, JSON.stringify(seal, null, 2), 'utf-8')
    await rename(tmp, path)
  }

  async function writeLastSyncManifest(payload: Record<string, unknown>): Promise<void> {
    const manifestPath = join(syncStateDir, 'last-sync-manifest.json')
    const tmp = uniqueTmpPath(manifestPath)
    await writeFile(tmp, JSON.stringify(payload, null, 1), 'utf-8')
    await rename(tmp, manifestPath)
  }

  async function writeSyncJournal(phase: string | null): Promise<void> {
    try {
      if (phase === null) {
        await unlink(IPOD_SYNC_JOURNAL_FILE()).catch(() => {})
      } else {
        await writeFile(IPOD_SYNC_JOURNAL_FILE(), JSON.stringify({ phase, at: new Date().toISOString() }), 'utf-8')
      }
    } catch { /* best effort — never block a sync on the journal */ }
  }
  // Journal stays on disk for diagnostics. Do not replay it as a Notice
  // on every launch — that banner told Jake to "repair" by syncing, which
  // is how Songs went to 486, and it was still there the next morning.

  /**
   * How big each song the full-library sync means to put on is, for the song-list preflight:
   * the larger of the file on this Mac and the size its library row states (a song that is not
   * on this Mac has only the row). The sync converts some songs as it copies them, and those
   * copies are not made yet, so this is the master's size. Reads only, and only this Mac.
   */
  async function fullSyncFileSizes(tracks: Array<Record<string, unknown>>): Promise<PreflightFile[]> {
    const localMount = host.getMusicDir().replace(/[/\\]iPod_Control[/\\]Music$/, '')
    const sep = IS_WINDOWS ? '\\' : '/'
    const out: PreflightFile[] = []
    for (const t of tracks) {
      const colon = String(t.path || '')
      const onMac = colon ? (await stat(join(localMount, colon.replace(/:/g, sep))).catch(() => null))?.size ?? 0 : 0
      const stated = Number(t.fileSize)
      out.push({ id: Number(t.id), bytes: Math.max(onMac, Number.isFinite(stated) ? stated : 0) })
    }
    return out
  }

  async function runSyncToIpod(tracks: Array<Record<string, unknown>>, playlists: Array<Record<string, unknown>>, convertOptions?: SyncConvertOptions, syncOpts?: IpodSyncOpts): Promise<unknown> {
    const refused = refuseIpodSyncUnlessUserClick(syncOpts)
    if (refused) {
      console.error(`sync-to-ipod: REFUSED — ${refused.error}`)
      return refused
    }
    // Which iPod, and where its sync state lives (step 2b, 2026-10-27): the Original keeps
    // the root files; a known second iPod (the red Mini) syncs with its own manifest, seal,
    // journal, reports and ledger under ipod-pools/<id>/; an unknown card is refused.
    const gateMount = host.getMount() || await findIpodMount()
    syncStateDir = STATE_DIR
    // Every iPod but the Original takes exactly its own list (2026-11-07):
    // the activity engine must never fill it from the library.
    let listOnlyIpod = false
    // The iPod's own name, written as the catalog's master title (what the iPod calls itself).
    let ipodName: string | undefined
    // The model homemini's list names for this iPod (Brief 260 follow-up): paces an old
    // hard-drive iPod whose SysInfo can't say what it is. This Mac's copy of the lists only.
    let ipodModel: IpodModel | undefined
    // Set when this sync is the five-song test (above): recorded once it is sealed.
    let listenTest: { codec: 'aac' | 'mp3'; kbps: number | null; ids: number[] } | null = null
    // The physical iPod the checks below look at (ipod-sync-binding.ts). Everything that writes
    // asks `notTheCheckedIpod` first, and never looks for "the iPod" again.
    let bound: BoundIpod | null = null
    // What this kind of iPod asks of its song list (Brief 270 D, ipod-song-list-finish.ts): set
    // by the model check below, for the iPod it looked at. Both syncs call it on the list the
    // writer built on this Mac, before that list goes on the iPod.
    let finishThisSongList: FinishSongListForSync | null = null
    // The same questions, asked before this sync touches the iPod (slice 3, songListPreflight):
    // a refusal the finishing step would give is given while nothing has been changed.
    let preflightThisSongList: PreflightSongListForSync | null = null
    // An iPod Classic's cover family comes from its USB id alone, never from an answer its list
    // remembers from another iPod (Brief 270): set once the model is known.
    let classicThisSync = false
    const notTheCheckedIpod = (mount: string | null, quick = false): Promise<string | null> =>
      bound ? boundIpodRefusal(bound, mount, deviceProbe, quick) : Promise.resolve(IPOD_GONE_LINE)
    // Once the sync is writing: is ANOTHER iPod at this path now? Asked before every song and
    // every step that changes the iPod. An iPod that is simply gone is not this question: the
    // write fails and the drop handling takes over, as before.
    differentIpodNow = async (mount, quick = true) => {
      if (!bound) return null
      const no = await boundIpodRefusal(bound, mount, deviceProbe, quick)
      if (no === IPOD_SWAPPED_LINE) return IPOD_CHANGED_LINE
      if (no === IPOD_UNSURE_LINE) return IPOD_UNSURE_LINE
      // No iPod at the path, but the path is there: another drive took its place. (A path that
      // is gone is a drop.) Nothing is written into it: mkdir would make an iPod's folders there.
      if (no === IPOD_GONE_LINE && await stat(mount).then((st) => st.isDirectory(), () => false)) return IPOD_CHANGED_LINE
      return null
    }
    if (gateMount) {
      const ipod = await resolveIpodState(gateMount, STATE_DIR, { forSync: true })
      if (ipod.refusal) {
        console.error(`sync-to-ipod: REFUSED — ${ipod.refusal}`)
        return { ok: false, copied: 0, error: ipod.refusal }
      }
      const binding = await bindIpod(gateMount, deviceProbe)
      if (!binding.ok) {
        console.error(`sync-to-ipod: REFUSED — ${binding.refusal}`)
        return { ok: false, copied: 0, error: binding.refusal }
      }
      bound = binding.bound
      syncStateDir = ipod.stateDir
      listOnlyIpod = !!(ipod.device && !ipod.device.primary)
      ipodName = ipod.device?.name
      if (ipod.device) {
        const lists = await readListsCache(ipodListsCachePath(STATE_DIR))
        ipodModel = lists?.find((l) => l.id === ipod.device!.id)?.model
      }
      if (ipod.device && !ipod.device.primary) console.log(`sync-to-ipod: ${ipod.device.name} — its own sync state lives in ${ipod.stateDir}`)
      // Each iPod's own format (Brief 265 Part 2): its stored profile, keyed by the ID file on
      // the iPod, else Jake's seed (Gen 1 MP3 320, IndieSleaze AAC 256, Y2KPod / punkPod / the
      // Original ALAC), else the Device page's convert setting (common/ipod-audio-format.ts).
      // Keyed by the physical iPod: its serial from the set-up record when it has one.
      const setupRecord = ipod.device
        ? (await readOnboardingRecords(STATE_DIR)).find((r) => r.listId === ipod.device!.id && !r.released) ?? null
        : null
      // The checks above may have known this iPod by its drive because no serial could be read.
      // A serial read since, here or at any later step, has to be the one on record.
      const held = setupRecord && ipod.device && !ipod.device.primary ? recordSerials(setupRecord).usb : null
      if (held && bound.usbSerial && bound.usbSerial !== held) {
        console.error(`sync-to-ipod: REFUSED — ${IPOD_SWAPPED_LINE}`)
        return { ok: false, copied: 0, error: IPOD_SWAPPED_LINE }
      }
      if (held && !bound.usbSerial && bound.driveId) bound = { ...bound, usbSerial: held }
      // The model, looked at again now (Brief 270): never a Classic or a kind never synced.
      // Read each sync; a reader that is absent or fails is "no trial".
      const classicTrial = (await Promise.resolve().then(() => host.classicTrial?.()).catch(() => null)) ?? null
      const model = await (testing.modelLook ?? ipodModelLook)(gateMount, setupRecord, ipod.device?.name ?? 'This iPod', deviceProbe.usb, classicTrial, deviceProbe.driveId)
      const wrongModel = model.refusal
      if (wrongModel) {
        console.error(`sync-to-ipod: REFUSED — ${wrongModel}`)
        return { ok: false, copied: 0, error: wrongModel }
      }
      // The kind this sync was let through as, and what the iPod said: kept for its song list.
      // The one Classic being tried: its row says the signature is written (ipod-classic-trial.ts).
      const testRow = testing.capabilitiesFor?.(model.hardware) ?? (model.classicOnTrial === true ? CLASSIC_ON_TRIAL : undefined)
      if (model.classicOnTrial === true) console.log(`sync-to-ipod: ${ipod.device?.name ?? 'this iPod'} is the iPod Classic being tried: its song list will be signed`)
      const songListIpod = {
        kind: model.hardware, facts: { sysInfo: model.sysInfo, usb: model.usb },
        boundUsbSerial: bound?.usbSerial ?? null,
        fullSync: syncOpts?.origin !== 'activity-click',
        ...(testRow ? { capabilities: testRow } : {}),
        // Asked only of an iPod nothing names (ipod-song-list-finish.ts unnamedIpodRefusal).
        unnamed: {
          syncedBefore: model.syncedBefore === true || (await readLastSync(ipod.stateDir))?.finished === true,
          listOnIpod: () => readSongListHead(join(gateMount, 'iPod_Control', 'iTunes', 'iTunesDB')),
        },
      }
      finishThisSongList = (path, songCount) => (testing.finishSongList ?? finishSongList)({
        path, songCount, ...songListIpod,
        python: PYTHON_CMD ?? 'python3',
        signerScript: join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'core/ipod_hash58.py'),
      })
      preflightThisSongList = songListPreflightForSync(songListIpod)
      classicThisSync = model.hardware === 'classic'
      const resolved = await profileForSync(profileStorePath(STATE_DIR),
        { serial: setupRecord?.serial ?? null, deviceId: ipod.device?.id, primary: !!ipod.device?.primary })
      if (!resolved.ok) {
        const msg = profileStoreRefusal(resolved.reason)
        console.error(`sync-to-ipod: REFUSED — ${msg}`)
        return { ok: false, copied: 0, error: msg }
      }
      const audioProfile = resolved.profile
      const ownFormat = convertOptionsForProfile(audioProfile, convertOptions)
      // Only the one-button Sync knows how to put MP3s on Gen 1 (names, codec, songs that
      // can't be converted left off). The whole-library sync doesn't, and a whole library
      // wouldn't fit on it anyway (review of PR #471).
      if (ownFormat?.codec === 'mp3' && syncOpts?.origin !== 'activity-click') {
        const msg = `${ipod.device?.name ?? 'This iPod'} is set to get MP3 files. Use Sync to fill it.`
        console.error(`sync-to-ipod: REFUSED — ${msg}`)
        return { ok: false, copied: 0, error: msg }
      }
      if (ownFormat !== convertOptions) {
        console.log(`sync-to-ipod: ${ipod.device?.name} gets ${describeProfile(audioProfile)}`)
        convertOptions = ownFormat
      }
      // Five songs first (2026-12-04, common/ipod-listen-test.ts): an iPod whose songs are
      // converted, in a format nobody has heard on it yet, gets five test songs from its list,
      // and the rest wait for Jake's ears (the nano squeaked on 206 songs before one was heard).
      // Before anything is read from or written to the card.
      if (ipod.device && !ipod.device.primary && listOnlyIpod && syncOpts?.origin === 'activity-click') {
        const test = listenTestState({
          profile: audioProfile, primary: false,
          last: await readLastSync(syncStateDir), test: await readListenTest(syncStateDir),
        })
        const no = listenTestSyncRefusal(test, ipod.device.name)
        if (no) {
          console.error(`sync-to-ipod: REFUSED — ${no}`)
          return { ok: false, copied: 0, error: no }
        }
        if (test.kind === 'before' && audioProfile && audioProfile.codec !== 'alac') {
          tracks = pickListenTestSongs(tracks)
          listenTest = { codec: audioProfile.codec, kbps: audioProfile.kbps ?? null, ids: tracks.map((t) => Number(t.id)) }
          console.log(`sync-to-ipod: ${ipod.device.name} — ${test.format} hasn't been heard on it yet: ${tracks.length} test songs first (ids ${listenTest.ids.join(', ')})`)
        }
      }
      // ── WOULD THE SONG LIST BE REFUSED AT THE END? (Brief 270 D, slice 3) ──
      // What the finishing step asks, asked here: the kind is known, the iPod is bound, and
      // `tracks` is the set this sync means to put on. Nothing on the iPod has been written,
      // and none of this sync's own records on this Mac either (its record of converted songs,
      // the copy of the iPod's plays, the playlist plan, the manifest, the journal), so a
      // refusal leaves the iPod and what this Mac knows of it as they were. Nothing for every
      // kind that syncs today and is named: the preflight answers before it looks at the count,
      // and the sizes below are never gathered. An iPod nothing names is asked one thing first:
      // has JakeTunes finished a sync on it, and is the list on it unsigned (unnamedIpodRefusal).
      // Activity Sync's files are sized in its own engine, once it knows the copies it would
      // put on (ipod-activity-engine.ts, beside its does-the-set-fit check).
      {
        const fullSync = syncOpts?.origin !== 'activity-click'
        const pre = await preflightThisSongList({ songCount: tracks.length, files: fullSync ? () => fullSyncFileSizes(tracks) : undefined })
        if (!pre.ok) {
          console.error(`sync-to-ipod: REFUSED — ${pre.error} (${pre.why}: ${pre.detail})`)
          return { ok: false, copied: 0, error: pre.error }
        }
      }
      // Plays first (2026-10-28): keep a copy of Play Counts/OTG + the pre-sync
      // catalog and manifest, bring the plays home, and confirm they are
      // recorded — BEFORE either engine below wipes or rewrites the card.
      // The full-library sync doesn't read the landed record (Brief 265 Part 5), so it can't
      // keep it true either: it goes before this sync touches the card. The activity engine
      // reads it and drops it itself, before its own first write.
      if (syncOpts?.origin !== 'activity-click') {
        const dropped = await deleteLandedRecord(syncStateDir)
        if (!dropped.ok) {
          const msg = `Couldn’t clear this iPod’s record of converted songs on this Mac (${dropped.error}). Nothing on the iPod was changed.`
          console.error(`sync-to-ipod: REFUSED — ${msg}`)
          return { ok: false, copied: 0, error: msg }
        }
      }
      {
        const swapped = await notTheCheckedIpod(gateMount)
        if (swapped) {
          console.error(`sync-to-ipod: REFUSED — ${swapped}`)
          return { ok: false, copied: 0, error: swapped }
        }
      }
      const plays = await securePlaysBeforeSync(gateMount, host.roundTripHost(syncStateDir, ipod.device),
        syncOpts?.origin === 'activity-click' ? 'Activity Sync' : 'library sync')
      if (!plays.ok) return { ok: false, copied: 0, error: plays.error }
      // This iPod's playlists (Jake, 2026-11-13; every iPod, no switch, 2026-11-14:
      // "The playlists only can be specific to its iPod!!! Plus the defaults!!").
      // After the plays gate, so an On-The-Go list made since the last sync is
      // already saved and goes back on as a normal playlist. Before anything is
      // written: a failure here leaves the card exactly as it was. EVERY sync that
      // writes the database goes through it, so the library's playlists never
      // reach an iPod, and the ones an earlier sync wrote come off with the rewrite.
      const own = await applyDevicePlaylists({
        device: ipod.device, passed: playlists, tracks,
        stateDir: syncStateDir, deviceKey: deviceKeyOf(ipod.device), forSync: host.devicePlaylists,
      })
      if (!own.ok) {
        console.error(`sync-to-ipod: REFUSED — ${own.error}`)
        return { ok: false, copied: 0, error: own.error }
      }
      playlists = own.playlists
      playlistsPlanned = true
    } else {
      // No iPod to identify means no playlists worked out for it: nothing is written.
      const error = 'No verified iPod mount detected'
      console.error(`sync-to-ipod: REFUSED — ${error}`)
      return { ok: false, copied: 0, error }
    }
    syncCancelRequested = false
    if (syncOpts?.origin === 'activity-click') {
      if (listenTest) {
        // Written BEFORE the card is touched, as pending: a record that can't be saved stops the
        // sync, so the whole list can never go on because the test went unrecorded.
        try {
          await writeListenTest(syncStateDir, { syncedAt: `${LISTEN_TEST_PENDING}${new Date().toISOString()}`, ids: listenTest.ids, codec: listenTest.codec, kbps: listenTest.kbps, answer: null })
        } catch (err) {
          const msg = `Couldn’t note the test songs on this Mac (${err instanceof Error ? err.message : String(err)}). Nothing on the iPod was changed.`
          console.error(`sync-to-ipod: REFUSED — ${msg}`)
          return { ok: false, copied: 0, error: msg }
        }
      }
      const result = await runActivitySync({
        pythonCmd: PYTHON_CMD ?? 'python3',
        pythonHint: PYTHON_INSTALL_HINT,
        coreScript: (rel) => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), rel),
        tempDir: app.getPath('temp'),
        stateDir: syncStateDir,
        dbBackupRoot: join(app.getPath('userData'), IPOD_DB_BACKUP_SUBDIR),
        convertCacheDir: join(app.getPath('userData'), 'sync-convert-cache'),
        stampCacheFile: join(app.getPath('userData'), IPOD_FILE_STAMPS_FILE),
        pid: process.pid,
        musicDir: host.getMusicDir(),
        pathSep: IS_WINDOWS ? '\\' : '/',
        isMac: IS_MAC,
        sendProgress: (p) => { sendToRenderer('sync-progress', p) },
        isCancelled: () => syncCancelRequested,
        isStreamedTrackFile,
        buildAacMirror,
        buildIpodSafeAlacMirror,
        readIpodDatabase,
        ipodNameTranslations: () => readIpodNameTranslations(STATE_DIR),
        writeJournal: writeSyncJournal,
        writeManifest: writeLastSyncManifest,
        writeSeal: writeTsaSealFile,
        clearSeal: clearTsaSeal,
        writeReport: writeSyncReport,
        // The checked iPod's own path, never "whatever iPod is there now".
        getDetectedMount: () => bound?.mount ?? null,
        setDetectedMount: (m) => { host.setMount(m) },
        checkedIpodRefusal: notTheCheckedIpod,
        differentIpodNow: (m, quick) => differentIpodNow(m, quick),
        probeHomeminiTrack: (trackId) => probeHomeminiTrack(trackId),
        stageTrack: (colonPath, trackId) => stageLibraryTrack(colonPath, trackId),
        freeBytes,
        // #47 (fill-to-N): next eligible library songs when a boarded one cannot copy.
        // A list-only iPod gets no library loader at all — its set is its list.
        loadReplacementTracks: listOnlyIpod ? undefined : bindActivityReplacements(getLibraryTracks, getConcertOwnedTrackIds),
        resolveArtworkFile: testing.resolveArtworkFile ?? resolveArtworkFile,
        artworkUsbDecides: classicThisSync,
        artworkFamilyByUsb: () => { const m = host.getMount(); return m ? artworkFamilyByUsb(m, deviceProbe.usb) : Promise.resolve(null) },
        finishSongList: finishThisSongList ?? undefined,
        preflightSongList: preflightThisSongList ?? undefined,
      }, { tracks, playlists, convertOptions, listOnly: listOnlyIpod, ipodName, ipodModel })
      if (listenTest && result.ok) {
        // The test is the sync whose manifest is sealed now; its syncedAt ties the two together.
        const last = await readLastSync(syncStateDir)
        if (last?.sealed && last.at) {
          // Tied to its sealed sync. If this write fails the pending record stands, and a pending
          // record already counts as the test (common/ipod-listen-test.ts).
          await writeListenTest(syncStateDir, { syncedAt: last.at, ids: listenTest.ids, codec: listenTest.codec, kbps: listenTest.kbps, answer: null })
            .catch((err) => console.warn(`sync-to-ipod: couldn’t tie the test songs to their sync (${err instanceof Error ? err.message : err}); the pending record stands`))
          // The set-up strip looks again: it now asks how the test songs sound.
          sendToRenderer('ipod-device-changed', null)
          return { ...result, listenTest: { songs: last.songs } }
        }
      }
      // Any other sealed sync of a list iPod: the set-up strip looks again too, so it moves on
      // from "Press Sync" to the checklist (Gen 1, 2026-12-04: it stayed on "put the rest on").
      if (result.ok && listOnlyIpod) sendToRenderer('ipod-device-changed', null)
      return result
    }
    if (syncOpts?.wipeFirst) {
      return { ok: false, copied: 0, error: 'Activity Sync is the dedicated engine, not this copy loop.' }
    }
    // 4.5.0-109: reset cancel flag at the top of every sync.
    syncCancelRequested = false
    // Everything copied/written from here on carries an mtime ≥ this stamp;
    // the orphan cleanup uses it to refuse to delete anything this sync
    // touched (2026-07-21 shrinking-iPod fix).
    const syncRunStartMs = Date.now()
    // A cached device path is not authority. The capacity panel once held the
    // NAS mount while displaying the iPod name (926.3 GiB instead of 119.2 GiB).
    // Re-prove the canonical iPod layout before this path gains write authority.
    // The iPod is the one the checks above looked at (Brief 270): its path then, and it must
    // still be that iPod. This used to look for "the iPod" again, and would have taken another
    // one plugged in meanwhile.
    const IPOD_MOUNT = bound!.mount
    {
      const swapped = (await isIpodMount(IPOD_MOUNT)) ? await notTheCheckedIpod(IPOD_MOUNT) : IPOD_GONE_LINE
      if (swapped) {
        console.error(`sync-to-ipod: REFUSED — ${swapped}`)
        return { ok: false, copied: 0, error: swapped }
      }
    }
    // Strip the trailing "iPod_Control/Music" segment whether it's / or \ delimited.
    const LOCAL_MOUNT = host.getMusicDir().replace(/[/\\]iPod_Control[/\\]Music$/, '')

    // Check iPod is mounted
    try {
      await stat(IPOD_MOUNT)
    } catch {
      return { ok: false, error: 'iPod is not mounted', copied: 0 }
    }

    // ── KNOW EXACTLY WHAT WE SYNC (2026-07-21, Jake: "you need to know what
    // you are syncing at all times... it should always always always get to
    // 1000 songs exactly"). Before a single byte moves: assert every track
    // has a title, an artist, AND a real local file. A blank-metadata or
    // fileless track can NEVER reach the device again. Then write a full
    // manifest (every song + the exact add/remove delta vs the last sync)
    // to disk and the log, so we always have a record of what shipped. ──
    {
      const blanks: string[] = []
      const fileless: string[] = []
      const toPull: Array<{ id: number; path: string; label: string }> = []
      const unsourceable: Array<{ id: number; label: string }> = []
      {
        const classified = await classifyActivitySyncTracks(tracks, {
          localMount: LOCAL_MOUNT,
          pathSep: IS_WINDOWS ? '\\' : '/',
          lstat,
          // A whole-library mirror must not be held hostage by rows whose
          // audio is gone everywhere; they are dropped and named below.
          skipKnownMissing: true,
        })
        blanks.push(...classified.blanks)
        fileless.push(...classified.fileless)
        toPull.push(...classified.toPull)
        unsourceable.push(...classified.unsourceable)
      }
      // A blank id is never song 0. Drop those rows even when nothing else is
      // unsourceable, so a known-missing broken row cannot stay in the set.
      tracks = tracks.filter((t) => toSongId(t.id) !== null)
      if (unsourceable.length > 0) {
        const dead = new Set(unsourceable.map((u) => u.id))
        tracks = tracks.filter((t) => {
          const id = toSongId(t.id)
          return id !== null && !dead.has(id)
        })
        console.log(
          `sync-to-ipod: leaving out ${unsourceable.length} track(s) with no audio on this Mac, homemini or the NAS:`,
          unsourceable.slice(0, 10).map((u) => u.label),
        )
      }
      if (blanks.length || fileless.length) {
        const error = formatSyncSetFileRefuse({
          lead: 'Sync refused',
          blanks,
          fileless,
          total: tracks.length,
          nothingVerb: 'sent',
        })
        console.error(`sync-to-ipod: REFUSING — ${tracks.length}-song set has bad tracks`)
        for (const b of [...blanks, ...fileless].slice(0, 20)) console.error('   •', b)
        await writeSyncJournal(null)
        return {
          ok: false,
          copied: 0,
          error,
        }
      }
      if (toPull.length > 0) {
        const free = await freeBytes().catch(() => 0)
        if (diskWriteWouldBreachFloor(free, 0)) {
          const msg = `Sync refused — ${formatFreeSpaceRefuse(free)}. Nothing on the iPod was changed.`
          console.error(`sync-to-ipod: ${msg}`)
          await writeSyncJournal(null)
          return { ok: false, copied: 0, error: msg }
        }
        console.log(`sync-to-ipod: ${toPull.length}/${tracks.length} not on this Mac — probing homemini (staged at copy, library symlink stays)`)
        const pullFail: string[] = []; const unsourceableIds: number[] = []   // ghosts: see activity-boardable.ts
        for (const p of toPull) {
          if (syncCancelRequested) {
            await writeSyncJournal(null)
            return { ok: false, copied: 0, cancelled: true, error: 'Sync cancelled by user' }
          }
          const r = await probeHomeminiTrack(p.id)
          if (!r.ok) {
            pullFail.push(`${p.label} (${r.error || 'homemini miss'})`); unsourceableIds.push(p.id)
            console.error(`sync-to-ipod: homemini probe failed — ${p.label}: ${r.error}`)
          }
        }
        if (pullFail.length > 0) {
          await writeSyncJournal(null)
          return {
            ok: false, copied: 0,
            error: formatHomeminiPullRefuse(pullFail, tracks.length, {
              lead: syncOpts?.wipeFirst ? 'Activity sync refused' : 'Sync refused',
              nothingVerb: syncOpts?.wipeFirst
                ? 'Nothing was wiped.'
                : 'Nothing on the iPod was changed.',
            }),
            verificationUpdates: unsourceableIds.map((id) => ({ id, audioMissing: true })),   // learn-on-refusal
          }
        }
      }

      // Manifest: full-library sync writes the shipped set now. Activity
      // wipe+rebuild writes in-flight here and only stamps sealed:true after
      // TSA — a failed 500 must not look like 500 shipped.
      try {
        const prevIds = new Set<number>()
        try {
          const prev = JSON.parse(await readFile(join(syncStateDir, 'last-sync-manifest.json'), 'utf-8')) as { tracks?: Array<{ id: number }> }
          for (const x of prev.tracks || []) prevIds.add(x.id)
        } catch { /* first manifest */ }
        const curIds = new Set(tracks.map((t) => Number(t.id)))
        const added = tracks.filter((t) => !prevIds.has(Number(t.id)))
        const removedIds = [...prevIds].filter((id) => !curIds.has(id))
        const base = {
          syncedAt: new Date().toISOString(),
          count: tracks.length,
          added: added.length,
          removed: removedIds.length,
          tracks: tracks.map((t) => ({ id: Number(t.id), title: String(t.title || ''), artist: String(t.artist || ''), album: String(t.album || '') })),
          addedTracks: added.map((t) => `${t.title} — ${t.artist}`),
        }
        if (syncOpts?.wipeFirst) {
          await writeLastSyncManifest({ ...base, status: 'in-flight', sealed: false })
          console.log(`sync-to-ipod: MANIFEST in-flight — ${tracks.length} songs boarded, not sealed`)
        } else {
          await writeLastSyncManifest({ ...base, status: 'shipped', sealed: false })
          console.log(`sync-to-ipod: MANIFEST — ${tracks.length} songs (all named + file-verified), +${added.length} added / -${removedIds.length} removed since last sync`)
        }
      } catch (mErr) {
        console.warn('sync-to-ipod: manifest write failed (non-fatal):', mErr instanceof Error ? mErr.message : mErr)
      }
    }

    // ──────────────── PRE-SYNC SAFETY: LIBRARY DEDUP CHECK ────────────────
    // If two library entries point at the same audio file (same colon
    // path), they're unambiguously duplicates: both will emit separate
    // mhit records into iTunesDB, which the iPod collapses in the
    // "songs" count but keeps as ghost rows. That's how you end up with
    // "library 4395 / iPod 4389" drift. Refuse to sync until the library
    // is clean and tell the user which entries collide so they can pick
    // one to delete in Get Info.
    {
      const pathCounts = new Map<string, number>()
      for (const t of tracks) {
        const p = String(t.path || '')
        if (!p) continue
        pathCounts.set(p, (pathCounts.get(p) || 0) + 1)
      }
      const dupes: Array<{ path: string; n: number; titles: string[] }> = []
      for (const [p, n] of pathCounts) {
        if (n > 1) {
          const titles = tracks
            .filter(t => t.path === p)
            .map(t => `"${t.title}" / ${t.artist}`)
          dupes.push({ path: p, n, titles })
        }
      }
      if (dupes.length > 0) {
        const sample = dupes.slice(0, 3).map(d => `  • ${d.path}\n    → ${d.titles.join(' + ')}`).join('\n')
        const msg = `Sync aborted: ${dupes.length} file${dupes.length === 1 ? '' : 's'} ${dupes.length === 1 ? 'has' : 'have'} multiple library entries pointing at ${dupes.length === 1 ? 'it' : 'them'}. Delete the duplicate library entries and sync again.\n\nExamples:\n${sample}${dupes.length > 3 ? `\n  …and ${dupes.length - 3} more` : ''}`
        console.error('sync-to-ipod: pre-sync dedup check failed:\n' + msg)
        return { ok: false, error: msg, copied: 0, duplicatePaths: dupes.length }
      }
    }

    // Copy audio files that don't exist on the iPod yet.
    //
    // Pass 1: figure out which tracks need copying (so we know the
    // denominator for progress reporting). Pass 2: copy and emit a
    // sync-progress event per file so the renderer can show a real bar
    // instead of a perpetually-indeterminate pulse.
    //
    // Smart-match before copying: library.json paths can drift (a track
    // whose path says F48/NTJL.m4a may already exist at F12/NTJL.m4a).
    // Without smart-match, sync blindly copies hundreds of already-
    // present files. But the old filename-only match was dangerous — it
    // would accept any file that shared a basename, so a re-imported
    // track at "imported_3767.m4a" got silently linked to a DIFFERENT
    // song that happened to own the same filename slot. That's how
    // Beatles tracks ended up playing Pink Floyd.
    //
    // New rule: we only accept a smart-match rewrite if the candidate
    // file's EMBEDDED TAGS (title + artist) actually agree with the
    // library entry's metadata. If tags disagree or are missing, we
    // fall back to copying the real file.
    // ── WIPE-FIRST (2026-07-24, Jake: "just wipe the songs from the iPod each
    // time i do activity sync, then rebuild to whatever number i pick"). Deletes
    // every audio file under iPod_Control/Music/F00–F49 so the set is rebuilt from
    // a clean slate — no leftover files, no stale/duplicate catalog entries piling
    // up across syncs (a prime suspect in the firmware loading fewer songs than
    // the DB holds). The iTunesDB is rewritten fresh from `tracks` below, so after
    // this the device holds EXACTLY the picked set. Only activity sync passes
    // wipeFirst; full-library sync + plug-in auto-repair do not.
    const activityTarget = tracks.length
    const tsaBoarded: TsaPassenger[] = syncOpts?.wipeFirst
      ? tracks.map((t) => tsaBoardPassenger({
        ...t,
        destPath: ipodPlayableDestPath(String(t.path || '')),
      }))
      : []
    if (syncOpts?.wipeFirst) {
      if (activityTarget <= 0 || tsaBoarded.length !== activityTarget) {
        return {
          ok: false,
          copied: 0,
          error: `Activity TSA boarded ${tsaBoarded.length} for a ${activityTarget}-song set. Nothing was wiped.`,
          target: activityTarget,
        }
      }
      const emptyDest = tsaBoarded.filter((p) => !p.destPath)
      if (emptyDest.length > 0) {
        return {
          ok: false,
          copied: 0,
          error: `Activity TSA: ${emptyDest.length} song(s) have no dest path. Nothing was wiped.`,
          target: activityTarget,
        }
      }
      const collisions = tsaDestCollisions(tsaBoarded)
      if (collisions.length > 0) {
        return {
          ok: false,
          copied: 0,
          error: `Activity TSA: ${collisions.length} dest path(s) would collide on the Mini (two songs rewriting to the same file). Nothing was wiped. Examples: ${collisions.slice(0, 3).join(', ')}`,
          target: activityTarget,
          destCollisions: collisions.length,
        }
      }
      await clearTsaSeal()
      sendToRenderer('sync-progress', { phase: 'copy', current: 0, total: 1, title: 'Wiping the iPod for a clean rebuild…' })
      const wipeMusicRoot = join(IPOD_MOUNT, 'iPod_Control', 'Music')
      let wiped = 0
      try {
        const { readdir: rdw } = await import('fs/promises')
        const listMusicFiles = async (): Promise<string[]> => {
          const found: string[] = []
          for (let i = 0; i < 50; i++) {
            const sub = join(wipeMusicRoot, `F${String(i).padStart(2, '0')}`)
            const entries = await rdw(sub).catch(() => [] as string[])
            for (const fn of entries) {
              if (fn === '.' || fn === '..') continue
              found.push(join(sub, fn))
            }
          }
          return found
        }
        // fskit returns PARTIAL directory listings. One pass that deleted
        // "everything it saw" left 153 leftover 4-letter m4a files on the
        // Mini (2026-08-15) while the catalog claimed a clean 500. Require
        // two consecutive empty readdirs before believing the card is empty.
        let emptyStreak = 0
        let remaining = 0
        for (let pass = 0; pass < ACTIVITY_WIPE_MAX_PASSES; pass++) {
          const listed = await listMusicFiles()
          for (const p of listed) {
            try { await unlink(p); wiped++ } catch { /* retry on the next listing */ }
          }
          const after = await listMusicFiles()
          remaining = after.length
          emptyStreak = activityWipeEmptyStreak(remaining, emptyStreak)
          console.log(`sync-to-ipod: WIPE-FIRST pass ${pass + 1}/${ACTIVITY_WIPE_MAX_PASSES} deleted-this-listing=${listed.length} remaining=${remaining} emptyStreak=${emptyStreak}`)
          if (activityWipeProvenEmpty(emptyStreak)) break
          await new Promise(r => setTimeout(r, 250))
        }
        if (!activityWipeProvenEmpty(emptyStreak)) {
          console.error(`sync-to-ipod: WIPE-FIRST could not empty Music (${remaining} file(s) still listed after ${ACTIVITY_WIPE_MAX_PASSES} passes)`)
          return {
            ok: false,
            copied: 0,
            error: `Activity wipe could not empty the iPod (${remaining} leftover file${remaining === 1 ? '' : 's'}). macOS is not listing the card consistently. Reseat the cable and sync again — nothing new was copied.`,
          }
        }
        await retireScratch(IPOD_MOUNT, 'after wipe')
        console.log(`sync-to-ipod: WIPE-FIRST deleted ${wiped} existing file(s) — rebuilding clean to ${tracks.length}`)
      } catch (e) {
        console.error('sync-to-ipod: wipe-first failed — refusing to copy onto a dirty card:', e)
        return {
          ok: false,
          copied: 0,
          error: `Activity wipe failed (${e instanceof Error ? e.message : String(e)}). Nothing was copied.`,
        }
      }
    }

    // Preparing can take a long time (pulls, conversions): asked again before the first file moves.
    {
      const swapped = await notTheCheckedIpod(IPOD_MOUNT)
      if (swapped) {
        console.error(`sync-to-ipod: REFUSED — ${swapped}`)
        return { ok: false, copied: 0, error: swapped }
      }
    }
    await writeSyncJournal('copy')
    let copied = 0
    let copyErrors = 0
    const pathSep = IS_WINDOWS ? '\\' : '/'
    const basenameToIpodPath = new Map<string, string>()
    try {
      const { readdir: rd } = await import('fs/promises')
      for (let i = 0; i < 50; i++) {
        const sub = join(IPOD_MOUNT, 'iPod_Control', 'Music', `F${String(i).padStart(2, '0')}`)
        const entries = await rd(sub).catch(() => [] as string[])
        for (const fn of entries) {
          if (!basenameToIpodPath.has(fn)) {
            basenameToIpodPath.set(fn, join(sub, fn))
          }
        }
      }
    } catch { /* best-effort */ }

    // ⚠️ TWIN: normalize imported from ./normalize.ts — keep in sync with
    // core/repair_mismatches.py::normalize.

    // First pass: determine candidate rewrites. Anything that resolves
    // to a basename match on the iPod is a candidate — we'll verify tags
    // on the batch in one Python call below.
    type Candidate = {
      track: Record<string, unknown>
      colonPath: string
      ipodFile: string
      localFile: string
      baseName: string
      altIpodPath?: string    // candidate for smart-match rewrite
    }
    const candidates: Candidate[] = []
    const playablePathRewrites: Array<{ id: number; oldPath: string; newPath: string }> = []
    const alreadyOnDevice: Array<{ id: number; srcPath: string; dstPath: string; expectedSize: number }> = []
    for (const track of tracks) {
      const rawColon = String(track.path || '')
      if (!rawColon) continue
      // Mini 1.4.1 will not list .flac or FAT temp names (.0i4zLU). Copy
      // to a real audio extension; the DB writer stamps M4A from that path.
      // 2026-08-15: 500 catalog → Songs 497 from three ALAC files named
      // as staging temps and stamped MP3.
      const colonPath = ipodPlayableDestPath(rawColon)
      if (colonPath !== rawColon && typeof track.id === 'number') {
        playablePathRewrites.push({ id: track.id, oldPath: rawColon, newPath: colonPath })
      }
      const rawRel = rawColon.replace(/:/g, pathSep)
      const relPath = colonPath.replace(/:/g, pathSep)
      const ipodFile = join(IPOD_MOUNT, relPath)
      const localFile = join(LOCAL_MOUNT, rawRel)
      const baseName = rawColon.split(':').pop() || ''
      const needsAlac = needsIpodAlacTranscode(rawColon)

      // Does the iPod already have this file? If yes, only skip the
      // copy if the on-disk local file hasn't changed. We compare size —
      // a re-encode (like the 2-step ALAC fix) produces a file with a
      // different byte count, and we want THAT version to land on the
      // iPod instead of the stale one. Without this, sync would see the
      // iPod still has "something" at the path and refuse to overwrite,
      // so fixes made locally never reach the device.
      //
      // Playable-dest rewrite: existence is the NEW .m4a, not the stale
      // .0i4zLU / .flac. A size match on the garbage name must not skip.
      let exists = false
      let ipodSize = 0
      try {
        const s = await stat(ipodFile)
        exists = true
        ipodSize = s.size
      } catch { /* not at expected path */ }
      if (exists) {
        if (needsAlac) {
          // Dest is already .m4a from a prior FLAC→ALAC land. Don't
          // recopy just because the local FLAC is a different size.
          if (typeof track.id === 'number' && ipodSize > 0) {
            alreadyOnDevice.push({ id: track.id, srcPath: ipodFile, dstPath: ipodFile, expectedSize: ipodSize })
          }
          continue
        }
        try {
          const ls = await stat(localFile)
          if (ls.size === ipodSize) {
            // 4.5: byte-identical normally means "already synced, skip".
            // EXCEPTION: if bitrate conversion is enabled AND the source
            // is actually lossless, fall through and requeue — the iPod
            // copy is the FULL-quality file and we want to replace it
            // with an AAC mirror. iTunes-style "convert higher bit rate
            // songs" RETROACTIVELY shrinks lossless tracks synced before
            // the toggle was on.
            //
            // Critical: .m4a/.mp4 alone is NOT a lossless signal — most
            // .m4a in a typical library are already AAC. Treating them
            // as lossless candidates causes thousands of byte-identical
            // re-copies over USB that free zero space (buildAacMirror
            // probes the codec, sees AAC, returns null, then we copy the
            // source over itself). Require either a lossless extension
            // OR a codec hint that explicitly says lossless before
            // requeuing.
            const localExt = localFile.slice(localFile.lastIndexOf('.')).toLowerCase()
            const hint = (codecByAbsPath.get(localFile) || '').toLowerCase()
            const hintSaysLossless = hint === 'alac' || LOSSLESS_CODECS.has(hint)
            const isLossless = LOSSLESS_EXTS.has(localExt) || hintSaysLossless
            // …and a file the Mini cannot actually play must be requeued
            // even when it is byte-identical, because byte-identical is
            // exactly the problem: the unplayable original is already
            // sitting on the card. Skipping here is how the 5.1 record
            // survived a second full sync and failed the firmware gate
            // again (2026-09-07). The copy step swaps it for a stereo
            // mirror; the master is untouched.
            const unplayableOnDevice = exceedsIpodPlayableCeiling(ls.size, Number(track.duration || 0))
            if (!unplayableOnDevice && !(convertOptions?.enabled && isLossless)) {
              if (typeof track.id === 'number' && ipodSize > 0) {
                alreadyOnDevice.push({ id: track.id, srcPath: localFile, dstPath: ipodFile, expectedSize: ipodSize })
              }
              continue   // byte-identical and no re-encode needed
            }
            // fall through — queue this for conversion
          }
          // Size differs → local was re-encoded/updated, queue a re-copy.
          // (We fall through to push this into toCopy below — the copy
          // step overwrites the iPod file when dest already exists.)
        } catch {
          // Local file missing but iPod has one — keep iPod's copy,
          // nothing we can do anyway.
          if (typeof track.id === 'number' && ipodSize > 0) {
            alreadyOnDevice.push({ id: track.id, srcPath: ipodFile, dstPath: ipodFile, expectedSize: ipodSize })
          }
          continue
        }
      }

      const altIpodPath = baseName ? basenameToIpodPath.get(baseName) : undefined
      candidates.push({
        track, colonPath: rawColon, ipodFile, localFile, baseName,
        altIpodPath: altIpodPath && altIpodPath !== ipodFile ? altIpodPath : undefined,
      })
    }

    // Second pass: if we have any alt-path candidates, batch-verify
    // their embedded tags against the library metadata via tag_reader.
    const rewriteCandidatePaths = candidates.map(c => c.altIpodPath).filter((p): p is string => !!p)
    const tagsByPath = new Map<string, { title: string; artist: string; ok: boolean }>()
    if (rewriteCandidatePaths.length > 0) {
      try {
        const tagReaderScript = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'core/tag_reader.py')
        const read = await new Promise<string>((resolve, reject) => {
          const py = spawn(TAG_PYTHON_CMD, [tagReaderScript], { env: pythonEnv() })
          let stdout = ''
          let stderr = ''
          py.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
          py.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
          py.on('error', reject)
          py.on('close', (code: number) => {
            if (code === 0) resolve(stdout)
            else reject(new Error(`tag_reader exit ${code}: ${stderr}`))
          })
          py.stdin.on('error', reject)  // EPIPE-safe — see scheduleDbRebuild for why
          try {
            py.stdin.write(JSON.stringify(rewriteCandidatePaths))
            py.stdin.end()
          } catch (err) { reject(err) }
        })
        const arr = JSON.parse(read) as Array<{ path: string; title?: string; artist?: string; ok?: boolean }>
        for (const t of arr) {
          tagsByPath.set(t.path, { title: t.title || '', artist: t.artist || '', ok: !!t.ok })
        }
      } catch (err) {
        console.warn('sync-to-ipod: tag verification failed, will fall back to copy:', err)
        // tagsByPath stays empty → no smart-match rewrites will be accepted.
      }
    }

    const toCopy: Array<{ local: string; ipod: string; title: string; trackId: number }> = []
    // Songs not converted because Apple's AAC encoder couldn't be used (Brief 265): named in
    // the end-of-sync result, never copied as the lossless master or an ffmpeg AAC instead.
    const notConverted: Array<{ id: number; title: string; artist: string }> = []
    // Songs already on the card in another form, left as they are (Brief 265: no in-place replacement here).
    const notReplaced: Array<{ id: number; title: string; artist: string }> = []
    // Songs whose new copy couldn't be made that kept their earlier copy on the card (Brief 266).
    const notUpdated: Array<{ id: number; title: string; artist: string }> = []
    const pathRewrites: Array<{ id: number; oldPath: string; newPath: string }> = []
    // Exact bytes that landed (or were confirmed already present) per track.
    // Verify/recopy MUST use these — never the library master — or a convert
    // sync compares AAC-on-card to ALAC-in-library, "fails" every song, and
    // recopies full-size masters until the Mini fills (~100 of 500).
    const writtenById = new Map<number, { srcPath: string; dstPath: string; expectedSize: number }>()
    const restageById = new Map<number, { colon: string; id: number | string }>()
    const prepareSource = async (entry: { id: number; localFile: string }): Promise<{ abs: string; cleanup: () => Promise<void> }> => {
      const rs = restageById.get(entry.id)
      if (!rs) return { abs: entry.localFile, cleanup: async () => {} }
      const staged = await stageLibraryTrack(rs.colon, rs.id)
      if (!staged.ok) throw new Error(staged.error)
      return { abs: staged.abs, cleanup: staged.cleanup }
    }
    for (const e of alreadyOnDevice) writtenById.set(e.id, e)
    const rememberWritten = async (trackId: number | undefined, srcPath: string, dstPath: string, sizeOverride?: number) => {
      if (trackId == null) return
      try {
        const sz = sizeOverride ?? (await stat(srcPath)).size
        writtenById.set(trackId, { srcPath, dstPath, expectedSize: sz })
      } catch { /* non-fatal — verify will treat as missing */ }
    }
    let rewritesVetoed = 0
    for (const c of candidates) {
      if (c.altIpodPath) {
        const t = tagsByPath.get(c.altIpodPath)
        const libTitle  = normalize(c.track.title)
        const libArtist = normalize(c.track.artist)
        const fileTitle  = t ? normalize(t.title)  : ''
        const fileArtist = t ? normalize(t.artist) : ''

        // Accept the rewrite only if the file's tags (or at least one of
        // them) actually identify this as the same song. This is the
        // permanent fix for the Beatles/Pink Floyd cross-linking bug.
        const titleOk  = libTitle  && fileTitle  && (libTitle  === fileTitle  || libTitle.includes(fileTitle)  || fileTitle.includes(libTitle))
        const artistOk = libArtist && fileArtist && (libArtist === fileArtist || libArtist.includes(fileArtist) || fileArtist.includes(libArtist))

        if (titleOk && artistOk) {
          // Don't re-link onto a FAT temp / .flac — Mini 1.4.1 will skip it.
          if (ipodPlayableDestPath(c.altIpodPath) !== c.altIpodPath) {
            rewritesVetoed += 1
          } else {
            const altRel = c.altIpodPath.slice(IPOD_MOUNT.length + 1)
            const altColonPath = ':' + altRel.split(pathSep).join(':')
            pathRewrites.push({
              id: c.track.id as number,
              oldPath: c.colonPath,
              newPath: altColonPath,
            })
            // Already on the device at altIpodPath — record on-card size as the
            // verify target. Recopy source prefers the AAC mirror when convert is
            // on so a recovery pass doesn't shove the ALAC master back onto a Mini.
            try {
              const onCard = (await stat(c.altIpodPath)).size
              let srcPath = c.localFile
              if (convertOptions?.enabled) {
                try {
                  const mirror = await buildAacMirror(c.localFile, convertOptions.targetKbps, convertOptions.codec)
                  if (mirror) srcPath = mirror
                } catch { /* keep library master as recopy source */ }
              }
              writtenById.set(c.track.id as number, {
                srcPath,
                dstPath: c.altIpodPath,
                expectedSize: onCard,
              })
            } catch { /* verify will notice */ }
            continue
          }
        } else {
          // Tags didn't match — don't silently re-link. Copy the real file.
          rewritesVetoed += 1
        }
      }

      toCopy.push({
        local: c.localFile,
        ipod: c.ipodFile,
        title: String(c.track.title || c.baseName),
        trackId: c.track.id as number,
      })
    }
    if (rewritesVetoed > 0) {
      console.log(`sync-to-ipod: vetoed ${rewritesVetoed} filename-only smart-matches (tags disagreed with library)`)
    }

    const totalToCopy = toCopy.length
    // Kick off the progress so the renderer can seed its bar even
    // when nothing needs copying (still-will-write-DB phase coming).
    sendToRenderer('sync-progress', {
      phase: 'copy', current: 0, total: totalToCopy, title: '',
    })
    // 4.5: track-id → newColonPath when bitrate conversion changes
    // the destination extension (FLAC/WAV/AIFF → .m4a). Merged into the
    // existing pathRewrites array before the iTunesDB writer runs so
    // the device sees the converted file at its new path.
    const convertedPathRewrites: Array<{ id: number; oldPath: string; newPath: string }> = []
    // Per-song confirm bookkeeping: fsync per file, /bin/sync every few songs.
    let sinceFlush = 0
    // Map local → trackId so we can look up the right pathRewrite entry
    // during the copy loop without re-walking the tracks array.
    const trackByLocal = new Map<string, Record<string, unknown>>()
    for (const c of candidates) trackByLocal.set(c.localFile, c.track)

    // Do NOT remount per song. Each remount was a chance to `unmount force`
    // (busy volume from the sidebar poll) and discard dirty FAT32 pages for
    // songs already "verified" — that's 500/500 in JakeTunes and 33 on the
    // Mini after eject. Copy + F_FULLFSYNC here; one clean remount-verify of
    // the whole set after the loop is the proof.
    const COPY_VERIFY_CHUNK = 0
    let chunkPending: Array<{ id: number; dstPath: string; localFile: string; expectedSize: number }> = []
    const flushCopyChunk = async (force = false) => {
      if (COPY_VERIFY_CHUNK <= 0) return
      if (!force && chunkPending.length < COPY_VERIFY_CHUNK) return
      if (chunkPending.length === 0) return
      const batch = chunkPending
      chunkPending = []
      sendToRenderer('sync-progress', {
        phase: 'verify', current: copied, total: Math.max(totalToCopy, 1),
        title: `Confirming song ${copied} actually stuck on the card…`,
      })
      await flushCardCaches()
      const r = await remountVerifyEntries(IPOD_MOUNT, batch, {
        differentIpod: async () => !!(await differentIpodNow(IPOD_MOUNT)),
        maxPasses: 8,
        label: 'chunk',
        isCancelled: () => syncCancelRequested,
        prepareSource,
      })
      if (r.remountFailed && r.landedIds.size === 0) {
        console.warn('sync-to-ipod: chunk remount failed — continuing; final verify will catch drops')
        return
      }
      // Drop write-records for songs that still didn't stick after chunk retries
      // so the final DB/verify pass cannot treat them as landed.
      for (const e of batch) {
        if (!r.landedIds.has(e.id)) {
          writtenById.delete(e.id)
          console.warn(`sync-to-ipod: chunk verify — track ${e.id} did not stick; will retry in final pass`)
        }
      }
    }

    // The catalog on the card now: a file it lists (at that size) is a song on the iPod, never overwritten in place.
    // A song list that exists but can't be read or parsed protects every file already on the card (Brief 266 1c).
    const listedOnCard = await readCardListing(IPOD_MOUNT)
    if (listedOnCard === 'unreadable') console.warn('sync-to-ipod: the iPod\'s song list could not be read — no song already on the iPod is replaced in place')
    for (const { local, ipod, title, trackId } of toCopy) {
      // 4.5.0-109: cancellation check at the file boundary. Per-file is the
      // right granularity — fine enough that a Cancel click is felt within
      // seconds, coarse enough that we don't shred a half-written copy
      // (each copyFile is atomic from the FS perspective). Emit a final
      // progress event with phase:'cancelled' so the renderer flips out
      // of the syncing state cleanly.
      if (syncCancelRequested) {
        sendToRenderer('sync-progress', {
          phase: 'cancelled', current: copied + copyErrors, total: totalToCopy, title: '',
        })
        console.log(`sync-to-ipod: cancelled by user after ${copied} of ${totalToCopy} files`)
        return { ok: false, error: 'Sync cancelled by user', copied, copyErrors, cancelled: true }
      }
      let srcToCopy = local
      let dstToCopy = ipod
      // A streamed or missing library file is staged for this one copy.
      // The symlink stays. The temp file is deleted in the finally below,
      // including on the continue paths. A mirror in the sync cache is the
      // durable recopy source; a raw master is staged again if verify recopies.
      let masterPath = local
      let releaseStage: (() => Promise<void>) | null = null
      let restageThis: { colon: string; id: number | string } | undefined
      let stagedSize = 0
      const needsStage = await (async () => {
        try {
          const st = await lstat(local)
          if (st.isSymbolicLink()) return true
          return !st.isFile()
        } catch { return true }
      })()
      if (needsStage) {
        const tr = trackByLocal.get(local)
        const colon = String(tr?.path || '')
        const id = (tr?.id as number | string | undefined) ?? trackId
        if (!colon || id == null) {
          console.error(`sync-to-ipod: skipping "${title}" — streamed file has no library path`)
          copyErrors++
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
          })
          continue
        }
        const staged = await stageLibraryTrack(colon, id)
        if (!staged.ok) {
          console.error(`sync-to-ipod: skipping "${title}" — ${staged.error}`)
          copyErrors++
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
          })
          continue
        }
        masterPath = staged.abs
        srcToCopy = staged.abs
        releaseStage = staged.cleanup
        restageThis = { colon, id }
        stagedSize = (await stat(staged.abs).catch(() => null))?.size ?? 0
      }
      const durableSource = () => (restageThis && srcToCopy === masterPath) ? local : srcToCopy
      const noteRestage = () => {
        if (restageThis && srcToCopy === masterPath && Number.isFinite(trackId)) restageById.set(trackId, restageThis)
      }
      try {
      // ── Bitrate conversion ────────────────────────────────────────
      // When enabled, try to build an AAC mirror of the source. Returns
      // null for non-lossless inputs, in which case we just copy the
      // original. For lossless inputs we substitute the mirror as the
      // copy source — and if the file extension changed (FLAC/WAV/AIFF
      // → .m4a), rewrite the iPod-side destination + the iTunesDB
      // track entry's path so the device knows the new filename.
      if (convertOptions?.enabled) {
        try {
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy,
            title: `Converting → ${convertOptions.targetKbps}k AAC: ${title}`,
          })
          const mirror = await buildAacMirror(masterPath, convertOptions.targetKbps, convertOptions.codec)
          if (mirror) {
            srcToCopy = mirror
            restageThis = undefined
            // If source ext differs from .m4a, rewrite the iPod-side
            // destination filename too. Otherwise (.m4a / .mp4 ALAC)
            // the existing destination is already correct.
            const srcExt = local.slice(local.lastIndexOf('.')).toLowerCase()
            if (srcExt !== '.m4a' && srcExt !== '.mp4') {
              // Replace dest extension with .m4a
              const dotIdx = ipod.lastIndexOf('.')
              dstToCopy = dotIdx > 0 ? ipod.slice(0, dotIdx) + '.m4a' : ipod + '.m4a'
              // Build the equivalent colon-path for the iTunesDB rewrite
              const tr = trackByLocal.get(local)
              if (tr) {
                const newRel = dstToCopy.slice(IPOD_MOUNT.length + 1)
                const newColonPath = ':' + newRel.split(pathSep).join(':')
                const oldColon = String(tr.path || '')
                convertedPathRewrites.push({
                  id: tr.id as number,
                  oldPath: oldColon,
                  newPath: newColonPath,
                })
              }
            }
          }
        } catch (err) {
          // No Apple encoder: the song is refused and named, never copied as its
          // lossless master or as an ffmpeg AAC (aac-mirror-recipe.ts, Brief 265).
          // …and so is a song whose own conversion failed (Brief 266): it used to fall through
          // here and copy the lossless master onto an AAC iPod.
          if (isAacEncoderMissing(err) || isAacConvertFailed(err)) {
            console.error(`sync-to-ipod: ${err instanceof Error ? err.message : String(err)}`)
            const tr = trackByLocal.get(local)
            // Already on the card (an earlier sync's copy): it keeps that file and its song-list
            // row, and is said as not updated. Dropped here, the verify and the orphan cleanup
            // used to delete it (Brief 266).
            // Only for a failure that was the Mac's: a permanent one over a lossless card copy would
            // keep the master on an AAC iPod for good (re-review of #519).
            const onCard = keepCardCopyFor(err) ? await keptCardCopy(ipod, local) : null
            if (onCard) {
              console.warn(`sync-to-ipod: "${title}" keeps its copy on the iPod (its new copy couldn't be made)`)
              writtenById.set(trackId, { srcPath: onCard.abs, dstPath: onCard.abs, expectedSize: onCard.size })
              if (onCard.abs !== ipod && tr) {
                const newRel = onCard.abs.slice(IPOD_MOUNT.length + 1)
                convertedPathRewrites.push({ id: tr.id as number, oldPath: String(tr.path || ''), newPath: ':' + newRel.split(pathSep).join(':') })
              }
              notUpdated.push({ id: Number(tr?.id), title: String(tr?.title ?? title), artist: String(tr?.artist ?? '') })
              sendToRenderer('sync-progress', { phase: 'copy', current: copied + copyErrors, total: totalToCopy, title })
              continue
            }
            notConverted.push({ id: Number(tr?.id), title: String(tr?.title ?? title), artist: String(tr?.artist ?? '') })
            copyErrors++
            sendToRenderer('sync-progress', {
              phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
            })
            continue
          }
          // Conversion failed — fall through and copy the original. Worse
          // case: the iPod gets a bigger file than the user expected, but
          // sync still completes.
          console.warn(`[sync-convert] mirror build failed for ${local}, copying original:`, err)
        }
      }
      // Mini cannot index FLAC. If we are still pointing at a .flac (convert
      // off, or AAC mirror failed), transcode to ipod-safe ALAC .m4a. Never
      // copy the FLAC bytes onto the card — that's a Songs skip.
      // …and the same mirror rescues a file that is lossless but not
      // stereo CD-quality (multichannel or high-res). Those index fine and
      // play silent, and the out-of-range bitrate fails the firmware gate,
      // which refuses the whole sync over one record.
      const overCeiling = !needsIpodAlacTranscode(srcToCopy)
        && await (async () => {
          try {
            const st = await stat(srcToCopy)
            return exceedsIpodPlayableCeiling(st.size, Number(trackByLocal.get(local)?.duration || 0))
          } catch { return false }
        })()
      if (needsIpodAlacTranscode(srcToCopy) || overCeiling) {
        try {
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy,
            title: `Converting → ALAC: ${title}`,
          })
          const mirror = await buildIpodSafeAlacMirror(masterPath)
          if (!mirror) {
            console.error(`sync-to-ipod: refusing to copy FLAC onto the Mini: ${title}`)
            copyErrors++
            sendToRenderer('sync-progress', {
              phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
            })
            continue
          }
          srcToCopy = mirror
          restageThis = undefined
          dstToCopy = ipodPlayableDestPath(dstToCopy)
          const tr = trackByLocal.get(local)
          if (tr) tr.codec = 'alac'
        } catch (err) {
          console.error(`sync-to-ipod: FLAC→ALAC failed, not copying original: ${title}`, err)
          copyErrors++
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
          })
          continue
        }
      }
      dstToCopy = ipodPlayableDestPath(dstToCopy)
      // Last-mile byte-identical skip. When the source was converted to an
      // AAC mirror (or matches the iPod copy for any other reason), check
      // the destination size first — if it already matches the source we
      // are about to write, the copyFile would be a pure USB-bandwidth
      // burn. This is the path that fires for the "library ALAC source
      // vs iPod AAC mirror" case: the planning-phase size compare sees
      // different sizes (ALAC vs AAC) and queues a re-copy, but once
      // buildAacMirror swaps srcToCopy to the cached mirror, the mirror's
      // size matches what's already on the iPod and there's no work to do.
      try {
        const srcStat = await stat(srcToCopy)
        const dstStat = await stat(dstToCopy).catch(() => null)
        if (dstStat && dstStat.size === srcStat.size) {
          const tr = trackByLocal.get(local)
          noteRestage()
          await rememberWritten(
            tr?.id as number | undefined,
            durableSource(),
            dstToCopy,
            restageThis && srcToCopy === masterPath ? stagedSize : undefined,
          )
          if (trackId != null && Number.isFinite(trackId)) {
            chunkPending.push({
              id: trackId,
              dstPath: dstToCopy,
              localFile: durableSource(),
              expectedSize: srcStat.size,
            })
            await flushCopyChunk()
          }
          copied++
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
          })
          continue
        }
      } catch { /* fall through to copy — non-fatal */ }
      // A different file the card's catalog lists at this path: replacing it in place would delete the
      // original before the catalog names its replacement (Brief 265). The full-library sync
      // doesn't do that: the song stays as it is on the iPod and is named in the result; the
      // iPod's own Sync replaces songs safely, beside the originals.
      {
        // Listed at any size, in any letter case (FAT and HFS+ ignore case): it's a song on the iPod.
        if (await keepListedOnCard(listedOnCard, IPOD_MOUNT, dstToCopy)) {
          const tr = trackByLocal.get(local)
          console.warn(`sync-to-ipod: "${title}" is on the iPod in another form — kept as it is (no in-place replacement)`)
          notReplaced.push({ id: Number(tr?.id), title: String(tr?.title ?? title), artist: String(tr?.artist ?? '') })
          sendToRenderer('sync-progress', { phase: 'copy', current: copied + copyErrors, total: totalToCopy, title })
          continue
        }
      }
      {
        const other = await differentIpodNow(IPOD_MOUNT)
        if (other) {
          console.error(`sync-to-ipod: STOPPED — ${other}`)
          return { ok: false, error: other, copied, copyErrors }
        }
      }
      try {
        const dir = dstToCopy.substring(0, dstToCopy.lastIndexOf(pathSep))
        await mkdir(dir, { recursive: true })
        await copyFile(srcToCopy, dstToCopy)
        // Confirm THIS song is on the card before moving to the next.
        const conf = await confirmWriteOnCard(srcToCopy, dstToCopy)
        if (!conf.ok) {
          console.error(`sync-to-ipod: write NOT confirmed for "${title}" — ${conf.reason}`)
          copyErrors++
          sendToRenderer('sync-progress', {
            phase: 'copy', current: copied + copyErrors, total: totalToCopy,
            title: `✗ did not stick: ${title}`,
          })
          continue
        }
        {
          const tr = trackByLocal.get(local)
          noteRestage()
          await rememberWritten(
            tr?.id as number | undefined,
            durableSource(),
            dstToCopy,
            restageThis && srcToCopy === masterPath ? stagedSize : undefined,
          )
          try {
            const sz = (await stat(srcToCopy)).size
            chunkPending.push({
              id: trackId,
              dstPath: dstToCopy,
              localFile: durableSource(),
              expectedSize: sz,
            })
            await flushCopyChunk()
          } catch { /* final verify still runs */ }
        }
        if (++sinceFlush >= 8) { await flushCardCaches(); sinceFlush = 0 }
        copied++
        // 4.5: orphan cleanup — when a lossless source (.flac/.wav/.aif)
        // is converted, the destination filename changes to .m4a. The
        // OLD file at `ipod` (the original-extension copy from a prior
        // sync) becomes orphaned: iTunesDB no longer references it (we
        // pushed a path rewrite above) but the bytes still sit on the
        // iPod taking space. Delete it now so the conversion actually
        // frees the GB the user expected. Only fires when dst != ipod
        // (i.e. extension changed); same-ext conversion (.m4a→.m4a)
        // overwrites in place via copyFile, no orphan to clean.
        // The old-extension copy is NOT deleted here (Brief 265): the catalog still names it
        // until the new one is written. The orphan clean-up after the catalog write removes it.
      } catch (err) {
        console.error(`Copy failed: ${srcToCopy} → ${dstToCopy}:`, err)
        copyErrors++
      }
      sendToRenderer('sync-progress', {
        phase: 'copy', current: copied + copyErrors, total: totalToCopy, title,
      })
      } finally {
        if (releaseStage) await releaseStage()
      }
    }
    // Flush any leftover chunk before the final full-set verify.
    await flushCopyChunk(true)
    // One last filesystem-wide flush so the DB write and the eject start from
    // a clean slate — nothing of the audio left in the page cache to lose.
    await flushCardCaches()
    // Only smart-match re-links may reach library.json: each names an
    // existing on-card copy. Converted and playable-name rewrites are CARD
    // names for masters the library never renamed or converted — the twin of
    // the Activity Sync bug that wrote 8 FLAC imports into library.json as
    // `F04:12004.m4a` (2026-09-19, found 2026-10-26). Snapshot before the
    // merges below; the merged list still drives the iTunesDB payload and
    // the post-sync verify set.
    const libraryPathRewrites = pathRewrites.map(r => ({ id: r.id, newPath: r.newPath }))
    // Merge the convert-driven path rewrites into the existing array
    // so the smart-match block below picks them up alongside its own.
    if (convertedPathRewrites.length > 0) {
      pathRewrites.push(...convertedPathRewrites)
      console.log(`sync-to-ipod: converted ${convertedPathRewrites.length} lossless files to AAC; rewriting their iTunesDB paths`)
    }
    if (playablePathRewrites.length > 0) {
      pathRewrites.push(...playablePathRewrites)
      console.log(`sync-to-ipod: rewrote ${playablePathRewrites.length} dest path(s) to a Mini-listable extension (.m4a)`)
    }
    // Apply smart-match path rewrites to the in-flight tracks array so
    // the Python DB writer (which reads this JSON) gets the correct
    // (already-on-iPod) paths, not the stale ones from library.json.
    if (pathRewrites.length) {
      const rewriteMap = new Map(pathRewrites.map(r => [r.id, r.newPath]))
      for (const t of tracks) {
        const nv = rewriteMap.get(t.id as number)
        if (nv) t.path = nv
      }
      console.log(`sync-to-ipod: smart-match rewrote ${pathRewrites.length} track paths (saved that many redundant copies)`)
    }
    // Drop leftover FAT-temp / .flac names now that the playable dest exists.
    for (const r of playablePathRewrites) {
      if (await differentIpodNow(IPOD_MOUNT)) break
      const stale = join(IPOD_MOUNT, tsaRelFromColon(r.oldPath, pathSep))
      const fresh = join(IPOD_MOUNT, tsaRelFromColon(r.newPath, pathSep))
      if (stale === fresh) continue
      try {
        await stat(fresh)
        await unlink(stale)
      } catch { /* fresh missing or stale already gone */ }
    }

    // ── VERIFIED-COUNT LOOP (2026-07-24, Jake: "100 means 100, 250 means 250,
    // 500 means 500, 1000 means 1000"). The iFlash/FAT32 iPod on macOS fskit
    // accepts writes into the MOUNT CACHE and reports them present while only a
    // subset physically commits to the card — so copyFile "succeeds", the cache
    // says N, but the device shows a RANDOM count every sync (103 / 421 / 238…).
    // Remount-evict + recopy until the true committed count hits the target, then
    // build the iTunesDB from ONLY what landed. Activity wipe+rebuild refuses to
    // report success on a shortfall — N means N, or the sync failed.
    const syncTarget = syncOpts?.wipeFirst ? activityTarget : tracks.length
    let verifiedLanded = syncTarget
    let verifyAttempts = 0
    let verifyRan = false
    let activityShortfall = false
    let activityTsaScreen: TsaScreen | null = null
    let activityTsaSealed = false
    let failedForReport: SyncReport['failed'] = []
    if (IS_MAC && tracks.length > 0) {
      const verify: Array<{ id: number; dstPath: string; localFile: string; expectedSize: number }> = []
      for (const t of tracks) {
        const id = t.id as number
        const remembered = writtenById.get(id)
        if (remembered) {
          verify.push({
            id,
            dstPath: remembered.dstPath,
            localFile: remembered.srcPath,
            expectedSize: remembered.expectedSize,
          })
          continue
        }
        const colonPath = String(t.path || '')
        if (!colonPath) continue
        const relPath = tsaRelFromColon(colonPath, pathSep)
        const libraryFile = join(LOCAL_MOUNT, relPath)
        try {
          if (await isStreamedTrackFile(libraryFile)) continue
          let srcForVerify = libraryFile
          let dstForVerify = join(IPOD_MOUNT, relPath)
          if (convertOptions?.enabled) {
            try {
              const mirror = await buildAacMirror(libraryFile, convertOptions.targetKbps, convertOptions.codec)
              if (mirror) srcForVerify = mirror
            } catch (err) {
              // No new copy: the card's own copy is what's checked, so a song already on the
              // card isn't dropped from the song list and then deleted as an orphan (Brief 266).
              const onCard = keepCardCopyFor(err) ? await keptCardCopy(dstForVerify, libraryFile) : null
              if (!onCard) throw err
              srcForVerify = onCard.abs
              dstForVerify = onCard.abs
            }
          }
          const sz = (await stat(srcForVerify)).size
          verify.push({
            id,
            dstPath: dstForVerify,
            localFile: srcForVerify,
            expectedSize: sz,
          })
        } catch { /* no local source */ }
      }
      // Activity sync: more passes — random short counts were us giving up too early
      // while the card was still dropping mid-flush writes.
      const MAX_VERIFY_PASSES = syncOpts?.wipeFirst ? 16 : 4
      let landedIds = new Set<number>()
      if (verify.length > 0) {
        sendToRenderer('sync-progress', {
          phase: 'verify', current: 1, total: MAX_VERIFY_PASSES,
          title: `Verifying all ${verify.length} songs actually landed on the iPod…`,
        })
        const r = await remountVerifyEntries(IPOD_MOUNT, verify, {
          differentIpod: async () => !!(await differentIpodNow(IPOD_MOUNT)),
          maxPasses: MAX_VERIFY_PASSES,
          label: 'final',
          isCancelled: () => syncCancelRequested,
          prepareSource,
        })
        {
          const other = await differentIpodNow(IPOD_MOUNT, false)
          if (other) {
            console.error(`sync-to-ipod: STOPPED while checking the copied songs — ${other}`)
            return { ok: false, error: other, copied, copyErrors }
          }
        }
        verifyAttempts = r.attempts
        landedIds = r.landedIds
        if (r.remountFailed && landedIds.size === 0) {
          verifyRan = false
          if (syncOpts?.wipeFirst) {
            // Do NOT fall through and write a catalog from the mount cache — that
            // is exactly how the Mini ends up indexing a random partial Songs list.
            // Leave the journal: only a completed ok:true sync may clear it.
            return {
              ok: false,
              error: `Could not verify the iPod (remount failed after writing). The mount cache lies on this card — sync again without unplugging. Nothing was committed as "done".`,
              copied, copyErrors, landed: 0, target: syncTarget, shortfall: syncTarget, verifyAttempts,
            }
          }
        } else {
          verifyRan = true
        }
      }
      if (verifyRan && landedIds.size === 0 && verify.length > 0) {
        return {
          ok: false,
          error: `Sync failed: none of the ${syncTarget} songs committed to the iPod's card — the card is dropping every write. A reformat is needed.`,
          copied, copyErrors, landed: 0, target: syncTarget, shortfall: syncTarget, attempts: verifyAttempts,
        }
      }
      if (verifyRan) {
        // Gap-fill (2026-08-12): Jake hit 482/500 — remount-verify was honest,
        // but batch recopies of the missing set still dumped into the cache and
        // lost again. For wipe-first activity sync, finish the last few ONE AT A
        // TIME: copy → fsync → remount → size-check, before accepting shortfall.
        const gapFillMissing = async (missing: typeof verify, label: string) => {
          if (missing.length === 0 || syncCancelRequested) return 0
          console.warn(`sync-to-ipod: ${label} — ${missing.length} missing; copy + F_FULLFSYNC + clean remount per song (never force)`)
          sendToRenderer('sync-progress', {
            phase: 'verify', current: landedIds.size, total: syncTarget,
            title: `Finishing the last ${missing.length} song(s) — one at a time…`,
          })
          let recovered = 0
          for (let i = 0; i < missing.length; i++) {
            if (syncCancelRequested) break
            const e = missing[i]
            let stuck = false
            for (let attempt = 1; attempt <= 5 && !stuck; attempt++) {
              if (syncCancelRequested) break
              let release = async () => {}
              try {
                const prepared = await prepareSource(e)
                release = prepared.cleanup
                const dir = e.dstPath.substring(0, Math.max(e.dstPath.lastIndexOf('/'), e.dstPath.lastIndexOf('\\')))
                if (await differentIpodNow(IPOD_MOUNT)) throw new Error(IPOD_CHANGED_LINE)
                if (dir) await mkdir(dir, { recursive: true })
                await copyFile(prepared.abs, e.dstPath)
                const conf = await confirmWriteOnCard(prepared.abs, e.dstPath)
                if (!conf.ok) {
                  console.warn(`sync-to-ipod: ${label} copy not confirmed for ${e.id} (try ${attempt}): ${conf.reason}`)
                  continue
                }
                await flushCardCaches()
                const rm = await remountVolume(IPOD_MOUNT)
                if (!rm.ok) {
                  console.warn(`sync-to-ipod: ${label} remount failed for ${e.id}: ${rm.error}`)
                  continue
                }
                const sz = (await stat(e.dstPath).catch(() => null))?.size ?? -1
                if (sz === e.expectedSize) {
                  landedIds.add(e.id)
                  writtenById.set(e.id, { srcPath: e.localFile, dstPath: e.dstPath, expectedSize: e.expectedSize })
                  recovered++
                  stuck = true
                  console.log(`sync-to-ipod: ${label} recovered track ${e.id} on try ${attempt} (${landedIds.size}/${syncTarget})`)
                } else {
                  console.warn(`sync-to-ipod: ${label} size mismatch for ${e.id}: got ${sz}, want ${e.expectedSize}`)
                }
              } catch (err) {
                console.warn(`sync-to-ipod: ${label} failed for ${e.id}:`, err)
              } finally {
                await release()
              }
            }
            sendToRenderer('sync-progress', {
              phase: 'verify', current: landedIds.size, total: syncTarget,
              title: stuck
                ? `Recovered ${recovered} of ${missing.length} missing…`
                : `Still missing after retries (${i + 1}/${missing.length})…`,
            })
          }
          verifyAttempts += missing.length
          return recovered
        }

        if (syncOpts?.wipeFirst && landedIds.size < verify.length) {
          await gapFillMissing(verify.filter((e) => !landedIds.has(e.id)), 'GAP-FILL')
        }

        // ── ROULETTE PROOF (2026-08-12) ────────────────────────────────────
        // Jake: "it jumps to 482 but may drop down to 8 or 108… roulette."
        // One remount can still catch the card mid-flush and report a lucky
        // high count; the next boot shows the real subset. For activity sync,
        // require TWO consecutive cold remounts that agree on the FULL target
        // before we treat the set as landed. If a remount loses songs,
        // gap-fill again and reset the streak — never celebrate a lucky read.
        let consecutiveFull = 0
        if (syncOpts?.wipeFirst && verify.length > 0 && !syncCancelRequested) {
          const PROOF_ROUNDS = 4
          for (let round = 1; round <= PROOF_ROUNDS; round++) {
            if (syncCancelRequested) break
            sendToRenderer('sync-progress', {
              phase: 'verify', current: landedIds.size, total: syncTarget,
              title: `Double-checking the card (proof ${round}/${PROOF_ROUNDS}) — no cache lies…`,
            })
            await flushCardCaches()
            const proof = await remountVerifyEntries(IPOD_MOUNT, verify, {
              differentIpod: async () => !!(await differentIpodNow(IPOD_MOUNT)),
              maxPasses: 1,
              label: `proof-${round}`,
              isCancelled: () => syncCancelRequested,
              prepareSource,
            })
            verifyAttempts += proof.attempts
            if (proof.remountFailed) {
              console.warn(`sync-to-ipod: proof ${round} remount failed — treating as not proven (keeping last landed set, not wiping the catalog to 0)`)
              consecutiveFull = 0
              activityShortfall = true
              break
            }
            const lost = [...landedIds].filter((id) => !proof.landedIds.has(id))
            landedIds = proof.landedIds
            if (lost.length > 0) {
              console.error(`sync-to-ipod: ROULETTE — proof ${round} lost ${lost.length} song(s) that a prior remount claimed (now ${landedIds.size}/${syncTarget})`)
            }
            if (landedIds.size >= syncTarget && proof.landedIds.size >= verify.length) {
              consecutiveFull++
              console.log(`sync-to-ipod: proof ${round} full (${consecutiveFull} consecutive) — ${landedIds.size}/${syncTarget}`)
              if (consecutiveFull >= 2) {
                console.log(`sync-to-ipod: ROULETTE PROOF passed — ${landedIds.size}/${syncTarget} held across two remounts`)
                break
              }
              continue
            }
            consecutiveFull = 0
            const stillMissing = verify.filter((e) => !landedIds.has(e.id))
            if (stillMissing.length === 0) break
            await gapFillMissing(stillMissing, `GAP-FILL-proof-${round}`)
          }
        }
        // A single remount that says 500 is the cache lie. Skipping the proof
        // loop (cancel, empty verify) must not green a 500/500 either.
        if (syncOpts?.wipeFirst && !activitySetProven(consecutiveFull, landedIds.size, syncTarget)) {
          activityShortfall = true
          console.error(`sync-to-ipod: ROULETTE — ${landedIds.size}/${syncTarget} after ${consecutiveFull} consecutive full proof(s); refusing success (N means N)`)
        }

        const before = tracks.length
        const failedNow = tracks
          .filter((t) => !landedIds.has(t.id as number))
          .map((t) => ({
            id: t.id as number,
            title: String((t as Record<string, unknown>).title ?? ''),
            artist: String((t as Record<string, unknown>).artist ?? ''),
            path: String((t as Record<string, unknown>).path ?? ''),
          }))
        failedForReport = failedNow
        tracks = tracks.filter((t) => landedIds.has(t.id as number))
        verifiedLanded = tracks.length
        console.log(`sync-to-ipod: VERIFIED ${verifiedLanded}/${syncTarget} landed on the card after ${verifyAttempts} pass(es)${verifiedLanded !== before ? ` (dropped ${before - verifiedLanded} that never committed)` : ''} — DB will be built from the verified set`)
        if (syncOpts?.wipeFirst && verifiedLanded < syncTarget) {
          activityShortfall = true
          console.error(`sync-to-ipod: ACTIVITY SHORTFALL — asked for ${syncTarget}, card kept ${verifiedLanded}. Will write the honest catalog and report failure (N means N).`)
        }
      } else if (syncOpts?.wipeFirst) {
        // Activity sync on Mac MUST remount-verify. A cache-only "all present"
        // read is exactly how 500 → 103 / 421 / 238 happened with a green check.
        // Leave the journal so boot still nags until a proven sync lands.
        return {
          ok: false,
          error: `Could not remount-verify the activity set — refusing to trust the mount cache. Sync again without unplugging.`,
          copied, copyErrors, landed: 0, target: syncTarget, shortfall: syncTarget, verifyAttempts,
        }
      }
    }

    // Belt-and-suspenders (2026-08-11): even when remount-verify couldn't run
    // (or on non-Mac), never write an iTunesDB entry for a file that isn't
    // actually on the card. Activity sync is ALAC on a 120GB Mini — capacity
    // is fine; the lie is claiming 500 songs while the firmware only sees the
    // files that physically committed. Stat each destination; keep only those
    // present with a positive size. Prefer writtenById's expected size when we
    // have one.
    {
      // Sample rate, bitrate and length from the file that is on the iPod, not the master
      // (Brief 265 Part 3; ipod-file-stamps.ts). Probed once per file, remembered.
      const stampCache = createFileStampCache({ file: join(app.getPath('userData'), IPOD_FILE_STAMPS_FILE) })
      const convertCacheDir = join(app.getPath('userData'), 'sync-convert-cache')
      const restamped = await applyFileStamps(tracks, (t) => {
        const remembered = writtenById.get(t.id as number)
        const colonPath = String(t.path || '')
        const dst = remembered?.dstPath || (colonPath ? join(IPOD_MOUNT, tsaRelFromColon(colonPath, pathSep)) : undefined)
        return fileToStamp(dst, remembered?.srcPath, convertCacheDir)
      }, stampCache)
      await stampCache.flush()
      if (restamped > 0) console.log(`sync-to-ipod: stamped ${restamped} song(s) from the file on the iPod (sample rate, bitrate, length)`)
    }
    {
      const present: typeof tracks = []
      let sizeRewrites = 0
      for (const t of tracks) {
        const id = t.id as number
        const remembered = writtenById.get(id)
        const colonPath = String(t.path || '')
        if (!colonPath && !remembered) continue
        const dst = remembered?.dstPath
          || join(IPOD_MOUNT, tsaRelFromColon(colonPath, pathSep))
        try {
          const sz = (await stat(dst)).size
          if (sz <= 0) continue
          if (remembered && remembered.expectedSize > 0 && sz !== remembered.expectedSize) continue
          // Mini 1.4.1 indexes by mhit 0x24. library.json fileSize is often a
          // stale ALAC length over an AAC/smart-matched file on the card
          // (Beyond Me 31MB vs 7.5MB → Songs abort / roulette).
          const libSize = Number(t.fileSize) || 0
          t.fileSize = fileSizeForItunesDb(sz)
          if (libSize !== t.fileSize) sizeRewrites++
          t.sampleRate = sampleRateForItunesDb(t.sampleRate as number | undefined)
          present.push(t)
        } catch { /* missing on card */ }
      }
      if (present.length !== tracks.length) {
        console.warn(`sync-to-ipod: on-disk gate — keeping ${present.length}/${tracks.length} with real files on the card before DB write`)
        tracks = present
        verifiedLanded = tracks.length
      }
      if (sizeRewrites > 0) {
        console.log(`sync-to-ipod: stamped ${sizeRewrites} iTunesDB fileSize(s) from the card (not library.json)`)
      }
    }

    // Last word for activity wipe+rebuild: ANY path that ends below the picked
    // count (remount verify, on-disk gate, streamed skips, copy errors) is a
    // failed sync. Without this, the on-disk gate could shrink 500→238 and still
    // return ok:true — which is the "random Songs count every time" Jake sees.
    if (syncOpts?.wipeFirst && verifiedLanded < syncTarget) {
      activityShortfall = true
      console.error(`sync-to-ipod: ACTIVITY SHORTFALL (pre-DB) — asked for ${syncTarget}, have ${verifiedLanded} verified files`)
    }

    // Firmware listability: catalog N with Songs N-3 is the 497 class.
    // Fill empty title/artist so the writer cannot emit blank mhods; then
    // refuse success if any remaining row would not list.
    {
      for (const t of tracks) {
        if (!String(t.title || '').trim()) {
          const base = String(t.path || '').split(':').pop() || 'Unknown'
          t.title = base.replace(/\.[^.]+$/, '') || 'Unknown'
        }
        if (!String(t.artist || '').trim()) {
          t.artist = String(t.albumArtist || t.album || 'Unknown Artist')
        }
      }
      const unlistable = tracks.filter((t) => !ipodFirmwareWillList(t))
      if (unlistable.length > 0) {
        console.error(
          `sync-to-ipod: ${unlistable.length} track(s) Mini 1.4.1 will not list (497-of-500 class):`,
          unlistable.slice(0, 8).map((t) => `${t.artist} — ${t.title} (${t.path})`),
        )
        if (syncOpts?.wipeFirst) {
          activityShortfall = true
          for (const t of unlistable) {
            failedForReport.push({
              id: t.id as number,
              title: String(t.title ?? ''),
              artist: String(t.artist ?? ''),
              path: String(t.path ?? ''),
            })
          }
        }
      }
    }

    // The full-library tag-verification preflight that used to live here
    // was removed in 4.0.5. It read tags off every audio file on the
    // iPod every sync (~5 minutes over USB 2.0 on a 4500-track library)
    // for a safety net the codebase no longer needs:
    //   • smart-match (above) already tag-verifies tracks whose paths got
    //     rewritten to point at existing files on the iPod — that's the
    //     case the preflight was ACTUALLY catching most of the time
    //   • the post-sync fingerprint verifier (below, after the writer)
    //     silently self-heals path drift, fingerprint backfills, and
    //     audioMissing flags
    //   • the round-trip harness in core/tests/test_db_roundtrip.py
    //     guards against writer regressions at dev time
    // For the rare case of a directly-corrupted library.json, the user
    // can run core/tools/refresh_fingerprints.py to recompute every
    // fingerprint from disk on demand.

    // Switch the toolbar status to the writer phase — the
    // preflight is done; from here it's the iTunesDB rebuild + write
    // (sub-second) and then the post-sync verifier (seconds).
    // Physical catalog order: artist (The/A/An dropped), album, track.
    // The 2026-08-28 belief that Mini 1.4.1 lists Artists in this order was
    // disproved 2026-10-17 — the menus read the type-52 tables built in
    // core/db_reader.py _sort_indices. Kept: harmless, and
    // conformCatalogIdOrder re-mints ids against it. Playlists reference
    // dbids, so their order is untouched by construction.
    tracks = orderForIpodCatalog(tracks)

    await writeSyncJournal('db')
    sendToRenderer('sync-progress', {
      phase: 'db', current: 0, total: 1, title: 'Writing iTunesDB...',
    })
    {
      const other = await differentIpodNow(IPOD_MOUNT, false)
      if (other) {
        console.error(`sync-to-ipod: STOPPED before the song list — ${other}`)
        return { ok: false, error: other, copied, copyErrors }
      }
    }

    // Back up the iTunesDB on this Mac first: no backup, no catalog write
    // (Brief 265 Part 3; ipod-db-backup.ts). The files are already on the card;
    // refusing here leaves the old catalog describing the old files.
    const dbBackup = await backupItunesDb({ mount: IPOD_MOUNT, root: join(app.getPath('userData'), IPOD_DB_BACKUP_SUBDIR) })
    if (!dbBackup.ok) {
      console.error(`sync-to-ipod: ${backupRefusal(dbBackup.reason)}`)
      return { ok: false, error: backupRefusal(dbBackup.reason), copied, copyErrors }
    }
    if (dbBackup.dir) console.log(`sync-to-ipod: iTunesDB backed up to ${dbBackup.dir}`)

    // Backup existing iTunesDB on the card (template + recovery).
    const ipodDb = join(IPOD_MOUNT, 'iPod_Control', 'iTunes', 'iTunesDB')
    try {
      await copyFile(ipodDb, ipodDb + '.bak')
    } catch (err) {
      console.error('Backup iTunesDB failed:', err)
    }

    // Build the catalog on the Mac, then copy it to the CF the same way as
    // audio. Writing Python straight onto /Volumes/JAKETUNES is how a
    // "500-row catalog" lived in the mount cache and never on the card
    // (Jake 2026-08-16). Mini Songs was 450.
    const localDb = join(app.getPath('temp'), `jaketunes-itunesdb-${process.pid}`)
    const scriptPath = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'core/db_reader.py')
    // Album covers (2026-11-18): each song carries the app's own cover file;
    // db_reader builds ArtworkDB + .ithmb here on the Mac for a colour iPod
    // only (core/ipod_artwork.py), and leaves this folder empty for a mini.
    const localArt = join(app.getPath('temp'), `jaketunes-artwork-${process.pid}`)
    // This iPod's own state folder, as the activity engine passes it: its thumbnail cache and the
    // model remembered for it (a list iPod syncs here too, so a colour one did get no covers).
    const artArgs = await prepareArtworkArgs(tracks, testing.resolveArtworkFile ?? resolveArtworkFile, localArt,
      (line) => console.log(`sync-to-ipod: ${line}`),
      { ipodStateDir: syncStateDir, usbFamily: () => artworkFamilyByUsb(IPOD_MOUNT, deviceProbe.usb) })
    // Hebrew names become English (or readable Latin) in the song list only: no iPod draws
    // Hebrew (2026-12-13, ipod-hebrew-names.ts). `tracks` itself keeps its names.
    const ipodNames = await readIpodNameTranslations(STATE_DIR)
    return await new Promise((resolve) => {
      const input = JSON.stringify({ tracks: namesForIpodDatabase(tracks, ipodNames), playlists, masterName: ipodName })
      const py = spawn(PYTHON_CMD ?? 'python3', [
        scriptPath, '--write', localDb, '--template', ipodDb, '--ipod-root', IPOD_MOUNT,
        ...artArgs,
      ], { env: pythonEnv() })
      py.on('error', (err: Error) => {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          resolve({ ok: false, error: PYTHON_INSTALL_HINT, copied, copyErrors })
        } else {
          resolve({ ok: false, error: safeIpcError(err, 'tool-failed'), copied, copyErrors })
        }
      })
      // EPIPE-safe stdin write. User hit a main-process crash on 4.1.3
      // right after a sync — almost certainly this write or a debounced
      // post-sync child died with no listener on stdin's 'error', so the
      // EPIPE escalated to an Uncaught Exception. Same pattern below.
      py.stdin.on('error', (err) => {
        resolve({ ok: false, error: `stdin write failed: ${safeIpcError(err, 'tool-failed')}`, copied, copyErrors })
      })
      try {
        py.stdin.write(input)
        py.stdin.end()
      } catch (err) {
        resolve({ ok: false, error: `stdin write threw: ${safeIpcError(err, 'tool-failed')}`, copied, copyErrors })
      }

      let stderr = ''
      let stdout = ''
      py.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
      py.stderr.on('data', (d: Buffer) => { stderr += d.toString() })

      py.on('close', async (code: number) => {
        console.log('sync-to-ipod stderr:', stderr)
        // The song list was built on this Mac, which takes a while: still the same iPod?
        const otherNow = await differentIpodNow(IPOD_MOUNT, false)
        if (otherNow) {
          console.error(`sync-to-ipod: STOPPED before the song list went on — ${otherNow}`)
          try { await unlink(localDb) } catch { /* temp */ }
          resolve({ ok: false, error: otherNow, copied, copyErrors })
          return
        }
        if (code === 0) {
          // ── FIRMWARE ID ORDER (2026-09-07) ────────────────────────────
          // Mini 1.4.1 finds songs by BINARY SEARCH over the mhit array
          // keyed on the 32-bit id — records must ascend in id order or
          // lookups silently fail and songs vanish from About (the
          // 819-of-1000 saga, ipod-catalog-order.ts). The activity engine
          // has conformed since 2fc09ad; the full-library path never did,
          // and library order is NOT id order, so a whole-library catalog
          // shipped mis-ordered. Same post-pass, same failure semantics:
          // on refusal the previous catalog is left untouched.
          const conform = await conformCatalogIdOrder(localDb)
          if (!conform.ok) {
            await retireScratch(IPOD_MOUNT, 'catalog order conform failed')
            try { await unlink(localDb) } catch { /* temp */ }
            resolve({
              ok: false,
              error: `The catalog could not be conformed to firmware id order (${conform.error}). The previous catalog is untouched. Sync again.`,
              copied, copyErrors,
            })
            return
          }
          console.log(`sync-to-ipod: ${conform.summary}`)
          // ── WHAT THIS KIND OF IPOD ASKS OF ITS SONG LIST (Brief 270 D) ──
          // Done to the file on this Mac, after the ids are final and before its md5 is
          // taken. Nothing for every kind that syncs today (ipod-song-list-finish.ts). A
          // refusal stops here: the list on the iPod is the one it had.
          if (finishThisSongList) {
            const finished = await finishThisSongList(localDb, tracks.length)
            if (!finished.ok) {
              console.error(`sync-to-ipod: song list not finished for this iPod (${finished.why}): ${finished.detail}`)
              await retireScratch(IPOD_MOUNT, 'song list finish refused')
              try { await unlink(localDb) } catch { /* temp */ }
              resolve({ ok: false, error: finished.error, copied, copyErrors })
              return
            }
            if (finished.did !== 'nothing') console.log(`sync-to-ipod: ${finished.summary}`)
          }
          // ── CATALOG LAYOUT PASS (2026-08-15, the 79-of-500 night) ─────────
          // Every existing gate below verifies the catalog's CONTENT; none of
          // them see its LAYOUT. The writer's output lands in whatever holes
          // the activity churn left in the FAT — measured at NINE fragments —
          // and the Mini's firmware walks the chain, dies partway, and shows
          // a different count each sync (79/12/471). Rewrite the identical
          // bytes as one contiguous run BEFORE the readback gates, so the
          // artifact they verify is the artifact that ships. On verification
          // failure the worker restores the writer's original and the sync
          // FAILS here — a fragmented-but-correct catalog must never be
          // silently replaced by a torn one.
          const contig = await ensureContiguousDb(localDb, PYTHON_CMD ?? 'python3')
          console.log(`sync-to-ipod: ${contig.summary}`)
          if (!contig.ok) {
            await retireScratch(IPOD_MOUNT, 'catalog contiguity failed')
            try { await unlink(localDb) } catch { /* temp */ }
            resolve({
              ok: false,
              error: `The catalog was written but could not be laid down as one piece and verified (${contig.error}). The previous catalog is untouched. Sync again.`,
              copied, copyErrors,
            })
            return
          }
          // Covers onto the card before the catalog (a no-op for a mini).
          // Never fails the sync: see ipod-artwork.ts.
          // Except a Classic's: it finds each cover by a number in the song's own record,
          // handed out afresh each sync, so its covers and its song list must be the same
          // sync's. Its old index comes off now; its new covers go on once the list is proven.
          const coversAfterList = artArgs.length > 0 && coversFollowSongList(stdout)
          try {
            if (await differentIpodNow(IPOD_MOUNT)) throw new Error(IPOD_CHANGED_LINE)
            const art = coversAfterList ? await retireCoversIndex(IPOD_MOUNT) : await installArtworkOnIpod(localArt, IPOD_MOUNT)
            console.log(`sync-to-ipod: ${art.summary}`)
          } catch (artErr) {
            console.warn('sync-to-ipod: artwork install failed (non-fatal):', artErr)
          }
          if (!coversAfterList) await clearLocalArtwork(localArt)
          sendToRenderer('sync-progress', {
            phase: 'db', current: 1, total: 1, title: 'iTunesDB written',
          })

          // ──────────── POST-SYNC FINGERPRINT VERIFIER ────────────
          // Quietly verify that the tracks whose paths just changed in
          // this sync still resolve to the audio they're supposed to,
          // and backfill audioFingerprint for any track that doesn't
          // have one yet. Identity-based check (sha1 of first 256KB +
          // duration), no text matching, never deletes — the only
          // outputs are: (a) backfill a fingerprint, (b) silently
          // rewrite a path if the right audio is found elsewhere on the
          // iPod, or (c) flag audioMissing for the UI. Restricted to
          // the tracks we just touched so it stays cheap (a typical
          // sync rewrites <100 paths and copies <100 files).
          const verifyIds = new Set<number>()
          for (const r of pathRewrites) verifyIds.add(r.id)
          // Find the IDs of newly-copied tracks too. We re-derive them
          // from the tracks array by colon path — toCopy didn't carry
          // ids. (toCopy items are in 1:1 order with the candidates
          // pushed earlier, but reconstructing that mapping is more
          // fragile than just scanning here.)
          const ipodColonsCopied = new Set(toCopy.map(c => {
            // ipod path back to colon form
            const rel = c.ipod.slice(IPOD_MOUNT.length + 1)
            return ':' + rel.split(pathSep).join(':')
          }))
          for (const t of tracks) {
            if (ipodColonsCopied.has(String(t.path || ''))) verifyIds.add(t.id as number)
          }
          let verificationUpdates: VerifyTrackUpdate[] = []
          if (verifyIds.size > 0) {
            const inputs: VerifyTrackInput[] = tracks
              .filter(t => verifyIds.has(t.id as number))
              .map(t => ({
                id: t.id as number,
                path: String(t.path || ''),
                duration: Number(t.duration || 0),
                audioFingerprint: typeof t.audioFingerprint === 'string' ? t.audioFingerprint : undefined,
                audioMissing: t.audioMissing === true,
              }))
            try {
              // Every root that can hold audio — including library.streamRoot.
              // This call used to pass only [iPod, local], so a track kept solely
              // on the NAS resolved nowhere and got stamped audioMissing by a
              // routine iPod sync. That is how a clean file ended up wearing a
              // warning badge.
              verificationUpdates = await verifyAndHealTracks(inputs, await candidateMusicMounts())
              const healedPaths = verificationUpdates.filter(u => u.path).length
              const backfilled = verificationUpdates.filter(u => u.audioFingerprint).length
              const flagged = verificationUpdates.filter(u => u.audioMissing).length
              if (healedPaths || backfilled || flagged) {
                console.log(`sync-to-ipod: post-sync verifier — ${healedPaths} path heal${healedPaths === 1 ? '' : 's'}, ${backfilled} fingerprint backfill${backfilled === 1 ? '' : 's'}, ${flagged} flagged audioMissing`)
              }
            } catch (verr) {
              console.warn('sync-to-ipod: post-sync verifier crashed (non-fatal):', verr)
            }
          }

          // Post-sync iPod orphan cleanup — delete audio files on the device
          // whose basename is not referenced by library.json (identity-safe).
          // Activity wipe+rebuild already emptied Music. Deleting more files
          // AFTER the catalog is written is how a sealed 500 becomes 492 on
          // the Mini. TSA holds the set until the next explicit Activity Sync.
          let ipodOrphansDeleted = 0
          if (!syncOpts?.wipeFirst) {
          try {
            const ipodMusicRoot = join(IPOD_MOUNT, 'iPod_Control', 'Music')
            // Deletes every song file the list doesn't name: only ever on the iPod that was checked.
            if (await differentIpodNow(IPOD_MOUNT, false)) throw new Error(IPOD_CHANGED_LINE)
            const ipodResult = await cleanOrphansOnMusicRoot(ipodMusicRoot, tracks as Array<{ path?: string }>, syncRunStartMs)
            ipodOrphansDeleted = ipodResult.deleted
            if (ipodOrphansDeleted > 0) {
              console.log(`sync-to-ipod: cleaned ${ipodOrphansDeleted} iPod orphan file(s), freed ${(ipodResult.bytesFreed / 1e9).toFixed(2)} GB`)
            }
            if (ipodResult.protected > 0) {
              console.warn(`sync-to-ipod: orphan cleanup PROTECTED ${ipodResult.protected} freshly-written file(s) from deletion — the shrinking-iPod bug would have eaten these`)
            }
          } catch (ipodOrphErr) {
            console.warn('sync-to-ipod: iPod orphan cleanup failed (non-fatal):', ipodOrphErr)
          }
          } else {
            console.log('sync-to-ipod: TSA — skipping post-catalog orphan deletes on activity rebuild (the wipe was the cleanup)')
          }

          // Copy the local catalog onto the CF and prove it the same way as
          // audio: F_FULLFSYNC + two cold remounts. A parse of 500 from the
          // mount cache is not the Mini.
          sendToRenderer('sync-progress', {
            phase: 'db', current: 1, total: 1,
            title: `Putting the ${syncTarget}-song catalog on the card…`,
          })
          const localMd5 = contig.md5
          const localBytes = contig.bytes
          let catalogConsecutive = 0
          let readback: { tracks: Array<Record<string, unknown>>; playlists?: unknown[] } | null = null
          // Both paths demand the SAME proof — two CONSECUTIVE cold-remount
          // matches (catalogOnCardProven). What differed was the budget: the
          // activity rebuild got 4 rounds to find them, the full mirror got
          // exactly 2, so a single transient read was fatal with no round
          // left to retry. Measured 2026-09-07: this volume is 249 GB of
          // FAT32 under fskit and diskarbitrationd took 8.6 s to finish one
          // mount ("mounted disk, ongoing" 23:52:50.158 → "success"
          // 23:52:58.749). A read landing in that window burned one of the
          // only two rounds and the sync refused a catalog that was in fact
          // correct on the card — verified independently afterwards, GREEN,
          // 10,645 records, zero id inversions. Same budget for both paths;
          // the bar to clear is unchanged.
          const CATALOG_PROOF_ROUNDS = 4
          for (let round = 1; round <= CATALOG_PROOF_ROUNDS; round++) {
            if (catalogConsecutive === 0) {
              try {
                if (await differentIpodNow(IPOD_MOUNT)) {
                  try { await unlink(localDb) } catch { /* temp */ }
                  resolve({ ok: false, error: IPOD_CHANGED_LINE, copied, copyErrors })
                  return
                }
                await copyFile(localDb, ipodDb)
                const conf = await confirmWriteOnCard(localDb, ipodDb)
                if (!conf.ok) {
                  console.error(`sync-to-ipod: catalog copy not confirmed (${conf.reason})`)
                  continue
                }
              } catch (copyErr) {
                console.error('sync-to-ipod: catalog copy onto the card failed:', copyErr)
                continue
              }
            }
            await retireScratch(IPOD_MOUNT, 'after catalog copy')
            const flush = await remountVolume(IPOD_MOUNT)
            if (!flush.ok) {
              await retireScratch(IPOD_MOUNT, 'remount failed after catalog copy')
              try { await unlink(localDb) } catch { /* temp */ }
              resolve({
                ok: false,
                error: `The catalog file never made it onto the card — remount failed (${flush.error}). The Mini does not have ${syncTarget} songs. Do not unplug — sync again.`,
                copied, copyErrors, target: syncTarget, landed: 0, shortfall: syncTarget, verifyAttempts,
              })
              return
            }
            await retireScratch(IPOD_MOUNT, 'after remount')
            let onCard: Buffer
            try {
              onCard = await readFile(ipodDb)
            } catch {
              catalogConsecutive = 0
              continue
            }
            const cardMd5 = createHash('md5').update(onCard).digest('hex')
            try {
              readback = await readIpodDatabase() as { tracks: Array<Record<string, unknown>>; playlists?: unknown[] }
            } catch {
              catalogConsecutive = 0
              continue
            }
            const match = catalogBytesMatch({
              onCardBytes: onCard.length,
              localBytes,
              onCardMd5: cardMd5,
              localMd5,
              trackCount: readback.tracks.length,
              target: syncTarget,
            })
            console.log(`sync-to-ipod: catalog proof ${round}/${CATALOG_PROOF_ROUNDS} — card ${onCard.length}b md5 ${cardMd5.slice(0, 8)} tracks=${readback.tracks.length} vs local ${localBytes}b md5 ${localMd5.slice(0, 8)} target=${syncTarget} match=${match}`)
            if (match) {
              catalogConsecutive++
              if (catalogOnCardProven(catalogConsecutive, match)) {
                console.log(`sync-to-ipod: catalog ON CARD — ${syncTarget} tracks, ${localBytes} bytes, held across two remounts`)
                break
              }
            } else {
              catalogConsecutive = 0
            }
          }
          try { await unlink(localDb) } catch { /* temp */ }
          if (!readback || !catalogOnCardProven(catalogConsecutive, catalogConsecutive >= 2)) {
            resolve({
              ok: false,
              error: `The ${syncTarget}-song catalog never committed to the card. Mac cache is not the Mini — that is how Songs became 450. Not calling this done. Sync again without unplugging.`,
              copied, copyErrors, target: syncTarget, landed: 0, shortfall: syncTarget, verifyAttempts,
            })
            return
          }
          if (coversAfterList) {
            // The song list these covers were numbered for is on the card: now the covers. If
            // they don't all land, no index is left: no covers rather than wrong ones.
            try {
              if (await differentIpodNow(IPOD_MOUNT)) throw new Error(IPOD_CHANGED_LINE)
              const art = await installArtworkOnIpod(localArt, IPOD_MOUNT)
              console.log(`sync-to-ipod: ${art.summary}`)
              if (!art.installed) console.log(`sync-to-ipod: ${(await retireCoversIndex(IPOD_MOUNT)).summary}`)
              // These went on after the song list's last remount: push them to the card now.
              else await flushCardCaches()
            } catch (artErr) {
              console.warn('sync-to-ipod: artwork install failed (non-fatal):', artErr)
            }
            await clearLocalArtwork(localArt)
          }

          // ── DEVICE-TRUTH READBACK — catalog bytes already proven on the CF.
          try {
            const onDevice = readback.tracks.length
            if (onDevice !== tracks.length) {
              console.error(`sync-to-ipod: READBACK MISMATCH — wrote ${tracks.length} tracks, device catalog answers ${onDevice}`)
              resolve({
                ok: false,
                error: `Your songs are fine — ${verifiedLanded || copied} of ${tracks.length} are verified on the iPod. What failed is the CATALOG (the iPod's table of contents): it lists ${onDevice}. Sync again to rewrite it — no music needs re-copying.`,
                copied, copyErrors,
              })
              return
            }
            // 2026-07-21: the catalog is NOT enough — Jake's device kept
            // showing fewer songs than a 1000-record catalog because the
            // FILES were being deleted out from under it.
            // 2026-08-16: do NOT prove existence with readdir. fskit returns
            // partial listings; 4 hidden names became "device will show 496",
            // then Mini Songs was 450 because firmware aborts the index on
            // ghosts + leftover Play Counts — it does not subtract 4.
            // Stat each catalog dest the way copy-verify does.
            const missingRows: Array<{ title: string; artist: string; path: string }> = []
            for (const t of readback.tracks as Array<{ path?: string; title?: string; artist?: string }>) {
              const colon = String(t.path || '')
              const abs = colon ? join(IPOD_MOUNT, tsaRelFromColon(colon, pathSep)) : ''
              try {
                if (!colon) throw new Error('no-path')
                const sz = (await stat(abs)).size
                if (sz <= 0) throw new Error('empty')
              } catch {
                missingRows.push({
                  title: String(t.title || ''),
                  artist: String(t.artist || ''),
                  path: colon,
                })
              }
            }
            if (missingRows.length > 0) {
              const sample = missingRows.slice(0, 8)
                .map((r) => `${r.artist} — ${r.title} (${r.path})`)
                .join('; ')
              console.error(`sync-to-ipod: FILE READBACK — ${missingRows.length}/${onDevice} catalog dests failed stat: ${sample}`)
              await writeSyncReport({
                syncedAt: new Date().toISOString(), target: syncTarget,
                landed: onDevice - missingRows.length, shortfall: missingRows.length,
                verifyPasses: verifyAttempts, copied, copyErrors,
                failed: missingRows.slice(0, 40).map((r, i) => ({
                  id: i, title: r.title, artist: r.artist, path: r.path,
                })),
              })
              resolve({
                ok: false,
                error: `Sync verify failed: ${missingRows.length} of ${onDevice} catalog songs are not on the card at the path the Mini will open. Firmware 1.4.1 aborts Songs (450 of 500), it does not skip ${missingRows.length}. ${sample}`,
                copied, copyErrors, target: syncTarget,
                landed: onDevice - missingRows.length,
                shortfall: missingRows.length, verifyAttempts,
              })
              return
            }
            const musicRoot = join(IPOD_MOUNT, 'iPod_Control', 'Music')
            const onDiskFiles = await walkAudioFilesUnder(musicRoot)

            // ── FIRMWARE-SEMANTIC GATE ─────────────────────────────────────
            // Counts + paths + byte sizes do NOT prove the Mini will expose a
            // song. Firmware 1.4.1 silently filters mhit rows with invalid audio
            // facts (observed live: 500 rows/files, but four rows carried
            // bitrate=0, sampleRate=0, mediatype=0 and only 496 appeared).
            // Run the independent validator against the cold-remounted DB before
            // success. This checker deliberately shares no parser code with the
            // writer, so a writer regression cannot validate itself.
            const semanticScript = join(
              app.isPackaged ? process.resourcesPath : app.getAppPath(),
              'core/tools/itdb_verify.py',
            )
            const semantic = await new Promise<{ ok: boolean; output: string }>((done) => {
              const check = spawn(PYTHON_CMD ?? 'python3', [
                semanticScript,
                ipodDb,
                '--root', IPOD_MOUNT,
                '--expect', String(syncTarget),
              ], { env: pythonEnv() })
              let output = ''
              check.stdout.on('data', (d: Buffer) => { output += d.toString() })
              check.stderr.on('data', (d: Buffer) => { output += d.toString() })
              check.on('error', (err: Error) => done({ ok: false, output: safeIpcError(err, 'tool-failed') }))
              check.on('close', (checkCode: number) => done({ ok: checkCode === 0, output }))
            })
            if (!semantic.ok) {
              console.error(`sync-to-ipod: FIRMWARE SEMANTIC VALIDATION FAILED:\n${semantic.output}`)
              await writeSyncReport({
                syncedAt: new Date().toISOString(), target: syncTarget,
                landed: 0, shortfall: syncTarget, verifyPasses: verifyAttempts,
                copied, copyErrors,
                failed: [{ id: 0, title: 'iTunesDB semantic validation failed', artist: '', path: '' }],
              })
              resolve({
                ok: false,
                error: `The ${syncTarget} files are safely on the iPod, but its catalog contains firmware-invalid song records. JakeTunes refused to claim success. Sync again to rebuild the catalog; restarting the iPod cannot repair this.`,
                copied, copyErrors, target: syncTarget, landed: 0,
                shortfall: syncTarget, verifyAttempts,
              })
              return
            }
            console.log(`sync-to-ipod: firmware-semantic validation GREEN for all ${syncTarget} tracks`)
            console.log(`sync-to-ipod: readback verified — ${onDevice} catalog records, all ${onDiskFiles.length} files present on disk`)

            // ── TSA (2026-08-15) — every boarded identity on the card, in the
            // catalog, and listable. 492/497/79 after a green N/N is a hold,
            // not a near-miss. Plug-in must not auto-repair; this seal is the
            // set that has to stay until the next explicit Activity Sync.
            // Screen here; write the seal only after the on-device count check
            // so a short catalog cannot leave a lying seal on disk.
            if (syncOpts?.wipeFirst) {
              sendToRenderer('sync-progress', {
                phase: 'verify', current: 1, total: 1,
                title: `TSA — inspecting all ${syncTarget} songs by identity…`,
              })
              const byId = new Map(tracks.map((t) => [Number(t.id), t]))
              for (const p of tsaBoarded) {
                const t = byId.get(p.id)
                if (t) {
                  p.destPath = tsaNormalizeColonPath(String(t.path || p.destPath))
                  p.title = String(t.title || p.title)
                  p.artist = String(t.artist || p.artist)
                  const remembered = writtenById.get(p.id)
                  p.expectedSize = remembered?.expectedSize || Number(t.fileSize) || p.expectedSize
                } else {
                  p.destPath = tsaNormalizeColonPath(p.destPath)
                }
              }
              const onCard = new Map<string, number>()
              for (const p of tsaBoarded) {
                const remembered = writtenById.get(p.id)
                const dest = remembered?.dstPath
                  || join(IPOD_MOUNT, tsaRelFromColon(p.destPath, pathSep))
                try {
                  onCard.set(p.destPath, (await stat(dest)).size)
                } catch { /* missing — TSA holds */ }
              }
              const catalogPaths = new Set(
                (readback.tracks as Array<{ path?: string }>).map((t) => tsaNormalizeColonPath(String(t.path || ''))),
              )
              const screen = tsaScreen({ boarded: tsaBoarded, onCard, catalogPaths })
              activityTsaScreen = screen
              if (!tsaAllClear(tsaBoarded.length, screen.cleared.length, screen.held.length) || tsaBoarded.length !== syncTarget) {
                const sample = screen.held.slice(0, 8)
                  .map((h) => `${h.artist} — ${h.title} (${h.reason})`)
                  .join('; ')
                console.error(`sync-to-ipod: TSA HELD ${screen.held.length}/${tsaBoarded.length} (target ${syncTarget}): ${sample}`)
                await writeSyncReport({
                  syncedAt: new Date().toISOString(), target: syncTarget,
                  landed: screen.cleared.length, shortfall: Math.max(screen.held.length, syncTarget - screen.cleared.length),
                  verifyPasses: verifyAttempts, copied, copyErrors,
                  failed: screen.held.slice(0, 40).map((h) => ({
                    id: h.id, title: h.title, artist: h.artist, path: h.destPath,
                  })),
                })
                resolve({
                  ok: false,
                  error: `TSA held ${Math.max(screen.held.length, syncTarget - screen.cleared.length)} of ${syncTarget} songs — the Mini would not show ${syncTarget}. ${sample}`,
                  copied, copyErrors, target: syncTarget,
                  landed: screen.cleared.length,
                  shortfall: Math.max(screen.held.length, syncTarget - screen.cleared.length), verifyAttempts,
                })
                return
              }
            }

            // ── DEBRIS REPORT (2026-08-15) — report-only, deletes NOTHING ──
            // The raw FAT walk that night found ~431 unreferenced audio files
            // plus .XXXXXX staging temps and a stray .flac accumulated on the
            // card. That churn is what shreds free space, and shredded free
            // space is where the next catalog gets fragmented. Deletion stays
            // a deliberate act (per the destructive-ops rule) — this makes the
            // pile VISIBLE on every sync instead of discoverable only by
            // forensics at 3am. Identity source: the catalog just verified.
            {
              const referenced = new Set<string>()
              for (const t of readback.tracks as Array<{ path?: string }>) {
                const bn = (t.path || '').split(/[/:\\]/).pop() || ''
                if (bn) referenced.add(bn.toLowerCase())
              }
              const debris = onDiskFiles.filter((f) => {
                const bn = (f.split(/[/\\]/).pop() || '').toLowerCase()
                return bn && !referenced.has(bn)
              })
              // Staging temps (.name.XXXXXX) are dotfiles with a non-audio
              // final extension, so walkAudioFilesUnder never sees them —
              // they need their own sweep or this count reads 0 forever.
              let staging = 0
              try {
                const { readdir } = await import('fs/promises')
                for (const fdir of await readdir(musicRoot, { withFileTypes: true })) {
                  if (!fdir.isDirectory()) continue
                  for (const name of await readdir(join(musicRoot, fdir.name))) {
                    if (/^\..+\.[A-Za-z0-9]{6}$/.test(name)) staging++
                  }
                }
              } catch { /* report-only — never fail a sync over a count */ }
              if (debris.length > 0 || staging > 0) {
                console.warn(`sync-to-ipod: DEBRIS — ${debris.length} unreferenced audio file(s) + ${staging} staging temp(s) on the card. Examples: ${debris.slice(0, 3).map((f) => f.split('/').pop()).join(', ') || '(temps only)'}`)
              } else {
                console.log('sync-to-ipod: no debris — every file on the card is referenced by the catalog')
              }
            }
            // Activity wipe+rebuild: catalog matching the partial landed set is
            // still a FAILED sync if it's under the pick (489 of 500).
            if (syncOpts?.wipeFirst && onDevice < syncTarget) {
              resolve({
                ok: false,
                error: `Only ${onDevice} of ${syncTarget} songs stuck on the iPod — the card is still dropping writes (roulette). Catalog matches what landed. Sync again, or reformat the card if this keeps happening.`,
                copied, copyErrors,
                target: syncTarget,
                landed: onDevice,
                shortfall: syncTarget - onDevice,
                verifyAttempts,
              })
              return
            }
            // Seal only after the on-device count is the boarded N. A seal
            // written earlier is how a short catalog could look "done."
            if (syncOpts?.wipeFirst) {
              const screen = activityTsaScreen
              if (
                activityShortfall
                || !screen
                || tsaBoarded.length !== syncTarget
                || !tsaAllClear(tsaBoarded.length, screen.cleared.length, screen.held.length)
              ) {
                resolve({
                  ok: false,
                  error: `Activity set of ${syncTarget} did not clear TSA (${screen?.cleared.length ?? 0} cleared). Not calling this a success.`,
                  copied, copyErrors, target: syncTarget,
                  landed: screen?.cleared.length ?? verifiedLanded,
                  shortfall: syncTarget - (screen?.cleared.length ?? verifiedLanded),
                  verifyAttempts,
                })
                return
              }
              const seal = tsaSealFromScreen(screen, new Date().toISOString())
              if (!seal || seal.target !== syncTarget) {
                resolve({
                  ok: false,
                  error: `Activity set of ${syncTarget} cleared the lane but TSA could not build a seal. Sync again.`,
                  copied, copyErrors, target: syncTarget, landed: screen.cleared.length,
                  shortfall: 0, verifyAttempts,
                })
                return
              }
              try {
                await writeTsaSealFile(seal)
                activityTsaSealed = true
                console.log(`sync-to-ipod: TSA sealed ${seal.target} songs — plug-in will inspect, not auto-sync`)
                try {
                  await writeLastSyncManifest({
                    syncedAt: seal.sealedAt,
                    status: 'sealed',
                    sealed: true,
                    count: seal.target,
                    tracks: seal.passengers.map((p) => ({ id: p.id, destPath: p.destPath, identity: p.identity })),
                  })
                } catch (mErr) {
                  console.warn('sync-to-ipod: sealed, but last-sync-manifest update failed:', mErr)
                }
              } catch (sealErr) {
                console.error('sync-to-ipod: TSA seal write failed — refusing success:', sealErr)
                resolve({
                  ok: false,
                  error: `The ${syncTarget} songs are on the card but TSA could not seal the set (${sealErr instanceof Error ? sealErr.message : String(sealErr)}). Sync again without unplugging.`,
                  copied, copyErrors, target: syncTarget, landed: screen.cleared.length,
                  shortfall: 0, verifyAttempts,
                })
                return
              }
            }
            // Third pass: Mini may have rewritten Play Counts during this
            // readback window. iTunes deletes these every sync.
            await retireScratch(IPOD_MOUNT, 'readback third pass')
          } catch (rbErr) {
            console.warn('sync-to-ipod: readback failed (treating as sync failure):', rbErr)
            await retireScratch(IPOD_MOUNT, 'readback failed')
            resolve({
              ok: false,
              error: `Sync verify failed: could not read the iPod's catalog back (${rbErr instanceof Error ? rbErr.message : String(rbErr)}). Sync again before unplugging.`,
              copied, copyErrors,
            })
            return
          }

          const finalShortfall = Math.max(0, syncTarget - verifiedLanded)
          await writeSyncReport({
            syncedAt: new Date().toISOString(),
            target: syncTarget,
            landed: activityShortfall ? verifiedLanded : syncTarget,
            shortfall: activityShortfall ? finalShortfall : 0,
            verifyPasses: verifyAttempts,
            copied,
            copyErrors,
            failed: activityShortfall ? failedForReport : [],
          })
          resolve({
            ok: syncOpts?.wipeFirst
              ? tsaActivityOk({
                target: syncTarget,
                boarded: tsaBoarded.length,
                cleared: activityTsaScreen?.cleared.length ?? 0,
                held: activityTsaScreen?.held.length ?? 0,
                sealed: activityTsaSealed,
                shortfall: activityShortfall,
              })
              : !activityShortfall,
            copied, copyErrors,
            totalTracks: tracks.length,
            // Verified-count truth (2026-07-24): what the user picked vs what
            // actually committed to the card. shortfall>0 → the renderer shows an
            // honest banner instead of a false success. Activity wipe+rebuild
            // sets ok:false on shortfall so we never commit "N on the iPod"
            // when the card kept a random subset (103 / 421 / 238…).
            target: syncTarget,
            landed: verifiedLanded,
            shortfall: finalShortfall,
            verifyAttempts,
            error: (syncOpts?.wipeFirst
              ? !tsaActivityOk({
                target: syncTarget,
                boarded: tsaBoarded.length,
                cleared: activityTsaScreen?.cleared.length ?? 0,
                held: activityTsaScreen?.held.length ?? 0,
                sealed: activityTsaSealed,
                shortfall: activityShortfall,
              })
              : activityShortfall)
              ? (verifiedLanded < syncTarget
                ? `Only ${verifiedLanded} of ${syncTarget} songs actually stuck on the iPod after ${verifyAttempts} tries — the card keeps dropping writes. The catalog matches what landed; sync again (or reformat the card) to reach ${syncTarget}.`
                : `${verifiedLanded} files looked present but did not hold across two remounts — that is the N/N → 33 roulette. Not calling this a success. Sync again without unplugging.`)
              : undefined,
            ipodOrphansDeleted,
            ...(notConverted.length > 0 ? { notConverted } : {}),
            ...(notReplaced.length > 0 ? { notReplaced } : {}),
            ...(notUpdated.length > 0 ? { notUpdated } : {}),
            // Return ONLY the smart-match re-links so the renderer can update
            // library.json; converted / playable card names stay on the card.
            pathRewrites: libraryPathRewrites,
            // Fingerprint backfills, silent path heals, and audioMissing
            // flags from the post-sync verifier. Renderer applies these
            // as UPDATE_TRACKS so library.json reflects the verified
            // state on the next save.
            verificationUpdates,
          })
        } else {
          resolve({ ok: false, error: safeIpcError(`DB write failed (code ${code}): ${stderr}`, 'tool-failed'), copied, copyErrors })
        }
      })
      py.on('error', (err: Error) => {
        resolve({ ok: false, error: safeIpcError(err, 'tool-failed'), copied, copyErrors })
      })
    })
  }

  return {
    handleSyncToIpod,
    handleSyncIpodFromDevice,
    isSyncInFlight: () => syncInFlight,
    requestSyncCancel: (): { wasRunning: boolean } => {
      if (!syncInFlight) return { wasRunning: false }
      syncCancelRequested = true
      return { wasRunning: true }
    },
  }
}
