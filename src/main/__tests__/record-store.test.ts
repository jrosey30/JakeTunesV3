// The Record Store (Brief 273): homemini's answer, the page's layout, this Mac's copy. Made-up records.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { parseStorePage, parseStoreTracks, parseTracksAnswer, saveNote, storeLayout, storeLine, trackLength, tracksLine, without, type StoreRecord } from '../../common/record-store-doc.ts'
import { createRecordStoreClient } from '../record-store-client.ts'

const rec = (n: number, more: Partial<StoreRecord> = {}): StoreRecord => ({ id: `song:band${n}:tune${n}`, type: 'song', artist: `Band ${n}`, title: `Tune ${n}`, why: 'Loud.', week: '2026-12-18', genre: 'Rock', ...more })
const view = readFileSync(new URL('../../renderer/views/RecordStoreView.tsx', import.meta.url), 'utf8')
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
  const D = '2026-12-30', OLD = '2026-12-28'
  const daily = (more: object = {}) => parseStorePage(page(
    [rec(1, { week: D, front: true }), rec(2, { week: D, front: true, type: 'album', trackCount: 10 }), rec(3, { week: OLD }), rec(4, { week: OLD, type: 'album' }), rec(5, { week: '2026-12-27' })],
    { week: D, fresh: true, ipods: [
      { id: 'pk', name: 'punkPod', records: [rec(6, { week: D, ipodId: 'pk' }), rec(7, { week: OLD, ipodId: 'pk' })] },
      { id: 'g1', name: 'Gen 1', records: [rec(8, { week: D, ipodId: 'g1' })] },
    ], past: [{ week: '2026-12-20', records: [rec(9, { week: '2026-12-20' }), rec(10, { week: '2026-12-20' })] }], ...more }))!

  it('what came today first, each iPod’s among them under its name, then the rest once each', () => {
    const l = storeLayout(daily())
    assert.equal(l.title, 'New today')
    assert.deepEqual(l.fresh.map((r) => [r.id, r.forIpod]), [[rec(1).id, undefined], [rec(2).id, undefined], [rec(6).id, 'punkPod'], [rec(8).id, 'Gen 1']])
    assert.deepEqual(l.ipods.map((p) => [p.name, p.records.map((r) => r.id)]), [['punkPod', [rec(7).id]]])
    assert.deepEqual(l.albums.map((r) => r.id), [rec(4).id])
    assert.deepEqual(l.songs.map((r) => r.id), [rec(3).id, rec(5).id])
    assert.equal(l.back, 2)
    const all = [...l.fresh, ...l.ipods.flatMap((p) => p.records), ...l.albums, ...l.songs].map((r) => r.id)
    assert.equal(new Set(all).size, 8)
  })
  it('a day with nothing new is named by its weekday, and an older homemini still lays out', () => {
    assert.equal(storeLayout(daily({ fresh: false })).title, 'New Wednesday')
    const old = parseStorePage(page([rec(1, { front: true }), rec(2)]))!
    assert.equal(old.fresh, false)
    assert.deepEqual([storeLayout(old).fresh.length, storeLayout(old).songs.length], [2, 0])
  })
  it('one turned down pulls nothing up', () => {
    const l = storeLayout(without(daily(), (id) => id === rec(1).id))
    assert.deepEqual([l.fresh.length, l.albums.length, l.songs.length], [3, 1, 2])
  })
  it('each iPod’s picks are their own shelf, and an older homemini has none', () => {
    const p = parseStorePage(page([rec(1)], { ipods: [{ id: 'pk', name: 'punkPod', records: [rec(2, { ipodId: 'pk' })] }, { id: 'g1', name: 'Gen 1', records: [] }] }))!
    assert.deepEqual(p.ipods.map((i) => [i.name, i.records.map((r) => r.ipodId)]), [['punkPod', ['pk']]])
    assert.deepEqual(without(p, (id) => id === rec(2).id).ipods, [])
    assert.deepEqual(parseStorePage(page([rec(1)]))!.ipods, [])
  })
  it('the line under the name says what is new and what is left, never a total', () => {
    assert.equal(storeLine(daily()), 'Wednesday, December 30. 4 new today, 4 from the days before.')
    assert.equal(storeLine(parseStorePage(page([rec(1, { week: D })], { week: D, fresh: true }))!), 'Wednesday, December 30. 1 new today.')
    assert.equal(storeLine(daily({ fresh: false })), 'Nothing new yet today. 8 from the days before.')
    assert.equal(storeLine(daily({ fresh: false, late: true })), 'New records haven’t arrived yet. 8 from the days before.')
    assert.equal(storeLine(parseStorePage({ week: null, late: false, records: [], past: [] })!), '')
  })
  it('homemini says what he has and where a Save is; anything else it says there is dropped', () => {
    const [a, b, c] = parseStorePage(page([rec(1, { owned: true, have: 1 }), { ...rec(2), save: 'missing', have: 'two', bin: 'Rock' }, { ...rec(3), save: 'soon', owned: 'yes' }]))!.records
    assert.deepEqual([a.owned, a.have, b.save, b.have, b.bin, c.save, c.owned], [true, 1, 'missing', undefined, 'Rock', undefined, undefined])
  })
  it('a Save from the phone that got him nothing is said plainly, never as saved', () => {
    assert.deepEqual([saveNote('missing'), saveNote('failed'), saveNote('saving'), saveNote(undefined)], ['Couldn’t find a copy', 'The download didn’t finish', '', ''])
    assert.match(view, /\{!owned && !mine && !!saveNote\(r\.save\) && /)
    assert.doesNotMatch(view, /r\.save === '(missing|failed)'[^\n]*rs-owned/)
  })
  it('a record turned down leaves the store and the back room; an emptied day goes', () => {
    const p = parseStorePage(page([rec(1), rec(2)], { past: [{ week: '2026-12-11', records: [rec(1, { week: '2026-12-11' })] }] }))!
    const after = without(p, (id) => id === rec(1).id)
    assert.deepEqual(after.records.map((r) => r.id), [rec(2).id])
    assert.deepEqual(after.past, [])
  })
})

