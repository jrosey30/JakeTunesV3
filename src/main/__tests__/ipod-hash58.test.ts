/**
 * The Classic's song-list signature, checked (main/ipod-hash58.ts), and which key signs it
 * (common/ipod-signing-key.ts). Brief 270 D, slice 1.
 *
 * WHERE THE EXPECTED VALUES COME FROM. Not from this port. Every constant under ORACLE was
 * printed by libgpod's own C, compiled unmodified on 2026-12-10 in a scratch folder outside the
 * repository (libgpod's itdb_hash58.c, sha256 36545fa4…b5d8b5, BSD licence):
 *
 *   sed -n '1859,1906p' ../libgpod/itdb_device.c > hex_uuid.inc
 *   cc -std=gnu11 -Wall -I stub -I ../libgpod $(pkg-config --cflags glib-2.0) harness.c \
 *      $(pkg-config --libs glib-2.0) -o oracle          (Homebrew glib 2.88.2)
 *
 * harness.c is `#include "itdb_hash58.c"` plus a main(); hex_uuid.inc is libgpod's own GUID
 * string reader, cut out of itdb_device.c by that sed line; stub/ holds three small headers in
 * place of libgpod's (MhbdHeader with libgpod's field order and packing, its offsets asserted
 * at compile time; the checksum enum, ITDB_CHECKSUM_HASH58 = 1). `oracle key <guid>` prints
 * generate_key's 64 bytes, `oracle sign <guid> <in> <out>` runs itdb_hash58_write_hash on a
 * file, `oracle sweep` prints one digest over the keys of 16384 GUIDs, `oracle flips <guid>`
 * counts the single-bit changes that give another key.
 *
 * Every GUID and every buffer here is made up. The buffers are noise from a small generator
 * with "mhbd" and two lengths written in; they are nobody's song list. `sha1In` pins that the
 * generator here makes the very bytes the oracle signed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readFileSync, readdirSync } from 'node:fs'
import { HASH58_LAYOUT, HASH58_SCHEME, checkSongListSignature, hash58Key, hash58Of } from '../ipod-hash58.ts'
import { firewireGuid16, signingKeyFor } from '../../common/ipod-signing-key.ts'
import { IPOD_CAPABILITIES } from '../../common/ipod-capabilities.ts'
import { parseSysInfo, type IpodSysInfo, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'

// ── The oracle's output ──────────────────────────────────────────────────────

const ORACLE = {
  // `oracle key <guid>`: the first 20 of key64's bytes. The other 44 were zero every time
  // (sweep: tail_zero=1).
  keys: {
    '0123456789ABCDEF': '86d49f9a38638f21d07b5d539205f3f43d818654',
    '0000000000000000': '7eb88d2a6ece73f0976c4454658455f7c757e874',
    '8080FEFF02030507': '08e7282a3da722cf7bcb3d3948eadc5a3d0ebec8',
    'FEDCBA9876543210': '506f5cd898576ca5b1d39db8028c966011ff0951',
    'A1B2C3D4E5F60718': '45386de3f54e4a8ded280fb32064d611faad1eaf',
    // Two GUIDs, one key: the first pair is (2, 3) in one and (3, 2) in the other.
    '0203050711131719': '78f78dd4821f183c776de4f0033f141936c5505a',
    '0302050711131719': '78f78dd4821f183c776de4f0033f141936c5505a',
  } as Record<string, string>,
  // The C also printed 86d49f9a…818654 for "0x0123456789ABCDEF", for "0123456789abcdef" and for
  // "0123456789ABCDEF0011" (it reads up to 20 bytes and uses the first 8); f87808868733d6f3…d06c
  // for "0123456789AB" (it pads with zeros); and refused "0123456789ABCDE" and "".
  //
  // `oracle sweep`: sha1 over the 20-byte keys of 16384 GUIDs run together. GUID i is the four
  // byte pairs numbered 4i..4i+3, pair p being (p >> 8, p & 0xff): every pair of bytes there is.
  sweepSha1: 'eceb71a7832140a54b7bf6a5e88eb44f77db9fa5',
  // `oracle flips <guid>`: of the 64 single-bit changes, how many gave another key.
  flipsWithAnotherKey: { 'A1B2C3D4E5F60718': 64, '0000000000000000': 0 },
  // `oracle sign <guid> buf/<case>.in buf/<case>.out`. scheme_0x30 read 0100 after every one.
  signed: [
    { name: 'a', guid: '0123456789ABCDEF', len: 0x6c, seed: 1, sha1In: '9d1bf47effacb5e057e5bed9d4efe8b13d234486', hash58: '7e8529d777d2d0078e2dc6e6575419ae93968ec3', sha1Out: '74e10f858ac4d3fe180c68e1269a50b829366271' },
    { name: 'b', guid: '0x0123456789abcdef', len: 244, seed: 2, sha1In: 'd4f0d189bc9bc7c593e8f28d5f9d60a5b621a05a', hash58: 'c55fe2b9a0d27f8756b3bdff9924cccd5216b77e', sha1Out: 'c5c23ac3f41cc528042e691028b917c6babf5aab' },
    { name: 'c', guid: 'FEDCBA9876543210', len: 1000, seed: 3, sha1In: '969e78562ad504dd97b7c38028109702601ca52b', hash58: '3a1474970ef990a86e7a0b74f6deb9ac525bdd69', sha1Out: 'd891b36d2bdcb4fd3cbd524099cf891fd1784035' },
    { name: 'd', guid: '0000000000000000', len: 300, seed: 4, sha1In: '2ef9c1a1de98685629f163a068b4e0c208fc1cdd', hash58: 'ec5a6f6c6c0fc9e2ed38aa47a8b7918696c05d38', sha1Out: '5c5942d9d305b74ecd0c2ccaf8aed2f06524314f' },
    { name: 'e', guid: '8080FEFF02030507', len: 70001, seed: 5, sha1In: '2bbfcc53b1e5d0bdeaf2e501f46fdadf71646a7e', hash58: 'd1769c4357bc02606d5eee9618079fdfe5b50403', sha1Out: 'ecdf41f0ea35a59a9011f88c05bb952066500028' },
    { name: 'f', guid: 'A1B2C3D4E5F60718', len: 4096, seed: 6, sha1In: 'ad3d2f9407fb7f41b32263a6cd904462ee53551e', hash58: 'e6d490ff3a4bf2e27107a48f580d146a81548aa0', sha1Out: '799e580383175a39d0d3c46d6602bb16c6685d84' },
  ],
  // Case c again with 0xFF in every byte the C zeroes or overwrites before hashing (0x18..0x1f,
  // 0x30..0x45, 0x58..0x6b): the C printed case c's signature for it.
  c2: { guid: 'FEDCBA9876543210', len: 1000, seed: 3, sha1In: '5af982c83ec716c68fd6d0c6e67d13a76d9aed23', hash58: '3a1474970ef990a86e7a0b74f6deb9ac525bdd69', sha1Out: '4efe46ccdd31ff8af5f4f9ab66528f09f3c268bf' },
  // A 0x6b-byte file (seed 7): "sign=REFUSED iTunesDB file too small to write checksum".
  tooShort: { len: 0x6b, seed: 7, sha1In: 'fc606cb6782d1431f4196a0a26ca9c9f164635bb' },
} as const

// ── Made-up bytes ────────────────────────────────────────────────────────────

/** Noise with "mhbd", a header length and the total length written in. The oracle's gen.mjs is this function. */
function madeUpSongList(len: number, seed: number): Uint8Array {
  const b = new Uint8Array(len)
  let x = seed >>> 0
  for (let i = 0; i < len; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    b[i] = x >>> 24
  }
  const v = new DataView(b.buffer)
  if (len >= 4) b.set([0x6d, 0x68, 0x62, 0x64], 0)
  if (len >= 8) v.setUint32(4, Math.min(0xf4, len), true)
  if (len >= 12) v.setUint32(8, len, true)
  return b
}

