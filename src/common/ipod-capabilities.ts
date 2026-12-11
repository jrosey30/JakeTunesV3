/**
 * What is true of each kind of iPod: the one table (Brief 270 C).
 *
 * Before this the facts were spread over set-up's rules (board names, model numbers, USB ids,
 * the support list, the cover family, the stock disk sizes, the firmware lines), the sync's
 * write pacing and comments beside the audio seeds. Each of those now reads its answer here.
 *
 * Only hardware goes in this file. What Jake chooses for one iPod (its list, name, colour,
 * drawing, cap, playlists, audio profile) stays where it was: the set-up record, homemini's
 * list document, ipod-audio-profiles.json.
 *
 * `database` says what the iPod's firmware asks of the song list. core/db_reader.py writes one
 * layout for every kind and takes no model; this table does not change what it writes. A
 * requirement with `implemented: false` is one JakeTunes cannot meet yet, and that kind is
 * never treated as proven by a past sync.
 *
 * Pure: node --test loads it.
 */
import type { IpodModel } from './ipod-covers.ts'

export type IpodHardware =
  // The 2001 iPod: monochrome, FireWire only.
  | '1g'
  | 'mini-1g' | 'mini-2g' | 'mini' | '3g' | '4g' | 'classic'
  // The colour iPods the album-cover table knows (core/ipod_artwork_models.json), 2026-11-23.
  | 'photo' | 'video' | 'nano-1g' | 'nano-2g'
  | 'other' | 'unknown'

/**
 * Which iPods JakeTunes writes to (Brief 270). One list, asked by set-up and by every sync.
 * `supported`: a kind that has synced and played on Jake's own iPod. `unverified`: a kind the
 * tables know and nobody has synced. `unsupported`: the Classic (its song list must be signed)
 * and any Apple device the tables don't know (a nano 3g and later land here).
 * `unidentified`: nothing names it.
 */
export type ModelSupport = 'supported' | 'unverified' | 'unsupported' | 'unidentified'

/** A signature the firmware checks on the song list before it shows any song. */
export interface SongListSignature {
  scheme: 'hash58'
  /** Can JakeTunes write it? While false, the kind stays refused. */
  implemented: boolean
}

export interface IpodCapabilities {
  /** As a sentence names it ("iPod mini (2nd generation)"). */
  name: string
  support: ModelSupport
  /** How the iPod says what it is. Strongest first: board name, model number, USB id, family number. */
  recognisedBy: {
    /** SysInfo BoardHwName. */
    boards: readonly RegExp[]
    /** SysInfo ModelNumStr, Apple's order number without its leading M or P (P = engraved). */
    modelNumbers: readonly RegExp[]
    /** USB product ids of the disk-mode device (Apple, vendor 0x05ac). */
    usbProductIds: readonly number[]
    /** SysInfo's family number, used only when nothing above answers. */
    sysInfoFamily?: number
  }
  /** The drawing a list wears for this kind (common/ipod-covers.ts); null = no matching drawing. */
  coverDrawing: IpodModel | null
  /**
   * The album-cover family (core/ipod_artwork_models.json `family`, which holds each family's
   * cover formats): a colour family, 'none' for no colour screen, null when this table can't say.
   */
  coverFamily: string | null
  /** The biggest disk Apple shipped in it, in GB. Anything well past that is a replacement card. */
  stockMaxGb: number | null
  /** An old hard-drive iPod: the sync takes a breather between batches of writes. */
  pacesWrites: boolean
  firmware: {
    /** The firmware every rule for this kind was measured on; another one is worth a line. */
    known?: string
    /** Apple Lossless plays from this firmware on. */
    losslessFrom?: string
  }
  database: {
    /** 'none': the firmware reads an unsigned song list. 'unknown': nothing on record. */
    songListSignature: 'none' | 'unknown' | SongListSignature
  }
  /** What the iPod itself says it can hold. Absent: nothing on record for this kind. */
  limits?: IpodLimits
  /**
   * false: only the everyday Sync may put songs on this kind, never Full Sync. Full Sync
   * converts a song while it copies it, so it cannot know the copy's size before it has
   * started writing, and this kind holds every file to a size. Absent: both, as always.
   */
  fullSync?: false
}

