import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArtistExtrasClient, type ExtrasFetchLike } from '../artist-extras-client.ts'
import { parseArtistExtras } from '../../common/artist-extras.ts'

// The Mac's copy of homemini's artist extras (Brief 275). Synthetic artists; a fake homemini.

const X = (top1000: number, ipods = 0, near: string[] = []) => ({ recordsKnown: true, notOwned: [{ title: 'Not Here', year: 1999, type: 'album' }], near, top1000, ipods })

function homemini(answers: Record<string, unknown>, opts: { status?: number; throwOn?: number } = {}) {
  const calls: Array<{ url: string; names: string[]; have: Record<string, string> }> = []
  const fetchImpl: ExtrasFetchLike = async (url, init) => {
    const body = JSON.parse(String((init as { body?: string }).body ?? '{}')) as { names: string[]; have?: Record<string, string> }
    calls.push({ url, names: body.names, have: body.have ?? {} })
    if (opts.throwOn === calls.length) throw new Error('offline')
    const extras: Record<string, unknown> = {}
    for (const n of body.names) if (n in answers) extras[n] = answers[n]
    return { ok: (opts.status ?? 200) === 200, status: opts.status ?? 200, json: async () => ({ ok: true, extras }) }
  }
  return { fetchImpl, calls }
}

async function scratch(): Promise<{ file: string; done: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'jt-extras-'))
  return { file: join(dir, 'artist-extras.json'), done: () => rm(dir, { recursive: true, force: true }) }
}

describe('parseArtistExtras', () => {
  test('keeps what the page reads and nothing else', () => {
    assert.deepEqual(parseArtistExtras({ recordsKnown: true, notOwned: [{ title: ' A ', year: 1980, type: 'ep', junk: 1 }, { title: '' }, 5], near: ['B', '', 3], top1000: 4.9, ipods: -2, hasImage: true }), {
      recordsKnown: true, notOwned: [{ title: 'A', year: 1980, type: 'ep' }], near: ['B'], top1000: 4, ipods: 0,
    })
    assert.equal(parseArtistExtras(null), null)
    assert.equal(parseArtistExtras([]), null)
    assert.equal(parseArtistExtras({})?.recordsKnown, false)
  })
})

