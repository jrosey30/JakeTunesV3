/**
 * Albums the internet has no cover for (main/artwork-misses.ts, Project Fluidity Step 5): every
 * launch asked the same 16 again (135 failed fetches in a week, in bursts of 16).
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMissMemory, MISS_TTL_MS, MAX_MISSES } from '../artwork-misses.ts'

const dir = (): string => mkdtempSync(join(tmpdir(), 'art-miss-'))

describe('the miss memory', () => {
  test('a miss is remembered across launches until it is 30 days old', async () => {
    const d = dir()
    try {
      let t = 1_000_000
      const file = join(d, 'artwork-misses.json')
      const a = createMissMemory(file, () => t)
      await a.note('band|||record')
      const b = createMissMemory(file, () => t)          // the next launch
      assert.equal(await b.remembered('band|||record'), true)
      assert.equal(await b.remembered('other|||one'), false)
      t += MISS_TTL_MS
      assert.equal(await b.remembered('band|||record'), false, 'asked again after 30 days')
    } finally { rmSync(d, { recursive: true, force: true }) }
  })
  test('a cover found forgets the miss', async () => {
    const d = dir()
    try {
      const m = createMissMemory(join(d, 'm.json'))
      await m.note('k')
      await m.forget('k')
      assert.equal(await m.remembered('k'), false)
      assert.deepEqual(JSON.parse(readFileSync(join(d, 'm.json'), 'utf-8')), {})
    } finally { rmSync(d, { recursive: true, force: true }) }
  })
  test('bounded: the oldest misses go first', async () => {
    const d = dir()
    try {
      const m = createMissMemory(join(d, 'm.json'))
      for (let i = 0; i < MAX_MISSES + 3; i++) await m.note(`a${i}`)
      assert.equal(await m.remembered('a0'), false)
      assert.equal(await m.remembered('a2'), false)
      assert.equal(await m.remembered('a3'), true)
      assert.equal(Object.keys(JSON.parse(readFileSync(join(d, 'm.json'), 'utf-8'))).length, MAX_MISSES)
    } finally { rmSync(d, { recursive: true, force: true }) }
  })
  test('an unreadable file is an empty memory, never an error', async () => {
    const d = dir()
    try {
      writeFileSync(join(d, 'm.json'), '{not json')
      const m = createMissMemory(join(d, 'm.json'))
      assert.equal(await m.remembered('k'), false)
      await m.note('k')
      assert.equal(await m.remembered('k'), true)
    } finally { rmSync(d, { recursive: true, force: true }) }
  })
  test('the fetch handler: automatic fetches use it, a forced one never does, a found cover forgets', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const src = readFileSync(join(here, '..', 'ipc', 'artwork-ipc.ts'), 'utf-8')
    assert.match(src, /if \(!force && \(await misses\.remembered\(key\)\)\) return \{ ok: false, error: 'No matching artwork found' \}/)
    assert.match(src, /await misses\.note\(key\)\s*return \{ ok: false, error: 'No matching artwork found' \}/)
    assert.match(src, /await saveArtworkIndex\(index\)\s*await misses\.forget\(key\)/)
    assert.match(src, /createMissMemory\(join\(app\.getPath\('userData'\), 'artwork-misses\.json'\)\)/)
  })
})