const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex')
const hex = (b: Uint8Array | null): string | null => (b ? Buffer.from(b).toString('hex') : null)
const unhex = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'hex'))

/** The made-up list as the C left it: scheme 1 at 0x30, the C's signature at 0x58, nothing else touched. */
function asTheCSignedIt(c: { len: number; seed: number; hash58: string }, base: Uint8Array = madeUpSongList(c.len, c.seed)): Uint8Array {
  const db = Uint8Array.from(base)
  db[0x30] = 1
  db[0x31] = 0
  db.set(unhex(c.hash58), 0x58)
  return db
}

const flipped = (db: Uint8Array, byte: number, bit: number): Uint8Array => {
  const out = Uint8Array.from(db)
  out[byte] ^= 1 << bit
  return out
}

const CASE = Object.fromEntries(ORACLE.signed.map((c) => [c.name, c])) as Record<string, (typeof ORACLE.signed)[number]>

// ── (a) Against the compiled C ───────────────────────────────────────────────

test('the made-up song lists here are the bytes the oracle was given', () => {
  for (const c of [...ORACLE.signed, ORACLE.tooShort]) assert.equal(sha1(madeUpSongList(c.len, c.seed)), c.sha1In, `len ${c.len}`)
  const c2 = madeUpSongList(ORACLE.c2.len, ORACLE.c2.seed)
  c2.fill(0xff, 0x18, 0x20); c2.fill(0xff, 0x30, 0x46); c2.fill(0xff, 0x58, 0x6c)
  assert.equal(sha1(c2), ORACLE.c2.sha1In)
})

