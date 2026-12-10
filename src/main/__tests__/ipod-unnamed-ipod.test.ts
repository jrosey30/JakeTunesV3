/**
 * An iPod nothing names is not taken for one that reads an unsigned song list (Brief 270).
 * The rule itself, and what reads the start of a song list. Every value here is made up.
 *
 * Through a real sync and through set-up: ipod-sync-refusals.test.ts and
 * ipod-onboarding-ipc.test.ts.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { tempDir } from './temp-dirs.ts'
import { IPOD_CAPABILITIES, IPOD_HARDWARE_KINDS } from '../../common/ipod-capabilities.ts'
import { UNNAMED_IPOD_LINE, UNSUPPORTED_IPOD_LINE } from '../../common/ipod-onboarding.ts'
import { readSongListHead, songListLooksSigned, songListPreflightForSync, unnamedIpodRefusal } from '../ipod-song-list-finish.ts'
import { buildBlankCatalog } from '../ipod-blank-catalog.ts'

/** A song list's header as JakeTunes writes it (244 bytes, nothing where a signature would be). */
const head = (change: (b: Buffer) => void = () => undefined): Buffer => {
  const b = Buffer.alloc(244)
  b.write('mhbd', 0, 'latin1'); b.writeUInt32LE(244, 4)
  change(b)
  return b
}
const UNSIGNED = head()
const SCHEME_SET = head((b) => b.writeUInt16LE(1, 0x30))
const SIGNATURE_SET = head((b) => { b[0x6b] = 1 })
const neverCalled = (what: string) => (): never => { throw new Error(`${what} was called`) }
const said = (r: { why: string; error: string } | null) => (r ? [r.why, r.error] : null)

describe('is the song list on the iPod a signed one?', () => {
  test('a list JakeTunes writes is not, and its own blank list is not', () => {
    assert.equal(songListLooksSigned(UNSIGNED), false)
    assert.equal(songListLooksSigned(buildBlankCatalog('Sim')), false)
  })
  test('a scheme at 0x30, or anything from 0x58 to 0x6B, says it is', () => {
    assert.equal(songListLooksSigned(SCHEME_SET), true)
    assert.equal(songListLooksSigned(SIGNATURE_SET), true)
    assert.equal(songListLooksSigned(head((b) => { b[0x58] = 0x80 })), true)
  })
  test('one byte either side of the signature is not the signature', () => {
    assert.equal(songListLooksSigned(head((b) => { b[0x57] = 1 })), false)
    assert.equal(songListLooksSigned(head((b) => { b[0x6c] = 1 })), false)
  })
  test('a header with no room for a signature is not signed, whatever follows it', () => {
    // An old 104-byte header: the next section's tag sits where a longer header keeps its signature.
    const old = Buffer.alloc(244); old.write('mhbd', 0, 'latin1'); old.writeUInt32LE(104, 4); old.write('mhsd', 0x68, 'latin1')
    assert.equal(songListLooksSigned(old), false)
  })
  test('nothing, a few bytes, or a file that is not a song list: not signed', () => {
    assert.equal(songListLooksSigned(new Uint8Array(0)), false)
    assert.equal(songListLooksSigned(SCHEME_SET.subarray(0, 0x6b)), false)
    assert.equal(songListLooksSigned(Buffer.alloc(244, 0xff)), false)
  })
  test('it reads the bytes it is handed where they are (a view into a bigger buffer)', () => {
    const big = Buffer.concat([Buffer.alloc(16, 0xff), SCHEME_SET, Buffer.alloc(16, 0xff)])
    assert.equal(songListLooksSigned(new Uint8Array(big.buffer, big.byteOffset + 16, 244)), true)
  })
})

describe('reading the start of a song list', () => {
  test('no file, or no folder for it: null', async () => {
    const dir = await tempDir('jt-list-head-')
    assert.equal(await readSongListHead(join(dir, 'iTunesDB')), null)
    assert.equal(await readSongListHead(join(dir, 'iTunes', 'iTunesDB')), null)
    await writeFile(join(dir, 'file'), 'x')
    assert.equal(await readSongListHead(join(dir, 'file', 'iTunesDB')), null, 'a file where its folder should be')
  })
  test('something is there and can’t be read: thrown, never "no list"', async () => {
    const dir = await tempDir('jt-list-head-')
    await assert.rejects(readSongListHead(dir), 'a folder where the file should be')
  })
  test('the first 0x6C bytes, and the file is left exactly as it was', async () => {
    const dir = await tempDir('jt-list-head-')
    const path = join(dir, 'iTunesDB')
    await writeFile(path, Buffer.concat([SCHEME_SET, Buffer.alloc(5000, 7)]))
    const before = await stat(path)
    const got = await readSongListHead(path)
    assert.deepEqual(Buffer.from(got!), SCHEME_SET.subarray(0, 0x6c))
    const after = await stat(path)
    assert.deepEqual([after.size, after.mtimeMs, after.ino], [before.size, before.mtimeMs, before.ino])
    assert.equal((await readFile(path)).length, 244 + 5000)
  })
  test('a file shorter than that: what there is of it', async () => {
    const dir = await tempDir('jt-list-head-')
    await writeFile(join(dir, 'iTunesDB'), 'mhbd')
    assert.equal((await readSongListHead(join(dir, 'iTunesDB')))!.length, 4)
  })
})