describe('an album’s songs', () => {
  it('reads homemini’s list, in order, and drops what does not read', () => {
    const t = parseStoreTracks({ tracks: [
      { n: 1, title: 'One', seconds: 287, previewUrl: 'https://x/1.mp3' }, { n: 2, disc: 2, title: 'Two', seconds: -4, previewUrl: 'http://x/2.mp3' },
      { n: 3, title: '' }, null, { title: 'No number' }, { n: 4, title: 'Four', seconds: 'long' },
    ] })!
    assert.deepEqual(t, [{ n: 1, title: 'One', seconds: 287, previewUrl: 'https://x/1.mp3' }, { n: 2, disc: 2, title: 'Two' }, { n: 4, title: 'Four' }])
    for (const x of [null, {}, { tracks: 'none' }]) assert.equal(parseStoreTracks(x), null)
    assert.deepEqual(parseStoreTracks({ tracks: [] }), [])
  })
  it('homemini says how long the samples are good, or that a catalogue did not answer', () => {
    assert.deepEqual(parseTracksAnswer({ tracks: [{ n: 1, title: 'One' }], until: 5 }), { ok: true, tracks: [{ n: 1, title: 'One' }], until: 5 })
    assert.deepEqual(parseTracksAnswer({ tracks: [], until: 'soon' }), { ok: true, tracks: [] })
    assert.deepEqual(parseTracksAnswer({ later: true }), { ok: false, why: 'away' })
    // A list is a list, whatever else is said beside it.
    assert.equal(parseTracksAnswer({ later: true, tracks: [] })?.ok, true)
    for (const x of [null, {}, { later: 'yes' }]) assert.equal(parseTracksAnswer(x), null)
  })
  it('says how many and how long, and a length the way a sleeve does', () => {
    assert.equal(tracksLine([{ n: 1, title: 'a', seconds: 287 }, { n: 2, title: 'b', seconds: 2173 }]), '2 songs, 41 minutes')
    assert.equal(tracksLine([{ n: 1, title: 'a', seconds: 20 }]), '1 song, 1 minute')
    assert.equal(tracksLine([{ n: 1, title: 'a' }, { n: 2, title: 'b', seconds: 100 }]), '2 songs')
    assert.deepEqual([trackLength(287), trackLength(59), trackLength(3725), trackLength(undefined)], ['4:47', '0:59', '62:05', ''])
  })
})

