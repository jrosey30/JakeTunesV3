/**
 * Stream spool (2026-08-28) — the pins: a landed spool serves exact 206s
 * locally, a torn/short spool is NEVER served, failures cool down and fall
 * back to the live proxy, and the LRU cap evicts oldest-first.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { tempDir } from './temp-dirs.ts'
import { join } from 'path'
import { writeFile, readFile, stat } from 'fs/promises'
import { spoolReady, ensureSpool, serveSpoolRange, enforceSpoolCap , spoolQueueState, spoolPaceFor, spoolSourceOf, spoolIsStale } from '../stream-spool.ts'
import { waitFor } from './wait-for.ts'

const fakeAudio = (bytes: number) => Buffer.alloc(bytes, 7)

const queueEmpty = (): boolean => { const q = spoolQueueState(); return q.active === 0 && q.waiting === 0 }

const fetchServing = (body: Buffer, headers: Record<string, string> = {}) => (async () => ({
  ok: true,
  headers: { get: (k: string) => ({ 'content-length': String(body.length), 'content-type': 'audio/flac', ...headers })[k.toLowerCase()] ?? null },
  body: new Blob([body]).stream(),
})) as unknown as typeof fetch

describe('ensureSpool → spoolReady', () => {
  test('downloads, lands, and reports ready with true byte count', async () => {
    const dir = await tempDir('spool-')
    const body = fakeAudio(50_000)
    ensureSpool(dir, 't1', 'http://hub/audio/1', fetchServing(body))
    const ready = await waitFor(() => spoolReady(dir, 't1'), 'the spool to land')
    assert.equal(ready.total, 50_000)
    assert.equal(ready.contentType, 'audio/flac')
    assert.equal((await readFile(ready.file)).length, 50_000)
  })

  test('a SHORT download never lands — torn spools are refused', async () => {
    const dir = await tempDir('spool-')
    const short = fakeAudio(10_000)
    ensureSpool(dir, 't2', 'http://hub/audio/2', fetchServing(short, { 'content-length': '99999' }))
    await waitFor(queueEmpty, 'the short download to end')
    assert.equal(await spoolReady(dir, 't2'), null)
  })

  test('a failed spool cools down instead of hammering', async () => {
    const dir = await tempDir('spool-')
    let calls = 0
    const failing = (async () => { calls++; throw new Error('down') }) as unknown as typeof fetch
    ensureSpool(dir, 't3', 'http://hub/audio/3', failing)
    await waitFor(queueEmpty, 'the first try to fail')
    assert.equal(calls, 1)
    ensureSpool(dir, 't3', 'http://hub/audio/3', failing)
    await waitFor(queueEmpty, 'the second kick to finish')
    assert.equal(calls, 1, 'second kick inside the cooldown must not refetch')
  })
})

describe('serveSpoolRange', () => {
  test('exact 206 with Content-Range; open-ended and bounded both correct', async () => {
    const dir = await tempDir('spool-')
    await writeFile(join(dir, 'x.done'), fakeAudio(1000))
    const ready = { file: join(dir, 'x.done'), contentType: 'audio/flac', total: 1000 }
    const r1 = serveSpoolRange(ready, 'bytes=100-199')
    assert.equal(r1.status, 206)
    assert.equal(r1.headers.get('Content-Range'), 'bytes 100-199/1000')
    assert.equal(r1.headers.get('Content-Length'), '100')
    const r2 = serveSpoolRange(ready, 'bytes=900-')
    assert.equal(r2.headers.get('Content-Range'), 'bytes 900-999/1000')
    const r3 = serveSpoolRange(ready, 'bytes=2000-')
    assert.equal(r3.status, 416)
    const r4 = serveSpoolRange(ready, null)
    assert.equal(r4.status, 200)
  })
})

describe('enforceSpoolCap', () => {
  test('oldest .done files evict past the cap; .part files untouched', async () => {
    const dir = await tempDir('spool-')
    await writeFile(join(dir, 'old.done'), fakeAudio(600))
    await writeFile(join(dir, 'old.meta.json'), '{}')
    await new Promise((r) => setTimeout(r, 30))
    await writeFile(join(dir, 'new.done'), fakeAudio(600))
    await writeFile(join(dir, 'keep.part.123'), fakeAudio(600))
    await enforceSpoolCap(dir, 1000)
    await assert.rejects(() => stat(join(dir, 'old.done')), 'oldest evicts')
    await stat(join(dir, 'new.done'))
    await stat(join(dir, 'keep.part.123'))
  })
})

test('a burst of tracks downloads one at a time, newest first', async () => {
  const dir = await tempDir('jt-spool-burst-')
  const started: string[] = []
  const finish = new Map<string, () => void>()

  // A fetch that never resolves until the test releases it, so we can see
  // exactly how many downloads are allowed to run at once.
  const fetchFn = (async (url: string) => {
    const id = String(url).split('/').pop() as string
    started.push(id)
    await new Promise<void>((resolve) => finish.set(id, resolve))
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'audio/mp4', 'content-length': '3' },
    })
  }) as unknown as typeof fetch

  try {
    for (const id of ['a', 'b', 'c', 'd']) ensureSpool(dir, id, `http://h/${id}`, fetchFn)
    await waitFor(() => started.length > 0, 'the first download to start')
    await new Promise((r) => setTimeout(r, 20))   // room for a wrong second one to start

    // The whole point: a burst must not put the link into four-way contention.
    assert.equal(started.length, 1, 'only one download may run at a time')
    assert.equal(started[0], 'a', 'a lone request never waits — it takes the free slot')
    assert.equal(spoolQueueState().active, 1)
    assert.equal(spoolQueueState().waiting, 3)

    // The backlog drains NEWEST first: by the time a slot frees, the track the
    // listener is on is the one most recently asked for, not the stalest.
    finish.get('a')!()
    await waitFor(() => started.length > 1, 'the freed slot to be taken')
    assert.equal(started[1], 'd', 'newest interest wins the freed slot')
  } finally {
    // Release every waiter as its turn comes (c, then b) — the spool queue is
    // module state, so a download left hanging here would block later tests.
    await waitFor(() => { for (const [, f] of finish) f(); return queueEmpty() }, 'the backlog to drain')
  }
})

// Thin-link pacing (workmini 2026-10-19: one wire-speed spool held the
// office↔home tunnel at 0.5–2 s round trips; quit → ~60 ms). The pace is an
// AVERAGE held between Range requests (range-chunk-download.test.ts covers
// the mechanism); these pin the spool's side of it.
describe('thin-link spool pacing', () => {
  /** A homemini-shaped /audio: honours Range with 206 + Content-Range. */
  const rangeServing = (body: Buffer, seen: string[]) => (async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range')
    seen.push(range ?? '(none)')
    const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? '')
    if (!m) return new Response(body, { status: 200, headers: { 'content-type': 'audio/mp4', 'content-length': String(body.length) } })
    const start = Number(m[1]), end = Math.min(Number(m[2]), body.length - 1)
    return new Response(body.subarray(start, end + 1), {
      status: 206,
      headers: { 'content-type': 'audio/mp4', 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${body.length}` },
    })
  }) as unknown as typeof fetch

  test('a 256 kbps link spools at 3× its stream rate (96 KB/s)', () => {
    assert.equal(spoolPaceFor(256), 96_000)
  })

  test('a paced spool lands byte-identical through sequential Range chunks', async () => {
    const dir = await tempDir('spool-ranged-')
    const body = Buffer.from(Array.from({ length: 2_500_000 }, (_, i) => (i * 7) % 251))
    const seen: string[] = []
    ensureSpool(dir, 'ranged', 'http://hub/audio/r', rangeServing(body, seen), 20_000_000)
    const ready = await waitFor(() => spoolReady(dir, 'ranged'), 'the ranged spool to land')
    assert.equal(ready.contentType, 'audio/mp4')
    assert.ok((await readFile(ready.file)).equals(body))
    // 20 MB/s → 1 MiB requests: three of them, in order, no gaps or overlaps.
    assert.deepEqual(seen, ['bytes=0-1048575', 'bytes=1048576-2097151', 'bytes=2097152-2499999'])
  })

  test('a paced spool against a server without Range support still lands (one 200)', async () => {
    const dir = await tempDir('spool-paced-')
    const body = Buffer.from(Array.from({ length: 40_000 }, (_, i) => i % 251))
    ensureSpool(dir, 'paced', 'http://hub/audio/p', fetchServing(body), 20_000_000)
    const ready = await waitFor(() => spoolReady(dir, 'paced'), 'the paced spool to land')
    assert.ok((await readFile(ready.file)).equals(body))
  })

  test('fat link (0): one plain request, no Range header — exactly as before', async () => {
    const dir = await tempDir('spool-fat-')
    const body = Buffer.alloc(30_000, 3)
    const seen: string[] = []
    ensureSpool(dir, 'fat', 'http://hub/audio/f', rangeServing(body, seen), 0)
    await waitFor(() => spoolReady(dir, 'fat'), 'the fat-link spool to land')
    assert.deepEqual(seen, ['(none)'])
  })
})

// 2026-12-02 (Jake: "the heavy metal redux is playing the wrong songs still when i play it on
// workmini"): ids 16345+ were With A Gnome's, then Heavy Metal Redux's. The spool, keyed by id,
// kept playing the old songs under the new titles.
describe('a spool knows which song it holds', () => {
  test('spoolSourceOf: the fingerprint, else the file size; and the date added', () => {
    assert.deepEqual(spoolSourceOf({ audioFingerprint: 'sha1:594c|307059', fileSize: 9, dateAdded: '2026-12-02T15:19:06.806Z' }),
      { src: 'sha1:594c|307059', addedAtMs: Date.parse('2026-12-02T15:19:06.806Z') })
    assert.deepEqual(spoolSourceOf({ fileSize: 31375370 }), { src: 'size:31375370' })
    assert.deepEqual(spoolSourceOf(undefined), {})
  })

  test('spoolIsStale: another src, or (no src recorded) spooled before the song was added', () => {
    const added = Date.parse('2026-12-02T15:19:06Z')
    assert.equal(spoolIsStale({ src: 'a' }, added + 1, { src: 'b', addedAtMs: added }), true)
    assert.equal(spoolIsStale({ src: 'a' }, added - 1, { src: 'a', addedAtMs: added }), false, 'same file: src wins over the clock')
    assert.equal(spoolIsStale({}, Date.parse('2026-12-02T15:07:00Z'), { src: 'a', addedAtMs: added }), true, "this morning's 16347")
    assert.equal(spoolIsStale({}, added + 60_000, { src: 'a', addedAtMs: added }), false)
    assert.equal(spoolIsStale({}, 0, undefined), false, 'nothing to compare: served as before')
  })

  test('a spool of the old song under a reused id is dropped and fetched again', async () => {
    const dir = await tempDir('spool-')
    const old = fakeAudio(4_000)
    ensureSpool(dir, '16347-aac256', 'http://hub/audio/16347', fetchServing(old), 0, undefined, { src: 'gnomes-no-reply' })
    await waitFor(() => spoolReady(dir, '16347-aac256', { src: 'gnomes-no-reply' }), 'the old song to land')
    assert.equal(JSON.parse(await readFile(join(dir, '16347-aac256.meta.json'), 'utf-8')).src, 'gnomes-no-reply')

    const redux = { src: 'dub-takes-miles' }
    assert.equal(await spoolReady(dir, '16347-aac256', redux), null, 'never served as Dub Takes Miles')
    await assert.rejects(stat(join(dir, '16347-aac256.done')), 'the old file is gone')

    const now = fakeAudio(6_000)
    ensureSpool(dir, '16347-aac256', 'http://hub/audio/16347', fetchServing(now), 0, undefined, redux)
    const ready = await waitFor(() => spoolReady(dir, '16347-aac256', redux), 'the right song to land')
    assert.equal(ready.total, 6_000)
  })
})
