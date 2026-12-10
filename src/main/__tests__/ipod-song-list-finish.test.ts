/**
 * The step that makes a song list fit its kind of iPod (ipod-song-list-finish.ts, Brief 270 D
 * slice 2), on its own. Every song list, GUID and name here is made up or one of the six
 * public fixtures; nothing touches an iPod. The same step inside a simulated sync is
 * ipod-sync-song-list-finish.test.ts.
 *
 * Three things are held:
 *   1. For every kind whose song list needs nothing (all that sync today), the file is not
 *      opened: same bytes, same mtime, same inode, and a path that isn't there is no error.
 *   2. With the table as it ships, a Classic is refused and nothing is written.
 *   3. With a row that says the signature is written (no kind says so yet), a list is signed
 *      through a copy, checked, and differs only in the two signed fields; every way that can
 *      fail leaves the writer's file as it was and nothing beside it.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import {
  IPOD_CAPABILITIES, IPOD_HARDWARE_KINDS, fileTooBigFor, ipodCapabilities, songListRequirementUnmet, tooManySongsFor,
  type IpodCapabilities, type IpodHardware,
} from '../../common/ipod-capabilities.ts'
import { parseSysInfo, type IpodDeviceFacts, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'
import { checkSongListSignature, hash58Of } from '../ipod-hash58.ts'
import { differsOnlyWhereSigned, finishSongList, songCountOf, type FinishSongListInput, type SongListSigner } from '../ipod-song-list-finish.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SIGNER = join(ROOT, 'core', 'ipod_hash58.py')
const PYTHON = ['python3', '/usr/bin/python3'].find((p) => spawnSync(p, ['-c', 'pass']).status === 0)
const needsPython = { skip: PYTHON ? false : 'no python3 here' }
const tmp = await tempDir('song-list-finish-')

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

/**
 * A made-up song list laid out as the writer's are: a 244-byte header, then a track section
 * whose list header states `songs`, then `body` more bytes. Every length adds up. The header's
 * other fields are filled with noise, so a field the step must keep is not zero to begin with.
 */
function madeUp(songs: number, body = 4000, seed = 11): Buffer {
  const b = Buffer.alloc(244 + 96 + 92 + body)
  let x = seed >>> 0
  for (let i = 0; i < b.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24 }
  b.write('mhbd', 0, 'latin1'); b.writeUInt32LE(244, 4); b.writeUInt32LE(b.length, 8); b.writeUInt32LE(1, 0x14)
  b.writeUInt16LE(0, 0x30) // unsigned, as the six baselines are
  b.fill(0, 0x58, 0x6c)
  b.write('mhsd', 244, 'latin1'); b.writeUInt32LE(96, 248); b.writeUInt32LE(b.length - 244, 252); b.writeUInt32LE(1, 256)
  b.write('mhlt', 340, 'latin1'); b.writeUInt32LE(92, 344); b.writeUInt32LE(songs, 348)
  return b
}
/** `db` signed for `guid`, worked out here with the checker's own arithmetic. */
function signedCopy(db: Buffer, guid: string): Buffer {
  const out = Buffer.from(db)
  out.writeUInt16LE(1, 0x30)
  out.set(hash58Of(db, guid)!, 0x58)
  return out
}

