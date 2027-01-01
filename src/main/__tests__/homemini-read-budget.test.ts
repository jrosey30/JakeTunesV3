/**
 * A read from homemini answers within its budget (main/answer-within.ts, 2026-11-29).
 *
 * The usage log: `ipod-playlists:get` and `top1000-name:get` took 5 s at p50 and
 * 93 s at p95 while homemini answers both in milliseconds. Every slow one was a
 * moment homemini couldn't be reached, and each read waited out its own 8 s
 * timeout (twice when an edit was sent first). Here homemini never answers.
 *
 *   • the helper: homemini's answer within the budget; this Mac's copy after it;
 *     the late read keeps going, and a second ask shares it instead of stacking
 *   • 'ipod-playlists:get' fresh, with homemini hanging: this Mac's kept copy, at once
 *   • 'ipod-playlists:get' fresh, with homemini answering: homemini's answer, as before
 *   • the Top 1000's name from disk: a waiting rename, else the kept copy, else "Top 1000"
 */
import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBudgetedRead } from '../answer-within.ts'
import { registerIpodPlaylistsIpc } from '../ipc/ipod-playlists-ipc.ts'
import { localTop1000NameView, readTop1000Name, setTop1000Name, CACHE_FILE, PENDING_FILE, type Top1000NameDeps } from '../top1000-name.ts'
import type { IpcRegistrar } from '../ipc-register.ts'
import type { FetchLike } from '../top1000-client.ts'

const dirs: string[] = []
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'jt-read-budget-'))
  dirs.push(d)
  return d
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('createBudgetedRead', () => {
  it('gives the answer when it comes within the budget', async () => {
    const read = createBudgetedRead({ budgetMs: 200, warn: () => {} })
    assert.equal(await read('k', async () => 'homemini', async () => 'kept'), 'homemini')
    assert.deepEqual(read.running(), [])
  })

  it('gives this Mac\'s copy once the budget passes, and the read finishes behind it', async () => {
    const read = createBudgetedRead({ budgetMs: 30, warn: () => {} })
    let finished = false
    const t0 = Date.now()
    const got = await read('k', async () => { await sleep(150); finished = true; return 'homemini' }, async () => 'kept')
    assert.equal(got, 'kept')
    assert.ok(Date.now() - t0 < 120, 'answered near the budget, not when homemini did')
    assert.deepEqual(read.running(), ['k'])
    await sleep(200)
    assert.equal(finished, true)
    assert.deepEqual(read.running(), [])
  })

  it('a second ask while a read is out shares it instead of starting another', async () => {
    const read = createBudgetedRead({ budgetMs: 20, warn: () => {} })
    let started = 0
    const work = async () => { started++; await sleep(100); return 'homemini' }
    assert.deepEqual(await Promise.all([read('k', work, async () => 'kept'), read('k', work, async () => 'kept')]), ['kept', 'kept'])
    assert.equal(await read('k', work, async () => 'kept'), 'kept')
    assert.equal(started, 1)
    await sleep(120)
    // Once it's back, the next ask starts a new read and gets its answer.
    assert.equal(await read('k', async () => 'fresh', async () => 'kept'), 'fresh')
  })

  it('a read that fails gives this Mac\'s copy and is said once', async () => {
    const warned: string[] = []
    const read = createBudgetedRead({ budgetMs: 200, warn: (m) => warned.push(m) })
    assert.equal(await read('k', async () => { throw new Error('boom') }, async () => 'kept'), 'kept')
    await sleep(5)
    assert.equal(warned.length, 1)
    assert.match(warned[0], /boom/)
  })
})

function handlersFor(stateDir: string, fetchImpl: FetchLike, readBudgetMs: number) {
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  const ipc = { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => { handlers.set(ch, fn) } } as unknown as IpcRegistrar
  registerIpodPlaylistsIpc(ipc, { stateDir, baseUrl: 'http://homemini:3000', fetchImpl, readBudgetMs, warn: () => {}, libraryTracks: async () => [] })
  return (device: string, opts: unknown) => handlers.get('ipod-playlists:get')!(null, device, opts) as Promise<{ ok: boolean; from?: string; playlists?: Array<{ id: string; name: string }> }>
}

const KEPT = { top1000: { savedAt: '2026-11-28T00:00:00.000Z', playlists: [{ id: 'p1', device: 'top1000', name: 'Kept One', source: 'jake', trackIds: [1, 2] }] } }

