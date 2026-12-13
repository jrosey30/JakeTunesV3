/**
 * The Full Set spots on disk (main/fullset-positions.ts): one small JSON file
 * in the app's data folder, written atomically, one write at a time.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createFullSetPositionsStore, FULLSET_POSITIONS_FILE } from '../fullset-positions.ts'

const spot = (positionMs: number) => ({ positionMs, durationMs: 7_200_000, savedAt: '2026-12-13T00:00:00.000Z' })

describe('fullset positions store', () => {
  it('no file reads as empty; a save lands on disk, keyed by merged track id', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fsp-'))
    try {
      const path = join(dir, FULLSET_POSITIONS_FILE)
      const store = createFullSetPositionsStore(path)
      assert.deepEqual((await store.load()).spots, {})
      await store.set(77, spot(1000))
      await store.set(78, spot(2000))
      await store.set(77, null)
      const disk = JSON.parse(readFileSync(path, 'utf8'))
      assert.deepEqual(disk, { version: 1, spots: { '78': spot(2000) } })
      assert.deepEqual(readdirSync(dir), [FULLSET_POSITIONS_FILE], 'no staging litter')
      const again = createFullSetPositionsStore(path)
      assert.deepEqual((await again.load()).spots, { '78': spot(2000) })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('writes one at a time, in order: the last save wins', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fsp-'))
    try {
      const path = join(dir, FULLSET_POSITIONS_FILE)
      const store = createFullSetPositionsStore(path)
      await Promise.all([1, 2, 3, 4, 5].map((n) => store.set(77, spot(n * 1000))))
      assert.equal(JSON.parse(readFileSync(path, 'utf8')).spots['77'].positionMs, 5000)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a corrupt file reads as empty and the next save replaces it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fsp-'))
    try {
      const path = join(dir, FULLSET_POSITIONS_FILE)
      writeFileSync(path, '{"version":1,"spots":{')
      const store = createFullSetPositionsStore(path)
      assert.deepEqual((await store.load()).spots, {})
      await store.set(9, spot(9000))
      assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).spots, { '9': spot(9000) })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a failed write is reported and does not stop the next one', async () => {
    let calls = 0
    const store = createFullSetPositionsStore('/nowhere/x.json', async () => { calls++; if (calls === 1) throw new Error('disk full') })
    await assert.rejects(store.set(1, spot(1)), /disk full/)
    await store.set(1, spot(2))
    assert.equal(calls, 2)
  })
  it('refuses a bad id or spot', async () => {
    const store = createFullSetPositionsStore('/nowhere/x.json', async () => { throw new Error('should not write') })
    await assert.rejects(store.set(-1, spot(1)), /bad/)
    await assert.rejects(store.set(1.5, spot(1)), /bad/)
  })
})
