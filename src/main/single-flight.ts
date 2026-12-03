/**
 * One run at a time (Project Fluidity P4-1, 2026-12-03). A caller that arrives while a run is
 * under way gets that run's promise instead of starting a second one; the next caller after it
 * settles starts a new run.
 *
 * The run is owned BEFORE anything is awaited. The brain pull's own guard (`if (busy) return;
 * await nasAvailable(); busy = true`) let every caller in during the NAS check: in the audit's
 * harness two pulls in one tick read homemini's ~68 MB brain files twice, a staggered second one
 * read them again, and one of the overlapping state writes failed its rename.
 *
 * Pure (no Electron): src/main/__tests__/single-flight.test.ts.
 */
export function singleFlight<A extends unknown[]>(run: (...args: A) => Promise<void>): (...args: A) => Promise<void> {
  let current: Promise<void> | null = null
  return (...args: A): Promise<void> => {
    if (current) return current
    const p: Promise<void> = Promise.resolve()
      .then(() => run(...args))
      .finally(() => { if (current === p) current = null })
    current = p
    return p
  }
}

/**
 * Latest wins (Project Fluidity P4-2): one write at a time, and calls made while one is under way
 * fold into ONE more write, which reads the newest state when it starts. Every caller's promise
 * settles once a write that started after its call has finished. For a writer that saves the whole
 * of something on every change (the analysis queue: every job of a 6,000-song backfill).
 */
export function latestWins(write: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let next: Promise<void> | null = null
  const start = (): Promise<void> => {
    const p = Promise.resolve().then(write).finally(() => {
      if (running === p) running = null
    })
    running = p
    return p
  }
  return (): Promise<void> => {
    if (!running) return start()
    if (!next) {
      const after = running
      next = after.catch(() => undefined).then(() => { next = null; return start() })
    }
    return next
  }
}
