/**
 * save-library: the one writer of library.json (Project Fluidity Step 3, P1-1, 2026-12-02).
 *
 * Extracted from index.ts (saveLibraryImpl + mirrorLibraryToNas) with the SAME steps in the
 * SAME order; what moved is where the heavy work runs. Before: the main process received the
 * whole library as objects over IPC, re-read and parsed the old file, stringified the new one
 * twice, hashed and encoded it — ~257 ms of a blocked main process per save at 15k songs, 943
 * ms at 50k (Dr. Claude/268-fluidity). Now the renderer sends the file's exact bytes (packed
 * off its own main thread, renderer/libraryPack.ts) and every parse, stringify, hash and write
 * runs in the library save worker (library-save-ops.ts). This module keeps every decision and
 * side effect on main, in order:
 *
 *   1. refusals before anything is read: saves locked; a list built before another writer's
 *      changes (library-save-base.ts); library.json newer on disk than both our load and our
 *      last write (another process wrote it)
 *   2. prepare (worker): parse, shrink refusal (save-guards.ts), deleted paths, tombstones, digest
 *   3. stage <library>.partial.json + fsync (worker) → stamp our own write (the file watcher's
 *      self-write window) → rename + fsync dir + stat (worker) → the library cache re-reads
 *   4. verify the landed hash; heal by staged rename if it differs (worker)
 *   5. the NAS copy (worker, best-effort, latest wins: an older copy never lands after a newer
 *      one), the deleted-songs bookkeeping, the throttled backup snapshot (worker)
 *   6. deleted audio (unlink cap, iPod rebuild), sync trigger — main, as before
 *
 * Saves run one at a time, in the order they arrive (the chain): a later save can never be
 * overtaken by an earlier one. The file protocol (tmp name, fsyncs, rename, verify, heal) is
 * unchanged, so crash recovery (staged-recovery.ts) sees exactly what it always saw.
 */
import type { SaveWorker } from './library-save-worker-client.ts'
import type { SaveRefusal } from './save-guards.ts'
import type { TrackTombstone } from './track-tombstones.ts'
import { libraryFileText } from '../common/library-file.ts'

export interface LibrarySaveOptions {
  /** Recovery paths: skips the conflict checks and the shrink refusal. */
  force?: boolean
  /** A hub adoption: its dropped rows are not deletions (no unlink, no tombstones). */
  adoption?: boolean
  /** The read this list was built on (library-save-base.ts). */
  baseSeq?: number
}

export type LibrarySaveResult =
  | { ok: true; deletedPaths: number; preservedOrphanCount: number; seq: number }
  | ({ ok: false; error: string } & Record<string, unknown>)

export interface LibrarySaverDeps {
  libraryPath: string
  worker: SaveWorker
  isSaveLocked(): string | null
  saveBase: { isStale(baseSeq?: number): boolean; noteSelfWrite(mtimeMs: number): number }
  mtimes: { lastLoaded(): number; lastSelfWrite(): number; setLastSelfWrite(ms: number): void }
  /** library.json's mtime on disk now (ms, rounded), or null when it is briefly missing. */
  diskMtime(): Promise<number | null>
  /** The parsed-library cache: it re-reads the file on its next use. */
  invalidateCache(): void
  /** Another writer got there first: drop the cache and tell the renderer to reload. */
  externalChange(): void
  setDigest(digest: string): void
  /** The deleted-songs bookkeeping (phone-import-guard.ts). Never throws. */
  afterSave(r: { maxId: number; tombstones: TrackTombstone[] }, ctx: { adoption?: boolean; force?: boolean }): Promise<void>
  /** Where the NAS copy goes now, or null: a replica, or the NAS breaker is open. */
  mirrorTarget(): Promise<string | null>
  /** Before a retry: is the NAS still worth trying? */
  nasStillAvailable(): Promise<boolean>
  /** The throttled backup snapshot (backup.ts): its paths when one is due now, else null. */
  claimSnapshot(): { backupDir: string; overridesPath: string } | null
  clearImportedFingerprints(): void
  /** Deleted songs' audio (unlink cap, iPod rebuild); returns how many files were kept as orphans. */
  commitDeletions(paths: string[], ctx: { force?: boolean; adoption: boolean }): Promise<number>
  triggerSync(): void
  ipcError(err: unknown): string
  now?: () => Date
  log?: (m: string) => void
  warn?: (m: string) => void
  error?: (m: string) => void
}

export interface LibrarySaver {
  /** A save of the file's exact bytes (common/library-file.ts), queued behind any save in progress. */
  saveBytes(bytes: Uint8Array, opts?: LibrarySaveOptions): Promise<LibrarySaveResult>
  /** A save of the library as objects (the older IPC): packed here, then the same save. */
  saveObjects(tracks: unknown[], playlists: unknown[] | undefined, opts?: LibrarySaveOptions): Promise<LibrarySaveResult>
  /**
   * Another writer of library.json takes its turn on the same chain (remove-dead-tracks), so it
   * can never overlap a save or be overtaken by one.
   */
  runExclusive<T>(run: () => Promise<T>): Promise<T>
  /** The last save queued, settled (quit waits for this). */
  settled(): Promise<unknown>
  /** The NAS copy in progress, if any, settled (tests). */
  mirrorSettled(): Promise<void>
}

