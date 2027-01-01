/**
 * Setting up a new iPod (Jake, 2026-11-13: "we need an ipod onboarding
 * protocol, when a new ipod is plugged in for a specific ipod in the ipod
 * section ... so that the ipod can be functioning properly, syncing perfectly,
 * and working the way it was designed").
 *
 * punkPod was set up by hand over two days (2026-09-07 and 2026-11-07/08) and
 * every step below is one that bit then: it arrived running Rockbox, its drive
 * name could hold 11 characters, the card had no song database, the mount
 * dropped in and out, and "About" had to read the list's count before anyone
 * believed the sync. This file is those lessons as rules: what the app knows
 * about the device (facts) goes in, the next step or a plain refusal comes out.
 *
 * The binding: an iPod carries a list when the ID file on its card
 * (common/ipod-identity.ts) has the LIST'S id. homemini keeps the lists, so a
 * planned list ("1980's", no iPod yet) is taken over by writing its id onto the
 * new iPod. Jake picks the list; nothing here guesses a list from a model.
 *
 * Nothing in this file touches a disk. Pure — node --test loads it.
 */
import type { IpodDeviceMarker } from './ipod-identity.ts'
import { FAT_LABEL_MAX, checkIpodName } from './ipod-name.ts'
import type { IpodModel } from './ipod-covers.ts'
import { firstSyncWords, type SyncCodec } from './sync-time-left.ts'
import {
  COLOUR_COVER_FAMILIES, IPOD_HARDWARE_KINDS, MINI_KNOWN_FIRMWARE, THIRD_GEN_LOSSLESS_FIRMWARE,
  hardwareForBoard, hardwareForModelNumber, hardwareForSysInfoFamily, hardwareForUsb, ipodCapabilities, songListRequirementUnmet,
  type IpodHardware, type ModelSupport,
} from './ipod-capabilities.ts'

// ── What kind of iPod ────────────────────────────────────────────────────────

// Which kinds there are, and what is true of each: common/ipod-capabilities.ts. The names this
// file always exported are kept here.
export type { IpodHardware, ModelSupport }
export { MINI_KNOWN_FIRMWARE, THIRD_GEN_LOSSLESS_FIRMWARE, hardwareForUsb }

/** iPod_Control/Device/SysInfo, the fields this needs. Every one may be missing. */
export interface IpodSysInfo {
  boardHwName: string | null
  modelNumStr: string | null
  serial: string | null
  firewireGuid: string | null
  /** "1.4.1", from visibleBuildID (a 1st-generation iPod's buildID). */
  firmware: string | null
  ipodFamily: number | null
}

/** SysInfo is "Key: value" lines. A missing or empty file is all nulls. */
export function parseSysInfo(text: string | null | undefined): IpodSysInfo {
  const kv = new Map<string, string>()
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]+)\s*:\s*(.*?)\s*$/.exec(line)
    if (m && m[2]) kv.set(m[1].toLowerCase(), m[2])
  }
  const get = (k: string): string | null => kv.get(k.toLowerCase()) ?? null
  const fam = get('iPodFamily')
  const famN = fam === null ? NaN : Number(fam)
  // A 1st-generation iPod (2001, firmware 1.5) spells two keys its own way. Its SysInfo,
  // captured 2026-12-04, reads (among others):
  //   pszBoardHwName: iPod P68 Prod
  //   buildID: 0x01508000 (1.5)
  // with no BoardHwName, ModelNumStr, visibleBuildID or iPodFamily line. Each is an alias,
  // read only when the usual key is missing. Its "pu8FirewireGuid: 0x001839C4" line is
  // deliberately NOT read as firewireGuid: it is 4 bytes, not a FireWire GUID's 8, and
  // deviceSerial prefers firewireGuid over the serial number, so it would replace the
  // iPod's real serial as its identity with a value other units may share.
  return {
    boardHwName: get('BoardHwName') ?? get('pszBoardHwName'),
    modelNumStr: get('ModelNumStr'),
    serial: get('pszSerialNumber'),
    firewireGuid: get('FirewireGuid'),
    firmware: firmwareFromBuildId(get('visibleBuildID') ?? get('buildID')),
    ipodFamily: Number.isInteger(famN) ? famN : null,
  }
}

/** "0x01418000 (1.4.1)" → "1.4.1"; a bare "0x02308000" → "2.3". */
export function firmwareFromBuildId(raw: string | null | undefined): string | null {
  if (!raw) return null
  const named = /\((\d+(?:\.\d+){1,2})\)/.exec(raw)
  if (named) return named[1]
  const hex = /^0x([0-9a-f]{8})$/i.exec(raw.trim())
  if (!hex) return null
  const v = parseInt(hex[1], 16)
  const major = (v >>> 24) & 0xff
  const minor = (v >>> 20) & 0xf
  const patch = (v >>> 16) & 0xf
  if (major === 0 || major > 9) return null
  return patch ? `${major}.${minor}.${patch}` : `${major}.${minor}`
}

