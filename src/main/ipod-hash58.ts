/**
 * Checks the "hash58" signature of an iPod Classic's song list (Brief 270 D, slice 1).
 *
 * The Classic's firmware reads a song list (iTunesDB) only when its first record, mhbd, says
 * scheme 1 at 0x30 and holds, at 0x58, 20 bytes that are an HMAC-SHA1 of the whole file made
 * with a key worked out from the iPod's FireWire GUID. This file works that signature out and
 * compares it. It never writes: not to a buffer it is given, not to a disk. The signer is
 * another piece of work, and this checker was written without reading it.
 *
 * The computation, its two tables and its 18 fixed bytes are libgpod's itdb_hash58.c, ported
 * line for line (the tables were copied out of the C by a script, not typed):
 *
 *   Copyright (C) 2007 Christophe Fergeau <teuf@gnome.org>
 *
 *   The code in this file is heavily based on the proof-of-concept code written by wtbw
 *
 *   Redistribution and use in source and binary forms, with or without modification, are
 *   permitted provided that the following conditions are met:
 *
 *     1. Redistributions of source code must retain the above copyright notice, this list of
 *        conditions and the following disclaimer.
 *     2. Redistributions in binary form must reproduce the above copyright notice, this list
 *        of conditions and the following disclaimer in the documentation and/or other
 *        materials provided with the distribution.
 *     3. The name of the author may not be used to endorse or promote products derived from
 *        this software without specific prior written permission.
 *
 *   THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES,
 *   INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
 *   PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY DIRECT,
 *   INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 *   LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR
 *   BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
 *   STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
 *   THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 *
 *   iTunes and iPod are trademarks of Apple
 *
 *   This product is not supported/written/published by Apple!
 *
 * What the signature does and does not cover (all of it from the C, each pinned by a test
 * against values the compiled C printed):
 *   - It covers every byte of the file except three fields of mhbd, which are zeroed before
 *     hashing: 8 bytes at 0x18 (the database id), 20 at 0x32 (unknown) and the 20 of the
 *     signature itself at 0x58. A change in the first two is NOT caught by the signature.
 *   - The scheme field at 0x30 is hashed as 1.
 *   - The key uses the GUID's 8 bytes in the order they are written, two at a time, through
 *     their least common multiple (1 when either is 0). So different GUIDs can give one key:
 *     "0203…" and "0302…" do, and every GUID made of pairs with a zero byte gives the same
 *     key as sixteen zeros. A signature that checks out does not prove which GUID made it.
 *
 * It lives in main/, not common/: it needs node:crypto, and no common/ file imports a Node
 * module (the renderer bundles them).
 */
import { createHash, createHmac } from 'node:crypto'
import { firewireGuid16 } from '../common/ipod-signing-key.ts'

