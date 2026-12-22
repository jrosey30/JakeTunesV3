// The Record Store (Brief 273): homemini's answer, the page's layout, this Mac's copy. Made-up records.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { layOut, parseStorePage, storeLine, without, type StoreRecord } from '../../common/record-store-doc.ts'
import { createRecordStoreClient } from '../record-store-client.ts'

const rec = (n: number, more: Partial<StoreRecord> = {}): StoreRecord => ({ id: `song:band${n}:tune${n}`, type: 'song', artist: `Band ${n}`, title: `Tune ${n}`, why: 'Loud.', week: '2026-12-18', genre: 'Rock', ...more })
const page = (records: unknown[], more: object = {}) => ({ week: '2026-12-18', late: false, records, past: [], ...more })

describe('homemini’s answer', () => {
  it('drops a record that does not read, and any link that is not https', () => {
    const p = parseStorePage(page([rec(1, { artUrl: 'http://x/a.jpg', previewUrl: 'https://x/a.mp3' }), { ...rec(2), title: '' }, null, { ...rec(3), type: 'video' }]))!
    assert.deepEqual(p.records.map((r) => r.id), [rec(1).id])
    assert.equal(p.records[0].artUrl, undefined)
    assert.equal(p.records[0].previewUrl, 'https://x/a.mp3')
  })
  it('anything else is no answer', () => {
    for (const x of [null, 'no', {}, { records: [] }, { week: 'soon', records: [] }]) assert.equal(parseStorePage(x), null)
  })
})

describe('the page', () => {
  it('homemini’s front table, the rest in Jake’s bins, in their order, none empty and none lost', () => {
    const all = [rec(0, { front: true }), rec(10, { genre: 'Hip-Hop' }), rec(1, { front: true }), rec(11, { genre: 'Punk' }), rec(12, { genre: undefined }), rec(13)]
    const { front, bins } = layOut(all)
    assert.deepEqual(front.map((r) => r.id), [rec(0).id, rec(1).id])
    assert.deepEqual(bins.map((b) => b.id), ['punk', 'rock', 'rap', 'other'])
    assert.equal(bins.flatMap((b) => b.records).length, 4)
  })
  it('one turned down from the front table pulls nothing up', () => {
    const p = parseStorePage(page([rec(0, { front: true }), rec(1, { front: true }), rec(2)]))!
    const { front, bins } = layOut(without(p, (id) => id === rec(0).id).records)
    assert.deepEqual([front.length, bins.flatMap((b) => b.records).length], [1, 1])
  })
  it('each iPod’s picks are their own shelf, and an older homemini has none', () => {
    const p = parseStorePage(page([rec(1)], { ipods: [{ id: 'pk', name: 'punkPod', records: [rec(2, { ipodId: 'pk' })] }, { id: 'g1', name: 'Gen 1', records: [] }] }))!
    assert.deepEqual(p.ipods.map((i) => [i.name, i.records.map((r) => r.ipodId)]), [['punkPod', ['pk']]])
    assert.match(storeLine(p), /^2 records/)
    assert.deepEqual(without(p, (id) => id === rec(2).id).ipods, [])
    assert.deepEqual(parseStorePage(page([rec(1)]))!.ipods, [])
  })
  it('the line under the name', () => {
    assert.equal(storeLine(parseStorePage(page([rec(1), rec(2)]))!), '2 records, picked by ChatGPT. Friday, December 18')
    assert.equal(storeLine(parseStorePage(page([rec(1)]))!), '1 record, picked by ChatGPT. Friday, December 18')
  })
  it('a record turned down leaves the store and the past weeks; an emptied week goes', () => {
    const p = parseStorePage(page([rec(1), rec(2)], { past: [{ week: '2026-12-11', records: [rec(1, { week: '2026-12-11' })] }] }))!
    const after = without(p, (id) => id === rec(1).id)
    assert.deepEqual(after.records.map((r) => r.id), [rec(2).id])
    assert.deepEqual(after.past, [])
  })
})

