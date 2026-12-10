/**
 * iPod Mini catalog ordering (2026-08-28, Jake: "is there a reason why the
 * artists on the ipod mini, even after successful sync, are not in
 * alphabetical order?").
 *
 * CORRECTION 2026-10-17: the Mini's Music menus DO read the type-52 sort
 * tables — the real defect was db_reader keying them in the wrong numbering
 * (see core/db_reader.py _sort_indices). The physical order below stays:
 * harmless, and conformCatalogIdOrder re-mints ids against it.
 *
 * (Original 8/28 belief:) The Mini's 1.4.1 firmware predates the type-52
 * sort tables the DB writer dutifully builds — it walks the mhit records in
 * PHYSICAL order. We were
 * writing them in library order, so the Artists menu came out 48% shuffled.
 * The fix is not in the writer (core/ is Do-Not-Touch): the engine sorts
 * the track array before handing it over, because mhits are emitted in
 * input order and playlists reference tracks by dbid — reordering the
 * catalog cannot touch playlist order.
 *
 * Sort convention is iTunes': leading articles fold away ("The Beatles"
 * files under B), accents fold BEFORE the strip (Motörhead under M, not
 * after Z — the JAŸ-Z lesson), case ignored. Within an artist: album,
 * then numeric track number, then title.
 *
 * Names in other alphabets (2026-10-13): the fold used to keep only
 * [a-z0-9], so every Hebrew and Cyrillic name sorted as '' — all of them at
 * the top of the Artists menu, their songs interleaved by track number
 * across artists and albums. The shared nameKey keeps every script, so they
 * sort after Z (by code point, as iTunes files them), each artist and album
 * together. Safe for the firmware's binary search: conformCatalogIdOrder
 * re-mints ids AFTER this order is written, whatever the order is.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { nameKey } from '../common/fold-text.ts'

const fold = (s: string): string => nameKey(s)

export function ipodArtistSortKey(name: string): string {
  return fold(name).replace(/^(the|a|an) /, '')
}

export function orderForIpodCatalog<T extends Record<string, unknown>>(tracks: T[]): T[] {
  const key = (t: T): [string, string, number, string] => [
    ipodArtistSortKey(String(t['artist'] || t['albumArtist'] || 'Unknown Artist')),
    fold(String(t['album'] || '')),
    Number(t['trackNumber']) || 0,
    fold(String(t['title'] || '')),
  ]
  // Decorate–sort–undecorate keeps this O(n log n) with stable ties.
  return tracks
    .map((t, i) => ({ t, i, k: key(t) }))
    .sort((a, b) => {
      if (a.k[0] !== b.k[0]) return a.k[0] < b.k[0] ? -1 : 1
      if (a.k[1] !== b.k[1]) return a.k[1] < b.k[1] ? -1 : 1
      if (a.k[2] !== b.k[2]) return a.k[2] - b.k[2]
      if (a.k[3] !== b.k[3]) return a.k[3] < b.k[3] ? -1 : 1
      return a.i - b.i
    })
    .map((x) => x.t)
}

/**
 * Mini 1.4.1 locates every song by BINARY SEARCH over the mhit array keyed
 * on the 32-bit id at mhit+0x10 — records must ascend in id order or
 * lookups silently fail and the song vanishes from About/Shuffle (the
 * 819-of-1000 saga, resolved 2026-09-01: the search model predicted
 * 824/412/1/7 against measured 819/415/1/7 across four catalog orderings,
 * and an id-renumbered card booted 1000/1000). 2004 iTunes kept the
 * invariant by appending records in id-mint order; sorting by artist
 * (orderForIpodCatalog) breaks it. So after the DB writer runs, ids are
 * re-minted ascending in final record order and every playlist mhip ref
 * is remapped to match. The writer itself is core/ (Do-Not-Touch), which
 * is why this is a byte-level post-pass.
 */
const CONFORM_ID_BASE = 10000

/**
 * A signed catalog (an iPod Classic's, ipod-signing.ts) can't be conformed: any
 * byte changed after signing breaks the signature. Its writer already numbers
 * songs in record order, so this only checks, and changes nothing.
 */
export async function checkSignedCatalog(dbPath: string): Promise<
  { ok: true, summary: string } | { ok: false, error: string }