// libgpod itdb_hash58.c table1, table2 and fixed. A test runs every pair of bytes a GUID can
// hold through hash58Key and holds the result to the compiled C's, which reads every entry of
// both tables.
const TABLE1 = Uint8Array.from([
  0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76,
  0xCA, 0x82, 0xC9, 0x7D, 0xFA, 0x59, 0x47, 0xF0, 0xAD, 0xD4, 0xA2, 0xAF, 0x9C, 0xA4, 0x72, 0xC0,
  0xB7, 0xFD, 0x93, 0x26, 0x36, 0x3F, 0xF7, 0xCC, 0x34, 0xA5, 0xE5, 0xF1, 0x71, 0xD8, 0x31, 0x15,
  0x04, 0xC7, 0x23, 0xC3, 0x18, 0x96, 0x05, 0x9A, 0x07, 0x12, 0x80, 0xE2, 0xEB, 0x27, 0xB2, 0x75,
  0x09, 0x83, 0x2C, 0x1A, 0x1B, 0x6E, 0x5A, 0xA0, 0x52, 0x3B, 0xD6, 0xB3, 0x29, 0xE3, 0x2F, 0x84,
  0x53, 0xD1, 0x00, 0xED, 0x20, 0xFC, 0xB1, 0x5B, 0x6A, 0xCB, 0xBE, 0x39, 0x4A, 0x4C, 0x58, 0xCF,
  0xD0, 0xEF, 0xAA, 0xFB, 0x43, 0x4D, 0x33, 0x85, 0x45, 0xF9, 0x02, 0x7F, 0x50, 0x3C, 0x9F, 0xA8,
  0x51, 0xA3, 0x40, 0x8F, 0x92, 0x9D, 0x38, 0xF5, 0xBC, 0xB6, 0xDA, 0x21, 0x10, 0xFF, 0xF3, 0xD2,
  0xCD, 0x0C, 0x13, 0xEC, 0x5F, 0x97, 0x44, 0x17, 0xC4, 0xA7, 0x7E, 0x3D, 0x64, 0x5D, 0x19, 0x73,
  0x60, 0x81, 0x4F, 0xDC, 0x22, 0x2A, 0x90, 0x88, 0x46, 0xEE, 0xB8, 0x14, 0xDE, 0x5E, 0x0B, 0xDB,
  0xE0, 0x32, 0x3A, 0x0A, 0x49, 0x06, 0x24, 0x5C, 0xC2, 0xD3, 0xAC, 0x62, 0x91, 0x95, 0xE4, 0x79,
  0xE7, 0xC8, 0x37, 0x6D, 0x8D, 0xD5, 0x4E, 0xA9, 0x6C, 0x56, 0xF4, 0xEA, 0x65, 0x7A, 0xAE, 0x08,
  0xBA, 0x78, 0x25, 0x2E, 0x1C, 0xA6, 0xB4, 0xC6, 0xE8, 0xDD, 0x74, 0x1F, 0x4B, 0xBD, 0x8B, 0x8A,
  0x70, 0x3E, 0xB5, 0x66, 0x48, 0x03, 0xF6, 0x0E, 0x61, 0x35, 0x57, 0xB9, 0x86, 0xC1, 0x1D, 0x9E,
  0xE1, 0xF8, 0x98, 0x11, 0x69, 0xD9, 0x8E, 0x94, 0x9B, 0x1E, 0x87, 0xE9, 0xCE, 0x55, 0x28, 0xDF,
  0x8C, 0xA1, 0x89, 0x0D, 0xBF, 0xE6, 0x42, 0x68, 0x41, 0x99, 0x2D, 0x0F, 0xB0, 0x54, 0xBB, 0x16,
])

