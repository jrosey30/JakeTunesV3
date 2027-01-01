/**
 * Setting up a new iPod — the half that reads and writes (rules and words:
 * common/ipod-onboarding.ts).
 *
 * Reading: `gatherIpodFacts` looks at a mounted iPod without writing a byte.
 * Writing, three things only, each behind `guard` (the ID file as it is on the
 * card at that moment, common's onboardingWriteRefusal):
 *   • `runCardTest`  — test files in their own folder, read back, removed;
 *   • `prepareIpod`  — the folders, a blank song database when there is none,
 *                      and the ID file carrying the list's id;
 *   • the record     — ipod-onboarding.json in the state dir (this Mac's disk).
 * Nothing here formats, erases, ejects or deletes a song. The tests run all of
 * it against folders in the temp dir standing in for an iPod.
 */
import { constants as FS } from 'fs'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rmdir, stat, statfs, unlink, writeFile } from 'fs/promises'
import { join, sep } from 'path'
import { IPOD_MARKER_REL, parseDeviceMarker, type IpodDeviceMarker } from '../common/ipod-identity.ts'
import {
  ONBOARDING_FILE, UNNAMED_IPOD_LINE, buildOnboardingRecord, recordForWipedIpod, syncedBeforeByRecord, cardTestPlan, detectHardware, deviceSerials, ipodModelDecision, looksLikeOriginal, modelSupport, recordSerials, sameBodyAsNoted, onboardingWriteRefusal, parseOnboardingDoc, parseSysInfo,
  type IpodDeviceFacts, type IpodFs, type IpodHardware, type IpodOnboardingRecord, type IpodSysInfo, type IpodUsbFacts, type OnboardingEvent,
} from '../common/ipod-onboarding.ts'
import { ipodCapabilities } from '../common/ipod-capabilities.ts'
import { classicOnTrial } from '../common/ipod-signing-key.ts'
import { forgetIpod, ipodStateDirFor, loadIpodRegistry, registerIpod } from './ipod-identity.ts'
import { catalogArtists, readCatalogSummary } from './ipod-blank-catalog.ts'
import { blankSongListFor, type BlankSongListSigning } from './ipod-blank-song-list.ts'
import { parseCatalogPaths, uniqueTmpPath } from './sync-engine/roundtrip.ts'
import { LAST_SYNC_MANIFEST_FILE } from './ipod-swap-sync.ts'

const AUDIO = /\.(m4a|mp3|aac|wav|aif|aiff|m4p|m4b)$/i
const warn = (what: string, err: unknown) => console.warn(`[ipod-onboarding] ${what}:`, err instanceof Error ? err.message : err)

// ── Reading ──────────────────────────────────────────────────────────────────

/** `mount`'s filesystem from the text of `/sbin/mount`. null = not in the table. */
export function fsFromMountTable(table: string, mount: string): IpodFs | null {
  const at = mount.replace(/\/+$/, '')
  for (const line of table.split('\n')) {
    const m = / on (\/.+?) \(([a-z0-9_]+)[,)]/i.exec(line)
    if (!m || m[1].trim() !== at) continue
    return fsNamed(m[2])
  }
  return null
}

/** A filesystem by the name macOS gives it, in the mount table or from diskutil. */
function fsNamed(name: string): IpodFs {
  const t = name.toLowerCase()
  if (t === 'msdos' || t === 'fat32' || t === 'vfat') return 'fat32'
  if (t === 'hfs') return 'hfs'
  if (t === 'exfat') return 'exfat'
  if (t === 'apfs') return 'apfs'
  return 'other'
}

/**
 * The USB side of a disk from `system_profiler SPUSBDataType -json` (or the
 * newer SPUSBHostDataType): the device whose media carries `wholeDisk`
 * ("disk9"). UNPROVEN ON AN iPOD: the shape is Apple's documented one and the
 * test feeds it a hand-made report; every field is optional on purpose.
 */
export function usbFactsFromProfile(raw: unknown, wholeDisk: string): IpodUsbFacts | null {
  const hex = (v: unknown): number | null => {
    const m = typeof v === 'string' ? /0x([0-9a-f]{1,4})/i.exec(v) : null
    return m ? parseInt(m[1], 16) : null
  }
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const carries = (node: Record<string, unknown>): boolean => {
    const media = node.Media
    return Array.isArray(media) && media.some((m) => (m as Record<string, unknown> | null)?.bsd_name === wholeDisk)
  }
  const walk = (node: unknown, depth: number): IpodUsbFacts | null => {
    if (!node || typeof node !== 'object' || depth > 12) return null
    if (Array.isArray(node)) {
      for (const n of node) { const hit = walk(n, depth + 1); if (hit) return hit }
      return null
    }
    const n = node as Record<string, unknown>
    if (carries(n)) {
      return {
        vendor: text(n.manufacturer) ?? text(n.vendor_id) ?? text(n._name),
        productId: hex(n.product_id),
        serial: text(n.serial_num),
      }
    }
    for (const v of Object.values(n)) {
      if (v && typeof v === 'object') { const hit = walk(v, depth + 1); if (hit) return hit }
    }
    return null
  }
  return walk(raw, 0)
}

