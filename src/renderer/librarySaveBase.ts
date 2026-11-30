// The list a library save was built on (2026-11-29), so a save refused for
// another writer's changes can put its edits on the fresh copy instead of
// losing them (common/library-edit-merge.ts; main/library-save-base.ts).
//
// The base is the renderer's own rows at the last point it agreed with disk:
// the state a load produced (adopted from the next tracks state, so a reload's
// partial UPDATE_TRACKS is in it exactly as on screen), or the list of a save
// that landed. Saves carry it and its number; main refuses a save whose number
// is older than a read that brought in another writer's changes.
import { mergeLibraryEdits, type LibraryEditMerge } from '../common/library-edit-merge.ts'

export interface SaveBase<T> { base: readonly T[] | null; baseSeq: number | undefined }

export function createLibrarySaveBase<T extends object>() {
  let agreed: readonly T[] | null = null
  let agreedSeq = 0
  let adoptNext: { seq: number; notOnDisk: Set<string> } | null = null
  let reload: Promise<unknown> | null = null
  /** A row kept on screen that disk doesn't have yet (a just-rescued import) is not in the base: it stays an add. */
  const onDisk = (tracks: readonly T[], notOnDisk: Set<string>): readonly T[] =>
    notOnDisk.size ? tracks.filter((t) => !notOnDisk.has(String((t as { id?: unknown }).id))) : tracks
  return {
    /** A load's result is about to be dispatched: the next tracks state is the base. */
    adoptNextState(seq: number | undefined, notOnDisk: ReadonlyArray<number | string> = []): void {
      adoptNext = { seq: seq ?? 0, notOnDisk: new Set(notOnDisk.map(String)) }
    },
    /** Every tracks state (before anything saves it). */
    noteState(tracks: readonly T[]): void {
      if (!adoptNext) return
      agreed = onDisk(tracks, adoptNext.notOnDisk)
      agreedSeq = adoptNext.seq
      adoptNext = null
    },
    /** This list is already what disk holds (a reload with nothing to change). */
    setBase(tracks: readonly T[], seq: number | undefined, notOnDisk: ReadonlyArray<number | string> = []): void {
      agreed = onDisk(tracks, new Set(notOnDisk.map(String)))
      agreedSeq = seq ?? 0
      adoptNext = null
    },
    forSave(): SaveBase<T> { return { base: agreed, baseSeq: agreedSeq > 0 ? agreedSeq : undefined } },
    /** A save landed: its list is the base, unless a newer read is already on its way in. */
    landed(tracks: readonly T[], seq: number | undefined): void {
      if (adoptNext || typeof seq !== 'number' || seq <= agreedSeq) return
      agreed = tracks
      agreedSeq = seq
    },
    /** The external-change reload in flight, so a conflict's merge goes after it. */
    reloading(p: Promise<unknown>): void { reload = p; void p.finally(() => { if (reload === p) reload = null }).catch(() => undefined) },
    afterReload(): Promise<void> { return (reload ?? Promise.resolve()).then(() => undefined, () => undefined) },
    /**
     * A save was refused for another writer's changes: put its edits on `theirs`.
     * null = nothing to dispatch (no base, nothing edited, or not safe to merge: the refusal stands).
     */
    mergeRefused(save: SaveBase<T> & { tracks: readonly T[] }, theirs: readonly T[], theirsSeq: number | undefined): LibraryEditMerge<T> | null {
      const m = mergeLibraryEdits(save.base, save.tracks, theirs)
      if (!m || (m.reapplied === 0 && m.added === 0 && m.removed === 0)) return null
      // theirs, as read, is the base of the merged list: its untouched rows are the same objects.
      agreed = theirs
      agreedSeq = theirsSeq ?? 0
      adoptNext = null
      return m
    },
  }
}
