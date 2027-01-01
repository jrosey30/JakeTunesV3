/**
 * Removing a test's temp folder never fails the suite (temp-dirs.ts, 2026-12-17).
 * The late write here is a real one, made between the listing and the rmdir, so
 * the ENOTEMPTY is the file system's own.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { rm, rmdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { removeTempDir, tempDir } from './temp-dirs.ts'

/** What rm does, with a file written after it listed the folder. */
async function removeWithLateWrite(dir: string): Promise<void> {
  const listed = readdirSync(dir)
  await writeFile(join(dir, `late-${listed.length}-${Date.now()}.json`), '{}')
  for (const name of listed) await rm(join(dir, name), { recursive: true, force: true })
  await rmdir(dir)
}

it('a file written while the folder is being removed: the next try lists it and takes it too', async () => {
  const dir = await tempDir('temp-dirs-late-')
  await writeFile(join(dir, 'early.json'), '{}')
  await assert.rejects(removeWithLateWrite(dir), { code: 'ENOTEMPTY' })
  let tries = 0
  await removeTempDir(dir, (d) => (++tries < 3 ? removeWithLateWrite(d) : rm(d, { recursive: true, force: true })), 1)
  assert.equal(tries, 3)
  assert.equal(existsSync(dir), false)
})

it('a folder that never stops being written to: a warning that names it, not a failure', async (t) => {
  const dir = await tempDir('temp-dirs-busy-')
  const warn = t.mock.method(console, 'warn', () => undefined)
  await removeTempDir(dir, removeWithLateWrite, 1)
  assert.equal(warn.mock.callCount(), 1)
  assert.match(String(warn.mock.calls[0].arguments[0]), /temp-dirs-busy-.* is still there: ENOTEMPTY/)
})