let n = 0
/** A song list alone in its own folder, so anything left beside it shows. */
async function staged(bytes: Buffer): Promise<{ dir: string; path: string }> {
  const dir = join(tmp, `case-${++n}`)
  const { mkdir } = await import('node:fs/promises')
  await mkdir(dir)
  const path = join(dir, 'jaketunes-itunesdb-4242')
  writeFileSync(path, bytes)
  return { dir, path }
}
const fingerprint = (path: string) => { const s = statSync(path, { bigint: true }); return { bytes: readFileSync(path).toString('hex'), mtimeNs: s.mtimeNs, ino: s.ino, size: s.size } }
/** The writer's file is exactly as it was, and it is alone in its folder. */
function assertUntouched(at: { dir: string; path: string }, before: ReturnType<typeof fingerprint>): void {
  assert.deepEqual(fingerprint(at.path), before, 'the song list was changed')
  assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'], 'something was left beside the song list')
}
const neverSign: SongListSigner = async () => { throw new Error('the signer must not be called') }
const realSigner = (): Partial<FinishSongListInput> => ({ python: PYTHON, signerScript: SIGNER })
const BASELINES = readdirSync(join(ROOT, 'core', 'tests', 'fixtures', 'devices'), { recursive: true }).map(String).filter((f) => /iTunesDB\.gz$/.test(f)).sort()
const baseline = (rel: string): Buffer => gunzipSync(readFileSync(join(ROOT, 'core', 'tests', 'fixtures', 'devices', rel)))

describe('a kind whose song list needs nothing: the step is not there', () => {
  const quiet = IPOD_HARDWARE_KINDS.filter((hw) => typeof ipodCapabilities(hw).database.songListSignature === 'string')

  test('that is every kind but the Classic, and every kind that syncs today', () => {
    assert.deepEqual(IPOD_HARDWARE_KINDS.filter((hw) => !quiet.includes(hw)), ['classic'])
    for (const hw of IPOD_HARDWARE_KINDS) if (ipodCapabilities(hw).support === 'supported') assert.ok(quiet.includes(hw), hw)
  })

  for (const kind of quiet) {
    test(`${kind}: same bytes, same mtime, same inode, nothing beside it, whatever else is passed`, async () => {
      const at = await staged(madeUp(3))
      const before = fingerprint(at.path)
      // Everything that could set the signing path off, were the kind not asked first.
      const r = await finishSongList({ path: at.path, kind, facts: { sysInfo: sysInfo(GUID), usb: usb(GUID) }, songCount: 10_000_000, sign: neverSign, ...realSigner() })
      assert.deepEqual(r, { ok: true, did: 'nothing', summary: r.ok ? r.summary : '' })
      assertUntouched(at, before)
    })
  }

  test('the file is not opened: a path that is not there, a folder, and a file that is not a song list are all "nothing to do"', async () => {
    const at = await staged(Buffer.from('not a song list'))
    for (const kind of quiet) {
      for (const path of [join(at.dir, 'no-such-file'), at.dir, at.path]) {
        const r = await finishSongList({ path, kind, facts: { sysInfo: null, usb: null }, sign: neverSign })
        assert.equal(r.ok && r.did, 'nothing', `${kind} ${path}`)
      }
    }
    assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'])
  })

  test('each of the six baseline song lists, as the kind its iPod is: byte-identical after the step', async () => {
    const KIND: Record<string, IpodHardware[]> = {
      original: ['mini-1g', 'mini'], punkpod: ['mini-2g', 'mini'], y2kpod: ['3g'], gen1: ['1g'],
      // The two that name no kind anywhere but over USB: with the lookup working, and without.
      indiesleaze: ['nano-2g', 'unknown'], ibandcamp: ['video', 'unknown'],
    }
    assert.equal(BASELINES.length, 6)
    for (const rel of BASELINES) {
      const kinds = KIND[rel.split('/')[0]]
      assert.ok(kinds, rel)
      for (const kind of kinds) {
        const at = await staged(baseline(rel))
        const before = fingerprint(at.path)
        const r = await finishSongList({ path: at.path, kind, facts: { sysInfo: sysInfo(GUID), usb: usb(GUID) }, sign: neverSign, ...realSigner() })
        assert.equal(r.ok && r.did, 'nothing', `${rel} as ${kind}`)
        assertUntouched(at, before)
      }
    }
  })
})