test('the key is the C\'s key', () => {
  for (const [guid, key] of Object.entries(ORACLE.keys)) assert.equal(hex(hash58Key(guid)), key, guid)
  // The same GUID written three ways.
  for (const written of ['0x0123456789ABCDEF', '0123456789abcdef', '0X0123456789abcDEF']) assert.equal(hex(hash58Key(written)), ORACLE.keys['0123456789ABCDEF'], written)
  assert.equal(hash58Key('A1B2C3D4E5F60718')!.length, 20)
})

test('the key is the C\'s key for every pair of bytes a GUID can hold', () => {
  const all = createHash('sha1')
  const h2 = (n: number): string => n.toString(16).padStart(2, '0').toUpperCase()
  for (let i = 0; i < 16384; i++) {
    let guid = ''
    for (let k = 0; k < 4; k++) { const p = 4 * i + k; guid += h2((p >> 8) & 0xff) + h2(p & 0xff) }
    all.update(hash58Key(guid)!)
  }
  assert.equal(all.digest('hex'), ORACLE.sweepSha1)
})

test('two GUIDs can give one key, and the C agrees', () => {
  assert.equal(hex(hash58Key('0203050711131719')), hex(hash58Key('0302050711131719')))
  assert.equal(ORACLE.keys['0203050711131719'], ORACLE.keys['0302050711131719'])
})

test('the signature is the C\'s signature', () => {
  for (const c of ORACLE.signed) assert.equal(hex(hash58Of(madeUpSongList(c.len, c.seed), c.guid)), c.hash58, `case ${c.name}`)
})

test('the signature is the same whatever the list held in the fields the C zeroes, or as its scheme', () => {
  const c2 = madeUpSongList(ORACLE.c2.len, ORACLE.c2.seed)
  c2.fill(0xff, 0x18, 0x20); c2.fill(0xff, 0x30, 0x46); c2.fill(0xff, 0x58, 0x6c)
  assert.equal(hex(hash58Of(c2, ORACLE.c2.guid)), ORACLE.c2.hash58)
  assert.equal(ORACLE.c2.hash58, CASE.c.hash58)
  // Signed or not yet signed, the list has one signature.
  for (const c of ORACLE.signed) assert.equal(hex(hash58Of(asTheCSignedIt(c), c.guid)), c.hash58, `case ${c.name}`)
})

test('a list the C signed checks out, byte for byte the C\'s output', () => {
  for (const c of ORACLE.signed) {
    const db = asTheCSignedIt(c)
    assert.equal(sha1(db), c.sha1Out, `case ${c.name}: the C changed only the scheme and the signature`)
    assert.deepEqual(checkSongListSignature(db, c.guid), { ok: true }, `case ${c.name}`)
  }
  const c2base = madeUpSongList(ORACLE.c2.len, ORACLE.c2.seed)
  c2base.fill(0xff, 0x18, 0x20); c2base.fill(0xff, 0x30, 0x46); c2base.fill(0xff, 0x58, 0x6c)
  const c2 = asTheCSignedIt(ORACLE.c2, c2base)
  assert.equal(sha1(c2), ORACLE.c2.sha1Out)
  assert.deepEqual(checkSongListSignature(c2, ORACLE.c2.guid), { ok: true })
  // The GUID may be written with 0x, or in the other case.
  assert.deepEqual(checkSongListSignature(asTheCSignedIt(CASE.c), '0xfedcba9876543210'), { ok: true })
  assert.deepEqual(checkSongListSignature(asTheCSignedIt(CASE.b), '0123456789ABCDEF'), { ok: true })
})

