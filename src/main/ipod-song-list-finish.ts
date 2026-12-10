/**
 * The one step that makes a song list fit the kind of iPod it is going onto (Brief 270 D, slice 2).
 *
 * core/db_reader.py writes one layout for every iPod and takes no model. What a kind's firmware
 * asks on top of that is done here, to the song list the writer has just built on this Mac,
 * before it is laid out and copied onto the iPod. Both syncs call it at the same point: after
 * the ids are put in order (conformCatalogIdOrder, which rewrites the file) and before the
 * layout pass (ensureContiguousDb, which takes the md5 the copy on the iPod is held to).
 *
 * What it does is the capability table's answer for the kind (common/ipod-capabilities.ts):
 *   'none' or 'unknown'   nothing. The file is not opened, read, stat-ed or rewritten. Every
 *                         iPod that syncs today is one of these, so this step is no part of
 *                         their sync and adds no way for it to fail.
 *   hash58, not written   refused. Production today: the Classic is already refused by the
 *                         model check before a sync starts, and this is a second lock.
 *   hash58, written       (no kind in the table yet; tests pass an entry that says so.) The
 *                         iPod's key is worked out, the list is held to the limits the iPod
 *                         states, core/ipod_hash58.py signs a COPY beside it, and the copy is
 *                         renamed over the list only after an independent check
 *                         (ipod-hash58.ts) accepts its signature and every byte outside the
 *                         two signed fields is the writer's. Anything else: the copy is
 *                         removed, the writer's file is left as it was, and the sync stops.
 *
 * It never signs in place and never writes to an iPod: the path it is given is the staged file
 * in this Mac's temp folder. For a signed kind it starts by removing signed copies of this same
 * list that earlier runs left in that folder (a run that died between signing and the rename).
 *
 * The same questions are asked BEFORE a sync touches the iPod (slice 3): songListPreflight below.
 * By the time the step runs, songs have been copied and others taken off, so a refusal that could
 * have been known at the start (no signature this build writes, no key, a key that isn't this
 * iPod's, too many songs, a file too big) is given at the start. Both ask the same rule
 * functions and say the same lines; the step stays as the last check.
 */
import { spawn } from 'node:child_process'
import { access, open, readFile, readdir, rename, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileSizeUnknownFor, fileTooBigFor, fullSyncKeptFrom, ipodCapabilities, tooManySongsFor, type IpodCapabilities, type IpodHardware } from '../common/ipod-capabilities.ts'
import { UNNAMED_IPOD_LINE, UNSUPPORTED_IPOD_LINE, type IpodDeviceFacts } from '../common/ipod-onboarding.ts'
import { firewireGuid16, signingKeyFor } from '../common/ipod-signing-key.ts'
import { HASH58_LAYOUT, checkSongListSignature } from './ipod-hash58.ts'
import { pythonEnv } from './python-env.ts'

export type SongListFinishRefusal =
  /** The kind's song list must be signed and this build can't (the table says so). */
  | 'cannot-sign-yet'
  /** The iPod's key: not stated, not 16 hex digits, or stated two ways (ipod-signing-key.ts). */
  | 'no-key' | 'bad-key' | 'sources-disagree'
  /** The writer's file can't be read as a song list. */
  | 'unreadable'
  | 'too-many-songs'
  /** Full Sync, for a kind that takes songs from the everyday Sync only. */
  | 'full-sync-kept-from'
  /** The signer didn't run, failed, or left no copy. */
  | 'signer-failed'
  /** The independent check refused the signed copy. */
  | 'not-verified'
  /** The signed copy differs from the writer's file outside the two signed fields. */
  | 'changed-too-much'
  /** The writer's file changed while it was being signed, or the copy couldn't be put in its place. */
  | 'not-placed'

export type FinishSongListResult =
  | { ok: true; did: 'nothing' | 'signed'; summary: string }
  /** `error` is the one line Jake reads. `detail` is for the log. */
  | { ok: false; why: SongListFinishRefusal; error: string; detail: string }