describe('the table as it ships: a Classic is refused here too, and nothing is written', () => {
  test('the Classic’s row still says the signature is not written, and now records the two limits the iPod states', () => {
    assert.deepEqual(IPOD_CAPABILITIES.classic.database.songListSignature, { scheme: 'hash58', implemented: false })
    assert.deepEqual(IPOD_CAPABILITIES.classic.limits, { maxSongs: 65534, maxFileGb: 4 })
    assert.deepEqual(IPOD_HARDWARE_KINDS.filter((hw) => ipodCapabilities(hw).limits), ['classic'])
  })

  test('a Classic with a perfect key and a working signer: refused in one line, the file as it was', async () => {
    for (const hw of IPOD_HARDWARE_KINDS.filter(songListRequirementUnmet)) {
      const at = await staged(madeUp(3))
      const before = fingerprint(at.path)
      const r = await finishSongList({ path: at.path, kind: hw, facts: BY_USB, songCount: 3, sign: neverSign, ...realSigner() })
      assert.equal(r.ok, false)
      if (r.ok) return
      assert.equal(r.why, 'cannot-sign-yet')
      assert.equal(r.error, 'JakeTunes can’t sync an iPod Classic yet.')
      assertUntouched(at, before)
    }
  })

  test('a kind that is not the Classic, were its row to ask for a signature this build can’t write: the general line', async () => {
    const row: IpodCapabilities = { ...IPOD_CAPABILITIES.other, database: { songListSignature: { scheme: 'hash58', implemented: false } } }
    const at = await staged(madeUp(3))
    const before = fingerprint(at.path)
    const r = await finishSongList({ path: at.path, kind: 'other', capabilities: row, facts: BY_USB, sign: neverSign })
    assert.equal(!r.ok && r.error, 'JakeTunes can’t sync this kind of iPod yet.')
    assertUntouched(at, before)
  })
})

