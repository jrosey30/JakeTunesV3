/**
 * Activity Sync — dedicated wipe+rebuild engine.
 *
 * This is NOT the full-library copy loop with extra gates. Activity Sync
 * of N (100 / 250 / 500 / 1000) is one pipeline:
 *
 *   1. Board N by identity. Streamed songs are probed on homemini, then
 *      staged one file at a time at copy. A streamed song the last sync's
 *      record proves is already on the card is not asked about until the
 *      swap plan says it must move (2026-11-08). Refuse dest collisions and blanks.
 *   2. Wipe Music until two consecutive empty listings.
 *   3. Copy every song (ALAC, or AAC if the convert toggle is on) + F_FULLFSYNC.
 *   4. Two consecutive remounts must show N files at the intended sizes.
 *   5. Build iTunesDB on the Mac. Copy it to the CF. Two remounts must
 *      show the same bytes, md5, and N rows. Never treat a cache parse as N.
 *   6. Retire Play Counts / OTG. TSA by identity. Seal only on all-clear.
 *
 * Success is Mini Songs === N, proven the same way for every target.
 * A shortfall does not write a catalog — that is how 500 became 486.
 *
 * Plug-in / restart cannot call this. origin must be activity-click
 * (enforced in ipod-sync-origin.ts before we run).
 */

import { cardTooSmall } from './ipod-card-fit.ts'
import { spawn } from 'child_process'
import { pythonEnv } from './python-env.ts'
import { createHash } from 'crypto'
import { appendFile, copyFile, mkdir, readFile, rename, stat, statfs, lstat, open, unlink, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { findIpodMount, isIpodMount, listMountPoints, PYTHON_CMD, PYTHON_INSTALL_HINT, remountVolume as platformRemountVolume } from './platform.ts'
import {
  activitySetProven,
  ACTIVITY_WIPE_EMPTY_STREAK,
  ACTIVITY_WIPE_MAX_PASSES,
  catalogBytesMatch,
  catalogOnCardProven,
  exceedsIpodPlayableCeiling,
  fileSizeForItunesDb,
  ipodFirmwareWillList,
  ipodPlayableDestPath,
  needsIpodAlacTranscode,
  sampleRateForItunesDb,
} from './ipod-reconcile.ts'
import {
  tsaActivityOk,
  tsaAllClear,
  tsaBoardPassenger,
  tsaDestCollisions,
  parseTsaSeal,
  tsaNormalizeColonPath,
  tsaRelFromColon,
  tsaScreen,
  tsaSealFromScreen,
  type TsaPassenger,
  type TsaScreen,
  type TsaSeal,
} from './ipod-sync-tsa.ts'
import { ensureContiguousDb as platformEnsureContiguousDb } from './ipod-db-contiguity.ts'
import { artworkOutcome, clearLocalArtwork, coversFollowSongList, installArtworkOnIpod, prepareArtworkArgs, retireCoversIndex, type ArtworkOutcome } from './ipod-artwork.ts'
import {
  confirmWriteOnCard,
  flushCardCaches,
  listIpodMusicFiles,
  remountVerifyEntries,
  retireIpodFirmwareScratch,
} from './ipod-sync-card.ts'
import { isAacConvertTransient, isAacEncoderMissing } from './aac-mirror-recipe.ts'
import { NOT_CONVERTED_AGAIN, deleteLandedRecord, landedVerdict, readLandedRecord, recipeFor, writeLandedRecord, type LandedCodec, type LandedEntry } from './ipod-landed-record.ts'

/** The plain reason a song wasn't converted when afconvert can't be used (Brief 265). */
export const NO_AAC_ENCODER = "Apple's AAC encoder isn't available on this Mac"
/** The check timed out on a busy Mac, twice: the encoder may be there, so never "isn't available" (Brief 266). */
export const AAC_ENCODER_SLOW = "Apple's AAC encoder didn't answer in time"
/** One song's AAC conversion failed on its own file (Brief 266). */
export const CONVERT_FAILED = "its audio couldn't be converted for the iPod"
/** It failed for the Mac's reasons (timed out, out of space): never called damaged (Brief 266). */
export const CONVERT_FAILED_THIS_TIME = "its new copy couldn't be made this time; the next sync tries again"
import { applyFileStamps, createFileStampCache, fileToStamp } from './ipod-file-stamps.ts'
import { backupItunesDb, backupRefusal, restoreItunesDbBackup } from './ipod-db-backup.ts'
import { safeIpcError } from './safe-ipc-error.ts'
import { wipeListingMatchesKeep, keepStreak } from './activity-keep.ts'
import {
  LAST_SYNC_MANIFEST_FILE,
  SWAP_MANIFEST_FORMAT,
  TSA_SEAL_FILE,
  catalogDigest,
  catalogIdsAscend,
  fullCopyLine,
  nextSwapHistory,
  swapBackstop,
  planSwap,
  proveCardForSwap,
  rowsMissingOnCard,
  stayVerdict,
  swapResultLine,
  swapTooBig,
  type CardState,
  type SwapCandidate,
  type SwapManifestRow,
  type SwapPlan,
  type SwapProof,
} from './ipod-swap-sync.ts'
import {
  NEW_TAG, ORIG_TAG, UNREADABLE_STOPS_BEFORE_FULL, catalogSizesByPath, deleteWavesJournal, nextWave, noRoomForReplacement, ownerOfSide, proveCardFromJournal,
  readWavesJournal, recoverFromJournal, sideName, waveReserveBytes, writeWavesJournal, type JournalRow, type WaveItem, type WavesJournal,
} from './ipod-replace-waves.ts'
import { startRoundTripGeneration } from './sync-engine/roundtrip.ts'
import { orderForIpodCatalog, conformCatalogIdOrder } from './ipod-catalog-order.ts'
import type { FinishSongListForSync, PreflightSongListForSync } from './ipod-song-list-finish.ts'
import { REWIPED_NOTE, dropKeptNote, swapKeptNote } from '../common/sync-failure-copy.ts'
import type { SyncConvertOptions } from './ipc/sync-ipc.ts'
import type { IpodModel } from '../common/ipod-covers.ts'
import {
  classifyActivitySyncTracks,
  classifyLocalLibraryFile,
  formatHomeminiPullRefuse,
  formatSyncSetFileRefuse,
} from './activity-boardable.ts'
import {
  diskWriteWouldBreachFloor,
  formatFreeSpaceRefuse,
  type StageTrackResult,
} from './ipod-sync-materialize.ts'
import {
  activitySongId, activityTrackCanBoard, leftOffSong, pickReplacementTracks, planListOnlyBoarding, queueActivityCandidates,
  whyActivityTrackCannotBoard, whyListTrackCannotBoard, listTrackCanBoard, type LeftOffSong,
} from './activity-fill.ts'
import { toSongId } from '../common/song-id.ts'
import { orderTracksForIpodTitleIndex, stampIpodSortArtist } from './ipod-artist-sort.ts'
import {
  CATALOG_TEMP_NAME, DROP_BACK_LINE, DROP_BACK_STEP_LINE, DROP_STEP_WORDS, DROP_WAITING_LINE, MAX_DROPS_PER_RUN,
  OLD_IPOD_PAUSE_EVERY_BYTES, OLD_IPOD_PAUSE_MS, PARTIAL_ON_CARD_FILE,
  adoptFromInflight, adoptFromPartial, buildInflightCard, buildPartialOnCard, cardFileFacts, cardWentAway, classifyCopyFailure,
  dropLogLine, errnoCode, failureCode, fileReadsWhole, filesSameBytes,
  identityKnown, pacesWrites, parseInflightCard, parsePartialOnCard, pauseUnlessCancelled, probeCardWrites,
  readCardIdentity as readCardIdentityFromCard, waitForSameIpod,
  type CardStep, type DropFacts, type IpodCardIdentity, type PartialRow,
} from './ipod-sync-drop.ts'
import { namesForIpodDatabase } from './ipod-hebrew-names.ts'

export interface ActivitySyncHost {
  pythonCmd: string
  pythonHint: string
  coreScript: (rel: string) => string
  tempDir: string
  stateDir: string
  /** Where the iTunesDB is backed up on this Mac before it is rewritten (ipod-db-backup.ts). Default: <stateDir>/itunesdb-backups. */
  dbBackupRoot?: string
  /** The sync-convert cache folder: a mirror there is probed for the DB stamps (ipod-file-stamps.ts). */
  convertCacheDir?: string
  /** Remembered file stamps (path + size + mtime). Default: a file in tempDir. */
  stampCacheFile?: string
  pid: number
  musicDir: string
  pathSep: '/' | '\\'
  isMac: boolean
  /** mode/summary: the swap-or-full decision and the result line (sync-progress-model.ts). */
  sendProgress: (p: { phase: string; current: number; total: number; title: string; mode?: 'swap' | 'full'; summary?: string }) => void
  isCancelled: () => boolean
  isStreamedTrackFile: (abs: string) => Promise<boolean>
  /** null = nothing to convert (copy as it is); a failed conversion throws (Brief 266). */
  buildAacMirror: (src: string, kbps: number, codec?: 'aac' | 'mp3') => Promise<string | null>
  buildIpodSafeAlacMirror: (src: string) => Promise<string | null>
  readIpodDatabase: () => Promise<{ tracks: Array<Record<string, unknown>>; playlists?: unknown[] }>
  /** English names for Hebrew ones, by exact original (ipod-hebrew-names.ts). Absent = none: Hebrew is still spelled out in Latin. */
  ipodNameTranslations?: () => Promise<Readonly<Record<string, string>>>
  writeJournal: (phase: string | null) => Promise<void>
  writeManifest: (payload: Record<string, unknown>) => Promise<void>
  writeSeal: (seal: TsaSeal) => Promise<void>
  clearSeal: () => Promise<void>
  writeReport: (r: {
    syncedAt: string
    target: number
    landed: number
    shortfall: number
    verifyPasses: number
    copied: number
    copyErrors: number
    failed: Array<{ id: number; title: string; artist: string; path: string }>
  }) => Promise<void>
  getDetectedMount: () => string | null
  setDetectedMount: (mount: string | null) => void
  /**
   * Is the iPod at this path still the one the sync's checks looked at (ipod-sync-binding.ts,
   * Brief 270)? null = yes. Set by the sync engine: the engine then writes only at the path it
   * is handed, never to "whatever iPod is there", and asks again before the card changes.
   */
  checkedIpodRefusal?: (mount: string | null) => Promise<string | null>
  /**
   * Once the sync is writing: is ANOTHER iPod at this path now? null = no (the checked one, or
   * none: a missing iPod is the drop handling's). The line to stop with otherwise. Asked before
   * every song and every step that changes the iPod.
   */
  differentIpodNow?: (mount: string, quick?: boolean) => Promise<string | null>
  /** Range probe. No bytes land on this Mac. A 404 is known before wipe. */
  probeHomeminiTrack: (trackId: number) => Promise<{ ok: boolean; error?: string; bytes?: number }>
  /** One song into a temp file. Caller must cleanup. The library symlink stays. */
  stageTrack: (colonPath: string, trackId: number) => Promise<StageTrackResult>
  /** Free bytes on the laptop volume. Used to refuse a pull under the 10 GB floor. */
  freeBytes: () => Promise<number>
  /** Next eligible library tracks when a boarded song cannot copy.
   *  Needed so 15 firmware-unlistable / dead-path rows do not shrink a
   *  1000-song request to 985. */
  loadReplacementTracks?: (excludeIds: Set<number>, needed: number) => Promise<Array<Record<string, unknown>>>
  /** The app's own cover file for (artist, album), or null (2026-11-18). Set:
   *  a colour iPod gets album art (core/ipod_artwork.py decides which iPods;
   *  a mini gets none). Unset: no art is looked for. */
  resolveArtworkFile?: (artist: string, album: string) => Promise<string | null>
  /** The cover family the plugged-in iPod's USB id names, when its SysInfo names no model
   *  (ipod-artwork.ts artworkFamilyByUsb). Unset: only what is remembered for the iPod. */
  artworkFamilyByUsb?: () => Promise<string | null>
  /** An iPod Classic: its cover family is what its USB id says, and nothing remembered counts. */
  artworkUsbDecides?: boolean
  /** Tests only: a fake card has no device node to unmount. Production leaves it unset. */
  remountVolume?: typeof platformRemountVolume
  /** Tests only: force the contiguity step to fail. Production leaves it unset. */
  ensureContiguousDb?: typeof platformEnsureContiguousDb
  /** Tests only: the card's free bytes (replacement waves). Production reads it with statfs. */
  cardFreeBytes?: (mount: string) => Promise<number | null>
  /** Tests only: the card's size in bytes. Production reads it with statfs. */
  cardCapacityBytes?: (mount: string) => Promise<number | null>
  /** Tests only: one song onto the card (a fake card fails it with EIO). Production: copyFile. */
  copyToCard?: (src: string, dst: string) => Promise<void>
  /** Tests only: who the card is (marker, SysInfo). Production reads the card. */
  readCardIdentity?: (mount: string) => Promise<IpodCardIdentity>
  /** Tests only: a clock and a sleep, so a two-minute wait runs in no time. */
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Tests only: other mounted iPods to look at while a dropped card is away. Production lists /Volumes. */
  otherIpodMounts?: () => Promise<string[]>
  /** Tests only: the write-and-read check on the card (a wedged mount). Production: probeCardWrites. */
  probeCard?: (mount: string) => Promise<boolean>
  /** Tests only: the new iTunesDB onto the card, under its temporary name. Production: copyFile. */
  copyCatalogToCard?: (src: string, dst: string) => Promise<void>
  /**
   * The step that makes the song list fit this kind of iPod (ipod-song-list-finish.ts), bound
   * to the iPod the sync checked. It is handed the list as built on this Mac, before it goes
   * on the iPod. Unset (tests, rigs): the list goes on as the writer made it.
   */
  finishSongList?: FinishSongListForSync
  /**
   * The same step's questions, asked before the iPod is touched (songListPreflight), bound to
   * the iPod the sync checked. Called once the copies this sync would put on are known, with
   * their sizes. Unset (tests, rigs): nothing is asked.
   */
  preflightSongList?: PreflightSongListForSync
}

export interface ActivitySyncInput {
  tracks: Array<Record<string, unknown>>
  playlists: Array<Record<string, unknown>>
  convertOptions?: SyncConvertOptions
  /** Explicit N (100/250/500/1000). Defaults to tracks.length. */
  requestedTarget?: number
  /** Extra eligible tracks the picker scored but did not board — copy replacements. */
  reserve?: Array<Record<string, unknown>>
  /** A list-only iPod (every iPod but the Original, 2026-11-07): the set is
   *  exactly these tracks. Nothing from the library or a reserve ever takes
   *  a seat; a song that can't go on is left off and named in `leftOff`, and
   *  the set lands that many fewer instead of refusing. */
  listOnly?: boolean
  /** The iPod's own name (its marker): written as the catalog's master playlist
   *  title, which is the name the iPod shows for itself (2026-11-07). */
  ipodName?: string
  /** The model homemini's list for this iPod names ('3g', 'mini', …), when this Mac has it.
   *  Only used when SysInfo can't tell which iPod it is (pacesWrites). */
  ipodModel?: IpodModel
}

export interface ActivitySyncResult {
  ok: boolean
  /** What happened to album covers (ipod-artwork.ts artworkOutcome); absent when the sync didn't build any. */
  artwork?: ArtworkOutcome
  copied: number
  /** Songs already on the card by identity + size, left in place (2026-09-19). */
  kept?: number
  copyErrors?: number
  error?: string
  cancelled?: boolean
  target?: number
  landed?: number
  shortfall?: number
  verifyAttempts?: number
  totalTracks?: number
  pathRewrites?: Array<{ id: number; newPath: string }>
  streamed?: number
  destCollisions?: number
  /** Songs whose audio could not be converted for the iPod (a damaged
   *  file, e.g. the 2026-10-10/11 ALAC imports). Skipped and replaced from
   *  reserve so N still means N — never the reason a whole sync stops. */
  unconvertible?: Array<{ id: number; title: string; artist: string }>
  /** List-only sets: what was asked for, and each song left off with why. */
  requested?: number
  leftOff?: LeftOffSong[]
  /** Songs whose new copy couldn't be made that kept their copy on the iPod, by title (Brief 266). */
  keptOldCopies?: string[]
  /** 'swap': only the songs that changed moved (2026-11-07). 'full': wiped and
   *  copied the whole set; fullReason says why in plain words. */
  mode?: 'swap' | 'full'
  fullReason?: string
  swap?: { out: number; in: number; stayed: number; changed: number }
  /** One plain line for the result: "Swapped 7 songs: 7 out, 7 in. 993 stayed." */
  summary?: string
}

export function bindActivityReplacements(
  getLibrary: () => Promise<{ tracks?: Array<Record<string, unknown>> }>,
  getIneligible: () => Promise<Set<number>>,
): NonNullable<ActivitySyncHost['loadReplacementTracks']> {
  return async (excludeIds, needed) => {
    const lib = await getLibrary()
    const picked = pickReplacementTracks(lib.tracks || [], excludeIds, needed, await getIneligible())
    if (picked.length > 0) {
      console.log(`activity-sync: library fallback offered ${picked.length} most-loved song(s) (starred, then most played) as last-resort replacements`)
    }
    return picked
  }
}

function fail(partial: Omit<ActivitySyncResult, 'ok'> & { error: string }): ActivitySyncResult {
  // copied is REQUIRED on ActivitySyncResult and partial carries it, so the
  // explicit key was dead (overwritten by the spread) and the ?? 0 was
  // unreachable. Diagnosed by the mobile session, landed here 2026-08-16
  // to clear the repo-wide type gate. NOT a behaviour change — and do not
  // reorder a default AFTER the spread; that WOULD be one.
  return { ok: false, ...partial }
}

/** The card has an iTunesDB to write on top of: a file that starts as one ('mhbd'). */
export async function cardHasSongListFile(mount: string): Promise<boolean> {
  try {
    const fh = await open(join(mount, 'iPod_Control', 'iTunes', 'iTunesDB'), 'r')
    try {
      const head = Buffer.alloc(4)
      const { bytesRead } = await fh.read(head, 0, 4, 0)
      return bytesRead === 4 && head.toString('latin1') === 'mhbd'
    } finally { await fh.close() }
  } catch { return false }
}

async function spawnPythonJson(python: string, args: string[], stdin: string): Promise<{ code: number; stdout: string; stderr: string; err?: Error }> {
  return await new Promise((resolve) => {
    const py = spawn(python, args, { env: pythonEnv() })
    let stdout = ''
    let stderr = ''
    py.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    py.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
    py.on('error', (err: Error) => resolve({ code: -1, stdout, stderr, err }))
    py.stdin.on('error', (err: Error) => resolve({ code: -1, stdout, stderr, err }))
    py.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }))
    try {
      py.stdin.write(stdin)
      py.stdin.end()
    } catch (err) {
      resolve({ code: -1, stdout, stderr, err: err instanceof Error ? err : new Error(String(err)) })
    }
  })
}

async function expandActivityPool(
  host: ActivitySyncHost,
  primary: Array<Record<string, unknown>>,
  reserve: Array<Record<string, unknown>>,
  requested: number,
  listOnly: boolean,
): Promise<{ pool: Array<Record<string, unknown>>; shortfall: number; target: number; leftOff: LeftOffSong[] }> {
  const idOf = (t: Record<string, unknown>) => activitySongId(t)
  if (listOnly) {
    // Its own list, nothing else: no library fill, no reserve.
    const plan = planListOnlyBoarding(primary, requested, idOf)
    return { pool: plan.pool, shortfall: 0, target: plan.target, leftOff: plan.leftOff }
  }
  const exclude = new Set([...primary, ...reserve].map(idOf).filter((id) => Number.isFinite(id)))
  let extra: Array<Record<string, unknown>> = []
  if (host.loadReplacementTracks) {
    const need = Math.max(0, requested - primary.filter(activityTrackCanBoard).length) + 40
    extra = await host.loadReplacementTracks(exclude, need)
  }
  const { queue, shortfall } = queueActivityCandidates({
    requested,
    primary,
    reserve,
    extra,
    canBoard: activityTrackCanBoard,
    idOf,
  })
  return { pool: queue, shortfall, target: requested, leftOff: [] }
}

/** A list-only song whose audio homemini could not send (probe, fetch ahead, or copy). */
const LEFT_OFF_NO_FETCH = "homemini couldn't send its audio file"

export async function runActivitySync(host: ActivitySyncHost, input: ActivitySyncInput): Promise<ActivitySyncResult> {
  // Arrivals fetched from homemini before the card is touched (swap only) are
  // held on the Mac until the run ends, however it ends.
  const preStaged = new Map<number, { abs: string; cleanup: () => Promise<void> }>()
  try {
    return await runActivitySyncHolding(host, input, preStaged)
  } finally {
    for (const s of preStaged.values()) {
      await s.cleanup().catch((err) => console.warn('activity-sync: a staged arrival could not be released:', err))
    }
    preStaged.clear()
  }
}

