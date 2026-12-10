/**
 * Two rules for an iPod whose song list is signed (Brief 270 D, slice 4; Jake, 2026-12-10):
 *
 *   1. Full Sync is kept from a kind whose row says so (the Classic): Full Sync converts a song
 *      while it copies it, so it cannot size the copy before it has started writing.
 *   2. A file whose size is not known is never read as a small file.
 *
 * The rules on their own, with made-up values. Inside a sync, on simulated iPods:
 * ipod-sync-song-list-preflight.test.ts. No real iPod is involved.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './temp-dirs.ts'
import { IPOD_CAPABILITIES, IPOD_HARDWARE_KINDS, fileSizeUnknownFor, fullSyncKeptFrom, ipodCapabilities, type IpodCapabilities } from '../../common/ipod-capabilities.ts'
import { parseSysInfo, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { finishSongList, songListPreflight, songListPreflightForSync, type PreflightFile, type SongListPreflightInput } from '../ipod-song-list-finish.ts'

const GUID = '00A1B2C3D4E5F607'
const usb: IpodUsbFacts = { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: GUID }
const FACTS = { sysInfo: parseSysInfo(''), usb }
/** The Classic's row as it ships, with only the signature said to be written. */
const CLASSIC: IpodCapabilities = { ...IPOD_CAPABILITIES.classic, database: { songListSignature: { scheme: 'hash58', implemented: true } } }
const ask = (extra: Partial<SongListPreflightInput> = {}): SongListPreflightInput => ({ kind: 'classic', capabilities: CLASSIC, facts: FACTS, boundUsbSerial: GUID, fullSync: false, ...extra })
const said = (r: ReturnType<typeof songListPreflight>): [string, string] | null => (r.ok ? null : [r.why, r.error])
const FULL_SYNC_LINE = 'Full Sync isn’t ready for an iPod Classic yet. Use the Sync button instead.'
const size = (bytes: unknown, id = 7): PreflightFile => ({ id, bytes: bytes as number })

describe('Full Sync is kept from the Classic', () => {
  test('the table: the Classic, and no kind that syncs today', () => {
    assert.equal(fullSyncKeptFrom(IPOD_CAPABILITIES.classic), true)
    for (const kind of IPOD_HARDWARE_KINDS) if (kind !== 'classic') assert.equal(fullSyncKeptFrom(ipodCapabilities(kind)), false, kind)
  })
  test('Full Sync is refused with its line, and so is a sync that does not say which it is; the everyday Sync is not', () => {
    assert.deepEqual(said(songListPreflight(ask({ fullSync: true, songCount: 3, files: [size(100)] }))), ['full-sync-kept-from', FULL_SYNC_LINE])
    assert.deepEqual(said(songListPreflight(ask({ fullSync: undefined, songCount: 3, files: [size(100)] }))), ['full-sync-kept-from', FULL_SYNC_LINE])
    assert.deepEqual(songListPreflight(ask({ fullSync: false, songCount: 3, files: [size(100)] })), { ok: true })
  })
  test('it is said before the key is asked for: Full Sync with no readable key still gets this line', () => {
    assert.deepEqual(said(songListPreflight(ask({ fullSync: true, facts: { sysInfo: null, usb: null } }))), ['full-sync-kept-from', FULL_SYNC_LINE])
  })
  test('a signed kind whose row has no bar takes Full Sync', () => {
    const { fullSync: _bar, ...open } = CLASSIC
    assert.deepEqual(songListPreflight(ask({ capabilities: open, fullSync: true, songCount: 3, files: [size(100)] })), { ok: true })
  })
  test('the table as it ships: the Classic’s first line comes before this one', () => {
    assert.deepEqual(said(songListPreflight({ kind: 'classic', facts: FACTS, fullSync: true })), ['cannot-sign-yet', 'JakeTunes can’t sync an iPod Classic yet.'])
  })
  test('every kind that syncs today: Full Sync is answered ok, whatever else it is handed', () => {
    for (const kind of IPOD_HARDWARE_KINDS) {
      if (typeof ipodCapabilities(kind).database.songListSignature !== 'string') continue
      assert.deepEqual(songListPreflight({ kind, facts: { sysInfo: null, usb: null }, fullSync: true, files: [size(0), size(Number.NaN)] }), { ok: true }, kind)
    }
  })
  test('the finishing step says the same, and leaves the list as the writer made it', async () => {
    const dir = await tempDir('classic-rules-')
    const path = join(dir, 'list')
    writeFileSync(path, Buffer.from('a made-up list'))
    const before = { bytes: readFileSync(path).toString('hex'), mtimeNs: statSync(path, { bigint: true }).mtimeNs }
    const r = await finishSongList({ path, kind: 'classic', capabilities: CLASSIC, facts: FACTS, fullSync: true, sign: () => { throw new Error('the signer was started') } })
    assert.deepEqual([r.ok, !r.ok && r.why, !r.ok && r.error], [false, 'full-sync-kept-from', FULL_SYNC_LINE])
    assert.deepEqual({ bytes: readFileSync(path).toString('hex'), mtimeNs: statSync(path, { bigint: true }).mtimeNs }, before)
  })
})

