// The list a library save was built on (2026-11-29), so neither a refused save
// nor a reload of the disk copy loses this Mac's edits
// (common/library-edit-merge.ts; main/library-save-base.ts).
//
// The base is the renderer's own rows at the last point it agreed with disk:
// the state a load produced, the list of a save that landed, or what a reload
// made of the disk copy. Saves carry it and its number; main refuses a save
// whose number is older than a read that brought in another writer's changes.
//
// A reload of the disk copy (another writer saved, or main removed songs) is
// merged three ways: base → the list on screen (this Mac's edits, saved or
// not) → disk. Before, it copied disk's value over every field that differed,
// which put back an edit made in the second before its save went out, and the
// reverted list then became the base, so the edit was gone for good.
import { mergeLibraryEdits, sameRow, type LibraryEditMerge, type MergeRefusal } from '../common/library-edit-merge.ts'

export interface SaveBase<T> { base: readonly T[] | null; baseSeq: number | undefined }
export type OnMergeRefused = (why: MergeRefusal, id?: string) => void

const idOf = (r: object): string => String((r as { id?: unknown }).id)

export function createLibrarySaveBase<T extends object>() {
  let agreed: readonly T[] | null = null
  let agreedSeq = 0
  let adoptNext: { seq: number; notOnDisk: Set<string> } | null = null
  let reload: Promise<unknown> | null = null
  /** A reload since the last refusal could not merge and put disk's values over the screen's. */
  let reverted = false
  /** A list was dispatched and React hasn't rendered it yet: the App's refs still hold the old one. */
  let rendering = false
  /** A refused save waiting for that render (handled in the tracks effect, on the state itself). */
  let queued: (SaveBase<T> & { tracks: readonly T[] }) | null = null
  /** A row kept on screen that disk doesn't have yet (a just-rescued import) is not in the base: it stays an add. */
  const onDisk = (tracks: readonly T[], notOnDisk: Set<string>): readonly T[] =>
    notOnDisk.size ? tracks.filter((t) => !notOnDisk.has(idOf(t))) : tracks
  return {
    /** A load's result is about to be dispatched as is: the next tracks state is the base. */
    adoptNextState(seq: number | undefined, notOnDisk: ReadonlyArray<number | string> = []): void {
      adoptNext = { seq: seq ?? 0, notOnDisk: new Set(notOnDisk.map(String)) }
      rendering = true
    },
    /** A reload's list is about to be dispatched. */
    willRender(): void { rendering = true },
    renderPending(): boolean { return rendering },
    /** Every tracks state (before anything saves it). */
    noteState(tracks: readonly T[]): void {
      rendering = false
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
      rendering = false
    },
    forSave(): SaveBase<T> { return { base: agreed, baseSeq: agreedSeq > 0 ? agreedSeq : undefined } },
    /** A save landed: its list is the base, unless a newer read is already on its way in. */
    landed(tracks: readonly T[], seq: number | undefined): void {
      if (adoptNext || typeof seq !== 'number' || seq <= agreedSeq) return
      agreed = tracks
      agreedSeq = seq
    },
    /** The external-change reload in flight, so a refusal is handled after it. */
    reloading(p: Promise<unknown>): void { reload = p; void p.finally(() => { if (reload === p) reload = null }).catch(() => undefined) },
    afterReload(): Promise<void> { return (reload ?? Promise.resolve()).then(() => undefined, () => undefined) },

    /**
     * The disk copy, merged with the list on screen. `tracks` is what to show: an
     * unchanged row keeps its object, a row edited here keeps the edit on disk's
     * row, `keepId` (the song playing) keeps its row as shown. The base becomes
     * disk as shown. null = the merge couldn't run (said through `onRefuse`).
     */
    reloadOnto(current: readonly T[], disk: readonly T[], seq: number | undefined, keepId?: unknown, onRefuse?: OnMergeRefused): { tracks: T[]; changed: boolean; merge: LibraryEditMerge<T> } | null {
      const m = mergeLibraryEdits(agreed, current, disk, onRefuse)
      if (!m) return null
      const cur = new Map(current.map((r) => [idOf(r), r]))
      const before = new Map((agreed ?? []).map((r) => [idOf(r), r]))
      const keep = keepId === undefined || keepId === null ? null : String(keepId)
      const tracks: T[] = []
      for (const row of m.tracks) {
        const shown = cur.get(idOf(row))
        if (keep === idOf(row) && shown) { tracks.push(shown); continue }
        tracks.push(shown && sameRow(shown, row) ? shown : row)
      }
      // The base is every row on disk, as shown where the screen shows disk's row: a song deleted
      // here and not yet saved stays in it, so it stays a delete across later reloads.
      const shownNow = new Map(tracks.map((r) => [idOf(r), r]))
      const base: T[] = disk.map((d) => {
        const id = idOf(d)
        if (keep === id && cur.has(id)) return before.get(id) ?? d
        const s = shownNow.get(id)
        return s && sameRow(s, d) ? s : d
      })
      const changed = tracks.length !== current.length || tracks.some((r, i) => r !== current[i])
      agreed = base
      agreedSeq = seq ?? 0
      adoptNext = null
      reverted = false
      return { tracks, changed, merge: m }
    },
    /** A reload couldn't merge and put disk's values on screen: the next refusal re-applies its save's edits. */
    reloadFellBack(): void { reverted = true },

    /**
     * After a save was refused for another writer's changes (and after the reload that
     * refusal set off): the list on screen already holds the save's edits, unless a
     * reload put disk's values over them. Then the save's edits go back on the list on
     * screen (never a fresh read: edits made since stay). null = nothing to dispatch.
     */
    afterRefusal(save: SaveBase<T> & { tracks: readonly T[] }, current: readonly T[], onRefuse?: OnMergeRefused): T[] | null {
      if (!reverted) return null
      reverted = false
      const m = mergeLibraryEdits(save.base, save.tracks, current, onRefuse)
      if (!m || (m.reapplied === 0 && m.added === 0 && m.removed === 0)) return null
      return m.tracks
    },
    /** A refusal that came before the reload's render: handled on the rendered state (takeQueued). */
    queueRefused(save: SaveBase<T> & { tracks: readonly T[] }): void { queued = save },
    /** In the tracks effect, after noteState: a queued refusal, put on the state as rendered. */
    takeQueued(tracks: readonly T[], onRefuse?: OnMergeRefused): T[] | null {
      const s = queued
      queued = null
      return s ? this.afterRefusal(s, tracks, onRefuse) : null
    },
    /** The base is still the one a refused save was built on: a fresh read is needed before saving again. */
    stillOn(baseSeq: number | undefined): boolean { return (agreedSeq > 0 ? agreedSeq : undefined) === baseSeq },
  }
}
