/**
 * A library save refused for another writer's changes keeps its edits
 * (2026-11-29).
 *
 * Before: save-library refused ('external-write-conflict', 45 times in a week
 * on homemini's app, where the vault pull rewrites library.json every minute),
 * the renderer reloaded the disk copy, and the reload put every edited field
 * back. The edit that started the save was gone and nothing said so.
 *
 * Now the renderer merges its edits onto the fresh copy, three ways, all in
 * the renderer's own rows:
 *   base   = the list the refused save was built on, as the renderer held it
 *            (after its last load or its last save that landed),
 *   mine   = the list the refused save carried,
 *   theirs = library.json now.
 * base and mine are both the renderer's rows, so "edited here" is exact: a
 * row the reducer never touched is the same object, and a reload's
 * coercions (numbers as strings, '' for a removed field, a now-playing row
 * left alone) are in both and never read as edits. A field changed here goes
 * on their row; every other field stays theirs. A song added here is added,
 * one deleted here is deleted; the other writer's adds and deletes stand.
 *
 * null = not safe to merge, and the refusal stands as before: no base, a row
 * with no id, a duplicate id, or one id added on both sides for two different
 * songs (only the same file path counts as the same song).
 */

type Row = Record<string, unknown>

export interface LibraryEditMerge<T> {
  tracks: T[]
  /** Songs on which at least one field from here was put. */
  reapplied: number
  added: number
  removed: number
  /** Songs edited here that the other writer deleted (they stay deleted). */
  goneElsewhere: number
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Two rows with the same keys and values (strictly: '2' is not 2). */
export function sameRow(a: object, b: object): boolean {
  if (a === b) return true
  const x = a as Row, y = b as Row
  const keys = Object.keys(x)
  if (keys.length !== Object.keys(y).length) return false
  for (const k of keys) if (!(k in y) || !same(x[k], y[k])) return false
  return true
}

function byId<T>(rows: readonly T[]): Map<string, T> | null {
  const out = new Map<string, T>()
  for (const r of rows) {
    if (!r || typeof r !== 'object') return null
    const id = (r as Row).id
    if ((typeof id !== 'number' && typeof id !== 'string') || id === '') return null
    const key = String(id)
    if (out.has(key)) return null
    out.set(key, r)
  }
  return out
}

/** Why a merge couldn't run, for the log. */
export type MergeRefusal = 'no-base' | 'no-fresh-copy' | 'base-ids' | 'mine-ids' | 'theirs-ids' | 'id-added-both-sides'

export function mergeLibraryEdits<T extends object>(
  base: readonly T[] | null | undefined, mine: readonly T[], theirs: readonly T[] | null | undefined,
  onRefuse?: (why: MergeRefusal, id?: string) => void,
): LibraryEditMerge<T> | null {
  const no = (why: MergeRefusal, id?: string): null => { onRefuse?.(why, id); return null }
  if (!base) return no('no-base')
  if (!theirs) return no('no-fresh-copy')
  const b = byId(base)
  if (!b) return no('base-ids')
  const m = byId(mine)
  if (!m) return no('mine-ids')
  const t = byId(theirs)
  if (!t) return no('theirs-ids')
  const tracks: T[] = []
  let reapplied = 0, removed = 0, goneElsewhere = 0
  for (const [id, row] of t) {
    const was = b.get(id)
    const now = m.get(id)
    if (!now) {
      if (was) { removed++; continue }   // deleted here
      tracks.push(row)                    // theirs alone
      continue
    }
    if (!was) {
      // Added on both sides under one id: the same song only if it is the same file.
      const p1 = (now as Row).path, p2 = (row as Row).path
      if (typeof p1 !== 'string' || !p1 || p1 !== p2) return no('id-added-both-sides', id)
      tracks.push(row)
      continue
    }
    if (now === was) { tracks.push(row); continue }
    const w = was as Row, n = now as Row
    let out: Row | null = null
    for (const key of new Set([...Object.keys(w), ...Object.keys(n)])) {
      if (same(n[key], w[key])) continue
      out ??= { ...(row as Row) }
      if (n[key] === undefined) delete out[key]
      else out[key] = n[key]
    }
    if (out) reapplied++
    tracks.push((out ?? row) as T)
  }
  let added = 0
  for (const [id, row] of m) {
    if (t.has(id)) continue
    const was = b.get(id)
    if (!was) { tracks.push(row); added++; continue }
    if (row !== was && !same(row, was)) goneElsewhere++
  }
  return { tracks, reapplied, added, removed, goneElsewhere }
}