/** -1, 0, 1 for "1.4.1" against "1.4"; null when either isn't a version. */
export function compareFirmware(a: string | null, b: string | null): number | null {
  const parts = (s: string | null) => (s && /^\d+(\.\d+)*$/.test(s) ? s.split('.').map(Number) : null)
  const x = parts(a)
  const y = parts(b)
  if (!x || !y) return null
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

export interface IpodUsbFacts {
  vendor: string | null
  productId: number | null
  serial: string | null
  /** The USB vendor id when the report gives one (Apple is 0x05ac). Absent on older reports. */
  vendorId?: number | null
}

export const APPLE_USB_VENDOR = 0x05ac

/**
 * USB facts that can name an iPod. A device whose vendor id is known and is not Apple's is some
 * other USB device (a card reader, a dock): its product id is not looked up in the iPod table,
 * and it is never called "a kind of iPod JakeTunes hasn't synced".
 */
export function ipodUsb(usb: IpodUsbFacts | null | undefined): IpodUsbFacts | null {
  if (!usb) return null
  return usb.vendorId != null && usb.vendorId !== APPLE_USB_VENDOR ? null : usb
}

/** Which iPod this is, from the strongest evidence that's there. */
export function detectHardware(sys: IpodSysInfo | null, anyUsb: IpodUsbFacts | null): IpodHardware {
  const usb = ipodUsb(anyUsb)
  const board = sys?.boardHwName?.trim()
  const num = sys?.modelNumStr?.trim().replace(/^[MP]/i, '')
  const named = (board ? hardwareForBoard(board) : null)
    ?? (num ? hardwareForModelNumber(num) : null)
    ?? hardwareForUsb(usb?.productId)
    ?? hardwareForSysInfoFamily(sys?.ipodFamily)
  if (named) return named
  if (board || num || usb?.productId != null) return 'other'
  return 'unknown'
}

export function hardwareName(hw: IpodHardware): string {
  return ipodCapabilities(hw).name
}

/** The drawing a list wears for this hardware (common/ipod-covers.ts); null = no matching drawing. */
export function coverModelFor(hw: IpodHardware): IpodModel | null {
  return ipodCapabilities(hw).coverDrawing
}

/**
 * The album-cover family (core/ipod_artwork_models.json `family`) for this hardware: a colour
 * family, 'none' for an iPod with no colour screen, or null when this file can't say ('other';
 * 'unknown'). core/ipod_artwork.py still reads SysInfo first; this answers only when the iPod
 * itself names nothing.
 */
export function artworkFamilyFor(hw: IpodHardware): string | null {
  return ipodCapabilities(hw).coverFamily
}
/** Every colour family artworkFamilyFor can answer (the test holds them to the cover table). */
export const ARTWORK_FAMILIES_BY_HARDWARE: readonly string[] = COLOUR_COVER_FAMILIES
/**
 * Cover families only the iPod's own USB id may name (the cover table's `pickable: false`; a
 * test holds this list to it). The Classic: its covers change every song's record, so no
 * answer, no remembered file and no leftover on the drive may give them to another iPod. A
 * sync asks the USB id again each time before it passes one of these on.
 */
export const USB_ONLY_COVER_FAMILIES: readonly string[] = ['classic']

/**
 * Must Jake say which iPod this is before its first sync? Only when nothing else will: the
 * hardware gives no cover family, SysInfo names no model (core/ipod_artwork.py decides from it
 * when it does, covers or none), nothing is remembered or answered, and it isn't a kind stopped
 * by its own check. A Classic is never asked: its USB id names its family. Jake, 2026-11-23, after a nano's first sync wrote no covers:
 * "thats the whole point of the ipod set up. to prevent things like this!!"
 */
export function needsArtworkAnswer(facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb' | 'artworkFamily'>): boolean {
  if (facts.artworkFamily) return false
  if (facts.sysInfo?.modelNumStr?.trim()) return false
  const hw = detectHardware(facts.sysInfo, facts.usb)
  // A kind whose song list JakeTunes can't write yet (the Classic) is stopped by the model check.
  if (songListRequirementUnmet(hw)) return false
  return artworkFamilyFor(hw) === null
}

/** Past the biggest disk Apple shipped in it (the table's stockMaxGb), a card is a replacement. */
export function isModdedStorage(hw: IpodHardware, totalBytes: number | null): boolean | null {
  const stock = ipodCapabilities(hw).stockMaxGb
  if (stock === null || totalBytes === null) return null
  return totalBytes > stock * 1.15 * 1e9
}

// ── Facts ────────────────────────────────────────────────────────────────────

export type IpodFs = 'fat32' | 'hfs' | 'exfat' | 'apfs' | 'other'

/** Everything the app could read off the plugged-in device WITHOUT writing to it. null = couldn't read. */
export interface IpodDeviceFacts {
  /** This is the one Classic being tried (common/ipod-signing-key.ts classicOnTrial). Absent = no. */
  classicOnTrial?: boolean
  /** The drive's name as the Mac shows it. */
  volumeLabel: string | null
  fs: IpodFs | null
  totalBytes: number | null
  freeBytes: number | null
  sysInfo: IpodSysInfo | null
  usb: IpodUsbFacts | null
  /** JakeTunes' ID file on the card. */
  marker: IpodDeviceMarker | null
  /**
   * The drive's own identity as the SYSTEM reports it (volume UUID, the device's serial, its
   * size), never its path or its name: two blank iPods at the same path are two drives.
   * null = the system wouldn't say, and then nothing is written.
   */
  driveId: string | null
  /** The song database: there at all, readable, how many songs it lists, the name it gives the
   *  iPod, and the artists with the most songs on it (for "this is what will be replaced"). */
  catalog: { present: boolean; readable: boolean; songs: number | null; name?: string | null; artists?: string[] }
  /** Why this unmarked iPod looks like the Original (looksLikeOriginal), or null. */
  originalEvidence?: string | null
  /** Audio files under iPod_Control/Music. */
  musicFiles: number | null
  /** Files Apple's own software leaves in iPod_Control/iTunes when it starts up (iTunesPrefs, iTunesControl). */
  firmwareFiles: boolean
  /** A .rockbox folder, or a USB name that says Rockbox. */
  rockbox: boolean
  /** Asked for the drive `tried` times a moment apart; it answered `ok` times. */
  stable: { tried: number; ok: number } | null
  /** The small write-and-read-back test (main/ipod-onboarding.ts); null = not run yet. */
  writeTest: { ok: boolean; bytes: number; reason?: string } | null
  /** Other iPods plugged in at the same moment. */
  otherIpods: number
  syncInFlight: boolean
  /** Only the MacBook (the hub) works with iPods. */
  role: 'hub' | 'replica'
  /** Which iPod this is for album covers, as Jake answered it during set-up or this Mac
   *  remembers it (main/ipod-artwork.ts): a cover family or 'none'. Absent/null = no answer. */
  artworkFamily?: string | null
}

/** Which list this iPod is for. Jake picks; nothing is inferred from the model. */
export type OnboardingTarget =
  | {
      kind: 'list'
      listId: string
      /** The list's name on homemini. */
      listName: string
      songs: number
      /** Bytes those songs take as they'd be copied; null = not known. */
      bytes: number | null
      /** Seconds of audio a first sync converts, and the iPod's format (common/sync-time-left.ts). */
      convertSec?: number | null
      codec?: SyncCodec
      /** What homemini has saved for the cover. */
      model: IpodModel | null
      color: string | null
    }
  | { kind: 'new' }

/** The best identity for the BODY: the USB serial. SysInfo lives on the card and moves with it. */
export function deviceSerial(f: Pick<IpodDeviceFacts, 'usb' | 'sysInfo'>): { serial: string; source: 'usb' | 'card' } | null {
  const usb = ipodUsb(f.usb)?.serial?.trim()
  if (usb) return { serial: usb.toUpperCase(), source: 'usb' }
  const card = (f.sysInfo?.firewireGuid || f.sysInfo?.serial || '').trim().replace(/^0x/i, '')
  return card ? { serial: card.toUpperCase(), source: 'card' } : null
}

/** Both serials an iPod can show: its body's over USB, and the one its SysInfo file states. */
export function deviceSerials(f: Pick<IpodDeviceFacts, 'usb' | 'sysInfo'>): { usb: string | null; card: string | null } {
  const usb = ipodUsb(f.usb)?.serial?.trim().toUpperCase() || null
  const card = (f.sysInfo?.firewireGuid || f.sysInfo?.serial || '').trim().replace(/^0x/i, '').toUpperCase() || null
  return { usb, card }
}

/** The volume's own id out of a drive id ("uuid|size"); null for none, or for one made from the serial ("usb:…"). */
export function volumeIdOf(driveId: string | null | undefined): string | null {
  const id = driveId?.split('|')[0].trim().toUpperCase()
  return id && !id.startsWith('USB:') ? id : null
}

/** What `knownByItsDrive` looks at. `marker` left out = the caller already tied the iPod to the record. */
type DriveFacts = Pick<IpodDeviceFacts, 'usb'> & Partial<Pick<IpodDeviceFacts, 'driveId' | 'totalBytes' | 'marker'>>
type DriveRecord = Pick<IpodOnboardingRecord, 'listId' | 'hardware' | 'released' | 'volumeId' | 'usbProductId' | 'capacityBytes'>

/**
 * The body's serial can't be read today, and everything else noted beside it is this iPod's:
 * the drive's own id, its size, the kind of iPod USB names, and its ID file. macOS can see an
 * iPod and its disk on one plug-in and never get its serial (2027-01-01: a sync refused twice,
 * fine after a replug). Not a failed lookup taken as a yes: each of these has to be read and
 * equal, and a serial that WAS read decides by itself. Never the Classic: it is tried by its number.
 */
export function knownByItsDrive(f: DriveFacts, r: DriveRecord): boolean {
  const usb = ipodUsb(f.usb)
  const volume = volumeIdOf(f.driveId)
  if (r.released || r.hardware === 'classic' || usb?.serial?.trim() || !volume) return false
  if (f.marker !== undefined && f.marker?.id !== r.listId) return false
  return volume === volumeIdOf(r.volumeId)
    && r.capacityBytes != null && r.capacityBytes === f.totalBytes
    && r.usbProductId != null && r.usbProductId === usb?.productId
}

/** No USB serial noted on the record yet, or the connected iPod shows that very one (or is known by its drive). */
export function sameBodyAsNoted(f: DriveFacts & Pick<IpodDeviceFacts, 'sysInfo'>, r: DriveRecord & Pick<IpodOnboardingRecord, 'serial' | 'serialSource' | 'usbSerial'>): boolean {
  const had = recordSerials(r).usb
  return !had || had === deviceSerials(f).usb || knownByItsDrive(f, r)
}

/** The same two, as a set-up record holds them. */
export function recordSerials(r: Pick<IpodOnboardingRecord, 'serial' | 'serialSource' | 'usbSerial'>): { usb: string | null; card: string | null } {
  return {
    usb: r.usbSerial?.toUpperCase() || (r.serialSource === 'usb' ? r.serial?.toUpperCase() || null : null),
    card: r.serialSource === 'card' ? r.serial?.toUpperCase() || null : null,
  }
}

/** Does a serial of the connected iPod match the same kind of serial on the record? */
export function serialOnRecord(f: Pick<IpodDeviceFacts, 'usb' | 'sysInfo'>, r: Pick<IpodOnboardingRecord, 'serial' | 'serialSource' | 'usbSerial'>): boolean {
  const dev = deviceSerials(f)
  const rec = recordSerials(r)
  // A USB serial that is there on both sides decides it: the SysInfo file can be copied, the body can't.
  if (dev.usb && rec.usb) return dev.usb === rec.usb
  return !!dev.card && dev.card === rec.card
}

/**
 * The record with the body's USB identity noted on it, or null when there is nothing new to
 * note. Only for an iPod its own ID file ties to this record, and never over a different serial
 * already there: that is a different body, which has its own explicit step.
 */
export function noteUsbIdentity(record: IpodOnboardingRecord, facts: IpodDeviceFacts): IpodOnboardingRecord | null {
  const usb = ipodUsb(facts.usb)
  const serial = usb?.serial?.trim().toUpperCase() || null
  if (!facts.marker || facts.marker.id !== record.listId || record.released || !serial) return null
  const rec = recordSerials(record)
  if (rec.usb && rec.usb !== serial) return null
  // A record that knows the SysInfo serial takes a USB serial only from an iPod showing that one.
  if (rec.card && deviceSerials(facts).card !== rec.card) return null
  const productId = usb?.productId ?? null
  // The drive's id is noted while the serial vouches for it, for the day the serial can't be read.
  const volumeId = volumeIdOf(facts.driveId) ?? record.volumeId ?? null
  if (record.usbSerial === serial && (record.usbProductId ?? null) === productId && (record.volumeId ?? null) === volumeId) return null
  return { ...record, usbSerial: serial, usbProductId: productId, volumeId }
}

// ── The record: which physical iPod carries which list ───────────────────────

export const ONBOARDING_FILE = 'ipod-onboarding.json'
export type OnboardingEvent = 'set-up' | 'set-up-again' | 'moved-to-another-list' | 'released' | 'checked' | 'new-card-or-body'

export interface IpodOnboardingRecord {
  /** The list's id on homemini = the ID file's id on the card. */
  listId: string
  /** The iPod's own name (its drive, its About screen). */
  name: string
  hardware: IpodHardware
  firmware: string | null
  serial: string | null
  serialSource: 'usb' | 'card' | null
  /**
   * The body's USB serial and product id, noted the first time the Mac could read them while the
   * iPod's own ID file tied it to this record (Brief 270 B). They are how a completely wiped
   * iPod is known again. Absent on a record made before that, until the iPod is next plugged in.
   */
  usbSerial?: string | null
  usbProductId?: number | null
  /** The drive's own id, noted while that serial was being read (`knownByItsDrive`). */
  volumeId?: string | null
  capacityBytes: number | null
  onboardedAt: string
  /** The card check passed after a sealed sync (main/ipod-card-proof.ts): what was copied is really on the card. */
  sealedAt: string | null
  lastSyncedAt: string | null
  lastSyncSongs: number | null
  /**
   * When JakeTunes last finished a sync on this iPod under the list it carried before this one
   * (set when the iPod is moved to another list). The proof that it has synced belongs to the
   * iPod, so it comes along. Absent on a record that was never moved onto.
   */
  provenAt?: string | null
  /** No iPod carries this list any more (it was moved to another list). */
  released: boolean
  history: Array<{ at: string; event: OnboardingEvent; note: string }>
}

const ID = /^[a-z0-9-]{6,64}$/
const HARDWARE = new Set<IpodHardware>(IPOD_HARDWARE_KINDS)
const EVENTS = new Set<OnboardingEvent>(['set-up', 'set-up-again', 'moved-to-another-list', 'released', 'checked', 'new-card-or-body'])
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** One record off disk or off the wire; junk is null, never a guess. */
export function parseOnboardingRecord(raw: unknown): IpodOnboardingRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const listId = typeof r.listId === 'string' && ID.test(r.listId) ? r.listId : null
  const name = str(r.name, 40)
  const onboardedAt = str(r.onboardedAt, 40)
  if (!listId || !name || !onboardedAt) return null
  const history = Array.isArray(r.history)
    ? r.history.flatMap((h) => {
        const e = h as Record<string, unknown> | null
        const at = str(e?.at, 40)
        return e && at && EVENTS.has(e.event as OnboardingEvent)
          ? [{ at, event: e.event as OnboardingEvent, note: str(e.note, 300) ?? '' }]
          : []
      }).slice(-50)
    : []
  return {
    listId,
    name,
    hardware: HARDWARE.has(r.hardware as IpodHardware) ? (r.hardware as IpodHardware) : 'unknown',
    firmware: str(r.firmware, 20),
    serial: str(r.serial, 64),
    serialSource: r.serialSource === 'usb' || r.serialSource === 'card' ? r.serialSource : null,
    usbSerial: str(r.usbSerial, 64),
    usbProductId: num(r.usbProductId),
    volumeId: str(r.volumeId, 64),
    capacityBytes: num(r.capacityBytes),
    onboardedAt,
    sealedAt: str(r.sealedAt, 40),
    lastSyncedAt: str(r.lastSyncedAt, 40),
    lastSyncSongs: num(r.lastSyncSongs),
    ...(str(r.provenAt, 40) ? { provenAt: str(r.provenAt, 40) } : {}),
    released: r.released === true,
    history,
  }
}

