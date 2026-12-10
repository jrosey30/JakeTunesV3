/**
 * The signer and the checker against each other (Brief 270 D, slice 1).
 *
 * Two people's work that never saw each other: core/ipod_hash58.py signs, main/ipod-hash58.ts
 * checks. Each was tested against its own build of libgpod's C. Here the Python signer's output
 * is put in front of the TypeScript checker, and the checker's keys in front of the signer's
 * C-made fixture. Every GUID and buffer is made up; nothing here touches an iPod.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import { checkSongListSignature, hash58Key } from '../ipod-hash58.ts'
import { signingKeyFor } from '../../common/ipod-signing-key.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SIGNER = join(ROOT, 'core', 'ipod_hash58.py')
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const tmp = await tempDir('hash58-cross-')

/** A made-up song list: an mhbd header of `header` bytes and `body` more, lengths that add up. */
function madeUp(header: number, body: number, seed: number): Buffer {
  const b = Buffer.alloc(header + body)
  let x = seed >>> 0
  for (let i = 0; i < b.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24 }
  b.write('mhbd', 0, 'latin1')
  b.writeUInt32LE(header, 4)
  b.writeUInt32LE(b.length, 8)
  return b
}
function pythonSign(db: Buffer, guid: string, name: string): Buffer {
  const inPath = join(tmp, `${name}.in`), outPath = join(tmp, `${name}.out`)
  writeFileSync(inPath, db)
  execFileSync('python3', ['-B', SIGNER, 'sign', '--guid', guid, '--in', inPath, '--out', outPath], { stdio: 'pipe' })
  assert.deepEqual(readFileSync(inPath), db, 'the signer never changes its input')
  return readFileSync(outPath)
}

describe('the checker’s keys against the signer’s C-made fixture', () => {
  const fx = JSON.parse(readFileSync(join(ROOT, 'core', 'tests', 'fixtures', 'hash58-vectors.json'), 'utf-8')) as { keys: Array<{ guid: string; key: string }> }
  test('every key in the fixture is the key the checker derives', () => {
    assert.ok(fx.keys.length >= 8)
    // The fixture holds the 64-byte HMAC block: the 20-byte key, then zeros.
    for (const k of fx.keys) assert.equal(hex(hash58Key(k.guid)!).padEnd(128, '0'), k.key.toLowerCase(), k.guid)
  })
})

describe('what the Python signer signs, the TypeScript checker accepts, and only that', () => {
  const GUIDS = ['00A1B2C3D4E5F607', 'FEDCBA9876543210', '0123456789ABCDEF']
  const SHAPES: Array<[string, number, number]> = [['header only', 244, 0], ['smallest header', 0x6c, 37], ['a few KB', 244, 6000], ['about 1 MB', 244, 1_000_003]]
  for (const [what, header, body] of SHAPES) {
    test(`${what}: accepted under its own key, refused under another, refused after one changed byte`, () => {
      GUIDS.forEach((guid, i) => {
        const signed = pythonSign(madeUp(header, body, 7 + i), guid, `${header}-${body}-${i}`)
        assert.deepEqual(checkSongListSignature(signed, guid), { ok: true })
        assert.deepEqual(checkSongListSignature(signed, GUIDS[(i + 1) % GUIDS.length]), { ok: false, why: 'wrong-signature' })
        if (signed.length > 0x6c) {
          const changed = Buffer.from(signed); changed[signed.length - 1] ^= 1
          assert.deepEqual(checkSongListSignature(changed, guid), { ok: false, why: 'wrong-signature' })
        }
        const hashChanged = Buffer.from(signed); hashChanged[0x58] ^= 0x80
        assert.deepEqual(checkSongListSignature(hashChanged, guid), { ok: false, why: 'wrong-signature' })
      })
    })
  }

  test('a copy of each of the six baseline song lists, signed: accepted; the baselines themselves stay unsigned', () => {
    const dir = join(ROOT, 'core', 'tests', 'fixtures', 'devices')
    const lists = readdirSync(dir, { recursive: true }).map(String).filter((f) => /iTunesDB\.gz$/.test(f))
    assert.equal(lists.length, 6)
    lists.forEach((rel, i) => {
      const original = gunzipSync(readFileSync(join(dir, rel)))
      const signed = pythonSign(original, GUIDS[i % GUIDS.length], `baseline-${i}`)
      assert.deepEqual(checkSongListSignature(signed, GUIDS[i % GUIDS.length]), { ok: true }, rel)
      assert.equal(signed.length, original.length)
      // Only the scheme (0x30, 2 bytes) and the signature (0x58, 20 bytes) differ.
      const differ = [...signed.keys()].filter((o) => signed[o] !== original[o])
      assert.ok(differ.every((o) => (o >= 0x30 && o < 0x32) || (o >= 0x58 && o < 0x6c)), `${rel}: ${differ.slice(0, 8)}`)
      assert.deepEqual(checkSongListSignature(original, GUIDS[0]), { ok: false, why: 'not-signed' })
    })
  })

  test('the signer refuses what the key rules refuse', () => {
    for (const guid of ['00A1B2C3D4E5F6', '00A1B2C3D4E5F60711', 'not-a-guid-at-all']) {
      assert.throws(() => pythonSign(madeUp(244, 10, 1), guid, 'refused'), undefined, guid)
    }
  })
})

describe('a key that is all zeros is a failed read, not a key', () => {
  test('refused from either source', () => {
    const usb = (serial: string) => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial })
    assert.deepEqual(signingKeyFor({ sysInfo: null, usb: usb('0000000000000000') }), { ok: false, why: 'bad-key' })
    assert.deepEqual(signingKeyFor({ sysInfo: { firewireGuid: '0x0000000000000000' } as never, usb: usb('00A1B2C3D4E5F607') }), { ok: false, why: 'bad-key' })
    assert.deepEqual(signingKeyFor({ sysInfo: null, usb: usb('00A1B2C3D4E5F607') }), { ok: true, guid: '00A1B2C3D4E5F607' })
  })
})
