/**
 * Who hears about plays from other devices (Brief 275 review). The album page's table needs them
 * for its play lines; the Songs list's table does not, and must not be redrawn (all 15,000 rows'
 * worth of table) each time the phone reports a play.
 */
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_PLAYS_ELSEWHERE } from '../../common/plays-elsewhere.ts'

type Push = (state: unknown) => void
let push: Push = () => {}
let asked = 0

describe('the plays-elsewhere store', () => {
  let store: typeof import('../../renderer/playsElsewhere.ts')
  before(async () => {
    store = await import('../../renderer/playsElsewhere.ts')
  })

  test('a caller that does not need them never listens, never asks main, and reads "none"', () => {
    // no window at all here: touching the bridge would throw
    assert.equal((globalThis as { window?: unknown }).window, undefined)
    const off = store.elsewhereStore(false)
    let heard = 0
    const stop = off.subscribe(() => { heard++ })
    assert.equal(off.getSnapshot(), NO_PLAYS_ELSEWHERE)
    stop()
    assert.equal(heard, 0)
  })

  test('a caller that needs them hears each update; the one that does not still hears nothing', async () => {
    ;(globalThis as { window?: unknown }).window = {
      electronAPI: {
        onPlaysElsewhereUpdated: (cb: Push) => { push = cb },
        playsElsewhereGet: async () => { asked++; return { ok: false } },
      },
    }
    const on = store.elsewhereStore(true)
    const off = store.elsewhereStore(false)
    let heardOn = 0
    let heardOff = 0
    const stopOn = on.subscribe(() => { heardOn++ })
    const stopOff = off.subscribe(() => { heardOff++ })
    await new Promise((r) => setImmediate(r))
    assert.equal(asked, 1, 'main is asked once, by the caller that needs it')
    push({ source: 'cache', fetchedAt: 1, doc: { counts: { 7: 3 }, plays: [{ id: 7, ts: 50 }] } })
    assert.equal(heardOn, 1)
    assert.equal(heardOff, 0)
    assert.equal(on.getSnapshot().counts.get(7), 3)
    assert.equal(off.getSnapshot(), NO_PLAYS_ELSEWHERE, 'and it still reads "none": its output cannot depend on them')
    stopOn()
    stopOff()
    push({ source: 'cache', fetchedAt: 2, doc: { counts: { 7: 4 }, plays: [] } })
    assert.equal(heardOn, 1, 'nobody is told after they stop listening')
  })
})

describe('the song table', () => {
  const table = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'components', 'SongTable.tsx'), 'utf-8')
  test('the table itself listens only when it draws play lines; each row listens for its own cells', () => {
    const body = table.slice(table.indexOf('export default function SongTable('))
    assert.match(body, /const elsewhere = usePlaysElsewhereWhen\(!!playLine\)/)
    assert.doesNotMatch(body, /usePlaysElsewhere\(\)/, 'no unconditional subscription at table level')
    const row = table.slice(0, table.indexOf('export default function SongTable('))
    assert.match(row, /const elsewhere = usePlaysElsewhere\(\)/)
  })
})