/** Signs the list at inPath into outPath, which is another file. Never changes inPath. */
export type SongListSigner = (job: { guid: string; inPath: string; outPath: string }) => Promise<{ ok: true } | { ok: false; detail: string }>

export interface FinishSongListInput {
  /** The song list the writer just built: the staged file on this Mac, never one on an iPod. */
  path: string
  /** The kind the sync was let through as (the model check's own answer). */
  kind: IpodHardware
  /** What the iPod said when the sync looked at it: its SysInfo and its USB answer. */
  facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>
  /** How many songs the sync means the list to name. The file's own count is read as well; the larger is held to the limit. */
  songCount?: number
  /**
   * The USB serial of the iPod this sync is bound to (ipod-sync-binding.ts), when it read one.
   * When that is itself 16 hex digits, the key must be those digits: a key read off one iPod
   * never signs the list for another.
   */
  boundUsbSerial?: string | null
  /** True when this is Full Sync (see SongListPreflightInput). */
  fullSync?: boolean
  /** The kind's row of the table. Tests pass a row that says the signature is written. */
  capabilities?: IpodCapabilities
  /** The Python to start, and core/ipod_hash58.py as this build ships it. */
  python?: string
  signerScript?: string
  /** Tests only: a stand-in for the Python signer. */
  sign?: SongListSigner
}

/** A sync's own handle on the step: the iPod is already bound in, the path and count are the engine's. */
export type FinishSongListForSync = (path: string, songCount: number) => Promise<FinishSongListResult>

/** Why the preflight stops a sync before it starts. The first five are the step's own reasons. */
export type SongListPreflightRefusal =
  | 'cannot-sign-yet' | 'no-key' | 'bad-key' | 'sources-disagree' | 'too-many-songs'
  /** A file this sync would put on the iPod is at or over the size the iPod says it takes. */
  | 'file-too-big'
  /** Full Sync was asked for, and this kind takes songs from the everyday Sync only. */
  | 'full-sync-kept-from'
  /** A file's size could not be read, and this kind holds every file to a size. */
  | 'size-unknown'
  /** The sizes of the files couldn't be worked out, so nothing can be said about them. */
  | 'not-checked'
  /** Nothing names this iPod's kind, and JakeTunes has never finished a sync on it. */
  | 'kind-not-known'
  /** Nothing names this iPod's kind, and the song list on it now is a signed one. */
  | 'signed-list-on-ipod'

export type SongListPreflightResult =
  | { ok: true }
  /** `error` is the one line Jake reads. `detail` is for the log. */
  | { ok: false; why: SongListPreflightRefusal; error: string; detail: string }

/** One file a sync means to put on the iPod: the song's id and the size of the copy that would go on. */
export interface PreflightFile { id: number | string; bytes: number }

export interface SongListPreflightInput {
  /** The kind the sync was let through as (the model check's own answer). */
  kind: IpodHardware
  /** What the iPod said when the sync looked at it: its SysInfo and its USB answer. */
  facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>
  /** The USB serial of the iPod this sync is bound to, when it read one (see FinishSongListInput). */
  boundUsbSerial?: string | null
  /** How many songs the sync means the list to name. Absent: not known yet, and not asked about. */
  songCount?: number
  /** The files the sync means to put on the iPod. Absent: not known yet, and not asked about. */
  files?: readonly PreflightFile[]
  /** True when this is Full Sync (the whole library), false for the everyday Sync. */
  fullSync?: boolean
  /** The kind's row of the table. Tests pass a row that says the signature is written. */
  capabilities?: IpodCapabilities
}

/**
 * A sync's own handle on the preflight: the iPod is already bound in. `files` is asked for only
 * when the kind has something to hold them to, so for every kind that syncs today it is never
 * called and the sync gathers nothing.
 */
export type PreflightSongListForSync = (ask?: {
  songCount?: number
  files?: () => readonly PreflightFile[] | Promise<readonly PreflightFile[]>
}) => Promise<SongListPreflightResult>