/**
 * Has JakeTunes finished a sync on this very iPod, by its record? Under this list, or under the
 * one it carried before it was moved here; and only while the body is the one the record noted.
 */
export function syncedBeforeByRecord(facts: DriveFacts & Pick<IpodDeviceFacts, 'sysInfo'>, record: DriveRecord & Pick<IpodOnboardingRecord, 'lastSyncedAt' | 'provenAt' | 'serial' | 'serialSource' | 'usbSerial'> | null | undefined): boolean {
  return !!record && !!(record.lastSyncedAt || record.provenAt) && sameBodyAsNoted(facts, record)
}

export function parseOnboardingDoc(raw: unknown): IpodOnboardingRecord[] {
  const devices = (raw as { devices?: unknown } | null)?.devices
  if (!Array.isArray(devices)) return []
  const seen = new Set<string>()
  const out: IpodOnboardingRecord[] = []
  for (const d of devices) {
    const rec = parseOnboardingRecord(d)
    if (rec && !seen.has(rec.listId)) { seen.add(rec.listId); out.push(rec) }
  }
  return out
}

/** The record a finished set-up writes. `previous` = this list's earlier record (set up again after a wipe). */
export function buildOnboardingRecord(input: {
  listId: string
  name: string
  facts: IpodDeviceFacts
  now: string
  previous?: IpodOnboardingRecord | null
}): IpodOnboardingRecord {
  const ser = deviceSerial(input.facts)
  const again = !!input.previous && !input.previous.released
  return {
    listId: input.listId,
    name: input.name,
    hardware: detectHardware(input.facts.sysInfo, input.facts.usb),
    firmware: input.facts.sysInfo?.firmware ?? null,
    serial: ser?.serial ?? null,
    serialSource: ser?.source ?? null,
    usbSerial: deviceSerials(input.facts).usb,
    usbProductId: ipodUsb(input.facts.usb)?.productId ?? null,
    volumeId: deviceSerials(input.facts).usb ? volumeIdOf(input.facts.driveId) : null,
    capacityBytes: input.facts.totalBytes,
    onboardedAt: input.now,
    sealedAt: null,
    lastSyncedAt: null,
    lastSyncSongs: null,
    released: false,
    history: [
      ...(input.previous?.history ?? []),
      { at: input.now, event: again ? 'set-up-again' as const : 'set-up' as const, note: again ? 'the same list, set up again' : '' },
    ].slice(-50),
  }
}