const TABLE2 = Uint8Array.from([
  0x52, 0x09, 0x6A, 0xD5, 0x30, 0x36, 0xA5, 0x38, 0xBF, 0x40, 0xA3, 0x9E, 0x81, 0xF3, 0xD7, 0xFB,
  0x7C, 0xE3, 0x39, 0x82, 0x9B, 0x2F, 0xFF, 0x87, 0x34, 0x8E, 0x43, 0x44, 0xC4, 0xDE, 0xE9, 0xCB,
  0x54, 0x7B, 0x94, 0x32, 0xA6, 0xC2, 0x23, 0x3D, 0xEE, 0x4C, 0x95, 0x0B, 0x42, 0xFA, 0xC3, 0x4E,
  0x08, 0x2E, 0xA1, 0x66, 0x28, 0xD9, 0x24, 0xB2, 0x76, 0x5B, 0xA2, 0x49, 0x6D, 0x8B, 0xD1, 0x25,
  0x72, 0xF8, 0xF6, 0x64, 0x86, 0x68, 0x98, 0x16, 0xD4, 0xA4, 0x5C, 0xCC, 0x5D, 0x65, 0xB6, 0x92,
  0x6C, 0x70, 0x48, 0x50, 0xFD, 0xED, 0xB9, 0xDA, 0x5E, 0x15, 0x46, 0x57, 0xA7, 0x8D, 0x9D, 0x84,
  0x90, 0xD8, 0xAB, 0x00, 0x8C, 0xBC, 0xD3, 0x0A, 0xF7, 0xE4, 0x58, 0x05, 0xB8, 0xB3, 0x45, 0x06,
  0xD0, 0x2C, 0x1E, 0x8F, 0xCA, 0x3F, 0x0F, 0x02, 0xC1, 0xAF, 0xBD, 0x03, 0x01, 0x13, 0x8A, 0x6B,
  0x3A, 0x91, 0x11, 0x41, 0x4F, 0x67, 0xDC, 0xEA, 0x97, 0xF2, 0xCF, 0xCE, 0xF0, 0xB4, 0xE6, 0x73,
  0x96, 0xAC, 0x74, 0x22, 0xE7, 0xAD, 0x35, 0x85, 0xE2, 0xF9, 0x37, 0xE8, 0x1C, 0x75, 0xDF, 0x6E,
  0x47, 0xF1, 0x1A, 0x71, 0x1D, 0x29, 0xC5, 0x89, 0x6F, 0xB7, 0x62, 0x0E, 0xAA, 0x18, 0xBE, 0x1B,
  0xFC, 0x56, 0x3E, 0x4B, 0xC6, 0xD2, 0x79, 0x20, 0x9A, 0xDB, 0xC0, 0xFE, 0x78, 0xCD, 0x5A, 0xF4,
  0x1F, 0xDD, 0xA8, 0x33, 0x88, 0x07, 0xC7, 0x31, 0xB1, 0x12, 0x10, 0x59, 0x27, 0x80, 0xEC, 0x5F,
  0x60, 0x51, 0x7F, 0xA9, 0x19, 0xB5, 0x4A, 0x0D, 0x2D, 0xE5, 0x7A, 0x9F, 0x93, 0xC9, 0x9C, 0xEF,
  0xA0, 0xE0, 0x3B, 0x4D, 0xAE, 0x2A, 0xF5, 0xB0, 0xC8, 0xEB, 0xBB, 0x3C, 0x83, 0x53, 0x99, 0x61,
  0x17, 0x2B, 0x04, 0x7E, 0xBA, 0x77, 0xD6, 0x26, 0xE1, 0x69, 0x14, 0x63, 0x55, 0x21, 0x0C, 0x7D,
])

const FIXED = Uint8Array.from([
  0x67, 0x23, 0xFE, 0x30, 0x45, 0x33, 0xF8, 0x90, 0x99,
  0x21, 0x07, 0xC1, 0xD0, 0x12, 0xB2, 0xA1, 0x07, 0x81,
])

/** Where the signature lives in mhbd (libgpod's MhbdHeader; itdb_itunesdb.c writes the same). */
export const HASH58_LAYOUT = {
  /** A song list shorter than this has no room for the signature (itdb_hash58.c: 0x6c). */
  minLength: 0x6c,
  dbId: { at: 0x18, length: 8 },
  scheme: { at: 0x30, length: 2 },
  unknown0x32: { at: 0x32, length: 20 },
  signature: { at: 0x58, length: 20 },
} as const

/** The scheme field's value for hash58 (libgpod ITDB_CHECKSUM_HASH58), little-endian at 0x30. */
export const HASH58_SCHEME = 1

function gcd(a: number, b: number): number {
  for (;;) {
    a = a % b
    if (a === 0) return b
    b = b % a
    if (b === 0) return a
  }
}

function lcm(a: number, b: number): number {
  if (a === 0 || b === 0) return 1
  return (a * b) / gcd(a, b)
}

/**
 * The HMAC key for an iPod's GUID: 20 bytes (libgpod pads them to 64 with zeros, which is what
 * HMAC does with a short key). null unless the GUID is exactly 16 hex digits
 * (common/ipod-signing-key.ts firewireGuid16).
 */
export function hash58Key(guidHex: string): Uint8Array | null {
  const guid = firewireGuid16(guidHex)
  if (!guid) return null
  const id = Uint8Array.from({ length: 8 }, (_, i) => parseInt(guid.slice(i * 2, i * 2 + 2), 16))
  const y = new Uint8Array(16)
  for (let i = 0; i < 4; i++) {
    const cur = lcm(id[i * 2], id[i * 2 + 1])
    const hi = (cur & 0xff00) >> 8
    const lo = cur & 0xff
    y[i * 4] = TABLE1[hi]
    y[i * 4 + 1] = TABLE2[hi]
    y[i * 4 + 2] = TABLE1[lo]
    y[i * 4 + 3] = TABLE2[lo]
  }
  return new Uint8Array(createHash('sha1').update(FIXED).update(y).digest())
}