describe('an iPod nothing names: written to only on evidence', () => {
  test('no finished sync on record: refused, and the iPod is not even read', async () => {
    assert.deepEqual(said(await unnamedIpodRefusal({ syncedBefore: false, listOnIpod: neverCalled('the read of the iPod') })), ['kind-not-known', UNNAMED_IPOD_LINE])
  })
  test('nobody says what is known of it: refused', async () => {
    assert.deepEqual(said(await unnamedIpodRefusal(undefined)), ['kind-not-known', UNNAMED_IPOD_LINE])
  })
  test('synced before, and the list on it is unsigned (or there is none): it goes on', async () => {
    assert.equal(await unnamedIpodRefusal({ syncedBefore: true, listOnIpod: async () => UNSIGNED }), null)
    assert.equal(await unnamedIpodRefusal({ syncedBefore: true, listOnIpod: async () => null }), null)
  })
  test('synced before, but the list on it can’t be read: refused, because "couldn’t read it" is not "unsigned"', async () => {
    const r = await unnamedIpodRefusal({ syncedBefore: true, listOnIpod: async () => { throw new Error('made-up failure') } })
    assert.deepEqual(said(r), ['not-checked', 'Couldn’t check the songs for this iPod, so nothing was put on it. Sync again.'])
    assert.match(r?.detail ?? '', /made-up failure/)
  })
  test('synced before, but the list on it now is a signed one: refused', async () => {
    for (const signed of [SCHEME_SET, SIGNATURE_SET]) {
      assert.deepEqual(said(await unnamedIpodRefusal({ syncedBefore: true, listOnIpod: async () => signed })), ['signed-list-on-ipod', UNSUPPORTED_IPOD_LINE])
    }
  })
})

describe('a sync’s own question (songListPreflightForSync)', () => {
  const UNNAMED_KINDS = IPOD_HARDWARE_KINDS.filter((k) => IPOD_CAPABILITIES[k].database.songListSignature === 'unknown')
  const NAMED_UNSIGNED = IPOD_HARDWARE_KINDS.filter((k) => IPOD_CAPABILITIES[k].database.songListSignature === 'none')
  const facts = { sysInfo: null, usb: null }

  test('the table: "unknown" is among the kinds asked, and every kind Jake’s iPods name is not', () => {
    assert.ok(UNNAMED_KINDS.includes('unknown'))
    for (const k of ['mini-1g', 'mini-2g', '3g', '1g'] as const) assert.ok(NAMED_UNSIGNED.includes(k), k)
  })
  for (const kind of UNNAMED_KINDS) {
    test(`${kind}: never synced → refused; synced before → goes on; a signed list on it → refused`, async () => {
      assert.deepEqual(said(await songListPreflightForSync({ kind, facts })() as never), ['kind-not-known', UNNAMED_IPOD_LINE])
      assert.deepEqual(said(await songListPreflightForSync({ kind, facts, unnamed: { syncedBefore: false, listOnIpod: neverCalled('the read') } })({ songCount: 3 }) as never), ['kind-not-known', UNNAMED_IPOD_LINE])
      assert.deepEqual(await songListPreflightForSync({ kind, facts, unnamed: { syncedBefore: true, listOnIpod: async () => UNSIGNED } })({ songCount: 3 }), { ok: true })
      assert.deepEqual(said(await songListPreflightForSync({ kind, facts, unnamed: { syncedBefore: true, listOnIpod: async () => SCHEME_SET } })({ songCount: 3 }) as never), ['signed-list-on-ipod', UNSUPPORTED_IPOD_LINE])
    })
  }
  for (const kind of NAMED_UNSIGNED) {
    test(`${kind} (a kind that is named): never asked, whatever is on record or on the iPod`, async () => {
      assert.deepEqual(await songListPreflightForSync({ kind, facts })(), { ok: true })
      assert.deepEqual(await songListPreflightForSync({ kind, facts, unnamed: { syncedBefore: false, listOnIpod: neverCalled('the read') } })({ songCount: 3 }), { ok: true })
    })
  }
})
