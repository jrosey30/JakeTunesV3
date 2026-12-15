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
