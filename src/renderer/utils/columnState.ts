/**
 * Songs column layout — the cache that survives BOTH view changes and app launch.
 *
 * Jake, more than once: "everytime i leave the song view page key and bpm
 * columns are out of view."
 *
 * Three faults produced that one symptom, and the first two fixes only got the
 * first two:
 *
 *  1. hiddenCols was component state seeded from a hardcoded default, so every
 *     unmount/remount reset it. Fixed by caching at module scope.
 *  2. The saved layout is delivered by a ONE-SHOT CustomEvent that App.tsx
 *     dispatches during startup — while it is still rendering <SplashScreen/>,
 *     so SongsView is not mounted and its listener does not exist yet. The
 *     event is fired into an empty room and lost forever. The module cache
 *     didn't help either, because on a cold start it begins null.
 *  3. Worse than losing it: SongsView's save effect then persists its DEFAULT
 *     hidden-set, overwriting the user's real choice on disk. So the columns
 *     didn't just fail to appear — the preference was actively destroyed on
 *     every launch. Observed 2026-08-02: ui-state.json's columnOrder still
 *     listed bpm and camelotKey while hiddenCols had been rewritten to the
 *     default four.
 *
 * So the layout lives HERE, primed directly by App.tsx the moment ui-state is
 * read, before any view mounts. The CustomEvent still works for live updates;
 * it is simply no longer the only path.
 */

export interface ColumnState {
  hidden: string[]
  widths: Record<string, number>
  order: string[]
}

/** Fits the longest Date Added or Last Played, 12/28/2026 12:59:59 PM, with no "…". */
export const DATE_TIME_COLUMN_WIDTH = 165

/**
 * Opt-in columns start hidden; the header right-click picker reveals them. Last Played joined them
 * on 2027-01-01 (Jake: "it doesnt need to be a column on any other page. it can be if i so choose").
 */
export const DEFAULT_HIDDEN = ['channelMode', 'subgenre', 'bpm', 'camelotKey', 'lastPlayedAt']

/** The save shape's version (primeColumnCacheFromUiState). */
export const COLS_V = 6

/**
 * A column one list is about: always there, whatever is hidden elsewhere, and the picker can't take
 * it away (Jake, 2027-01-01: "in recently played, the column for recently played needs to be there").
 * It sits after `after` until he drags it somewhere on that list.
 */
const LIST_COLUMN: Readonly<Record<string, { key: string; after: string }>> = {
  'smart-playlist:recently-played': { key: 'lastPlayedAt', after: 'album' },
}
export function requiredColumn(screen: string | undefined): string | null {
  return (screen && LIST_COLUMN[screen]?.key) || null
}

let cache: ColumnState | null = null

// V7 (2026-11-24): one layout for every song table, not just Songs. Every
// page's table reads it (hooks/useColumnLayout.ts) and a change on one page
// shows on the others — so the cache tells its readers when it moves.
const listeners = new Set<() => void>()

export function getColumnCache(): ColumnState | null { return cache }
export function setColumnCache(next: ColumnState): void {
  cache = next
  for (const l of listeners) l()
}
export function subscribeColumnCache(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// Per list (2026-12-13, Jake: "custom columns per screen...so if i have last played
// column in recently played and not recently added...that doesnt mean it should be the
// same throughout"). A list is named by its table's scrollKey ('songs', 'playlist:<id>',
// 'smart-playlist:<id>', …). One never changed shows the shared layout above; the first
// change there copies it and from then on the list keeps its own.
let screens: Record<string, ColumnState> = {}

export function getScreenColumns(): Record<string, ColumnState> { return screens }
export function setScreenColumns(next: Record<string, ColumnState>): void {
  screens = next
  for (const l of listeners) l()
}

/** The layout a list shows. Pure. */
export function layoutForScreen(base: ColumnState, saved: Record<string, ColumnState>, screen: string | undefined, defaults: readonly string[] = []): ColumnState {
  const own = screen ? saved[screen] : undefined
  const layout = own ?? base
  const need = screen ? LIST_COLUMN[screen] : undefined
  return need ? withListColumn(layout, need, !own, defaults) : layout
}

// One answer per layout: a fresh object each time would draw the table again at every look.
const listed = new WeakMap<ColumnState, ColumnState>()
function withListColumn(layout: ColumnState, need: { key: string; after: string }, place: boolean, defaults: readonly string[]): ColumnState {
  const known = listed.get(layout)
  if (known) return known
  let order = layout.order
  // Never arranged (a new Mac): the app's own order, or the column would land at the far end.
  if (place && order.length === 0) order = [...defaults]
  if (place) {
    order = order.filter((k) => k !== need.key)
    order.splice(order.indexOf(need.after) + 1 || order.length, 0, need.key)
  }
  const next = { ...layout, hidden: layout.hidden.filter((k) => k !== need.key), order }
  listed.set(layout, next)
  return next
}

/** `saved` with `change` applied to one list, starting from what that list shows now. Pure. */
export function screensWithChange(
  base: ColumnState, saved: Record<string, ColumnState>, screen: string, change: (cur: ColumnState) => ColumnState,
  defaults: readonly string[] = [],
): Record<string, ColumnState> {
  return { ...saved, [screen]: change(layoutForScreen(base, saved, screen, defaults)) }
}

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? v as string[] : null

/** ui-state's columnsByScreen, read defensively: a malformed entry is dropped, never thrown. Pure. */
export function parseScreenColumns(raw: unknown): Record<string, ColumnState> {
  const out: Record<string, ColumnState> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue
    const e = v as Record<string, unknown>
    const hidden = strings(e.hidden)
    const order = strings(e.order) ?? []
    const w = e.widths && typeof e.widths === 'object' && !Array.isArray(e.widths) ? e.widths as Record<string, unknown> : {}
    if (!hidden) continue
    const widths: Record<string, number> = {}
    for (const [k, n] of Object.entries(w)) if (typeof n === 'number' && Number.isFinite(n)) widths[k] = n
    out[key] = { hidden, widths, order }
  }
  return out
}