/**
 * The USB side of a disk from `ioreg -r -c IOUSBHostDevice -l -w0` (Brief 270 B). On macOS 26
 * `system_profiler SPUSBDataType` is empty and SPUSBHostDataType doesn't say which disk a device
 * is; the registry does: the disk's "BSD Name" sits under the USB device that carries it.
 * Returns the facts of the nearest USB device above `wholeDisk` ("disk9"), or null.
 */
export function usbFactsFromIoreg(text: string, wholeDisk: string): IpodUsbFacts | null {
  type Node = { depth: number; usb: boolean; props: Map<string, string> }
  const stack: Node[] = []
  const num = (v: string | undefined): number | null => (v && /^\d+$/.test(v) ? Number(v) : null)
  const str = (v: string | undefined): string | null => {
    const m = v ? /^"(.*)"$/.exec(v) : null
    return m && m[1].trim() ? m[1].trim() : null
  }
  for (const line of text.split('\n')) {
    const head = /^([ |]*)\+-o .*<class ([A-Za-z0-9_]+)[,>]/.exec(line)
    if (head) {
      const depth = head[1].length
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop()
      stack.push({ depth, usb: head[2] === 'IOUSBHostDevice' || head[2] === 'IOUSBDevice', props: new Map() })
      continue
    }
    const prop = /^[ |]*"([^"]+)" = (.*)$/.exec(line)
    const top = stack[stack.length - 1]
    if (!prop || !top) continue
    top.props.set(prop[1], prop[2].trim())
    if (prop[1] === 'BSD Name' && str(prop[2].trim()) === wholeDisk) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const n = stack[i]
        if (!n.usb) continue
        return {
          vendor: str(n.props.get('USB Vendor Name')) ?? str(n.props.get('kUSBVendorString')),
          vendorId: num(n.props.get('idVendor')),
          productId: num(n.props.get('idProduct')),
          serial: str(n.props.get('USB Serial Number')) ?? str(n.props.get('kUSBSerialNumberString')),
        }
      }
      return null
    }
  }
  return null
}

/**
 * The same from `system_profiler SPUSBHostDataType -json` (macOS 26's shape: USBDeviceKey*
 * names, no media list). It doesn't name the disk, so the device is matched by where it is
 * plugged in: its USBKeyLocationID must appear in diskutil's DeviceTreePath for the disk.
 * No match, or two, is null.
 */
export function usbFactsFromHostProfile(raw: unknown, deviceTreePath: string | null): IpodUsbFacts | null {
  if (!deviceTreePath) return null
  const hex = (v: unknown): number | null => {
    const m = typeof v === 'string' ? /^\s*0x([0-9a-f]{1,8})/i.exec(v) : null
    return m ? parseInt(m[1], 16) : null
  }
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const here = [...deviceTreePath.toLowerCase().matchAll(/@([0-9a-f]{8})(?![0-9a-f])/g)].pop()?.[1] ?? null
  if (!here) return null
  const hits: IpodUsbFacts[] = []
  const walk = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 12) return
    if (Array.isArray(node)) { for (const n of node) walk(n, depth + 1); return }
    const n = node as Record<string, unknown>
    const loc = hex(n.USBKeyLocationID)
    // The disk's own place is the LAST one in its path (a hub's comes before it), and only an
    // Apple device in the iPod range of product ids is taken: never a hub, never a card reader.
    const product = hex(n.USBDeviceKeyProductID)
    if (loc != null && here === loc.toString(16).padStart(8, '0') && hex(n.USBDeviceKeyVendorID) === 0x05ac && product != null && product >= 0x1200 && product <= 0x12ff) {
      hits.push({
        vendor: text(n.USBDeviceKeyVendorName) ?? text(n._name),
        vendorId: hex(n.USBDeviceKeyVendorID),
        productId: hex(n.USBDeviceKeyProductID),
        serial: text(n.USBDeviceKeySerialNumber),
      })
    }
    for (const v of Object.values(n)) if (v && typeof v === 'object') walk(v, depth + 1)
  }
  walk(raw, 0)
  return hits.length === 1 ? hits[0] : null
}

export interface FactsDeps {
  /** The text of `/sbin/mount`. */
  mountTable: () => Promise<string>
  /** The same from the disk tool, asked when the mount table doesn't name this drive; null = it won't say either. */
  fsType?: (mount: string) => Promise<string | null>
  /** Every other mounted iPod (the hub's own detector), this one excluded by the caller. */
  otherIpods: () => Promise<number>
  /** USB facts for this mount; absent or null = couldn't read. */
  usb?: (mount: string) => Promise<IpodUsbFacts | null>
  /** The drive's identity from the system (volume UUID, serial, size); null = it wouldn't say. */
  driveId: (mount: string) => Promise<string | null>
  /** This Mac's state dir, to tell an Original that lost its ID file; absent = not asked. */
  stateDir?: string
  syncInFlight: () => boolean
  role: 'hub' | 'replica'
  sleep?: (ms: number) => Promise<void>
}

const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false)

async function readMarker(mount: string): Promise<IpodDeviceMarker | null> {
  try {
    return parseDeviceMarker(JSON.parse(await readFile(join(mount, ...IPOD_MARKER_REL), 'utf-8')))
  } catch {
    return null
  }
}