const KEY_LINE = 'Couldn’t read this iPod’s ID number, so the new song list wasn’t put on it.'
const TWO_KEYS_LINE = 'This iPod gives two different ID numbers, so the new song list wasn’t put on it.'
const NOT_FINISHED_LINE = 'Couldn’t finish this iPod’s song list, so it wasn’t put on. Sync again.'
const NOT_CHECKED_LINE = 'Couldn’t check the songs for this iPod, so nothing was put on it. Sync again.'

// ── The rules. The preflight and the step both ask these, so they cannot come to differ. ──

interface Refused<W extends string> { ok: false; why: W; error: string; detail: string }
const refused = <W extends string>(why: W, error: string, detail: string): Refused<W> => ({ ok: false, why, error, detail })

/**
 * What this kind's song list asks for: 'nothing' (every kind that syncs today), 'sign' (a
 * signature this build writes; no kind in the shipped table), or the refusal for a signature
 * it can't write.
 */
function whatTheListAsks(kind: IpodHardware, caps: IpodCapabilities): 'nothing' | 'sign' | Refused<'cannot-sign-yet'> {
  const signature = caps.database.songListSignature
  if (signature === 'none' || signature === 'unknown') return 'nothing'
  if (signature.scheme !== 'hash58' || signature.implemented !== true) {
    return refused('cannot-sign-yet', kind === 'classic' ? 'JakeTunes can’t sync an iPod Classic yet.' : UNSUPPORTED_IPOD_LINE,
      `${caps.name}: its song list must be signed and this build does not write the signature`)
  }
  return 'sign'
}

/** The key the list is signed with: read off the iPod, and the bound iPod's own. */
function keyFor(facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>, boundUsbSerial: string | null | undefined):
  { ok: true; guid: string } | Refused<'no-key' | 'bad-key' | 'sources-disagree'> {
  const key = signingKeyFor(facts)
  if (!key.ok) return refused(key.why, key.why === 'sources-disagree' ? TWO_KEYS_LINE : KEY_LINE, `no key to sign with (${key.why})`)
  const boundKey = firewireGuid16(boundUsbSerial)
  if (boundKey && boundKey !== key.guid) return refused('sources-disagree', TWO_KEYS_LINE, 'the key is not the id of the iPod this sync is bound to')
  return key
}

/** Full Sync, for a kind that takes songs from the everyday Sync only. */
function fullSyncKept(kind: IpodHardware, caps: IpodCapabilities, fullSync: boolean | undefined): Refused<'full-sync-kept-from'> | null {
  // Only a sync that says it is the everyday Sync passes: one that doesn't say is not taken for it.
  if (fullSync === false || !fullSyncKeptFrom(caps)) return null
  return refused('full-sync-kept-from', kind === 'classic' ? 'Full Sync isn’t ready for an iPod Classic yet. Use the Sync button instead.' : 'Full Sync isn’t ready for this iPod yet. Use the Sync button instead.',
    `${caps.name}: Full Sync cannot size a converted copy before it writes, and this kind holds files to a size`)
}

/** More songs than the iPod says its list may name. */
function tooManySongs(caps: IpodCapabilities, songs: number): Refused<'too-many-songs'> | null {
  if (!tooManySongsFor(caps, songs)) return null
  const most = caps.limits!.maxSongs.toLocaleString('en-US')
  return refused('too-many-songs', `This iPod holds at most ${most} songs, and this sync would put ${songs.toLocaleString('en-US')} on it.`,
    `${songs} songs, the limit is ${caps.limits!.maxSongs}`)
}

