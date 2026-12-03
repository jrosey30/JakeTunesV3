/**
 * Leftover staging files from interrupted writes, cleared once after launch (Project Fluidity
 * P4-2, 2026-12-03).
 *
 * An atomic write stages `<file>.<pid>.<time>[.<random>].tmp` (or `<file>.tmp`) and renames it
 * over `<file>`. A write cut off by a quit, a crash or a full disk leaves the staging file behind,
 * and nothing ever looked at it again: 14,282 of them (3.6 GB) from the analysis queue alone by
 * 2026-12-02, and since that clean-up a ui-state, two artwork-index and two backup ones.
 *
 * Only staging files are touched (never `library.json.partial.json` / `.new`, which crash recovery
 * reads, nor anything not ending in `.tmp`), only in the app's own folders, only when a day old,
 * never a backup of any kind, and only when they hold nothing anyone could need:
 *   - empty;
 *   - superseded: the file it was staged for exists and is at least as new;
 *   - a JSON file cut off mid-write (it does not parse), so it can never be restored from.
 * Anything else is kept and reported: it may be the only copy of what it was staging.
 *
 * Backups are never cleaned (Jake, 2026-12-03: "Exclude all library backups from automatic
 * temporary-file cleanup, including incomplete backups. Report them separately."): a backup's
 * name (`library-…`, `metadata-overrides-…`, anything with "backup" in it) is never removed here,
 * whole or cut off, and the launch does not sweep the backups folder at all.
 * `findIncompleteBackups` lists the ones an interrupted backup left, for the log.
 *
 * `planSweep` is pure (src/main/__tests__/temp-sweep.test.ts); `sweepStagingFiles` does the I/O.
 */
import { readdir, stat, readFile, unlink } from 'fs/promises'
import { join } from 'path'

export const SWEEP_MIN_AGE_MS = 24 * 3600_000

/** A backup, or a backup being written: never cleaned automatically, whatever state it is in. */
export function isBackupName(name: string): boolean {
  return /^(library|metadata-overrides)-\d{8}-\d{6}/i.test(name) || /backup/i.test(name)
}

/** `<dest>.<pid>.<ms>[.<rand>][.heal].tmp`, `<dest>.<pid>.tmp`, `<dest>.tmp` → `<dest>`. */
export function stagingTarget(name: string): string | null {
  if (!name.endsWith('.tmp')) return null
  const withTime = /^(.+?)\.\d{1,7}\.\d{12,14}(?:\.[a-z0-9]{4,12})?(?:\.heal)?\.tmp$/.exec(name)
  if (withTime) return withTime[1]
  const withPid = /^(.+?)\.\d{1,7}\.tmp$/.exec(name)
  if (withPid) return withPid[1]
  const plain = /^(.+\.[a-z0-9]{2,5})\.tmp$/i.exec(name)
  if (plain) return plain[1]
  return null
}

export interface StagingFile {
  name: string
  size: number
  mtimeMs: number
  /** The file it was staged for: its mtime, or null when it doesn't exist. */
  targetMtimeMs: number | null
  /** For a JSON target: whether the staged bytes parse (undefined: not checked / not JSON). */
  parses?: boolean
}

export type SweepVerdict = { name: string; remove: true; why: 'empty' | 'superseded' | 'truncated' } | { name: string; remove: false; why: string }

export function planSweep(files: StagingFile[], now: number, minAgeMs = SWEEP_MIN_AGE_MS): SweepVerdict[] {
  return files.map((f): SweepVerdict => {
    if (isBackupName(f.name)) return { name: f.name, remove: false, why: 'a backup: never cleaned automatically' }
    if (now - f.mtimeMs < minAgeMs) return { name: f.name, remove: false, why: 'recent (a write may still be using it)' }
    if (f.size === 0) return { name: f.name, remove: true, why: 'empty' }
    if (f.targetMtimeMs !== null && f.targetMtimeMs >= f.mtimeMs) return { name: f.name, remove: true, why: 'superseded' }
    if (f.parses === false) return { name: f.name, remove: true, why: 'truncated' }
    return { name: f.name, remove: false, why: f.targetMtimeMs === null ? 'its file is missing: may be the only copy' : 'newer than its file: may be the only copy' }
  })
}

export interface SweepResult {
  dir: string
  removed: number
  bytes: number
  /** What was removed (or, in a dry run, would be), and why. */
  removedNames: Array<{ name: string; why: string; size: number }>
  kept: Array<{ name: string; why: string }>
}

/** Look at `dir`'s staging files (not its subfolders) and remove the ones `planSweep` says hold nothing. */
export async function sweepStagingFiles(dir: string, now = Date.now(), minAgeMs = SWEEP_MIN_AGE_MS, opts: { dryRun?: boolean } = {}): Promise<SweepResult> {
  const out: SweepResult = { dir, removed: 0, bytes: 0, removedNames: [], kept: [] }
  let names: string[]
  try { names = await readdir(dir) } catch { return out }
  const files: StagingFile[] = []
  for (const name of names) {
    const target = stagingTarget(name)
    if (!target || isBackupName(name)) continue
    const st = await stat(join(dir, name)).catch(() => null)
    if (!st || !st.isFile()) continue
    const tst = await stat(join(dir, target)).catch(() => null)
    const f: StagingFile = { name, size: st.size, mtimeMs: st.mtimeMs, targetMtimeMs: tst ? tst.mtimeMs : null }
    // Only a day-old JSON staging file that nothing supersedes is read, to see whether it is whole.
    if (target.endsWith('.json') && st.size > 0 && now - st.mtimeMs >= minAgeMs && !(tst && tst.mtimeMs >= st.mtimeMs)) {
      try { JSON.parse(await readFile(join(dir, name), 'utf-8')); f.parses = true } catch { f.parses = false }
    }
    files.push(f)
  }
  for (const v of planSweep(files, now, minAgeMs)) {
    if (!v.remove) { if (!v.why.startsWith('recent')) out.kept.push({ name: v.name, why: v.why }); continue }
    const size = files.find((f) => f.name === v.name)?.size ?? 0
    if (opts.dryRun) { out.removed++; out.bytes += size; out.removedNames.push({ name: v.name, why: v.why, size }); continue }
    try { await unlink(join(dir, v.name)); out.removed++; out.bytes += size; out.removedNames.push({ name: v.name, why: v.why, size }) } catch { /* gone already */ }
  }
  return out
}

export interface IncompleteBackup { name: string; size: number; mtimeMs: number; whole: boolean }

/**
 * The backups an interrupted write left in `dir` (`<backup>.json.tmp`): reported, never removed.
 * `whole`: the bytes parse (the write finished, the rename did not).
 */
export async function findIncompleteBackups(dir: string): Promise<IncompleteBackup[]> {
  let names: string[]
  try { names = await readdir(dir) } catch { return [] }
  const out: IncompleteBackup[] = []
  for (const name of names) {
    if (!name.endsWith('.tmp') || !isBackupName(name)) continue
    const st = await stat(join(dir, name)).catch(() => null)
    if (!st || !st.isFile()) continue
    let whole = false
    if (st.size > 0) { try { JSON.parse(await readFile(join(dir, name), 'utf-8')); whole = true } catch { /* cut off */ } }
    out.push({ name, size: st.size, mtimeMs: st.mtimeMs, whole })
  }
  return out.sort((a, b) => a.mtimeMs - b.mtimeMs)
}
