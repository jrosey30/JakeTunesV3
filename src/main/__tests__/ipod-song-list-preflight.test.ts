/**
 * The song-list preflight (ipod-song-list-finish.ts songListPreflight, Brief 270 D slice 3), on
 * its own: the finishing step's questions, asked before a sync touches the iPod. Every GUID,
 * id and name here is made up; nothing touches an iPod. The same preflight inside a simulated
 * sync is ipod-sync-song-list-preflight.test.ts.
 *
 * What is held:
 *   1. For every kind whose song list needs nothing (all that sync today) the answer is ok
 *      before anything it was handed is looked at, and a sync's file sizes are never asked for.
 *   2. The rule table: the signature this build can't write, the key, the bound iPod, the most
 *      songs, the biggest file. One line each, in a fixed order.
 *   3. The preflight and the finishing step give the same reason and the same line.
 *   4. Signed copies that runs which died left beside a list are removed when the step starts
 *      for a signed kind: that list's own, in its folder, and nothing else.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './temp-dirs.ts'
import { IPOD_CAPABILITIES, IPOD_HARDWARE_KINDS, ipodCapabilities, type IpodCapabilities } from '../../common/ipod-capabilities.ts'
import { parseSysInfo, type IpodDeviceFacts, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { hash58Of } from '../ipod-hash58.ts'
import {
  finishSongList, isSignedCopyOf, songListPreflight, songListPreflightForSync,
  type PreflightFile, type SongListPreflightInput, type SongListSigner,
} from '../ipod-song-list-finish.ts'

const tmp = await tempDir('song-list-preflight-')

// Made-up GUIDs.
const GUID = '00A1B2C3D4E5F607'
const OTHER_GUID = 'FEDCBA9876543210'
type Facts = Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>
const usb = (serial: string | null, vendorId: number | null = 0x05ac): IpodUsbFacts => ({ vendor: 'Apple Inc.', vendorId, productId: 0x1261, serial })
const sysInfo = (guid: string) => parseSysInfo(`ModelNumStr: MB029\nFirewireGuid: 0x${guid}\n`)
/** As the Classic on record reads: an empty SysInfo, the GUID as its USB serial. */
const BY_USB: Facts = { sysInfo: parseSysInfo(''), usb: usb(GUID) }

/** The Classic's row, saying the signature is written. No kind in the shipped table says this. */
// These tests don't say which sync is running, so this row is the Classic's with its Full Sync
// bar taken off. The bar itself: ipod-song-list-classic-rules.test.ts.
const { fullSync: _fullSyncBar, ...CLASSIC_WITHOUT_BAR } = IPOD_CAPABILITIES.classic
const SIGNING: IpodCapabilities = { ...CLASSIC_WITHOUT_BAR, database: { songListSignature: { scheme: 'hash58', implemented: true } } }
const signing = (extra: Partial<SongListPreflightInput> = {}): SongListPreflightInput => ({ kind: 'classic', capabilities: SIGNING, facts: BY_USB, ...extra })

const KEY_LINE = 'Couldn’t read this iPod’s ID number, so the new song list wasn’t put on it.'
const TWO_KEYS_LINE = 'This iPod gives two different ID numbers, so the new song list wasn’t put on it.'
const CLASSIC_LINE = 'JakeTunes can’t sync an iPod Classic yet.'
const NOT_CHECKED_LINE = 'Couldn’t check the songs for this iPod, so nothing was put on it. Sync again.'
const said = (r: ReturnType<typeof songListPreflight>): [string, string] | null => (r.ok ? null : [r.why, r.error])

/** Anything read from this fails the test: a rule that looked at it did work it must not do. */
const untouchable = <T extends object>(what: string): T => new Proxy({} as T, {
  get: (_t, k) => { throw new Error(`${what} was read (${String(k)})`) },
  has: () => { throw new Error(`${what} was looked into`) },
  ownKeys: () => { throw new Error(`${what} was listed`) },
})
const neverCalled = (what: string) => (): never => { throw new Error(`${what} was called`) }

const QUIET = IPOD_HARDWARE_KINDS.filter((hw) => typeof ipodCapabilities(hw).database.songListSignature === 'string')