describe('the extras client', () => {
  test('asks in batches of 200, by the batch route only, and keeps every answer on disk', async () => {
    const s = await scratch()
    try {
      const names = Array.from({ length: 450 }, (_, i) => `Artist ${i}`)
      const answers: Record<string, unknown> = {}
      for (const n of names) answers[n] = { etag: `e-${n}`, extras: X(1) }
      const h = homemini(answers)
      const client = createArtistExtrasClient({ baseUrl: 'http://hub.test/', file: s.file, fetchImpl: h.fetchImpl, gapMs: 0 })
      const r = await client.syncAll(names)
      assert.equal(r.ok, true)
      assert.deepEqual(h.calls.map((c) => c.names.length), [200, 200, 50])
      assert.ok(h.calls.every((c) => c.url === 'http://hub.test/api/artist-extras/batch'), 'never the per-artist profile route')
      assert.equal(Object.keys(r.changed).length, 450)
      assert.equal(Object.keys(await client.all()).length, 450)
      const onDisk = JSON.parse(await readFile(s.file, 'utf-8')) as { v: number; artists: Record<string, { etag: string }> }
      assert.equal(onDisk.v, 1)
      assert.equal(onDisk.artists['Artist 7'].etag, 'e-Artist 7')
    } finally { await s.done() }
  })

  test('a second run sends what it has; "same" changes nothing and writes nothing', async () => {
    const s = await scratch()
    try {
      const first = homemini({ A: { etag: 'a1', extras: X(2) }, B: { etag: 'b1', extras: X(0, 1) } })
      const c1 = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: first.fetchImpl, gapMs: 0 })
      await c1.syncAll(['A', 'B'])
      const before = await readFile(s.file, 'utf-8')
      // A new launch: the copy is read from disk.
      const second = homemini({ A: { same: true }, B: { etag: 'b2', extras: X(3, 1) } })
      const c2 = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: second.fetchImpl, gapMs: 0 })
      assert.equal((await c2.all()).A.top1000, 2, 'on disk from the last run')
      const r = await c2.syncAll(['A', 'B'])
      assert.deepEqual(second.calls[0].have, { A: 'a1', B: 'b1' })
      assert.deepEqual(Object.keys(r.changed), ['B'])
      assert.equal(r.same, 1)
      assert.equal((await c2.all()).B.top1000, 3)
      const third = homemini({ A: { same: true }, B: { same: true } })
      const c3 = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: third.fetchImpl, gapMs: 0 })
      const mid = await readFile(s.file, 'utf-8')
      assert.notEqual(mid, before)
      const r3 = await c3.syncAll(['A', 'B'])
      assert.deepEqual(r3.changed, {})
      assert.equal(await readFile(s.file, 'utf-8'), mid, 'nothing changed: nothing written')
    } finally { await s.done() }
  })

  test('"unavailable" is never saved: what is held stays', async () => {
    const s = await scratch()
    try {
      const c = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini({ A: { etag: 'a1', extras: X(5) } }).fetchImpl, gapMs: 0 })
      await c.syncAll(['A'])
      const c2 = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini({ A: { unavailable: true }, B: { unavailable: true } }).fetchImpl, gapMs: 0 })
      const r = await c2.syncAll(['A', 'B'])
      assert.equal(r.unavailable, 2)
      assert.deepEqual(r.changed, {})
      const all = await c2.all()
      assert.equal(all.A.top1000, 5)
      assert.equal(all.B, undefined)
    } finally { await s.done() }
  })

  test('homemini away: the copy stands, and the run says so', async () => {
    const s = await scratch()
    try {
      const names = Array.from({ length: 250 }, (_, i) => `N${i}`)
      const answers: Record<string, unknown> = {}
      for (const n of names) answers[n] = { etag: `e-${n}`, extras: X(1) }
      const ok = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini(answers).fetchImpl, gapMs: 0 })
      await ok.syncAll(names)
      const away = homemini(answers, { throwOn: 1 })
      const c = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: away.fetchImpl, gapMs: 0, warn: () => {} })
      const r = await c.syncAll(names)
      assert.equal(r.ok, false)
      assert.equal(Object.keys(await c.all()).length, 250)
      // An older homemini without the route.
      const old = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini({}, { status: 404 }).fetchImpl, gapMs: 0, warn: () => {} })
      const r404 = await old.syncAll(names)
      assert.equal(r404.unsupported, true)
      assert.equal(Object.keys(await old.all()).length, 250)
    } finally { await s.done() }
  })

  test('an artist no longer in the library is dropped, but only by a whole run that worked', async () => {
    const s = await scratch()
    try {
      const all3 = { A: { etag: 'a', extras: X(1) }, B: { etag: 'b', extras: X(1) }, C: { etag: 'c', extras: X(1) } }
      const c = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini(all3).fetchImpl, gapMs: 0 })
      await c.syncAll(['A', 'B', 'C'])
      const failing = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini(all3, { status: 500 }).fetchImpl, gapMs: 0, warn: () => {} })
      await failing.syncAll(['A'])
      assert.equal(Object.keys(await failing.all()).length, 3, 'a failed run drops nothing')
      const c2 = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini({ A: { same: true } }).fetchImpl, gapMs: 0 })
      await c2.syncAll(['A'])
      assert.deepEqual(Object.keys(await c2.all()), ['A'])
      // An empty list of names is not "the library is empty".
      await c2.syncAll([])
      assert.deepEqual(Object.keys(await c2.all()), ['A'])
    } finally { await s.done() }
  })

  test('a torn or foreign file is an empty copy, and junk answers are ignored', async () => {
    const s = await scratch()
    try {
      await writeFile(s.file, '{"v":1,"artists":{"A":{"etag":"a","extras":')
      const c = createArtistExtrasClient({ baseUrl: 'http://hub.test', file: s.file, fetchImpl: homemini({ A: { etag: 'a2', extras: 'nope' }, B: { etag: 7, extras: X(1) }, C: 'x', D: { etag: 'd', extras: X(2) } }).fetchImpl, gapMs: 0, warn: () => {} })
      assert.deepEqual(await c.all(), {})
      const r = await c.syncAll(['A', 'B', 'C', 'D'])
      assert.deepEqual(Object.keys(r.changed), ['D'])
    } finally { await s.done() }
  })
})