async function countMusic(mount: string): Promise<number | null> {
  const root = join(mount, 'iPod_Control', 'Music')
  let dirs: string[]
  try { dirs = await readdir(root) } catch { return (await exists(join(mount, 'iPod_Control'))) ? 0 : null }
  let n = 0
  for (const d of dirs) {
    if (!/^F\d\d$/i.test(d)) continue
    try { n += (await readdir(join(root, d))).filter((f) => AUDIO.test(f) && !f.startsWith('._')).length } catch (err) { warn(`reading ${d}`, err); return null }
  }
  return n
}

/** Ask for the drive `tries` times, `gapMs` apart. A drive that flaps in and out fails this. */
export async function stableReads(mount: string, tries: number, gapMs: number, sleep: (ms: number) => Promise<void>): Promise<{ tried: number; ok: number }> {
  let ok = 0
  for (let i = 0; i < tries; i++) {
    if (i > 0) await sleep(gapMs)
    if (await exists(join(mount, 'iPod_Control'))) ok++
  }
  return { tried: tries, ok }
}

/**
 * The drive's identity, asked of the system now. The volume's own UUID when it
 * has a real one; a FAT32 volume with a zero serial has none, and then it is
 * the USB serial + the drive's size + the stamp in JakeTunes' ID file (written
 * at set-up, so two set-up cards never share it). null = no stable identity:
 * nothing is written to such a drive.
 */
export async function currentDriveId(mount: string, deps: Pick<FactsDeps, 'driveId' | 'usb'>): Promise<string | null> {
  const own = await deps.driveId(mount).catch(() => null)
  if (own) return own
  const [usb, total, marker] = await Promise.all([
    deps.usb ? deps.usb(mount).catch(() => null) : Promise.resolve(null),
    statfs(mount).then((s) => Number(s.blocks) * Number(s.bsize), () => 0),
    readMarker(mount),
  ])
  const serial = usb?.serial?.trim()
  return serial && total > 0 ? `usb:${serial.toUpperCase()}|${total}|${marker?.createdAt ?? ''}` : null
}

/** Everything set-up needs to know about the iPod at `mount`. Reads only. */
export async function gatherIpodFacts(
  mount: string,
  deps: FactsDeps,
  prior: { stable?: IpodDeviceFacts['stable']; writeTest?: IpodDeviceFacts['writeTest'] } = {},
): Promise<IpodDeviceFacts> {
  const itunes = join(mount, 'iPod_Control', 'iTunes')
  const [table, space, sysText, marker, dbBuf, music, usb, others, driveId] = await Promise.all([
    deps.mountTable().catch((err) => { warn('the mount table didn’t answer', err); return '' }),
    statfs(mount).then((s) => ({ total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) }), () => null),
    readFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), 'utf-8').catch(() => null),
    readMarker(mount),
    readFile(join(itunes, 'iTunesDB')).catch(() => null),
    countMusic(mount),
    deps.usb ? deps.usb(mount).catch(() => null) : Promise.resolve(null),
    // A failed look for other iPods counts as "one might be there".
    deps.otherIpods().catch(() => 1),
    currentDriveId(mount, deps),
  ])
  const inTable = fsFromMountTable(table, mount)
  const named = inTable ? null : await (deps.fsType?.(mount).catch(() => null) ?? null)
  const summary = dbBuf ? readCatalogSummary(dbBuf) : null
  const firmwareFiles = (await exists(join(itunes, 'iTunesPrefs'))) || (await exists(join(itunes, 'iTunesControl')))
  const rockbox = (await exists(join(mount, '.rockbox'))) || /rockbox/i.test(usb?.vendor ?? '')
  const serials = deviceSerials({ usb, sysInfo: sysText === null ? null : parseSysInfo(sysText) })
  const total = space && space.total > 0 ? space.total : null
  const originalEvidence = deps.stateDir && !marker
    ? await originalEvidenceFor(deps.stateDir, { serials, totalBytes: total, catalogName: summary?.name ?? null, cardPaths: (dbBuf && parseCatalogPaths(dbBuf)) || [] })
    : null
  return {
    driveId,
    originalEvidence,
    volumeLabel: mount.replace(/\/+$/, '').split('/').pop() || null,
    fs: inTable ?? (named ? fsNamed(named) : null),
    totalBytes: space && space.total > 0 ? space.total : null,
    freeBytes: space && space.total > 0 ? space.free : null,
    sysInfo: sysText === null ? null : parseSysInfo(sysText),
    usb,
    marker,
    catalog: { present: dbBuf !== null, readable: summary !== null, songs: summary?.songs ?? null, name: summary?.name ?? null, artists: dbBuf && summary ? catalogArtists(dbBuf) : [] },
    musicFiles: music,
    firmwareFiles,
    rockbox,
    stable: prior.stable ?? null,
    writeTest: prior.writeTest ?? null,
    otherIpods: others,
    syncInFlight: deps.syncInFlight(),
    role: deps.role,
  }
}