const day = (iso: string | null): string | null => {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** "Set up Nov 20, 2026 · last synced Nov 21, 2026" — the line every Mac and the phone can show. */
export function onboardedLine(rec: IpodOnboardingRecord | null): string {
  if (!rec || rec.released) return 'No iPod carries this list yet'
  const on = day(rec.onboardedAt)
  const synced = day(rec.lastSyncedAt)
  return `${on ? `Set up ${on}` : 'Set up'} · ${synced ? `last synced ${synced}` : 'not synced yet'}`
}

// ── Checks ───────────────────────────────────────────────────────────────────

export type CheckStatus = 'ok' | 'warn' | 'stop' | 'unknown'
export interface OnboardingCheck { id: string; status: CheckStatus; line: string }

const gb = (bytes: number): string => {
  const g = bytes / 1e9
  return `${g >= 100 ? Math.round(g) : Math.round(g * 10) / 10} GB`
}
const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** How many times the drive must answer in a row before anything is written (the 2026-07 flapping mount). */
export const STABLE_READS_NEEDED = 8
/** The small write test: enough to prove the card keeps what it's given. */
export const QUICK_TEST_BYTES = 64 * 1024 * 1024
/** Room kept free on the card on top of the songs (the song database, the firmware's own files). */
export const CARD_HEADROOM_BYTES = 300 * 1024 * 1024
export const UNNAMED_IPOD_LINE = 'JakeTunes can’t tell which iPod this is, so it won’t put anything on it.'
export const UNSUPPORTED_IPOD_LINE = 'JakeTunes can’t sync this kind of iPod yet.'

/** Which iPods JakeTunes writes to: the table's `support` (common/ipod-capabilities.ts). */
export const modelSupport = (hw: IpodHardware): ModelSupport => ipodCapabilities(hw).support
const SUPPORT_RANK: Record<ModelSupport, number> = { unsupported: 3, unverified: 2, unidentified: 1, supported: 0 }

export interface ModelDecision {
  /** The hardware the decision rests on. */
  hardware: IpodHardware
  support: ModelSupport
  /** One line for Jake when nothing may be written; null when the model itself is no obstacle. */
  refusal: string | null
}

/**
 * The one decision (Brief 270): what the iPod says now (SysInfo, USB) and what its set-up
 * record says it was. When they differ the more cautious one stands, so a Classic on record
 * stays refused on a day its SysInfo and USB answer nothing. `unidentified` carries no
 * refusal here: the caller says whether something else ties this iPod to JakeTunes.
 */
export function ipodModelDecision(input: {
  sysInfo: IpodSysInfo | null; usb: IpodUsbFacts | null; recorded?: IpodHardware | null; name?: string | null
  /**
   * JakeTunes has finished a sync on this very iPod (its record says so). Two of Jake's working
   * iPods name no model anywhere but over USB, and the Mac couldn't read USB until Brief 270 B:
   * the first USB answer must not stop an iPod that has been syncing, just because its kind is
   * one the tables call untested or don't list. A Classic is refused whatever its record says.
   */
  provenBySync?: boolean
  /** The one Classic being tried (Brief 270 F): let through, and only while the iPod itself says Classic. */
  classicOnTrial?: boolean
}): ModelDecision {
  const seen = detectHardware(input.sysInfo, input.usb)
  if (input.classicOnTrial === true && seen === 'classic') return { hardware: 'classic', support: 'supported', refusal: null }
  const recorded = input.recorded ?? 'unknown'
  const onlyUsbNamesIt = detectHardware(input.sysInfo, null) === 'unknown' && recorded === 'unknown'
  // 'other' counts only for a product id in the iPod range: never a hub or another Apple device.
  const usbId = ipodUsb(input.usb)?.productId ?? null
  const anIpodId = usbId != null && usbId >= 0x1200 && usbId <= 0x12ff
  if (input.provenBySync && onlyUsbNamesIt && !songListRequirementUnmet(seen) && modelSupport(seen) !== 'supported' && seen !== 'unknown' && (seen !== 'other' || anIpodId)) {
    return { hardware: seen, support: 'supported', refusal: null }
  }
  // The record speaks when the iPod says nothing, or when it holds a refusal the iPod's own
  // answer would soften. A record that names nothing never outranks what the iPod says.
  const recordIsStricter = SUPPORT_RANK[modelSupport(recorded)] >= SUPPORT_RANK.unverified && SUPPORT_RANK[modelSupport(recorded)] > SUPPORT_RANK[modelSupport(seen)]
  // One unreadable SysInfo never stops a working iPod: text nothing recognises ('other' from
  // SysInfo alone, USB not saying so) gives way to a record that names a supported kind.
  const garbledRead = seen === 'other' && detectHardware(null, input.usb) !== 'other' && modelSupport(recorded) === 'supported'
  const hardware = seen === 'unknown' || recordIsStricter || garbledRead ? recorded : seen
  const support = modelSupport(hardware)
  const named = input.name?.trim()
  const refusal = hardware === 'classic' ? (named ? `${named} is an iPod Classic. JakeTunes can’t sync one yet.` : 'JakeTunes can’t sync an iPod Classic yet.')
    : support === 'unsupported' ? (named ? `JakeTunes can’t sync ${named}’s kind of iPod yet.` : UNSUPPORTED_IPOD_LINE)
    : support === 'unverified' ? `JakeTunes hasn’t been tested with ${hardwareName(hardware)} yet, so it won’t put anything on it.`
    : null
  return { hardware, support, refusal }
}

/**
 * Why a sync must not write to this iPod, or null. A sync already needs the ID file set-up
 * writes, so an iPod that names nothing is let through here: two of Jake's working iPods don't.
 */
export function syncHardwareRefusal(sysInfo: IpodSysInfo | null, usb: IpodUsbFacts | null, recorded: IpodHardware | null | undefined, name: string, provenBySync = false): string | null {
  return ipodModelDecision({ sysInfo, usb, recorded, name, provenBySync }).refusal
}

/**
 * The checks, in the order Jake reads them. `stop` = setting up can't go on;
 * `warn` = it can, and here is what to know; `unknown` = couldn't be read.
 */
export function onboardingChecks(facts: IpodDeviceFacts, target: OnboardingTarget | null, known: { tied: boolean; recorded: IpodHardware | null; provenBySync?: boolean } = { tied: false, recorded: null }): OnboardingCheck[] {
  const decision = ipodModelDecision({ sysInfo: facts.sysInfo, usb: facts.usb, recorded: known.recorded, provenBySync: known.tied && known.provenBySync === true, classicOnTrial: facts.classicOnTrial })
  const hw = detectHardware(facts.sysInfo, facts.usb)
  const out: OnboardingCheck[] = []
  const add = (id: string, status: CheckStatus, line: string) => out.push({ id, status, line })

  // Model: the same decision a sync makes (ipodModelDecision). An iPod nothing names goes on
  // only when something on the iPod itself ties it to JakeTunes (`known.tied`: its ID file, or
  // its body's serial on a set-up record). Picking a list is not evidence.
  if (decision.refusal) add('model', 'stop', decision.refusal)
  else if (decision.support === 'unidentified' && !known.tied) add('model', 'stop', UNNAMED_IPOD_LINE)
  else if (decision.support === 'unidentified') add('model', 'unknown', 'Couldn’t tell which iPod model this is.')
  else if (hw === 'classic') add('model', 'warn', 'This is an iPod Classic. JakeTunes is trying one for the first time.')
  else if (hw === '1g') add('model', 'warn', `This is ${hardwareName(hw)}. JakeTunes has only synced minis so far.`)
  else add('model', 'ok', `${hardwareName(hw)}${facts.sysInfo?.modelNumStr ? `, model ${facts.sysInfo.modelNumStr}` : ''}.`)

  // Album covers: an iPod nothing names could have a colour screen, and its first sync would
  // write no covers (2026-11-23). Jake answers here, before that sync; 'No colour screen' counts.
  // Not asked of an iPod the model check already stopped: the answer wouldn't let it through.
  if (needsArtworkAnswer(facts) && !out.some((c) => c.id === 'model' && c.status === 'stop')) add('covers', 'stop', 'Which iPod is this?')

  // Firmware
  const fw = facts.sysInfo?.firmware ?? null
  const { firmware } = ipodCapabilities(hw)
  if (facts.rockbox) add('firmware', 'stop', 'This iPod runs Rockbox. Remove Rockbox first.')
  else if (!fw) add('firmware', 'unknown', 'Couldn’t tell which software the iPod runs.')
  else if (firmware.losslessFrom && compareFirmware(fw, firmware.losslessFrom) === -1) add('firmware', 'warn', `Software ${fw} won’t play lossless songs. Update the iPod to ${firmware.losslessFrom} or later.`)
  else if (firmware.known && fw !== firmware.known) add('firmware', 'warn', `Software ${fw}. Your other minis run ${firmware.known}.`)
  else add('firmware', 'ok', `Software ${fw}.`)

  // The drive itself
  if (!facts.driveId) add('drive', 'stop', 'Unplug the iPod, plug it back in, and check again.')

  // Format
  if (facts.fs === null) add('format', 'stop', 'Unplug the iPod, plug it back in, and check again.')
  else if (facts.fs === 'fat32') add('format', 'ok', 'Formatted right.')
  // A Mac-formatted iPod runs on HFS+ natively and the Mac writes it, so nothing has to be erased
  // (2026-11-14). Converting one to FAT32 is not a reformat of the data partition: the partition
  // map changes and the firmware partition moves, which a mistake turns into a dead iPod.
  else if (facts.fs === 'hfs') add('format', 'warn', 'Formatted for a Mac. That works; its first sync is the test.')
  else add('format', 'stop', 'This iPod needs erasing first. Restore it in Finder, then plug it back in.')

  // Storage
  if (facts.totalBytes === null) add('storage', 'unknown', 'Couldn’t read the iPod’s size.')
  else {
    const modded = isModdedStorage(hw, facts.totalBytes)
    const recorded = `${gb(facts.totalBytes)}${facts.freeBytes !== null ? `, ${gb(facts.freeBytes)} free` : ''}`
    if (modded) add('storage', 'warn', `${recorded}. A replacement card; the first sync checks it.`)
    else add('storage', 'ok', `${recorded}.`)
  }

  // Connection
  if (!facts.stable) add('connection', 'unknown', 'Checking the connection…')
  else if (facts.stable.ok < facts.stable.tried || facts.stable.tried < STABLE_READS_NEEDED) {
    add('connection', 'stop', 'The iPod keeps dropping off. Plug it straight into the Mac and check again.')
  } else add('connection', 'ok', 'Connection is steady.')

  // Write test
  if (!facts.writeTest) add('write-test', 'unknown', 'Testing the iPod’s card…')
  else if (!facts.writeTest.ok) add('write-test', 'stop', 'The iPod’s card didn’t keep a test file. Replace the card first.')
  else add('write-test', 'ok', 'Card works.')

  // What's on it now
  const songsOn = facts.catalog.songs ?? 0
  const filesOn = facts.musicFiles ?? 0
  if (facts.catalog.present && !facts.catalog.readable) add('contents', 'warn', 'The iPod’s songs can’t be read. The first sync replaces them.')
  else if (songsOn > 0 || filesOn > 0) add('contents', 'warn', `The iPod already has ${count(Math.max(songsOn, filesOn), 'song')} on it. The first sync replaces them with the list. You’ll be asked to confirm.`)
  else add('contents', 'ok', 'The iPod is empty.')

  // The list fits
  if (target?.kind === 'list') {
    if (target.songs === 0) add('fits', 'warn', `${target.listName} has no songs yet.`)
    else if (target.bytes === null || facts.totalBytes === null) add('fits', 'unknown', `Couldn’t tell if ${count(target.songs, 'song')} fit.`)
    else if (target.bytes + CARD_HEADROOM_BYTES > facts.totalBytes) add('fits', 'stop', `${target.listName} needs ${gb(target.bytes)}; this iPod holds ${gb(facts.totalBytes)}.`)
    else add('fits', 'ok', `${count(target.songs, 'song')} fit.`)
  }

  // Things no iPod of these years reports over USB
  // Battery and disk health can't be read over USB on these iPods: nothing to say or do.
  return out
}

/** The picture homemini has for the list against the iPod actually plugged in. */
export function coverMismatch(target: OnboardingTarget | null, facts: IpodDeviceFacts): { line: string; model: IpodModel } | null {
  if (target?.kind !== 'list') return null
  const real = coverModelFor(detectHardware(facts.sysInfo, facts.usb))
  if (!real || target.model === real) return null
  const had = target.model && target.model !== 'default' ? `drawn as ${target.model === '3g' ? 'a 3rd-generation iPod' : target.model === 'mini' ? 'an iPod mini' : 'an iPod Classic'}` : 'not drawn as any iPod yet'
  return { model: real, line: 'Change the picture to match this iPod' }
}

// ── The iPod's own name ──────────────────────────────────────────────────────

/**
 * A short name for the iPod itself, in punkPod's pattern (Jake, 2026-11-14:
 * "figure out a cool looking name"). It is what the drive and the iPod's About
 * screen say; the list keeps the name Jake gave it. A suggestion only: he can
 * type another. null = nothing to suggest (he names it).
 */
export function suggestedIpodName(listName: string): string | null {
  const n = listName.toLowerCase()
  const pick = /sle[ae]ze/.test(n) ? 'sleezePod'
    : /bandcamp/.test(n) ? 'campPod'
      : /y2k|2000/.test(n) ? 'y2kPod'
        : /punk/.test(n) ? 'punkPod'
          : (/\b(?:19)?([2-9]0)[’']?s\b/.exec(n)?.[1] ?? null)
  if (pick && /^\d0$/.test(pick)) return `${pick}sPod`
  if (pick) return pick
  return checkIpodName(listName).ok ? listName.replace(/\s+/g, ' ').trim() : null
}

// ── The Original without its ID file ─────────────────────────────────────────

/**
 * An unmarked iPod that is really the Original (its ID file was lost: a restore, a
 * card repair). It must never be offered as a new iPod. Evidence, any one:
 *   • its serial is the one recorded for the Original;
 *   • at least half of the songs in its database (and at least 20) are songs the
 *     Original's last sync put on;
 *   • its database carries the Original's name AND the drive is the recorded size.
 * Returns the reason in plain words, or null.
 */
export function looksLikeOriginal(input: {
  marker: IpodDeviceMarker | null
  /** The Original as this Mac knows it; null = no Original registered here. */
  original: { name: string; serial: string | null; capacityBytes: number | null } | null
  serial: string | null
  totalBytes: number | null
  catalogName: string | null
  /** Colon paths in the card's database / in the Original's last sync. */
  cardPaths: readonly string[]
  lastSyncPaths: readonly string[]
}): string | null {
  if (input.marker || !input.original) return null
  const o = input.original
  if (o.serial && input.serial && o.serial === input.serial) return `it has ${o.name}’s serial number`
  const norm = (p: string) => p.trim().toLowerCase()
  const last = new Set(input.lastSyncPaths.filter(Boolean).map(norm))
  const card = input.cardPaths.filter(Boolean).map(norm)
  if (last.size && card.length) {
    let shared = 0
    for (const p of card) if (last.has(p)) shared++
    if (shared >= 20 && shared >= 0.5 * Math.min(card.length, last.size)) return `${shared.toLocaleString('en-US')} of the songs on it are songs ${o.name}’s last sync put there`
  }
  const sameSize = !!o.capacityBytes && !!input.totalBytes && Math.abs(o.capacityBytes - input.totalBytes) <= o.capacityBytes * 0.02
  if (sameSize && input.catalogName && input.catalogName.trim().toLowerCase() === o.name.trim().toLowerCase()) return `it calls itself ${o.name} and its drive is ${o.name}’s size`
  return null
}

// ── The typed confirmation ───────────────────────────────────────────────────

/** What Jake must type, exactly, before anything is replaced. It names what will be REPLACED. */
export function confirmationPhrase(replaced: string): string {
  return `replace ${replaced.replace(/\s+/g, ' ').trim()}`
}

/** The name of what is on the iPod now: its JakeTunes name, else the name its own database gives it, else the drive's. */
export function replacedLabel(facts: IpodDeviceFacts): string {
  const name = facts.marker?.name || facts.catalog.name?.trim() || facts.volumeLabel?.trim()
  return name ? name.slice(0, 40) : 'this iPod'
}

/** What is on the iPod now, in the lines the confirmation shows. Empty when nothing is. */
export function whatIsOnIt(facts: IpodDeviceFacts): string[] {
  const songs = Math.max(facts.catalog.songs ?? 0, facts.musicFiles ?? 0)
  const out: string[] = []
  if (facts.marker) out.push(`It’s ${facts.marker.name}.`)
  else if (facts.catalog.name?.trim()) out.push(`It’s called “${facts.catalog.name.trim()}”.`)
  if (songs > 0) out.push(`${count(songs, 'song')} on it.`)
  if (facts.catalog.artists?.length) out.push(`Mostly: ${facts.catalog.artists.slice(0, 5).join(', ')}.`)
  if (facts.catalog.present && !facts.catalog.readable) out.push('Its songs can’t be read.')
  return out
}
export function confirmationMatches(replaced: string, typed: unknown): boolean {
  return typeof typed === 'string' && typed.replace(/\s+/g, ' ').trim() === confirmationPhrase(replaced)
}

// ── The steps ────────────────────────────────────────────────────────────────

export interface OnboardingProgress {
  /** The first sync's sealed result; null = no sealed sync yet. */
  firstSync: { songs: number; at: string } | null
  /** The list's size now, for the About number. */
  listSongs: number | null
  /** Per-iPod playlists (the defaults and On-The-Go): written by the sync, not built yet, or unknown. */
  playlists: 'on-the-ipod' | 'not-built-yet' | 'unknown'
  /** The nightly BPM and key check for this list (homemini). */
  bpm: { checked: number; total: number } | null
  /**
   * The five-song test (common/ipod-listen-test.ts), for an iPod whose songs are converted:
   * 'before' the next Sync puts the test songs on; 'listen' they're on, waiting for Jake's ears;
   * 'off' Jake said they sounded wrong; 'clean' he said they sound right and the rest can go on.
   * Absent or null = no test (and a sealed test sync is never counted as the first sync).
   */
  listen?: { kind: 'before' | 'listen' | 'off' | 'clean'; songs: number; format: string } | null
}

export type OnboardingStep =
  /** Nothing to do, or nothing JakeTunes will do. `changed` is always false: a refusal never writes. */
  | { step: 'refused'; why: OnboardingRefusal; line: string }
  | { step: 'choose-list'; line: string; suggestListId: string | null }
  | { step: 'name'; line: string; suggestion: string | null }
  | { step: 'checks'; checks: OnboardingCheck[]; blocked: boolean; line: string }
  | { step: 'confirm'; phrase: string; why: string[]; onIt: string[] }
  | { step: 'prepare'; actions: string[]; name: string }
  | { step: 'first-sync'; line: string; estimate: string | null }
  /** The test songs are on the iPod: Jake listens, then says how they sound. `off`: he said wrong. */
  | { step: 'listen'; line: string; off: boolean }
  | { step: 'done'; lines: string[] }

export type OnboardingRefusal =
  | 'not-the-hub' | 'no-ipod' | 'two-ipods' | 'sync-running' | 'the-original' | 'looks-like-the-original' | 'cannot-identify'

export interface OnboardingInput {
  facts: IpodDeviceFacts | null
  target: OnboardingTarget | null
  /** The iPod's own name (11 characters at most: it is also the drive's name). */
  name: string | null
  /** What Jake typed into the confirmation box. */
  typed: string | null
  records: readonly IpodOnboardingRecord[]
  progress: OnboardingProgress
}


/** Is there enough here to call this device an iPod at all? An unidentifiable drive is never written to. */
export function isIdentifiable(f: IpodDeviceFacts): boolean {
  if (f.marker) return true
  const hw = detectHardware(f.sysInfo, f.usb)
  return hw !== 'unknown' || f.catalog.present || f.firmwareFiles || f.rockbox
}

/** A wiped iPod coming back: no ID file, but the same body or card as a record. */
export function recordForWipedIpod(facts: IpodDeviceFacts, records: readonly IpodOnboardingRecord[]): IpodOnboardingRecord | null {
  if (facts.marker) return null
  const hits = records.filter((r) => !r.released && serialOnRecord(facts, r))
  // Two records claiming one iPod is no answer.
  return hits.length === 1 ? hits[0] : null
}

function destructiveReasons(facts: IpodDeviceFacts, target: OnboardingTarget, records: readonly IpodOnboardingRecord[]): string[] {
  const why: string[] = []
  const on = Math.max(facts.catalog.songs ?? 0, facts.musicFiles ?? 0)
  if (on > 0) why.push(`The ${count(on, 'song')} on it will be replaced.`)
  if (facts.catalog.present && !facts.catalog.readable && on === 0) why.push('What’s on it will be replaced.')
  if (facts.marker && !facts.marker.primary) {
    const to = target.kind === 'list' ? target.listName : 'a new list'
    why.push(`It stops being ${facts.marker.name} and becomes ${to}.`)
  }
  if (target.kind === 'list') {
    const held = records.find((r) => r.listId === target.listId && !r.released)
    if (held && !serialOnRecord(facts, held)) why.push(`${held.name} stops being ${target.listName}.`)
  }
  return why
}

/**
 * About how long the first sync takes: converting as well as copying, by the same rules as the
 * activity bar's time left (Brief 269; it used to count the copy only). A range, not a promise.
 */
export function firstSyncEstimate(songs: number, bytes: number | null, convertSec: number | null = 0, codec: SyncCodec = 'alac'): string | null {
  if (!songs || bytes === null || bytes <= 0) return null
  return firstSyncWords({ codec, songs, bytes, convertSec: convertSec ?? 0 })
}

export function bpmLine(listName: string, bpm: OnboardingProgress['bpm']): string {
  if (!bpm || bpm.total === 0) return ''
  if (bpm.checked >= bpm.total) return ''
  return `The BPM playlists for ${listName} fill in overnight.`
}

/**
 * The whole protocol: facts in, the next step out. Called again after every
 * step with fresh facts, so nothing is remembered that the device could have
 * changed underneath (a replug, a different iPod in the same port).
 */
export function onboardingStep(input: OnboardingInput): OnboardingStep {
  const { facts, target, records, progress } = input
  const refuse = (why: OnboardingRefusal, line: string): OnboardingStep => ({ step: 'refused', why, line })

  if (facts?.role === 'replica') return refuse('not-the-hub', 'Sync iPods on the MacBook.')
  if (!facts) return refuse('no-ipod', 'Plug in the iPod.')
  if (facts.otherIpods > 0) return refuse('two-ipods', 'Two iPods are plugged in. Unplug one.')
  if (facts.syncInFlight) return refuse('sync-running', 'Wait for the sync to finish.')
  if (facts.marker?.primary) return refuse('the-original', `This is ${facts.marker.name}, your Original.`)
  if (facts.originalEvidence) return refuse('looks-like-the-original', 'This looks like your Original.')
  if (!isIdentifiable(facts)) return refuse('cannot-identify', 'This doesn’t look like an iPod. If it is, let it start up, then plug it in again.')

  const wiped = recordForWipedIpod(facts, records)

  // Already carrying a list, and not being moved to another one: only the tail of the protocol is left.
  if (facts.marker && (!target || (target.kind === 'list' && target.listId === facts.marker.id))) {
    const name = facts.marker.name
    const listen = progress.listen ?? null
    if (listen?.kind === 'listen') {
      const these = listen.songs === 1 ? 'The test song' : `The ${listen.songs} test songs`
      return { step: 'listen', off: false, line: `${these} (${listen.format}) are on ${name}. Eject it and play ${listen.songs === 1 ? 'it' : 'all of them'} start to finish. How do they sound?` }
    }
    if (listen?.kind === 'off') {
      return { step: 'listen', off: true, line: `You said the test songs on ${name} didn’t sound right. Nothing more goes on it until that’s fixed.` }
    }
    if (!progress.firstSync) {
      const bytes = target?.kind === 'list' ? target.bytes : null
      const songs = target?.kind === 'list' ? target.songs : progress.listSongs ?? 0
      const estimate = (): string | null => firstSyncEstimate(songs, bytes,
        target?.kind === 'list' ? target.convertSec ?? 0 : 0, target?.kind === 'list' ? target.codec : undefined)
      if (listen?.kind === 'before') {
        return { step: 'first-sync', line: `${name} is set up. Press Sync ${name}: ${listen.songs} test songs go on first, so you can hear the ${listen.format} files before the rest.`, estimate: null }
      }
      if (listen?.kind === 'clean') {
        return { step: 'first-sync', line: `The test songs sound right. Press Sync ${name} to put the rest on.`, estimate: estimate() }
      }
      return { step: 'first-sync', line: `${name} is set up. Press Sync ${name}.`, estimate: estimate() }
    }
    // Synced once: set up. Nothing to confirm (Jake, 2026-12-09: the "Looks right" strip came back on
    // every plug-in). The card check still runs by itself and speaks only when it fails.
    return {
      step: 'done',
      lines: [`${name} is set up.`, bpmLine(name, progress.bpm)].filter((l) => l !== ''),
    }
  }

  if (!target) {
    return {
      step: 'choose-list',
      suggestListId: wiped?.listId ?? null,
      line: wiped
        ? `This looks like ${wiped.name}, erased. Set it up as ${wiped.name} again?`
        : 'Which iPod is this?',
    }
  }

  // The iPod's own name: it is the drive's name too, so 11 characters at most.
  const suggested = target.kind === 'list' ? suggestedIpodName(target.listName) : null
  const nameCheck = checkIpodName(input.name ?? suggested)
  if (!nameCheck.ok) {
    return {
      step: 'name',
      suggestion: suggested,
      line: input.name
        ? nameCheck.error
        : target.kind === 'list'
          ? `Name the iPod (up to ${FAT_LABEL_MAX} letters).`
          : `Name the iPod (up to ${FAT_LABEL_MAX} letters).`,
    }
  }

  // What ties this iPod to JakeTunes: an ID file that names one of this Mac's set-up records,
  // or its body's serial on a record. An ID file this Mac has no record of ties it to nothing.
  const ownRecord = facts.marker ? records.find((rec) => rec.listId === facts.marker!.id && !rec.released) ?? null : wiped
  const checks = onboardingChecks(facts, target, { tied: !!ownRecord, recorded: ownRecord?.hardware ?? null, provenBySync: syncedBeforeByRecord(facts, ownRecord) })
  const stops = checks.filter((c) => c.status === 'stop')
  const notRun = checks.some((c) => (c.id === 'connection' || c.id === 'write-test') && c.status === 'unknown')
  if (stops.length || notRun) {
    return {
      step: 'checks',
      checks,
      blocked: stops.length > 0,
      line: stops.length
        ? (stops.length === 1 ? 'Fix this first:' : `Fix these ${stops.length} first:`)
        : 'Checking the iPod…',
    }
  }

  const why = destructiveReasons(facts, target, records)
  if (why.length) {
    // The phrase names what is being replaced: what is on this iPod now, or, when this iPod is
    // empty, the other iPod that loses the list.
    const held = target.kind === 'list' ? records.find((r) => r.listId === target.listId && !r.released) : undefined
    const hasContents = Math.max(facts.catalog.songs ?? 0, facts.musicFiles ?? 0) > 0 || !!facts.marker || (facts.catalog.present && !facts.catalog.readable)
    const replaced = hasContents || !held ? replacedLabel(facts) : held.name
    if (!confirmationMatches(replaced, input.typed)) return { step: 'confirm', phrase: confirmationPhrase(replaced), why, onIt: whatIsOnIt(facts) }
  }

  return {
    step: 'prepare',
    name: nameCheck.name,
    actions: [
      `Name it ${nameCheck.name}.`,
      target.kind === 'list' ? `Put the songs from ${target.listName} on it at its first sync.` : 'Make it ready for its first sync.',
    ],
  }
}

// ── Every later plug-in ──────────────────────────────────────────────────────

export interface HealthInput {
  facts: IpodDeviceFacts
  record: IpodOnboardingRecord | null
  /** homemini's list for this iPod; null = no answer. */
  list: { name: string; songs: number } | null
  /** The last sync as this Mac recorded it. */
  lastSync: { sealed: boolean; songs: number } | null
}
export interface HealthReport { verdict: 'ok' | 'warn' | 'stop'; checks: OnboardingCheck[] }

/**
 * The iPod's body or card is not the one on record. The Original is held to its body only, and
 * only once the Mac has noted that body's USB serial on its record: a copy of its card in
 * another iPod carries its ID file too, and must not be taken for it. Its card size is never
 * held against it (its record was made from whatever card it had when records began).
 */
export function identityChange(
  facts: IpodDeviceFacts,
  record: IpodOnboardingRecord | null,
): { kind: 'body' | 'card'; was: { serial: string | null; bytes: number | null }; now: { serial: string | null; bytes: number | null } } | null {
  if (!record || !facts.marker) return null
  const ser = deviceSerial(facts)
  const out = { was: { serial: record.serial, bytes: record.capacityBytes }, now: { serial: ser?.serial ?? null, bytes: facts.totalBytes } }
  const had = recordSerials(record).usb
  const has = deviceSerials(facts).usb
  if (had && has && had !== has) return { kind: 'body', ...out }
  if (facts.marker.primary) return null
  if (record.capacityBytes && facts.totalBytes && Math.abs(record.capacityBytes - facts.totalBytes) > record.capacityBytes * 0.02) return { kind: 'card', ...out }
  return null
}

/** What Jake types to say "this is the same iPod, with a new card or body". It names the iPod. */
export function sameIpodPhrase(name: string): string {
  return `this is ${name.replace(/\s+/g, ' ').trim()}`
}

/**
 * The explicit way forward from a body or card mismatch (a bigger card cloned
 * into punkPod): the old and new identity side by side, and the words to type.
 * null = nothing changed. Never automatic.
 */
export function sameIpodOffer(facts: IpodDeviceFacts, record: IpodOnboardingRecord | null): { phrase: string; lines: string[] } | null {
  const c = identityChange(facts, record)
  if (!c || !facts.marker) return null
  return {
    phrase: sameIpodPhrase(facts.marker.name),
    lines: [
      `Is this still ${facts.marker.name}, with a new ${c.kind === 'body' ? 'body' : 'card'}?`,
    ],
  }
}

/** The record after Jake confirmed "same iPod, new card or body". */
export function rebindRecord(record: IpodOnboardingRecord, facts: IpodDeviceFacts, now: string): IpodOnboardingRecord {
  const ser = deviceSerial(facts)
  return {
    ...record,
    serial: ser?.serial ?? null,
    serialSource: ser?.source ?? null,
    usbSerial: deviceSerials(facts).usb,
    usbProductId: ipodUsb(facts.usb)?.productId ?? null,
    volumeId: deviceSerials(facts).usb ? volumeIdOf(facts.driveId) : null,
    capacityBytes: facts.totalBytes,
    history: [...record.history, { at: now, event: 'new-card-or-body' as const, note: `was serial ${record.serial ?? '?'}, ${record.capacityBytes ?? '?'} bytes` }].slice(-50),
  }
}

/** The floor of free space under which a sync is not started. */
export const HEALTH_MIN_FREE_BYTES = 200 * 1024 * 1024

/**
 * The short check on every plug-in of an iPod that has been set up: is it the
 * iPod it says it is, can its song database be read, is there room, and did the
 * last sync finish. `stop` = don't sync until it's looked at.
 */
export function ipodHealthCheck(input: HealthInput): HealthReport {
  const { facts, record, list, lastSync } = input
  const checks: OnboardingCheck[] = []
  const add = (id: string, status: CheckStatus, line: string) => checks.push({ id, status, line })
  const name = facts.marker?.name ?? 'This iPod'

  // Identity
  const ser = deviceSerial(facts)
  if (!facts.marker) add('identity', 'stop', 'Set up this iPod to sync it.')
  else if (facts.marker.primary) {
    // Its own ID file is on a copy of its card too: the body on record decides.
    if (identityChange(facts, record)?.kind === 'body') add('identity', 'stop', `The card for ${name} is in a different iPod. Confirm below if that’s right.`)
    else add('identity', 'ok', `${name}, your Original.`)
  }
  else if (!record) add('identity', 'warn', `${name} is new on this Mac.`)
  else {
    const changed = identityChange(facts, record)
    if (changed?.kind === 'body') add('identity', 'stop', `The card for ${name} is in a different iPod. Confirm below if that’s right.`)
    else if (changed?.kind === 'card') add('identity', 'stop', `${name} has a different card now. Confirm below if that’s right.`)
    else add('identity', 'ok', `${name}. ${onboardedLine(record)}.`)
  }

  // Format
  if (facts.fs !== null && facts.fs !== 'fat32' && facts.fs !== 'hfs') add('format', 'stop', `${name} needs erasing. Restore it in Finder, then set it up again.`)

  // Database
  if (!facts.catalog.present) add('database', 'warn', lastSync ? `${name} was erased. The next sync puts everything back.` : `${name} has no songs yet.`)
  // Not a stop: a sync is what rewrites a broken database, and nothing else can (2026-11-14).
  else if (!facts.catalog.readable) add('database', 'warn', `${name}’s songs can’t be read. Sync to fix it.`)
  else if (lastSync?.sealed && facts.catalog.songs !== lastSync.songs) add('database', 'warn', `${name} has ${count(facts.catalog.songs ?? 0, 'song')}, not ${lastSync.songs.toLocaleString('en-US')}. The next sync fixes it.`)
  else add('database', 'ok', `${count(facts.catalog.songs ?? 0, 'song')}.`)

  // Room
  if (facts.freeBytes === null) add('space', 'unknown', 'Couldn’t read free space.')
  else if (facts.freeBytes < HEALTH_MIN_FREE_BYTES) add('space', 'warn', `Only ${gb(facts.freeBytes)} free.`)
  else add('space', 'ok', `${gb(facts.freeBytes)} free.`)

  // Last sync
  if (!lastSync) add('last-sync', 'warn', 'Not synced yet.')
  else if (!lastSync.sealed) add('last-sync', 'warn', 'The last sync didn’t finish. Sync again.')
  else if (list && list.songs !== lastSync.songs) add('last-sync', 'ok', 'New songs are ready to sync.')
  else add('last-sync', 'ok', 'Up to date.')

  if (facts.rockbox) add('firmware', 'warn', `${name} has Rockbox on it.`)

  const verdict = checks.some((c) => c.status === 'stop') ? 'stop' : checks.some((c) => c.status === 'warn') ? 'warn' : 'ok'
  return { verdict, checks }
}

// ── One gate for every handler that writes ───────────────────────────────────

export type OnboardingAction = 'test' | 'prepare' | 'listened'

/**
 * May this handler act now? Asked with the step the rules give for the device
 * as it is at this moment — the same step the strip shows. The test file is
 * only written when the checks are what's left and none of them stops; set-up
 * only when the step is 'prepare'. null = go ahead.
 */
export function onboardingActionRefusal(action: OnboardingAction, step: OnboardingStep): string | null {
  if (step.step === 'refused') return step.line
  if (action === 'test') {
    if (step.step === 'checks' && !step.blocked) return null
    if (step.step === 'checks') return 'Fix the problems above first.'
    return 'This iPod isn’t being set up.'
  }
  if (action === 'prepare') {
    if (step.step === 'prepare') return null
    if (step.step === 'checks') return step.blocked ? 'Fix the problems above first.' : 'Wait for the checks to finish.'
    if (step.step === 'name') return step.line
    if (step.step === 'confirm') return `Type “${step.phrase}” to go on.`
    return 'This iPod isn’t ready to set up.'
  }
  return step.step === 'listen' ? null : 'There’s no test on this iPod to answer.'
}

/** The health check's reason for refusing a sync, or null. A "stop" stops the sync. */
export function healthSyncRefusal(report: HealthReport): string | null {
  const stop = report.checks.find((c) => c.status === 'stop')
  return stop ? stop.line : null
}

/**
 * A health check that couldn't see what it checks is not a pass. null = it saw enough.
 * The format and the size must be readable; and when the iPod is on record by its USB
 * serial, the USB serial must be readable now, or its drive must answer for it
 * (`knownByItsDrive`; the Original has no such hold on it).
 */
export function healthBlindRefusal(facts: IpodDeviceFacts, record: IpodOnboardingRecord | null): string | null {
  const name = facts.marker?.name ?? 'the iPod'
  const blind = facts.fs === null ? 'how the drive is formatted'
    : facts.totalBytes === null ? 'the drive’s size'
      : record?.serialSource === 'usb' && !facts.marker?.primary && !facts.usb?.serial && !knownByItsDrive(facts, record) ? 'which iPod body this is'
        : null
  if (blind) console.warn(`[ipod-health] couldn’t read ${blind} for ${name}`)
  return blind ? 'Unplug the iPod, plug it back in, and sync again.' : null
}

// ── The write guard ──────────────────────────────────────────────────────────

/**
 * Asked with the ID file as it is on the card RIGHT NOW, immediately before
 * every write set-up makes. null = go ahead. The Original is never written
 * during a set-up, and a card whose ID changed since the checks is a different
 * card.
 */
export function onboardingWriteRefusal(input: {
  markerNow: IpodDeviceMarker | null
  /** The ID file the checks saw (null = none). */
  markerAtChecks: IpodDeviceMarker | null
  otherIpods: number
  syncInFlight: boolean
  /** Is the drive at this path still the drive the checks ran on (its system identity)? */
  sameDrive: boolean
}): string | null {
  if (!input.sameDrive) return 'The iPod changed. Start again.'
  if (input.markerNow?.primary) return `This is ${input.markerNow.name}, your Original.`
  if (input.otherIpods > 0) return 'Two iPods are plugged in. Unplug one.'
  if (input.syncInFlight) return 'Wait for the sync to finish.'
  if ((input.markerNow?.id ?? null) !== (input.markerAtChecks?.id ?? null)) return 'The iPod changed. Start again.'
  return null
}

// ── The full card test (a plan; main/ipod-onboarding.ts runs it) ─────────────

/** FAT32 can't hold a file of 4 GB; test files stay well under. */
export const CARD_TEST_FILE_BYTES = 1024 * 1024 * 1024

/**
 * A card that claims more than it holds wraps around: what is written past its
 * real size lands on top of what was written first. So the test fills the FREE
 * space with files whose contents can be worked out again from their number,
 * and only reads them back once ALL are written. It never touches a file that
 * was already there, and removes its own afterwards.
 */
export function cardTestPlan(freeBytes: number, opts: { quick?: boolean; fileBytes?: number } = {}): { files: number; fileBytes: number; totalBytes: number; line: string } | null {
  const usable = opts.quick ? Math.min(QUICK_TEST_BYTES, freeBytes - CARD_HEADROOM_BYTES) : freeBytes - CARD_HEADROOM_BYTES
  if (!Number.isFinite(usable) || usable < 1024 * 1024) return null
  const fileBytes = Math.min(opts.fileBytes && opts.fileBytes > 0 ? Math.min(opts.fileBytes, CARD_TEST_FILE_BYTES) : CARD_TEST_FILE_BYTES, usable)
  const files = Math.floor(usable / fileBytes)
  const totalBytes = files * fileBytes
  const hours = (totalBytes / (8 * 1e6) / 3600) * 2
  return {
    files,
    fileBytes,
    totalBytes,
    line: opts.quick
      ? `Writes ${Math.round(totalBytes / 1048576)} MB, reads it back, removes it.`
      : `Fills the ${gb(totalBytes)} of free space with test files, reads every one back, then removes them: about ${Math.max(1, Math.round(hours))} hours. Songs already on the iPod are not touched.`,
  }
}

// ── What the set-up strip is told (main/ipc/ipod-onboarding-ipc.ts 'ipod-setup:look') ──

export interface IpodSetupTargetRow {
  listId: string
  listName: string
  songs: number
  model: IpodModel | null
  color: string | null
  /** An iPod already carries this list. */
  hasIpod: boolean
}

export type IpodSetupLook =
  | {
      ok: true
      /** Body or card changed: the old and new identity and the words that confirm "same iPod". */
      sameIpod?: { phrase: string; lines: string[] } | null
      mounted: boolean
      step: OnboardingStep
      targets: IpodSetupTargetRow[]
      cover: { line: string; model: IpodModel } | null
      health: HealthReport | null
      record: IpodOnboardingRecord | null
    }
  | { ok: false; error: string }