/** homemini, as it would answer. */
function hub(records: StoreRecord[]) {
  const gone = new Set<string>()
  const h = {
    down: false, asked: [] as string[], gone,
    refuse: false,
    override: null as { status: number; body: unknown } | null,
    tracks: { status: 200, body: { tracks: [{ n: 1, title: 'One', seconds: 200, previewUrl: 'https://x/1.mp3' }] } as unknown },
    fetchImpl: async (url: string, init?: Record<string, unknown>) => {
      if (h.down) throw new Error('down')
      h.asked.push(`${String(init?.method)} ${url.replace('http://hub:3000/api/store-picks', '')}`)
      const id = decodeURIComponent(url.split('/not-for-me/')[1] ?? '')
      if (url.includes('/saved/')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
      if (url.includes('/tracks/')) { const t = h.tracks; return { ok: t.status === 200, status: t.status, json: async () => t.body } }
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

  it('a Save with homemini away is told when it answers, once, and hides nothing', withDir(async (make) => {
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
  it('an album’s songs are kept only while homemini says their links are good, and never when it has no answer', withDir(async (make) => {
    const h = hub([rec(1, { type: 'album' })])
    let now = 1_000_000
    const c = createRecordStoreClient({ baseUrl: 'http://hub:3000/', cachePath: '/dev/null/x', saidPath: '/dev/null/y', fetchImpl: h.fetchImpl, now: () => now })
    void make
    const id = rec(1).id, list = [{ n: 1, title: 'One', seconds: 200, previewUrl: 'https://x/1.mp3' }]
    h.tracks = { status: 200, body: { tracks: list, until: now + 60_000 } }
    assert.deepEqual(await c.tracks(id), { ok: true, tracks: list, until: now + 60_000 })
    now += 59_999
    await c.tracks(id)
    assert.deepEqual(h.asked, [`GET /tracks/${encodeURIComponent(id)}`])
    now += 1
    h.tracks = { status: 200, body: { later: true } }
    assert.deepEqual(await c.tracks(id), { ok: false, why: 'away' })
    h.down = true
    assert.deepEqual(await c.tracks(id), { ok: false, why: 'away' })
    h.down = false
    for (const [answer, want] of [
      [{ status: 503, body: {} }, { ok: false, why: 'away' }], [{ status: 404, body: {} }, { ok: false, why: 'none' }], [{ status: 200, body: { nope: 1 } }, { ok: false, why: 'away' }],
      [{ status: 200, body: { tracks: [] } }, { ok: true, tracks: [] }],
      // No word on how long its links are good: shown, never kept.
      [{ status: 200, body: { tracks: list } }, { ok: true, tracks: list }], [{ status: 200, body: { tracks: list } }, { ok: true, tracks: list }],
    ] as const) {
      h.tracks = answer
      assert.deepEqual(await c.tracks(id), want)
    }
    assert.equal(h.asked.length, 8)
  }))
})

describe('the page’s wiring', () => {
  it('every Save tells homemini, not only an iPod’s pick', () => {
    assert.match(view, /const tellSaved = \(r: StoreRecord\): void => \{ savedHere\.add\(r\.id\); void window\.electronAPI\.recordStoreSaved/)
    assert.doesNotMatch(view, /if \(r\.ipodId\) void window\.electronAPI\.recordStoreSaved/)
  })
  it('nothing folds open in place, and nothing plays or downloads without a click', () => {
    assert.doesNotMatch(view, /<details|aria-expanded/)
    const effects = view.split('useEffect(').slice(1).map((x) => x.slice(0, x.indexOf('\n  }, [')))
    assert.ok(effects.length >= 2)
    for (const body of effects) assert.doesNotMatch(body, /\b(togglePreview|playPreview|enqueue|tellSaved)\(/)
  })
  it('an album’s song plays the link homemini gave, asked for again once it has run out', () => {
    assert.match(view, /togglePreview\(id, t\.previewUrl!, t\.title, artist, true\)/)
    assert.match(view, /Date\.now\(\) >= answer\.until/)
    const player = readFileSync(new URL('../../renderer/previewPlayer.ts', import.meta.url), 'utf8')
    assert.match(player, /if \(!asGiven && \/\\bdzcdn/)
  })
})