describe('with a row that says the signature is written (tests only): signed through a copy, checked, then put in place', () => {
  const KEYS: Array<[string, Facts]> = [
    ['the GUID as the USB serial, SysInfo empty (the Classic on record)', BY_USB],
    ['the GUID in SysInfo, no USB answer', { sysInfo: sysInfo(GUID), usb: null }],
    ['both, agreeing (one in lower case)', { sysInfo: sysInfo(GUID.toLowerCase()), usb: usb(GUID) }],
  ]
  for (const [what, facts] of KEYS) {
    test(`${what}: the list verifies under its key and differs only at 0x30–0x31 and 0x58–0x6B`, needsPython, async () => {
      const original = madeUp(3)
      const at = await staged(original)
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts, songCount: 3, ...realSigner() })
      assert.equal(r.ok && r.did, 'signed', JSON.stringify(r))
      const signed = readFileSync(at.path)
      assert.deepEqual(checkSongListSignature(signed, GUID), { ok: true })
      assert.deepEqual(checkSongListSignature(signed, OTHER_GUID), { ok: false, why: 'wrong-signature' })
      assert.equal(signed.length, original.length)
      const differing: number[] = []
      for (let i = 0; i < signed.length; i++) if (signed[i] !== original[i]) differing.push(i)
      assert.ok(differing.length > 0)
      assert.ok(differing.every((i) => i === 0x30 || i === 0x31 || (i >= 0x58 && i <= 0x6b)), `changed at ${differing.map((i) => i.toString(16)).join(' ')}`)
      assert.equal(signed.readUInt16LE(0x30), 1)
      assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'], 'no copy left beside the list')
    })
  }

  test('a list written on top of an already-signed one (old scheme and signature in its header) is signed afresh', needsPython, async () => {
    const stale = signedCopy(madeUp(3, 4000, 5), OTHER_GUID)
    stale[stale.length - 1] ^= 0xff // the songs have changed since that signature
    assert.deepEqual(checkSongListSignature(stale, GUID), { ok: false, why: 'wrong-signature' })
    const at = await staged(stale)
    const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, ...realSigner() })
    assert.equal(r.ok && r.did, 'signed', JSON.stringify(r))
    assert.deepEqual(checkSongListSignature(readFileSync(at.path), GUID), { ok: true })
    assert.ok(differsOnlyWhereSigned(stale, readFileSync(at.path)))
  })

  test('a copy of each of the six baseline song lists is signed and verifies (the writer’s real layout is read for its song count)', needsPython, async () => {
    for (const rel of BASELINES) {
      const original = baseline(rel)
      assert.ok((songCountOf(original) ?? 0) > 0, rel)
      const at = await staged(original)
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, ...realSigner() })
      assert.equal(r.ok && r.did, 'signed', `${rel}: ${JSON.stringify(r)}`)
      const signed = readFileSync(at.path)
      assert.deepEqual(checkSongListSignature(signed, GUID), { ok: true }, rel)
      assert.ok(differsOnlyWhereSigned(original, signed), rel)
      assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'])
    }
  })

  describe('no key to sign with: refused, the file as it was, the signer never run', () => {
    const KEY_LINE = 'Couldn’t read this iPod’s ID number, so the new song list wasn’t put on it.'
    const CASES: Array<[string, Facts, string, string]> = [
      ['nothing states one', { sysInfo: parseSysInfo(''), usb: null }, 'no-key', KEY_LINE],
      ['no facts at all', { sysInfo: null, usb: null }, 'no-key', KEY_LINE],
      ['the USB serial is from a device that is not Apple’s', { sysInfo: null, usb: usb(GUID, 0x0781) }, 'no-key', KEY_LINE],
      ['the USB serial has no vendor id on record', { sysInfo: null, usb: { vendor: 'Apple Inc.', productId: 0x1261, serial: GUID } }, 'no-key', KEY_LINE],
      ['15 hex digits', { sysInfo: null, usb: usb(GUID.slice(1)) }, 'bad-key', KEY_LINE],
      ['17 hex digits', { sysInfo: null, usb: usb(`${GUID}0`) }, 'bad-key', KEY_LINE],
      ['sixteen zeros', { sysInfo: null, usb: usb('0000000000000000') }, 'bad-key', KEY_LINE],
      ['a good USB serial and a SysInfo GUID that is not hex', { sysInfo: parseSysInfo('FirewireGuid: 0xNOTAGUID00000000\n'), usb: usb(GUID) }, 'bad-key', KEY_LINE],
      ['SysInfo and USB each state one and they differ', { sysInfo: sysInfo(OTHER_GUID), usb: usb(GUID) }, 'sources-disagree', 'This iPod gives two different ID numbers, so the new song list wasn’t put on it.'],
    ]
    for (const [what, facts, why, line] of CASES) {
      test(what, async () => {
        const at = await staged(madeUp(3))
        const before = fingerprint(at.path)
        const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts, songCount: 3, sign: neverSign })
        assert.deepEqual(r.ok ? null : [r.why, r.error], [why, line])
        assertUntouched(at, before)
      })
    }
  })

  describe('a signer that fails, or whose copy is wrong: refused, the file as it was, no copy left', () => {
    const LINE = 'Couldn’t finish this iPod’s song list, so it wasn’t put on. Sync again.'
    const original = madeUp(3)
    const good = signedCopy(original, GUID)
    const SIGNERS: Array<[string, SongListSigner, string]> = [
      ['says it failed', async () => ({ ok: false, detail: 'made-up failure' }), 'signer-failed'],
      ['throws', async () => { throw new Error('made-up crash') }, 'signer-failed'],
      ['says it worked and wrote nothing', async () => ({ ok: true }), 'signer-failed'],
      ['fails after writing half a copy and a temp file of its own', async ({ outPath }) => { writeFileSync(outPath, good.subarray(0, 100)); writeFileSync(`${outPath}.x1y2.tmp`, 'half'); return { ok: false, detail: 'died' } }, 'signer-failed'],
      ['writes something that is not a song list', async ({ outPath }) => { writeFileSync(outPath, 'garbage'); return { ok: true } }, 'not-verified'],
      ['copies the list without signing it', async ({ outPath }) => { writeFileSync(outPath, original); return { ok: true } }, 'not-verified'],
      ['signs it for another iPod', async ({ outPath }) => { writeFileSync(outPath, signedCopy(original, OTHER_GUID)); return { ok: true } }, 'not-verified'],
      ['writes the right signature with one bit wrong', async ({ outPath }) => { const b = Buffer.from(good); b[0x60] ^= 1; writeFileSync(outPath, b); return { ok: true } }, 'not-verified'],
      ['writes a cut-off copy', async ({ outPath }) => { writeFileSync(outPath, good.subarray(0, good.length - 1)); return { ok: true } }, 'not-verified'],
      // The three below carry a signature the check accepts: only the byte comparison stops them.
      ['signs a list with one song byte changed', async ({ outPath }) => { const b = Buffer.from(original); b[b.length - 7] ^= 1; writeFileSync(outPath, signedCopy(b, GUID)); return { ok: true } }, 'changed-too-much'],
      ['changes the list’s id (which the signature does not cover)', async ({ outPath }) => { const b = Buffer.from(good); b[0x18] ^= 1; writeFileSync(outPath, b); return { ok: true } }, 'changed-too-much'],
      ['changes the 20 bytes at 0x32 (which the signature does not cover)', async ({ outPath }) => { const b = Buffer.from(good); b[0x40] ^= 1; writeFileSync(outPath, b); return { ok: true } }, 'changed-too-much'],
    ]
    for (const [what, sign, why] of SIGNERS) {
      test(`a signer that ${what}`, async () => {
        const at = await staged(original)
        const before = fingerprint(at.path)
        const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount: 3, sign })
        assert.deepEqual(r.ok ? null : [r.why, r.error], [why, LINE])
        assertUntouched(at, before)
      })
    }

    test('the signer is handed the list’s own path and another path beside it, never the same one', async () => {
      const at = await staged(original)
      let job: { guid: string; inPath: string; outPath: string } | null = null
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, sign: async (j) => { job = j; writeFileSync(j.outPath, good); return { ok: true } } })
      assert.equal(r.ok && r.did, 'signed')
      assert.equal(job!.guid, GUID)
      assert.equal(job!.inPath, at.path)
      assert.notEqual(job!.outPath, at.path)
      assert.equal(join(job!.outPath, '..'), at.dir)
      assert.deepEqual(readFileSync(at.path), good)
      assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'])
    })

    test('a signed copy left by a run that died is not taken for this run’s answer', async () => {
      const at = await staged(original)
      const before = fingerprint(at.path)
      writeFileSync(`${at.path}.signed-${process.pid}`, good)
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, sign: async () => ({ ok: true }) })
      assert.deepEqual(r.ok ? null : r.why, 'signer-failed')
      assertUntouched(at, before)
    })

    test('and it does not stand in the way of a run that signs properly', async () => {
      const at = await staged(original)
      writeFileSync(`${at.path}.signed-${process.pid}`, signedCopy(original, OTHER_GUID))
      writeFileSync(`${at.path}.signed-${process.pid}.old1.tmp`, 'left by the signer')
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB,
        sign: async ({ outPath }) => { assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'], 'the old copies were not cleared first'); writeFileSync(outPath, good); return { ok: true } } })
      assert.equal(r.ok && r.did, 'signed', JSON.stringify(r))
      assert.deepEqual(readFileSync(at.path), good)
      assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'])
    })

    test('the list changes while it is being signed: the copy is not put in its place', async () => {
      const at = await staged(original)
      const changed = Buffer.from(original); changed[changed.length - 3] ^= 1
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB,
        sign: async ({ inPath, outPath }) => { writeFileSync(outPath, good); writeFileSync(inPath, changed); return { ok: true } } })
      assert.deepEqual(r.ok ? null : [r.why, r.error], ['not-placed', LINE])
      assert.deepEqual(readFileSync(at.path), changed, 'what is there is what was written there, not the copy')
      assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'])
    })

    test('the real signer with no Python to run it, and no signer at all', async () => {
      for (const extra of [{ python: join(tmp, 'no-such-python'), signerScript: SIGNER }, {}] as Array<Partial<FinishSongListInput>>) {
        const at = await staged(original)
        const before = fingerprint(at.path)
        const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, ...extra })
        assert.deepEqual(r.ok ? null : [r.why, r.error], ['signer-failed', LINE])
        assertUntouched(at, before)
      }
    })

    test('the real signer refusing a list it won’t sign (its stated length is not its length)', needsPython, async () => {
      const cut = Buffer.from(original); cut.writeUInt32LE(cut.length + 1, 8)
      const at = await staged(cut)
      const before = fingerprint(at.path)
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, ...realSigner() })
      assert.deepEqual(r.ok ? null : [r.why, r.error], ['signer-failed', LINE])
      assertUntouched(at, before)
    })
  })

  describe('what can’t be read as a song list is refused before any signing', () => {
    const LINE = 'Couldn’t finish this iPod’s song list, so it wasn’t put on. Sync again.'
    test('a file that is not one, and one with no track section', async () => {
      const noTracks = madeUp(3); noTracks.writeUInt32LE(2, 256)
      for (const bytes of [Buffer.from('not a song list at all'), Buffer.alloc(0), noTracks, madeUp(3).subarray(0, 300)]) {
        const at = await staged(bytes)
        const before = fingerprint(at.path)
        const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount: 3, sign: neverSign })
        assert.deepEqual(r.ok ? null : [r.why, r.error], ['unreadable', LINE])
        assertUntouched(at, before)
      }
    })
    test('a path with no file', async () => {
      const at = await staged(madeUp(3))
      const r = await finishSongList({ path: join(at.dir, 'gone'), kind: 'classic', capabilities: SIGNING, facts: BY_USB, sign: neverSign })
      assert.deepEqual(r.ok ? null : [r.why, r.error], ['unreadable', LINE])
      assert.deepEqual(readdirSync(at.dir), ['jaketunes-itunesdb-4242'])
    })
  })

  describe('the most songs the iPod says it holds', () => {
    test('65,534 in the list is signed; 65,535 is refused, by the list’s own count or by the sync’s', async () => {
      const signWith = (db: Buffer): SongListSigner => async ({ outPath }) => { writeFileSync(outPath, signedCopy(db, GUID)); return { ok: true } }
      const atLimit = madeUp(65534)
      const ok = await staged(atLimit)
      const r1 = await finishSongList({ path: ok.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount: 65534, sign: signWith(atLimit) })
      assert.equal(r1.ok && r1.did, 'signed', JSON.stringify(r1))

      for (const [bytes, songCount] of [[madeUp(65535), undefined], [madeUp(65535), 3], [madeUp(3), 65535], [madeUp(3), 70000]] as Array<[Buffer, number | undefined]>) {
        const at = await staged(bytes)
        const before = fingerprint(at.path)
        const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount, sign: neverSign })
        assert.equal(!r.ok && r.why, 'too-many-songs')
        const said = Math.max(songCountOf(bytes)!, songCount ?? 0).toLocaleString('en-US')
        assert.equal(!r.ok && r.error, `This iPod holds at most 65,534 songs, and this sync would put ${said} on it.`)
        assertUntouched(at, before)
      }
    })

    test('a row with no limit on record signs any count', async () => {
      const { limits: _none, ...noLimit } = SIGNING
      const big = madeUp(900_000)
      const at = await staged(big)
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: noLimit, facts: BY_USB, sign: async ({ outPath }) => { writeFileSync(outPath, signedCopy(big, GUID)); return { ok: true } } })
      assert.equal(r.ok && r.did, 'signed')
    })
  })
})

