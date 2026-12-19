/**
 * Jake's JUSTIFICATION playlists (2026-10-24): "17-20 songs that i either found
 * or rediscovered on jaketunes that i would never have found on spotify. it is
 * Justification for me having jaketunes". They stay regular playlists (edit,
 * drag, rename, Add to Playlist); the sidebar groups them in their own
 * section, in the order of their numerals: Justification, Justification II,
 * III, "JUSTIFICATION IV: A NEW STREAM", …
 *
 * One playlist since 2026-12-19 (Jake, 2026-12-12: "We should never forget the first 10
 * justifications"): it carries the ten as `editions`, frozen, and each of their songs
 * shows its edition's numeral. Songs added since have none.
 */
import { songIdsFrom } from '../../common/song-id.ts'
import type { PlaylistEdition } from '../types'

export const isJustificationPlaylist = (name: string): boolean => /^\s*justification\b/i.test(name)

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 }

/** 1 for the bare "Justification", the numeral's value after it ("Justification IV" → 4). */
export function justificationOrder(name: string): number {
  const m = /^\s*justification\s+([ivxlc]+)(?![a-z])/i.exec(name)
  if (!m) return 1
  const s = m[1].toLowerCase()
  let total = 0
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]] ?? 0
    const next = ROMAN[s[i + 1] ?? ''] ?? 0
    total += v < next ? -v : v
  }
  return total || 1
}

export function sortJustifications<T extends { name: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => justificationOrder(a.name) - justificationOrder(b.name) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The first ten. No edition is ever added. */
export const EDITION_COUNT = 10

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
export const romanNumeral = (n: number): string => NUMERALS[n - 1] ?? ''

export interface EditionIndex {
  /** Song id → the edition it came from. */
  of: ReadonlyMap<number, number>
  /** Edition → the name its playlist had. */
  names: ReadonlyMap<number, string>
}

/** A playlist's editions, ready for the table; undefined when it has none. A song in two keeps the first. */
export function editionIndex(raw: unknown): EditionIndex | undefined {
  if (!Array.isArray(raw)) return undefined
  const of = new Map<number, number>()
  const names = new Map<number, string>()
  const editions = (raw as Array<Partial<PlaylistEdition> | null>)
    .filter((e): e is PlaylistEdition => !!e && Number.isInteger(e.n) && e.n! >= 1 && e.n! <= EDITION_COUNT)
    .sort((a, b) => a.n - b.n)
  for (const e of editions) {
    names.set(e.n, String(e.name ?? ''))
    for (const id of songIdsFrom(e.trackIds)) if (!of.has(id)) of.set(id, e.n)
  }
  return of.size > 0 ? { of, names } : undefined
}