/** Is this unmarked card the Original? (common's looksLikeOriginal, fed from this Mac's own files.) */
async function originalEvidenceFor(
  stateDir: string,
  card: { serials: { usb: string | null; card: string | null }; totalBytes: number | null; catalogName: string | null; cardPaths: string[] },
): Promise<string | null> {
  try {
    const original = (await loadIpodRegistry(stateDir)).devices.find((d) => d.primary)
    if (!original) return null
    const rec = (await readOnboardingRecords(stateDir)).find((r) => r.listId === original.id) ?? null
    let lastSyncPaths: string[] = []
    try {
      const man = JSON.parse(await readFile(join(stateDir, LAST_SYNC_MANIFEST_FILE), 'utf-8')) as { tracks?: Array<{ destPath?: unknown }> }
      lastSyncPaths = (man.tracks ?? []).map((t) => String(t?.destPath ?? ''))
    } catch { /* no last sync on this Mac: the other evidence still counts */ }
    return looksLikeOriginal({
      marker: null,
      original: { name: original.name, serial: rec?.serial ?? null, capacityBytes: rec?.capacityBytes ?? null },
      // The serial of the same kind as the record's: its SysInfo serial is still what it is known
      // by on the day the Mac starts reading a USB serial as well.
      serial: rec?.serial && ((card.serials.usb && recordSerials(rec).usb === card.serials.usb) || (card.serials.card && recordSerials(rec).card === card.serials.card)) ? rec.serial : null,
      totalBytes: card.totalBytes, catalogName: card.catalogName, cardPaths: card.cardPaths,
      lastSyncPaths,
    })
  } catch (err) {
    warn('looking for the Original', err)
    return null
  }
}

// ── The write guard ──────────────────────────────────────────────────────────

export interface WriteGuard {
  /** The ID file the checks saw; a different one now means a different card. */
  markerAtChecks: IpodDeviceMarker | null
  otherIpods: () => Promise<number>
  syncInFlight: () => boolean
  /** Asks the system again: is the drive at this path still the one the checks ran on? */
  sameDrive: () => Promise<boolean>
}

/** Is `path` really inside `mount`, with no symlink leading out of it? */
async function insideVolume(mount: string, path: string): Promise<boolean> {
  try {
    const [root, real] = await Promise.all([realpath(mount), realpath(path)])
    return real === root || real.startsWith(root.endsWith(sep) ? root : root + sep)
  } catch {
    return false
  }
}

/**
 * null = this write may go ahead. Asked immediately before EVERY write: it
 * reads the ID file off the card and asks the system for the drive's identity
 * again each time, so a drive swapped at the same path is caught.
 */
export async function guard(mount: string, g: WriteGuard): Promise<string | null> {
  if (!(await exists(join(mount, 'iPod_Control')))) return 'The iPod isn’t there any more. Nothing on it was changed.'
  if (!(await insideVolume(mount, join(mount, 'iPod_Control')))) return 'This drive’s iPod folder points somewhere else. JakeTunes won’t write through it. Nothing was changed.'
  return onboardingWriteRefusal({
    markerNow: await readMarker(mount),
    markerAtChecks: g.markerAtChecks,
    otherIpods: await g.otherIpods().catch(() => 1),
    syncInFlight: g.syncInFlight(),
    sameDrive: await g.sameDrive().catch(() => false),
  })
}

// ── The card test ────────────────────────────────────────────────────────────

export const CARD_TEST_DIR = 'jaketunes-setup-test'
const TEST_FILE = (i: number) => `jt-test-${String(i).padStart(5, '0')}.bin`
const BLOCK = 1024 * 1024

/** The bytes of one block, worked out from where it sits: the same every time it is asked. */
export function testBlock(seed: number, file: number, block: number, size = BLOCK): Buffer {
  const buf = Buffer.allocUnsafe(size)
  let x = (seed ^ Math.imul(file + 1, 0x9e3779b1) ^ Math.imul(block + 1, 0x85ebca6b)) >>> 0 || 0x1234567
  let i = 0
  for (; i + 4 <= size; i += 4) {
    x ^= x << 13; x >>>= 0
    x ^= x >>> 17
    x ^= x << 5; x >>>= 0
    buf.writeUInt32LE(x, i)
  }
  for (; i < size; i++) buf[i] = (x >>> ((i & 3) * 8)) & 0xff
  return buf
}

export interface CardTestResult { ok: boolean; bytes: number; reason?: string }

const NOFOLLOW = FS.O_NOFOLLOW ?? 0
const TEST_NAME = /^jt-test-\d{5}\.bin$/

/**
 * A test folder left behind (the app was killed mid-test): remove the test's
 * own files and the folder. A symlink in its place is never followed and never
 * removed-through: 'symlink' is returned and the caller refuses.
 */
export async function cleanLeftoverTest(mount: string): Promise<'none' | 'cleaned' | 'symlink' | 'not-ours'> {
  const dir = join(mount, CARD_TEST_DIR)
  let st
  try { st = await lstat(dir) } catch { return 'none' }
  if (st.isSymbolicLink() || !st.isDirectory()) return 'symlink'
  let foreign = false
  for (const name of await readdir(dir)) {
    const f = await lstat(join(dir, name))
    if (TEST_NAME.test(name) && f.isFile()) await unlink(join(dir, name))
    else foreign = true
  }
  if (foreign) return 'not-ours'
  await rmdir(dir)
  return 'cleaned'
}

/**
 * Write the plan's test files, read every one back only after ALL are written
 * (a card that wraps around overwrites the first ones with the last), remove
 * them. Only ever touches its own folder. `between` is for the tests: it runs
 * after the writing and before the reading.
 */