describe('the helpers', () => {
  test('songCountOf reads the track section’s own count, and nothing else as a count', () => {
    assert.equal(songCountOf(madeUp(0)), 0)
    assert.equal(songCountOf(madeUp(1234)), 1234)
    assert.equal(songCountOf(Buffer.alloc(0)), null)
    assert.equal(songCountOf(Buffer.from('mhbd')), null)
    const wrongTag = madeUp(3); wrongTag.write('mhlp', 340, 'latin1')
    assert.equal(songCountOf(wrongTag), null)
    const zeroLength = madeUp(3); zeroLength.writeUInt32LE(0, 252)
    assert.equal(songCountOf(zeroLength), null)
  })

  test('differsOnlyWhereSigned: the scheme and the signature may differ; any other byte, or the length, may not', () => {
    const a = madeUp(3)
    assert.ok(differsOnlyWhereSigned(a, Buffer.from(a)))
    for (let i = 0; i < 0x80; i++) {
      const b = Buffer.from(a); b[i] ^= 0x10
      assert.equal(differsOnlyWhereSigned(a, b), i === 0x30 || i === 0x31 || (i >= 0x58 && i <= 0x6b), `byte 0x${i.toString(16)}`)
    }
    const last = Buffer.from(a); last[a.length - 1] ^= 1
    assert.equal(differsOnlyWhereSigned(a, last), false)
    assert.equal(differsOnlyWhereSigned(a, a.subarray(0, a.length - 1)), false)
    assert.equal(differsOnlyWhereSigned(a, Buffer.concat([a, Buffer.alloc(1)])), false)
  })

  test('the limits: a Classic takes 65,534 songs and no file of 4 GB or more; a kind with none on record is never limited', () => {
    const classic = IPOD_CAPABILITIES.classic
    assert.equal(tooManySongsFor(classic, 65534), false)
    assert.equal(tooManySongsFor(classic, 65535), true)
    assert.equal(fileTooBigFor(classic, 3_999_999_999), false)
    assert.equal(fileTooBigFor(classic, 4_000_000_000), true)
    assert.equal(fileTooBigFor(classic, 4 * 1024 ** 3), true)
    for (const hw of IPOD_HARDWARE_KINDS.filter((k) => k !== 'classic')) {
      assert.equal(tooManySongsFor(ipodCapabilities(hw), 10_000_000), false, hw)
      assert.equal(fileTooBigFor(ipodCapabilities(hw), 1e12), false, hw)
    }
  })
})

