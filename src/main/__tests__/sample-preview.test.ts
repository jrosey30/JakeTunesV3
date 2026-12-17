import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { getSamplePreview } from '../sample-preview.ts'
import { recordingKey } from '../../common/sample-identity.ts'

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

test('Scepter 12314 matches the two artist credits only for Expo 83', () => {
  const wanted = recordingKey('The Backyard Heavies', 'Expo 83')
  assert.equal(recordingKey('Backyard Heavies', 'Expo ’83'), wanted)
  assert.notEqual(recordingKey('Backyard Heavies', 'Expo 83 (Live)'), wanted)
  assert.notEqual(recordingKey('Backyard Heavies', 'Expo 83 Remix'), wanted)
  assert.notEqual(recordingKey('Brand New Heavies', 'Expo 83'), wanted)
  assert.notEqual(recordingKey('Backyard Heavies', 'Another Song'), recordingKey('The Backyard Heavies', 'Another Song'))
})

test('an empty Expo 83 lookup retries the 1971 artist credit and keeps both distinct editions', async t => {
  const other = apple.replace('clip.m4a', 'other.m4a')
  const exact = { artistName: 'Backyard Heavies', trackName: "Expo '83", previewUrl: apple }
  const empty = () => Response.json({ results: [] })
  const catalog = () => Response.json({ results: [
    { ...exact, trackName: 'Soul Junction', previewUrl: apple + '.other-side' },
    { ...exact, artistName: 'Another Artist', previewUrl: apple + '.cover' },
    exact, { ...exact, previewUrl: other },
  ] })
  const calls = serve(t, empty(), catalog(), new Response(m4a), empty(), catalog(), new Response(m4a))
  const getExpo = (alternate = false) => getSamplePreview('The Backyard Heavies', 'Expo 83', 'apple', alternate)
  assert.deepEqual(await getExpo(), { ok: true, bytes: m4a, alternate: true })
  assert.equal(calls[0].url.searchParams.get('term'), 'The Backyard Heavies Expo 83')
  assert.equal(calls[1].url.searchParams.get('term'), 'Backyard Heavies')
  assert.equal(calls[2].url.href, apple)
  assert.deepEqual(await getExpo(true), { ok: true, bytes: m4a })
  assert.equal(calls[5].url.href, other)
})

test('Deezer needs no retry on a direct Expo 83 hit, and never plays a different song after a miss', async t => {
  const result = (title: string) => Response.json({ data: [{ artist: { name: 'Backyard Heavies' }, title, preview: deezer }] })
  const calls = serve(t, result('Expo 83'), new Response(mp3), result('Expo 83 (Remix)'), result('Soul Junction'))
  const getExpo = () => getSamplePreview('The Backyard Heavies', 'Expo 83', 'deezer')
  assert.deepEqual(await getExpo(), { ok: true, bytes: mp3 })
  assert.equal(calls.length, 2)
  assert.deepEqual(await getExpo(), missing)
  assert.equal(calls.length, 4)
  assert.equal(calls[3].url.searchParams.get('q'), 'Backyard Heavies')
})

test('Apple checks the verified Basement ID only after a search miss, and only on Apple', async t => {
  const exact = { artistName: 'Pete Rock & C.L. Smooth', trackName: 'The Basement', trackId: 217510046, previewUrl: apple }
  const hit = () => Response.json({ results: [exact] })
  const calls = serve(t, hit(), new Response(m4a), Response.json({ data: [] }),
    Response.json({ results: [{ ...exact, trackName: 'The Basement (Remix)' }] }), hit(), new Response(m4a))
  const preview = (provider: 'apple' | 'deezer') => getSamplePreview(exact.artistName, exact.trackName, provider)
  assert.deepEqual(await preview('apple'), { ok: true, bytes: m4a })
  assert.equal(calls.length, 2)
  assert.deepEqual(await preview('deezer'), missing)
  assert.equal(calls.length, 3)
  assert.deepEqual(await preview('apple'), { ok: true, bytes: m4a })
  assert.equal(calls.length, 6)
  assert.equal(calls[4].url.href, 'https://itunes.apple.com/lookup?id=217510046&country=US')
  assert.equal(calls[5].url.href, apple)
})

test('George Duke lookup batches both releases and keeps album first regardless of response order', async t => {
  const exact = { artistName: 'George Duke', trackName: 'I Love You More', trackId: 1448329028, previewUrl: apple }
  const other = apple.replace('clip.m4a', 'other.m4a')
  const hit = () => Response.json({ results: [{ ...exact, trackId: 429846636, previewUrl: other }, exact] })
  const empty = () => Response.json({ results: [] })
  const calls = serve(t, empty(), hit(), new Response(m4a), empty(), hit(), new Response(m4a))
  const preview = (alternate = false) => getSamplePreview(exact.artistName, exact.trackName, 'apple', alternate)
  assert.deepEqual(await preview(), { ok: true, bytes: m4a, alternate: true })
  assert.equal(calls[1].url.searchParams.get('id'), '1448329028,429846636')
  assert.equal(calls[2].url.href, apple)
  assert.deepEqual(await preview(true), { ok: true, bytes: m4a })
  assert.equal(calls[5].url.href, other)
})

test('Apple lookup requires the requested ID, artist, recording and trusted preview host', async t => {
  const exact = { artistName: 'George Duke', trackName: 'I Love You More', trackId: 1448329028, previewUrl: apple }
  const empty = () => Response.json({ results: [] })
  const calls = serve(t, empty(), Response.json({ results: [
    { ...exact, trackId: 123 }, { ...exact, artistName: 'Cover Band' },
    { ...exact, trackId: 429846636, trackName: 'I Love You More (Live)' },
  ] }), empty(), Response.json({ results: [{ ...exact, previewUrl: deezer }] }))
  for (let i = 0; i < 2; ++i) assert.deepEqual(await getSamplePreview(exact.artistName, exact.trackName, 'apple'), missing)
  assert.equal(calls.length, 4)
})

test('an Apple service error does not trigger a lookup', async t => {
  const calls = serve(t, new Response(null, { status: 429 }), Response.json({ error: 'busy' }))
  for (let i = 0; i < 2; ++i) assert.deepEqual(await getSamplePreview('George Duke', 'I Love You More', 'apple'), unavailable)
  assert.equal(calls.length, 2)
})

test('artist search and Apple ID retries share a short deadline and cannot retry again', async t => {
  let controller: AbortController
  const timeout = t.mock.method(AbortSignal, 'timeout', () => controller.signal)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (_url: URL, options: RequestInit) => {
    if (++requests === 1) return Response.json({ results: [] })
    controller.abort()
    options.signal?.throwIfAborted()
    return Response.json({ results: [] })
  })
  for (const [artist, title] of [['The Backyard Heavies', 'Expo 83'], ['George Duke', 'I Love You More']]) {
    controller = new AbortController()
    requests = 0
    assert.deepEqual(await getSamplePreview(artist, title, 'apple'), { ok: false, reason: 'timeout' })
    assert.equal(requests, 2)
  }
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), [1500, 1500])
})