/** Limits an iPod states in its own report (the answer it gives when asked what it supports). */
export interface IpodLimits {
  /** The most songs its song list may name (the report's MaxTracks). */
  maxSongs: number
  /** No file may be this many GB or more (the report's MaxFileSizeInGB). */
  maxFileGb: number
}

/** The firmware Jake's two minis run and every catalog rule here was measured on. */
export const MINI_KNOWN_FIRMWARE = '1.4.1'
/** The 3rd generation plays Apple Lossless from 2.2; 2.3 is its last. */
export const THIRD_GEN_LOSSLESS_FIRMWARE = '2.2'

const NOT_RECOGNISED = { boards: [], modelNumbers: [], usbProductIds: [] } as const

// Board names: the two minis read "iPod Q22" (1st generation) and "iPod Q22B" (2nd). Q14 is the
// 3rd generation's board and Q21 the 4th's (the iPodLinux hardware tables). "iPod P68 Prod" is
// what a 2001 1st-generation iPod wrote in its SysInfo.
//
// Model numbers for the 1g and the colour iPods are from core/ipod_artwork_models.json
// (libgpod's itdb_device.c), so an iPod whose SysInfo names its model is known with no USB lookup.
//
// USB product ids: each is in the linux-usb.org usb.ids database (version 2026.06.26, vendor
// 05ac): 1201 "3G iPod", 1203 "iPod 4.Gen Grayscale 40G", 1204 "iPod [Photo]", 1205 "iPod Mini
// 1.Gen/2.Gen", 1209 "iPod Video", 120a "iPod Nano", 1260 "iPod Nano 2.Gen", 1261 "iPod
// Classic". The colour ones are also each model's USB_PRODUCT_ID in Rockbox's
// firmware/export/config/ipod{color,video,nano1g,nano2g}.h. 0x1260 was measured on a 2nd-
// generation nano whose SysInfo was empty. 0x1204 is the iPod photo and the iPod with colour
// display (one family in the cover table). One id serves both minis, hence the kind 'mini'.
//
// The song-list signature: libgpod's itdb_device.c asks for a checksum from the Classic and the
// 3rd-generation nano on, and for none before them. 'none' is written only for kinds a sync has proven; the
// rest say 'unknown' until a device proves them.
export const IPOD_CAPABILITIES: Readonly<Record<IpodHardware, IpodCapabilities>> = {
  '1g': {
    name: 'iPod (1st generation)',
    support: 'supported',
    recognisedBy: { boards: [/^ipod p68 prod$/i], modelNumbers: [/^(8513|8541)/], usbProductIds: [] },
    coverDrawing: null, // no drawing of the 2001 iPod exists
    coverFamily: 'none',
    stockMaxGb: null,
    pacesWrites: true,
    firmware: {},
    database: { songListSignature: 'none' },
  },
  'mini-1g': {
    name: 'iPod mini (1st generation)',
    support: 'supported',
    recognisedBy: { boards: [/^ipod q22$/i], modelNumbers: [/^(9160|943[4-7])/], usbProductIds: [] },
    coverDrawing: 'mini',
    coverFamily: 'none',
    stockMaxGb: 4,
    pacesWrites: true,
    firmware: { known: MINI_KNOWN_FIRMWARE },
    database: { songListSignature: 'none' },
  },
  'mini-2g': {
    name: 'iPod mini (2nd generation)',
    support: 'supported',
    recognisedBy: { boards: [/^ipod q22b$/i], modelNumbers: [/^980[0-7]/], usbProductIds: [] },
    coverDrawing: 'mini',
    coverFamily: 'none',
    stockMaxGb: 6,
    pacesWrites: true,
    firmware: { known: MINI_KNOWN_FIRMWARE },
    database: { songListSignature: 'none' },
  },
  mini: {
    name: 'iPod mini',
    support: 'supported',
    recognisedBy: { boards: [], modelNumbers: [], usbProductIds: [0x1205], sysInfoFamily: 3 },
    coverDrawing: 'mini',
    coverFamily: 'none',
    stockMaxGb: 6,
    pacesWrites: true,
    firmware: { known: MINI_KNOWN_FIRMWARE },
    database: { songListSignature: 'none' },
  },
  '3g': {
    name: 'iPod (3rd generation)',
    support: 'supported',
    recognisedBy: { boards: [/^ipod q14/i], modelNumbers: [/^(8946|8948|8976|9244|9245|9460)/], usbProductIds: [0x1201] },
    coverDrawing: '3g',
    coverFamily: 'none',
    stockMaxGb: 40,
    pacesWrites: true,
    firmware: { losslessFrom: THIRD_GEN_LOSSLESS_FIRMWARE },
    database: { songListSignature: 'none' },
  },
  '4g': {
    name: 'iPod (4th generation)',
    support: 'unverified',
    recognisedBy: { boards: [/^ipod q21/i], modelNumbers: [/^(9268|9282|9787)/], usbProductIds: [0x1203] },
    coverDrawing: null,
    coverFamily: 'none',
    stockMaxGb: 60,
    pacesWrites: true,
    firmware: {},
    database: { songListSignature: 'unknown' },
  },
  classic: {
    name: 'iPod Classic',
    support: 'unsupported',
    recognisedBy: { boards: [], modelNumbers: [/^(B029|B147|B145|B150|B562|B565|C293|C297)/i], usbProductIds: [0x1261] },
    coverDrawing: 'classic',
    // Covers since 2026-12-10: four sizes, one picture per album (core/ipod_artwork.py SPARSE_FAMILIES).
    coverFamily: 'classic',
    stockMaxGb: null,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: { scheme: 'hash58', implemented: false } },
    // Read off a late-2009 Classic on firmware 2.0.5 (2026-12-10): MaxTracks 65534,
    // MaxFileSizeInGB 4. Recorded as the device states them; how many songs it holds in
    // practice is not known.
    limits: { maxSongs: 65534, maxFileGb: 4 },
    fullSync: false,
  },
  photo: {
    name: 'iPod photo',
    support: 'unverified',
    recognisedBy: { boards: [], modelNumbers: [/^(A079|A127|9829|9585|9830|9586|S492)/i], usbProductIds: [0x1204] },
    coverDrawing: null,
    coverFamily: 'photo',
    stockMaxGb: 60,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: 'unknown' },
  },
  video: {
    name: 'iPod Video',
    support: 'supported',
    recognisedBy: { boards: [], modelNumbers: [/^(A002|A146|A003|A147|A452|A444|A446|A664|A448|A450)/i], usbProductIds: [0x1209] },
    coverDrawing: null,
    coverFamily: 'video',
    stockMaxGb: 80,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: 'none' },
  },
  'nano-1g': {
    name: 'iPod nano (1st generation)',
    support: 'unverified',
    recognisedBy: { boards: [], modelNumbers: [/^(A350|A352|A004|A099|A005|A107)/i], usbProductIds: [0x120a] },
    coverDrawing: null,
    coverFamily: 'nano-1g',
    stockMaxGb: 4,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: 'unknown' },
  },
  'nano-2g': {
    name: 'iPod nano (2nd generation)',
    support: 'supported',
    recognisedBy: { boards: [], modelNumbers: [/^(A477|A426|A428|A487|A489|A725|A726|A497)/i], usbProductIds: [0x1260] },
    coverDrawing: null,
    coverFamily: 'nano-2g',
    stockMaxGb: 8,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: 'none' },
  },
  // An Apple device the tables don't know (a 3rd-generation nano and later land here).
  other: {
    name: 'a kind of iPod JakeTunes hasn’t synced before',
    support: 'unsupported',
    recognisedBy: NOT_RECOGNISED,
    coverDrawing: null,
    coverFamily: null,
    stockMaxGb: null,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: 'unknown' },
  },
  // Nothing names it.
  unknown: {
    name: 'an unknown iPod',
    support: 'unidentified',
    recognisedBy: NOT_RECOGNISED,
    coverDrawing: null,
    coverFamily: null,
    stockMaxGb: null,
    pacesWrites: false,
    firmware: {},
    database: { songListSignature: 'unknown' },
  },
}