/** Files at or over the size the iPod says it takes: how many, in one line. The ids go to the log. */
function filesTooBig(caps: IpodCapabilities, files: readonly PreflightFile[]): Refused<'file-too-big' | 'size-unknown'> | null {
  // An unknown size is not a pass: said first, so a file of no known size is never counted as small.
  const unknown = files.filter((f) => fileSizeUnknownFor(caps, f?.bytes))
  if (unknown.length > 0) {
    const n = unknown.length.toLocaleString('en-US')
    return refused('size-unknown', unknown.length === 1 ? 'Couldn’t read the size of 1 song, so nothing was put on this iPod.' : `Couldn’t read the size of ${n} songs, so nothing was put on this iPod.`,
      `${unknown.length} file(s) of unknown size: ids ${unknown.slice(0, 20).map((f) => f?.id).join(', ')}${unknown.length > 20 ? ', …' : ''}`)
  }
  const big = files.filter((f) => fileTooBigFor(caps, Number(f.bytes)))
  if (big.length === 0) return null
  const n = big.length.toLocaleString('en-US')
  return refused('file-too-big', big.length === 1 ? '1 song is too big for this iPod, so nothing was put on it.' : `${n} songs are too big for this iPod, so nothing was put on it.`,
    `${big.length} file(s) at or over ${caps.limits!.maxFileGb} GB: ids ${big.slice(0, 20).map((f) => f.id).join(', ')}${big.length > 20 ? ', …' : ''}`)
}

/**
 * Would the finishing step refuse this sync's song list? Asked before the sync touches the iPod
 * (both syncs, sync-engine/index.ts and ipod-activity-engine.ts), with as much as is known then.
 *
 * Pure: it reads nothing, opens nothing and starts nothing. For a kind whose song list needs
 * nothing (every kind that syncs today) it answers ok before it looks at anything else it was
 * handed, so it adds no way for their sync to fail.
 */
export function songListPreflight(input: SongListPreflightInput): SongListPreflightResult {
  const caps = input.capabilities ?? ipodCapabilities(input.kind)
  const asks = whatTheListAsks(input.kind, caps)
  if (asks === 'nothing') return { ok: true }
  if (asks !== 'sign') return asks
  const kept = fullSyncKept(input.kind, caps, input.fullSync)
  if (kept) return kept
  const key = keyFor(input.facts, input.boundUsbSerial)
  if (!key.ok) return key
  if (input.songCount !== undefined) {
    const songs = Number(input.songCount)
    if (!Number.isFinite(songs)) return refused('not-checked', NOT_CHECKED_LINE, 'the number of songs is not a number')
    const many = tooManySongs(caps, songs)
    if (many) return many
  }
  if (input.files) {
    const big = filesTooBig(caps, input.files)
    if (big) return big
  }
  return { ok: true }
}

/** Does this song list's header say it is signed: a scheme at 0x30, or anything at 0x58–0x6B? A header with no room for a signature says no. */
export function songListLooksSigned(head: Uint8Array): boolean {
  const b = Buffer.from(head.buffer, head.byteOffset, head.byteLength)
  if (b.length < HASH58_LAYOUT.minLength || b.toString('latin1', 0, 4) !== 'mhbd' || b.readUInt32LE(4) < HASH58_LAYOUT.minLength) return false
  const { scheme, signature } = HASH58_LAYOUT
  return b.readUInt16LE(scheme.at) !== 0 || b.subarray(signature.at, signature.at + signature.length).some((x) => x !== 0)
}

/** What a sync knows about an iPod nothing names, before it writes an unsigned song list to it. */
export interface UnnamedIpodEvidence {
  /** JakeTunes has finished a sync on this iPod: its set-up record says so, or its last sync is sealed. */
  syncedBefore: boolean
  /** The start of the song list on the iPod now (readSongListHead): null when it has none. One that is there and can't be read throws. */
  listOnIpod: () => Promise<Uint8Array | null>
}

/**
 * An iPod nothing names (no SysInfo model, no USB answer, no kind on its record) is not taken
 * for one that reads an unsigned song list. It is written to only when JakeTunes has already
 * finished a sync on it, and never when the list on it now is a signed one: a freshly restored
 * iPod has neither, so it gets nothing. Asked only of the kind 'unknown'; a kind that is named
 * is never asked.
 */
