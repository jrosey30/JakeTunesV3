/**
 * The Home's "New Music, Month by Month" row (2026-12-13; Jake: "playlists by release month....i
 * dont think they should be in the sidebar but they should be in home"). This year's month
 * playlists newest first (Best of <year> follows them on the row), then "Earlier years", which
 * opens the years before, newest first, each newest month first. The months are homemini's
 * release months (common/release-months.ts). Phone twin: ios HomeMonthRow (same order).
 * Pure: no DOM, no React.
 */
export const MONTH_ROW_TITLE = 'New Music, Month by Month'
export const EARLIER_YEARS = 'Earlier Years'

export interface MonthRowLayout {
  /** The year the row shows: this year, or last year until this year has a month. */
  rowYear: string
  /** 'YYYY-MM' of the row's year and any later one (an album announced for January), newest first. */
  thisYear: string[]
  /** Years before the row's, newest first, each with its months newest first. */
  earlier: { year: string; months: string[] }[]
}

export function monthRow(months: readonly string[], year: number): MonthRowLayout {
  const y = String(year)
  const newestFirst = [...new Set(months.filter((m) => /^\d{4}-\d{2}$/.test(m)))].sort().reverse()
  const thisYear = newestFirst.filter((m) => m.slice(0, 4) >= y)
  const earlier: MonthRowLayout['earlier'] = []
  for (const m of newestFirst) {
    const my = m.slice(0, 4)
    if (my >= y) continue
    const last = earlier[earlier.length - 1]
    if (last && last.year === my) last.months.push(m)
    else earlier.push({ year: my, months: [m] })
  }
  // Early January, before this year has a song: the row keeps showing last year.
  if (thisYear.length === 0 && earlier.length > 0) {
    const [last, ...rest] = earlier
    return { rowYear: last!.year, thisYear: last!.months, earlier: rest }
  }
  return { rowYear: y, thisYear, earlier }
}