describe('a file whose size is not known is not a pass', () => {
  const UNKNOWN: Array<[string, unknown]> = [['0', 0], ['a negative number', -1], ['not a number', Number.NaN], ['infinity', Number.POSITIVE_INFINITY], ['nothing', undefined], ['null', null], ['text', '1234']]
  for (const [name, bytes] of UNKNOWN) {
    test(`${name}: refused, and the line says how many`, () => {
      assert.deepEqual(said(songListPreflight(ask({ files: [size(100, 1), size(bytes, 2)] }))), ['size-unknown', 'Couldn’t read the size of 1 song, so nothing was put on this iPod.'])
    })
  }
  test('several: the count is in the line, and the ids are kept for the log only', () => {
    const r = songListPreflight(ask({ files: [size(0, 11), size(100, 12), size(Number.NaN, 13)] }))
    assert.deepEqual(said(r), ['size-unknown', 'Couldn’t read the size of 2 songs, so nothing was put on this iPod.'])
    assert.match(!r.ok ? r.detail : '', /11, 13/)
    assert.doesNotMatch(!r.ok ? r.error : '', /11|13/)
  })
  test('an unknown size is said before a size that is too big', () => {
    assert.equal(said(songListPreflight(ask({ files: [size(5e9, 1), size(0, 2)] })))?.[0], 'size-unknown')
  })
  test('a known size is still held to the limit: one byte is fine, the limit itself is not', () => {
    assert.deepEqual(songListPreflight(ask({ files: [size(1), size(3_999_999_999)] })), { ok: true })
    assert.equal(said(songListPreflight(ask({ files: [size(4e9)] })))?.[0], 'file-too-big')
  })
  test('a signed kind that holds files to no size: nothing to know, so nothing refused', () => {
    const { limits: _limits, ...noLimits } = CLASSIC
    assert.equal(fileSizeUnknownFor(noLimits, 0), false)
    assert.deepEqual(songListPreflight(ask({ capabilities: noLimits, files: [size(0)] })), { ok: true })
  })
  test('inside a sync’s own handle: sizes that come back unknown, or a list with a hole in it, stop the sync', async () => {
    const pre = songListPreflightForSync({ kind: 'classic', capabilities: CLASSIC, facts: FACTS, boundUsbSerial: GUID, fullSync: false })
    assert.equal(said(await pre({ songCount: 2, files: async () => [size(100, 1), size(0, 2)] }))?.[0], 'size-unknown')
    assert.equal(said(await pre({ songCount: 2, files: () => [size(100, 1), undefined as unknown as PreflightFile] }))?.[0], 'size-unknown')
    assert.deepEqual(await pre({ songCount: 2, files: () => [size(100, 1), size(200, 2)] }), { ok: true })
  })
})
