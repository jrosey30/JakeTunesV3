/**
 * Cover Flow over the song list, the iTunes 8-10 way (2026-12-13; Jake: "yes
 * do it the apple way"). Covers on top, the song table below; the covers are
 * the list's albums in the order their first song appears in the list as it
 * is sorted and filtered, and moving one half moves the other.
 *
 * Pure: album order and the album ↔ row lookups (built once per list, O(n)),
 * where the list scrolls to show an album, and the divider between the halves.
 * Tests: src/main/__tests__/cover-flow-list.test.ts.
 */

export interface ListAlbumIndex {
  /** Album keys, in the order their first song appears in the list. */
  order: string[]
  /** The album (an index into `order`) of every row. */
  albumOfRow: Int32Array
  /** Each album's rows, ascending. */
  rowsOf: number[][]
}

/** `keys[i]` is row i's album key (utils/albumKey.ts albumKeyOf). */
export function listAlbumOrder(keys: readonly string[]): ListAlbumIndex {
  const at = new Map<string, number>()
  const order: string[] = []
  const rowsOf: number[][] = []
  const albumOfRow = new Int32Array(keys.length)
  for (let row = 0; row < keys.length; row++) {
    const k = keys[row]
    let a = at.get(k)
    if (a === undefined) {
      a = order.length
      at.set(k, a)
      order.push(k)
      rowsOf.push([])
    }
    rowsOf[a].push(row)
    albumOfRow[row] = a
  }
  return { order, albumOfRow, rowsOf }
}

/** The same albums on the same rows: the library changed (a play, a star), the list did not. */
export function sameListAlbums(a: ListAlbumIndex, b: ListAlbumIndex): boolean {
  return a === b || (a.order.length === b.order.length && a.albumOfRow.length === b.albumOfRow.length
    && a.order.every((k, i) => k === b.order[i]) && a.albumOfRow.every((v, i) => v === b.albumOfRow[i]))
}

/** The cover a row belongs to (−1 for no such row). */
export function albumAtRow(index: ListAlbumIndex, row: number): number {
  if (!Number.isInteger(row) || row < 0 || row >= index.albumOfRow.length) return -1
  return index.albumOfRow[row]
}

export interface RowRun { from: number; to: number }

/** An album's rows as runs of neighbours, [from, to): one run when the sort keeps it together. */
export function rowRuns(rows: readonly number[]): RowRun[] {
  const runs: RowRun[] = []
  for (const r of rows) {
    const last = runs[runs.length - 1]
    if (last && r === last.to) last.to = r + 1
    else runs.push({ from: r, to: r + 1 })
  }
  return runs
}

export interface ListView {
  scrollTop: number
  /** The scroller's visible height, px. */
  viewHeight: number
  rowHeight: number
  /** The first row's top inside the scroller's content, px. */
  bodyTop: number
  /** The sticky column header's height, px (rows under it are hidden). */
  head: number
}

/**
 * Where the list scrolls to show a run of rows, or null when the run is
 * already in full view (stepping through albums on screen doesn't move the
 * list). Otherwise the run's first song goes near the top, one song above it
 * for context, the way iTunes did.
 */
export function scrollTopToShow(run: RowRun, v: ListView): number | null {
  const top = v.bodyTop + run.from * v.rowHeight
  const bottom = v.bodyTop + run.to * v.rowHeight
  if (top >= v.scrollTop + v.head && bottom <= v.scrollTop + v.viewHeight) return null
  return Math.max(0, v.bodyTop + (run.from - 1) * v.rowHeight - v.head)
}

// ── The divider ───────────────────────────────────────────────────────────

/** The ui-state key the covers' height is saved under. */
export const COVER_FLOW_SPLIT_KEY = 'coverFlowSplit'
export const COVER_FLOW_SPLIT_DEFAULT = 330
/** The least the covers need: a cover, its title and the scroll bar. */
export const COVER_FLOW_SPLIT_MIN = 190
/** The least the list needs: its header and a few songs. */
export const COVER_FLOW_LIST_MIN = 110
const SPLIT_MAX_SAVED = 4000

/** The covers' height for a view `total` px tall. */
export function clampDivider(height: number, total: number): number {
  if (!Number.isFinite(height)) return COVER_FLOW_SPLIT_DEFAULT
  const hi = Math.max(COVER_FLOW_SPLIT_MIN, (Number.isFinite(total) ? total : 0) - COVER_FLOW_LIST_MIN)
  return Math.round(Math.max(COVER_FLOW_SPLIT_MIN, Math.min(hi, height)))
}

/** The saved height: a sane number, or null (a bad file is no choice, never a crash). */
export function parseCoverFlowSplit(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  if (raw < COVER_FLOW_SPLIT_MIN || raw > SPLIT_MAX_SAVED) return null
  return Math.round(raw)
}
