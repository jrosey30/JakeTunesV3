/**
 * The heavy half of a library save, run OFF the main thread (Project Fluidity Step 3, P1-1).
 *
 * Measured before (Electron 30, 15k songs): one save held the main process for ~257 ms —
 * receiving the library over IPC, re-reading and parsing the old file, stringifying the new
 * one twice (local + NAS), hashing, encoding, parsing the NAS copy. Every one of those steps
 * now runs here, in the library save worker (library-save-worker.ts), on the exact bytes the
 * renderer packed (common/library-file.ts). Main keeps every decision and every side effect
 * (library-save.ts); this module only reads, computes, writes and renames, step by step, when
 * main asks — so the order of a save, its guards and its file protocol are what they were:
 *
 *   prepare   parse the new bytes and the file on disk → counts, shrink refusal, deleted
 *             paths, tombstones, highest id, AI digest, sha256 (nothing is written)
 *   stage     <library>.partial.json ← bytes, fsync           (the staged-recovery name)
 *   rename    rename over library.json, fsync the directory, stat → mtime
 *   verify    hash what landed against the bytes (Brief 166)
 *   heal      staged rename again when verify failed
 *   mirror    the NAS copy: unique tmp, fsync, parse-verify, rename (atomic-publish.ts)
 *   snapshot  the throttled backup snapshot (backup-core.ts)
 *
 * One set of ops per worker; the bytes of each save are kept by id until main releases them.
 * Also run in-process (tests, and if a worker thread can't start): same code, same results.
 */
import { readFile, writeFile, rename, stat, open } from 'node:fs/promises'
import { fsyncFile, fsyncParentDir } from './fs-durability.ts'
import { hashBytes, verifyLandedFile, stagePayloadAndRename } from './save-verify.ts'
import { shouldRefuseSave, type SaveRefusal } from './save-guards.ts'
import { computeDeletedPaths } from './library-deletions.ts'
import { tombstonesForRemoved, type TrackTombstone } from './track-tombstones.ts'
import { raiseHighWater } from './track-id-high-water.ts'
import { computeLibraryDigest, type DigestTrack } from './library-digest.ts'
import { atomicPublishToNas } from './atomic-publish.ts'
import { snapshotLibraryAt, snapshotOverridesAt } from './backup-core.ts'

export type PrepareResult =
  | {
      ok: true
      prevCount: number
      newCount: number
      refusal: SaveRefusal | null
      deletedPaths: string[]
      tombstones: TrackTombstone[]
      maxId: number
      digest: string
      hash: string
      bytes: number
    }
  | { ok: false; error: 'bad-payload'; detail: string }

export interface SaveOpsArgs {
  prepare: { saveId: number; bytes: Uint8Array; libraryPath: string; force?: boolean; adoption?: boolean; deletedAt: string }
  stage: { saveId: number; tmp: string }
  rename: { tmp: string; dest: string }
  verify: { dest: string; hash: string }
  heal: { saveId: number; tmp: string; dest: string }
  mirror: { saveId: number; nasPath: string }
  snapshot: { libraryPath: string; backupDir: string; overridesPath: string; reason: string }
  release: { saveId: number }
}
export interface SaveOpsResults {
  prepare: PrepareResult
  stage: { ok: true }
  rename: { mtimeMs: number | null }
  verify: { ok: boolean; actualHash: string | null }
  heal: { mtimeMs: number | null }
  mirror: { ok: true }
  snapshot: { ok: true; tracks: number | null }
  release: { ok: true }
}
export type SaveOp = keyof SaveOpsArgs

const decoder = new TextDecoder('utf-8', { fatal: true })