export async function runCardTest(
  mount: string,
  g: WriteGuard,
  opts: { quick: boolean; seed?: number; between?: (dir: string) => Promise<void>; onProgress?: (done: number, total: number, phase: 'write' | 'read') => void; freeBytes?: number; fileBytes?: number },
): Promise<CardTestResult> {
  const refusal = await guard(mount, g)
  if (refusal) return { ok: false, bytes: 0, reason: refusal }
  const free = opts.freeBytes ?? await statfs(mount).then((s) => Number(s.bavail) * Number(s.bsize), () => 0)
  const plan = cardTestPlan(free, { quick: opts.quick, fileBytes: opts.fileBytes })
  if (!plan) return { ok: false, bytes: 0, reason: 'there isn’t enough free space on the iPod to test' }
  const seed = opts.seed ?? (Date.now() >>> 0)
  const dir = join(mount, CARD_TEST_DIR)
  const blocks = Math.floor(plan.fileBytes / BLOCK)
  const tail = plan.fileBytes - blocks * BLOCK
  const sizeOf = (b: number) => (b < blocks ? BLOCK : tail)
  const perFile = blocks + (tail ? 1 : 0)
  const total = plan.files * perFile
  let result: CardTestResult = { ok: true, bytes: plan.totalBytes }
  // The folder is made new, by this test, inside the volume: never a symlink, never someone else's.
  const leftover = await cleanLeftoverTest(mount).catch(() => 'symlink' as const)
  if (leftover === 'symlink' || leftover === 'not-ours') {
    return { ok: false, bytes: 0, reason: `there is something named ${CARD_TEST_DIR} on the iPod that isn’t JakeTunes’ own test folder, so the test wasn’t written` }
  }
  try {
    await mkdir(dir)
    if ((await lstat(dir)).isSymbolicLink() || !(await insideVolume(mount, dir))) throw new Error('the test folder isn’t on the iPod')
    let done = 0
    for (let f = 0; f < plan.files; f++) {
      const fh = await open(join(dir, TEST_FILE(f)), FS.O_WRONLY | FS.O_CREAT | FS.O_EXCL | NOFOLLOW)
      try {
        for (let b = 0; b < perFile; b++) {
          await fh.write(testBlock(seed, f, b, sizeOf(b)))
          opts.onProgress?.(++done, total, 'write')
        }
        await fh.sync()
      } finally {
        await fh.close()
      }
    }
    await opts.between?.(dir)
    done = 0
    outer: for (let f = 0; f < plan.files; f++) {
      const fh = await open(join(dir, TEST_FILE(f)), FS.O_RDONLY | NOFOLLOW)
      try {
        for (let b = 0; b < perFile; b++) {
          const want = testBlock(seed, f, b, sizeOf(b))
          const got = Buffer.alloc(want.length)
          const { bytesRead } = await fh.read(got, 0, want.length, b * BLOCK)
          if (bytesRead !== want.length || !got.equals(want)) {
            result = { ok: false, bytes: plan.totalBytes, reason: `test file ${f + 1} of ${plan.files} came back different ${Math.round((b * BLOCK) / 1048576)} MB in` }
            break outer
          }
          opts.onProgress?.(++done, total, 'read')
        }
      } finally {
        await fh.close()
      }
    }
  } catch (err) {
    result = { ok: false, bytes: plan.totalBytes, reason: err instanceof Error ? err.message : 'the test couldn’t be written' }
  }
  // Remove only what this test made; the folder goes only if nothing else is in it.
  await cleanLeftoverTest(mount).catch((err) => warn('removing the test folder', err))
  return result
}

// ── The record ───────────────────────────────────────────────────────────────

export async function readOnboardingRecords(stateDir: string): Promise<IpodOnboardingRecord[]> {
  try {
    return parseOnboardingDoc(JSON.parse(await readFile(join(stateDir, ONBOARDING_FILE), 'utf-8')))
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') warn('reading the record', err)
    return []
  }
}

async function writeOnboardingRecords(stateDir: string, devices: IpodOnboardingRecord[]): Promise<void> {
  const path = join(stateDir, ONBOARDING_FILE)
  const tmp = uniqueTmpPath(path)
  await writeFile(tmp, JSON.stringify({ version: 1, devices }, null, 2), 'utf-8')
  await rename(tmp, path)
}

/** Change one list's record (or add it); the others are written back as they were. */
export async function updateOnboardingRecord(
  stateDir: string,
  listId: string,
  change: (current: IpodOnboardingRecord | null) => IpodOnboardingRecord | null,
): Promise<IpodOnboardingRecord | null> {
  const all = await readOnboardingRecords(stateDir)
  const i = all.findIndex((r) => r.listId === listId)
  const next = change(i >= 0 ? all[i] : null)
  if (!next) return i >= 0 ? all[i] : null
  if (i >= 0) all[i] = next
  else all.push(next)
  await writeOnboardingRecords(stateDir, all)
  return next
}

const event = (rec: IpodOnboardingRecord, at: string, e: OnboardingEvent, note: string): IpodOnboardingRecord =>
  ({ ...rec, history: [...rec.history, { at, event: e, note }].slice(-50) })

/** The last sync of the iPod whose state lives in `ipodStateDir`, as this Mac recorded it. */
export async function readLastSync(ipodStateDir: string): Promise<{ sealed: boolean; finished: boolean; songs: number; at: string } | null> {
  try {
    const m = JSON.parse(await readFile(join(ipodStateDir, LAST_SYNC_MANIFEST_FILE), 'utf-8')) as Record<string, unknown>
    const songs = Array.isArray(m.tracks) ? m.tracks.length : Number(m.count) || 0
    // `finished`: the sync ran to its end. The everyday Sync seals its record; a Full Sync that
    // completed marks it 'shipped' (sync-engine/index.ts). One cut short is 'in-flight'.
    return { sealed: m.sealed === true, finished: m.sealed === true || m.status === 'shipped', songs, at: typeof m.syncedAt === 'string' ? m.syncedAt : '' }
  } catch {
    return null
  }
}

