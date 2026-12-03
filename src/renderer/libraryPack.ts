/**
 * The renderer's half of a library save (Project Fluidity Step 3, P1-1).
 *
 * Before: the whole library went to main as objects, and main unpacked it (~19 ms at 15k songs)
 * before stringifying it twice on its own thread. Now a Web Worker turns it into library.json's
 * exact bytes (workers/libraryPack.worker.ts) and main forwards those, unread, to its save
 * worker. This thread pays one structured clone of the library — what the old IPC send cost it.
 *
 * packLibrary answers null when the worker can't do it (it failed to start, it failed, or it
 * did not answer in 30 s): the caller then saves the older way (objects over IPC), which main
 * still takes. A save is never lost for want of the worker.
 */
let worker: Worker | null = null
let unavailable = false
let nextId = 1
const waiting = new Map<number, (bytes: Uint8Array | null) => void>()
const ANSWER_MS = 30_000
// Idle for 30 s, the worker is let go and the memory its last pack used goes with it (it held
// the library, its text and its bytes); the next save starts a new one. Saves are minutes apart.
const IDLE_MS = 30_000
let idleTimer: ReturnType<typeof setTimeout> | null = null
function armIdle(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (waiting.size > 0 || !worker) return
    worker.terminate()
    worker = null
  }, IDLE_MS)
}

function settleAll(): void {
  for (const r of waiting.values()) r(null)
  waiting.clear()
}

function ensure(): Worker | null {
  if (unavailable) return null
  if (worker) return worker
  try {
    const w = new Worker(new URL('./workers/libraryPack.worker.ts', import.meta.url), { type: 'module', name: 'library-pack' })
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; bytes?: Uint8Array; error?: string }>) => {
      const answer = waiting.get(e.data.id)
      if (!answer) return
      waiting.delete(e.data.id)
      if (waiting.size === 0) armIdle()
      if (!e.data.ok) console.warn('[library-pack] could not pack this save; it goes the older way:', e.data.error)
      answer(e.data.ok && e.data.bytes instanceof Uint8Array ? e.data.bytes : null)
    }
    w.onerror = (e) => {
      console.warn('[library-pack] the packing worker failed; saves go the older way:', e.message)
      unavailable = true
      worker = null
      settleAll()
      w.terminate()
    }
    worker = w
    return w
  } catch (err) {
    console.warn('[library-pack] no packing worker; saves go the older way:', err instanceof Error ? err.message : err)
    unavailable = true
    return null
  }
}

/** library.json's exact bytes for this library, packed off this thread; null → save the older way. */
export function packLibrary(tracks: unknown[], playlists: unknown[]): Promise<Uint8Array | null> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
  const w = ensure()
  if (!w) return Promise.resolve(null)
  const id = nextId++
  return new Promise((resolve) => {
    const timer = setTimeout(() => { if (waiting.delete(id)) { console.warn('[library-pack] no answer in 30 s; this save goes the older way'); resolve(null) } }, ANSWER_MS)
    waiting.set(id, (bytes) => { clearTimeout(timer); resolve(bytes) })
    try {
      w.postMessage({ id, tracks, playlists })
    } catch (err) {
      waiting.delete(id)
      clearTimeout(timer)
      console.warn('[library-pack] could not hand this save to the worker; it goes the older way:', err instanceof Error ? err.message : err)
      resolve(null)
    }
  })
}
