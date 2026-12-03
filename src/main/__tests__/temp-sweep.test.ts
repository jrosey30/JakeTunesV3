/**
 * Leftover staging files from interrupted writes (main/temp-sweep.ts, Project Fluidity P4-2).
 * The names are the ones found on the MacBook on 2026-12-03.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, utimesSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planSweep, stagingTarget, sweepStagingFiles, findIncompleteBackups, isBackupName, SWEEP_MIN_AGE_MS, type StagingFile } from '../temp-sweep.ts'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

describe('which files are staging files, and for what', () => {
  test('the shapes the app writes', () => {
    assert.equal(stagingTarget('ui-state.json.54703.1794630270691.ccjxcf94.tmp'), 'ui-state.json')
    assert.equal(stagingTarget('index.json.36449.1795904521384.70p5l8sc.tmp'), 'index.json')
    assert.equal(stagingTarget('audio-analysis-queue.json.81234.1791234567890.tmp'), 'audio-analysis-queue.json')
    assert.equal(stagingTarget('locks.json.36449.1795904521384.heal.tmp'), 'locks.json')
    assert.equal(stagingTarget('brain-pull-state.json.4411.tmp'), 'brain-pull-state.json')
    assert.equal(stagingTarget('library-20261128-172158-14875tracks-save.json.tmp'), 'library-20261128-172158-14875tracks-save.json')
  })
  test('never what crash recovery reads, nor anything else', () => {
    for (const name of ['library.json.partial.json', 'library.json.new', 'library.json', 'embeddings.bin.bak', 'mood-index.bin.prune.bak', '12658.alac.partial', 'notes.txt', '.tmp']) {
      assert.equal(stagingTarget(name), null, name)
    }
  })
})

describe('what is removed', () => {
  const now = 1_800_000_000_000
  const old = now - SWEEP_MIN_AGE_MS - 1
  const f = (o: Partial<StagingFile>): StagingFile => ({ name: 'x.json.1.1700000000000.tmp', size: 100, mtimeMs: old, targetMtimeMs: null, ...o })
  test('a day old and empty, superseded, or cut off: removed', () => {
    const v = planSweep([f({ size: 0 }), f({ targetMtimeMs: old + 5 }), f({ targetMtimeMs: old }), f({ parses: false })], now)
    assert.deepEqual(v.map((x) => [x.remove, x.why]), [[true, 'empty'], [true, 'superseded'], [true, 'superseded'], [true, 'truncated']])
  })
  test('a whole file that may be the only copy is kept, and says why', () => {
    const v = planSweep([f({ parses: true }), f({ targetMtimeMs: old - 1000, parses: true }), f({ name: 'embeddings.bin.1.1700000000000.tmp' })], now)
    assert.equal(v.every((x) => !x.remove), true)
    assert.match(v[0].why, /missing/)
    assert.match(v[1].why, /newer than its file/)
  })
  test('anything younger than a day is left alone, whatever it holds', () => {
    const v = planSweep([f({ mtimeMs: now - 60_000, size: 0 }), f({ mtimeMs: now - 60_000, targetMtimeMs: now })], now)
    assert.equal(v.every((x) => !x.remove), true)
  })
})

describe('in a folder', () => {
  test('removes what holds nothing, keeps the rest, never touches other files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'temp-sweep-'))
    try {
      const day = SWEEP_MIN_AGE_MS / 1000
      const at = (name: string, body: string, ageS: number): void => {
        writeFileSync(join(dir, name), body)
        const t = Date.now() / 1000 - ageS
        utimesSync(join(dir, name), t, t)
      }
      at('ui-state.json', '{"a":1}', 10)                                              // the real file, new
      at('ui-state.json.54703.1794630270691.ccjxcf94.tmp', '{"a":0}', 2 * day)       // superseded → removed
      at('index.json.36449.1795904521384.70p5l8sc.tmp', '', 2 * day)                 // empty → removed
      at('queue.json.4411.1794630270691.tmp', '{"jobs":[{"id":1},', 2 * day)        // cut off → removed
      at('notes.json.4411.1794630270691.tmp', '{"a":[]}', 2 * day)                   // whole, no file → kept
      at('library.json.partial.json', '{"tracks":[]}', 2 * day)                      // recovery reads it → untouched
      at('fresh.json.1.1799999999999.tmp', '', 60)                                   // too young → untouched
      const r = await sweepStagingFiles(dir)
      assert.equal(r.removed, 3)
      assert.equal(existsSync(join(dir, 'ui-state.json')), true)
      assert.equal(existsSync(join(dir, 'ui-state.json.54703.1794630270691.ccjxcf94.tmp')), false)
      assert.equal(existsSync(join(dir, 'index.json.36449.1795904521384.70p5l8sc.tmp')), false)
      assert.equal(existsSync(join(dir, 'queue.json.4411.1794630270691.tmp')), false)
      assert.equal(existsSync(join(dir, 'notes.json.4411.1794630270691.tmp')), true)
      assert.equal(existsSync(join(dir, 'library.json.partial.json')), true)
      assert.equal(existsSync(join(dir, 'fresh.json.1.1799999999999.tmp')), true)
      assert.deepEqual(r.kept.map((k) => k.name), ['notes.json.4411.1794630270691.tmp'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('a folder that does not exist is nothing to do', async () => {
    const r = await sweepStagingFiles(join(tmpdir(), 'no-such-folder-' + process.pid))
    assert.deepEqual([r.removed, r.kept.length], [0, 0])
  })
})

// Jake, 2026-12-03: "Exclude all library backups from automatic temporary-file cleanup, including
// incomplete backups. Report them separately."
describe('backups are never cleaned, and incomplete ones are reported', () => {
  const day = SWEEP_MIN_AGE_MS / 1000
  const BACKUPS = {
    'library-20261128-172158-14875tracks-save.json': '{"tracks":[{"id":1}]}',               // a backup
    'library-20261128-172158-14875tracks-save.json.tmp': '{"tracks":[{"id":1},{"id"',       // cut off (the MacBook's, 7.9 MB)
    'library-20261129-090000-14875tracks-auto.json.tmp': '{"tracks":[{"id":1}]}',           // whole, never renamed
    'metadata-overrides-20261128-172159-15588entries-save.json.tmp': '',                     // empty
    'my-backup-before-the-fix.json.4411.1794630270691.tmp': '',                              // a backup by name, empty
  }
  test('in the backups folder or the app folder, whole, cut off or empty: none removed', async () => {
    for (const where of ['backups', 'root']) {
      const dir = mkdtempSync(join(tmpdir(), `temp-sweep-backups-${where}-`))
      try {
        for (const [name, body] of Object.entries(BACKUPS)) {
          writeFileSync(join(dir, name), body)
          const t = Date.now() / 1000 - 30 * day
          utimesSync(join(dir, name), t, t)
        }
        const r = await sweepStagingFiles(dir)
        assert.equal(r.removed, 0, where)
        for (const name of Object.keys(BACKUPS)) assert.equal(existsSync(join(dir, name)), true, `${where}: ${name}`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })
  test('the incomplete ones are listed, oldest first, whole or cut off', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'temp-sweep-incomplete-'))
    try {
      let t = Date.now() / 1000 - 10 * day
      for (const [name, body] of Object.entries(BACKUPS)) { writeFileSync(join(dir, name), body); utimesSync(join(dir, name), t, t); t += 60 }
      const found = await findIncompleteBackups(dir)
      assert.deepEqual(found.map((b) => [b.name, b.whole]), [
        ['library-20261128-172158-14875tracks-save.json.tmp', false],
        ['library-20261129-090000-14875tracks-auto.json.tmp', true],
        ['metadata-overrides-20261128-172159-15588entries-save.json.tmp', false],
        ['my-backup-before-the-fix.json.4411.1794630270691.tmp', false],
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('what counts as a backup', () => {
    for (const n of ['library-20261128-172158-14875tracks-save.json.tmp', 'metadata-overrides-20261128-172159-1entries-x.json', 'library.json.backup-1.tmp', 'BACKUP-old.json.tmp']) assert.equal(isBackupName(n), true, n)
    for (const n of ['ui-state.json.54703.1794630270691.ccjxcf94.tmp', 'index.json.1.1794630270691.tmp', 'library.json.partial.json']) assert.equal(isBackupName(n), false, n)
  })
  test('the launch never sweeps the backups folder and reports incomplete backups on their own line', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const src = readFileSync(join(here, '..', 'index.ts'), 'utf-8')
    const at = src.indexOf('[temp-sweep]')
    const block = src.slice(src.lastIndexOf('setTimeout(() => {', at), src.indexOf('}, 120_000)', at))
    assert.match(block, /for \(const dir of \[ud, join\(ud, 'artwork'\)\]\)/)
    assert.doesNotMatch(block, /join\(ud, 'backups'\)/)
    assert.match(block, /findIncompleteBackups\(join\(STATE_DIR, 'backups'\)\)/)
    assert.match(block, /\[backups\] incomplete backup kept \(never removed automatically\)/)
  })
})
