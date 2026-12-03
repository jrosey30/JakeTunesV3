/**
 * Main's handle on the library save worker (Project Fluidity Step 3).
 *
 *   createThreadSaveWorker(start)  the real one: a worker_threads Worker started on first use.
 *                                   If it dies, every call waiting on it fails (that save returns
 *                                   io-failed and the renderer keeps its state; nothing was renamed
 *                                   unless the rename itself answered) and the next call starts a
 *                                   new thread. The bytes of a save move to the thread (transferred,
 *                                   not copied).
 *   createInProcessSaveWorker()    the same ops on this thread: tests, and the fallback when a
 *                                   worker thread can't be started at all.
 */
import type { Worker } from 'node:worker_threads'
import { createSaveOps, type SaveOp, type SaveOpsArgs, type SaveOpsResults } from './library-save-ops.ts'

export interface SaveWorker {
  call<K extends SaveOp>(op: K, args: SaveOpsArgs[K], transfer?: ArrayBuffer[]): Promise<SaveOpsResults[K]>
  close(): Promise<void>
  /** Which kind is running (logs, tests). */
  readonly kind: 'thread' | 'in-process'
}

export function createInProcessSaveWorker(): SaveWorker {
  const ops = createSaveOps()
  return {
    kind: 'in-process',
    call: (op, args) => ops.run(op, args),
    close: async () => undefined,
  }
}

export function createThreadSaveWorker(start: () => Worker, log: (m: string) => void = () => undefined, onGone?: () => void, idleMs = 30_000): SaveWorker {
  let worker: Worker | null = null
  let nextId = 1
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  // Idle for idleMs: the thread is let go, and the memory its saves used goes with it (a save
  // parses the old and new library in its heap). The next save starts a new one (~30 ms, off
  // this thread). Only when nothing is waiting on it, so no save's bytes are ever lost.
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let retiring: Worker | null = null
  const armIdle = (w: Worker): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (worker !== w || waiting.size > 0) return
      retiring = w
      worker = null
      void w.terminate()
    }, idleMs)
    idleTimer.unref?.()
  }

  const failAll = (why: string): void => {
    for (const w of waiting.values()) w.reject(new Error(why))
    waiting.clear()
  }
  const ensure = (): Worker => {
    if (worker) return worker
    const w = start()
    w.on('message', (m: { id: number; ok: boolean; result?: unknown; error?: string }) => {
      const p = waiting.get(m.id)
      if (!p) return
      waiting.delete(m.id)
      if (waiting.size === 0) { w.unref(); armIdle(w) }   // idle: never holds the process open
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.error || 'library save worker failed'))
    })
    const gone = (why: string): void => {
      if (retiring === w) { retiring = null; return }   // let go while idle: nothing was waiting
      if (worker !== w) return
      worker = null
      log(`[library-save] worker ${why}; the next save starts a new one`)
      failAll(`library save worker ${why}`)
      onGone?.()
    }
    w.on('error', (err) => gone(`failed: ${err instanceof Error ? err.message : String(err)}`))
    w.on('exit', (code) => gone(`exited (${code})`))
    // Idle, the thread never holds the process open (quit-finish.ts waits for the save chain
    // itself); while a call is waiting on it, it does.
    w.unref()
    worker = w
    return w
  }

  return {
    kind: 'thread',
    call(op, args, transfer) {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
      const w = ensure()
      const id = nextId++
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
        w.ref()
        try {
          w.postMessage({ id, op, args }, transfer ?? [])
        } catch (err) {
          waiting.delete(id)
          if (waiting.size === 0) w.unref()
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
    },
    async close() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
      const w = worker
      worker = null
      failAll('closed')
      if (w) await w.terminate()
    },
  }
}

/**
 * The save worker main uses: a thread, once it has answered — else the same ops on this thread.
 * The first call (and the first after the thread died) asks the thread a no-op first; a thread
 * that can't start or doesn't answer in 10 s is never used again this session, and saves carry
 * on, correct, on the main thread. Electron 30 starts a worker from inside app.asar (checked
 * 2026-12-02), so this is a guard, not the expected path.
 */
export function createSaveWorker(start: () => Worker, log: (m: string) => void = () => undefined): SaveWorker {
  let mode: 'unknown' | 'thread' | 'in-process' = 'unknown'
  const thread = createThreadSaveWorker(start, log, () => { if (mode === 'thread') mode = 'unknown' })
  const local = createInProcessSaveWorker()
  let probing: Promise<void> | null = null
  const probe = (): Promise<void> => {
    probing ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          thread.call('release', { saveId: 0 }),
          new Promise((_r, reject) => { timer = setTimeout(() => reject(new Error('no answer in 10 s')), 10_000) }),
        ])
        mode = 'thread'
      } catch (err) {
        mode = 'in-process'
        log(`[library-save] the save worker thread did not start (${err instanceof Error ? err.message : String(err)}); saving on the main thread`)
        void thread.close().catch(() => undefined)
      } finally {
        clearTimeout(timer)
        probing = null
      }
    })()
    return probing
  }
  return {
    get kind() { return mode === 'thread' ? 'thread' as const : 'in-process' as const },
    async call(op, args, transfer) {
      if (mode === 'unknown') await probe()
      return mode === 'in-process' ? local.call(op, args) : thread.call(op, args, transfer)
    },
    close: () => thread.close(),
  }
}
