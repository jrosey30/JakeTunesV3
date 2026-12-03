/**
 * Field-level writes to ui-state.json (Project Fluidity P0-2, 2026-12-02).
 *
 * Before this, every writer loaded the whole file, spread it, and saved the whole
 * thing back. Two writers in flight at once (a scroll flush and a page change, the
 * column layout and the sidebar width, …) each saved the copy they had loaded, and
 * the later save silently undid the earlier one: measured in Electron, a remembered
 * scroll position was lost in 15 of 18 tries when a page changed during a scroll
 * flush. Main serializes writes, but a serialized write of a stale snapshot is still
 * a stale write.
 *
 * A patch names exactly what it changes, and main applies it to what is on disk NOW,
 * inside its one write queue (src/main/ipc/ui-state-ipc.ts):
 *   set      top-level keys, each replaced whole; every other key is untouched
 *   entries  entries inside a top-level map (e.g. scrollPositions['album-detail:x']);
 *            every other entry of that map, and every other key, is untouched;
 *            null removes the entry
 * undefined is skipped (the key is not written), as JSON would drop it. A patch can never
 * write a key it does not name. Pure: no I/O, no clock.
 */

export interface UiStatePatch {
  set?: Record<string, unknown>
  entries?: Record<string, Record<string, unknown>>
}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** The reason a patch is refused, or null when it is well-formed. */
export function uiStatePatchProblem(patch: unknown): string | null {
  if (!isPlainObject(patch)) return 'not an object'
  for (const k of Object.keys(patch)) if (k !== 'set' && k !== 'entries') return `unknown part: ${k}`
  const set = patch.set
  const entries = patch.entries
  if (set !== undefined && !isPlainObject(set)) return 'set is not an object'
  if (entries !== undefined && !isPlainObject(entries)) return 'entries is not an object'
  for (const k of Object.keys(set ?? {})) {
    if (FORBIDDEN.has(k)) return `forbidden key: ${k}`
  }
  for (const [k, m] of Object.entries(entries ?? {})) {
    if (FORBIDDEN.has(k)) return `forbidden key: ${k}`
    if (set && k in set) return `${k} is in both set and entries`
    if (!isPlainObject(m)) return `entries.${k} is not an object`
    for (const e of Object.keys(m)) {
      if (FORBIDDEN.has(e)) return `forbidden entry: ${k}.${e}`
    }
  }
  return null
}

/** `current` with the patch applied. Never mutates its inputs. Throws on a malformed patch. */
export function applyUiStatePatch(current: Record<string, unknown>, patch: UiStatePatch): Record<string, unknown> {
  const problem = uiStatePatchProblem(patch)
  if (problem) throw new Error(`bad ui-state patch: ${problem}`)
  const next: Record<string, unknown> = { ...current }
  for (const [k, v] of Object.entries(patch.set ?? {})) if (v !== undefined) next[k] = v
  for (const [k, m] of Object.entries(patch.entries ?? {})) {
    const map: Record<string, unknown> = isPlainObject(current[k]) ? { ...(current[k] as Record<string, unknown>) } : {}
    for (const [e, v] of Object.entries(m)) {
      if (v === null) delete map[e]
      else if (v !== undefined) map[e] = v
    }
    next[k] = map
  }
  return next
}
