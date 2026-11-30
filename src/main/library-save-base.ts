/**
 * Which library.json a save was built on (2026-11-29).
 *
 * save-library refuses a save when library.json was written by someone else
 * since this app last read it (index.ts, the "12 vanished songs" guard). Its
 * baseline was the last load-tracks read, which moves the moment main reads
 * the file, before the renderer has put that read on screen. So a save
 * already queued with the renderer's older list passed the check and was
 * written whole over the other writer's changes.
 *
 * Every load-tracks read and every save now gets a number (`seq`). The
 * renderer sends, with each save, the number of the library it built that
 * list on. A save built before a read that brought in another writer's
 * changes is refused like any other conflict, and the renderer merges its
 * edits onto the fresh copy (common/library-edit-merge.ts). A save that sends
 * no number (an older caller) is checked by mtime only, as before.
 */

/** Two mtimes this close are one write (atomic-rename drift, as the watcher's window). */
const SAME_WRITE_MS = 2_000

export interface LibrarySaveBase {
  /** A load-tracks read of a file with this mtime: its number. */
  noteLoad: (mtimeMs: number) => number
  /** A save this app wrote, landing with this mtime: its number. */
  noteSelfWrite: (mtimeMs: number) => number
  /** main itself rewrote library.json, not from a renderer save (remove-dead-tracks): every list built before it is stale. */
  noteMainWrite: (mtimeMs: number) => number
  /** Was this save built before another writer's changes were read? */
  isStale: (baseSeq: unknown) => boolean
}

export function createLibrarySaveBase(): LibrarySaveBase {
  let seq = 0
  /** The newest read that brought in a write that wasn't this app's. */
  let lastExternalSeq = 0
  /** The mtime of the last library.json this app read or wrote. */
  let lastKnownMtime: number | null = null
  return {
    noteLoad(mtimeMs) {
      seq++
      if (lastKnownMtime !== null && Math.abs(mtimeMs - lastKnownMtime) > SAME_WRITE_MS) lastExternalSeq = seq
      lastKnownMtime = mtimeMs
      return seq
    },
    noteSelfWrite(mtimeMs) {
      seq++
      lastKnownMtime = mtimeMs
      return seq
    },
    noteMainWrite(mtimeMs) {
      seq++
      lastExternalSeq = seq
      lastKnownMtime = mtimeMs
      return seq
    },
    isStale(baseSeq) {
      if (typeof baseSeq !== 'number' || !Number.isInteger(baseSeq) || baseSeq <= 0) return false
      return baseSeq < lastExternalSeq
    },
  }
}
