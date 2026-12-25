/**
 * Which library rows the dead-track scan and remove may name.
 *
 * Song 0 is a song. A blank id is never that song (common/song-id.ts).
 * `Number(t.id || 0)` turned a row with no id into song 0, so a missing
 * broken row made the first song look dead and remove deleted it.
 *
 * Electron-free (__tests__/dead-track-ids.test.ts).
 */
import { toSongId } from '../common/song-id.ts'
import type { VerifyTrackInput } from './sync-engine/index.ts'

export interface DeadLibraryRow {
  id: number
  title: string
  artist: string
  path: string
}

/** Verify inputs for rows that have a song id. A blank id is left out. */
export function deadTrackVerifyInputs(tracks: ReadonlyArray<Record<string, unknown>>): VerifyTrackInput[] {
  const out: VerifyTrackInput[] = []
  for (const t of tracks) {
    const id = toSongId(t.id)
    if (id === null) continue
    out.push({
      id,
      path: String(t.path || ''),
      duration: Number(t.duration || 0),
      audioFingerprint: typeof t.audioFingerprint === 'string' ? t.audioFingerprint : undefined,
    })
  }
  return out
}

/** Rows whose song id is in `deadIds`. A blank id is never song 0. */
export function deadLibraryRows(
  tracks: ReadonlyArray<Record<string, unknown>>,
  deadIds: ReadonlySet<number>,
): DeadLibraryRow[] {
  const out: DeadLibraryRow[] = []
  for (const t of tracks) {
    const id = toSongId(t.id)
    if (id === null || !deadIds.has(id)) continue
    out.push({
      id,
      title: String(t.title || ''),
      artist: String(t.artist || ''),
      path: String(t.path || ''),
    })
  }
  return out
}

/** Keep every row whose song id is not dead. A blank id is kept: it is not song 0. */
export function keepLiveLibraryRows<T extends Record<string, unknown>>(
  tracks: ReadonlyArray<T>,
  deadIds: ReadonlySet<number>,
): T[] {
  return tracks.filter((t) => {
    const id = toSongId(t.id)
    return id === null || !deadIds.has(id)
  })
}
