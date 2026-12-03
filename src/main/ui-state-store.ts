/**
 * ui-state.json on disk: the one write queue, atomic writes, and salvage of a damaged file
 * before anything is written over it. Electron-free (ipc/ui-state-ipc.ts is the IPC face),
 * so the real write path runs in tests (ui-state-patch.test.ts).
 */
import { readFile, writeFile, rename, unlink } from 'fs/promises'

/**
 * The leading JSON object of a ui-state file whose tail is garbage (the 2026-08-02 case:
 * a valid object with 22 trailing bytes of an older write), or null.
 */
export function salvageUiState(data: string): Record<string, unknown> | null {
  for (let end = data.length; end > 1; end--) {
    if (data[end - 1] !== '}') continue
    try {
      const v = JSON.parse(data.slice(0, end))
      return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
    } catch { /* keep shrinking */ }
  }
  return null
}

/**
 * What is on disk now, for a write to build on. A missing file is {}. An unreadable one is
 * salvaged (its leading object) before it is ever written over: until 2026-12-02 a write
 * started from {} here, and the next write then replaced every setting with its own few.
 */
export async function readUiStateForWrite(path: string): Promise<Record<string, unknown>> {
  let raw: string
  try { raw = await readFile(path, 'utf-8') } catch { return {} }
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  } catch {
    return salvageUiState(raw) ?? {}
  }
}

/**
 * One write: read what is on disk, apply `update`, write it atomically. Every write runs on
 * the store's queue (createUiStateStore), one at a time, so each one builds on the one before it.
 */
async function writeUiStateOnce(path: string, update: (current: Record<string, unknown>) => Record<string, unknown>): Promise<{ ok: boolean }> {
  // Bug #3 (optConvertBitrate evaporating mid-session): writes merge onto the freshest disk
  // state, never replace it. 2026-12-02 (Project Fluidity): a merge of a STALE renderer
  // snapshot still undid a newer write, so writers now send patches (patch-ui-state:
  // common/ui-state-patch.ts) that name only what they change; save-ui-state's shallow
  // merge stays for callers that send only their own keys.
  // UNIQUE tmp name, and every save serialized on the store's queue.
  //
  // The tmp path used to be the fixed `path + '.partial.json'`, so two saves
  // in flight at once both wrote THAT file. Interleave a shorter payload over
  // a longer one and the tail of the long write survives past the end of the
  // short one — then rename() atomically installs the garbage. That is
  // exactly what was on disk on 2026-08-02: a valid 656-char object with 22
  // trailing bytes of an older write. JSON.parse threw on every launch, the
  // app silently fell back to defaults, and Jake's bpm/camelotKey columns
  // disappeared every restart even though they were correctly persisted.
  //
  // Atomic rename only protects readers from a HALF-WRITTEN file; it does
  // nothing when two writers share the staging file. JsonFileCache already
  // gets this right (pid + time + random) — same idiom here.
  const tmp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`
  try {
    const next = update(await readUiStateForWrite(path))
    await writeFile(tmp, JSON.stringify(next), 'utf-8')
    await rename(tmp, path)
    return { ok: true }
  } catch {
    await unlink(tmp).catch(() => { /* never written */ })
    return { ok: false }
  }
}

export interface UiStateStore {
  /** Read what is on disk, apply `update`, write it atomically — one write at a time, in order. */
  write(update: (current: Record<string, unknown>) => Record<string, unknown>): Promise<{ ok: boolean }>
}

/** The one write queue for a ui-state file (`path` is read at each write: userData can move in tests). */
export function createUiStateStore(path: () => string): UiStateStore {
  let chain: Promise<unknown> = Promise.resolve()
  return {
    write(update) {
      const run = chain.then(() => writeUiStateOnce(path(), update), () => writeUiStateOnce(path(), update))
      chain = run.catch(() => {})
      return run
    },
  }
}