/** A sealed sync seen at plug-in goes onto the record (the "last synced" every Mac and the phone show). */
export async function noteLastSync(stateDir: string, device: IpodDeviceMarker): Promise<IpodOnboardingRecord | null> {
  if (device.primary) return null
  const last = await readLastSync(ipodStateDirFor(stateDir, device))
  return updateOnboardingRecord(stateDir, device.id, (cur) => {
    if (!cur || !last?.sealed || !last.at || (cur.lastSyncedAt === last.at && cur.lastSyncSongs === last.songs)) return null
    return { ...cur, lastSyncedAt: last.at, lastSyncSongs: last.songs }
  })
}

/** The card check passed (ipod-card-proof.ts). Only after a sealed sync. */
export async function sealOnboarding(stateDir: string, device: IpodDeviceMarker, now: string): Promise<{ ok: true; record: IpodOnboardingRecord } | { ok: false; error: string }> {
  if (device.primary) return { ok: false, error: `${device.name} is your Original.` }
  const last = await readLastSync(ipodStateDirFor(stateDir, device))
  if (!last?.sealed) return { ok: false, error: `Sync ${device.name} first.` }
  const rec = await updateOnboardingRecord(stateDir, device.id, (cur) =>
    cur ? event({ ...cur, sealedAt: now, lastSyncedAt: last.at || cur.lastSyncedAt, lastSyncSongs: last.songs }, now, 'checked', `${last.songs} songs, the card check passed`) : null)
  return rec?.sealedAt ? { ok: true, record: rec } : { ok: false, error: 'Couldn’t save that. Try again.' }
}

// ── Preparing the iPod ───────────────────────────────────────────────────────

export interface PrepareInput {
  /** The homemini list this iPod takes over; null = a brand-new iPod (a fresh id). */
  listId: string | null
  /** The iPod's own name (checked by the caller: common/ipod-name.ts). */
  name: string
  color: string | null
  purpose: string | null
  /** The facts the checks ran on. */
  facts: IpodDeviceFacts
  now: string
  /** Jake typed the confirmation for moving an iPod that already carries a list. Without it an
   *  existing ID file is never replaced, whatever the guard saw. */
  confirmedMove?: boolean
  /** How a blank list is signed for a kind that needs it (ipod-blank-song-list.ts). No kind that sets up today does. */
  songListSigning?: BlankSongListSigning
}

export type PrepareResult =
  | { ok: true; device: IpodDeviceMarker; record: IpodOnboardingRecord; did: string[] }
  | { ok: false; error: string; did: string[] }

/**
 * Why a sync must not write to the iPod at this mount, or null (Brief 270): the same decision
 * set-up makes (common ipodModelDecision), from what the iPod says now (its SysInfo, the USB
 * lookup) and what its set-up record says it was. A lookup that fails counts as no answer.
 */
export async function ipodModelRefusal(
  mount: string, record: Pick<IpodOnboardingRecord, 'listId' | 'released' | 'hardware' | 'lastSyncedAt' | 'serial' | 'serialSource' | 'usbSerial' | 'usbProductId' | 'volumeId' | 'capacityBytes'> | null, name: string,
  usb: ((mount: string) => Promise<IpodUsbFacts | null>) | null = null,
  driveId: ((mount: string) => Promise<string | null>) | null = null,
): Promise<string | null> {
  return (await ipodModelLook(mount, record, name, usb, null, driveId)).refusal
}

/**
 * The look ipodModelRefusal takes, with what it saw: the kind the decision rests on and the
 * SysInfo and USB answers it was made from. A sync keeps these for the step that finishes the
 * song list (ipod-song-list-finish.ts), so the kind that step acts on is the kind the sync was
 * let through as, from one read of the iPod.
 */
export async function ipodModelLook(
  mount: string, record: Pick<IpodOnboardingRecord, 'listId' | 'released' | 'hardware' | 'lastSyncedAt' | 'serial' | 'serialSource' | 'usbSerial' | 'usbProductId' | 'volumeId' | 'capacityBytes'> | null, name: string,
  usb: ((mount: string) => Promise<IpodUsbFacts | null>) | null = null,
  /** The ID number of the one Classic being tried (ipod-classic-trial.ts), or null. */
  classicTrial: string | null = null,
  /** The drive's own id: how an iPod JakeTunes has synced is known on a plug-in where its serial can't be read. */
  driveId: ((mount: string) => Promise<string | null>) | null = null,
): Promise<{ refusal: string | null; hardware: IpodHardware; sysInfo: IpodSysInfo | null; usb: IpodUsbFacts | null; syncedBefore: boolean; classicOnTrial: boolean }> {
  const [sysInfo, usbFacts] = await Promise.all([
    readFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), 'utf-8').then(parseSysInfo, () => null),
    usb ? usb(mount).catch(() => null) : Promise.resolve(null),
  ])
  // Asked only on a plug-in where the serial on record can't be read.
  const [drive, totalBytes] = record?.usbSerial && !deviceSerials({ usb: usbFacts, sysInfo }).usb && driveId
    ? await Promise.all([driveId(mount).catch(() => null), statfs(mount).then((s) => Number(s.blocks) * Number(s.bsize), () => null)])
    : [null, null]
  const syncedBefore = syncedBeforeByRecord({ usb: usbFacts, sysInfo, driveId: drive, totalBytes }, record)
  const onTrial = classicOnTrial({ sysInfo, usb: usbFacts }, classicTrial)
  const decision = ipodModelDecision({ sysInfo, usb: usbFacts, recorded: record?.hardware, name, provenBySync: syncedBefore, classicOnTrial: onTrial })
  return { refusal: decision.refusal, hardware: decision.hardware, sysInfo, usb: usbFacts, syncedBefore, classicOnTrial: onTrial && decision.hardware === 'classic' }
}