export async function unnamedIpodRefusal(evidence: UnnamedIpodEvidence | undefined): Promise<Refused<'kind-not-known' | 'signed-list-on-ipod' | 'not-checked'> | null> {
  if (!evidence?.syncedBefore) return refused('kind-not-known', UNNAMED_IPOD_LINE, 'nothing names this iPod’s kind and no finished sync is on record for it')
  let head: Uint8Array | null
  try { head = await evidence.listOnIpod() } catch (err) {
    // A list that is there and can't be read is not "unsigned".
    return refused('not-checked', NOT_CHECKED_LINE, `the song list on the iPod could not be read (${err instanceof Error ? err.message : String(err)})`)
  }
  if (head && songListLooksSigned(head)) return refused('signed-list-on-ipod', UNSUPPORTED_IPOD_LINE, 'nothing names this iPod’s kind and the song list on it is signed')
  return null
}

/**
 * The preflight with one sync's iPod bound in. The answer never throws: a `files` that fails is
 * a refusal, because for a kind that holds files to a size an unknown size is not a pass.
 */
export function songListPreflightForSync(ipod: Pick<SongListPreflightInput, 'kind' | 'facts' | 'boundUsbSerial' | 'capabilities' | 'fullSync'> & { unnamed?: UnnamedIpodEvidence }): PreflightSongListForSync {
  const caps = ipod.capabilities ?? ipodCapabilities(ipod.kind)
  const nothing = whatTheListAsks(ipod.kind, caps) === 'nothing'
  const kindNotKnown = caps.database.songListSignature === 'unknown'
  return async (ask = {}) => {
    // An iPod nothing names: its unsigned list is written only on evidence (unnamedIpodRefusal).
    if (nothing && kindNotKnown) return (await unnamedIpodRefusal(ipod.unnamed)) ?? { ok: true }
    // Every other iPod that syncs today: nothing is asked of the sync, and `files` is never called.
    if (nothing) return { ok: true }
    try {
      // Without a signature this build writes, without a key: said before any file is looked at.
      const first = songListPreflight({ ...ipod, songCount: ask.songCount })
      if (!first.ok || !ask.files) return first
      return songListPreflight({ ...ipod, songCount: ask.songCount, files: await ask.files() })
    } catch (err) {
      return refused('not-checked', NOT_CHECKED_LINE, `the preflight failed (${err instanceof Error ? err.message : String(err)})`)
    }
  }
}

/** How long the signer may take. It reads one file and hashes it; a second is long. */
const SIGNER_TIMEOUT_MS = 120_000

const tagAt = (db: Uint8Array, at: number): string => at >= 0 && at + 4 <= db.length ? String.fromCharCode(db[at], db[at + 1], db[at + 2], db[at + 3]) : ''
const u32 = (db: Uint8Array, at: number): number => at >= 0 && at + 4 <= db.length ? (db[at] | (db[at + 1] << 8) | (db[at + 2] << 16) | (db[at + 3] << 24)) >>> 0 : -1

/**
 * How many songs this song list says it names: the count in its track section's header, which
 * is the number the firmware reads. null when the file is not laid out as a song list with a
 * track section. Reads only.
 */
export function songCountOf(db: Uint8Array): number | null {
  if (tagAt(db, 0) !== 'mhbd') return null
  let pos = u32(db, 4)
  // Sections follow the header, one after another, each stating its own length.
  for (let guard = 0; guard < 64 && tagAt(db, pos) === 'mhsd'; guard++) {
    const headerLength = u32(db, pos + 4)
    const length = u32(db, pos + 8)
    if (length <= 0 || headerLength <= 0) return null
    if (u32(db, pos + 12) === 1) {
      const list = pos + headerLength
      if (tagAt(db, list) !== 'mhlt') return null
      const songs = u32(db, list + 8)
      return songs >= 0 ? songs : null
    }
    pos += length
  }
  return null
}

