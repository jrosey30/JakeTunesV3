// JakeTunes Radio: the desktop asks homemini for its stations and a station's
// plan (GET /api/radio/stations, GET /api/radio/:id), with the companion header.
import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createJakeTunesRadioClient, type FetchLike } from '../jaketunes-radio-client.ts'
import { COMPANION_HEADER, COMPANION_TOKEN_ENV } from '../hub-companion.ts'

const TOKEN = 'test-token-not-real-123'
const saved = process.env[COMPANION_TOKEN_ENV]
afterEach(() => { if (saved === undefined) delete process.env[COMPANION_TOKEN_ENV]; else process.env[COMPANION_TOKEN_ENV] = saved })

function reply(status: number, body: unknown): Awaited<ReturnType<FetchLike>> {
  return { ok: status >= 200 && status < 300, status, json: async () => { if (typeof body === 'string') throw new SyntaxError('not json'); return body } }
}

const stationDoc = {
  station: { id: 'random', channel: 12, name: 'Random Radio' },
  serverNow: 1_000,
  crate: { day: '2026-12-13', ids: [1] },
  slots: [{ id: 1, start: 0, dur: 200_000, in: 40, tail: 1_000, gain: -1 }],
  tracks: [{ id: 1, title: 'A', artist: 'B', album: 'C', duration: 200_000, path: ':iPod_Control:Music:F01:a.m4a' }],
}

describe('JakeTunes Radio client', () => {
  it('asks for the stations with the companion header, and reads the answer', async () => {
    process.env[COMPANION_TOKEN_ENV] = TOKEN
    const seen: Array<{ url: string; header: string | null }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      seen.push({ url, header: new Headers((init as { headers?: HeadersInit })?.headers).get(COMPANION_HEADER) })
      return reply(200, { stations: [{ id: 'random', channel: 12, name: 'Random Radio' }] })
    }
    const c = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000/', fetchImpl })
    const r = await c.stations()
    assert.deepEqual(r, { ok: true, stations: [{ id: 'random', channel: 12, name: 'Random Radio' }] })
    assert.deepEqual(seen, [{ url: 'http://homemini:3000/api/radio/stations', header: TOKEN }])
  })

  it('asks for one station by its id, escaped', async () => {
    const urls: string[] = []
    const c = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async (url) => { urls.push(url); return reply(200, stationDoc) } })
    const r = await c.station('twelve inch/../x')
    assert.equal(urls[0], 'http://homemini:3000/api/radio/twelve%20inch%2F..%2Fx')
    assert.ok(r.ok)
  })

  it('a station\'s plan comes back read, marks and all', async () => {
    const c = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => reply(200, stationDoc) })
    const r = await c.station('random')
    assert.ok(r.ok)
    if (r.ok) {
      assert.equal(r.doc.serverNow, 1_000)
      assert.deepEqual(r.doc.slots[0], { id: 1, start: 0, dur: 200_000, in: 40, tail: 1_000, gain: -1 })
    }
  })

  it('says why when there is no answer: away, a station it doesn\'t serve, or not an answer', async () => {
    const away = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => { throw new Error('ECONNREFUSED') } })
    assert.deepEqual(await away.stations(), { ok: false, reason: 'unreachable' })
    assert.deepEqual(await away.station('random'), { ok: false, reason: 'unreachable' })
    const gone = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => reply(404, { error: 'unknown station' }) })
    assert.deepEqual(await gone.station('punk'), { ok: false, reason: 'unknown' })
    const busy = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => reply(503, { error: 'radio unavailable' }) })
    assert.deepEqual(await busy.station('random'), { ok: false, reason: 'unreachable' })
    const html = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => reply(200, '<html>') })
    assert.deepEqual(await html.stations(), { ok: false, reason: 'bad-answer' })
    assert.deepEqual(await html.station('random'), { ok: false, reason: 'bad-answer' })
  })

  it('never puts the token in a log line', async () => {
    process.env[COMPANION_TOKEN_ENV] = TOKEN
    const lines: string[] = []
    const c = createJakeTunesRadioClient({
      baseUrl: 'http://homemini:3000',
      fetchImpl: async (_u, init) => { throw new Error(`refused ${JSON.stringify(init)}`) },
      warn: (m) => lines.push(m),
    })
    await c.stations()
    await c.station('random')
    assert.ok(lines.length > 0)
    for (const l of lines) assert.ok(!l.includes(TOKEN), l)
  })
})

describe('JakeTunes Radio client: the sound of a break', () => {
  const bytes = new Uint8Array([1, 2, 3])
  const sound = (status: number, b: Uint8Array = bytes) => ({ ...reply(status, null), arrayBuffer: async () => b.slice().buffer })

  it('fetches it by its key, with the companion header', async () => {
    process.env[COMPANION_TOKEN_ENV] = TOKEN
    const seen: Array<{ url: string; header: string | null }> = []
    const c = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async (url, init) => {
      seen.push({ url, header: new Headers((init as { headers?: HeadersInit })?.headers).get(COMPANION_HEADER) })
      return sound(200)
    } })
    assert.deepEqual(await c.voice('id-ads-acme-one'), bytes)
    assert.deepEqual(seen, [{ url: 'http://homemini:3000/api/radio/voice/id-ads-acme-one', header: TOKEN }])
    assert.deepEqual(await c.voice('news-ax-2026-12-19T10'), bytes)
    assert.deepEqual(await c.voice('id-random-1'), bytes)
  })

  it('null when there is none, when homemini is away, and for anything that isn\'t a break\'s key', async () => {
    let asked = 0
    const none = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => { asked++; return sound(404) } })
    assert.equal(await none.voice('id-ads-acme-one'), null)
    const empty = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', fetchImpl: async () => sound(200, new Uint8Array()) })
    assert.equal(await empty.voice('id-ads-acme-one'), null)
    const away = createJakeTunesRadioClient({ baseUrl: 'http://homemini:3000', warn: () => {}, fetchImpl: async () => { throw new Error('ECONNREFUSED') } })
    assert.equal(await away.voice('id-ads-acme-one'), null)
    for (const bad of ['../../tracks', 'id-', 'x', 'id-ads-a/b', 'jingle-ax']) assert.equal(await none.voice(bad), null, bad)
    assert.equal(asked, 1, 'a bad key is never asked for')
  })
})