export function createSaveOps(): { run<K extends SaveOp>(op: K, args: SaveOpsArgs[K]): Promise<SaveOpsResults[K]>; held(): number } {
  const held = new Map<number, Uint8Array>()
  const bytesOf = (saveId: number): Uint8Array => {
    const b = held.get(saveId)
    if (!b) throw new Error(`save ${saveId}: no bytes held (released or never prepared)`)
    return b
  }

  const ops: { [K in SaveOp]: (a: SaveOpsArgs[K]) => Promise<SaveOpsResults[K]> } = {
    async prepare(a) {
      // What the renderer packed must be a library: a JSON object with a tracks array.
      let text: string
      let next: { tracks?: unknown; playlists?: unknown }
      try {
        text = decoder.decode(a.bytes)
        next = JSON.parse(text) as { tracks?: unknown; playlists?: unknown }
      } catch (err) {
        return { ok: false, error: 'bad-payload', detail: err instanceof Error ? err.message : String(err) }
      }
      if (!next || typeof next !== 'object' || !Array.isArray(next.tracks) || (next.playlists !== undefined && !Array.isArray(next.playlists))) {
        return { ok: false, error: 'bad-payload', detail: 'not { tracks: [], playlists: [] }' }
      }
      const tracks = next.tracks as Array<{ id?: number | string; path?: string; audioFingerprint?: unknown }>
      // The library on disk, read ONCE — the shrink guard and the deleted-paths diff (as before).
      let prevTracks: Array<{ id?: number | string; path?: string; audioFingerprint?: unknown }> = []
      try {
        const prevLib = JSON.parse(await readFile(a.libraryPath, 'utf-8')) as { tracks?: typeof prevTracks }
        prevTracks = Array.isArray(prevLib.tracks) ? prevLib.tracks : []
      } catch { /* first save / unreadable — no prior state to protect */ }
      let digest = ''
      try { digest = computeLibraryDigest(tracks as DigestTrack[]) } catch { digest = '' }
      held.set(a.saveId, a.bytes)
      return {
        ok: true,
        prevCount: prevTracks.length,
        newCount: tracks.length,
        refusal: shouldRefuseSave(prevTracks.length, tracks.length, a.force),
        deletedPaths: computeDeletedPaths(prevTracks, tracks),
        // What this save deleted (track-tombstones.ts): an adoption or a forced save records none.
        tombstones: a.adoption === true || a.force === true ? [] : tombstonesForRemoved(prevTracks, tracks, a.deletedAt),
        maxId: raiseHighWater(0, [...prevTracks.map((t) => t?.id), ...tracks.map((t) => t?.id)]),
        digest,
        hash: hashBytes(a.bytes),
        bytes: a.bytes.byteLength,
      }
    },
    async stage(a) {
      await writeFile(a.tmp, bytesOf(a.saveId))
      // Brief 168: fsync the staged file BEFORE the rename (rename alone does not survive a power loss).
      await fsyncFile(a.tmp)
      return { ok: true }
    },
    async rename(a) {
      await rename(a.tmp, a.dest)
      await fsyncParentDir(a.dest)
      try { return { mtimeMs: Math.round((await stat(a.dest)).mtimeMs) } } catch { return { mtimeMs: null } }
    },
    async verify(a) {
      return verifyLandedFile(a.dest, a.hash)
    },
    async heal(a) {
      // Never an in-place write on the live file: the staged path + rename again.
      await stagePayloadAndRename(a.tmp, a.dest, bytesOf(a.saveId))
      try { return { mtimeMs: Math.round((await stat(a.dest)).mtimeMs) } } catch { return { mtimeMs: null } }
    },
    async mirror(a) {
      const bytes = bytesOf(a.saveId)
      await atomicPublishToNas(
        a.nasPath,
        async (tmp) => {
          const fh = await open(tmp, 'w')
          try {
            await fh.writeFile(bytes)
            try { await fh.sync() } catch { /* fsync best-effort on SMB */ }
          } finally {
            await fh.close()
          }
        },
        { verifyJson: true },
      )
      return { ok: true }
    },
    async snapshot(a) {
      const info = await snapshotLibraryAt(a.libraryPath, a.backupDir, a.reason)
      // Brief 171: metadata-overrides.json rides every library snapshot point.
      await snapshotOverridesAt(a.overridesPath, a.backupDir, a.reason)
      return { ok: true, tracks: info?.trackCount ?? null }
    },
    async release(a) {
      held.delete(a.saveId)
      return { ok: true }
    },
  }

  return {
    run: (op, args) => (ops[op] as (a: unknown) => Promise<unknown>)(args) as never,
    held: () => held.size,
  }
}