> {
  const data = await readFile(dbPath)
  const tag = (off: number): string => data.toString('latin1', off, off + 4)
  if (data.length < 0x6c || tag(0) !== 'mhbd') return { ok: false, error: 'signed catalog: file is not an iTunesDB' }
  if (data.readUInt16LE(0x30) !== 1) return { ok: false, error: 'signed catalog: it is not signed' }
  const section = data.readUInt32LE(4)
  if (section + 16 > data.length || tag(section) !== 'mhsd' || data.readUInt32LE(section + 12) !== 1) {
    return { ok: false, error: 'signed catalog: the songs are not its first section' }
  }
  const mhlt = section + data.readUInt32LE(section + 4)
  if (mhlt + 12 > data.length || tag(mhlt) !== 'mhlt') return { ok: false, error: 'signed catalog: mhlt not where the header says' }
  const n = data.readUInt32LE(mhlt + 8)
  let p = mhlt + data.readUInt32LE(mhlt + 4)
  let last = 0
  for (let i = 0; i < n; i++) {
    if (p + 0x14 > data.length || tag(p) !== 'mhit') return { ok: false, error: `signed catalog: song ${i + 1}/${n} not found` }
    const id = data.readUInt32LE(p + 0x10)
    if (id <= last) return { ok: false, error: `signed catalog: song ids do not rise (${id} after ${last})` }
    last = id
    p += data.readUInt32LE(p + 8)
  }
  return { ok: true, summary: `signed catalog checked — ${n} songs, ids ascending` }
}

export async function conformCatalogIdOrder(dbPath: string): Promise<
  { ok: true, summary: string } | { ok: false, error: string }
> {
  const data = await readFile(dbPath)
  const u32 = (off: number): number => data.readUInt32LE(off)
  if (data.length < 12 || data.toString('latin1', 0, 4) !== 'mhbd') {
    return { ok: false, error: 'catalog id-order: file is not an iTunesDB (no mhbd)' }
  }
  // Section walk: mhsd type 1 = track list, type 2 = playlists.
  let pos = u32(4)
  let sec1: [number, number] | null = null
  let sec2: [number, number] | null = null
  while (pos < data.length - 16 && data.toString('latin1', pos, pos + 4) === 'mhsd') {
    const stl = u32(pos + 8)
    const styp = u32(pos + 12)
    if (styp === 1) sec1 = [pos, stl]
    if (styp === 2) sec2 = [pos, stl]
    if (stl <= 0) return { ok: false, error: 'catalog id-order: zero-length mhsd' }
    pos += stl
  }
  if (!sec1 || !sec2) return { ok: false, error: 'catalog id-order: missing track or playlist section' }

  // Re-mint mhit ids ascending in file order.
  const mhlt = sec1[0] + u32(sec1[0] + 4)
  if (data.toString('latin1', mhlt, mhlt + 4) !== 'mhlt') {
    return { ok: false, error: 'catalog id-order: mhlt not where the header says' }
  }
  const n = u32(mhlt + 8)
  const idMap = new Map<number, number>()
  let p = mhlt + u32(mhlt + 4)
  for (let i = 0; i < n; i++) {
    if (data.toString('latin1', p, p + 4) !== 'mhit') {
      return { ok: false, error: `catalog id-order: mhit ${i + 1}/${n} not found at chain offset` }
    }
    const oldId = u32(p + 0x10)
    if (idMap.has(oldId)) return { ok: false, error: `catalog id-order: duplicate mhit id ${oldId}` }
    idMap.set(oldId, CONFORM_ID_BASE + i)
    data.writeUInt32LE(CONFORM_ID_BASE + i, p + 0x10)
    p += u32(p + 8)
  }

  // Remap every playlist mhip ref (+0x18) to the new ids.
  let remapped = 0
  let q = sec2[0]
  const end2 = sec2[0] + sec2[1]
  while (q < end2 - 8) {
    const tag = data.toString('latin1', q, q + 4)
    if (tag === 'mhip') {
      const ref = u32(q + 0x18)
      const next = idMap.get(ref)
      if (next === undefined) {
        return { ok: false, error: `catalog id-order: mhip references unknown track id ${ref}` }
      }
      data.writeUInt32LE(next, q + 0x18)
      remapped++
      q += u32(q + 4)
    } else if (tag === 'mhod') {
      q += u32(q + 8)
    } else if (tag === 'mhyp' || tag === 'mhlp') {
      q += u32(q + 4)
    } else {
      q += 4
    }
  }
  await writeFile(dbPath, data)
  return { ok: true, summary: `catalog id-order conformed — ${n} mhits re-minted ascending, ${remapped} playlist refs remapped` }
}
