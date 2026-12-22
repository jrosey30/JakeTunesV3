// The Record Store (Brief 273): homemini's answer, the page's layout, this Mac's copy. Made-up records.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FRONT_TABLE, layOut, parseStorePage, storeLine, withoutRecord, type StoreRecord } from '../../common/record-store-doc.ts'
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
  it('six on the front table, the rest in Jake’s bins, in their order, none empty and none lost', () => {
    const all = [...Array.from({ length: FRONT_TABLE }, (_, i) => rec(i)), rec(10, { genre: 'Hip-Hop' }), rec(11, { genre: 'Punk' }), rec(12, { genre: undefined }), rec(13)]
    const { front, bins } = layOut(all)
    assert.equal(front.length, FRONT_TABLE)
    assert.deepEqual(bins.map((b) => b.id), ['punk', 'rock', 'rap', 'other'])
    assert.equal(bins.flatMap((b) => b.records).length, 4)
  })
  it('the line under the name', () => {
    assert.equal(storeLine(parseStorePage(page([rec(1), rec(2)]))!), '2 records, picked by ChatGPT. Friday, December 18')
    assert.equal(storeLine(parseStorePage(page([rec(1)]))!), '1 record, picked by ChatGPT. Friday, December 18')
  })
  it('a record turned down leaves the store and the past weeks; an emptied week goes', () => {
    const p = parseStorePage(page([rec(1), rec(2)], { past: [{ week: '2026-12-11', records: [rec(1, { week: '2026-12-11' })] }] }))!
    const after = withoutRecord(p, rec(1).id)
    assert.deepEqual(after.records.map((r) => r.id), [rec(2).id])
    assert.deepEqual(after.past, [])
  })
})

describe('this Mac’s copy', () => {
  it('is kept from the last answer and stands when homemini is away or answers badly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jt-record-store-'))
    try {
      const cachePath = join(dir, 'record-store.json')
      let answer: { status: number; body: unknown } | null = { status: 200, body: page([rec(1)]) }
      const asked: string[] = []
      const c = createRecordStoreClient({ baseUrl: 'http://hub:3000/', cachePath, fetchImpl: async (url, init) => {
        asked.push(`${String(init?.method)} ${url}`)
        if (!answer) throw new Error('down')
        const a = answer
        return { ok: a.status === 200, status: a.status, json: async () => a.body }
      } })
      assert.equal(await c.cached(), null)
      assert.equal((await c.refresh())?.records.length, 1)
      for (const bad of [null, { status: 500, body: {} }, { status: 200, body: { nope: 1 } }]) {
        answer = bad
        assert.equal(await c.refresh(), null)
        assert.equal((await c.cached())?.records.length, 1)
      }
      answer = null
      assert.equal(await c.notForMe('song:a:b', true), false)
      answer = { status: 200, body: { ok: true } }
      assert.equal(await c.notForMe('song:a:b', true), true)
      assert.equal(await c.notForMe('song:a:b', false), true)
      assert.deepEqual(asked.slice(-2), ['PUT http://hub:3000/api/store-picks/not-for-me/song%3Aa%3Ab', 'DELETE http://hub:3000/api/store-picks/not-for-me/song%3Aa%3Ab'])
      await writeFile(cachePath, '{"week":')
      assert.equal(await c.cached(), null)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