test('where the C takes a loose GUID or a short file, this gives nothing', () => {
  // The C pads a 12-digit GUID with zeros and uses the first 16 digits of a 20-digit one.
  for (const guid of ['0123456789AB', '0123456789ABCDEF0011', '0123456789ABCDE', '', '0x', 'GHIJKLMNOPQRSTUV']) assert.equal(hash58Key(guid), null, JSON.stringify(guid))
  assert.equal(hash58Key(undefined as unknown as string), null)
  assert.equal(hash58Key(0x0123456789 as unknown as string), null)
  // The C refuses a file under 0x6c bytes; so does this.
  assert.equal(hash58Of(madeUpSongList(ORACLE.tooShort.len, ORACLE.tooShort.seed), '0123456789ABCDEF'), null)
  assert.notEqual(hash58Of(madeUpSongList(0x6c, 7), '0123456789ABCDEF'), null)
  // No mhbd, no signature.
  const notOne = madeUpSongList(300, 9); notOne[0] = 0x4d
  assert.equal(hash58Of(notOne, '0123456789ABCDEF'), null)
  assert.equal(hash58Of(madeUpSongList(300, 9), 'not a guid'), null)
})

test('the layout is the one the C writes to', () => {
  assert.deepEqual(HASH58_LAYOUT, {
    minLength: 0x6c,
    dbId: { at: 0x18, length: 8 },
    scheme: { at: 0x30, length: 2 },
    unknown0x32: { at: 0x32, length: 20 },
    signature: { at: 0x58, length: 20 },
  })
  assert.equal(HASH58_SCHEME, 1)
  assert.equal(HASH58_LAYOUT.signature.at + HASH58_LAYOUT.signature.length, HASH58_LAYOUT.minLength)
})

// ── (b) Every refusal ────────────────────────────────────────────────────────

test('every reason a list is refused', () => {
  const guid = 'A1B2C3D4E5F60718'
  const good = asTheCSignedIt(CASE.f)
  const edit = (fn: (db: Uint8Array, v: DataView) => void): Uint8Array => { const db = Uint8Array.from(good); fn(db, new DataView(db.buffer)); return db }
  const why = (db: Uint8Array, g = guid): string => { const r = checkSongListSignature(db, g); return r.ok ? 'ok' : r.why }

  assert.equal(why(good), 'ok')

  // not-a-song-list
  assert.equal(why(new Uint8Array(0)), 'not-a-song-list')
  assert.equal(why(Uint8Array.from([0x6d, 0x68, 0x62])), 'not-a-song-list')
  assert.equal(why(edit((db) => { db[3] = 0x44 })), 'not-a-song-list') // "mhbD"
  assert.equal(why(edit((db) => db.set([0x6d, 0x68, 0x69, 0x74]))), 'not-a-song-list') // "mhit"
  assert.equal(why(new Uint8Array(4096)), 'not-a-song-list')
  assert.equal(why(edit((_, v) => v.setUint32(4, good.length + 1, true))), 'not-a-song-list') // its header runs past the end
  assert.equal(why(edit((_, v) => v.setUint32(8, good.length - 1, true))), 'not-a-song-list') // it states another length
  assert.equal(why(good.subarray(0, good.length - 1)), 'not-a-song-list') // cut short by a byte
  assert.equal(why(Uint8Array.from([...good, 0])), 'not-a-song-list') // a byte too many
  for (const junk of [null, undefined, 'mhbd', [0x6d, 0x68, 0x62, 0x64], {}]) assert.equal(why(junk as unknown as Uint8Array), 'not-a-song-list')

  // header-too-short
  assert.equal(why(Uint8Array.from([0x6d, 0x68, 0x62, 0x64])), 'header-too-short')
  assert.equal(why(good.subarray(0, 0x6b)), 'header-too-short')
  assert.equal(why(edit((_, v) => v.setUint32(4, 0x6b, true))), 'header-too-short')
  assert.equal(why(edit((_, v) => v.setUint32(4, 0x68, true))), 'header-too-short')
  assert.equal(why(edit((_, v) => v.setUint32(4, 0, true))), 'header-too-short')
  // A header of exactly 0x6c holds the whole signature.
  assert.equal(why(asTheCSignedIt(CASE.a), CASE.a.guid), 'ok')

  // not-signed: the scheme says none, whatever sits at 0x58.
  assert.equal(why(edit((db) => { db[0x30] = 0 })), 'not-signed')
  assert.equal(why(edit((db) => { db[0x30] = 0; db.fill(0, 0x58, 0x6c) })), 'not-signed')
  assert.equal(why(edit((db) => { db[0x30] = 0 }), 'no key at all'), 'not-signed')

  // wrong-scheme: some other signature's number.
  for (const scheme of [2, 3, 4, 0x0100, 0x0101, 0xffff]) assert.equal(why(edit((_, v) => v.setUint16(0x30, scheme, true))), 'wrong-scheme', String(scheme))

  // bad-key
  for (const bad of ['', '0x', 'A1B2C3D4E5F6071', 'A1B2C3D4E5F607180', 'A1B2C3D4E5F6071G', 'A1B2 C3D4 E5F6 0718', '0x0xA1B2C3D4E5F60718', 'a1b2c3d4-e5f60718']) assert.equal(why(good, bad), 'bad-key', JSON.stringify(bad))
  for (const bad of [null, undefined, 0xa1b2c3d4, ['A1B2C3D4E5F60718']]) assert.deepEqual(checkSongListSignature(good, bad as unknown as string), { ok: false, why: 'bad-key' }, String(bad))

  // wrong-signature
  assert.equal(why(good, 'A1B2C3D4E5F60719'), 'wrong-signature') // another iPod's key
  assert.equal(why(good, '0000000000000000'), 'wrong-signature')
  assert.equal(why(edit((db) => db.fill(0, 0x58, 0x6c))), 'wrong-signature') // scheme 1, nothing there
  assert.equal(why(edit((db) => db.set(unhex(CASE.c.hash58), 0x58))), 'wrong-signature') // another list's signature
  assert.equal(why(edit((db) => { db[good.length - 1] ^= 0xff })), 'wrong-signature')
})

