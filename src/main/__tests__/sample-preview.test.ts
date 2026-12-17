import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { getSamplePreview } from '../sample-preview.ts'

const apple = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/clip.m4a'
const deezer = 'https://cdnt-preview.dzcdn.net/api/1/1/clip.mp3'
const m4a = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 77, 52, 65, 32])
const mp3 = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 255, 251])
const row = { artistName: 'Björk', trackName: 'Love', previewUrl: apple }
const search = () => Response.json({ results: [row] })
const get = () => getSamplePreview('Bjork', 'Love', 'apple')
const unavailable = { ok: false, reason: 'unavailable' }
const missing = { ok: false, reason: 'missing' }

function serve(t: TestContext, ...responses: Response[]) {
  const calls: { url: URL; options: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    calls.push({ url: new URL(url), options })
    const response = responses.shift()
    if (!response) throw new Error('Unexpected request')
    return response
  })
  return calls
}

test('Apple returns only the exact recording and reads the preview in memory', async t => {
  const calls = serve(t, Response.json({ results: [
    null, { ...row, artistName: 'Cover band' }, { ...row, trackName: 'Love (Live)' },
    { ...row, previewUrl: undefined }, { ...row, trackName: 'Love - Remastered', previewUrl: apple + '?a=2' },
  ] }), new Response(m4a, { headers: { 'content-type': 'audio/mp4' } }))
  assert.deepEqual(await get(), { ok: true, bytes: m4a })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url.origin, 'https://itunes.apple.com')
  assert.equal(calls[0].url.searchParams.get('term'), 'Bjork Love')
  assert.equal(calls[1].url.href, apple + '?a=2')
  assert.equal(calls[0].options.signal, calls[1].options.signal)
  for (const { options } of calls) {
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
  }
})

test('Deezer resolves a fresh signature on retry and never accepts title prefixes', async t => {
  const results = (n: number) => Response.json({ data: [
    { artist: { name: 'A & B' }, title: 'Love Story', preview: deezer },
    { artist: { name: 'A & B' }, title: 'Love', preview: deezer + '?sig=' + n },
  ] })
  const calls = serve(t, results(1), new Response(null, { status: 403 }), results(2), new Response(mp3))
  const resolve = () => getSamplePreview('A & B', 'Love', 'deezer')
  assert.deepEqual(await resolve(), unavailable)
  assert.deepEqual(await resolve(), { ok: true, bytes: mp3 })
  assert.equal(calls.length, 4)
  assert.equal(calls[0].url.origin, 'https://api.deezer.com')
  assert.equal(calls[0].url.searchParams.get('q'), 'A & B Love')
  assert.equal(calls[1].url.href, deezer + '?sig=1')
  assert.equal(calls[3].url.href, deezer + '?sig=2')
})

test('missing song, bad IPC arguments and untrusted or cross-provider URLs never request a clip', async t => {
  const credentials = new URL(apple)
  credentials.username = 'invalid'
  const rejected = [deezer, 'file:///clip', 'http://audio-ssl.itunes.apple.com/clip',
    'https://audio-ssl.itunes.apple.com.invalid/clip', 'https://audio-ssl.itunes.apple.com@127.0.0.1/clip',
    credentials.href, 'https://audio-ssl.itunes.apple.com:8443/clip']
  const calls = serve(t, Response.json({ results: rejected.map(previewUrl => ({ ...row, previewUrl })) }),
    Response.json({ data: [{ artist: { name: 'Björk' }, title: 'Love', preview: apple }] }), Response.json({ results: [] }))
  assert.deepEqual(await getSamplePreview(null as unknown as string, 'Love', 'apple'), missing)
  assert.deepEqual(await getSamplePreview('Bjork', ' ', 'apple'), missing)
  assert.deepEqual(await getSamplePreview('Bjork', 'Love', 'other' as 'apple'), missing)
  assert.deepEqual(await getSamplePreview('x'.repeat(1000), 'Love', 'apple'), missing)
  assert.equal(calls.length, 0)
  assert.deepEqual(await get(), missing)
  assert.deepEqual(await getSamplePreview('Bjork', 'Love', 'deezer'), missing)
  assert.deepEqual(await get(), missing)
  assert.equal(calls.length, 3)
})

test('rejects malformed, redirected, mislabeled and oversized responses, including chunked audio', async t => {
  const calls = serve(t, new Response('bad json'), Response.json({ error: 'busy' }),
    new Response(new Uint8Array(512 * 1024 + 1)), search(), Response.redirect('https://example.org'),
    search(), new Response(m4a, { headers: { 'content-type': 'text/html' } }),
    search(), new Response('not audio at all', { headers: { 'content-type': 'audio/mp4' } }),
    search(), new Response(m4a, { headers: { 'content-length': '10485761' } }),
    search(), new Response(new ReadableStream({ start(c) {
      c.enqueue(m4a)
      c.enqueue(new Uint8Array(10 * 1024 * 1024))
      c.close()
    } })))
  for (let i = 0; i < 8; ++i) assert.deepEqual(await get(), unavailable)
  assert.equal(calls.length, 13)
  assert.ok(calls.every(({ options }) => options.signal?.aborted))
})

test('one 6.5 second deadline includes the search and a stalled audio body', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal: AbortSignal | undefined
  let started!: () => void
  const downloading = new Promise<void>(resolve => { started = resolve })
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (url.hostname === 'itunes.apple.com') {
      t.mock.timers.tick(4000)
      return search()
    }
    signal = options.signal!
    started()
    return new Response(new ReadableStream({ start(c) {
      signal!.addEventListener('abort', () => c.error(signal!.reason))
    } }))
  })
  const result = get()
  await downloading
  t.mock.timers.tick(2500)
  assert.deepEqual(await result, { ok: false, reason: 'timeout' })
  assert.equal(signal?.aborted, true)
})

test('offers a second exact edition with a different excerpt, never a live cut or the same signed path', async t => {
  const other = apple.replace('clip.m4a', 'other.m4a')
  const results = () => Response.json({ results: [row, { ...row, previewUrl: apple + '?x=2' },
    { ...row, trackName: 'Love (Live)', previewUrl: apple + '.live' }, { ...row, previewUrl: other }] })
  const calls = serve(t, results(), new Response(m4a), results(), new Response(m4a))
  assert.deepEqual(await get(), { ok: true, bytes: m4a, alternate: true })
  assert.equal(calls.length, 2)
  assert.deepEqual(await getSamplePreview('Bjork', 'Love', 'apple', true), { ok: true, bytes: m4a })
  assert.equal(calls[3].url.href, other)
})