/** Is `signed` the same length as `original`, and the same bytes everywhere but the scheme (0x30, 2 bytes) and the signature (0x58, 20 bytes)? */
export function differsOnlyWhereSigned(original: Uint8Array, signed: Uint8Array): boolean {
  if (original.length !== signed.length) return false
  const { scheme, signature } = HASH58_LAYOUT
  const allowed = (i: number): boolean =>
    (i >= scheme.at && i < scheme.at + scheme.length) || (i >= signature.at && i < signature.at + signature.length)
  for (let i = 0; i < original.length; i++) {
    if (original[i] !== signed[i] && !allowed(i)) return false
  }
  return true
}

/** core/ipod_hash58.py, started the way every Python in the app is (python-env.ts). */
function pythonSigner(python: string, script: string): SongListSigner {
  return ({ guid, inPath, outPath }) => new Promise((resolve) => {
    let settled = false
    const done = (r: { ok: true } | { ok: false; detail: string }): void => { if (!settled) { settled = true; clearTimeout(timer); resolve(r) } }
    const py = spawn(python, [script, 'sign', '--guid', guid, '--in', inPath, '--out', outPath], { env: pythonEnv(), stdio: ['ignore', 'ignore', 'pipe'] })
    const timer = setTimeout(() => { py.kill('SIGKILL'); done({ ok: false, detail: 'the signer did not finish' }) }, SIGNER_TIMEOUT_MS)
    let stderr = ''
    py.stderr?.on('data', (d: Buffer) => { if (stderr.length < 2000) stderr += d.toString() })
    py.on('error', (err: Error) => done({ ok: false, detail: `the signer did not start (${err.message})` }))
    py.on('close', (code) => done(code === 0 ? { ok: true } : { ok: false, detail: `the signer stopped with code ${code}: ${stderr.trim().slice(0, 300)}` }))
  })
}

/** Remove the signed copy and anything the signer left beside it. The writer's file is not among them. */
async function removeCopies(outPath: string): Promise<void> {
  await unlink(outPath).catch(() => undefined)
  // The Python signer writes through its own temp file, named after the copy.
  const dir = dirname(outPath)
  const stem = `${basename(outPath)}.`
  const names = await readdir(dir).catch(() => [] as string[])
  await Promise.all(names.filter((n) => n.startsWith(stem)).map((n) => unlink(join(dir, n)).catch(() => undefined)))
}

/**
 * Is `name` a signed copy of the list called `listName`, or something a signer left beside one?
 * "<list>.signed-<digits>", or that followed by a dot and anything. Nothing else: not the list,
 * not another list's copy, not a name that merely starts the same way.
 */
export function isSignedCopyOf(listName: string, name: string): boolean {
  const stem = `${listName}.signed-`
  return listName.length > 0 && name.startsWith(stem) && /^\d+(\..*)?$/.test(name.slice(stem.length))
}

/**
 * Remove the signed copies earlier runs left beside this list, whichever process made them
 * (slice 3): a run that died between signing and the rename leaves one, and under another
 * process id nothing else would ever clear it. Only this list's own copies, only in its folder.
 * (The sync names its staged list after its own process, so a copy left under another
 * process's list name is not this list's, and is not touched here.)
 */
async function removeStaleCopies(listPath: string): Promise<void> {
  const dir = dirname(listPath)
  const names = await readdir(dir).catch(() => [] as string[])
  await Promise.all(names.filter((n) => isSignedCopyOf(basename(listPath), n)).map((n) => unlink(join(dir, n)).catch(() => undefined)))
}

/**
 * Make the song list at `input.path` fit its iPod, or say why not. See the top of this file.
 * A refusal leaves the file exactly as the writer made it and nothing beside it.
 */
export async function finishSongList(input: FinishSongListInput): Promise<FinishSongListResult> {
  // Nothing in the step is meant to throw. If something does, the sync hears a refusal, never
  // an exception it isn't waiting for.
  try { return await finish(input) } catch (err) {
    return { ok: false, why: 'signer-failed', error: NOT_FINISHED_LINE, detail: `the step failed (${err instanceof Error ? err.message : String(err)})` }
  }
}