/** Every kind, in the table's order. */
export const IPOD_HARDWARE_KINDS = Object.keys(IPOD_CAPABILITIES) as readonly IpodHardware[]

/** A kind this build doesn't know (a record from a newer build) reads as 'unknown', never a crash. */
export const ipodCapabilities = (hw: IpodHardware): IpodCapabilities => IPOD_CAPABILITIES[hw] ?? IPOD_CAPABILITIES.unknown

const firstKind = (matches: (c: IpodCapabilities) => boolean): IpodHardware | null =>
  IPOD_HARDWARE_KINDS.find((hw) => matches(IPOD_CAPABILITIES[hw])) ?? null

/** The kind a SysInfo board name names, or null. */
export function hardwareForBoard(board: string): IpodHardware | null {
  return firstKind((c) => c.recognisedBy.boards.some((re) => re.test(board)))
}

/** The kind a model number (leading M or P already dropped) names, or null. */
export function hardwareForModelNumber(num: string): IpodHardware | null {
  return firstKind((c) => c.recognisedBy.modelNumbers.some((re) => re.test(num)))
}

/** The kind a USB product id names, or null for an id the table doesn't know. */
export function hardwareForUsb(productId: number | null | undefined): IpodHardware | null {
  return productId != null ? firstKind((c) => c.recognisedBy.usbProductIds.includes(productId)) : null
}