// ── (c) One bit ──────────────────────────────────────────────────────────────

/** What one changed bit must do to a list that checked out. `len` is the file's length. */
function afterOneBit(byte: number, bit: number, len: number): string {
  const headerLength = Math.min(0xf4, len)
  if (byte < 4) return 'not-a-song-list'
  if (byte < 8) {
    const now = (headerLength ^ (1 << (8 * (byte - 4) + bit))) >>> 0
    return now < 0x6c ? 'header-too-short' : now > len ? 'not-a-song-list' : 'wrong-signature'
  }
  if (byte < 12) return 'not-a-song-list'
  // The two fields the signature leaves out (the C zeroes them): nothing notices.
  if ((byte >= 0x18 && byte < 0x20) || (byte >= 0x32 && byte < 0x46)) return 'ok'
  if (byte === 0x30 || byte === 0x31) return byte === 0x30 && bit === 0 ? 'not-signed' : 'wrong-scheme'
  return 'wrong-signature'
}

test('one changed bit anywhere in the list: refused, except in the 28 bytes the signature leaves out', () => {
  for (const c of [CASE.a, CASE.b, CASE.f]) {
    const good = asTheCSignedIt(c)
    const seen = new Map<string, number>()
    for (let byte = 0; byte < good.length; byte++) {
      for (let bit = 0; bit < 8; bit++) {
        const r = checkSongListSignature(flipped(good, byte, bit), c.guid)
        const got = r.ok ? 'ok' : r.why
        assert.equal(got, afterOneBit(byte, bit, good.length), `case ${c.name} byte 0x${byte.toString(16)} bit ${bit}`)
        seen.set(got, (seen.get(got) ?? 0) + 1)
      }
    }
    // 8 bytes at 0x18 and 20 at 0x32, and not one bit more, get through.
    assert.equal(seen.get('ok'), 28 * 8, `case ${c.name}`)
    assert.equal(seen.get('not-signed'), 1, `case ${c.name}`)
    assert.equal(seen.get('wrong-scheme'), 15, `case ${c.name}`)
  }
})

test('one changed bit in the stored signature: refused', () => {
  for (const c of ORACLE.signed) {
    const good = asTheCSignedIt(c)
    for (let i = 0; i < 160; i++) {
      assert.deepEqual(checkSongListSignature(flipped(good, 0x58 + (i >> 3), i & 7), c.guid), { ok: false, why: 'wrong-signature' }, `case ${c.name} bit ${i}`)
    }
  }
})