async function finish(input: FinishSongListInput): Promise<FinishSongListResult> {
  const caps = input.capabilities ?? ipodCapabilities(input.kind)
  const asks = whatTheListAsks(input.kind, caps)
  // Every iPod that syncs today: no part of this step touches its song list.
  if (asks === 'nothing') return { ok: true, did: 'nothing', summary: 'song list needs nothing more for this kind of iPod' }

  // A signed kind. Copies that runs which died left beside this list go first (removeStaleCopies).
  await removeStaleCopies(input.path)

  const refuse = (why: SongListFinishRefusal, error: string, detail: string): FinishSongListResult => ({ ok: false, why, error, detail })
  if (asks !== 'sign') return asks
  // Asked before the sync began (the preflight); asked again here, where the list would be signed.
  const kept = fullSyncKept(input.kind, caps, input.fullSync)
  if (kept) return kept

  const key = keyFor(input.facts, input.boundUsbSerial)
  if (!key.ok) return key

  let original: Buffer
  try { original = await readFile(input.path) } catch (err) {
    return refuse('unreadable', NOT_FINISHED_LINE, `the song list could not be read (${err instanceof Error ? err.message : String(err)})`)
  }
  const inFile = songCountOf(original)
  if (inFile === null) return refuse('unreadable', NOT_FINISHED_LINE, 'the file is not laid out as a song list with a track section')
  const songs = Math.max(inFile, Number.isFinite(input.songCount) ? Number(input.songCount) : 0)
  const many = tooManySongs(caps, songs)
  if (many) return many

  const sign = input.sign ?? (input.signerScript ? pythonSigner(input.python ?? 'python3', input.signerScript) : null)
  if (!sign) return refuse('signer-failed', NOT_FINISHED_LINE, 'no signer was given')

  // A copy beside the list, under a name nothing else uses. One left by a run that died must
  // not be read as this run's answer, so it is removed first and must be gone.
  const outPath = `${input.path}.signed-${process.pid}`
  await removeCopies(outPath)
  const stopped = async (why: SongListFinishRefusal, detail: string): Promise<FinishSongListResult> => {
    await removeCopies(outPath)
    return refuse(why, NOT_FINISHED_LINE, detail)
  }
  if (await access(outPath).then(() => true, () => false)) return stopped('signer-failed', 'an old signed copy could not be removed')

  let signed: Buffer
  try {
    const ran = await sign({ guid: key.guid, inPath: input.path, outPath })
    if (!ran.ok) return await stopped('signer-failed', ran.detail)
    signed = await readFile(outPath)
  } catch (err) {
    return await stopped('signer-failed', `the signed copy could not be read (${err instanceof Error ? err.message : String(err)})`)
  }

  const check = checkSongListSignature(signed, key.guid)
  if (!check.ok) return await stopped('not-verified', `the signed copy did not pass the check (${check.why})`)
  if (!differsOnlyWhereSigned(original, signed)) return await stopped('changed-too-much', 'the signed copy differs from the song list outside the signature')
  // The copy is the list that was read above, signed. If the list itself has changed since,
  // the copy is of something else.
  const now = await readFile(input.path).catch(() => null)
  if (!now || !now.equals(original)) return await stopped('not-placed', 'the song list changed while it was being signed')
  try { await rename(outPath, input.path) } catch (err) {
    return await stopped('not-placed', `the signed copy could not take the song list’s place (${err instanceof Error ? err.message : String(err)})`)
  }
  await removeCopies(outPath)
  return { ok: true, did: 'signed', summary: `song list signed for this iPod (${songs} songs, ${signed.length} bytes)` }
}

/** The start of a song list, enough to read whether it is signed. Null when there is no list or it can't be read. Opens for reading only. */
export async function readSongListHead(path: string): Promise<Uint8Array | null> {
  try {
    const fh = await open(path, 'r')
    try {
      const buf = Buffer.alloc(HASH58_LAYOUT.minLength)
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
      return buf.subarray(0, bytesRead)
    } finally { await fh.close() }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}