describe('a kind whose song list needs nothing: the preflight is not there', () => {
  test('that is every kind but the Classic, and every kind that syncs today', () => {
    assert.deepEqual(IPOD_HARDWARE_KINDS.filter((hw) => !QUIET.includes(hw)), ['classic'])
    for (const hw of IPOD_HARDWARE_KINDS) if (ipodCapabilities(hw).support === 'supported') assert.ok(QUIET.includes(hw), hw)
  })

  for (const kind of QUIET) {
    test(`${kind}: ok, and nothing it was handed is looked at`, async () => {
      // Facts, a count and files that would each stop a signed kind, were the kind not asked first.
      assert.deepEqual(songListPreflight({ kind, facts: { sysInfo: null, usb: null }, boundUsbSerial: OTHER_GUID, songCount: 10_000_000, files: [{ id: 1, bytes: 9e12 }] }), { ok: true })
      // And they are not even read.
      assert.deepEqual(songListPreflight({
        kind, facts: untouchable<Facts>('the iPod’s facts'), songCount: Number.NaN, files: untouchable<PreflightFile[]>('the files'),
      }), { ok: true })
      // A sync's handle: the sizes are never asked for, so the sync gathers nothing.
      // A kind nothing names is asked one thing first (below): here it has synced before and its list is unsigned.
      const named = IPOD_CAPABILITIES[kind].database.songListSignature === 'none'
      const unnamed = named ? untouchable<{ syncedBefore: boolean; listOnIpod: () => Promise<Uint8Array | null> }>('what is known of an unnamed iPod') : { syncedBefore: true, listOnIpod: async () => null }
      const forSync = songListPreflightForSync({ kind, facts: untouchable<Facts>('the iPod’s facts'), boundUsbSerial: OTHER_GUID, unnamed })
      assert.deepEqual(await forSync({ songCount: 10_000_000, files: neverCalled('files') }), { ok: true })
      assert.deepEqual(await forSync(), { ok: true })
    })

    test(`${kind}: ok even with limits on its row that no sync could meet (a row is held to its limits only when its list is signed)`, () => {
      const row: IpodCapabilities = { ...IPOD_CAPABILITIES[kind], limits: { maxSongs: 0, maxFileGb: 0 } }
      assert.deepEqual(songListPreflight({ kind, capabilities: row, facts: { sysInfo: null, usb: null }, songCount: 5, files: [{ id: 1, bytes: 5 }] }), { ok: true })
    })
  }

  test('the preflight is a plain function of what it is handed: it returns its answer, not a promise', () => {
    const r = songListPreflight(signing({ songCount: 3, files: [] }))
    assert.equal(typeof (r as { then?: unknown }).then, 'undefined')
    assert.deepEqual(r, { ok: true })
  })

  test('nothing in the preflight’s rules reaches a file: they are written before the first function that does', async () => {
    const src = readFileSync(new URL('../ipod-song-list-finish.ts', import.meta.url), 'utf-8')
    const from = src.indexOf('// ── The rules.')
    const to = src.indexOf('const tagAt =')
    assert.ok(from > 0 && to > from)
    const rules = src.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(rules, /\b(readFile|readdir|access|rename|unlink|stat|spawn|open)\s*\(/)
    assert.match(rules, /export function songListPreflight\(/)
  })
})

describe('the table as it ships: a Classic is refused before anything else is asked', () => {
  test('whatever its key, its count and its files', async () => {
    for (const facts of [BY_USB, { sysInfo: null, usb: null }, untouchable<Facts>('the iPod’s facts')]) {
      const r = songListPreflight({ kind: 'classic', facts, songCount: 70_000, files: untouchable<PreflightFile[]>('the files') })
      assert.deepEqual(said(r), ['cannot-sign-yet', CLASSIC_LINE])
    }
    const forSync = songListPreflightForSync({ kind: 'classic', facts: BY_USB, boundUsbSerial: GUID })
    assert.deepEqual(said(await forSync({ songCount: 3, files: neverCalled('files') })), ['cannot-sign-yet', CLASSIC_LINE])
  })

  test('a kind that is not the Classic, were its row to ask for a signature this build can’t write: the general line', () => {
    const row: IpodCapabilities = { ...IPOD_CAPABILITIES.other, database: { songListSignature: { scheme: 'hash58', implemented: false } } }
    assert.deepEqual(said(songListPreflight({ kind: 'other', capabilities: row, facts: BY_USB })), ['cannot-sign-yet', 'JakeTunes can’t sync this kind of iPod yet.'])
  })
})

describe('with a row that says the signature is written (tests only)', () => {
  test('a readable key, the bound iPod’s own, a count and files within the limits: ok', () => {
    assert.deepEqual(songListPreflight(signing({ boundUsbSerial: GUID, songCount: 65534, files: [{ id: 1, bytes: 3_999_999_999 }, { id: 2, bytes: 1 }] })), { ok: true })
    assert.deepEqual(songListPreflight(signing()), { ok: true }, 'with no count and no files yet, only the key is asked')
  })

  describe('the key', () => {
    const CASES: Array<[string, Facts, string, string]> = [
      ['nothing states one', { sysInfo: parseSysInfo(''), usb: null }, 'no-key', KEY_LINE],
      ['no facts at all', { sysInfo: null, usb: null }, 'no-key', KEY_LINE],
      ['the USB serial is from a device that is not Apple’s', { sysInfo: null, usb: usb(GUID, 0x0781) }, 'no-key', KEY_LINE],
      ['15 hex digits', { sysInfo: null, usb: usb(GUID.slice(1)) }, 'bad-key', KEY_LINE],
      ['sixteen zeros', { sysInfo: null, usb: usb('0000000000000000') }, 'bad-key', KEY_LINE],
      ['a good USB serial and a SysInfo GUID that is not hex', { sysInfo: parseSysInfo('FirewireGuid: 0xNOTAGUID00000000\n'), usb: usb(GUID) }, 'bad-key', KEY_LINE],
      ['SysInfo and USB each state one and they differ', { sysInfo: sysInfo(OTHER_GUID), usb: usb(GUID) }, 'sources-disagree', TWO_KEYS_LINE],
    ]
    for (const [what, facts, why, line] of CASES) {
      test(`${what}: refused`, async () => {
        assert.deepEqual(said(songListPreflight(signing({ facts, songCount: 3 }))), [why, line])
        // Before the count and the files: the key's line is the one said, and the sizes are never asked for.
        assert.deepEqual(said(songListPreflight(signing({ facts, songCount: 70_000, files: untouchable<PreflightFile[]>('the files') }))), [why, line])
        assert.deepEqual(said(await songListPreflightForSync(signing({ facts }))({ songCount: 3, files: neverCalled('files') })), [why, line])
      })
    }

    test('a key that is not the bound iPod’s: refused; the same digits written another way, or a bound serial that is not such an id: ok', () => {
      assert.deepEqual(said(songListPreflight(signing({ boundUsbSerial: OTHER_GUID }))), ['sources-disagree', TWO_KEYS_LINE])
      assert.deepEqual(said(songListPreflight(signing({ facts: { sysInfo: sysInfo(GUID), usb: null }, boundUsbSerial: OTHER_GUID }))), ['sources-disagree', TWO_KEYS_LINE])
      for (const bound of [GUID, GUID.toLowerCase(), `0x${GUID}`, ` ${GUID} `, null, undefined, '', 'SIMBODY0001']) {
        assert.deepEqual(songListPreflight(signing({ boundUsbSerial: bound })), { ok: true }, String(bound))
      }
    })
  })

  describe('the most songs the iPod says it holds', () => {
    test('65,534 is let through; 65,535 is refused with the two numbers', () => {
      assert.deepEqual(songListPreflight(signing({ songCount: 65534 })), { ok: true })
      assert.deepEqual(said(songListPreflight(signing({ songCount: 65535 }))),
        ['too-many-songs', 'This iPod holds at most 65,534 songs, and this sync would put 65,535 on it.'])
      assert.deepEqual(said(songListPreflight(signing({ songCount: 70000, files: untouchable<PreflightFile[]>('the files') }))),
        ['too-many-songs', 'This iPod holds at most 65,534 songs, and this sync would put 70,000 on it.'])
    })
    test('a count that is not a number is not a pass', () => {
      assert.deepEqual(said(songListPreflight(signing({ songCount: Number.NaN }))), ['not-checked', NOT_CHECKED_LINE])
    })
    test('a row with no limit on record lets any count and any file through', () => {
      const { limits: _none, ...noLimit } = SIGNING
      assert.deepEqual(songListPreflight(signing({ capabilities: noLimit, songCount: 900_000, files: [{ id: 1, bytes: 9e12 }] })), { ok: true })
    })
  })

  describe('the biggest file the iPod says it takes', () => {
    const big = (n: number): PreflightFile[] => Array.from({ length: n }, (_x, i) => ({ id: 4100 + i, bytes: 4_000_000_000 + i }))
    test('one byte under 4 GB is let through; 4 GB exactly is refused', () => {
      assert.deepEqual(songListPreflight(signing({ songCount: 1, files: [{ id: 1, bytes: 3_999_999_999 }] })), { ok: true })
      assert.deepEqual(said(songListPreflight(signing({ songCount: 1, files: big(1) }))), ['file-too-big', '1 song is too big for this iPod, so nothing was put on it.'])
    })
    test('the line says how many, never which: the ids go to the log', () => {
      const files = [{ id: 7, bytes: 10 }, ...big(3), { id: 9, bytes: 3_999_999_999 }]
      const r = songListPreflight(signing({ songCount: 5, files }))
      assert.deepEqual(said(r), ['file-too-big', '3 songs are too big for this iPod, so nothing was put on it.'])
      assert.ok(!r.ok)
      assert.doesNotMatch(r.error, /410\d/)
      assert.equal(r.detail, '3 file(s) at or over 4 GB: ids 4100, 4101, 4102', 'only the files that are too big are named')
      const many = songListPreflight(signing({ files: big(1234) }))
      assert.equal(!many.ok && many.error, '1,234 songs are too big for this iPod, so nothing was put on it.')
      assert.ok(!many.ok && many.detail.length < 400, 'the log line stays short however many there are')
    })
    test('no files, or files not known yet: nothing is said about them', () => {
      assert.deepEqual(songListPreflight(signing({ songCount: 3, files: [] })), { ok: true })
      assert.deepEqual(songListPreflight(signing({ songCount: 3 })), { ok: true })
    })
    test('too many songs is said before a file too big', () => {
      assert.equal(said(songListPreflight(signing({ songCount: 65535, files: big(2) })))?.[0], 'too-many-songs')
    })
  })

  describe('a sync’s handle on it', () => {
    test('asks for the sizes once, only after the key and the count pass, and takes them now or later', async () => {
      let asked = 0
      const forSync = songListPreflightForSync(signing({ boundUsbSerial: GUID }))
      assert.deepEqual(await forSync({ songCount: 2, files: () => { asked++; return [{ id: 1, bytes: 5 }] } }), { ok: true })
      assert.deepEqual(await forSync({ songCount: 2, files: async () => { asked++; return [{ id: 1, bytes: 4e9 }] } }),
        { ok: false, why: 'file-too-big', error: '1 song is too big for this iPod, so nothing was put on it.', detail: '1 file(s) at or over 4 GB: ids 1' })
      assert.equal(asked, 2)
      assert.equal(said(await forSync({ songCount: 65535, files: neverCalled('files') }))?.[0], 'too-many-songs')
      assert.deepEqual(await forSync({ songCount: 2 }), { ok: true })
      assert.deepEqual(await forSync(), { ok: true })
    })
    test('sizes that can’t be worked out are a refusal, never a pass and never an exception', async () => {
      const forSync = songListPreflightForSync(signing())
      for (const files of [() => { throw new Error('made-up failure') }, async () => { throw new Error('made-up failure') }]) {
        const r = await forSync({ songCount: 2, files })
        assert.deepEqual(said(r), ['not-checked', NOT_CHECKED_LINE])
        assert.match(r.ok ? '' : r.detail, /made-up failure/)
      }
    })
  })
})

// ── The preflight and the step agree ──

/** A made-up song list laid out as the writer's are (see ipod-song-list-finish.test.ts). */
function madeUp(songs: number, body = 400, seed = 11): Buffer {
  const b = Buffer.alloc(244 + 96 + 92 + body)
  let x = seed >>> 0
  for (let i = 0; i < b.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24 }
  b.write('mhbd', 0, 'latin1'); b.writeUInt32LE(244, 4); b.writeUInt32LE(b.length, 8); b.writeUInt32LE(1, 0x14)
  b.writeUInt16LE(0, 0x30)
  b.fill(0, 0x58, 0x6c)
  b.write('mhsd', 244, 'latin1'); b.writeUInt32LE(96, 248); b.writeUInt32LE(b.length - 244, 252); b.writeUInt32LE(1, 256)
  b.write('mhlt', 340, 'latin1'); b.writeUInt32LE(92, 344); b.writeUInt32LE(songs, 348)
  return b
}
function signedCopy(db: Buffer, guid: string): Buffer {
  const out = Buffer.from(db)
  out.writeUInt16LE(1, 0x30)
  out.set(hash58Of(db, guid)!, 0x58)
  return out
}
const LIST = 'jaketunes-itunesdb-4242'
let n = 0
function staged(bytes: Buffer, beside: Record<string, string> = {}): { dir: string; path: string } {
  const dir = join(tmp, `case-${++n}`)
  mkdirSync(dir)
  writeFileSync(join(dir, LIST), bytes)
  for (const [name, text] of Object.entries(beside)) writeFileSync(join(dir, name), text)
  return { dir, path: join(dir, LIST) }
}
const neverSign: SongListSigner = async () => { throw new Error('the signer must not be called') }
const goodSigner = (db: Buffer, guid = GUID): SongListSigner => async ({ outPath }) => { writeFileSync(outPath, signedCopy(db, guid)); return { ok: true } }

describe('the preflight and the finishing step say the same thing', () => {
  const SAME: Array<[string, Partial<SongListPreflightInput>]> = [
    ['the shipped Classic row', { capabilities: undefined }],
    ['a row asking for a signature this build can’t write, on another kind', { kind: 'other', capabilities: { ...IPOD_CAPABILITIES.other, database: { songListSignature: { scheme: 'hash58', implemented: false } } } }],
    ['no key', { facts: { sysInfo: null, usb: null } }],
    ['a malformed key', { facts: { sysInfo: null, usb: usb(`${GUID}0`) } }],
    ['two keys', { facts: { sysInfo: sysInfo(OTHER_GUID), usb: usb(GUID) } }],
    ['a key that is not the bound iPod’s', { boundUsbSerial: OTHER_GUID }],
    ['too many songs', { songCount: 65535 }],
  ]
  for (const [what, extra] of SAME) {
    test(`${what}: the same reason and the same line from both`, async () => {
      const input = signing({ songCount: 3, ...extra })
      const before = songListPreflight(input)
      const at = staged(madeUp(3))
      const atTheEnd = await finishSongList({ ...input, path: at.path, sign: neverSign })
      assert.equal(before.ok, false)
      assert.equal(atTheEnd.ok, false)
      if (before.ok || atTheEnd.ok) return
      assert.deepEqual([atTheEnd.why, atTheEnd.error, atTheEnd.detail], [before.why, before.error, before.detail])
    })
  }

  test('what the preflight lets through, the step signs (it is still the last check)', async () => {
    const input = signing({ boundUsbSerial: GUID, songCount: 3 })
    assert.deepEqual(songListPreflight(input), { ok: true })
    const db = madeUp(3)
    const at = staged(db)
    const r = await finishSongList({ ...input, path: at.path, sign: goodSigner(db) })
    assert.equal(r.ok && r.did, 'signed', JSON.stringify(r))
  })

  test('the step still refuses at signing time what a preflight could not have seen: a list naming more songs than the sync said', async () => {
    assert.deepEqual(songListPreflight(signing({ songCount: 3 })), { ok: true })
    const at = staged(madeUp(65535))
    const r = await finishSongList({ ...signing({ songCount: 3 }), path: at.path, sign: neverSign })
    assert.equal(!r.ok && r.why, 'too-many-songs')
  })
})

describe('signed copies left by runs that died do not pile up', () => {
  test('which names are a list’s own signed copies', () => {
    for (const name of [`${LIST}.signed-1`, `${LIST}.signed-99999`, `${LIST}.signed-99999.x1y2.tmp`, `${LIST}.signed-7.`]) assert.equal(isSignedCopyOf(LIST, name), true, name)
    for (const name of [
      LIST, `${LIST}.signed-`, `${LIST}.signed`, `${LIST}.signed-12x`, `${LIST}.signed-x12`, `${LIST}.signedx-12`, `${LIST}.signed-12-3`,
      `${LIST}.bak`, `${LIST}5.signed-12`, `x${LIST}.signed-12`, `jaketunes-itunesdb-424.signed-12`, `.signed-12`, `${LIST}.SIGNED-12`, '',
    ]) assert.equal(isSignedCopyOf(LIST, name), false, name)
    assert.equal(isSignedCopyOf('', '.signed-12'), false, 'a list with no name has no copies')
  })

  const LEFT: Record<string, string> = {
    [`${LIST}.signed-99999`]: 'left by another run', [`${LIST}.signed-99999.x1y2.tmp`]: 'left by its signer', [`${LIST}.signed-12`]: 'older still',
  }
  const NOT_ITS_OWN: Record<string, string> = {
    [`${LIST}.signed-`]: 'a', [`${LIST}.signed-12x`]: 'b', [`${LIST}.bak`]: 'c', 'jaketunes-itunesdb-9.signed-12': 'another list’s copy',
    [`${LIST}5.signed-12`]: 'another list’s copy too', 'notes.txt': 'd',
  }
  const others = (dir: string) => Object.fromEntries(Object.keys(NOT_ITS_OWN).map((name) => [name, readFileSync(join(dir, name), 'utf-8')]))

  test('a run that signs: the list’s old copies are gone before the signer starts, everything else beside it is as it was', async () => {
    const db = madeUp(3)
    const at = staged(db, { ...LEFT, ...NOT_ITS_OWN })
    let seenBySigner: string[] = []
    const r = await finishSongList({ ...signing(), path: at.path, sign: async (job) => { seenBySigner = readdirSync(at.dir).sort(); return goodSigner(db)(job) } })
    assert.equal(r.ok && r.did, 'signed', JSON.stringify(r))
    assert.deepEqual(seenBySigner, [LIST, ...Object.keys(NOT_ITS_OWN)].sort())
    assert.deepEqual(readdirSync(at.dir).sort(), [LIST, ...Object.keys(NOT_ITS_OWN)].sort())
    assert.deepEqual(others(at.dir), NOT_ITS_OWN)
    assert.deepEqual(readFileSync(at.path), signedCopy(db, GUID))
  })

  test('a run that refuses (no key; the shipped row): they are gone too, and the list is as the writer made it', async () => {
    for (const extra of [{ facts: { sysInfo: null, usb: null } }, { capabilities: undefined }] as Array<Partial<SongListPreflightInput>>) {
      const at = staged(madeUp(3), { ...LEFT, ...NOT_ITS_OWN })
      const before = statSync(at.path, { bigint: true })
      const r = await finishSongList({ ...signing(extra), path: at.path, sign: neverSign })
      assert.equal(r.ok, false)
      assert.deepEqual(readdirSync(at.dir).sort(), [LIST, ...Object.keys(NOT_ITS_OWN)].sort())
      assert.deepEqual(others(at.dir), NOT_ITS_OWN)
      const after = statSync(at.path, { bigint: true })
      assert.deepEqual([after.mtimeNs, after.ino, after.size], [before.mtimeNs, before.ino, before.size])
      assert.deepEqual(readFileSync(at.path), madeUp(3))
    }
  })

  test('only in the list’s own folder: the same names one folder up and one folder down stay', async () => {
    const db = madeUp(3)
    const outer = join(tmp, `outer-${++n}`)
    const dir = join(outer, 'staged')
    mkdirSync(join(dir, 'deeper'), { recursive: true })
    writeFileSync(join(dir, LIST), db)
    for (const d of [outer, dir, join(dir, 'deeper')]) writeFileSync(join(d, `${LIST}.signed-77`), 'left')
    const r = await finishSongList({ ...signing(), path: join(dir, LIST), sign: goodSigner(db) })
    assert.equal(r.ok && r.did, 'signed', JSON.stringify(r))
    assert.deepEqual(readdirSync(dir).sort(), ['deeper', LIST].sort())
    assert.deepEqual(readdirSync(outer).sort(), [`${LIST}.signed-77`, 'staged'])
    assert.deepEqual(readdirSync(join(dir, 'deeper')), [`${LIST}.signed-77`])
  })

  test('a kind whose song list needs nothing: the step is not there, so nothing beside its list is touched', async () => {
    for (const kind of QUIET) {
      const at = staged(madeUp(3), LEFT)
      const r = await finishSongList({ path: at.path, kind, facts: BY_USB, sign: neverSign })
      assert.equal(r.ok && r.did, 'nothing')
      assert.deepEqual(readdirSync(at.dir).sort(), [LIST, ...Object.keys(LEFT)].sort())
    }
  })
})