/**
 * Make the iPod ready for its first sync. In order, stopping at the first
 * failure and saying what was already done: folders, a blank song database
 * (only when there is none), the ID file, the record. Deletes nothing.
 */
export async function prepareIpod(
  mount: string, stateDir: string, g: WriteGuard, input: PrepareInput,
  /** For the tests: how the blank database is read back (a card that drops writes). */
  io: { readBack: (path: string) => Promise<Buffer> } = { readBack: (p) => readFile(p) },
): Promise<PrepareResult> {
  const did: string[] = []
  const refusal = await guard(mount, g)
  if (refusal) return { ok: false, error: refusal, did }
  // One plain line for Jake; what was already done and the raw error go to the log (2026-11-19).
  const stopped = (why: string): PrepareResult => {
    if (did.length) console.warn(`[ipod-setup] stopped: ${why.replace(/\.$/, '')}. Already done: ${did.join('; ')}.`)
    return { ok: false, error: why, did }
  }
  const fail = (what: string, err: unknown): PrepareResult => {
    console.warn(`[ipod-setup] ${what}: ${(err instanceof Error ? err.message : 'the write failed').replace(/\.$/, '')}${did.length ? `. Already done: ${did.join('; ')}.` : ''}`)
    return { ok: false, error: 'Couldn’t set up the iPod. Try again.', did }
  }

  const itunes = join(mount, 'iPod_Control', 'iTunes')
  const dbPath = join(itunes, 'iTunesDB')
  // The blank song list, when the iPod has none, is made first and on this Mac: one that can't
  // be made (ipod-blank-song-list.ts) stops set-up before anything is made on the iPod.
  const hasList = await exists(dbPath)
  // An iPod nothing names, with no song list (freshly restored): it is not taken for a kind that
  // reads an unsigned list. Its blank is made only when JakeTunes has finished a sync on it.
  if (!hasList && (input.songListSigning?.capabilities ?? ipodCapabilities(detectHardware(input.facts.sysInfo, input.facts.usb))).database.songListSignature === 'unknown') {
    const marker = input.facts.marker
    // The record that ties it to JakeTunes, found as the set-up steps find it: by its ID file, or by its body when it was wiped.
    const records = await readOnboardingRecords(stateDir)
    const record = marker ? records.find((r) => r.listId === marker.id && !r.released) ?? null : recordForWipedIpod(input.facts, records)
    const synced = syncedBeforeByRecord(input.facts, record)
      || (!!marker && (await readLastSync(ipodStateDirFor(stateDir, marker)))?.finished === true)
    if (!synced) {
      console.warn('[ipod-setup] no blank song list: nothing names this iPod’s kind and no finished sync is on record for it')
      return stopped(UNNAMED_IPOD_LINE)
    }
  }
  const blank = hasList ? null : await blankSongListFor(input.name, input.facts, input.songListSigning)
  if (blank && !blank.ok) {
    console.warn(`[ipod-setup] no blank song list: ${blank.detail}`)
    return stopped(blank.error)
  }
  // Signing takes time (a Python is started). The iPod is asked about again before anything is made on it.
  if (blank?.signed) {
    const afterSigning = await guard(mount, g)
    if (afterSigning) return stopped(afterSigning)
  }
  try {
    await mkdir(itunes, { recursive: true })
    await mkdir(join(mount, 'iPod_Control', 'Device'), { recursive: true })
    for (let i = 0; i < 50; i++) await mkdir(join(mount, 'iPod_Control', 'Music', `F${String(i).padStart(2, '0')}`), { recursive: true })
    did.push('the folders are there')
  } catch (err) {
    return fail('JakeTunes couldn’t make the iPod’s folders', err)
  }

  if (blank && !(await exists(dbPath))) {
    const again = await guard(mount, g)
    if (again) return stopped(again)
    const tmp = uniqueTmpPath(dbPath)
    try {
      const fh = await open(tmp, 'w')
      try { await fh.write(blank.bytes); await fh.sync() } finally { await fh.close() }
      await rename(tmp, dbPath)
      // Read it back: a card that drops writes must not look prepared.
      const landed = await io.readBack(dbPath)
      const back = readCatalogSummary(landed)
      if (!back || back.songs !== 0 || back.name !== input.name) throw new Error('the blank song database didn’t read back')
      // A signed list is only signed if every byte landed.
      if (blank.signed && !landed.equals(blank.bytes)) {
        // Set-up made this file a moment ago and it is not the signed list. Left there, the next
        // try would find a song list, skip this step and finish with a list the iPod won't read.
        await unlink(dbPath).catch(() => undefined)
        throw new Error('the signed blank song database didn’t read back as written')
      }
      did.push('a blank song database was written')
    } catch (err) {
      await unlink(tmp).catch(() => undefined)
      return fail('JakeTunes couldn’t write the blank song database', err)
    }
  }

  const moving = g.markerAtChecks && !g.markerAtChecks.primary ? g.markerAtChecks : null
  const last = await guard(mount, g)
  if (last) return stopped(last)
  const reg = await registerIpod(mount, stateDir, {
    asOriginal: false, name: input.name, color: input.color, purpose: input.purpose,
    ...(input.listId ? { id: input.listId } : {}),
    replace: moving !== null && input.confirmedMove === true,
  })
  // "This iPod is already set up." is a plain answer: said as it is, never "try again".
  if (!reg.ok) return /already set up/i.test(reg.error) ? stopped(reg.error) : fail('JakeTunes couldn’t write its ID file', new Error(reg.error))
  did.push('the ID file was written')

  try {
    // Moved to another list: the proof that JakeTunes has finished a sync on this iPod comes
    // along (its old record, else its old list's last sync), or the new list's first sync of an
    // iPod nothing names would be refused for having no history (Brief 270).
    let provenAt: string | null = null
    if (moving && moving.id !== reg.device.id) {
      const old = (await readOnboardingRecords(stateDir)).find((r) => r.listId === moving.id) ?? null
      const oldSync = await readLastSync(ipodStateDirFor(stateDir, moving))
      provenAt = (old && syncedBeforeByRecord(input.facts, old) ? old.lastSyncedAt ?? old.provenAt ?? null : null) ?? (oldSync?.finished ? oldSync.at || input.now : null)
    }
    if (moving && moving.id !== reg.device.id) {
      await forgetIpod(stateDir, moving.id)
      await updateOnboardingRecord(stateDir, moving.id, (cur) =>
        cur ? event({ ...cur, released: true }, input.now, 'released', `the iPod became ${input.name}`) : null)
    }
    const record = await updateOnboardingRecord(stateDir, reg.device.id, (cur) => {
      const built = buildOnboardingRecord({ listId: reg.device.id, name: input.name, facts: input.facts, now: input.now, previous: cur })
      return moving && moving.id !== reg.device.id ? event({ ...built, ...(provenAt ? { provenAt } : {}) }, input.now, 'moved-to-another-list', `was ${moving.name}`) : built
    })
    if (!record) throw new Error('the record came back empty')
    did.push('the iPod was recorded')
    return { ok: true, device: reg.device, record, did }
  } catch (err) {
    return fail('The iPod is set up, but JakeTunes couldn’t keep its record on this Mac', err)
  }
}

