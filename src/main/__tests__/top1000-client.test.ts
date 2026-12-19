import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createTop1000Client, type FetchLike } from '../top1000-client.ts'
import { parseProgress } from '../../common/top1000-doc.ts'

const progress = { answered: 3, settled: 200, moving: 800 }

function fake(replies: Record<string, { status: number; body: unknown }>, seen: Array<{ url: string; init?: Record<string, unknown> }> = []): FetchLike {
  return async (url, init) => {
    seen.push({ url, init })
    const key = Object.keys(replies).find((k) => url.endsWith(k))
    if (!key) throw new Error('offline')
    const r = replies[key]!
    return { ok: r.status === 200, status: r.status, json: async () => r.body }
  }
}

describe('top1000 doc', () => {
  it('reads the seats the lists hold and the songs competing — and older homeminis without them', () => {
    const now = parseProgress({ answered: 3465, settled: 612, moving: 388, fixed: 252, contenders: 250 })
    assert.deepEqual(now, { answered: 3465, settled: 612, moving: 388, fixed: 252, contenders: 250 })
    const fin = parseProgress({ answered: 1, settled: 2, moving: 3, round: 2, totalRounds: 3, heatsLeft: 35, duelsLeft: 0, roundDone: 0.41, out: 412, sure: 0.91 })
    assert.deepEqual(fin, { answered: 1, settled: 2, moving: 3, round: 2, totalRounds: 3, heatsLeft: 35, duelsLeft: 0, roundDone: 0.41, out: 412, sure: 0.91 })
    assert.deepEqual(parseProgress(progress), progress)
    assert.equal(parseProgress({ answered: 1, settled: 'x', moving: 2 }), null)
  })
})

describe('top1000 client list (2026-11-17: the published list)', () => {
  const body = { progress, list: [{ id: '7', rank: 1, pIn: 0.9 }] }
  it('asks for the published list; nothing here asks, answers or counts ties (the quiz is retired)', async () => {
    const seen: Array<{ url: string }> = []
    const c = createTop1000Client({ baseUrl: 'http://hub:3000/', fetchImpl: fake({ '/api/top1000': { status: 200, body } }, seen), warn: () => {} })
    assert.equal((await c.list()).ok, true)
    assert.deepEqual(seen.map((s) => s.url), ['http://hub:3000/api/top1000'])
    assert.deepEqual(Object.keys(c), ['list'])
    const off = await createTop1000Client({ baseUrl: 'http://x', fetchImpl: fake({}), warn: () => {} }).list()
    assert.deepEqual(off, { ok: false, error: 'Offline.' })
  })
  it('keeps homemini\'s weekly movement (2026-11-24): lastWeekRank, isNew, comparedTo; an older homemini has none', async () => {
    const moved = {
      progress, comparedTo: '2026-11-20T11:00:00.000Z',
      list: [{ id: '7', rank: 1, pIn: 0.9, lastWeekRank: 4, isNew: false }, { id: '8', rank: 2, pIn: 0.8, lastWeekRank: null, isNew: true }, { id: '9', rank: 3, pIn: 0.7, lastWeekRank: 'x', isNew: 'no' }],
    }
    const c = createTop1000Client({ baseUrl: 'http://hub:3000', fetchImpl: fake({ '/api/top1000': { status: 200, body: moved } }, []), warn: () => {} })
    const r = await c.list()
    assert.ok(r.ok)
    assert.equal(r.value.comparedTo, '2026-11-20T11:00:00.000Z')
    assert.deepEqual(r.value.list, [
      { id: 7, rank: 1, pIn: 0.9, lastWeekRank: 4, isNew: false },
      { id: 8, rank: 2, pIn: 0.8, lastWeekRank: null, isNew: true },
      { id: 9, rank: 3, pIn: 0.7 },
    ])
    const fresh = createTop1000Client({ baseUrl: 'http://hub:3000', fetchImpl: fake({ '/api/top1000': { status: 200, body: { ...moved, comparedTo: null } } }, []), warn: () => {} })
    const f = await fresh.list()
    assert.ok(f.ok)
    assert.equal(f.value.comparedTo, null)
    const old = createTop1000Client({ baseUrl: 'http://hub:3000', fetchImpl: fake({ '/api/top1000': { status: 200, body } }, []), warn: () => {} })
    const o = await old.list()
    assert.ok(o.ok)
    assert.equal('comparedTo' in o.value, false)
    assert.deepEqual(o.value.list, [{ id: 7, rank: 1, pIn: 0.9 }])
  })
  it('no door to the quiz is left, and the blind check has its own until it is finished', () => {
    const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
    const sidebar = read('renderer/components/sidebar/Sidebar.tsx')
    assert.ok(!sidebar.includes('Top 1000 Quiz'))
    assert.match(sidebar, /item\.view !== 'top1000' \|\| checkDoor/)
    assert.match(read('renderer/components/MainContent.tsx'), /case 'top1000': viewElement = <Top1000CheckView \/>/)
    for (const p of ['preload/index.ts', 'main/ipc/home-shelves-ipc.ts']) assert.doesNotMatch(read(p), /top1000:(next|answer|undo|ties|list-live)'/, p)
  })
})