async function runActivitySyncHolding(
  host: ActivitySyncHost,
  input: ActivitySyncInput,
  preStaged: Map<number, { abs: string; cleanup: () => Promise<void> }>,
): Promise<ActivitySyncResult> {
  const playlists = input.playlists
  const convertOptions = input.convertOptions
  const requested = Math.max(1, Math.floor(Number(input.requestedTarget) || input.tracks.length || 0))
  const pathSep = host.pathSep
  const python = host.pythonCmd || PYTHON_CMD || 'python3'
  const remountVolume = host.remountVolume ?? platformRemountVolume
  const ensureContiguousDb = host.ensureContiguousDb ?? platformEnsureContiguousDb

  const listOnly = input.listOnly === true
  // List-only: songs that cannot go on, each with why (result + ledger).
  const leftOff: LeftOffSong[] = []
  // Covers: the last catalog write's answer (never fails the sync).
  let artwork: ArtworkOutcome | null = null
  let tracks: Array<Record<string, unknown>>
  let target = requested
  {
    const expanded = await expandActivityPool(host, input.tracks, input.reserve || [], requested, listOnly)
    // A blank id is never song 0. Leave those rows out of the set.
    tracks = expanded.pool.filter((t) => toSongId(t.id) !== null).slice(0, requested + 40)
    if (listOnly) {
      leftOff.push(...expanded.leftOff)
      target = expanded.target
      if (leftOff.length > 0) {
        console.warn(`activity-sync: list-only set — ${leftOff.length} song(s) left off, landing ${target} of ${requested}:`,
          leftOff.slice(0, 10).map((l) => `${l.artist} — ${l.title} (${l.why})`))
      }
      if (target === 0) {
        return fail({
          copied: 0, target: 0, requested, landed: 0, shortfall: 0, leftOff,
          error: `None of the ${requested} songs on this iPod's list can go on it. Nothing was wiped. ${leftOff.slice(0, 3).map((l) => `${l.artist} — ${l.title}: ${l.why}`).join('; ')}`,
        })
      }
    } else if (expanded.pool.length < requested) {
      console.error(`activity-sync: REFUSING — library only has ${expanded.pool.length} boardable songs for a ${requested}-song set`)
      return fail({
        copied: 0,
        target: requested,
        landed: expanded.pool.length,
        shortfall: requested - expanded.pool.length,
        error: `Activity sync refused — only ${expanded.pool.length} of ${requested} requested songs can land on the iPod (skits, blanks, concert-owned, and firmware-unlistable rows do not count). Nothing was wiped.`,
      })
    }
    if (tracks.length > requested) {
      console.log(`activity-sync: boarded ${requested} with ${tracks.length - requested} replacement(s) in reserve`)
    }
  }

  // List-only: drop rows from the set, name them, and shrink the set to
  // what is left. Never a replacement, never a refusal (unless nothing is left).
  const leaveOff = (keep: (t: Record<string, unknown>) => boolean, why: (t: Record<string, unknown>) => string): void => {
    const next: Array<Record<string, unknown>> = []
    for (const t of tracks) {
      if (keep(t)) next.push(t)
      else leftOff.push(leftOffSong(t, why(t)))
    }
    tracks = next
    target = Math.min(target, tracks.length)
  }

  console.log(`activity-sync: START — dedicated wipe+rebuild for ${target} songs (not the full-library engine)`)

  let mount = host.getDetectedMount()
  if (host.checkedIpodRefusal) {
    // Bound to the iPod that was checked: no looking for another one.
    const no = mount && (await isIpodMount(mount)) ? await host.checkedIpodRefusal(mount) : await host.checkedIpodRefusal(null)
    if (no) return fail({ copied: 0, error: no })
  } else {
    if (mount && !(await isIpodMount(mount))) {
      console.error(`activity-sync: refusing stale/non-iPod mount ${mount}`)
      host.setDetectedMount(null)
      mount = null
    }
    if (!mount) {
      mount = await findIpodMount()
      host.setDetectedMount(mount)
    }
  }
  if (!mount) return fail({ copied: 0, error: 'No verified iPod mount detected' })
  try {
    await stat(mount)
  } catch {
    return fail({ copied: 0, error: 'iPod is not mounted' })
  }
  // `let`, not const: a card that drops off USB mid-copy may come back at another
  // /Volumes path, and every path below follows it there (rebaseCard, Brief 260).
  let IPOD_MOUNT = mount
  // Who this card is, read once before anything is written (Brief 260): a USB
  // drop mid-copy is ridden out only when the card that comes back is this one.
  const readIdentity = host.readCardIdentity ?? readCardIdentityFromCard
  const cardIdentity = await readIdentity(IPOD_MOUNT)
  const nowMs = host.now ?? Date.now
  const sleepMs = host.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const copyToCard = host.copyToCard ?? ((src: string, dst: string) => copyFile(src, dst))
  // Every scratch retire keeps a copy in THIS iPod's state dir first (2026-10-28).
  const differentIpod = async (m: string, quick = true): Promise<string | null> => host.differentIpodNow ? host.differentIpodNow(m, quick) : null
  const retireScratch = async (m: string, why: string): Promise<number> =>
    (await differentIpod(m)) ? 0 : retireIpodFirmwareScratch(m, { stateDir: host.stateDir, reason: `activity sync: ${why}` })
  const LOCAL_MOUNT = host.musicDir.replace(/[/\\]iPod_Control[/\\]Music$/, '')

  // ── 1. Preflight: names, then homemini-pull anything eviction removed ──
  // Unplayable rows are dropped and replaced — they do not count toward N.
  {
    const classified = await classifyActivitySyncTracks(tracks, {
      localMount: LOCAL_MOUNT,
      pathSep,
      lstat,
    })
    if (listOnly && (classified.blanks.length || classified.fileless.length)) {
      const before = tracks.length
      leaveOff((t) => {
        if (!listTrackCanBoard(t)) return false
        const label = `${String(t.title || '').trim()} — ${String(t.artist || '').trim()}`
        if (classified.fileless.some((f) => f.startsWith(label))) return false
        if (classified.blanks.some((b) => b.includes(`id ${t.id}:`))) return false
        return true
      }, (t) => whyListTrackCannotBoard(t) || 'its audio file is not on this Mac or homemini')
      console.warn(`activity-sync: list-only set — left off ${before - tracks.length} song(s) with no playable file; landing ${target}`)
    } else if (classified.blanks.length || classified.fileless.length) {
      const before = tracks.length
      tracks = tracks.filter((t) => {
        if (!activityTrackCanBoard(t)) return false
        const label = `${String(t.title || '').trim()} — ${String(t.artist || '').trim()}`
        if (classified.fileless.some((f) => f.startsWith(label))) return false
        if (classified.blanks.some((b) => b.includes(`id ${t.id}:`))) return false
        return true
      })
      console.warn(`activity-sync: dropped ${before - tracks.length} unplayable row(s); filling from reserve so ${target} still means ${target}`)
      if (tracks.filter(activityTrackCanBoard).length < target && host.loadReplacementTracks) {
        const have = new Set(tracks.map((t) => activitySongId(t)).filter((id) => Number.isFinite(id)))
        const more = await host.loadReplacementTracks(have, target - tracks.length + 20)
        tracks = queueActivityCandidates({
          requested: target + 40,
          primary: tracks,
          extra: more,
          canBoard: activityTrackCanBoard,
          idOf: (t) => activitySongId(t),
        }).queue
      }
      if (tracks.filter(activityTrackCanBoard).length < target) {
        console.error(`activity-sync: REFUSING — ${target}-song set has unplayable tracks and no replacements`)
        for (const b of [...classified.blanks, ...classified.fileless].slice(0, 20)) console.error('   •', b)
        await host.writeJournal(null)
        return fail({
          copied: 0,
          error: formatSyncSetFileRefuse({
            lead: 'Activity sync refused',
            blanks: classified.blanks,
            fileless: classified.fileless,
            total: target,
            nothingVerb: 'wiped',
          }),
          target,
          shortfall: target - tracks.filter(activityTrackCanBoard).length,
        })
      }
    }
  }
  const { toPull } = await classifyActivitySyncTracks(tracks, {
    localMount: LOCAL_MOUNT,
    pathSep,
    lstat,
  })
  // What the LAST sync left behind, read before this one clears the seal and
  // writes its own in-flight manifest over it. Reading it after (as the keep
  // plan did from 2026-09-19) meant every sync saw an unsealed manifest, kept
  // nothing, and copied all 1,000 again.
  const readStateJson = async (name: string): Promise<unknown> => {
    try { return JSON.parse(await readFile(join(host.stateDir, name), 'utf-8')) } catch { return null }
  }
  const priorManifestRaw = await readStateJson(LAST_SYNC_MANIFEST_FILE)
  // What a sync stopped by a USB drop left confirmed on the card (Brief 260).
  const priorPartialRaw = await readStateJson(PARTIAL_ON_CARD_FILE)
  const priorSealRaw = await readStateJson(TSA_SEAL_FILE)
  // What each converted song on the card is (Brief 265 Part 5; ipod-landed-record.ts).
  // Trusted only if it was written by the sync that sealed the card as it is now (its `at` is that
  // seal's time); a record from any other sync is ignored.
  const landedRead = await readLandedRecord(host.stateDir)
  const priorSealAt = parseTsaSeal(priorSealRaw)?.sealedAt ?? null
  const landedRecord = landedRead.at !== null && landedRead.at === priorSealAt ? landedRead.entries : new Map<number, LandedEntry>()
  if (landedRead.entries.size > 0 && landedRecord.size === 0) console.warn('activity-sync: landed record ignored — it is not from the sync that sealed this card')
  let keptByLandedRecord = 0
  const landedMisses = new Map<string, number>()

  // A song not on this Mac that the last sync's record proves is on the card,
  // as this sync would write it, is not asked about here (2026-11-08). The
  // probe used to run for every such song before the swap plan, and on a slow
  // link (8 s timeout) a miss left off a song that was already on the card
  // and would have stayed: a song that never needed to move. Its sizes come
  // from that record, and homemini is asked only if the plan says it must
  // move (a full copy, or its file changed): §2c's late probe. A song the
  // record can't vouch for is probed here, as before, so a full copy (no
  // proof) probes exactly as it always did.
  const remoteBytes = new Map<number, number>()
  const sizeFromRecord = new Map<number, number>()
  /** The card copy's size by that record (a converted song's mirror, not its master). */
  const copySizeFromRecord = new Map<number, number>()
  const askLater = new Set<number>()
  let probeNow = toPull
  if (toPull.length > 0) {
    const onCard = onCardByRecord(toPull.map((p) => p.id), tracks, priorManifestRaw, priorSealRaw, await readCardState(IPOD_MOUNT))
    probeNow = toPull.filter((p) => {
      const row = onCard.get(p.id)
      if (!row) return true
      askLater.add(p.id)
      sizeFromRecord.set(p.id, row.sourceSize)
      copySizeFromRecord.set(p.id, row.size)
      return false
    })
    if (askLater.size > 0) {
      console.log(`activity-sync: ${askLater.size} song(s) not on this Mac are on the card by the last sync's record — homemini is asked only if one must move`)
    }
  }
  if (toPull.length > 0) {
    const free = await host.freeBytes().catch(() => 0)
    if (diskWriteWouldBreachFloor(free, 0)) {
      const msg = `Activity sync refused — ${formatFreeSpaceRefuse(free)}. Nothing was wiped.`
      console.error(`activity-sync: ${msg}`)
      await host.writeJournal(null)
      return fail({ copied: 0, error: msg, target })
    }
  }
  if (probeNow.length > 0) {
    console.log(`activity-sync: ${probeNow.length}/${target} not on this Mac — probing homemini before wipe (one file staged at copy; library symlink stays)`)
    const pullFail: string[] = []
    for (let i = 0; i < probeNow.length; i++) {
      if (host.isCancelled()) {
        await host.writeJournal(null)
        return fail({ copied: 0, cancelled: true, error: 'Sync cancelled by user', target })
      }
      const p = probeNow[i]
      host.sendProgress({
        phase: 'preflight',
        current: i + 1,
        total: probeNow.length,
        title: `Checking homemini: ${p.label}`,
      })
      const r = await host.probeHomeminiTrack(p.id)
      if (!r.ok) {
        pullFail.push(`${p.label} (${r.error || 'homemini miss'})`)
        console.error(`activity-sync: homemini probe failed — ${p.label}: ${r.error}`)
      } else if (r.bytes && r.bytes > 0) {
        remoteBytes.set(p.id, r.bytes)
      }
    }
    if (pullFail.length > 0 && listOnly) {
      const failedIds = new Set(probeNow.filter((p) => pullFail.some((f) => f.startsWith(p.label))).map((p) => p.id))
      leaveOff((t) => !failedIds.has(activitySongId(t)), () => LEFT_OFF_NO_FETCH)
      console.warn(`activity-sync: list-only set — homemini miss on ${failedIds.size} song(s), left off; landing ${target}`)
    } else if (pullFail.length > 0) {
      const failedIds = new Set(probeNow.filter((p) => pullFail.some((f) => f.startsWith(p.label))).map((p) => p.id))
      tracks = tracks.filter((t) => !failedIds.has(activitySongId(t)))
      console.warn(`activity-sync: homemini miss on ${failedIds.size} song(s) — replacing so ${target} still means ${target}`)
      if (tracks.filter(activityTrackCanBoard).length < target && host.loadReplacementTracks) {
        const have = new Set(tracks.map((t) => activitySongId(t)).filter((id) => Number.isFinite(id)))
        const more = await host.loadReplacementTracks(have, target - tracks.length + 20)
        tracks = queueActivityCandidates({
          requested: target + 40,
          primary: tracks,
          extra: more,
          canBoard: activityTrackCanBoard,
          idOf: (t) => activitySongId(t),
        }).queue
      }
      if (tracks.filter(activityTrackCanBoard).length < target) {
        await host.writeJournal(null)
        return fail({
          copied: 0,
          error: formatHomeminiPullRefuse(pullFail, target),
          target,
          shortfall: target - tracks.filter(activityTrackCanBoard).length,
        })
      }
    }
  }

  const destSeen = new Set<string>()
  const firstAtDest = (t: Record<string, unknown>): boolean => {
    const dest = ipodPlayableDestPath(String(t.path || ''))
    if (!dest) return false
    if (destSeen.has(dest)) return false
    destSeen.add(dest)
    return true
  }
  if (listOnly) leaveOff(firstAtDest, () => 'another song on the list has the same file name on the iPod')
  else tracks = tracks.filter(firstAtDest)
  const collisions = tsaDestCollisions(tracks.map((t) => tsaBoardPassenger({
    ...t,
    destPath: ipodPlayableDestPath(String(t.path || '')),
  })))
  if (collisions.length > 0) {
    console.warn(`activity-sync: dest collision(s) after first-wins filter: ${collisions.slice(0, 3).join(', ')}`)
    const collide = new Set(collisions)
    const clear = (t: Record<string, unknown>) => !collide.has(ipodPlayableDestPath(String(t.path || '')))
    if (listOnly) leaveOff(clear, () => 'another song on the list has the same file name on the iPod')
    else tracks = tracks.filter(clear)
  }
  if (listOnly && target === 0) {
    return fail({
      copied: 0, target: 0, requested, landed: 0, shortfall: 0, leftOff,
      error: `None of the ${requested} songs on this iPod's list can go on it. Nothing was wiped.`,
    })
  }
  if (tracks.length < target) {
    return fail({
      copied: 0,
      error: `Activity TSA boarded ${tracks.length} for a ${target}-song set. Nothing was wiped.`,
      target,
      shortfall: target - tracks.length,
    })
  }
  let tsaBoarded: TsaPassenger[] = tracks.slice(0, target).map((t) => tsaBoardPassenger({
    ...t,
    destPath: ipodPlayableDestPath(String(t.path || '')),
  }))

  // ── Activity Sync Ledger (2026-08-31, Jake: "we need records of this on
  // the back end so that we know what is going in and what is coming off
  // each activity sync"). Append-only JSONL in STATE_DIR — one 'picks'
  // entry per attempt with the added/removed diff vs the previous attempt,
  // one 'result' entry when a sync seals. A picks entry with no matching
  // result = a refused/aborted run. Never blocks a sync.
  const ledgerPath = join(host.stateDir, 'activity-sync-ledger.jsonl')
  const ledgerWhen = new Date().toISOString()
  try {
    let prevIds: number[] = []
    try {
      const lines = (await readFile(ledgerPath, 'utf-8')).trim().split('\n')
      for (let i = lines.length - 1; i >= 0; i--) {
        const e = JSON.parse(lines[i]) as { kind?: string; pickedIds?: number[] }
        if (e.kind === 'picks') { prevIds = e.pickedIds || []; break }
      }
    } catch { /* first ledger entry ever */ }
    const prevSet = new Set(prevIds)
    const pickedIds = tsaBoarded.map((p) => p.id)
    const nowSet = new Set(pickedIds)
    await appendFile(ledgerPath, JSON.stringify({
      kind: 'picks', when: ledgerWhen, target,
      pickedIds,
      added: pickedIds.filter((i) => !prevSet.has(i)),
      removed: prevIds.filter((i) => !nowSet.has(i)),
      picked: tsaBoarded.map((p) => ({ id: p.id, t: String(p.title || ''), a: String(p.artist || '') })),
      ...(listOnly ? { listOnly: true, requested } : {}),
      ...(leftOff.length > 0 ? { leftOff: leftOff.map((l) => ({ id: l.id, t: l.title, a: l.artist, why: l.why })) } : {}),
    }) + '\n', 'utf-8')
  } catch (err) {
    console.warn('activity-sync: ledger append failed (non-blocking):', err)
  }

  await host.writeJournal('copy')

  // ── 2. Resolve every song's source and card path BEFORE touching the card ──
  // The copy loop used to decide mirrors and paths per song AFTER the wipe.
  // Deciding first means a mirror that cannot be built refuses the sync
  // with the card untouched, and — the point — the keep plan below can
  // compare what WOULD be written against what is already there.
  //
  // Card names never reach the library (2026-10-26). Every path this engine
  // changes below — .flac/FAT-temp → .m4a, the 8.3 stem, an AAC or ALAC
  // mirror — is the CARD's name for a file whose library master is never
  // renamed or converted (mirrors are staged temps; the library file stays).
  // The 8/31 rule still exported a rewrite whenever the EXTENSION changed
  // ("flac → m4a, the mechanism's original purpose"), and the 2026-09-19
  // Activity Sync wrote 8 FLAC imports into library.json as `F04:12004.m4a`,
  // a name that exists only on the card, so every player 404'd them for five
  // weeks. track.path still becomes the card path (the DB payload and TSA
  // read it); the result carries NO library path rewrites. cardOnlyIds only
  // counts, for the log.
  const cardOnlyIds = new Set<number>()
  interface CopyPlanEntry {
    i: number
    id: number
    title: string
    srcToCopy: string
    dstToCopy: string
    restage?: { colon: string; id: number }
    knownSourceSize?: number
    /** Size of the library master (local file, or homemini's), before any mirror. */
    masterSize: number
    /** Not on this Mac, needs converting, on the card by the last sync's record:
     *  not fetched unless the swap plan says it must move (§2c). */
    later?: { track: Record<string, unknown>; rawColon: string; localFile: string; overCeiling: boolean; needsPull?: boolean }
    /** What the card copy is when it was converted (Brief 265 Part 5): written into the landed record at the seal. */
    converted?: { codec: LandedCodec; kbps: number | null; source: { size: number; mtimeMs: number } | null; rawColon: string }
    /** Kept by the landed record without building its mirror; the mirror is built only if it must be copied. */
    landed?: LandedEntry
  }
  const plan: CopyPlanEntry[] = []
  type Prepared =
    | { ok: true; srcToCopy: string; dstToCopy: string; restage?: { colon: string; id: number }; knownSourceSize?: number; converted?: { codec: LandedCodec; kbps: number | null } }
    | { ok: false; kind: 'stage'; msg: string }
    | { ok: false; kind: 'unconvertible'; why: string }
    | { ok: false; kind: 'no-encoder'; why: string }
    | { ok: false; kind: 'convert-failed'; why: string }
  // The card's copy of one song: the master as it is, or a mirror (AAC with
  // the convert toggle, ALAC for FLAC / over the Mini's ceiling). A song not on
  // this Mac that needs a mirror is staged from homemini first, one file, and
  // the temp is gone when this returns.
  const prepareForCard = async (a: {
    i: number; id: number; title: string; dstToCopy: string; needsPull: boolean
    track: Record<string, unknown>; rawColon: string; localFile: string; overCeiling: boolean
  }): Promise<Prepared> => {
    const { i, id, title, track, rawColon, localFile, overCeiling } = a
    let srcToCopy = localFile
    let dstToCopy = a.dstToCopy
    let restage: { colon: string; id: number } | undefined
    let knownSourceSize: number | undefined
    let converted: { codec: LandedCodec; kbps: number | null } | undefined
    let bytesForMirror = localFile
    let stageCleanup: (() => Promise<void>) | null = null
    if (a.needsPull && (convertOptions?.enabled || needsIpodAlacTranscode(localFile) || overCeiling)) {
      const staged = await host.stageTrack(rawColon, id)
      if (!staged.ok) {
        return {
          ok: false, kind: 'stage',
          msg: staged.reason === 'free-space'
            ? `Activity sync refused — ${staged.error}. Nothing was wiped.`
            : `Could not stage "${title}" for the iPod (${staged.error}). Nothing was wiped.`,
        }
      }
      bytesForMirror = staged.abs
      stageCleanup = staged.cleanup
    }

    try {
      if (convertOptions?.enabled) {
        try {
          host.sendProgress({
            phase: 'preflight', current: Math.min(i, target), total: target,
            title: `Converting → ${convertOptions.targetKbps}k ${convertOptions.codec === 'mp3' ? 'MP3' : 'AAC'}: ${title}`,
          })
          const mirror = await host.buildAacMirror(bytesForMirror, convertOptions.targetKbps, convertOptions.codec)
          if (mirror) {
            srcToCopy = mirror
            // The card file wears the mirror's own extension: .m4a for AAC, .mp3 for Gen 1.
            const outExt = mirror.slice(mirror.lastIndexOf('.')).toLowerCase()
            converted = { codec: outExt === '.mp3' ? 'mp3' : 'aac', kbps: convertOptions.targetKbps }
            const srcExt = localFile.slice(localFile.lastIndexOf('.')).toLowerCase()
            const sameKind = outExt === '.mp3' ? srcExt === '.mp3' : (srcExt === '.m4a' || srcExt === '.mp4')
            if (outExt === '.mp3') track.codec = 'mp3'
            if (!sameKind) {
              const dotIdx = dstToCopy.lastIndexOf('.')
              dstToCopy = dotIdx > 0 ? dstToCopy.slice(0, dotIdx) + outExt : dstToCopy + outExt
              const newRel = dstToCopy.slice(IPOD_MOUNT.length + 1)
              const newColon = ':' + newRel.split(pathSep).join(':')
              track.path = newColon
              cardOnlyIds.add(id)
            }
          }
        } catch (err) {
          // No Apple encoder: refused and named, never an ffmpeg AAC or the lossless
          // master in its place (aac-mirror-recipe.ts, Brief 265).
          if (isAacEncoderMissing(err)) {
            console.error(`activity-sync: ${err instanceof Error ? err.message : String(err)}`)
            const slow = (err as { why?: unknown }).why === 'unknown'
            return { ok: false, kind: 'no-encoder', why: slow ? AAC_ENCODER_SLOW : NO_AAC_ENCODER }
          }
          // This song's conversion failed (AacConvertFailedError): never copied as its lossless
          // master. A song already on the card keeps its copy there; a new one is left off and
          // named (§1 decides, Brief 266).
          console.error(`activity-sync: AAC mirror failed for ${title}:`, err)
          return { ok: false, kind: 'convert-failed', why: isAacConvertTransient(err) ? CONVERT_FAILED_THIS_TIME : CONVERT_FAILED }
        }
        // Gen 1 plays MP3 only: a song that isn't one and couldn't be made one stays off,
        // never copied as a file that iPod can't play.
        if (convertOptions.codec === 'mp3' && srcToCopy === bytesForMirror
          && !bytesForMirror.toLowerCase().endsWith('.mp3')) {
          return { ok: false, kind: 'unconvertible', why: 'no MP3 for this iPod' }
        }
      }

      // overCeiling only while the source is still the original: an AAC
      // mirror (convert toggle on) already brought the bitrate down.
      if (needsIpodAlacTranscode(srcToCopy === localFile ? bytesForMirror : srcToCopy)
        || (overCeiling && srcToCopy === localFile)) {
        try {
          host.sendProgress({
            phase: 'preflight', current: Math.min(i, target), total: target,
            title: `Converting → ALAC: ${title}`,
          })
          // bytesForMirror is a real file: a library master, or one staged
          // temp. The library symlink is not replaced.
          const mirror = await host.buildIpodSafeAlacMirror(bytesForMirror)
          if (!mirror) return { ok: false, kind: 'unconvertible', why: 'no iPod-safe ALAC' }
          srcToCopy = mirror
          converted = { codec: 'alac-safe', kbps: null }
          dstToCopy = ipodPlayableDestPath(dstToCopy)
          const newRel = dstToCopy.startsWith(IPOD_MOUNT) ? dstToCopy.slice(IPOD_MOUNT.length + 1) : dstToCopy
          track.path = tsaNormalizeColonPath(newRel)
          track.codec = 'alac'
          // The mirror is the card's copy; the library master is untouched,
          // so this name is never exported (see cardOnlyIds above).
          cardOnlyIds.add(id)
        } catch (err) {
          console.error(`activity-sync: FLAC→ALAC failed for ${title}:`, err)
          return { ok: false, kind: 'unconvertible', why: err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120) }
        }
      }
    } finally {
      if (stageCleanup) {
        if (srcToCopy === bytesForMirror) {
          knownSourceSize = (await stat(bytesForMirror).catch(() => null))?.size
          restage = { colon: rawColon, id }
          srcToCopy = localFile
        }
        await stageCleanup()
      }
    }

    if (a.needsPull && srcToCopy === localFile) {
      restage = { colon: rawColon, id }
      const remote = remoteBytes.get(id) || sizeFromRecord.get(id)
      if (knownSourceSize == null && remote && remote > 0) knownSourceSize = remote
    }
    return { ok: true, srcToCopy, dstToCopy: ipodPlayableDestPath(dstToCopy), restage, knownSourceSize, converted }
  }
  // Everything in this loop happens BEFORE the wipe, so its progress is
  // 'preflight' (the Prepare step). It used to say 'copy', and when a
  // song failed here the screen claimed Wipe ✓ / Copy ✗ and "the copied
  // songs were cleared" — while the card had not been touched (2026-10-17).
  // A song whose audio cannot be converted (damaged file) is dropped like an
  // unplayable row and replaced from reserve — one bad file must not stop a
  // 1000-song sync (2026-10-17: "Breeze" stopped one; 44 such files exist).
  const unconvertible: Array<{ id: number; title: string; artist: string }> = []
  /** A failed AAC conversion's own reason for the left-off list (Brief 266): a timeout is never "damaged file". */
  const convertFailedWhy = new Map<number, string>()
  const skipUnconvertible = (title: string, artist: string, id: number, why: string): void => {
    unconvertible.push({ id, title, artist })
    console.warn(`activity-sync: "${title}" (id ${id}) cannot be converted for the iPod (${why}) — skipped, a reserve takes its place`)
    host.sendProgress({ phase: 'preflight', current: 0, total: target, title: convertFailedWhy.get(id) === CONVERT_FAILED_THIS_TIME ? `Skipped for now: ${title}` : `Skipped (damaged file): ${title}` })
  }
  /**
   * Songs whose new AAC copy couldn't be made but which the last sealed sync put on the card
   * (Brief 266): they keep that copy and their row, exactly as they are, instead of being
   * dropped and then removed from the card by the swap. Asked of the card once, read-only.
   */
  const keptOnCard = new Map<number, SwapManifestRow>()
  let sealedRows: Map<number, SwapManifestRow> | null = null
  const sealedRowFor = async (id: number): Promise<SwapManifestRow | undefined> => {
    if (!sealedRows) {
      const p = proveCardForSwap(priorManifestRaw, priorSealRaw, await readCardState(IPOD_MOUNT))
      sealedRows = p.ok ? p.rows : new Map()
    }
    return sealedRows.get(id)
  }
  // #47 (fill-to-N): tracks[target..] are copy-time replacements. They are
  // resolved here like everything else, but never kept from a previous
  // card and only copied when a primary miss leaves the card short of N.
  // A list-only set has none (tracks.length === target).
  const reserveFrom = target
  for (let i = 0; i < tracks.length; i++) {
    if (host.isCancelled()) {
      await host.writeJournal(null)
      return fail({ copied: 0, cancelled: true, error: 'Sync cancelled by user — nothing on the iPod was touched.', target })
    }
    const track = tracks[i]
    const title = String(track.title || '')
    const id = Number(track.id)
    const rawColon = String(track.path || '')
    const destColon = ipodPlayableDestPath(rawColon)
    if (destColon !== rawColon) {
      // CARD path only (DB payload + TSA read it). Never exported to the
      // library — see cardOnlyIds above (2026-08-31: 702 rows; 2026-09-19: 8).
      cardOnlyIds.add(id)
      track.path = destColon
    }
    const localFile = join(LOCAL_MOUNT, rawColon.replace(/:/g, pathSep))
    const dstToCopy = join(IPOD_MOUNT, destColon.replace(/:/g, pathSep))

    host.sendProgress({ phase: 'preflight', current: Math.min(i, target), total: target, title: `Preparing: ${title}` })

    const kind = await classifyLocalLibraryFile(rawColon, { localMount: LOCAL_MOUNT, pathSep, lstat })
    const needsPull = kind === 'streamed' || kind === 'missing'
    // Lossless but not stereo CD-quality — a high-res (24-bit / 96–192 kHz)
    // or multichannel ALAC .m4a. The Mini cannot play it, and its >2000 kbps
    // record fails the firmware-semantic gate, which refuses the WHOLE sync
    // ("6/1000 track(s) have out-of-range bitrate", 2026-10-17 — six hi-res
    // streamrip downloads). The full sync learned this on 2026-09-07
    // (sync-engine exceedsIpodPlayableCeiling); Activity Sync only ever
    // checked the .flac extension. Same rescue: the 16-bit / 44.1 kHz
    // stereo ALAC mirror. The master is untouched.
    const sourceBytes = needsPull
      ? (remoteBytes.get(id) || sizeFromRecord.get(id) || Number(track.fileSize) || 0)
      : ((await stat(localFile).catch(() => null))?.size ?? 0)
    const overCeiling = !needsIpodAlacTranscode(localFile)
      && exceedsIpodPlayableCeiling(sourceBytes, Number(track.duration || 0))
    const later = { track, rawColon, localFile, overCeiling }
    // A song not on this Mac that needs converting, which the last sync's
    // record already puts on the card as this sync would write it (§1's
    // askLater), is NOT downloaded here (2026-11-08, after #382). The swap
    // plan decides with the record's sizes; a song that stays never needs its
    // bytes. Only if it must move is it fetched and converted (§2c). The
    // convert toggle is left out: a new bitrate can't be told from the record.
    const convertNeeded = needsIpodAlacTranscode(localFile) || overCeiling
    if (needsPull && convertNeeded && !convertOptions?.enabled && askLater.has(id) && i < reserveFrom) {
      track.codec = 'alac'   // what the ALAC mirror sets (below); the card copy is that mirror
      plan.push({
        i, id, title, srcToCopy: localFile, dstToCopy: ipodPlayableDestPath(dstToCopy),
        restage: { colon: rawColon, id }, knownSourceSize: copySizeFromRecord.get(id),
        masterSize: sourceBytes, later,
      })
      continue
    }
    // The landed record (Brief 265 Part 5): a converted song the last sync put on the card,
    // whose master, format, bitrate and recipe all still match, is kept by the record without
    // building its mirror, so an emptied convert cache never means converting it again. Its
    // mirror is made only if the plan says it must be copied (§2c, or a recopy).
    const sourceStat = needsPull ? null : await stat(localFile).catch(() => null)
    const wantCodec: LandedCodec | null = convertOptions?.enabled ? (convertOptions.codec === 'mp3' ? 'mp3' : 'aac') : (convertNeeded ? 'alac-safe' : null)
    const rec = landedRecord.get(id)
    if (wantCodec && sourceStat && rec && i < reserveFrom) {
      const cardAbs = join(IPOD_MOUNT, tsaRelFromColon(rec.destPath, pathSep))
      const verdict = landedVerdict(rec, {
        rawColon, sourceSize: sourceStat.size, sourceMtimeMs: sourceStat.mtimeMs, codec: wantCodec,
        kbps: wantCodec === 'alac-safe' ? null : convertOptions!.targetKbps,
        cardSize: (await stat(cardAbs).catch(() => null))?.size ?? null,
      })
      if (verdict === 'keep') {
        track.path = rec.destPath
        if (rec.destPath !== rawColon) cardOnlyIds.add(id)
        if (wantCodec === 'mp3') track.codec = 'mp3'
        if (wantCodec === 'alac-safe') track.codec = 'alac'
        plan.push({
          i, id, title, srcToCopy: localFile, dstToCopy: cardAbs, knownSourceSize: rec.size, masterSize: sourceBytes,
          later: { ...later, needsPull: false }, landed: rec,
        })
        keptByLandedRecord++
        continue
      }
      landedMisses.set(verdict, (landedMisses.get(verdict) ?? 0) + 1)
    }
    const out = await prepareForCard({ i, id, title, dstToCopy, needsPull, ...later })
    if (!out.ok) {
      // Not a damaged song: no song can be converted, so the sync stops here, before the
      // card is touched, instead of filling reserves with songs that hit the same wall.
      if (out.kind === 'no-encoder') {
        await host.writeJournal(null)
        return fail({ copied: 0, target, error: `${out.why}, so this iPod's songs couldn't be converted. Nothing on the iPod was changed.` })
      }
      if (out.kind === 'stage') {
        console.error(`activity-sync: ${out.msg}`)
        if (i >= reserveFrom) { console.warn(`activity-sync: reserve "${title}" skipped`); continue }
        await host.writeJournal(null)
        return fail({ copied: 0, error: out.msg, target })
      }
      if (i >= reserveFrom) { console.warn(`activity-sync: reserve "${title}" skipped (${out.why})`); continue }
      if (out.kind === 'convert-failed') {
        const row = await sealedRowFor(id)
        // Kept only when the failure was the Mac's (the next sync tries again), or when the landed
        // record shows the card's copy is already this format and bitrate. A permanent failure
        // over a lossless card copy would keep the master on an AAC iPod for good (re-review of #519).
        const cardIsWanted = !!row && !!rec && rec.codec === wantCodec && rec.destPath === row.destPath
          && rec.size === row.size && (wantCodec === 'alac-safe' || rec.kbps === convertOptions?.targetKbps)
        if (row && (out.why === CONVERT_FAILED_THIS_TIME || cardIsWanted)) {
          // On the card already: its copy stays as it is, by the sealed row (planSwap keeps it).
          console.warn(`activity-sync: "${title}" keeps its copy on the iPod (${out.why})`)
          keptOnCard.set(id, row)
          track.path = row.destPath
          if (row.destPath !== rawColon) cardOnlyIds.add(id)
          const cardAbs = join(IPOD_MOUNT, tsaRelFromColon(row.destPath, pathSep))
          // Kept as the right format: its landed record goes with it, or the seal drops the record
          // and the next sync can't tell the card copy is right and leaves the song off.
          plan.push({ i, id, title, srcToCopy: cardAbs, dstToCopy: cardAbs, knownSourceSize: row.size, masterSize: row.sourceSize, ...(cardIsWanted ? { landed: rec } : {}) })
          continue
        }
        convertFailedWhy.set(id, out.why)
      }
      skipUnconvertible(title, String(track.artist || ''), id, out.why)
      continue
    }
    plan.push({
      i, id, title, srcToCopy: out.srcToCopy, dstToCopy: out.dstToCopy, restage: out.restage, knownSourceSize: out.knownSourceSize, masterSize: sourceBytes,
      ...(out.converted ? { converted: { ...out.converted, rawColon, source: sourceStat ? { size: sourceStat.size, mtimeMs: sourceStat.mtimeMs } : null } } : {}),
    })
  }
  if (keptByLandedRecord > 0 || landedMisses.size > 0) {
    console.log(`activity-sync: landed record — ${keptByLandedRecord} converted song(s) kept without converting again` +
      (landedMisses.size > 0 ? `; going the normal way: ${[...landedMisses].map(([why, n]) => `${n} (${why})`).join(', ')}` : ''))
  }

  // Damaged songs were dropped above; reserves fill their places. Only if
  // there are not enough reserves does the sync stop — still before the wipe.
  if (unconvertible.length > 0) {
    const names = unconvertible.slice(0, 5).map((u) => `${u.artist} — ${u.title}`).join('; ')
    console.warn(`activity-sync: ${unconvertible.length} damaged song(s) skipped and replaced: ${names}`)
    if (listOnly) {
      // Its own list: the damaged songs are left off, the set lands fewer.
      const gone = new Set(unconvertible.map((u) => u.id))
      for (const u of unconvertible) leftOff.push(leftOffSong(u, convertFailedWhy.get(u.id) ?? "its audio couldn't be converted for the iPod (damaged file)"))
      tracks = tracks.filter((t) => !gone.has(Number(t.id)))
      tsaBoarded = tsaBoarded.filter((p) => !gone.has(p.id))
      target = plan.length
      console.warn(`activity-sync: list-only set — landing ${target} of ${requested}`)
      if (target === 0) {
        await host.writeJournal(null)
        return fail({
          copied: 0, target: 0, requested, landed: 0, shortfall: 0, unconvertible, leftOff,
          error: `None of the songs on this iPod's list could be converted for it. Nothing was wiped. ${names}`,
        })
      }
    } else if (plan.length < target) {
      await host.writeJournal(null)
      return fail({
        copied: 0, target, unconvertible,
        error: `${unconvertible.length} song(s) have damaged audio and there are not enough replacements to make ${target}. Nothing was wiped. ${names}`,
      })
    }
  }

  // Sources resolved and converted, which can take an hour: still the iPod that was checked?
  // (IPOD_MOUNT follows the card to a new path after a USB drop.)
  const stillTheCheckedIpod = async (): Promise<string | null> => host.checkedIpodRefusal ? host.checkedIpodRefusal(IPOD_MOUNT) : null
  {
    const no = await stillTheCheckedIpod()
    if (no) return fail({ copied: 0, error: no })
  }

  // ── 2b. Swap or full: what can stay on the card, PROVEN (2026-11-07) ──
  // Jake: "it shouldnt wipe the ipod and start the 1000 from scratch, it
  // should just swap out the songs that they are being replaced with."
  // A song stays only when the last sync's sealed manifest (this format), its
  // seal, the card's own catalog (byte-for-byte) and every file on the card
  // all agree (proveCardForSwap), and the song is the same file by
  // fingerprint and size (planSwap). Anything unproven is a full
  // wipe-and-copy, with one plain reason in the result.
  const identityById = new Map(tsaBoarded.map((p) => [p.id, p.identity]))
  const relOf = (abs: string): string =>
    tsaNormalizeColonPath(abs.startsWith(IPOD_MOUNT) ? abs.slice(IPOD_MOUNT.length + 1) : abs)
  const dstById = new Map(plan.map((e) => [e.id, e.dstToCopy]))
  const masterSizeById = new Map(plan.map((e) => [e.id, e.masterSize || 0]))
  const candidates: SwapCandidate[] = []
  for (const e of plan) {
    if (e.i >= reserveFrom) continue   // a reserve never stays — it lands only if a primary misses
    candidates.push({
      id: e.id,
      destPath: relOf(e.dstToCopy),
      // A song kept on the card after a failed conversion is the sealed row exactly (Brief 266).
      identity: keptOnCard.get(e.id)?.identity ?? identityById.get(e.id) ?? '',
      copySize: e.knownSourceSize ?? (await stat(e.srcToCopy).catch(() => null))?.size ?? 0,
      sourceSize: e.masterSize || 0,
    })
  }
  // Would this iPod's song list be refused at the end (Brief 270 D, slice 3)? The copies are
  // made and sized now, and nothing on the iPod has been touched: everything above read it.
  // Asked again here with the files (the sync engine asked about the kind, the key and the
  // count before it called this engine). For every kind that syncs today the answer comes
  // back before `files` is called, so nothing more is read.
  if (host.preflightSongList) {
    const sized = new Map(candidates.map((c) => [c.id, c.copySize]))
    const pre = await host.preflightSongList({
      songCount: target,
      // Reserves too: one may take a seat if a song in the set can't be copied.
      files: async () => Promise.all(plan.map(async (e) => ({
        id: e.id, bytes: sized.get(e.id) ?? e.knownSourceSize ?? (await stat(e.srcToCopy).catch(() => null))?.size ?? 0,
      }))),
    })
    if (!pre.ok) {
      console.error(`activity-sync: REFUSING — ${pre.error} (${pre.why}: ${pre.detail})`)
      await host.writeJournal(null)
      return fail({ copied: 0, error: pre.error, target })
    }
  }
  // Does the set fit on the card? Asked here, before anything on it is touched
  // (ipod-card-fit.ts): a set too big used to copy until the card was full,
  // fail its verify, and leave the card emptied.
  const tooSmall = cardTooSmall(candidates.map((c) => c.copySize),
    await (host.cardCapacityBytes ?? cardCapacityBytes)(IPOD_MOUNT).catch(() => null), input.ipodName)
  if (tooSmall) {
    console.error(`activity-sync: REFUSING — ${tooSmall}`)
    await host.writeJournal(null)
    return fail({ copied: 0, error: tooSmall, target })
  }
  // A run that was replacing songs in waves and stopped: its journal settles the wave it left
  // open (Brief 265; ipod-replace-waves.ts recoverFromJournal). A commit is known from the
  // journal, never guessed from sizes: an uncommitted wave's originals go back (and the last
  // committed song list, from its Mac backup, if the card holds a newer unproven one).
  const priorJournal = await readWavesJournal(host.stateDir)
  let journalUsable = !!priorJournal
  /** A plain reason the full copy below happens instead of the proof's own (the journal's way out). */
  let fullReasonOverride: string | null = null
  if (priorJournal) {
    const fixed = await recoverFromJournal(IPOD_MOUNT, priorJournal, async (dir) => { await restoreItunesDbBackup(dir, IPOD_MOUNT) })
    const r = fixed.report
    console.log(`activity-sync: a stopped replacement was settled from its journal — ${r.restored.length} original(s) back, ${r.released.length} released, ${r.removed.length} unfinished copy(ies) removed${r.dbRestored ? ', the last committed song list put back' : ''}${r.kept.length ? `, ${r.kept.length} left as found` : ''}`)
    if (r.noSongList) {
      // No song list on the iPod at all (restored, or set up fresh elsewhere): the journal can't
      // describe it again. It goes, and this sync is an ordinary full copy, said so in the result.
      console.warn('activity-sync: the iPod has no song list (it looks freshly restored) — the stopped replacement\'s journal dropped; a full copy')
      await deleteWavesJournal(host.stateDir)
      journalUsable = false
      fullReasonOverride = 'the iPod has no song list (it looks freshly restored)'
    } else if (r.unreadable) {
      const stops = (priorJournal.unreadableStops ?? 0) + 1
      if (stops >= UNREADABLE_STOPS_BEFORE_FULL) {
        // The song list hasn't been readable for several syncs in a row: give up on the journal.
        console.warn(`activity-sync: the iPod's song list couldn't be read ${stops} syncs in a row — the stopped replacement's journal dropped; a full copy`)
        await deleteWavesJournal(host.stateDir)
        journalUsable = false
        fullReasonOverride = `the iPod’s song list couldn’t be read ${stops} syncs in a row`
      } else {
        // Can't tell what the card holds: the journal stays (counting this stop), nothing is
        // touched, and the sync stops.
        await writeWavesJournal(host.stateDir, { ...priorJournal, unreadableStops: stops }).catch((err) => console.warn('activity-sync: waves journal update failed:', err instanceof Error ? err.message : err))
        await host.writeJournal(null)
        return fail({ copied: 0, target, error: 'Couldn’t read the song list on the iPod, so this sync couldn’t finish the songs a stopped sync was replacing. Nothing on the iPod was changed. Unplug the iPod, plug it back in, then sync again.' })
      }
    } else if (r.stale) {
      // The card was changed elsewhere since this Mac's run stopped: the journal no longer
      // describes it. Nothing on the card was touched; the journal goes.
      console.warn('activity-sync: the iPod\'s song list is neither the one the stopped replacement committed nor the one it was writing — left as it is, the journal dropped')
      await deleteWavesJournal(host.stateDir)
      journalUsable = false
    } else if (!fixed.ok) journalUsable = false
    else if (priorJournal.open || priorJournal.inflight || priorJournal.unreadableStops) {
      priorJournal.inflight = null
      priorJournal.open = null
      priorJournal.unreadableStops = 0
      await writeWavesJournal(host.stateDir, priorJournal).catch((err) => { journalUsable = false; console.warn('activity-sync: waves journal update failed:', err instanceof Error ? err.message : err) })
    }
  }
  // Files on the card no row explains, when the card is proven from the waves journal (below).
  let strays = 0
  const proof: SwapProof = await (async () => {
    const sealed = proveCardForSwap(priorManifestRaw, priorSealRaw, await readCardState(IPOD_MOUNT))
    if (sealed.ok || !priorJournal || !journalUsable) return sealed
    // Picked up where the replacement stopped: the card is what its journal says, never a wipe.
    const byJournal = proveCardFromJournal(priorJournal, await readCardState(IPOD_MOUNT))
    if (!byJournal.ok) return sealed
    strays = byJournal.strays
    console.log(`activity-sync: the last run stopped while replacing songs — the card is proven from its journal (${byJournal.rows.size} song(s), ${strays} stray file(s)); picking up where it stopped`)
    return { ok: true, rows: byJournal.rows, history: byJournal.history }
  })()
  /** Songs whose card file changes at the same card path: replaced in waves, originals kept until committed. */
  let replaceIds = new Set<number>()
  /** Songs whose new copy couldn't be made: they kept their copy on the iPod (said in the result). */
  const keptOldCopies: string[] = []
  /** The ones a wave actually replaced (counted as one out and one in, like any changed song). */
  const replacedIds = new Set<number>()
  /** Files of songs leaving the iPod taken off before the replacement waves (Brief 266 1e). */
  let leftEarly = 0
  /** The songs leaving were already taken off before the waves: the removal step only sweeps. */
  let removedEarly = false
  let swap: SwapPlan | null = null
  let fullReason: string | null = null
  const stayRows = new Map<number, SwapManifestRow>()
  if (!proof.ok) {
    fullReason = fullReasonOverride ?? proof.why
  } else {
    const candidate = planSwap(candidates, proof.rows)
    // A replaced song isn't counted as changing the card: it goes on in waves beside its
    // original, so a format change never turns into a full wipe-and-copy (Brief 265).
    replaceIds = new Set(candidates.filter((c) => {
      const row = proof.rows.get(c.id)
      const v = stayVerdict(c, row)
      // The same song with a new card file: at the same path, or at a new one (a new extension).
      return v === 'file-changed' || (v === 'moved' && !!row && row.identity === c.identity && c.identity.startsWith('fp:'))
    }).map((c) => c.id))
    fullReason = swapTooBig({ ...candidate, arrive: candidate.arrive.filter((id) => !replaceIds.has(id)) }, target)
    if (!fullReason) {
      // The fragmentation backstop: enough holes since the last full copy
      // and the card gets a fresh one.
      const capacity = await (host.cardCapacityBytes ?? cardCapacityBytes)(IPOD_MOUNT).catch(() => null)
      // Replaced songs leave no hole (their new copy takes the place), so they don't count here either.
      fullReason = swapBackstop(proof.history, candidate.leave.filter((r) => !replaceIds.has(r.id)).reduce((n, r) => n + r.size, 0), capacity)
    }
    if (!fullReason) {
      swap = candidate
      for (const id of swap.stay) stayRows.set(id, proof.rows.get(id)!)
    }
  }
  // A full copy after a sync the iPod dropped out of (Brief 260): the songs
  // that sync confirmed on the card are adopted, not copied again, when each is
  // the same song this sync would copy (id, card path, identity, both sizes)
  // and the card still holds that exact file (its size and mtime as confirmed).
  // Everything else is wiped as before; the whole set is still proven across
  // remounts, catalogued and sealed like any full copy.
  const adopted = new Set<number>()
  if (!swap) {
    const partial = parsePartialOnCard(priorPartialRaw, cardIdentity)
    if (partial && partial.size > 0) {
      for (const c of candidates) {
        const row = partial.get(c.id)
        if (!row) continue
        const onCard = await cardFileFacts(join(IPOD_MOUNT, tsaRelFromColon(row.destPath, pathSep)))
        if (!adoptFromPartial(c, row, onCard)) continue
        adopted.add(c.id)
        stayRows.set(c.id, { id: row.id, destPath: row.destPath, identity: row.identity, size: row.size, sourceSize: row.sourceSize })
      }
      console.log(`activity-sync: ${adopted.size} of ${partial.size} song(s) the stopped sync left on the card are adopted, not copied again`)
    } else if (priorPartialRaw) {
      console.warn('activity-sync: a stopped sync\'s record of the card was not for this iPod or was malformed — nothing adopted')
    }
    // A run that left songs on the card and NO partial record (it died before
    // it could write one, Brief 260 part 2): the last in-flight manifest says
    // what each card file was going to be and for which iPod. A file is adopted
    // only when it is the same song (stayVerdict), at exactly the recorded
    // size, and, read after a cold remount, the same bytes as the file this
    // sync would copy. Songs with no file on this Mac to compare are copied.
    const inflight = parseInflightCard(priorManifestRaw, cardIdentity)
    if (inflight && inflight.size > 0) {
      const planById = new Map(plan.map((e) => [e.id, e]))
      const maybe: Array<{ c: SwapCandidate; row: SwapManifestRow; abs: string; src: string }> = []
      for (const c of candidates) {
        if (adopted.has(c.id)) continue
        const row = inflight.get(c.id)
        const e = planById.get(c.id)
        if (!row || !e || e.restage || e.later) continue
        const abs = join(IPOD_MOUNT, tsaRelFromColon(row.destPath, pathSep))
        if (!adoptFromInflight(c, row, await cardFileFacts(abs), true)) continue
        maybe.push({ c, row, abs, src: e.srcToCopy })
      }
      if (maybe.length > 0) {
        // Cold: what the Mac kept in memory of the card is not what the card holds.
        const cold = await remountVolume(IPOD_MOUNT).catch((err) => ({ ok: false, mountPoint: undefined, error: String(err) }))
        if (!cold.ok || (cold.mountPoint && cold.mountPoint !== IPOD_MOUNT)) {
          console.warn(`activity-sync: ${maybe.length} song(s) a stopped sync may have left on the card are copied again — the card could not be remounted to check them (${cold.ok ? `it came back at ${cold.mountPoint}` : cold.error})`)
        } else {
          let checked = 0
          for (const m of maybe) {
            if (host.isCancelled()) {
              await host.writeJournal(null)
              return fail({ copied: 0, cancelled: true, error: 'Sync cancelled by user — nothing on the iPod was touched.', target })
            }
            host.sendProgress({ phase: 'preflight', current: ++checked, total: maybe.length, mode: 'full', title: 'Checking the songs already on the iPod…' })
            const same = await filesSameBytes(m.src, m.abs)
            if (!adoptFromInflight(m.c, m.row, await cardFileFacts(m.abs), same)) continue
            adopted.add(m.c.id)
            stayRows.set(m.c.id, { ...m.row })
          }
          console.log(`activity-sync: ${adopted.size} song(s) in all adopted; ${maybe.length} checked byte for byte against the last run's in-flight record`)
        }
      }
    }
  }
  const mode: 'swap' | 'full' = swap ? 'swap' : 'full'
  const keepIds = swap ? swap.stay : adopted
  const keepAbs = new Set(plan.filter((e) => keepIds.has(e.id)).map((e) => e.dstToCopy))
  if (swap) {
    console.log(`activity-sync: SWAP — ${swap.leave.length} out, ${swap.arrive.length} in, ${swap.stay.size} stay` +
      (swap.changed.length ? ` (${swap.changed.length} re-copied: the library file changed)` : ''))
    host.sendProgress({
      phase: 'preflight', current: target, total: target, mode,
      title: `Swapping: ${swap.leave.length.toLocaleString()} out, ${swap.arrive.length.toLocaleString()} in, ${swap.stay.size.toLocaleString()} stay`,
    })
  } else {
    console.log(`activity-sync: FULL copy — ${fullReason}`)
    host.sendProgress({ phase: 'preflight', current: target, total: target, mode, title: fullCopyLine(fullReason || 'nothing to keep') })
  }

  // ── 2c. Swap: fetch every arriving song from homemini BEFORE the card changes ──
  // 2026-11-08 (punkPod, Jake away on a slow Tailscale relay): one arrival's
  // fetch failed at copy time, after the interim catalog and the removals,
  // and stopped the whole swap ("Only 828 of 829 songs confirmed"). Fetched
  // first, a song homemini can't send is known while the card is still the
  // last sync's: a list-only iPod leaves it off (the set lands one fewer, the
  // reason in the result and the ledger), the Original lets a reserve take its
  // seat. A Mac too full to hold them stops the fetching early, and the rest
  // are fetched at copy time as before. A full copy is not fetched ahead (up
  // to 1,000 songs on the Mac's disk at once).
  const fetchFailedIds = new Set<number>()
  // The late probe (2026-11-08): a song not on this Mac that §1 didn't ask
  // about, because the last sync's record put it on the card, is asked now,
  // and only if the plan says it must move: a full copy, or its file changed.
  // A song that stays is never asked and never left off for a miss. A miss
  // here is handled like a fetch that failed ahead, below, still before the
  // card changes.
  const lateProbe = plan.filter((e) => askLater.has(e.id) && !keepIds.has(e.id))
  for (let k = 0; k < lateProbe.length; k++) {
    const e = lateProbe[k]
    if (host.isCancelled()) {
      await host.writeJournal(null)
      return fail({ copied: 0, cancelled: true, error: 'Sync cancelled by user — nothing on the iPod was touched.', target })
    }
    host.sendProgress({ phase: 'preflight', current: k + 1, total: lateProbe.length, mode, title: `Checking homemini: ${e.title}` })
    const r = await host.probeHomeminiTrack(e.id)
    if (!r.ok) {
      console.error(`activity-sync: homemini probe failed — "${e.title}" (id ${e.id}) must move: ${r.error}; the card is untouched`)
      fetchFailedIds.add(e.id)
    } else if (r.bytes && r.bytes > 0) {
      masterSizeById.set(e.id, r.bytes)   // homemini's master, over the record's
    }
  }
  // A song §1 left unconverted because the record put it on the card, and the
  // plan says must move after all (a full copy, or it changed): fetched and
  // converted now, still before the card changes. A song that stays never is.
  const lateWhy = new Map<number, string>()
  // A song kept on the card after a failed conversion that can't stay after all (a full copy,
  // or the card isn't what the sealed record says): left off and named, like any song whose
  // new copy couldn't be made. One that stays is said in the result as kept (Brief 266).
  for (const [id] of keptOnCard) {
    const e = plan.find((x) => x.id === id)
    if (keepIds.has(id)) { if (e) keptOldCopies.push(e.title); continue }
    console.warn(`activity-sync: "${e?.title ?? id}" can't keep its copy on the iPod (${swap ? 'it changed' : 'a full copy'}); left off`)
    fetchFailedIds.add(id)
    lateWhy.set(id, CONVERT_FAILED_THIS_TIME)
  }
  const convertLate = plan.filter((e) => e.later && !keepIds.has(e.id) && !fetchFailedIds.has(e.id))
  for (let k = 0; k < convertLate.length; k++) {
    const e = convertLate[k]
    if (host.isCancelled()) {
      await host.writeJournal(null)
      return fail({ copied: 0, cancelled: true, error: 'Sync cancelled by user — nothing on the iPod was touched.', target })
    }
    const rawOut = await prepareForCard({ i: e.i, id: e.id, title: e.title, dstToCopy: e.dstToCopy, needsPull: true, ...e.later! })
    // A song kept by the landed record was a converted copy: if converting it again gives
    // nothing (the mirror failed), it is refused and named, never copied as its master.
    const out: typeof rawOut = rawOut.ok && e.landed && !(rawOut.converted && rawOut.srcToCopy !== e.later!.localFile)
      ? { ok: false, kind: 'unconvertible', why: NOT_CONVERTED_AGAIN }
      : rawOut
    if (out.ok) {
      // A local master (kept by the landed record, now must move) is recorded with its revision;
      // a song staged from homemini has no local revision and is not recorded.
      const local = e.later!.needsPull === false
      const src = local ? await stat(e.later!.localFile).catch(() => null) : null
      const rawColon = e.later!.rawColon
      Object.assign(e, {
        srcToCopy: out.srcToCopy, dstToCopy: out.dstToCopy, restage: out.restage, knownSourceSize: out.knownSourceSize, later: undefined, landed: undefined,
        ...(out.converted ? { converted: { ...out.converted, rawColon, source: src ? { size: src.size, mtimeMs: src.mtimeMs } : null } } : {}),
      })
      dstById.set(e.id, out.dstToCopy)
      continue
    }
    const why = out.kind === 'stage' ? out.msg : out.why
    console.error(`activity-sync: "${e.title}" (id ${e.id}) must move and couldn't be prepared (${why}); the card is untouched`)
    fetchFailedIds.add(e.id)
    if (out.kind === 'unconvertible') lateWhy.set(e.id, out.why === NOT_CONVERTED_AGAIN ? NOT_CONVERTED_AGAIN : "its audio couldn't be converted for the iPod (damaged file)")
    if (out.kind === 'no-encoder' || out.kind === 'convert-failed') lateWhy.set(e.id, out.why)
  }
  if (swap) {
    const toFetch = plan.filter((e) => e.restage && e.i < reserveFrom && !keepIds.has(e.id) && !fetchFailedIds.has(e.id))
    for (let k = 0; k < toFetch.length; k++) {
      const e = toFetch[k]
      if (host.isCancelled()) {
        await host.writeJournal(null)
        return fail({ copied: 0, cancelled: true, error: 'Sync cancelled by user — nothing on the iPod was touched.', target })
      }
      host.sendProgress({ phase: 'preflight', current: k + 1, total: toFetch.length, mode, title: `Fetching from homemini: ${e.title}` })
      const staged = await host.stageTrack(e.restage!.colon, e.restage!.id)
      if (staged.ok) {
        preStaged.set(e.id, { abs: staged.abs, cleanup: staged.cleanup })
        continue
      }
      if (staged.reason === 'free-space') {
        console.warn(`activity-sync: fetching arrivals ahead stopped at ${k} of ${toFetch.length} (${staged.error}); the rest are fetched at copy time`)
        break
      }
      console.error(`activity-sync: arriving "${e.title}" (id ${e.id}) — homemini couldn't send it (${staged.error}); the card is untouched`)
      fetchFailedIds.add(e.id)
    }
  }
  if (fetchFailedIds.size > 0) {
    const gone = fetchFailedIds
    if (listOnly) {
      for (const t of tracks) if (gone.has(Number(t.id))) leftOff.push(leftOffSong(t, lateWhy.get(Number(t.id)) ?? LEFT_OFF_NO_FETCH))
      tracks = tracks.filter((t) => !gone.has(Number(t.id)))
      tsaBoarded = tsaBoarded.filter((p) => !gone.has(p.id))
      for (let k = plan.length - 1; k >= 0; k--) if (gone.has(plan[k].id)) plan.splice(k, 1)
      if (swap) {
        swap.arrive = swap.arrive.filter((id) => !gone.has(id))
        swap.changed = swap.changed.filter((id) => !gone.has(id))
      }
      target -= gone.size
      console.warn(`activity-sync: list-only set — homemini couldn't send ${gone.size} arriving song(s), left off; landing ${target} of ${requested}`)
      if (target === 0) {
        await host.writeJournal(null)
        return fail({
          copied: 0, target: 0, requested, landed: 0, shortfall: 0, leftOff,
          error: `None of the songs on this iPod's list could be fetched from homemini. Nothing on the iPod was touched.`,
        })
      }
    } else if (plan.filter((e) => !gone.has(e.id)).length < target) {
      await host.writeJournal(null)
      return fail({
        copied: 0, target, shortfall: gone.size,
        error: `homemini couldn't send ${gone.size} arriving song(s) and there are not enough replacements to make ${target}. Nothing on the iPod was touched.`,
      })
    } else {
      console.warn(`activity-sync: homemini couldn't send ${gone.size} arriving song(s); a reserve takes each seat at copy time`)
    }
  }

  // Never a half-updated card (swap only). At every moment the card's catalog
  // names only files that are on it: the old catalog until a catalog of the
  // songs that STAY replaces it, and only then does anything leave; arrivals
  // are files no catalog names until the final one. Unplugged at any point,
  // the iPod boots onto a whole list.
  //   cataloguedAbs — the files the catalog now on the card can name
  //   interimTouched / finalTouched — a catalog copy onto the card began
  let cataloguedAbs = new Set<string>(
    proof.ok ? [...proof.rows.values()].map((r) => join(IPOD_MOUNT, tsaRelFromColon(r.destPath, pathSep))) : [],
  )
  let interimTouched = false
  let finalTouched = false
  let catalogBakDone = false
  // The iTunesDB backed up on this Mac once per run, before the first file on the card is
  // removed or the first catalog is written (Brief 265 Part 3; ipod-db-backup.ts).
  /** The waves journal while this run replaces songs (ipod-replace-waves.ts); null otherwise. */
  let journal: WavesJournal | null = null
  let macBackup: { ok: true; dir: string | null } | { ok: false; reason: string } | null = null
  const backupRoot = host.dbBackupRoot ?? join(host.stateDir, 'itunesdb-backups')
  const backupOnMac = async (): Promise<{ ok: true; dir: string | null } | { ok: false; reason: string }> => {
    if (macBackup) return macBackup
    const b = await backupItunesDb({ mount: IPOD_MOUNT, root: backupRoot })
    if (b.ok && b.dir) console.log(`activity-sync: iTunesDB backed up to ${b.dir}`)
    if (!b.ok) console.error(`activity-sync: ${backupRefusal(b.reason)}`)
    macBackup = b.ok ? { ok: true, dir: b.dir } : { ok: false, reason: b.reason }
    return macBackup
  }

  const writtenById = new Map<number, { srcPath: string; dstPath: string; expectedSize: number }>()
  let copied = 0
  let kept = 0
  let copyErrors = 0
  let verifyAttempts = 0

  // The record of songs a dropped sync left on the card: obsolete once this run
  // empties the card again, swaps, or seals (Brief 260).
  const forgetPartial = (): Promise<void> => unlink(join(host.stateDir, PARTIAL_ON_CARD_FILE)).catch((err: NodeJS.ErrnoException) => {
    if (err?.code !== 'ENOENT') console.warn('activity-sync: could not remove the partial-on-card record:', err)
  })

  // What each card file of this run will be, and for which iPod (Brief 260
  // part 2): carried in the in-flight and catalogued manifests, so a run that
  // dies with no partial record still lets the next one adopt what is on the
  // card, byte for byte (parseInflightCard). Songs fetched from homemini at
  // copy time have no size yet and are left out: they are copied again.
  let cardRecordMemo: ReturnType<typeof buildInflightCard> | null = null
  const inflightCardRecord = async (): Promise<ReturnType<typeof buildInflightCard>> => {
    if (cardRecordMemo) return cardRecordMemo
    const rows: SwapManifestRow[] = []
    for (const e of plan) {
      if (e.restage || e.later) continue
      const size = e.knownSourceSize ?? (await stat(e.srcToCopy).catch(() => null))?.size ?? 0
      rows.push({ id: e.id, destPath: relOf(e.dstToCopy), identity: identityById.get(e.id) || '', size, sourceSize: masterSizeById.get(e.id) || 0 })
    }
    cardRecordMemo = buildInflightCard(cardIdentity, rows)
    return cardRecordMemo
  }

  const rewipeAndStop = async (why: ActivitySyncResult): Promise<ActivitySyncResult> => {
    // Another iPod is there now: this clean-up is for the one the sync was writing to.
    { const other = await differentIpod(IPOD_MOUNT, false); if (other) return { ...why, error: other } }
    await forgetPartial()
    try {
      for (const p of await listIpodMusicFiles(IPOD_MOUNT)) {
        try { await unlink(p) } catch { /* best effort */ }
      }
      await retireScratch(IPOD_MOUNT, 'abort after wipe')
    } catch { /* best effort */ }
    console.error(`activity-sync: abort after wipe — re-emptied Music so Mini cannot index a ${why.landed ?? 'partial'} set. ${why.error}`)
    // Say so in the result: the screen used to claim "the new songs are on
    // the card" after a Verify abort that had just removed them (10-17).
    const error = [why.error || 'Sync stopped.', REWIPED_NOTE].join(' ')
    return { ...why, error }
  }

  // A swap that stops leaves the card on a whole catalog: the files this run
  // copied (which no catalog on the card names) come off again; the songs the
  // catalog names are never touched. Once the final catalog's copy has begun,
  // every file it names is already on the card, so nothing is removed.
  const swapStop = async (why: ActivitySyncResult): Promise<ActivitySyncResult> => {
    { const other = await differentIpod(IPOD_MOUNT, false); if (other) return { ...why, error: other } }
    // Whatever catalog the card holds now, the round trip's ledger must
    // match it: if Play Counts is gone but the catalog is the one whose
    // totals the gate recorded, those totals start over (else the next plays
    // read as negative deltas and are lost).
    try {
      const itunes = join(IPOD_MOUNT, 'iPod_Control', 'iTunes')
      const db = await readFile(join(itunes, 'iTunesDB'))
      const pcLeft = await stat(join(itunes, 'Play Counts')).then(() => true, () => false)
      await startRoundTripGeneration(host.stateDir, db, pcLeft)
    } catch (err) {
      console.warn('activity-sync: swap stop — round-trip generation check failed (non-blocking):', err)
    }
    await forgetPartial()
    if (finalTouched) return { ...why, mode, swap: swapCounts() }
    let removed = 0
    try {
      for (const p of await listIpodMusicFiles(IPOD_MOUNT)) {
        if (cataloguedAbs.has(p)) continue
        // A replacement's hidden original or staged copy is never deleted here: the next sync
        // settles it from the waves journal (recoverFromJournal).
        if (ownerOfSide(p)) continue
        try { await unlink(p); removed++ } catch { /* best effort */ }
      }
    } catch { /* best effort */ }
    let restored = false
    if (!interimTouched && proveCardForSwap(priorManifestRaw, priorSealRaw, await readCardState(IPOD_MOUNT)).ok) {
      // The card re-proves as exactly what the last sync left (its catalog,
      // every file, nothing else): give back its seal and manifest, so the
      // next Sync swaps again instead of copying everything.
      const seal = parseTsaSeal(priorSealRaw)
      if (seal && priorManifestRaw && typeof priorManifestRaw === 'object') {
        try {
          await host.writeSeal(seal)
          await host.writeManifest(priorManifestRaw as Record<string, unknown>)
          restored = true
        } catch (err) {
          console.warn('activity-sync: swap stop — could not give back the last seal (next sync copies in full):', err)
        }
      }
    }
    console.error(`activity-sync: swap stopped — took ${removed} file(s) copied this run back off; the card's catalog names ${cataloguedAbs.size} song(s), all on it${restored ? ' (the last sync\'s seal is back)' : ''}. ${why.error}`)
    // "Nothing was deleted" (the no-room refusal's words) only when this run took no file off the
    // card: none here, and no wave released an original before the stop (Brief 266).
    const said = removed > 0 || replacedIds.size > 0 || leftEarly > 0
      ? (why.error || '').replace(/\s*Nothing was deleted\./g, '')
      : why.error
    const error = [said || 'Sync stopped.', swapKeptNote(cataloguedAbs.size, restored)].join(' ')
    return { ...why, error, mode, swap: swapCounts() }
  }
  const stopAfterTouch = (why: ActivitySyncResult): Promise<ActivitySyncResult> =>
    swap ? swapStop(why) : rewipeAndStop(why)
  const swapCounts = () => swap
    ? { out: swap.leave.length + replacedIds.size, in: copied, stayed: kept, changed: swap.changed.length }
    : undefined

  // ── The catalog, written, put on the card and proven (interim or final) ──
  // 'final' is the whole set. 'interim' (swap only) is the songs that stay,
  // written BEFORE any file leaves; its progress stays on the Remove step.
  type CatalogOk = { ok: true; tracks: Array<Record<string, unknown>>; readback: { tracks: Array<Record<string, unknown>> }; md5: string; bytes: number }
  type CatalogFail = { ok: false; touchedCard: boolean; result: ActivitySyncResult }
  const putCatalog = async (
    tracks: Array<Record<string, unknown>>,
    playlists: Array<Record<string, unknown>>,
    kind: 'interim' | 'final',
    /** Size each song's card file must have — what was proven, never a fresh stat. */
    expectedSize: Map<number, number>,
  ): Promise<CatalogOk | CatalogFail> => {
    const target = tracks.length
    const interim = kind === 'interim'
    const say = (title: string, current = 1, total = 1): void => host.sendProgress(interim
      ? { phase: 'copy', current, total, title: `Removing — ${title}`, mode }
      : { phase: 'db', current, total, title })
    const stop = (touchedCard: boolean, r: Omit<ActivitySyncResult, 'ok'> & { error: string }): CatalogFail =>
      ({ ok: false, touchedCard, result: fail(r) })
    { const other = await differentIpod(IPOD_MOUNT, false); if (other) return stop(false, { copied: 0, error: other }) }
    await host.writeJournal('db')
    if (interim) say('writing the song list for the songs that stay…', 0)
    else host.sendProgress({ phase: 'db', current: 0, total: 1, title: 'Writing iTunesDB...' })

    // Stamp iTunesDB sizes from the card, not library.json.
    // Write tracks in firmware-fold title order so Music > Songs is A–Z
    // even if type-52 key 3 (Songs) is discarded. stamp sortArtist for mhod 22
    // (Artists). mhia + the type-52 tables (3 Songs, 4 Albums, 5 Artists,
    // 7 Genres) are built inside write_itunesdb.
    tracks = orderTracksForIpodTitleIndex(tracks.map((t) => stampIpodSortArtist(t)))
    // Sample rate, bitrate and length from the file that is on the iPod, not the master
    // (Brief 265 Part 3; ipod-file-stamps.ts). Probed once per file, remembered.
    // A host with no convert cache (tests, replicas) stamps as before.
    if (host.convertCacheDir) {
      const convertCacheDir = host.convertCacheDir
      const stampCache = createFileStampCache({ file: host.stampCacheFile ?? join(host.tempDir, 'jaketunes-ipod-file-stamps.json') })
      const restamped = await applyFileStamps(tracks,
        (t) => fileToStamp(dstById.get(Number(t.id)), writtenById.get(Number(t.id))?.srcPath, convertCacheDir),
        stampCache)
      await stampCache.flush()
      if (restamped > 0) console.log(`activity-sync: stamped ${restamped} song(s) from the file on the iPod (sample rate, bitrate, length)`)
    }
    for (const t of tracks) {
      const dst = dstById.get(Number(t.id))
      if (!dst) continue
      try {
        const sz = (await stat(dst)).size
        t.fileSize = fileSizeForItunesDb(sz)
        t.sampleRate = sampleRateForItunesDb(t.sampleRate as number | undefined)
        const remembered = writtenById.get(Number(t.id))
        if (remembered) remembered.expectedSize = sz
      } catch { /* the guard below names it */ }
      if (!String(t.title || '').trim()) {
        const base = String(t.path || '').split(':').pop() || 'Unknown'
        t.title = base.replace(/\.[^.]+$/, '') || 'Unknown'
      }
      if (!String(t.artist || '').trim()) t.artist = String(t.albumArtist || t.album || 'Unknown Artist')
    }
    const unlistable = tracks.filter((t) => !ipodFirmwareWillList(t))
    if (unlistable.length > 0) {
      return stop(false, {
        copied, copyErrors, target, landed: target - unlistable.length, shortfall: unlistable.length, verifyAttempts,
        error: `${unlistable.length} song(s) Mini 1.4.1 will not list. Not writing a catalog. ${unlistable.slice(0, 3).map((t) => `${t.artist} — ${t.title}`).join('; ')}`,
      })
    }

    // The catalog is written alphabetically (artist > album > track). The
    // 2026-08-28 belief that Mini 1.4.1 lists Artists in this PHYSICAL order
    // was wrong: its Music menus read the type-52 tables, which db_reader
    // had keyed in the wrong numbering until 2026-10-17 (see _sort_indices).
    // The physical order stays — harmless, and conformCatalogIdOrder re-mints
    // ids against it. Playlists reference dbids, so their order is untouched.
    tracks = orderForIpodCatalog(tracks)

    // Never catalog a missing file: every song this catalog names must be on
    // the card right now at the size that was proven. Firmware 1.4.1 aborts
    // Songs on a missing file; it does not skip it.
    const onCardNow = new Map<string, number>()
    const guardRows: Array<{ id: number; destPath: string; size: number }> = []
    for (const t of tracks) {
      const id = Number(t.id)
      const dst = dstById.get(id) || ''
      const colon = relOf(dst)
      const sz = dst ? (await stat(dst).catch(() => null))?.size : undefined
      if (sz !== undefined) onCardNow.set(colon, sz)
      guardRows.push({ id, destPath: colon, size: expectedSize.get(id) ?? -1 })
    }
    const notOnCard = rowsMissingOnCard(guardRows, onCardNow)
    if (notOnCard.length > 0) {
      const gone = new Set(notOnCard)
      const sample = tracks.filter((t) => gone.has(Number(t.id))).slice(0, 3).map((t) => `${t.artist} — ${t.title}`).join('; ')
      return stop(false, {
        copied, copyErrors, target, landed: target - notOnCard.length, shortfall: notOnCard.length, verifyAttempts,
        error: `${notOnCard.length} song(s) the catalog would list are not on the card at their proven size. Not writing a catalog. ${sample}`,
      })
    }

    // ── 5. Build catalog locally, copy to CF, prove bytes+hash+N ──
    const ipodDb = join(IPOD_MOUNT, 'iPod_Control', 'iTunes', 'iTunesDB')
    // One .bak per run (the catalog the run started from): a swap's second
    // catalog write must not spend another write on a copy of its interim.
    if (!catalogBakDone) {
      // On this Mac first: no backup, no catalog write (Brief 265 Part 3; ipod-db-backup.ts).
      const backup = await backupOnMac()
      if (!backup.ok) return stop(false, { copied, copyErrors, target, error: backupRefusal(backup.reason) })
      catalogBakDone = true
      try { await copyFile(ipodDb, ipodDb + '.bak') } catch { /* non-fatal */ }
    }
    const localDb = join(host.tempDir, `jaketunes-itunesdb-${host.pid}`)
    // Album covers for a colour iPod (ipod-artwork.ts); nothing for a mini.
    const localArt = join(host.tempDir, `jaketunes-artwork-${host.pid}`)
    const artArgs = host.resolveArtworkFile
      ? await prepareArtworkArgs(tracks, host.resolveArtworkFile, localArt, (line) => console.log(`activity-sync: ${line}`), { ipodStateDir: host.stateDir, usbFamily: host.artworkFamilyByUsb, usbDecides: host.artworkUsbDecides === true })
      : []
    // Hebrew names become English (or readable Latin) in the song list only: no iPod draws
    // Hebrew (2026-12-13, ipod-hebrew-names.ts). `tracks` itself keeps its names.
    const ipodNameTranslations = host.ipodNameTranslations ?? (async () => ({}))
    const written = await spawnPythonJson(
      python,
      [host.coreScript('core/db_reader.py'), '--write', localDb, '--template', ipodDb, '--ipod-root', IPOD_MOUNT, ...artArgs],
      JSON.stringify({ tracks: namesForIpodDatabase(tracks, await ipodNameTranslations()), playlists, masterName: input.ipodName }),
    )
    if (written.err && (written.err as NodeJS.ErrnoException).code === 'ENOENT') {
      return stop(false, { copied, copyErrors, error: host.pythonHint || PYTHON_INSTALL_HINT, target })
    }
    if (written.code !== 0) {
      try { await unlink(localDb) } catch { /* temp */ }
      return stop(false, {
        copied, copyErrors, target,
        error: safeIpcError(`DB write failed (code ${written.code}): ${written.stderr}`, 'tool-failed'),
      })
    }
    console.log('activity-sync stderr:', written.stderr)
    if (artArgs.length > 0) artwork = artworkOutcome(written.stdout)
    const coversAfterList = artArgs.length > 0 && coversFollowSongList(written.stdout)
    // Firmware finds songs by binary search on mhit id — ids must ascend in
    // record order or songs silently vanish from About (the 819 saga).
    const conform = await conformCatalogIdOrder(localDb)
    if (!conform.ok) {
      try { await unlink(localDb) } catch { /* temp */ }
      // A swap hasn't touched this catalog: its Play Counts still belongs to
      // it and must stay (retiring it made later plays read as negative
      // deltas against the round trip's totals — review of #377).
      if (!swap) await retireScratch(IPOD_MOUNT, 'catalog order conform failed')
      return stop(false, {
        copied, copyErrors, target,
        error: `The catalog could not be conformed to firmware id order (${conform.error}). Previous catalog is untouched. Sync again.`,
      })
    }
    console.log(`activity-sync: ${conform.summary}`)
    // What this kind of iPod asks of its song list beyond the one layout (Brief 270 D): done to
    // the file on this Mac, after the ids are final and before its md5 is taken. Nothing for
    // every kind that syncs today.
    if (host.finishSongList) {
      const finished = await host.finishSongList(localDb, target)
      if (!finished.ok) {
        console.error(`activity-sync: song list not finished for this iPod (${finished.why}): ${finished.detail}`)
        try { await unlink(localDb) } catch { /* temp */ }
        if (!swap) await retireScratch(IPOD_MOUNT, 'song list finish refused')
        return stop(false, { copied, copyErrors, target, error: finished.error })
      }
      if (finished.did !== 'nothing') console.log(`activity-sync: ${finished.summary}`)
    }
    const contig = await ensureContiguousDb(localDb, python)
    console.log(`activity-sync: ${contig.summary}`)
    if (!contig.ok) {
      try { await unlink(localDb) } catch { /* temp */ }
      if (!swap) await retireScratch(IPOD_MOUNT, 'catalog contiguity failed')
      return stop(false, {
        copied, copyErrors, target,
        error: `The catalog was written but could not be laid down as one piece (${contig.error}). Previous catalog is untouched. Sync again.`,
      })
    }
    if (coversAfterList) {
      // A Classic finds each cover by a number in the song's own record, handed out afresh
      // each sync, so its covers and its song list must be the same sync's (ipod-artwork.ts).
      // The old index comes off now; the new covers go on once the list is proven on the card.
      try {
        if (await differentIpod(IPOD_MOUNT)) throw new Error('another iPod is there')
        console.log(`activity-sync: ${(await retireCoversIndex(IPOD_MOUNT)).summary}`)
      } catch (artErr) {
        console.warn('activity-sync: old cover index not taken off (non-fatal):', artErr)
      }
    } else if (artArgs.length > 0) {
      try {
        if (await differentIpod(IPOD_MOUNT)) throw new Error('another iPod is there')
        console.log(`activity-sync: ${(await installArtworkOnIpod(localArt, IPOD_MOUNT)).summary}`)
      } catch (artErr) {
        console.warn('activity-sync: artwork install failed (non-fatal):', artErr)
      }
      await clearLocalArtwork(localArt)
    }
    if (interim) say('song list for the songs that stay written')
    else host.sendProgress({ phase: 'db', current: 1, total: 1, title: 'iTunesDB written' })

    if (interim) say(`putting the ${target}-song list on the card…`)
    else host.sendProgress({ phase: 'db', current: 1, total: 1, title: `Putting the ${target}-song catalog on the card…` })
    const writeCatalogManifest = async (): Promise<void> => {
      try {
        await host.writeManifest({
          syncedAt: new Date().toISOString(),
          status: interim ? 'interim' : 'catalogued',
          sealed: false,
          count: target,
          tracks: tracks.map((t) => ({
            id: Number(t.id),
            destPath: relOf(dstById.get(Number(t.id)) || ''),
            identity: identityById.get(Number(t.id)) || '',
          })),
          cardRecord: await inflightCardRecord(),
        })
      } catch (mErr) {
        console.warn(`activity-sync: ${kind} manifest write failed (non-fatal):`, mErr)
      }
    }
    // While songs are being replaced, the journal names this song list before it goes on the
    // card, so a run that dies while writing or proving it is settled from the journal.
    if (journal) {
      const next: WavesJournal = { ...journal, inflight: { md5: contig.md5 } }
      try {
        await writeWavesJournal(host.stateDir, next)
        journal = next
      } catch (err) {
        try { await unlink(localDb) } catch { /* temp */ }
        return stop(false, { copied, copyErrors, target, error: `Couldn’t write this iPod’s replacement record on this Mac (${err instanceof Error ? err.message : String(err)}). Nothing on the iPod was changed.` })
      }
    }
    let catalogConsecutive = 0
    let readback: { tracks: Array<Record<string, unknown>> } | null = null
    let cardBytes: Buffer | null = null
    const CATALOG_PROOF_ROUNDS = 4
    for (let round = 1; round <= CATALOG_PROOF_ROUNDS; round++) {
      if (catalogConsecutive === 0) {
        try {
          { const other = await differentIpod(IPOD_MOUNT, false); if (other) throw new Error(other) }
          if (interim) interimTouched = true
          else finalTouched = true
          // Never a half-written iTunesDB (Brief 260 part 2): the new one goes on
          // the card under a temporary name, is confirmed there, and only then
          // renamed over the old. A drop mid-write leaves the old one as it was.
          const ipodDbNew = join(dirname(ipodDb), CATALOG_TEMP_NAME)
          await (host.copyCatalogToCard ?? ((a: string, b: string) => copyFile(a, b)))(localDb, ipodDbNew)
          const conf = await confirmWriteOnCard(localDb, ipodDbNew)
          if (!conf.ok) {
            console.error(`activity-sync: catalog copy not confirmed (${conf.reason})`)
            await unlink(ipodDbNew).catch(() => undefined)
            continue
          }
          await rename(ipodDbNew, ipodDb)
          // The card's catalog has changed: say at once which song each
          // record is, so the round trip and the iPod's identity can map it
          // even if the run (or the power) stops during the proof below.
          // Unsealed — a swap never trusts it.
          await writeCatalogManifest()
        } catch (copyErr) {
          console.error('activity-sync: catalog copy onto the card failed:', copyErr)
          continue
        }
      }
      await retireScratch(IPOD_MOUNT, 'after catalog copy')
      const flush = await remountVolume(IPOD_MOUNT)
      if (!flush.ok) {
        await retireScratch(IPOD_MOUNT, 'remount failed after catalog copy')
        try { await unlink(localDb) } catch { /* temp */ }
        return stop(true, {
          copied, copyErrors, target, landed: 0, shortfall: target, verifyAttempts,
          error: `The catalog file never made it onto the card — remount failed (${flush.error}). The Mini does not have ${target} songs. Do not unplug — sync again.`,
        })
      }
      host.setDetectedMount(flush.mountPoint || IPOD_MOUNT)
      await retireScratch(flush.mountPoint || IPOD_MOUNT, 'after remount')
      let onCard: Buffer
      try {
        onCard = await readFile(ipodDb)
      } catch {
        catalogConsecutive = 0
        continue
      }
      const cardMd5 = createHash('md5').update(onCard).digest('hex')
      try {
        readback = await host.readIpodDatabase()
      } catch {
        catalogConsecutive = 0
        continue
      }
      const match = catalogBytesMatch({
        onCardBytes: onCard.length,
        localBytes: contig.bytes,
        onCardMd5: cardMd5,
        localMd5: contig.md5,
        trackCount: readback.tracks.length,
        target,
      })
      console.log(`activity-sync: ${kind} catalog proof ${round}/${CATALOG_PROOF_ROUNDS} — card ${onCard.length}b md5 ${cardMd5.slice(0, 8)} tracks=${readback.tracks.length} vs local ${contig.bytes}b md5 ${contig.md5.slice(0, 8)} target=${target} match=${match}`)
      if (match) {
        cardBytes = onCard
        catalogConsecutive++
        if (catalogOnCardProven(catalogConsecutive, match)) {
          console.log(`activity-sync: ${kind} catalog ON CARD — ${target} tracks, ${contig.bytes} bytes, held across two remounts`)
          break
        }
      } else {
        catalogConsecutive = 0
      }
    }
    try { await unlink(localDb) } catch { /* temp */ }
    if (!readback || !cardBytes || !catalogOnCardProven(catalogConsecutive, catalogConsecutive >= 2)) {
      return stop(true, {
        copied, copyErrors, target, landed: 0, shortfall: target, verifyAttempts,
        error: `The ${target}-song catalog never committed to the card. Mac cache is not the Mini — that is how Songs became 450. Not calling this done. Sync again without unplugging.`,
      })
    }
    if (coversAfterList) {
      // The song list these covers were numbered for is on the card: now the covers. If they
      // don't all land, no index is left, so the iPod shows no covers rather than wrong ones.
      try {
        if (await differentIpod(IPOD_MOUNT)) throw new Error('another iPod is there')
        const art = await installArtworkOnIpod(localArt, IPOD_MOUNT)
        console.log(`activity-sync: ${art.summary}`)
        if (!art.installed) console.log(`activity-sync: ${(await retireCoversIndex(IPOD_MOUNT)).summary}`)
        // These went on after the song list's last remount: push them to the card now.
        else await flushCardCaches()
      } catch (artErr) {
        console.warn('activity-sync: artwork install failed (non-fatal):', artErr)
      }
      await clearLocalArtwork(localArt)
    }

    const onDevice = readback.tracks.length
    if (onDevice !== target) {
      return stop(true, {
        copied, copyErrors, target, landed: onDevice, shortfall: target - onDevice, verifyAttempts,
        error: `Catalog on the card lists ${onDevice} of ${target}. Not calling this done.`,
      })
    }

    const missingRows: Array<{ title: string; artist: string; path: string }> = []
    for (const t of readback.tracks as Array<{ path?: string; title?: string; artist?: string }>) {
      const colon = String(t.path || '')
      const abs = colon ? join(IPOD_MOUNT, tsaRelFromColon(colon, pathSep)) : ''
      try {
        if (!colon) throw new Error('no-path')
        const sz = (await stat(abs)).size
        if (sz <= 0) throw new Error('empty')
      } catch {
        missingRows.push({ title: String(t.title || ''), artist: String(t.artist || ''), path: colon })
      }
    }
    if (missingRows.length > 0) {
      const sample = missingRows.slice(0, 8).map((r) => `${r.artist} — ${r.title}`).join('; ')
      await host.writeReport({
        syncedAt: new Date().toISOString(), target,
        landed: onDevice - missingRows.length, shortfall: missingRows.length,
        verifyPasses: verifyAttempts, copied, copyErrors,
        failed: missingRows.slice(0, 40).map((r, i) => ({ id: i, title: r.title, artist: r.artist, path: r.path })),
      })
      return stop(true, {
        copied, copyErrors, target, landed: onDevice - missingRows.length, shortfall: missingRows.length, verifyAttempts,
        error: `Sync verify failed: ${missingRows.length} of ${onDevice} catalog songs are not on the card. Firmware 1.4.1 aborts Songs, it does not skip ${missingRows.length}. ${sample}`,
      })
    }

    const semanticScript = host.coreScript('core/tools/itdb_verify.py')
    const semantic = await new Promise<{ ok: boolean; output: string }>((done) => {
      const check = spawn(python, [semanticScript, ipodDb, '--root', IPOD_MOUNT, '--expect', String(target)], { env: pythonEnv() })
      let output = ''
      check.stdout.on('data', (d: Buffer) => { output += d.toString() })
      check.stderr.on('data', (d: Buffer) => { output += d.toString() })
      check.on('error', (err: Error) => done({ ok: false, output: safeIpcError(err, 'tool-failed') }))
      check.on('close', (checkCode: number) => done({ ok: checkCode === 0, output }))
    })
    if (!semantic.ok) {
      console.error(`activity-sync: FIRMWARE SEMANTIC VALIDATION FAILED:\n${semantic.output}`)
      await host.writeReport({
        syncedAt: new Date().toISOString(), target, landed: 0, shortfall: target,
        verifyPasses: verifyAttempts, copied, copyErrors,
        failed: [{ id: 0, title: 'iTunesDB semantic validation failed', artist: '', path: '' }],
      })
      return stop(true, {
        copied, copyErrors, target, landed: 0, shortfall: target, verifyAttempts,
        error: `The ${target} files are on the iPod, but its catalog contains firmware-invalid song records. JakeTunes refused to claim success. Sync again to rebuild the catalog.`,
      })
    }
    console.log(`activity-sync: firmware-semantic validation GREEN for all ${target} tracks`)

    // A new catalog is a new play-count generation. The writer is not
    // byte-deterministic today, so the sha1 always moves; if it ever stops
    // moving, the round trip must still start counting from zero for this
    // catalog (the old Play Counts was ingested before the sync and retired).
    const playCountsLeft = await stat(join(IPOD_MOUNT, 'iPod_Control', 'iTunes', 'Play Counts')).then(() => true, () => false)
    await startRoundTripGeneration(host.stateDir, cardBytes, playCountsLeft)
      .catch((err) => console.warn('activity-sync: round-trip generation note failed (non-blocking):', err))

    // While songs are being replaced, every proven catalog is a commit: its Mac backup and the
    // journal (what the card holds now) are written before anything else happens to the card.
    if (journal) {
      const b = await backupItunesDb({ mount: IPOD_MOUNT, root: backupRoot })
      if (!b.ok) return stop(true, { copied, copyErrors, target, error: backupRefusal(b.reason) })
      const rows: JournalRow[] = tracks.map((t) => {
        const id = Number(t.id)
        return { id, destPath: relOf(dstById.get(id) || ''), identity: identityById.get(id) || '', size: expectedSize.get(id) ?? 0, sourceSize: masterSizeById.get(id) || 0 }
      })
      const next: WavesJournal = { ...journal, rows, committed: { md5: contig.md5, bytes: contig.bytes, backupDir: b.dir }, inflight: null, open: journal.open ? { ...journal.open, state: 'committed' } : null }
      try {
        await writeWavesJournal(host.stateDir, next)
        journal = next
      } catch (err) {
        return stop(true, { copied, copyErrors, target, error: `Couldn’t write this iPod’s replacement record on this Mac (${err instanceof Error ? err.message : String(err)})` })
      }
    }
    return { ok: true, tracks, readback, md5: contig.md5, bytes: contig.bytes }
  }

  // The card is about to change: from here until a new seal, the last
  // sync's seal no longer describes it. (Cleared here, not before Prepare:
  // a refusal that never touched the card keeps the last seal, so the next
  // Sync can still swap.)
  // Songs to replace: the Mac backup and the waves journal come before anything else happens,
  // the clearing of the last seal included, so no moment of this run leaves the card unprovable.
  {
    // Everything is fetched; the card is about to change.
    const no = await stillTheCheckedIpod()
    if (no) return fail({ copied: 0, error: no })
  }
  if (swap && replaceIds.size > 0 && proof.ok) {
    const b = await backupOnMac()
    if (!b.ok) {
      await host.writeJournal(null)
      return fail({ copied: 0, target, error: backupRefusal(b.reason) })
    }
    const st = await readCardState(IPOD_MOUNT)
    try {
      if (!st.catalog) throw new Error('the song list on the iPod can’t be read')
      journal = { version: 1, rows: [...proof.rows.values()], committed: { ...st.catalog, backupDir: b.dir }, inflight: null, history: proof.history, open: null }
      await writeWavesJournal(host.stateDir, journal)
    } catch (err) {
      await host.writeJournal(null)
      return fail({ copied: 0, target, error: `Couldn’t write this iPod’s replacement record on this Mac (${err instanceof Error ? err.message : String(err)}). Nothing on the iPod was changed.` })
    }
  }
  await host.clearSeal()
  try {
    await host.writeManifest({
      syncedAt: new Date().toISOString(),
      status: 'in-flight',
      sealed: false,
      count: target,
      tracks: tracks.map((t) => ({
        id: Number(t.id),
        title: String(t.title || ''),
        artist: String(t.artist || ''),
        album: String(t.album || ''),
      })),
      cardRecord: await inflightCardRecord(),
    })
    console.log(`activity-sync: MANIFEST in-flight — ${target} songs boarded, not sealed`)
  } catch (mErr) {
    console.warn('activity-sync: manifest write failed (non-fatal):', mErr instanceof Error ? mErr.message : mErr)
  }

  // The landed record describes the card as the last seal left it: gone before this sync
  // changes anything on the card, and written again only when this sync seals (Brief 265 Part 5).
  {
    const dropped = await deleteLandedRecord(host.stateDir)
    if (!dropped.ok) {
      await host.writeJournal(null)
      return fail({ copied: 0, target, error: `Couldn’t clear this iPod’s record of converted songs on this Mac (${dropped.error}). Nothing on the iPod was changed.` })
    }
  }
  // ── 2d. Replace in waves (Brief 265 Parts 2-3; ipod-replace-waves.ts) ──
  // The same song with a new card file (a new format, a re-ripped master, a new recipe; at its
  // path, or at a new one for a new extension) is replaced BESIDE its original, in waves sized
  // to the card's free space. Each wave: the journal says it's open (staged); its new copies are
  // staged as `.name.jtnew` and confirmed; put in place (the original kept as `.name.jtorig`,
  // or left at its old path); the catalog naming them is written and proven, which backs it up
  // on the Mac and marks the wave committed in the journal (putCatalog); only then are the
  // originals deleted and the wave closed. A run that stops anywhere is settled and picked up
  // by the next one from the journal (recoverFromJournal, proveCardFromJournal).
  if (swap && replaceIds.size > 0 && proof.ok && journal) {
    const sw = swap
    const proven = proof
    const byId = new Map(plan.map((e) => [e.id, e]))
    const absOf = (colon: string): string => join(IPOD_MOUNT, tsaRelFromColon(colon, pathSep))
    const colonOf = (abs: string): string => tsaNormalizeColonPath(abs.startsWith(IPOD_MOUNT) ? abs.slice(IPOD_MOUNT.length + 1) : abs)
    const leavingRows = sw.leave.filter((r) => !replaceIds.has(r.id))
    /** A song whose new copy isn't ready keeps its original exactly as it is. */
    const keepOriginal = (id: number, why: string): void => {
      const e = byId.get(id)
      const row = proven.rows.get(id)
      if (!e || !row) return
      console.warn(`activity-sync: "${e.title}" keeps its copy on the iPod (${why})`)
      keptOldCopies.push(e.title)
      e.dstToCopy = absOf(row.destPath)
      dstById.set(id, e.dstToCopy)
      const t = tracks.find((x) => Number(x.id) === id)
      if (t) t.path = row.destPath
      keepIds.add(id)
      stayRows.set(id, row)
      keepAbs.add(e.dstToCopy)
    }
    const pending: Array<WaveItem & { e: CopyPlanEntry; row: SwapManifestRow; oldAbs: string }> = []
    for (const id of replaceIds) {
      const e = byId.get(id)
      const row = proven.rows.get(id)
      if (!e || !row) continue
      if (fetchFailedIds.has(id) || e.later) { keepOriginal(id, 'its new copy could not be made'); continue }
      const newSize = e.knownSourceSize ?? (await stat(e.srcToCopy).catch(() => null))?.size ?? 0
      if (!(newSize > 0)) { keepOriginal(id, 'its new copy has no size'); continue }
      pending.push({ id, newSize, e, row, oldAbs: absOf(row.destPath) })
    }
    const current = new Map<number, SwapManifestRow>(proven.rows)
    const sourceFor = async (e: CopyPlanEntry): Promise<{ abs: string; cleanup: () => Promise<void> }> => {
      const held = preStaged.get(e.id)
      if (held) return { abs: held.abs, cleanup: async () => {} }
      if (e.restage) {
        const staged = await host.stageTrack(e.restage.colon, e.restage.id)
        if (!staged.ok) throw new Error(staged.error)
        return { abs: staged.abs, cleanup: staged.cleanup }
      }
      return { abs: e.srcToCopy, cleanup: async () => {} }
    }
    /**
     * The files a stop keeps: every one the song list on the card names now, and every one the
     * last committed song list names (`current`). Brief 266: this used to be the card's list
     * alone, so one failed read or parse of it gave an empty set and swapStop deleted every song
     * on the card; and after a wave whose new list landed but failed its proof, the old files
     * of a song changing extension (.m4a to .mp3) were named by neither and were deleted before
     * any commit. A list that can't be read keeps `current`'s files, never nothing.
     */
    const listedOnCard = async (): Promise<Set<string>> => {
      const keep = new Set<string>([...current.values()].map((r) => absOf(r.destPath)))
      const db = await readFile(join(IPOD_MOUNT, 'iPod_Control', 'iTunes', 'iTunesDB')).catch(() => null)
      const listed = db ? catalogSizesByPath(db) : null
      for (const c of listed?.keys() ?? []) keep.add(absOf(c))
      return keep
    }
    const setOpen = async (open: WavesJournal['open']): Promise<void> => {
      const next: WavesJournal = { ...journal!, open }
      await writeWavesJournal(host.stateDir, next)
      journal = next
    }
    /**
     * Before a commit: each original straight back over its new copy (one rename, never a delete
     * first). A rename that fails (a card dropping out) falls back to copying the original over
     * it, so the song list on the card still describes the files on it. true only when every
     * original went back by rename: anything less leaves the journal open for the next sync.
     */
    const putBack = async (placed: Array<{ dst: string; orig: string | null }>): Promise<boolean> => {
      let all = true
      for (const pl of [...placed].reverse()) {
        // Another iPod at the path: its files are not ours to rename. The journal stays open.
        if (await differentIpod(IPOD_MOUNT)) return false
        if (pl.orig) {
          const moved = await rename(pl.orig, pl.dst).then(() => true, () => false)
          if (moved) continue
          all = false
          await copyFile(pl.orig, pl.dst).catch((e) => console.error(`activity-sync: couldn't put ${pl.dst} back yet (the next sync does, from the journal):`, e instanceof Error ? e.message : e))
        } else {
          const gone = await unlink(pl.dst).then(() => true, (e: NodeJS.ErrnoException) => e.code === 'ENOENT')
          if (!gone) all = false
        }
      }
      return all
    }
    // Songs leaving the iPod go first (Brief 266 1e). On a full card a replacement has no room
    // beside its original until they are gone; they used to go only after the waves, so a full
    // iPod stopped halfway. Same order as the removal step below: a song list of only the songs
    // that stay (each one still to be replaced at its original, untouched) is written and proven
    // first; then only the leaving songs' own files go, never one that list names, never a file
    // a staying or replaced song uses. A song list that can't be read back removes nothing here.
    // Only songs no longer on the list: a song that stays with a new copy made later (a changed
    // identity, a new path without a fingerprint) keeps its file until the removal step below.
    const onList = new Set(candidates.map((c) => c.id))
    const goneRows = leavingRows.filter((r) => !onList.has(r.id))
    if (goneRows.length > 0) {
      { const other = await differentIpod(IPOD_MOUNT, false); if (other) return fail({ copied: 0, target, error: other }) }
      const out = goneRows.length
      host.sendProgress({ phase: 'copy', current: 0, total: out, mode, title: `Removing ${out.toLocaleString()} song${out === 1 ? '' : 's'} leaving the iPod…` })
      const stayIds = new Set<number>([...keepIds, ...replaceIds].filter((id) => current.has(id)))
      const atOriginal = (on: boolean): void => {
        for (const p of pending) {
          const t = tracks.find((x) => Number(x.id) === p.id)
          if (t) t.path = on ? p.row.destPath : colonOf(p.e.dstToCopy)
          dstById.set(p.id, on ? p.oldAbs : p.e.dstToCopy)
        }
      }
      atOriginal(true)
      const interim = await putCatalog(
        tracks.filter((t) => stayIds.has(Number(t.id))),
        playlists.map((p) => ({ ...p, trackIds: (Array.isArray(p.trackIds) ? p.trackIds : []).filter((id) => stayIds.has(Number(id))) })).filter((p) => p.trackIds.length > 0),
        'interim', new Map([...stayIds].map((id) => [id, current.get(id)!.size])))
      atOriginal(false)
      if (!interim.ok) {
        cataloguedAbs = await listedOnCard()
        return swapStop(interim.result)
      }
      const db = await readFile(join(IPOD_MOUNT, 'iPod_Control', 'iTunes', 'iTunesDB')).catch(() => null)
      const listed = db ? catalogSizesByPath(db) : null
      if (!listed) {
        console.warn('activity-sync: the song list on the iPod couldn\'t be read back — the songs leaving stay on it until the removal step')
      } else {
        const named = new Set([...listed.keys()].map((c) => absOf(c).toLowerCase()))
        const inUse = new Set([...keepAbs, ...pending.flatMap((p) => [p.oldAbs, p.e.dstToCopy])].map((a) => a.toLowerCase()))
        for (const r of goneRows) {
          const abs = absOf(r.destPath)
          if (named.has(abs.toLowerCase()) || inUse.has(abs.toLowerCase())) continue
          { const other = await differentIpod(IPOD_MOUNT); if (other) return fail({ copied: 0, target, error: other }) }
          try {
            await unlink(abs)
            leftEarly++
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') console.warn(`activity-sync: ${abs} left for the removal step:`, err instanceof Error ? err.message : err)
          }
          current.delete(r.id)
        }
        // Songs still on the list that leave their old file (re-copied later) need the removal
        // step's own song list; with none, that step only sweeps.
        removedEarly = goneRows.length === leavingRows.length
        console.log(`activity-sync: took ${leftEarly} song(s) leaving the iPod off before replacing ${pending.length}`)
      }
      cataloguedAbs = await listedOnCard()
    }
    const total = pending.length
    let replaced = 0
    while (pending.length > 0) {
      { const other = await differentIpod(IPOD_MOUNT, false); if (other) return fail({ copied: 0, target, error: other }) }
      if (host.isCancelled()) {
        cataloguedAbs = await listedOnCard()
        return swapStop(fail({ copied: 0, cancelled: true, error: `Sync cancelled by user — ${replaced} song(s) were replaced; the rest are as they were.`, target }))
      }
      const fsInfo = await statfs(IPOD_MOUNT).catch(() => null)
      const free = host.cardFreeBytes
        ? (await host.cardFreeBytes(IPOD_MOUNT).catch(() => null)) ?? 0
        : fsInfo ? Number(fsInfo.bavail) * Number(fsInfo.bsize) : 0
      const itunes = join(IPOD_MOUNT, 'iPod_Control', 'iTunes')
      const dbBytes = (await stat(join(itunes, 'iTunesDB')).catch(() => null))?.size ?? 0
      const artBytes = (await stat(join(IPOD_MOUNT, 'iPod_Control', 'Artwork', 'ArtworkDB')).catch(() => null))?.size ?? 0
      const reserve = waveReserveBytes(dbBytes, artBytes)
      const cluster = fsInfo ? Number(fsInfo.bsize) : 4096
      let wave = nextWave(pending, free, reserve, cluster).map((w) => pending.find((p) => p.id === w.id)!)
      if (wave.length === 0) {
        const smallest = pending.reduce((a, b) => (b.newSize < a.newSize ? b : a))
        const msg = noRoomForReplacement(smallest.e.title, smallest.newSize, free, reserve)
        console.error(`activity-sync: ${msg}`)
        cataloguedAbs = await listedOnCard()
        return swapStop(fail({ copied: 0, target, error: msg }))
      }
      // 1. The journal says this wave is open (staged) before the card is touched.
      try {
        await setOpen({ state: 'staged', items: wave.map((w) => ({ id: w.id, dstColon: colonOf(w.e.dstToCopy), oldColon: w.row.destPath })) })
      } catch (err) {
        cataloguedAbs = await listedOnCard()
        return swapStop(fail({ copied: 0, target, error: `Couldn’t write this iPod’s replacement record on this Mac (${err instanceof Error ? err.message : String(err)}). Nothing on the iPod was changed.` }))
      }
      host.sendProgress({ phase: 'copy', current: replaced, total, mode, title: `Replacing ${wave.length} song${wave.length === 1 ? '' : 's'} beside the old copies…` })
      // 2. Stage each new copy beside its original. A song whose copy can't be made or doesn't
      //    land is skipped (it keeps its original); the rest of the wave goes on.
      const skipped = new Set<number>()
      for (const w of wave) {
        const tmp = sideName(w.e.dstToCopy, NEW_TAG)
        { const other = await differentIpod(IPOD_MOUNT); if (other) return fail({ copied: 0, target, error: other }) }
        try {
          const src = await sourceFor(w.e)
          try {
            await mkdir(dirname(tmp), { recursive: true })
            await copyFile(src.abs, tmp)
            const conf = await confirmWriteOnCard(src.abs, tmp)
            if (!conf.ok) throw new Error(`it didn't land on the card (${conf.reason})`)
          } finally { await src.cleanup() }
        } catch (err) {
          await unlink(tmp).catch(() => undefined)
          skipped.add(w.id)
          keepOriginal(w.id, `its new copy couldn't be put on the iPod: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      for (let k = pending.length - 1; k >= 0; k--) if (skipped.has(pending[k].id)) pending.splice(k, 1)
      wave = wave.filter((w) => !skipped.has(w.id))
      if (wave.length === 0) continue
      // 3. Put in place. Before the commit, any failure puts each original straight back over
      //    its new copy (one rename, never a delete first); a rename that fails is left for the
      //    next sync to settle from the journal.
      const placed: Array<{ dst: string; orig: string | null }> = []
      try {
        for (const w of wave) {
          const dst = w.e.dstToCopy
          { const other = await differentIpod(IPOD_MOUNT); if (other) throw new Error(other) }
          if (dst === w.oldAbs) {
            const orig = sideName(dst, ORIG_TAG)
            await rename(dst, orig)
            placed.push({ dst, orig })
          } else {
            placed.push({ dst, orig: null })   // a new path: the original stays at its own until the commit
          }
          await rename(sideName(dst, NEW_TAG), dst)
        }
      } catch (err) {
        const allBack = await putBack(placed)
        if (!(await differentIpod(IPOD_MOUNT))) for (const w of wave) await unlink(sideName(w.e.dstToCopy, NEW_TAG)).catch(() => undefined)
        if (allBack) await setOpen(null).catch(() => undefined)
        const msg = `Couldn't put the new copies on the iPod (${err instanceof Error ? err.message : String(err)}). ${allBack ? 'Every song is as it was.' : 'Some songs couldn\'t be put back yet; the next sync puts them back first.'}`
        console.error(`activity-sync: ${msg}`)
        cataloguedAbs = await listedOnCard()
        return swapStop(fail({ copied: 0, target, error: msg }))
      }
      // 4. Commit: the catalog of every song on the card now (the staying ones, this wave's new
      //    copies, the ones still to replace at their originals). Proven, then backed up and
      //    marked committed in the journal by putCatalog.
      const inWave = new Set(wave.map((w) => w.id))
      const next = new Map(current)
      for (const w of wave) next.set(w.id, { ...w.row, destPath: colonOf(w.e.dstToCopy), size: w.newSize, sourceSize: masterSizeById.get(w.id) || w.row.sourceSize })
      const inCatalog = new Set<number>([...keepIds, ...replaceIds].filter((id) => next.has(id)))
      const waiting = pending.filter((p) => !inWave.has(p.id))
      for (const p of waiting) { const t = tracks.find((x) => Number(x.id) === p.id); if (t) t.path = p.row.destPath; dstById.set(p.id, p.oldAbs) }
      const sizes = new Map<number, number>()
      for (const id of inCatalog) sizes.set(id, next.get(id)!.size)
      const committed = await putCatalog(
        tracks.filter((t) => inCatalog.has(Number(t.id))),
        playlists.map((p) => ({ ...p, trackIds: (Array.isArray(p.trackIds) ? p.trackIds : []).filter((id) => inCatalog.has(Number(id))) })).filter((p) => p.trackIds.length > 0),
        'interim', sizes)
      for (const p of waiting) { const t = tracks.find((x) => Number(x.id) === p.id); if (t) t.path = colonOf(p.e.dstToCopy); dstById.set(p.id, p.e.dstToCopy) }
      if (!committed.ok) {
        if (!committed.touchedCard) {
          // The card's song list is untouched: every original of the wave goes back now. The
          // journal is closed only when all of them did; otherwise the next sync finishes it.
          if (await putBack(placed)) await setOpen(null).catch(() => undefined)
        } else {
          // The new song list may be on the card: nothing is put back now. The journal still says
          // the wave is open (staged), so the next sync puts the committed song list and the
          // originals back, from the journal and the Mac backup.
          console.error('activity-sync: a replacement wave\'s song list may be on the card — left for the next sync to settle from the journal')
        }
        cataloguedAbs = new Set([...(await listedOnCard()), ...placed.map((pl) => pl.dst)])
        return swapStop(committed.result)
      }
      // 5. Released: the wave's originals go now that the catalog names the replacements.
      for (const w of wave) {
        const gone = w.e.dstToCopy === w.oldAbs ? sideName(w.oldAbs, ORIG_TAG) : w.oldAbs
        { const other = await differentIpod(IPOD_MOUNT); if (other) return fail({ copied: replaced, target, error: other }) }
        await unlink(gone).catch((err) => console.warn(`activity-sync: original ${gone} left behind (the next sync removes it):`, err instanceof Error ? err.message : err))
        keepIds.add(w.id)
        stayRows.set(w.id, next.get(w.id)!)
        keepAbs.add(w.e.dstToCopy)
        replacedIds.add(w.id)
        current.set(w.id, next.get(w.id)!)
      }
      try { await setOpen(null) } catch (err) {
        console.warn('activity-sync: the journal still says a wave is open (the next sync finishes releasing it):', err instanceof Error ? err.message : err)
      }
      cataloguedAbs = await listedOnCard()
      replaced += wave.length
      for (let k = pending.length - 1; k >= 0; k--) if (inWave.has(pending[k].id)) pending.splice(k, 1)
      console.log(`activity-sync: replaced ${wave.length} song(s) in a wave (${replaced}/${total}); originals released after the catalog was committed`)
    }
    // Replaced (or kept) songs stay where they are now: nothing below removes or copies them again.
    sw.arrive = sw.arrive.filter((id) => !keepIds.has(id))
    sw.leave = leavingRows
  }

  // ── 3. Remove (swap) or wipe (full) ──
  // The song list is written on top of the one on the card (db_reader.py --template). With none
  // there, or one that isn't a song list, the write would fail AFTER the wipe and leave the iPod
  // empty: so nothing is touched and the sync stops (Brief 265 Part 6, the journal's way out).
  if (!(await cardHasSongListFile(IPOD_MOUNT))) {
    await host.writeJournal(null)
    return fail({ copied: 0, target, error: 'The iPod has no song list file to write to, so nothing on it was changed. Set the iPod up in Finder (restore it there if Finder asks), then sync again.' })
  }
  // The catalog is backed up on this Mac before the first file leaves the card
  // (Brief 265 Part 3): no backup, nothing removed, nothing wiped.
  if (!swap || swap.leave.length > 0) {
    const backup = await backupOnMac()
    if (!backup.ok) {
      await host.writeJournal(null)
      return fail({ copied: 0, target, error: backupRefusal(backup.reason) })
    }
  }
  if (swap && swap.leave.length > 0 && !removedEarly) {
    // First the card gets a catalog of only the songs that stay. From then
    // on, deleting a leaving song can't leave the iPod pointing at nothing.
    { const other = await differentIpod(IPOD_MOUNT, false); if (other) return fail({ copied: 0, target, error: other }) }
    const out = swap.leave.length
    host.sendProgress({ phase: 'copy', current: 0, total: out, mode, title: `Removing ${out.toLocaleString()} song${out === 1 ? '' : 's'} leaving the iPod…` })
    const stayIds = keepIds
    const stayTracks = tracks.filter((t) => stayIds.has(Number(t.id)))
    const stayPlaylists = playlists
      .map((p) => ({ ...p, trackIds: (Array.isArray(p.trackIds) ? p.trackIds : []).filter((id) => stayIds.has(Number(id))) }))
      .filter((p) => p.trackIds.length > 0)
    const interim = await putCatalog(stayTracks, stayPlaylists, 'interim', new Map([...stayRows].map(([id, r]) => [id, r.size])))
    if (!interim.ok) return swapStop(interim.result)
    cataloguedAbs = new Set(keepAbs)
    host.sendProgress({ phase: 'copy', current: 0, total: out, mode, title: `Removing ${out.toLocaleString()} song${out === 1 ? '' : 's'} — the iPod now lists the ${stayIds.size.toLocaleString()} that stay` })
  } else if (!swap) {
    host.sendProgress({
      phase: 'copy', current: 0, total: 1, mode,
      title: adopted.size > 0
        ? `Wiping the iPod — keeping the ${adopted.size.toLocaleString()} song${adopted.size === 1 ? '' : 's'} the stopped sync already copied…`
        : 'Wiping the iPod for a clean rebuild…',
    })
  }
  if (!swap || swap.leave.length > 0 || strays > 0) {
    let wiped = 0
    try {
      let streak = 0
      let listedNow: string[] = []
      for (let pass = 0; pass < ACTIVITY_WIPE_MAX_PASSES; pass++) {
        { const other = await differentIpod(IPOD_MOUNT, false); if (other) return fail({ copied: 0, target, error: other }) }
        const listed = await listIpodMusicFiles(IPOD_MOUNT)
        for (const p of listed) {
          if (keepAbs.has(p)) continue
          if (swap && ownerOfSide(p)) continue   // a replacement's hidden file: the waves journal settles it
          try { await unlink(p); wiped++ } catch { /* retry */ }
        }
        listedNow = await listIpodMusicFiles(IPOD_MOUNT)
        streak = keepStreak(wipeListingMatchesKeep(listedNow, keepAbs), streak)
        console.log(`activity-sync: ${swap ? 'REMOVE' : 'WIPE'} pass ${pass + 1}/${ACTIVITY_WIPE_MAX_PASSES} listed=${listed.length} now=${listedNow.length} keep=${keepAbs.size} streak=${streak}`)
        if (streak >= ACTIVITY_WIPE_EMPTY_STREAK) break
        await new Promise((r) => setTimeout(r, 250))
      }
      if (streak < ACTIVITY_WIPE_EMPTY_STREAK) {
        const extra = listedNow.filter((p) => !keepAbs.has(p)).length
        const missing = [...keepAbs].filter((p) => !listedNow.includes(p)).length
        if (swap) {
          return swapStop(fail({
            copied: 0, target,
            error: `The swap’s removal step could not settle the iPod (${extra} leaving file${extra === 1 ? '' : 's'} still there, ${missing} staying file${missing === 1 ? '' : 's'} vanished). Reseat the cable and sync again — nothing new was copied.`,
          }))
        }
        return fail({
          copied: 0,
          error: `Activity wipe could not settle the iPod (${extra} leftover file${extra === 1 ? '' : 's'}, ${missing} kept file${missing === 1 ? '' : 's'} vanished). Reseat the cable and sync again — nothing new was copied.`,
          target,
        })
      }
      await retireScratch(IPOD_MOUNT, swap ? 'after remove' : 'after wipe')
      console.log(`activity-sync: ${swap ? 'REMOVE' : 'WIPE'} deleted ${wiped} file(s) — card holds exactly the ${keepAbs.size} kept, rebuilding to ${target}`)
    } catch (e) {
      if (swap) {
        return swapStop(fail({
          copied: 0, target,
          error: `The swap’s removal step failed (${e instanceof Error ? e.message : String(e)}). Nothing new was copied.`,
        }))
      }
      return fail({
        copied: 0,
        error: `Activity wipe failed (${e instanceof Error ? e.message : String(e)}). Nothing was copied.`,
        target,
      })
    }
  }

  // ── 3b. Copy what is not already there ──
  const restageById = new Map<number, { colon: string; id: number }>()
  for (const e of plan) if (e.restage) restageById.set(e.id, e.restage)
  const prepareSource = async (entry: { id: number; localFile: string }): Promise<{ abs: string; cleanup: () => Promise<void> }> => {
    const held = preStaged.get(entry.id)
    if (held) return { abs: held.abs, cleanup: async () => {} }   // released when the run ends
    // A song kept by the landed record has no mirror yet: a recopy makes it now (never the master).
    const kept = plan.find((e) => e.id === entry.id)
    if (kept?.landed && kept.later) {
      const out = await prepareForCard({ i: kept.i, id: kept.id, title: kept.title, dstToCopy: kept.dstToCopy, ...kept.later, needsPull: false })
      if (!out.ok) throw new Error(out.kind === 'stage' ? out.msg : out.why)
      // Never the lossless master in place of the converted copy the card held.
      if (!out.converted || out.srcToCopy === kept.later.localFile) throw new Error(NOT_CONVERTED_AGAIN)
      return { abs: out.srcToCopy, cleanup: async () => {} }
    }
    const rs = restageById.get(entry.id)
    if (!rs) return { abs: entry.localFile, cleanup: async () => {} }
    const staged = await host.stageTrack(rs.colon, rs.id)
    if (!staged.ok) throw new Error(staged.error)
    return { abs: staged.abs, cleanup: staged.cleanup }
  }
  // Copy counts only arrivals: a song that stays is not copied and says nothing.
  const copyTotal = Math.max(1, target - keepIds.size)
  // List-only: an arrival homemini can't send at copy time is left off, as at
  // Prepare, never a stopped sync (2026-11-08). Not a full Mac disk: that stops.
  const droppedAtCopy = new Set<number>()

  // ── Riding out a USB drop (Brief 260) ──
  // Each song's outcome is settled once; a drop rewinds the loop to the song
  // it was writing and to any confirmed song the card lost meanwhile.
  const planIndex = new Map(plan.map((e, k) => [e.id, k]))
  const settled = new Set<number>()
  const cardMtime = new Map<number, number>()
  /** Songs whose write failed while the card seemed fine: the card may have been on its way out, so one more try after a drop. */
  const writeFailedIds = new Set<number>()
  const copyStartedAt = nowMs()
  const pace = pacesWrites(cardIdentity.hardware, input.ipodModel)
  let bytesWritten = 0
  let bytesSincePause = 0
  let drops = 0
  const cardThere = (): Promise<boolean> => stat(join(IPOD_MOUNT, 'iPod_Control')).then(() => true, () => false)
  // The probe writes a small file: never onto another iPod than the checked one.
  const probeCard = async (m: string): Promise<boolean> => (await differentIpod(m)) ? false : (host.probeCard ?? probeCardWrites)(m)
  const mountDev = (m: string): Promise<number | null> => stat(m).then((st) => st.dev, () => null)
  // The device the mount is now: a card that reset and came back is another st_dev.
  let cardDev = await mountDev(IPOD_MOUNT)
  /** One failed copy, judged (classifyCopyFailure): only a card that really went is a drop. */
  const judgeFailure = async (err: unknown, src: string) => {
    const code = failureCode(err)
    const there = await cardThere()
    const dev = there ? await mountDev(IPOD_MOUNT) : null
    const sameDevice = !there || cardDev === null || dev === cardDev
    const facts = { code, cardThere: there, sameDevice, sourceReadable: true, cardProbeOk: true }
    // Reading the source and probing the card cost time: only for an error that could be either.
    if (classifyCopyFailure(facts) !== 'card-file') return classifyCopyFailure(facts)
    facts.sourceReadable = await fileReadsWhole(src)
    if (facts.sourceReadable) facts.cardProbeOk = await probeCard(IPOD_MOUNT).catch(() => false)
    return classifyCopyFailure(facts)
  }

  /** Move every card path from the old mount to the new one (same card, new /Volumes name). */
  const rebaseCard = (to: string): void => {
    const from = IPOD_MOUNT
    if (to === from) return
    const move = (abs: string): string => (abs === from || abs.startsWith(from + pathSep) ? to + abs.slice(from.length) : abs)
    for (const e of plan) e.dstToCopy = move(e.dstToCopy)
    for (const [id, d] of dstById) dstById.set(id, move(d))
    for (const w of writtenById.values()) w.dstPath = move(w.dstPath)
    cataloguedAbs = new Set([...cataloguedAbs].map(move))
    const k = [...keepAbs].map(move)
    keepAbs.clear()
    for (const p of k) keepAbs.add(p)
    IPOD_MOUNT = to
    host.setDetectedMount(to)
    console.warn(`activity-sync: the iPod came back at ${to} (was ${from}); every card path follows it`)
  }

  /** The files confirmed on the card before a drop, as the next sync can adopt them. */
  const partialRows = (): PartialRow[] => {
    const rows: PartialRow[] = []
    for (const [id, w] of writtenById) {
      const mtimeMs = cardMtime.get(id)
      const identity = identityById.get(id) || ''
      if (!mtimeMs || !identity || !(w.expectedSize > 0)) continue
      rows.push({ id, destPath: relOf(w.dstPath), identity, size: w.expectedSize, sourceSize: masterSizeById.get(id) || 0, mtimeMs })
    }
    return rows
  }

  /** The iPod didn't come back (or another did, or Jake cancelled while it was away): touch nothing on any card, keep the record. */
  const dropStop = async (why: string, cancelled = false): Promise<ActivitySyncResult> => {
    const rows = partialRows()
    let recorded = false
    try {
      await writeFile(join(host.stateDir, PARTIAL_ON_CARD_FILE),
        JSON.stringify(buildPartialOnCard(cardIdentity, rows, new Date().toISOString()), null, 1), 'utf-8')
      recorded = true
    } catch (err) {
      console.warn('activity-sync: could not keep the record of the songs left on the card (the next sync copies them again):', err)
    }
    // "Copies only the rest" only when the next sync can adopt them: the record is
    // written and names this iPod (parsePartialOnCard refuses a card with no identity).
    const adoptable = recorded && identityKnown(cardIdentity)
    console.error(`activity-sync: stopped after a drop — ${rows.length} confirmed song(s) left on the card${adoptable ? ' for the next sync to adopt' : ' (the next sync copies them again)'}; nothing on the card was touched. ${why}`)
    const error = [why, dropKeptNote(rows.length, adoptable)].join(' ')   // `why` is one of the drop lines sync-failure-copy maps
    if (cancelled) host.sendProgress({ phase: 'cancelled', current: copied, total: copyTotal, title: '' })
    return {
      ...fail({ copied, kept, copyErrors, target, landed: writtenById.size, shortfall: target - writtenById.size, error }),
      ...(cancelled ? { cancelled: true } : {}),
      mode, ...(swap ? { swap: swapCounts() } : {}),
    }
  }

  /**
   * The card went away at `step` (the copy, the check across remounts, or the
   * song list) while writing `file`: wait for this iPod to come back (Brief
   * 260). Back: every path follows it, and `lost` names the confirmed songs
   * that are gone or short on it now. Not back (or another iPod, or too many
   * drops, or cancelled): the stop that touches no card and keeps the record.
   */
  type Ride = { back: true; lost: number[] } | { back: false; result: ActivitySyncResult }
  const rideOutDrop = async (step: 'copy' | CardStep, err: unknown, file: string): Promise<Ride> => {
    drops++
    const droppedAt = nowMs()
    const words = DROP_STEP_WORDS[step]
    const facts: DropFacts = {
      at: new Date().toISOString(),
      ipod: input.ipodName || cardIdentity.markerId || IPOD_MOUNT,
      hardware: cardIdentity.hardware,
      step,
      songsDone: writtenById.size,
      songsTotal: target,
      bytesWritten,
      secondsIn: (droppedAt - copyStartedAt) / 1000,
      file,
      error: [errnoCode(err), err instanceof Error ? err.message : String(err)].filter(Boolean).join(' '),
      goneSeconds: null,
      outcome: 'never-back',
    }
    const noteDrop = async (outcome: DropFacts['outcome'], goneMs: number | null): Promise<void> => {
      facts.outcome = outcome
      facts.goneSeconds = goneMs === null ? null : goneMs / 1000
      console.error(dropLogLine(facts))
      await appendFile(join(host.stateDir, 'ipod-drops.jsonl'), JSON.stringify(facts) + '\n', 'utf-8')
        .catch((e) => console.warn('activity-sync: drop log append failed (non-blocking):', e))
    }
    const stopped = async (why: string, cancelled = false): Promise<Ride> => ({ back: false, result: await dropStop(why, cancelled) })
    if (drops > MAX_DROPS_PER_RUN) {
      await noteDrop('too-many', null)
      return stopped(`The iPod kept disconnecting ${words} (${drops} times). Try another cable or USB port.`)
    }
    if (!identityKnown(cardIdentity)) {
      await noteDrop('never-back', null)
      return stopped(`The iPod disconnected ${words} and didn’t come back. It has no identity JakeTunes can check, so the sync was not carried on.`)
    }
    const say = (title: string): void => host.sendProgress(step === 'copy'
      ? { phase: 'copy', current: copied + copyErrors, total: copyTotal, title }
      : { phase: step === 'verify' ? 'verify' : 'db', current: 0, total: 1, title })
    say(DROP_WAITING_LINE)
    const back = await waitForSameIpod({
      mount: IPOD_MOUNT,
      before: cardIdentity,
      read: readIdentity,
      present: async (m) => stat(join(m, 'iPod_Control')).then(() => true, () => false),
      others: host.otherIpodMounts ?? (async () => {
        const out: string[] = []
        for (const m of await listMountPoints().catch(() => [] as string[])) {
          if (m !== IPOD_MOUNT && await isIpodMount(m)) out.push(m)
        }
        return out
      }),
      probe: (m) => probeCard(m),
      isCancelled: () => host.isCancelled(),
      now: nowMs,
      sleep: sleepMs,
      startedAt: droppedAt,
    })
    if (!back.back && back.why === 'cancelled') {
      await noteDrop('cancelled', back.goneMs)
      return stopped('Sync cancelled by user while the iPod was disconnected.', true)
    }
    if (!back.back) {
      await noteDrop(back.why === 'other-ipod' ? 'other-ipod' : 'never-back', back.goneMs)
      return stopped(back.why === 'other-ipod'
        ? `The iPod disconnected ${words} and a different iPod came back. Nothing was written to it.`
        : `The iPod disconnected ${words} and didn’t come back.`)
    }
    await noteDrop('back', back.goneMs)
    rebaseCard(back.mount)
    cardDev = await mountDev(IPOD_MOUNT)
    console.log(`activity-sync: the iPod is back after ${(back.goneMs / 1000).toFixed(1)}s (${step})`)
    // What was confirmed before the drop must still be there, at its size.
    const lost: number[] = []
    for (const [id, w] of writtenById) {
      const now = await cardFileFacts(w.dstPath)
      if (!now || now.size !== w.expectedSize) lost.push(id)
    }
    return { back: true, lost }
  }

  /** A step after the copy failed: is the card gone, another device, or wedged? */
  const cardWentAwayNow = async (): Promise<boolean> => {
    const there = await cardThere()
    const dev = there ? await mountDev(IPOD_MOUNT) : null
    const sameDevice = !there || cardDev === null || dev === cardDev
    const cardProbeOk = there && sameDevice ? await probeCard(IPOD_MOUNT).catch(() => false) : false
    return cardWentAway({ cardThere: there, sameDevice, cardProbeOk })
  }

  for (let i = 0; i < plan.length; i++) {
    const e = plan[i]
    if (writtenById.size >= target) break   // #47: N reached — the rest were reserves
    if (settled.has(e.id) || writtenById.has(e.id)) continue
    if (host.isCancelled()) {
      host.sendProgress({ phase: 'cancelled', current: copied, total: copyTotal, title: '' })
      return stopAfterTouch({ ok: false, copied, kept, copyErrors, cancelled: true, error: 'Sync cancelled by user', target })
    }
    if (keepIds.has(e.id)) {
      writtenById.set(e.id, { srcPath: e.srcToCopy, dstPath: e.dstToCopy, expectedSize: stayRows.get(e.id)?.size ?? 0 })
      const facts = await cardFileFacts(e.dstToCopy)
      if (facts) cardMtime.set(e.id, facts.mtimeMs)
      // A song replaced in a wave was copied (beside its original), not kept as it was.
      if (replacedIds.has(e.id)) copied++
      else kept++
      settled.add(e.id)
      continue
    }
    host.sendProgress({ phase: 'copy', current: copied + copyErrors, total: copyTotal, title: e.title })
    if (fetchFailedIds.has(e.id)) {   // the Original: homemini couldn't send it (probe or fetch ahead); a reserve takes the seat
      copyErrors++
      settled.add(e.id)
      continue
    }
    let copySrc = e.srcToCopy
    let release = async () => {}
    const held = preStaged.get(e.id)
    if (held) {
      copySrc = held.abs   // fetched before the card changed; released when the run ends
    } else if (e.restage) {
      const staged = await host.stageTrack(e.restage.colon, e.restage.id)
      if (!staged.ok) {
        console.error(`activity-sync: skipping "${e.title}" — ${staged.error}`)
        settled.add(e.id)
        if (listOnly && staged.reason !== 'free-space') {
          const t = tracks.find((x) => Number(x.id) === e.id)
          leftOff.push(leftOffSong(t ?? { id: e.id, title: e.title }, LEFT_OFF_NO_FETCH))
          droppedAtCopy.add(e.id)
          continue
        }
        copyErrors++
        continue
      }
      copySrc = staged.abs
      release = staged.cleanup
    }
    let dropErr: unknown = null
    // A failed copy is judged (judgeFailure): a card that really went is a drop; a
    // bad file on a card that's still there gets one more try, then is a miss (#47:
    // a reserve takes the seat); the Mac's own file unreadable is a miss.
    try {
      for (let attempt = 1; ; attempt++) {
        let failure: unknown = null
        try {
          { const other = await differentIpod(IPOD_MOUNT); if (other) return dropStop(other) }
          const dir = e.dstToCopy.substring(0, e.dstToCopy.lastIndexOf(pathSep))
          await mkdir(dir, { recursive: true })
          await copyToCard(copySrc, e.dstToCopy)
          const conf = await confirmWriteOnCard(copySrc, e.dstToCopy)
          if (!conf.ok) {
            failure = new Error(conf.reason || 'write not confirmed')
          } else {
            const sz = (await stat(copySrc)).size
            writtenById.set(e.id, { srcPath: e.srcToCopy, dstPath: e.dstToCopy, expectedSize: sz })
            const facts = await cardFileFacts(e.dstToCopy)
            if (facts) cardMtime.set(e.id, facts.mtimeMs)
            copied++
            settled.add(e.id)
            bytesWritten += sz
            bytesSincePause += sz
            host.sendProgress({ phase: 'copy', current: copied + copyErrors, total: copyTotal, title: e.title })
          }
        } catch (err) {
          failure = err
        }
        if (failure === null) break
        const verdict = await judgeFailure(failure, copySrc)
        if (verdict === 'drop') { dropErr = failure; break }
        if (verdict === 'card-file' && attempt === 1) {
          console.warn(`activity-sync: "${e.title}" failed on the card (${failureCode(failure)}) while the iPod is still there — trying it once more`)
          continue
        }
        const where = verdict === 'source' ? 'the Mac’s copy of it can’t be read' : verdict === 'card-file' ? 'the card won’t take it' : 'copy failed'
        console.error(`activity-sync: copy miss for "${e.title}" — ${where}:`, failure)
        copyErrors++
        settled.add(e.id)
        // A source that can't be read won't read after a drop either; a card-side miss may.
        if (verdict !== 'source') writeFailedIds.add(e.id)
        break
      }
    } finally {
      await release()
    }

    if (dropErr === null) {
      // Gentler on the old hard-drive iPods (1G–4G, mini): a short breather
      // every 200 MB. The fsync per file is confirmWriteOnCard's F_FULLFSYNC.
      if (pace && bytesSincePause >= OLD_IPOD_PAUSE_EVERY_BYTES) {
        bytesSincePause = 0
        await pauseUnlessCancelled(OLD_IPOD_PAUSE_MS, sleepMs, () => host.isCancelled())
      }
      continue
    }

    // ── The card went away mid-write ──
    const ride = await rideOutDrop('copy', dropErr, `${e.title} → ${relOf(e.dstToCopy)}`)
    if (!ride.back) return ride.result
    const lost = ride.lost
    if (lost.some((id) => keepIds.has(id))) {
      // A song the catalog on the card names went missing: not ours to patch mid-copy.
      return stopAfterTouch(fail({
        copied, kept, copyErrors, target, landed: writtenById.size - lost.length, shortfall: target - writtenById.size + lost.length,
        error: `The iPod disconnected during the copy and came back missing ${lost.length} song(s) it already had. Only ${writtenById.size - lost.length} of ${target} songs confirmed on the card after copy. Not writing a catalog. Sync again.`,
      }))
    }
    let rewindTo = i
    for (const id of lost) {
      writtenById.delete(id)
      cardMtime.delete(id)
      settled.delete(id)
      copied--
      rewindTo = Math.min(rewindTo, planIndex.get(id) ?? i)
    }
    for (const id of writeFailedIds) {
      settled.delete(id)
      copyErrors--
      rewindTo = Math.min(rewindTo, planIndex.get(id) ?? i)
    }
    writeFailedIds.clear()
    if (lost.length > 0) console.warn(`activity-sync: after the drop ${lost.length} confirmed song(s) were gone or short on the card — copying them again`)
    console.log(`activity-sync: the iPod is back — ${writtenById.size} confirmed song(s) intact, carrying on from "${plan[rewindTo]?.title}"`)
    host.sendProgress({ phase: 'copy', current: copied + copyErrors, total: copyTotal, title: DROP_BACK_LINE })
    i = rewindTo - 1
  }

  if (droppedAtCopy.size > 0) {
    target -= droppedAtCopy.size
    console.warn(`activity-sync: list-only set — homemini couldn't send ${droppedAtCopy.size} song(s) at copy time, left off; landing ${target} of ${requested}`)
    if (target === 0) {
      return stopAfterTouch(fail({
        copied, kept, copyErrors, target: 0, requested, landed: 0, shortfall: 0, leftOff,
        error: `None of the songs on this iPod's list could be fetched from homemini. Not writing a catalog.`,
      }))
    }
  }
  // #47: the card holds what landed (primaries + any reserve that replaced a
  // miss); a miss that was replaced is not a failure, so copyErrors no longer
  // refuses the catalog on its own.
  tracks = tracks.filter((t) => writtenById.has(Number(t.id)))
  tsaBoarded = tracks.map((t) => tsaBoardPassenger({
    ...t,
    destPath: ipodPlayableDestPath(String(t.path || '')),
  }))
  if (copied + kept !== target || writtenById.size !== target || tracks.length !== target) {
    return stopAfterTouch(fail({
      copied, kept, copyErrors, target, landed: writtenById.size,
      shortfall: target - writtenById.size,
      error: `Only ${writtenById.size} of ${target} songs confirmed on the card after copy. Not writing a catalog — that is how Songs became 486. Sync again.`,
    }))
  }
  if (copyErrors > 0) {
    console.warn(`activity-sync: ${copyErrors} copy miss(es) replaced — still ${target}/${target} on the card`)
  }

  // ── 4. Prove N files across remounts (the whole set, staying songs too) ──
  if (!host.isMac) {
    return stopAfterTouch(fail({
      copied, copyErrors, target,
      error: 'Activity Sync can only prove the card on macOS (cold remount). Nothing was sealed.',
    }))
  }

  /** §4: null when the whole set held across two remounts, else why not. */
  const proveSetOnCard = async (): Promise<{ result: ActivitySyncResult; provenSize: null } | { result: null; provenSize: Map<number, number> }> => {
    // Built at each try: after a drop the card may be at another /Volumes path.
    const verify = tracks.map((t) => {
      const id = Number(t.id)
      const remembered = writtenById.get(id)!
      return { id, dstPath: remembered.dstPath, localFile: remembered.srcPath, expectedSize: remembered.expectedSize }
    })
    const provenSize = new Map(verify.map((v) => [v.id, v.expectedSize]))

    host.sendProgress({
      phase: 'verify', current: 1, total: 16,
      title: `Verifying all ${target} songs actually landed on the iPod…`,
    })
    const verified = await remountVerifyEntries(IPOD_MOUNT, verify, {
      differentIpod: async () => !!(await differentIpod(IPOD_MOUNT)),
      maxPasses: 16,
      label: 'activity-files',
      isCancelled: () => host.isCancelled(),
      prepareSource,
      remount: remountVolume,
    })
    const landedIds = verified.landedIds
    verifyAttempts += verified.attempts

    if (verified.remountFailed && landedIds.size === 0) {
      return { provenSize: null, result: fail({
        copied, copyErrors, target, landed: 0, shortfall: target, verifyAttempts,
        error: 'Could not verify the iPod (remount failed after writing). The mount cache lies on this card — sync again without unplugging. No catalog was written.',
      }) }
    }

    const gapFill = async () => {
      const missing = verify.filter((e) => !landedIds.has(e.id))
      if (missing.length === 0) return
      console.warn(`activity-sync: GAP-FILL — ${missing.length} missing; copy + F_FULLFSYNC + remount per song`)
      for (const e of missing) {
        if (host.isCancelled()) break
        // Never into a card that isn't there: mkdir would make its folders on the Mac (Brief 260 part 2).
        if (!(await cardThere())) return
        for (let attempt = 1; attempt <= 5; attempt++) {
          if (host.isCancelled()) break
          let release = async () => {}
          try {
            const prepared = await prepareSource(e)
            release = prepared.cleanup
            const dir = e.dstPath.substring(0, Math.max(e.dstPath.lastIndexOf('/'), e.dstPath.lastIndexOf('\\')))
            if (await differentIpod(IPOD_MOUNT)) return
            if (dir) await mkdir(dir, { recursive: true })
            await copyFile(prepared.abs, e.dstPath)
            const conf = await confirmWriteOnCard(prepared.abs, e.dstPath)
            if (!conf.ok) continue
            await flushCardCaches()
            const rm = await remountVolume(IPOD_MOUNT)
            if (!rm.ok) continue
            const sz = (await stat(e.dstPath).catch(() => null))?.size ?? -1
            if (sz === e.expectedSize) {
              landedIds.add(e.id)
              const f = await cardFileFacts(e.dstPath)   // the record a drop leaves names this file, not the one it replaced
              if (f) cardMtime.set(e.id, f.mtimeMs)
              break
            }
          } catch { /* next attempt */ } finally {
            await release()
          }
        }
      }
    }
    if (landedIds.size < target) await gapFill()

    let consecutiveFull = 0
    for (let round = 1; round <= 4 && consecutiveFull < 2; round++) {
      if (host.isCancelled()) break
      const rm = await remountVolume(IPOD_MOUNT)
      if (!rm.ok) {
        consecutiveFull = 0
        console.warn(`activity-sync: proof ${round} remount failed — treating as not proven`)
        if (!(await cardThere())) break   // the card went: said once, below, not four times
        continue
      }
      let still = 0
      for (const e of verify) {
        try {
          if ((await stat(e.dstPath)).size === e.expectedSize) still++
          else landedIds.delete(e.id)
        } catch {
          landedIds.delete(e.id)
        }
      }
      if (still === target && landedIds.size === target) {
        consecutiveFull++
        console.log(`activity-sync: proof ${round} full (${consecutiveFull} consecutive) — ${target}/${target}`)
      } else {
        consecutiveFull = 0
        console.error(`activity-sync: proof ${round} lost songs (now ${landedIds.size}/${target})`)
        await gapFill()
      }
    }

    if (!activitySetProven(consecutiveFull, landedIds.size, target)) {
      return { provenSize: null, result: fail({
        copied, copyErrors, target, landed: landedIds.size, shortfall: target - landedIds.size, verifyAttempts,
        error: `Only ${landedIds.size} of ${target} songs held across two remounts. Not writing a catalog (N means N). Sync again.`,
      }) }
    }

    return { result: null, provenSize }
  }

  // ── 4 and 5, ridden out (Brief 260 part 2) ──
  // A step after the copy that fails because the card went away (gone, another
  // device at the mount, or a tiny file that won't write and read back) waits
  // for the same iPod like a drop in the copy, and then runs again from the
  // check across remounts: the songs are proven again (a song the drop took is
  // copied again by the gap fill) and the song list is written again (temp name,
  // then a rename, so it is never half-written). Never back: the stop that
  // touches no card and keeps the record of every confirmed song, so the next
  // sync copies nothing it already has and only writes the song list.
  let catalog: CatalogOk
  for (;;) {
    const proven = await proveSetOnCard()
    let failed: { step: CardStep; result: ActivitySyncResult; touchedCard: boolean } | null = null
    if (proven.result) {
      failed = { step: 'verify', result: proven.result, touchedCard: true }
    } else {
      // ── 5. The whole set's catalog (always rebuilt in full: the firmware's
      // order, id and sort-table rules hold for the whole set, never a splice) ──
      const put = await putCatalog(tracks, playlists, 'final', proven.provenSize)
      if (put.ok) { catalog = put; break }
      failed = { step: 'catalog', result: put.result, touchedCard: put.touchedCard }
    }
    if (!host.isCancelled() && await cardWentAwayNow()) {
      const ride = await rideOutDrop(failed.step, new Error(failed.result.error || 'card step failed'),
        failed.step === 'catalog' ? 'iPod_Control/iTunes/iTunesDB' : `${target} songs, checked across remounts`)
      if (!ride.back) return ride.result
      if (ride.lost.some((id) => keepIds.has(id))) {
        // A song the catalog on the card names went missing: not ours to patch here either (as in the copy).
        return stopAfterTouch(fail({
          copied, kept, copyErrors, target, landed: writtenById.size - ride.lost.length, shortfall: target - writtenById.size + ride.lost.length,
          error: `The iPod disconnected and came back missing ${ride.lost.length} song(s) it already had. Not writing a catalog. Sync again.`,
        }))
      }
      if (ride.lost.length > 0) console.warn(`activity-sync: after the drop ${ride.lost.length} confirmed song(s) were gone or short on the card — the check copies them again`)
      host.sendProgress(failed.step === 'verify'
        ? { phase: 'verify', current: 1, total: 16, title: DROP_BACK_STEP_LINE.verify }
        : { phase: 'db', current: 0, total: 1, title: DROP_BACK_STEP_LINE.catalog })
      continue
    }
    // Not a drop: the endings these steps always had.
    if (failed.step === 'verify') return stopAfterTouch(failed.result)
    if (swap) return swapStop(failed.result)
    return failed.touchedCard ? failed.result : rewipeAndStop(failed.result)
  }
  tracks = catalog.tracks
  const readback = catalog.readback

  // ── 6. TSA by identity, then seal ──
  host.sendProgress({
    phase: 'verify', current: 1, total: 1,
    title: `TSA — inspecting all ${target} songs by identity…`,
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
    const dest = remembered?.dstPath || join(IPOD_MOUNT, tsaRelFromColon(p.destPath, pathSep))
    try { onCard.set(p.destPath, (await stat(dest)).size) } catch { /* hold */ }
  }
  const catalogPaths = new Set(
    readback.tracks.map((t) => tsaNormalizeColonPath(String(t.path || ''))),
  )
  const screen: TsaScreen = tsaScreen({ boarded: tsaBoarded, onCard, catalogPaths })
  if (!tsaAllClear(tsaBoarded.length, screen.cleared.length, screen.held.length) || tsaBoarded.length !== target) {
    const sample = screen.held.slice(0, 8).map((h) => `${h.artist} — ${h.title} (${h.reason})`).join('; ')
    await host.writeReport({
      syncedAt: new Date().toISOString(), target,
      landed: screen.cleared.length,
      shortfall: Math.max(screen.held.length, target - screen.cleared.length),
      verifyPasses: verifyAttempts, copied, copyErrors,
      failed: screen.held.slice(0, 40).map((h) => ({ id: h.id, title: h.title, artist: h.artist, path: h.destPath })),
    })
    return fail({
      copied, copyErrors, target, landed: screen.cleared.length,
      shortfall: Math.max(screen.held.length, target - screen.cleared.length), verifyAttempts,
      error: `TSA held ${Math.max(screen.held.length, target - screen.cleared.length)} of ${target} songs — the Mini would not show ${target}. ${sample}`,
    })
  }

  const seal = tsaSealFromScreen(screen, new Date().toISOString())
  if (!seal || seal.target !== target) {
    return fail({
      copied, copyErrors, target, landed: screen.cleared.length, shortfall: 0, verifyAttempts,
      error: `Activity set of ${target} cleared the lane but TSA could not build a seal. Sync again.`,
    })
  }
  try {
    await host.writeSeal(seal)
    console.log(`activity-sync: TSA sealed ${seal.target} songs — plug-in will inspect, not auto-sync`)
    await forgetPartial()
    await deleteWavesJournal(host.stateDir)   // sealed: the replacement is over
    try {
      // The swap's proof: this catalog's bytes and every file's size, so the
      // next Sync can trust the card and move only what changes.
      await host.writeManifest({
        format: SWAP_MANIFEST_FORMAT,
        syncedAt: seal.sealedAt,
        status: 'sealed',
        sealed: true,
        count: seal.target,
        catalog: { md5: catalog.md5, bytes: catalog.bytes },
        ...nextSwapHistory(swap && proof.ok ? proof.history : null, swap ? swap.leave.reduce((n, r) => n + r.size, 0) : 0),
        tracks: seal.passengers.map((p) => ({
          id: p.id, destPath: p.destPath, identity: p.identity, size: p.expectedSize, sourceSize: masterSizeById.get(p.id) || 0,
        })),
      })
    } catch (mErr) {
      console.warn('activity-sync: sealed, but last-sync-manifest update failed:', mErr)
    }
    // The landed record for the card just sealed: every converted song on it, as it is now.
    try {
      const next = new Map<number, LandedEntry>()
      const planById = new Map(plan.map((e) => [e.id, e]))
      for (const p of seal.passengers) {
        const e = planById.get(p.id)
        if (!e) continue
        if (e.landed) { next.set(p.id, { ...e.landed, destPath: p.destPath, size: p.expectedSize }); continue }
        const c = e.converted
        if (!c || !c.source) continue
        next.set(p.id, {
          rawColon: c.rawColon,
          destPath: p.destPath, size: p.expectedSize, source: c.source, codec: c.codec, kbps: c.kbps, recipe: recipeFor(c.codec),
        })
      }
      await writeLandedRecord(host.stateDir, next, seal.sealedAt)
      console.log(`activity-sync: landed record — ${next.size} converted song(s) on the card recorded`)
    } catch (lErr) {
      console.warn('activity-sync: sealed, but the landed record could not be written:', lErr instanceof Error ? lErr.message : lErr)
    }
  } catch (sealErr) {
    return fail({
      copied, copyErrors, target, landed: screen.cleared.length, shortfall: 0, verifyAttempts,
      error: `The ${target} songs are on the card but TSA could not seal the set (${sealErr instanceof Error ? sealErr.message : String(sealErr)}). Sync again without unplugging.`,
    })
  }

  await retireScratch(IPOD_MOUNT, 'after seal')
  const sealedOk = tsaActivityOk({
    target,
    boarded: tsaBoarded.length,
    cleared: screen.cleared.length,
    held: screen.held.length,
    sealed: true,
    shortfall: false,
  })
  await host.writeReport({
    syncedAt: new Date().toISOString(),
    target,
    landed: target,
    shortfall: sealedOk ? 0 : target,
    verifyPasses: verifyAttempts,
    copied,
    copyErrors,
    failed: [],
  })
  const counts = swapCounts()
  const changedNote = counts && counts.changed > 0
    ? ` ${counts.changed.toLocaleString()} of them ${counts.changed === 1 ? 'was' : 'were'} re-copied because the library file changed.`
    : ''
  const keptNote = keptOldCopies.length > 0
    ? ` ${keptOldCopies.length.toLocaleString()} kept ${keptOldCopies.length === 1 ? 'its' : 'their'} old copy (the new one couldn't be made): ${keptOldCopies.slice(0, 3).join(', ')}${keptOldCopies.length > 3 ? '…' : ''}.`
    : ''
  const summary = counts
    ? swapResultLine(counts.out, counts.in, counts.stayed) + changedNote + keptNote
    : fullCopyLine(fullReason || 'nothing to keep')
  console.log(`activity-sync: ${summary}`)
  host.sendProgress({ phase: 'verify', current: 1, total: 1, title: 'Sealed', mode, summary })
  try {
    await appendFile(join(host.stateDir, 'activity-sync-ledger.jsonl'), JSON.stringify({
      kind: 'result', when: new Date().toISOString(), picksWhen: ledgerWhen,
      target, landed: target, sealedOk, copied, copyErrors,
      mode, ...(counts ? { swap: counts } : { fullReason }),
      ...(unconvertible.length > 0 ? { unconvertible: unconvertible.map((u) => u.id) } : {}),
      ...(listOnly ? { requested } : {}),
      ...(leftOff.length > 0 ? { leftOff: leftOff.map((l) => ({ id: l.id, t: l.title, a: l.artist, why: l.why })) } : {}),
      ...(keptOldCopies.length > 0 ? { keptOldCopies } : {}),
      ...(artwork ? { artwork } : {}),
    }) + '\n', 'utf-8')
  } catch (err) {
    console.warn('activity-sync: ledger result append failed (non-blocking):', err)
  }

  if (cardOnlyIds.size > 0) {
    console.log(`activity-sync: ${cardOnlyIds.size} song(s) ride under a card-only name (converted or 8.3 stem); library.json untouched`)
  }
  return {
    ok: sealedOk,
    copied,
    kept,
    copyErrors,
    totalTracks: tracks.length,
    target,
    landed: target,
    shortfall: sealedOk ? 0 : target,
    verifyAttempts,
    // No pathRewrites: card names never reach the library (see cardOnlyIds).
    ...(unconvertible.length > 0 ? { unconvertible } : {}),
    ...(listOnly ? { requested } : {}),
    ...(leftOff.length > 0 ? { leftOff } : {}),
    ...(keptOldCopies.length > 0 ? { keptOldCopies } : {}),
    ...(artwork ? { artwork } : {}),
    mode,
    ...(counts ? { swap: counts } : { fullReason: fullReason || undefined }),
    summary,
    error: sealedOk ? undefined : `Activity set of ${target} did not seal. Not calling this a success.`,
  }
}

/** The card's size in bytes (statfs), or null when it can't be read. */
async function cardCapacityBytes(mount: string): Promise<number | null> {
  try {
    const st = await statfs(mount)
    const bytes = Number(st.blocks) * Number(st.bsize)
    return bytes > 0 ? bytes : null
  } catch {
    return null
  }
}

/**
 * The songs among `ids` that the last sync's sealed record proves are on the
 * card as a sync now would write them (same id, card path, identity, sizes):
 * id → the card copy's size and the master's. Empty when the card can't be
 * proven. The engine's §1 and the Device page's "ready on this Mac" check
 * (ipod-local-ipc.ts) both ask this: a song here never needs its bytes unless
 * the swap plan says it must move.
 */
export function onCardByRecord(
  ids: readonly number[],
  tracks: ReadonlyArray<Record<string, unknown>>,
  manifestRaw: unknown,
  sealRaw: unknown,
  card: CardState,
): Map<number, { size: number; sourceSize: number }> {
  const out = new Map<number, { size: number; sourceSize: number }>()
  const proof = proveCardForSwap(manifestRaw, sealRaw, card)
  if (!proof.ok) return out
  const byId = new Map<number, Record<string, unknown>>()
  for (const t of tracks) {
    const id = toSongId(t.id)
    if (id !== null) byId.set(id, t)
  }
  for (const id of ids) {
    const row = proof.rows.get(id)
    const t = byId.get(id)
    if (!row || !t || !(row.size > 0) || !(row.sourceSize > 0)) continue
    const destPath = ipodPlayableDestPath(String(t.path || ''))
    const identity = tsaBoardPassenger({ ...t, destPath }).identity
    if (stayVerdict({ id, destPath, identity, copySize: row.size, sourceSize: row.sourceSize }, row) === 'stay') {
      out.set(id, { size: row.size, sourceSize: row.sourceSize })
    }
  }
  return out
}

/** What the card holds, read without writing: every music file's size, and
 *  the catalog's digest and id order. */
export async function readCardState(mount: string): Promise<CardState> {
  const files = new Map<string, number>()
  for (const abs of await listIpodMusicFiles(mount)) {
    const sz = (await stat(abs).catch(() => null))?.size
    if (sz !== undefined) files.set(tsaNormalizeColonPath(abs.startsWith(mount) ? abs.slice(mount.length + 1) : abs), sz)
  }
  const db = await readFile(join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')).catch(() => null)
  return { files, catalog: db ? catalogDigest(db) : null, catalogIdsAscend: db ? catalogIdsAscend(db) : null }
}