/**
 * An iPod that was set up before these records existed (punkPod, 2026-11-07):
 * it gets a record from what is true today, so it isn't asked to prove itself
 * again. Its set-up date is the ID file's; it counts as checked when its last
 * sync is sealed (that is what "About reads 829" settled by hand).
 */
/**
 * Should this iPod's copies be sampled by the card check: is its set-up still unsealed? Never
 * the Original. It has no set-up to seal, so its record is unsealed for good, and every one of
 * its syncs would be sampled for ever.
 */
export async function cardProofWanted(stateDir: string, markerId: string): Promise<boolean> {
  const rec = (await readOnboardingRecords(stateDir)).find((r) => r.listId === markerId)
  if (!rec || rec.released || rec.sealedAt !== null) return false
  return !(await loadIpodRegistry(stateDir)).devices.some((d) => d.id === markerId && d.primary)
}

export async function adoptExistingIpod(
  stateDir: string,
  facts: IpodDeviceFacts,
  now: string,
  /**
   * Does this Mac know that ID from somewhere other than the iPod: one of Jake's iPod lists, or
   * a sync this Mac made? An ID file alone is no evidence (Brief 270): an iPod set up on another
   * Mac, or by anyone, carries one too, and a record would let it through the model check.
   */
  known: boolean,
): Promise<IpodOnboardingRecord | null> {
  const marker = facts.marker
  if (!marker || (!known && !marker.primary)) return null
  // The Original is recorded too (its serial and size are how it is known again without its ID file).
  const last = await readLastSync(ipodStateDirFor(stateDir, marker))
  return updateOnboardingRecord(stateDir, marker.id, (cur) => {
    if (cur) return null
    const built = buildOnboardingRecord({ listId: marker.id, name: marker.name, facts, now: marker.createdAt || now })
    // The Original's record is made only from a read that names a kind JakeTunes syncs. One made
    // on a garbled read would hold that kind against it at every later sync, and nothing rewrites
    // the field. No record today costs nothing: the next clean read makes it.
    if (marker.primary && modelSupport(built.hardware) !== 'supported') return null
    return {
      ...built,
      // The Original has no set-up to check off; its record is only how it is known again.
      sealedAt: !marker.primary && last?.sealed ? last.at || now : null,
      lastSyncedAt: last?.sealed ? last.at || null : null,
      lastSyncSongs: last?.sealed ? last.songs : null,
      history: [{ at: now, event: 'set-up', note: 'set up before records were kept; recorded from the iPod as it is' }],
    }
  })
}
