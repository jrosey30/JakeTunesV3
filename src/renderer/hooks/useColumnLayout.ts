/**
 * The song table's column layout — which columns show, their widths and their
 * order — ONE layout for every page (V7, 2026-11-24). It was the Songs view's
 * alone: a playlist, a smart playlist and an album each had their own fixed
 * set, so BPM and Key existed on one page only.
 *
 * The cache and its story (why App.tsx primes it before any view mounts) live
 * in utils/columnState.ts. This hook reads it, writes it, and saves it to
 * ui-state through App.tsx's 'jaketunes-save-columns' listener, 500 ms after
 * the last change. The save shape and colsV are the ones Songs always wrote.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import {
  getColumnCache, setColumnCache, subscribeColumnCache, primeColumnCacheFromUiState,
  widenedForDateTime, orderColumnKeys, DEFAULT_HIDDEN, type ColumnState,
  getScreenColumns, setScreenColumns, layoutForScreen, screensWithChange, requiredColumn, COLS_V,
} from '../utils/columnState'
import { SONG_COLUMNS, SONG_COLUMN_KEYS, columnsOffered, type SongColumn } from '../utils/songTableRules'

const EMPTY: ColumnState = { hidden: [...DEFAULT_HIDDEN], widths: {}, order: [] }
const read = (): ColumnState => getColumnCache() ?? EMPTY

let saveTimer: ReturnType<typeof setTimeout> | null = null
function saveSoon(next: ColumnState): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    window.dispatchEvent(new CustomEvent('jaketunes-save-columns', {
      detail: { colWidthMap: next.widths, hiddenCols: next.hidden, columnOrder: next.order, colsV: COLS_V },
    }))
  }, 500)
}

function update(change: (cur: ColumnState) => ColumnState, screen?: string): void {
  if (screen) {
    // This list's own layout (2026-12-13): every other list is left as it is.
    const screens = screensWithChange(read(), getScreenColumns(), screen, change, SONG_COLUMN_KEYS)
    setScreenColumns(screens)
    saveScreenSoon(screen, screens[screen])
    return
  }
  const next = change(read())
  setColumnCache(next)   // synchronously: a page opened sooner than the save must see it
  saveSoon(next)
}

const screenTimers = new Map<string, ReturnType<typeof setTimeout>>()
function saveScreenSoon(screen: string, next: ColumnState): void {
  const t = screenTimers.get(screen)
  if (t) clearTimeout(t)
  screenTimers.set(screen, setTimeout(() => {
    screenTimers.delete(screen)
    // One entry of the map: every other list's layout on disk is untouched.
    void window.electronAPI.patchUiState({ entries: { columnsByScreen: { [screen]: next } } }).catch(() => undefined)
  }, 500))
}

// The saved layout arriving after the cache was primed (App.tsx fires it once
// at startup). Listened for here, once, not inside a view that may not exist yet.
if (typeof window !== 'undefined') {
  window.addEventListener('jaketunes-restore-columns', (e: Event) => {
    const { colWidthMap, hiddenCols, columnOrder, colsV } = (e as CustomEvent).detail ?? {}
    const widths = colWidthMap && typeof colWidthMap === 'object'
      ? { ...read().widths, ...widenedForDateTime(colWidthMap as Record<string, number>, colsV) }
      : read().widths
    if (Array.isArray(hiddenCols)) primeColumnCacheFromUiState({ hiddenCols, colsV })
    const order = Array.isArray(columnOrder) && columnOrder.length > 0
      ? columnOrder.filter((k: unknown): k is string => typeof k === 'string')
      : read().order
    setColumnCache({ ...read(), widths, order })
  })
}

export interface ColumnLayout {
  /** Every column the page may show, in Jake's order (shown or not). */
  ordered: SongColumn[]
  /** The ones shown, in order. */
  visible: SongColumn[]
  widths: number[]
  hidden: ReadonlySet<string>
  /** The column this list is about, which the picker leaves out (Recently Played's Last Played). */
  required: string | null
  toggle: (key: string) => void
  setWidth: (key: string, width: number) => void
  /** Header drag: `source` lands after `target` when moving right, before it moving left. */
  move: (source: string, target: string) => void
}

/**
 * `fixed`: a page's own short set, in that order, all shown (the album page's
 * #, Name, Artist, Plays, Time). It is not the shared layout, so the header
 * picker and header drags leave it alone; widths still come from the shared
 * layout so a column sized on one page is that size on every page.
 * `hasEditions`: the list's songs came from editions, so it has that column (Justification).
 */
export function useColumnLayout(fixed?: readonly string[], screen?: string, hasEditions = false): ColumnLayout & { fixed: boolean } {
  const readScreen = useCallback(() => layoutForScreen(read(), getScreenColumns(), screen, SONG_COLUMN_KEYS), [screen])
  const state = useSyncExternalStore(subscribeColumnCache, readScreen)
  const fixedKey = (fixed ?? []).join(',')
  const layout = useMemo(() => {
    const byKey = new Map(SONG_COLUMNS.map((c) => [c.key as string, c]))
    const ordered = fixedKey
      ? fixedKey.split(',').map((k) => byKey.get(k)).filter((c): c is SongColumn => !!c)
      : columnsOffered(orderColumnKeys(state.order, SONG_COLUMN_KEYS).map((k) => byKey.get(k)!), hasEditions)
    const hidden = new Set(fixedKey ? [] : state.hidden)
    const visible = ordered.filter((c) => !hidden.has(c.key))
    const widths = visible.map((c) => state.widths[c.key] ?? c.defaultWidth)
    return { ordered, visible, widths, hidden }
  }, [state, fixedKey, hasEditions])

  const toggle = useCallback((key: string) => update((cur) => {
    const hidden = new Set(cur.hidden)
    if (hidden.has(key)) hidden.delete(key)
    else hidden.add(key)
    return { ...cur, hidden: Array.from(hidden) }
  }, screen), [screen])
  const setWidth = useCallback((key: string, width: number) => update((cur) => ({ ...cur, widths: { ...cur.widths, [key]: width } }), screen), [screen])
  const move = useCallback((source: string, target: string) => update((cur) => {
    const next = orderColumnKeys(cur.order, SONG_COLUMN_KEYS)
    const from = next.indexOf(source)
    const to = next.indexOf(target)
    if (from < 0 || to < 0 || from === to) return cur
    next.splice(from, 1)
    next.splice(next.indexOf(target) + (from < to ? 1 : 0), 0, source)
    return { ...cur, order: next }
  }, screen), [screen])

  return { ...layout, required: requiredColumn(screen), toggle, setWidth, move, fixed: !!fixedKey }
}