/** The kind SysInfo's family number names when nothing stronger answers, or null. */
export function hardwareForSysInfoFamily(family: number | null | undefined): IpodHardware | null {
  return family != null ? firstKind((c) => c.recognisedBy.sysInfoFamily === family) : null
}

/** Every colour cover family the table can answer (the test holds them to the cover table). */
export const COLOUR_COVER_FAMILIES: readonly string[] = IPOD_HARDWARE_KINDS
  .map((hw) => IPOD_CAPABILITIES[hw].coverFamily)
  .filter((f): f is string => f !== null && f !== 'none')

/**
 * Does this kind's firmware ask something of the song list that JakeTunes can't write yet?
 * Such a kind is refused whatever its record says, and no past sync counts as proof for it.
 */
export function songListRequirementUnmet(hw: IpodHardware): boolean {
  const sig = IPOD_CAPABILITIES[hw].database.songListSignature
  return typeof sig === 'object' && !sig.implemented
}

/**
 * Is this file too big for this kind of iPod to hold? False for a kind with no limit on record.
 * The report says "4 GB" and not which gigabyte, so the smaller one is used (4,000,000,000
 * bytes): a file between the two readings is refused, never sent to an iPod that might not
 * take it. Asked before a sync touches the iPod (main/ipod-song-list-finish.ts
 * songListPreflight), and only of a kind whose song list is signed.
 */
export function fileTooBigFor(caps: Pick<IpodCapabilities, 'limits'>, bytes: number): boolean {
  return caps.limits != null && bytes >= caps.limits.maxFileGb * 1e9
}

/** Is Full Sync kept from this kind of iPod? False for every kind with nothing on record. */
export function fullSyncKeptFrom(caps: Pick<IpodCapabilities, 'fullSync'>): boolean {
  return caps.fullSync === false
}

/**
 * Can nothing be said about this file's size on this kind of iPod? True when the kind holds
 * files to a size and this size is not a number of bytes above zero. An unknown size is
 * never read as a small one.
 */
export function fileSizeUnknownFor(caps: Pick<IpodCapabilities, 'limits'>, bytes: unknown): boolean {
  return caps.limits != null && !(typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0)
}

/** Is this many songs more than this kind's song list may name? False with no limit on record. */
export function tooManySongsFor(caps: Pick<IpodCapabilities, 'limits'>, songs: number): boolean {
  return caps.limits != null && songs > caps.limits.maxSongs
}

/**
 * Does a list drawn as this model stand for hard-drive iPods that pace their writes? True only
 * when every kind that wears the drawing does. The drawing is Jake's choice for the list, so it
 * is asked only when the iPod itself names no kind.
 */
export function drawingPacesWrites(drawing: IpodModel | null | undefined): boolean {
  if (!drawing) return false
  const kinds = IPOD_HARDWARE_KINDS.filter((hw) => IPOD_CAPABILITIES[hw].coverDrawing === drawing)
  return kinds.length > 0 && kinds.every((hw) => IPOD_CAPABILITIES[hw].pacesWrites)
}

/**
 * The Classic's row for the one Classic being tried on hardware (Brief 270 F,
 * main/ipod-classic-trial.ts): its song-list signature is written. Everything else is the
 * shipped row: the everyday Sync only, its limits, no covers. The shipped table is unchanged,
 * so every other Classic is still refused.
 */
export const CLASSIC_ON_TRIAL: IpodCapabilities = {
  ...IPOD_CAPABILITIES.classic,
  database: { songListSignature: { scheme: 'hash58', implemented: true } },
}