const isSongList = (db: Uint8Array): boolean => db.length >= 4 && db[0] === 0x6d && db[1] === 0x68 && db[2] === 0x62 && db[3] === 0x64 // "mhbd"

/**
 * The 20-byte signature this song list should carry for this GUID. `db` is not changed: the
 * header is copied, the copy's three fields are zeroed and its scheme set to 1, as the C does
 * before hashing. null when the GUID is not 16 hex digits, or `db` does not start with mhbd,
 * or is shorter than 0x6c (the C refuses the same two).
 */
export function hash58Of(db: Uint8Array, guidHex: string): Uint8Array | null {
  const key = hash58Key(guidHex)
  if (!key || !(db instanceof Uint8Array) || !isSongList(db) || db.length < HASH58_LAYOUT.minLength) return null
  const L = HASH58_LAYOUT
  // A copy, never a view: Buffer.slice shares memory with its source.
  const head = Uint8Array.from(db.subarray(0, L.minLength))
  head.fill(0, L.dbId.at, L.dbId.at + L.dbId.length)
  head.fill(0, L.unknown0x32.at, L.unknown0x32.at + L.unknown0x32.length)
  head.fill(0, L.signature.at, L.signature.at + L.signature.length)
  head[L.scheme.at] = HASH58_SCHEME & 0xff
  head[L.scheme.at + 1] = HASH58_SCHEME >> 8
  return new Uint8Array(createHmac('sha1', key).update(head).update(db.subarray(L.minLength)).digest())
}

export type SongListSignatureCheck =
  | { ok: true }
  | { ok: false; why: 'not-a-song-list' | 'header-too-short' | 'not-signed' | 'wrong-scheme' | 'wrong-signature' | 'bad-key' }

const u16 = (db: Uint8Array, at: number): number => db[at] | (db[at + 1] << 8)
const u32 = (db: Uint8Array, at: number): number => (db[at] | (db[at + 1] << 8) | (db[at + 2] << 16) | (db[at + 3] << 24)) >>> 0

/**
 * Does this song list carry the hash58 signature for this GUID? Reads only. The first thing
 * that is wrong is the answer:
 *   'not-a-song-list': it does not start with mhbd; or mhbd's own header length runs past the
 *     end of the file; or the total length mhbd states is not the file's length.
 *   'header-too-short': the file, or mhbd's stated header, ends before 0x6c, where the
 *     signature would end.
 *   'not-signed': the scheme field is 0.
 *   'wrong-scheme': the scheme field is neither 0 nor 1 (another signature, not this one).
 *   'bad-key': the GUID is not exactly 16 hex digits.
 *   'wrong-signature': the 20 bytes at 0x58 are not this file's signature for this GUID.
 * The two length checks on mhbd's own fields are stricter than libgpod, which only writes.
 */
export function checkSongListSignature(db: Uint8Array, guidHex: string): SongListSignatureCheck {
  const L = HASH58_LAYOUT
  if (!(db instanceof Uint8Array) || !isSongList(db)) return { ok: false, why: 'not-a-song-list' }
  if (db.length < L.minLength) return { ok: false, why: 'header-too-short' }
  const headerLength = u32(db, 4)
  if (headerLength < L.minLength) return { ok: false, why: 'header-too-short' }
  if (headerLength > db.length || u32(db, 8) !== db.length) return { ok: false, why: 'not-a-song-list' }
  const scheme = u16(db, L.scheme.at)
  if (scheme === 0) return { ok: false, why: 'not-signed' }
  if (scheme !== HASH58_SCHEME) return { ok: false, why: 'wrong-scheme' }
  const want = hash58Of(db, guidHex)
  if (!want) return { ok: false, why: 'bad-key' }
  for (let i = 0; i < L.signature.length; i++) {
    if (db[L.signature.at + i] !== want[i]) return { ok: false, why: 'wrong-signature' }
  }
  return { ok: true }
}
