/**
 * Temp folders a test file makes, removed when that file's tests end.
 *
 * 2026-11-28: tests that called mkdtemp under tmpdir() and never removed the
 * folder left 510 of them, 48 GB, in the MacBook's per-user temp folder
 * (sync-convert-cache.test.ts wrote two 600 MB files a run) and nearly filled
 * the disk. A folder made here is removed by a root `after` hook, which runs
 * once every test in the file has finished, passed or failed. Node's test
 * runner gives each test file its own process, so one file's hook never
 * removes another file's folders.
 *
 * Cleaning up never fails a file whose tests passed (2026-12-17: a late write
 * landed in a folder while it was being removed, and ENOTEMPTY failed the
 * suite). It looks at the folder again and retries; a folder that still won't
 * go is named in a warning. The fix for one of those is in its test: wait for
 * the work it started.
 */
import { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const made: string[] = []

// Registered when the file loads, so the hook belongs to the root of the
// file's test tree, not to whichever test made the first folder.
after(async () => { await Promise.all(made.map((d) => removeTempDir(d))) })
// A test that calls process.exit skips the hook; this still cleans up, and takes
// a folder a late write made again after the hook.
process.on('exit', () => {
  for (const d of made) try { rmSync(d, { recursive: true, force: true }) } catch { /* the hook's warning named it */ }
})

const TRIES = 10

/** Remove a folder something may still be writing into: each try lists it afresh. Never throws. */
export async function removeTempDir(dir: string, remove: (dir: string) => Promise<void> = (d) => rm(d, { recursive: true, force: true }), waitMs = 50): Promise<void> {
  for (let n = 1; ; n++) {
    try { return await remove(dir) } catch (err) {
      if (n === TRIES) return console.warn(`[temp-dirs] ${dir} is still there: ${(err as Error)?.message ?? err}`)
      await new Promise((r) => setTimeout(r, n * waitMs))
    }
  }
}

function remember(dir: string): string {
  made.push(dir)
  return dir
}

/** mkdtemp(join(tmpdir(), prefix)), removed after this file's tests. */
export async function tempDir(prefix: string): Promise<string> {
  return remember(await mkdtemp(join(tmpdir(), prefix)))
}

/** mkdtempSync(join(tmpdir(), prefix)), removed after this file's tests. */
export function tempDirSync(prefix: string): string {
  return remember(mkdtempSync(join(tmpdir(), prefix)))
}