describe('the key is the bound iPod’s own, and the step never throws', () => {
  test('a key that is not the id of the iPod the sync is bound to: refused, the list untouched', async () => {
    const at = await staged(madeUp(3))
    const before = fingerprint(at.path)
    const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount: 3, boundUsbSerial: OTHER_GUID, ...realSigner() })
    assert.equal(r.ok, false)
    assert.equal(!r.ok && r.why, 'sources-disagree')
    assertUntouched(at, before)
  })
  test('the bound iPod’s id is the key (either case), or it read none: signed', async () => {
    for (const boundUsbSerial of [GUID.toLowerCase(), null, undefined]) {
      const at = await staged(madeUp(3))
      const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount: 3, boundUsbSerial, ...realSigner() })
      assert.equal(r.ok, true, JSON.stringify(r))
      assert.deepEqual(checkSongListSignature(readFileSync(at.path), GUID), { ok: true })
    }
  })
  test('a signer that throws is a refusal, not an exception: the list untouched, nothing left beside it', async () => {
    const at = await staged(madeUp(3))
    const before = fingerprint(at.path)
    const r = await finishSongList({ path: at.path, kind: 'classic', capabilities: SIGNING, facts: BY_USB, songCount: 3, sign: () => { throw new Error('made-up failure') } })
    assert.equal(r.ok, false)
    assertUntouched(at, before)
  })
})