describe('ipod-playlists:get with a budget', () => {
  it('homemini hanging: the kept copy at once, not after the 8 s timeout', async () => {
    const stateDir = tmp()
    writeFileSync(join(stateDir, 'ipod-playlists-cache.json'), JSON.stringify(KEPT))
    const hang: FetchLike = (_u, init) => new Promise((_res, rej) => {
      const s = (init as { signal?: AbortSignal } | undefined)?.signal
      s?.addEventListener('abort', () => rej(new Error('aborted')))
    })
    const get = handlersFor(stateDir, hang, 40)
    const t0 = Date.now()
    const r = await get('top1000', { fresh: true, ipodName: 'The Original' })
    assert.ok(Date.now() - t0 < 1_000, `answered in ${Date.now() - t0} ms`)
    assert.equal(r.ok, true)
    assert.equal(r.from, 'kept')
    assert.deepEqual(r.playlists?.map((p) => p.name), ['Kept One'])
  })

  it('homemini answering: its answer, kept for next time', async () => {
    const stateDir = tmp()
    const answer: FetchLike = async () => ({
      status: 200,
      json: async () => ({ ok: true, device: 'top1000', playlists: [{ id: 'p2', device: 'top1000', name: 'From homemini', source: 'jake', trackIds: [3] }] }),
    }) as never
    const get = handlersFor(stateDir, answer, 2_000)
    const r = await get('top1000', { fresh: true })
    assert.equal(r.from, 'homemini')
    assert.deepEqual(r.playlists?.map((p) => p.name), ['From homemini'])
    const again = await handlersFor(stateDir, answer, 2_000)('top1000', { fresh: false })
    assert.deepEqual(again.playlists?.map((p) => p.name), ['From homemini'])
  })
})

describe('a rename made while a read is still out', () => {
  it('the late answer (the old name) is neither kept nor shown', async () => {
    const stateDir = tmp()
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let asked!: () => void
    const out = new Promise<void>((r) => { asked = r })
    const deps: Top1000NameDeps = {
      stateDir,
      warn: () => {},
      get: async () => { asked(); await gate; return { custom: 'Old Name' } },
      put: async () => 'done',
    }
    const read = readTop1000Name(deps)          // homemini is slow: still out past the budget
    await out                                   // homemini has been asked (a fixed wait missed it on a busy runner)
    assert.deepEqual(await setTop1000Name(deps, 'New Name', []), { ok: true, name: 'New Name', custom: 'New Name', homemini: 'saved' })
    release()
    assert.deepEqual(await read, { name: 'New Name', custom: 'New Name', pending: false })
    assert.deepEqual(await localTop1000NameView(stateDir), { name: 'New Name', custom: 'New Name', pending: false })
  })

  // 2026-12-17, CI: the rename was already counted but not on disk yet when the read looked
  // for a waiting one, so the read took homemini's older answer for a newer one and kept it.
  // homemini here answers as the real one does: the name it had when it was asked.
  it('a read that starts while the rename is being written down doesn\'t bring the old name back', async () => {
    for (let round = 0; round < 25; round++) {
      const stateDir = join(tmp(), 'not', 'made', 'yet')
      let homemini = 'Old Name'
      let release!: () => void
      const gate = new Promise<void>((r) => { release = r })
      const deps: Top1000NameDeps = {
        stateDir,
        warn: () => {},
        get: async () => { const had = homemini; await gate; return { custom: had } },
        put: async (custom) => { homemini = custom ?? 'Top 1000'; return 'done' },
      }
      const renamed = setTop1000Name(deps, 'New Name', [])
      const read = readTop1000Name(deps)
      await renamed
      release()
      assert.equal((await read).name, 'New Name', `shown, round ${round}`)
      assert.equal((await localTop1000NameView(stateDir)).name, 'New Name', `kept, round ${round}`)
    }
  })

  it('an older rename still on its way to homemini is not kept over a newer one', async () => {
    const stateDir = tmp()
    writeFileSync(join(stateDir, PENDING_FILE), JSON.stringify({ name: 'First Name' }))
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let sending!: () => void
    const out = new Promise<void>((r) => { sending = r })
    const deps: Top1000NameDeps = {
      stateDir,
      warn: () => {},
      get: async () => undefined,
      put: async (custom) => { if (custom === 'First Name') { sending(); await gate } return 'done' },
    }
    const read = readTop1000Name(deps)          // sends the waiting rename first
    await out
    assert.equal((await setTop1000Name(deps, 'Second Name', [])).ok, true)
    release()
    assert.deepEqual(await read, { name: 'Second Name', custom: 'Second Name', pending: false })
    assert.deepEqual(await localTop1000NameView(stateDir), { name: 'Second Name', custom: 'Second Name', pending: false })
  })
})

describe('the Top 1000\'s name from this Mac\'s disk', () => {
  it('a waiting rename, else the kept copy, else "Top 1000"', async () => {
    const stateDir = tmp()
    assert.deepEqual(await localTop1000NameView(stateDir), { name: 'Top 1000', custom: null, pending: false })
    writeFileSync(join(stateDir, CACHE_FILE), JSON.stringify({ name: 'The Thousand' }))
    assert.deepEqual(await localTop1000NameView(stateDir), { name: 'The Thousand', custom: 'The Thousand', pending: false })
    writeFileSync(join(stateDir, PENDING_FILE), JSON.stringify({ name: 'Jake 1000' }))
    assert.deepEqual(await localTop1000NameView(stateDir), { name: 'Jake 1000', custom: 'Jake 1000', pending: true })
  })
})