export function createLibrarySaver(d: LibrarySaverDeps): LibrarySaver {
  const log = d.log ?? ((m: string) => console.log(m))
  const warn = d.warn ?? ((m: string) => console.warn(m))
  const error = d.error ?? ((m: string) => console.error(m))
  const now = d.now ?? (() => new Date())
  let chain: Promise<unknown> = Promise.resolve()
  let nextSaveId = 1
  let saidObjects = false

  // ── The NAS copy: best-effort, never on the save's path, latest wins ──
  // Until 2026-12-02 each save started its own copy and two could run at once, so an older
  // copy could finish after a newer one. Now one copy runs at a time and only the newest
  // waiting save is copied next.
  let mirrorWanted: number | null = null
  let mirrorRunningId: number | null = null
  let mirrorLoop: Promise<void> | null = null
  const release = (saveId: number): void => { void d.worker.call('release', { saveId }).catch(() => undefined) }
  async function mirrorOnce(saveId: number): Promise<void> {
    const nasPath = await d.mirrorTarget().catch(() => null)
    if (!nasPath) return
    // Two attempts: SMB rename intermittently fails "Resource busy"; a quick retry usually lands.
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (attempt > 1 && !(await d.nasStillAvailable().catch(() => false))) return   // the first try may have just found out
      try {
        await d.worker.call('mirror', { saveId, nasPath })
        return   // the staged copy parsed clean and was renamed live
      } catch (err) {
        if (attempt === 2) warn(`[mirror] NAS backup push failed after retry (harmless — local is truth): ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  function queueMirror(saveId: number): void {
    const superseded = mirrorWanted
    mirrorWanted = saveId
    if (superseded !== null) release(superseded)   // never copied: a newer save is waiting
    if (mirrorLoop) return
    mirrorLoop = (async () => {
      while (mirrorWanted !== null) {
        const id = mirrorWanted
        mirrorWanted = null
        mirrorRunningId = id
        try { await mirrorOnce(id) } finally { mirrorRunningId = null; release(id) }
      }
    })().finally(() => { mirrorLoop = null })
  }
  const heldForMirror = (saveId: number): boolean => mirrorWanted === saveId || mirrorRunningId === saveId

  async function saveNow(bytes: Uint8Array, o: LibrarySaveOptions): Promise<LibrarySaveResult> {
    const force = o.force === true
    // Bug #1 guard: booted in local-fallback mode and the NAS came back — refuse until restart.
    const lockReason = d.isSaveLocked()
    if (lockReason) {
      warn(`[save-library] refused (saves locked): ${lockReason}`)
      return { ok: false, error: 'state-save-locked', reason: lockReason }
    }
    // A list built before a read that brought in another writer's changes (library-save-base.ts).
    if (!force && d.saveBase.isStale(o.baseSeq)) {
      warn(`[save-library] EXTERNAL-WRITE CONFLICT: this list was built on read ${o.baseSeq}, before another writer's changes were read. Refusing to overwrite.`)
      return { ok: false, error: 'external-write-conflict', reason: 'stale-base' }
    }
    // Bug #2 guard: on disk newer than both our load and our own last write (2 s tolerance).
    const lastLoaded = d.mtimes.lastLoaded()
    if (!force && lastLoaded > 0) {
      const onDiskMtime = await d.diskMtime().catch(() => null)
      if (onDiskMtime !== null) {
        const lastSelf = d.mtimes.lastSelfWrite()
        const driftFromLoad = onDiskMtime - lastLoaded
        const driftFromSelfWrite = onDiskMtime - lastSelf
        if (driftFromLoad > 2000 && driftFromSelfWrite > 2000) {
          warn(`[save-library] EXTERNAL-WRITE CONFLICT: on-disk mtime ${onDiskMtime} > load ${lastLoaded} (+${driftFromLoad}ms) AND > self-write ${lastSelf} (+${driftFromSelfWrite}ms). Refusing to overwrite.`)
          d.externalChange()
          return { ok: false, error: 'external-write-conflict', onDiskMtime, lastLoadedMtime: lastLoaded, lastSelfWriteMtime: lastSelf }
        }
      }
    }

    const saveId = nextSaveId++
    let releaseAtEnd = true
    try {
      // The bytes move to the worker (not copied). A view into a larger buffer is copied first.
      const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()
      const prep = await d.worker.call('prepare', {
        saveId, bytes: own, libraryPath: d.libraryPath, force, adoption: o.adoption === true, deletedAt: now().toISOString(),
      }, [own.buffer as ArrayBuffer])
      if (!prep.ok) {
        error(`[save-library] refused: the save was not a library (${prep.detail})`)
        return { ok: false, error: 'bad-payload' }
      }
      // ── Data-loss circuit-breaker (2026-05-29 shedding incident) ──
      if (prep.refusal) {
        const r: SaveRefusal = prep.refusal
        warn(`[save-library] REFUSED (${r.error}): ${prep.prevCount} → ${prep.newCount} tracks. Pass force to override.`)
        d.externalChange()
        return { ok: false, ...r }
      }
      if (prep.newCount < prep.prevCount) {
        warn(`[save-library] library shrinking ${prep.prevCount} → ${prep.newCount} (-${prep.prevCount - prep.newCount}); audio preserved unless small & deliberate (see unlink guard).`)
      }
      // The AI's library digest, from the tracks this save holds (before the write, as before).
      d.setDigest(prep.digest)

      // ── Atomic write: tmp → fsync → rename → fsync dir ──
      const tmp = d.libraryPath + '.partial.json'   // the name crash recovery looks for (staged-recovery.ts)
      await d.worker.call('stage', { saveId, tmp })
      // Brief 016: stamp our own write BEFORE the rename, so the file watcher (which fires with
      // the rename) never takes it for another writer's; the stat after refines it.
      d.mtimes.setLastSelfWrite(Date.now())
      const renamed = await d.worker.call('rename', { tmp, dest: d.libraryPath })
      if (renamed.mtimeMs !== null) d.mtimes.setLastSelfWrite(renamed.mtimeMs)
      d.invalidateCache()

      // ── Torn-write self-heal (NAS/SMB): verify by HASH, heal by staged rename (Brief 166) ──
      const verify = await d.worker.call('verify', { dest: d.libraryPath, hash: prep.hash })
      if (!verify.ok) {
        error(`[save-library] post-write verify failed (landed hash ${verify.actualHash ?? 'unreadable'} != written ${prep.hash}); self-healing via staged rename`)
        try {
          d.mtimes.setLastSelfWrite(Date.now())
          const healed = await d.worker.call('heal', { saveId, tmp, dest: d.libraryPath })
          if (healed.mtimeMs !== null) d.mtimes.setLastSelfWrite(healed.mtimeMs)
          d.invalidateCache()
        } catch (healErr) {
          error(`[save-library] self-heal staged write also failed: ${healErr instanceof Error ? healErr.message : String(healErr)}`)
        }
      }
      const savedSeq = d.saveBase.noteSelfWrite(d.mtimes.lastSelfWrite())

      // Best-effort, never on this save's path: the NAS copy, the deleted-songs bookkeeping,
      // the backup snapshot (≤ 1 per 30 min).
      queueMirror(saveId)
      releaseAtEnd = false
      void d.afterSave({ maxId: prep.maxId, tombstones: prep.tombstones }, { adoption: o.adoption, force })
      const snap = d.claimSnapshot()
      if (snap) {
        void d.worker.call('snapshot', { libraryPath: d.libraryPath, backupDir: snap.backupDir, overridesPath: snap.overridesPath, reason: 'save' })
          .catch((err) => warn(`[backup] auto-snapshot failed: ${err instanceof Error ? err.message : String(err)}`))
      }
      // Disk now holds the current library: the import-session fingerprints have done their job.
      d.clearImportedFingerprints()

      // ── Commit deletions (unlink cap, iPod rebuild) ──
      const preservedOrphanCount = prep.deletedPaths.length > 0
        ? await d.commitDeletions(prep.deletedPaths, { force, adoption: o.adoption === true })
        : 0
      d.triggerSync()
      return { ok: true, deletedPaths: prep.deletedPaths.length, preservedOrphanCount, seq: savedSeq }
    } catch (err) {
      return { ok: false, error: d.ipcError(err) }
    } finally {
      if (releaseAtEnd && !heldForMirror(saveId)) release(saveId)
    }
  }

  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    // One save at a time, in arrival order. Both arms run the save: a failed save never stops the next.
    const next = chain.then(run, run)
    chain = next.catch(() => {})
    return next
  }

  return {
    saveBytes: (bytes, opts = {}) => enqueue(() => saveNow(bytes, opts)),
    saveObjects: (tracks, playlists, opts = {}) => enqueue(() => {
      // The older path (objects over IPC): packed here, on main, exactly as the file is written.
      if (!saidObjects) { saidObjects = true; log('[save-library] a save arrived as objects (the renderer could not pack it); packed on the main thread') }
      return saveNow(Buffer.from(libraryFileText(tracks, playlists), 'utf-8'), opts)
    }),
    runExclusive: (run) => enqueue(run),
    settled: () => chain,
    mirrorSettled: async () => { while (mirrorLoop) await mirrorLoop },
  }
}
