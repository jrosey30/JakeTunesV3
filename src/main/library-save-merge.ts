/**
 * A library save that finds library.json changed under it keeps its edits
 * (2026-11-29).
 *
 * save-library refuses to write over a library.json someone else wrote since
 * this app last read it (the "12 vanished songs" guard, index.ts). On a
 * refusal the renderer reloads the disk copy, and that reload put every field
 * back to what the disk said: the edit that started the save (a rating, a
 * play, a tag fix, a song added on this Mac) was gone, and nothing said so.
 * The usage log had 45 of these in a week, all on homemini's app, where the
 * vault pull refreshes library.json every minute.
 *
 * Now the save is merged onto the fresh copy instead, three ways:
 *   base   = library.json as this app last read or wrote it (what the renderer started from),
 *   mine   = what the renderer asked to save,
 *   theirs = library.json now.
 * A field this Mac changed (mine ≠ base) is put on their row; every other
 * field stays theirs. A song added here (in mine, not in base) is added; a
 * song deleted here (in base, not in mine) is deleted; a song the other
 * writer added or deleted stays that way. The playlists are this Mac's only
 * if it changed them. The merged library then goes through every guard a
 * save has (the shrink refusal, the unlink cap, the hash check), and the
 * renderer reloads it, so it shows the other writer's changes too.
 *
 * Anything that can't be merged safely (no base, a row with no id, a
 * file that won't parse) is null: the save is refused as before.
 */

type Row = Record<string, unknown>

export interface LibraryDoc {
  tracks: unknown[]
  playlists: unknown[]
}

export interface MergedSave extends LibraryDoc {
  /** Songs on which at least one of this Mac's fields was put. */
  reapplied: number
  /** Songs added here and kept. */
  added: number
  /** Songs deleted here and deleted from theirs too. */
  removed: number
  /** Songs this Mac edited that the other writer deleted (they stay deleted). */
  goneElsewhere: number
  /** this Mac's playlists were kept (it changed them). */
  playlistsMine: boolean
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function byId(rows: unknown[]): Map<string, Row> | null {
  const out = new Map<string, Row>()
  for (const r of rows) {
    if (!r || typeof r !== 'object') return null
    const id = (r as Row).id
    if ((typeof id !== 'number' && typeof id !== 'string') || id === '') return null
    const key = String(id)
    if (out.has(key)) return null   // a duplicate id: no telling which row an edit meant
    out.set(key, r as Row)
  }
  return out
}

/** A parsed library.json's tracks and playlists, or null when it isn't one. */
export function parseLibraryDoc(raw: string | null | undefined): LibraryDoc | null {
  if (typeof raw !== 'string' || !raw) return null
  try {
    const doc = JSON.parse(raw) as { tracks?: unknown; playlists?: unknown } | null
    if (!doc || !Array.isArray(doc.tracks)) return null
    return { tracks: doc.tracks, playlists: Array.isArray(doc.playlists) ? doc.playlists : [] }
  } catch {
    return null
  }
}

export function mergeSaveOverExternal(base: LibraryDoc | null, mine: LibraryDoc, theirs: LibraryDoc | null): MergedSave | null {
  if (!base || !theirs) return null
  const b = byId(base.tracks)
  const m = byId(mine.tracks)
  const t = byId(theirs.tracks)
  if (!b || !m || !t) return null
  const tracks: Row[] = []
  let reapplied = 0, removed = 0, goneElsewhere = 0
  for (const [id, row] of t) {
    const was = b.get(id)
    const now = m.get(id)
    if (!now) {
      // Deleted here (it was in base): deleted there too. Never in base: theirs, kept.
      if (was) { removed++; continue }
      tracks.push(row)
      continue
    }
    if (!was) {
      // Both sides have a song base never had: the other writer's row stands.
      tracks.push(row)
      continue
    }
    let out: Row | null = null
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (same(now[key], was[key])) continue
      out ??= { ...row }
      if (now[key] === undefined) delete out[key]
      else out[key] = now[key]
    }
    if (out) reapplied++
    tracks.push(out ?? row)
  }
  let added = 0
  for (const [id, row] of m) {
    if (t.has(id)) continue
    const was = b.get(id)
    if (!was) { tracks.push(row); added++; continue }
    // The other writer deleted it: it stays deleted, edited here or not.
    if (!same(row, was)) goneElsewhere++
  }
  const playlistsMine = !same(mine.playlists, base.playlists)
  return { tracks, playlists: playlistsMine ? mine.playlists : theirs.playlists, reapplied, added, removed, goneElsewhere, playlistsMine }
}