test('one changed bit in the key: refused whenever the C gives another key for it', () => {
  // The C gave another key for all 64 single-bit changes of this GUID.
  const guid = 'A1B2C3D4E5F60718'
  assert.equal(ORACLE.flipsWithAnotherKey[guid], 64)
  const good = asTheCSignedIt(CASE.f)
  const bytes = unhex(guid)
  for (let i = 0; i < 64; i++) {
    const other = Buffer.from(flipped(bytes, i >> 3, i & 7)).toString('hex')
    assert.deepEqual(checkSongListSignature(good, other), { ok: false, why: 'wrong-signature' }, other)
    assert.notEqual(hex(hash58Key(other)), hex(hash58Key(guid)), other)
  }
  // And for none of the 64 changes of sixteen zeros: each still has a zero in every pair.
  assert.equal(ORACLE.flipsWithAnotherKey['0000000000000000'], 0)
  const zeros = asTheCSignedIt(CASE.d)
  for (let i = 0; i < 64; i++) {
    const other = Buffer.from(flipped(new Uint8Array(8), i >> 3, i & 7)).toString('hex')
    assert.deepEqual(checkSongListSignature(zeros, other), { ok: true }, other)
  }
})

test('one changed bit in the key bytes themselves changes the signature', () => {
  // The 20 key bytes go straight into the HMAC, so this is HMAC's own property; held anyway.
  const db = madeUpSongList(CASE.f.len, CASE.f.seed)
  const a = hex(hash58Of(db, 'A1B2C3D4E5F60718'))
  const b = hex(hash58Of(db, 'A1B2C3D4E5F60719'))
  assert.equal(a, CASE.f.hash58)
  assert.notEqual(a, b)
})

// ── It never writes ──────────────────────────────────────────────────────────

test('checking changes nothing it is given, a Buffer included', () => {
  for (const c of [CASE.b, CASE.e]) {
    const unsigned = madeUpSongList(c.len, c.seed)
    const signed = asTheCSignedIt(c)
    // Buffer.from(arrayBuffer) shares memory: a write through one shows in the other.
    for (const [label, bytes] of [['unsigned', unsigned], ['signed', signed]] as const) {
      const before = sha1(bytes)
      const asBuffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const frozenCopy = Uint8Array.from(bytes)
      hash58Of(bytes, c.guid)
      hash58Of(asBuffer, c.guid)
      checkSongListSignature(bytes, c.guid)
      checkSongListSignature(asBuffer, c.guid)
      checkSongListSignature(asBuffer, 'FFFFFFFFFFFFFFFF')
      assert.equal(sha1(bytes), before, `${c.name} ${label}`)
      assert.deepEqual(bytes, frozenCopy, `${c.name} ${label}`)
    }
    // A Buffer gives the Uint8Array's answer.
    const buf = Buffer.from(signed)
    assert.deepEqual(checkSongListSignature(buf, c.guid), { ok: true })
    assert.equal(hex(hash58Of(Buffer.from(unsigned), c.guid)), c.hash58)
  }
  // A view into a larger buffer is read from its own start.
  const signed = asTheCSignedIt(CASE.c)
  const wide = new Uint8Array(signed.length + 64).fill(0xee)
  wide.set(signed, 32)
  assert.deepEqual(checkSongListSignature(wide.subarray(32, 32 + signed.length), CASE.c.guid), { ok: true })
})

// ── (d) Which key ────────────────────────────────────────────────────────────

const APPLE = 0x05ac
const NO_SYSINFO: IpodSysInfo = parseSysInfo('')
const sysWith = (firewireGuid: string | null, serial: string | null = null): IpodSysInfo => ({ ...NO_SYSINFO, firewireGuid, serial })
const usbWith = (serial: string | null, vendorId: number | null | 'absent' = APPLE): IpodUsbFacts => (
  vendorId === 'absent' ? { vendor: 'Apple Inc.', productId: 0x1261, serial } : { vendor: 'made up', vendorId, productId: 0x1261, serial }
)

