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
 */
import { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const made: string[] = []

// Registered when the file loads, so the hook belongs to the root of the
// file's test tree, not to whichever test made the first folder.
after(async () => {
  await Promise.all(made.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})
// A test that calls process.exit skips the hook; this still cleans up.
process.on('exit', () => { for (const d of made) rmSync(d, { recursive: true, force: true }) })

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
