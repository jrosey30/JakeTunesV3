/**
 * UI-state persistence IPC (load / save ui-state.json).
 *
 * Extracted from main/index.ts so new UI-state channels don't land in
 * the mega-file. Behavior preserved: corrupt-file salvage, serialized
 * deep-merge writes, unique tmp staging names.
 */
import { migrateSavedState } from '../../common/cohost.ts'
import { app } from 'electron'
import { join } from 'path'
import { readFile } from 'fs/promises'
import { applyUiStatePatch, uiStatePatchProblem, type UiStatePatch } from '../../common/ui-state-patch.ts'
import { createUiStateStore, salvageUiState } from '../ui-state-store.ts'
import type { IpcRegistrar } from '../ipc-register.ts'
import { REFUSED_SENDER } from '../ipc-register.ts'
import { loadPins, saveLocalPins, normalizePins, pinsPath } from '../playlist-pins.ts'
import { SIDEBAR_ORDER_KEY } from '../../common/sidebar-order.ts'

function uiStatePath(): string {
  return join(app.getPath('userData'), 'ui-state.json')
}

const store = createUiStateStore(() => uiStatePath())
const queueUiStateWrite = store.write

/** The sidebar's saved section order as it is on disk now (raw; null when unreadable). */
export async function readSavedSidebarOrder(): Promise<unknown> {
  try {
    const state = JSON.parse(await readFile(uiStatePath(), 'utf-8')) as Record<string, unknown>
    return state && typeof state === 'object' ? (state[SIDEBAR_ORDER_KEY] ?? []) : null
  } catch {
    return null
  }
}

export interface UiStateIpcHooks {
  /** A save carried the sidebar's section order (sidebar-order-publish.ts sends it to homemini). */
  onSidebarOrder?: (raw: unknown) => void
}

export function registerUiStateIpc(ipc: IpcRegistrar, hooks: UiStateIpcHooks = {}): void {
  ipc.handle('load-ui-state', async () => {
    const path = uiStatePath()
    let data: string
    try {
      data = await readFile(path, 'utf-8')
    } catch {
      return { ok: false, state: null }   // no file yet — first run
    }
    try {
      // What's saved under the co-host's old name reads as the new one (cohost.ts).
      return { ok: true, state: migrateSavedState(JSON.parse(data)).state }
    } catch (err) {
      // A corrupt ui-state used to fail SILENTLY here: every launch fell back to
      // defaults, so Jake's Songs columns (bpm + camelotKey are in columnOrder
      // and not hidden) vanished on every restart and it read as the column
      // feature being broken. Found 2026-08-02 with 22 trailing bytes of an
      // older, longer write stuck on the end — see the save handler.
      //
      // Salvage the leading object if there is one: the real state is usually
      // intact and only the tail is garbage, so this restores the user's layout
      // instead of resetting it. Keep the bad file for diagnosis either way.
      console.warn('[ui-state] unparseable —', err instanceof Error ? err.message : err)
      const recovered = salvageUiState(data)
      try {
        const { rename: renameFS } = await import('fs/promises')
        await renameFS(path, `${path}.corrupt-${Date.now()}`)
      } catch { /* best effort */ }
      if (recovered && typeof recovered === 'object') {
        console.warn('[ui-state] recovered the leading object — layout preserved')
        return { ok: true, state: migrateSavedState(recovered as Record<string, unknown>).state }
      }
      return { ok: false, state: null }
    }
  }, { public: true })

  // Mutating — main window only.
  ipc.handle('save-ui-state', async (_e, uiState: Record<string, unknown>) => {
    const run = queueUiStateWrite((current) => ({ ...current, ...uiState }))
    if (uiState && typeof uiState === 'object' && SIDEBAR_ORDER_KEY in uiState) {
      void run.then((r) => { if (r.ok) hooks.onSidebarOrder?.(uiState[SIDEBAR_ORDER_KEY]) })
    }
    return run
  }, { refuse: REFUSED_SENDER })
  // Field-level write (common/ui-state-patch.ts): changes only the keys / map entries it names.
  ipc.handle('patch-ui-state', async (_e, patch: UiStatePatch) => {
    const problem = uiStatePatchProblem(patch)
    if (problem) return { ok: false, error: problem }
    const run = queueUiStateWrite((current) => applyUiStatePatch(current, patch))
    if (patch.set && SIDEBAR_ORDER_KEY in patch.set) {
      void run.then((r) => { if (r.ok) hooks.onSidebarOrder?.(patch.set?.[SIDEBAR_ORDER_KEY]) })
    }
    return run
  }, { refuse: REFUSED_SENDER })

  // Sidebar pins (2026-08-28) — moved OUT of per-machine ui-state into their
  // own synced sidecar so "same pins" holds across machines (the workmini
  // harvest exchanges it, newest updatedAt wins). Legacy migration: a machine
  // with no pins file yet serves its old ui-state pinnedPlaylists with an
  // EMPTY stamp, so the first real save anywhere outranks every legacy copy.
  ipc.handle('load-playlist-pins', async () => {
    const file = pinsPath(app.getPath('userData'))
    const pins = await loadPins(file)
    if (pins) return { ok: true, pins }
    try {
      const legacy = JSON.parse(await readFile(uiStatePath(), 'utf-8')) as Record<string, unknown>
      const migrated = normalizePins({ pinnedPlaylists: legacy['pinnedPlaylists'], updatedAt: '' })
      if (migrated) return { ok: true, pins: migrated }
    } catch { /* no legacy state either — first run */ }
    return { ok: true, pins: null }
  }, { public: true })

  ipc.handle('save-playlist-pins', async (_e, pinnedPlaylists: unknown) => {
    const pins = normalizePins({ pinnedPlaylists, updatedAt: new Date().toISOString() })
    if (!pins) return { ok: false, error: 'bad-shape' }
    // saveLocalPins: bumps the pins generation + writes under the pins lock,
    // so a hub reply built from older pins can't overwrite it (A02).
    await saveLocalPins(pins, pinsPath(app.getPath('userData')))
    return { ok: true }
  }, { refuse: REFUSED_SENDER })
}