test('a GUID is 16 hex digits and nothing else', () => {
  const yes: Array<[string, string]> = [
    ['0123456789ABCDEF', '0123456789ABCDEF'],
    ['0123456789abcdef', '0123456789ABCDEF'],
    ['0x0123456789abcdef', '0123456789ABCDEF'],
    ['0X0123456789ABCDef', '0123456789ABCDEF'],
    ['  0x0123456789ABCDEF\n', '0123456789ABCDEF'],
    ['0000000000000000', '0000000000000000'],
    ['FFFFFFFFFFFFFFFF', 'FFFFFFFFFFFFFFFF'],
  ]
  for (const [raw, guid] of yes) assert.equal(firewireGuid16(raw), guid, JSON.stringify(raw))
  const no: unknown[] = [
    '', ' ', '0x', '0123456789ABCDE', '0123456789ABCDEF0', '0x0123456789ABCDE', '0x0123456789ABCDEF0', '0123456789AB', '0123456789ABCDEF0011',
    '0123456789ABCDEG', '0123 4567 89AB CDEF', '01234567-89ABCDEF', '0x0x0123456789ABCDEF', 'x0123456789ABCDEF', '00x123456789ABCDEF',
    '0123456789ABCDEF\n0123456789ABCDEF', '０１２３４５６７８９ＡＢＣＤＥＦ', '+123456789ABCDEF0', '0x 0123456789ABCDEF',
    null, undefined, 0x0123456789abcdef, 81985529216486895n, ['0123456789ABCDEF'], { guid: '0123456789ABCDEF' },
  ]
  for (const raw of no) assert.equal(firewireGuid16(raw), null, String(raw))
})

test('which key signs: the table', () => {
  const G = '0123456789ABCDEF'
  const H = 'FEDCBA9876543210'
  const ok = (guid: string) => ({ ok: true, guid })
  const no = (why: string) => ({ ok: false, why })
  const rows: Array<[string, IpodSysInfo | null, IpodUsbFacts | null, unknown]> = [
    // Nothing states one.
    ['nothing read', null, null, no('no-key')],
    ['an empty SysInfo, no USB', NO_SYSINFO, null, no('no-key')],
    ['an empty FirewireGuid line', sysWith(''), null, no('no-key')],
    ['a FirewireGuid of spaces', sysWith('   '), null, no('no-key')],
    ['an Apple USB device with no serial', NO_SYSINFO, usbWith(null), no('no-key')],
    ['an Apple USB device with a blank serial', NO_SYSINFO, usbWith('  '), no('no-key')],
    ['only the serial printed on the case, even 16 hex digits long', sysWith(null, G), null, no('no-key')],

    // One source.
    ['SysInfo alone', sysWith(G), null, ok(G)],
    ['SysInfo alone, 0x and lower case', sysWith('0x0123456789abcdef'), null, ok(G)],
    ['SysInfo alone, 0X', sysWith('0X0123456789ABCDEF'), null, ok(G)],
    ['SysInfo as parsed from its file', parseSysInfo('ModelNumStr: xB029\nFirewireGuid: 0x0123456789ABCDEF\n'), null, ok(G)],
    ['USB alone, SysInfo empty (the shape of a Classic with a 0-byte SysInfo)', NO_SYSINFO, usbWith(G), ok(G)],
    ['USB alone, lower case, no SysInfo at all', null, usbWith('0123456789abcdef'), ok(G)],
    ['sixteen zeros are a failed read, not a GUID', sysWith('0000000000000000'), null, no('bad-key')],

    // Two sources.
    ['both, the same', sysWith(G), usbWith(G), ok(G)],
    ['both, the same written two ways', sysWith('0x0123456789abcdef'), usbWith('0123456789ABCDEF'), ok(G)],
    ['both, different', sysWith(G), usbWith(H), no('sources-disagree')],
    ['both, one digit apart', sysWith(G), usbWith('0123456789ABCDEE'), no('sources-disagree')],
    ['both, different GUIDs that give one key', sysWith('0203050711131719'), usbWith('0302050711131719'), no('sources-disagree')],

    // Something is there and is not a GUID.
    ['SysInfo one digit short', sysWith('0123456789ABCDE'), null, no('bad-key')],
    ['SysInfo one digit long', sysWith('0123456789ABCDEF0'), null, no('bad-key')],
    ['SysInfo 12 digits (never padded)', sysWith('0123456789AB'), null, no('bad-key')],
    ['SysInfo 20 digits (never cut)', sysWith('0123456789ABCDEF0011'), null, no('bad-key')],
    ['SysInfo not hex', sysWith('0123456789ABCDEG'), null, no('bad-key')],
    ['SysInfo with spaces inside', sysWith('0123 4567 89AB CDEF'), null, no('bad-key')],
    ['SysInfo just 0x', sysWith('0x'), null, no('bad-key')],
    ['a 1st-generation iPod\'s 4-byte value, had it been read', sysWith('0x00123ABC'), null, no('bad-key')],
    ['USB serial not a GUID', NO_SYSINFO, usbWith('MADEUP12345'), no('bad-key')],
    ['SysInfo good, USB serial not a GUID', sysWith(G), usbWith('0123456789ABCDE'), no('bad-key')],
    ['SysInfo not a GUID, USB good', sysWith('0123456789ABCDE'), usbWith(G), no('bad-key')],
    ['both not GUIDs', sysWith('nope'), usbWith('nope'), no('bad-key')],
    ['a FirewireGuid that is not text', sysWith(0x0123456789 as unknown as string), usbWith(G), no('bad-key')],

    // Not an Apple device: it supplies nothing, good or bad.
    ['another vendor\'s device with a GUID-shaped serial', NO_SYSINFO, usbWith(G, 0x0781), no('no-key')],
    ['another vendor\'s device, SysInfo good', sysWith(G), usbWith(H, 0x0781), ok(G)],
    ['another vendor\'s device with a junk serial, SysInfo good', sysWith(G), usbWith('MADEUP12345', 0x0781), ok(G)],
    ['a device whose vendor id is unknown', NO_SYSINFO, usbWith(G, null), no('no-key')],
    ['a device whose report has no vendor id', NO_SYSINFO, usbWith(G, 'absent'), no('no-key')],
    ['a device whose vendor id is unknown, SysInfo differs', sysWith(H), usbWith(G, null), ok(H)],
    ['vendor id 0', NO_SYSINFO, usbWith(G, 0), no('no-key')],
  ]
  for (const [label, sysInfo, usb, want] of rows) assert.deepEqual(signingKeyFor({ sysInfo, usb }), want, label)
  // Whatever it accepts is 16 upper-case hex digits, and a key can be made from it.
  for (const [label, sysInfo, usb] of rows) {
    const r = signingKeyFor({ sysInfo, usb })
    if (!r.ok) continue
    assert.match(r.guid, /^[0-9A-F]{16}$/, label)
    assert.notEqual(hash58Key(r.guid), null, label)
  }
})

