/**
 * One run at a time (main/single-flight.ts, Project Fluidity P4-1): the brain pull's guard let
 * every caller through while its first await (the NAS check) was pending.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { singleFlight } from '../single-flight.ts'

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** A run that takes `ms`, counting how many started and how many were running at once. */
function counted(ms: number) {
  let started = 0
  let running = 0
  let most = 0
  const run = async (): Promise<void> => {
    started++
    running++
    most = Math.max(most, running)
    await tick(ms)
    running--
  }
  return { run, started: () => started, most: () => most }
}

describe('one run at a time', () => {
  test('two callers in the same tick: one run, both wait for it', async () => {
    const c = counted(20)
    const pull = singleFlight(c.run)
    await Promise.all([pull(), pull()])
    assert.equal(c.started(), 1)
  })

  test('a caller while the run waits on its first await joins it (the brain pull\'s NAS check)', async () => {
    const c = counted(60)
    const pull = singleFlight(c.run)
    const a = pull()
    await tick(30)
    const b = pull()
    assert.equal(a, b, 'the same promise')
    await Promise.all([a, b])
    assert.equal(c.started(), 1)
    assert.equal(c.most(), 1)
  })

  test('after a run settles the next caller starts a new one', async () => {
    const c = counted(5)
    const pull = singleFlight(c.run)
    await pull()
    await pull()
    assert.equal(c.started(), 2)
  })

  test('a run that fails releases the guard, and its callers see the failure', async () => {
    let n = 0
    const pull = singleFlight(async () => { n++; await tick(5); if (n === 1) throw new Error('NAS gone') })
    const a = pull()
    const b = pull()
    await assert.rejects(a, /NAS gone/)
    await assert.rejects(b, /NAS gone/)
    await pull()
    assert.equal(n, 2)
  })

  test('a run that throws before its first await is still a settled promise, and releases', async () => {
    let n = 0
    const pull = singleFlight(async () => { n++; if (n === 1) throw new Error('at once') })
    await assert.rejects(pull(), /at once/)
    await pull()
    assert.equal(n, 2)
  })

  test('the brain pull goes through it, and writes its state with a unique staging file', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const src = readFileSync(join(here, '..', 'brain-pull.ts'), 'utf-8')
    assert.match(src, /export const pullBrainFromNas = singleFlight\(async \(getLibraryIds/)
    assert.doesNotMatch(src, /let busy\b/)
    assert.match(src, /await writeJsonAtomic\(STATE_PATH\(\), s, true\)/)
    assert.doesNotMatch(src, /\$\{process\.pid\}\.tmp/)
  })
})

import { latestWins } from '../single-flight.ts'

describe('latest wins', () => {
  test('ten calls while a write runs: two writes in all, the second with the newest state', async () => {
    let state = 0
    const written: number[] = []
    const save = latestWins(async () => { const s = state; await tick(15); written.push(s) })
    const calls: Promise<void>[] = []
    state = 1; calls.push(save())
    for (let i = 2; i <= 10; i++) { state = i; calls.push(save()) }
    await Promise.all(calls)
    // the first write starts a microtask after the first call, so it may already see a later state
    assert.equal(written.length, 2)
    assert.equal(written[1], 10)
  })
  test('every caller settles after a write that started after its call', async () => {
    let state = 0
    const written: number[] = []
    const save = latestWins(async () => { const s = state; await tick(10); written.push(s) })
    state = 1
    const a = save()
    await tick(2)
    state = 2
    await save()
    assert.equal(written[written.length - 1], 2, 'the second caller saw its own state written')
    await a
  })
  test('a failed write does not stop the next one', async () => {
    let n = 0
    const save = latestWins(async () => { n++; await tick(5); if (n === 1) throw new Error('disk full') })
    const a = save()
    const b = save()
    await assert.rejects(a, /disk full/)
    await b
    assert.equal(n, 2)
  })
})