/** At start, from ui-state (App.tsx), before any table mounts. */
export function primeScreenColumns(raw: unknown): void {
  setScreenColumns(parseScreenColumns(raw))
}

interface UiColumnDetail {
  colWidthMap?: unknown
  hiddenCols?: unknown
  columnOrder?: unknown
  colsV?: unknown
}

/**
 * Fold persisted ui-state into the cache, applying the per-version defaults.
 *
 * A column that did not exist when the user last saved cannot appear in their
 * hiddenCols, so each new one is defaulted-hidden EXACTLY ONCE, at its version
 * bump. A save at or after that version carries the user's real decision and is
 * left alone. colsV 2 = channelMode, 3 = subgenre, 4 = bpm + camelotKey.
 * colsV 5 = Date Added grew a time and a Last Played joined it (2026-11-05): Jake
 * asked for that one, so it is NOT hidden, and a saved width too narrow for the
 * stamp is widened once.
 * colsV 6 = Last Played is opt-in (2027-01-01), hidden once; Recently Played always has it.
 */
export function primeColumnCacheFromUiState(detail: UiColumnDetail): void {
  const v = typeof detail.colsV === 'number' ? detail.colsV : 0

  let hidden: string[] | null = null
  if (Array.isArray(detail.hiddenCols)) {
    hidden = detail.hiddenCols.filter((k): k is string => typeof k === 'string')
    if (v < 2) hidden.push('channelMode')
    if (v < 3) hidden.push('subgenre')
    if (v < 4) { hidden.push('bpm'); hidden.push('camelotKey') }
    if (v < 6 && !hidden.includes('lastPlayedAt')) hidden.push('lastPlayedAt')
  }

  const widths = detail.colWidthMap && typeof detail.colWidthMap === 'object'
    ? { ...(cache?.widths ?? {}), ...widenedForDateTime(detail.colWidthMap as Record<string, number>, v) }
    : (cache?.widths ?? {})

  const order = Array.isArray(detail.columnOrder) && detail.columnOrder.length > 0
    ? detail.columnOrder.filter((k): k is string => typeof k === 'string')
    : (cache?.order ?? [])

  setColumnCache({ hidden: hidden ?? cache?.hidden ?? [...DEFAULT_HIDDEN], widths, order })
}

/** A save from before the time-of-day (colsV < 5) has Date Added at about 100. */
export function widenedForDateTime(widths: Record<string, number>, colsV: unknown): Record<string, number> {
  const v = typeof colsV === 'number' ? colsV : 0
  if (v >= 5 || !(widths.dateAdded < DATE_TIME_COLUMN_WIDTH)) return widths
  return { ...widths, dateAdded: DATE_TIME_COLUMN_WIDTH }
}

/**
 * The saved column order, with any column the save doesn't know about placed
 * right after its neighbour from the default layout (2026-10-11: Origin lands
 * next to Genre instead of at the far end). Unknown saved keys are dropped.
 */
export function orderColumnKeys(saved: readonly string[], defaults: readonly string[]): string[] {
  const known = new Set(defaults)
  const out: string[] = []
  for (const k of saved) if (known.has(k) && !out.includes(k)) out.push(k)
  defaults.forEach((k, i) => {
    if (out.includes(k)) return
    let at = out.length
    for (let j = i - 1; j >= 0; j--) {
      const p = out.indexOf(defaults[j])
      if (p >= 0) { at = p + 1; break }
    }
    out.splice(at, 0, k)
  })
  return out
}