test('the key the rules hand over checks a list signed for that iPod', () => {
  const key = signingKeyFor({ sysInfo: NO_SYSINFO, usb: usbWith('a1b2c3d4e5f60718') })
  assert.deepEqual(key, { ok: true, guid: 'A1B2C3D4E5F60718' })
  if (key.ok) assert.deepEqual(checkSongListSignature(asTheCSignedIt(CASE.f), key.guid), { ok: true })
})

// ── (e) The six committed baselines ──────────────────────────────────────────

test('the six baseline song lists read as not signed', () => {
  const dir = new URL('../../../core/tests/fixtures/devices/', import.meta.url)
  const ipods = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  assert.deepEqual(ipods, ['gen1', 'ibandcamp', 'indiesleaze', 'original', 'punkpod', 'y2kpod'])
  for (const ipod of ipods) {
    const db = gunzipSync(readFileSync(new URL(`${ipod}/iTunesDB.gz`, dir)))
    assert.deepEqual(checkSongListSignature(db, 'A1B2C3D4E5F60718'), { ok: false, why: 'not-signed' }, ipod)
    // Scheme 0 and twenty zero bytes where a signature would be.
    assert.equal(db.readUInt16LE(0x30), 0, ipod)
    assert.ok(db.subarray(0x58, 0x6c).every((b) => b === 0), ipod)
    // They are whole song lists a signature could be worked out for; they just carry none.
    assert.equal(hash58Of(db, 'A1B2C3D4E5F60718')?.length, 20, ipod)
  }
})

// ── Nothing is switched on ───────────────────────────────────────────────────

test('the Classic is still refused: a checker is not a signer', () => {
  assert.deepEqual(IPOD_CAPABILITIES.classic.database.songListSignature, { scheme: 'hash58', implemented: false })
  assert.equal(IPOD_CAPABILITIES.classic.support, 'unsupported')
})
