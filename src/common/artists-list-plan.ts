// The Artists list's rules (Brief 275, built 2026-12-24 to Jake's approved drawing).
//
// THE IDEA: an artist Jake owns a record by gets a picture tile; an artist he has a song or two
// by is a row in an index of names under the tiles. A letter then fits on a screen, and a
// picture is only asked for where a picture is shown.
//
// Pure: no DOM, no React. views/ArtistsView.tsx draws what these decide.

/** A record: an album with this many of the artist's songs in the library, or more. */
export const RECORD_MIN_SONGS = 4

/** Whether these songs (one artist's) hold a record: one album with four or more of them. */
export function ownsARecord(songs: readonly { album?: string | null }[]): boolean {
  const perAlbum = new Map<string, number>()
  for (const s of songs) {
    const album = String(s.album ?? '').trim().toLowerCase()
    if (!album) continue
    const n = (perAlbum.get(album) ?? 0) + 1
    if (n >= RECORD_MIN_SONGS) return true
    perAlbum.set(album, n)
  }
  return false
}

/** A section's two parts: the artists drawn as picture tiles, and the ones set as rows under them. */
export interface SectionParts<A> { tiles: A[]; rows: A[] }

/** A letter (or any group): owners of a record are tiles, everyone else a row; the order is kept. */
export function letterParts<A>(items: readonly A[], owns: (a: A) => boolean): SectionParts<A> {
  const tiles: A[] = []
  const rows: A[] = []
  for (const a of items) (owns(a) ? tiles : rows).push(a)
  return { tiles, rows }
}

/** The chart's podium. */
export const PODIUM = 3

/** Most played: the first three up front, everyone else a ranked row. */
export function chartParts<A>(items: readonly A[]): SectionParts<A> {
  return { tiles: items.slice(0, PODIUM), rows: items.slice(PODIUM) }
}

/** Rows [from, to) set in columns that read down, `rows` rows tall. */
export interface RowBlock { from: number; to: number; rows: number }

/**
 * `count` rows in `cols` columns that read DOWN each column, in blocks at most `maxRows` tall, so
 * a column never runs past a screen: the eye goes down a column, across, and then on to the next
 * block. The last block is only as tall as it needs.
 */
export function rowBlocks(count: number, cols: number, maxRows: number): RowBlock[] {
  const c = Math.max(1, Math.floor(cols))
  const per = c * Math.max(1, Math.floor(maxRows))
  const out: RowBlock[] = []
  for (let from = 0; from < count; from += per) {
    const to = Math.min(count, from + per)
    out.push({ from, to, rows: Math.ceil((to - from) / c) })
  }
  return out
}

/** The index of names: at most this many rows a block (a screen, at 27 px a row). */
export const INDEX_MAX_ROWS = 24
/** The chart's ranked rows: this many a block, as drawn. */
export const CHART_MAX_ROWS = 9

/**
 * The chart's ranked rows, nine to a column at every width. The page sets the columns side by
 * side (artists-grid.css .ax-index--chart), so a window crossing a breakpoint moves columns and
 * redraws no row; `rowBlocks` would cut them differently at each width.
 */
export function chartBlocks(count: number): RowBlock[] {
  return rowBlocks(count, 1, CHART_MAX_ROWS)
}

/** Columns of names for a list this wide (px). */
export function indexColumns(width: number): number {
  return width >= 960 ? 4 : width >= 640 ? 3 : width >= 420 ? 2 : 1
}

/** Columns of ranked rows for a list this wide (px). */
export function chartColumns(width: number): number {
  return width >= 940 ? 3 : width >= 600 ? 2 : 1
}

/** Heavy rotation shows this many artists at most. */
export const HEAVY_MAX = 6

/**
 * Heavy rotation: the artists played most in the last 30 days, as the library has them. Two
 * spellings of one artist are one row with both counts; an artist not in the library is left
 * out and the row goes to the next one.
 */
export function heavyRotation<C>(
  top: readonly { artist: string; plays: number }[], cardOf: (artist: string) => C | undefined, max = HEAVY_MAX,
): Array<{ card: C; plays: number }> {
  const byCard = new Map<C, number>()
  for (const t of top) {
    const card = cardOf(t.artist)
    const plays = Number(t.plays) || 0
    if (card === undefined || plays <= 0) continue
    byCard.set(card, (byCard.get(card) ?? 0) + plays)
  }
  return [...byCard].map(([card, plays]) => ({ card, plays })).sort((a, b) => b.plays - a.plays).slice(0, max)
}

/** New in your library shows this many artists. */
export const ARRIVALS_MAX = 6

/** The artists that arrived last (`added`: YYYY-MM-DD, '' when unknown), newest first. */
export function newArrivals<A extends { added: string }>(artists: readonly A[], max = ARRIVALS_MAX): A[] {
  return artists.filter((a) => a.added).sort((a, b) => b.added.localeCompare(a.added)).slice(0, max)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayNumber = (ymd: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd)
  if (!m) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isFinite(t) ? Math.round(t / 86_400_000) : null
}

/** When an artist arrived, beside today (both YYYY-MM-DD): today, yesterday, "3 days ago", then the date. */
export function arrivedWhen(added: string, today: string): string {
  const a = dayNumber(added)
  const t = dayNumber(today)
  if (a === null) return ''
  const ago = t === null ? -1 : t - a
  if (ago === 0) return 'today'
  if (ago === 1) return 'yesterday'
  if (ago >= 2 && ago <= 6) return `${ago} days ago`
  const date = `${MONTHS[Number(added.slice(5, 7)) - 1] ?? ''} ${Number(added.slice(8, 10))}`
  return added.slice(0, 4) === today.slice(0, 4) ? date : `${date}, ${added.slice(0, 4)}`
}