/** homemini, as it would answer. */
function hub(records: StoreRecord[]) {
  const gone = new Set<string>()
  const h = {
    down: false, asked: [] as string[], gone,
    refuse: false,
    override: null as { status: number; body: unknown } | null,
    fetchImpl: async (url: string, init?: Record<string, unknown>) => {
      if (h.down) throw new Error('down')
      h.asked.push(`${String(init?.method)} ${url.replace('http://hub:3000/api/store-picks', '')}`)
      const id = decodeURIComponent(url.split('/not-for-me/')[1] ?? '')
      if (url.includes('/saved/')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
      let a = { status: 200, body: { ok: true } as unknown }
      if (!id) a = h.override ?? { status: 200, body: page(records.filter((r) => !gone.has(r.id))) }
      else if (!records.some((r) => r.id === id)) a = { status: 404, body: {} }
      else if (h.refuse) a = { status: 500, body: {} }
      else if (init?.method === 'PUT') gone.add(id)
      else gone.delete(id)
      return { ok: a.status === 200, status: a.status, json: async () => a.body }
    },
  }
  return h
}

describe('this Mac’s copy', () => {
  const withDir = (fn: (make: (h: ReturnType<typeof hub>) => ReturnType<typeof createRecordStoreClient>, cachePath: string) => Promise<void>) => async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jt-record-store-'))
    const cachePath = join(dir, 'record-store.json')
    try { await fn((h) => createRecordStoreClient({ baseUrl: 'http://hub:3000/', cachePath, saidPath: join(dir, 'said.json'), fetchImpl: h.fetchImpl }), cachePath) }
    finally { await rm(dir, { recursive: true, force: true }) }
  }

  it('is kept from the last answer and stands when homemini is away or answers badly', withDir(async (make, cachePath) => {
    const h = hub([rec(1)])
    const c = make(h)
    assert.equal(await c.cached(), null)
    assert.equal((await c.refresh())?.records.length, 1)
    h.down = true
    assert.equal(await c.refresh(), null)
    h.down = false
    for (const bad of [{ status: 500, body: {} }, { status: 200, body: { nope: 1 } }]) {
      h.override = bad
      assert.equal(await c.refresh(), null)
      assert.equal((await c.cached())?.records.length, 1)
    }
    await writeFile(cachePath, '{"week":')
    assert.equal(await c.cached(), null)
  }))

  it('a “Not for me” with homemini away holds, outlives a restart, and is sent when it answers', withDir(async (make) => {
    const h = hub([rec(1), rec(2)])
    const c = make(h)
    await c.refresh()
    h.down = true
    await c.notForMe(rec(1).id, true)
    assert.deepEqual((await c.cached())?.records.map((r) => r.id), [rec(2).id])
    const again = make(h)
    assert.deepEqual((await again.cached())?.records.map((r) => r.id), [rec(2).id])
    assert.equal(await again.refresh(), null)
    h.down = false
    h.asked = []
    assert.deepEqual((await again.refresh())?.records.map((r) => r.id), [rec(2).id])
    assert.deepEqual(h.asked, [`PUT /not-for-me/${encodeURIComponent(rec(1).id)}`, 'GET '])
    // Heard once: never sent again.
    await again.refresh()
    assert.equal(h.asked.length, 3)
  }))

  it('an iPod pick’s Save with homemini away is told when it answers, once, and hides nothing', withDir(async (make) => {
    const h = hub([rec(1)])
    const c = make(h)
    await c.refresh()
    h.down = true
    await c.saved(rec(1).id)
    const again = make(h)
    assert.equal((await again.cached())?.records.length, 1)
    h.down = false
    h.asked = []
    await again.refresh()
    await again.refresh()
    assert.deepEqual(h.asked, [`PUT /saved/${encodeURIComponent(rec(1).id)}`, 'GET ', 'GET '])
  }))

  it('Undo brings it back, sent after the “Not for me”, or with homemini never having heard', withDir(async (make) => {
    const h = hub([rec(1)])
    const c = make(h)
    await c.refresh()
    await c.notForMe(rec(1).id, true)
    await c.notForMe(rec(1).id, false)
    assert.equal((await c.refresh())?.records.length, 1)
    assert.equal(h.gone.size, 0)
    h.down = true
    await c.notForMe(rec(1).id, true)
    await c.notForMe(rec(1).id, false)
    assert.equal((await c.cached())?.records.length, 1)
    h.down = false
    assert.equal((await c.refresh())?.records.length, 1)
  }))

  it('one homemini refuses stays hidden here, and the store still opens', withDir(async (make) => {
    const h = hub([rec(1), rec(2)])
    const c = make(h)
    h.refuse = true
    await c.notForMe(rec(1).id, true)
    assert.deepEqual((await c.refresh())?.records.map((r) => r.id), [rec(2).id])
    h.refuse = false
    await c.refresh()
    assert.deepEqual([...h.gone], [rec(1).id])
  }))

  it('a record homemini doesn’t know is said once, and never blocks the rest', withDir(async (make) => {
    const h = hub([rec(1)])
    const c = make(h)
    await c.notForMe('song:nobody:nothing', true)
    await c.notForMe(rec(1).id, true)
    assert.equal((await c.refresh())?.records.length, 0)
    assert.deepEqual([...h.gone], [rec(1).id])
  }))
})
