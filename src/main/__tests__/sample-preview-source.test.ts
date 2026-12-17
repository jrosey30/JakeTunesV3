import assert from 'node:assert/strict'
import test from 'node:test'
import { previewSources, sampleStep, SampleProblem } from '../../renderer/samples/previewSource.ts'

test('a stalled Apple search cannot delay a usable second preview', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const work = new AbortController()
  const calls: string[] = []
  const sources = previewSources('Band', 'Song', work.signal, async (artist, title, provider) => {
    calls.push(provider)
    assert.equal(artist + title, 'BandSong')
    if (provider === 'apple') return new Promise<never>(() => {})
    return { ok: true, bytes: new Uint8Array([4]) }
  })
  const ready = sources.next()
  assert.deepEqual(calls, ['apple', 'deezer'])
  assert.deepEqual((await ready).value, new Uint8Array([4]))
  const tail = sources.next()
  t.mock.timers.tick(7500)
  assert.equal((await tail).done, true)
})

test('a negative match on the first clip leaves a second clip available', async () => {
  const clips: number[] = []
  for await (const bytes of previewSources('Band', 'Song', new AbortController().signal,
    async (_, __, provider) => ({ ok: true, bytes: new Uint8Array([provider === 'apple' ? 1 : 2]) }))) {
    clips.push(bytes[0])
  }
  assert.deepEqual(clips.sort(), [1, 2])
})

test('unavailable, absent and stalled responses reach different visible errors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const signal = new AbortController().signal
  for (const reason of ['missing', 'unavailable'] as const) {
    const clips = previewSources('Band', 'Song', signal, async () => ({ ok: false, reason }))
    await assert.rejects(clips.next(), reason === 'missing' ? /No preview/ : /load the original/)
  }
  const hanging = previewSources('Band', 'Song', signal, () => new Promise<never>(() => {}))
  const waiting = assert.rejects(hanging.next(), /timed out/)
  t.mock.timers.tick(7500)
  await waiting
})

test('step timeout cancels the underlying read and ignores a late completion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let pending!: AbortSignal
  let resolve!: (n: number) => void
  const step = sampleStep<number>(new AbortController().signal, 50, 'Too slow', signal => {
    pending = signal
    return new Promise(ok => { resolve = ok })
  })
  t.mock.timers.tick(50)
  assert.ok(pending.aborted)
  resolve(4)
  await assert.rejects(step, err => err instanceof SampleProblem && err.message === 'Too slow')
})

test('cancel discards pending providers and prevents further work', async () => {
  const work = new AbortController()
  const clips = previewSources('A', 'B', work.signal, () => new Promise<never>(() => {}))
  const waiting = clips.next()
  work.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
  let started = false
  await assert.rejects(sampleStep(work.signal, 10, '', async () => { started = true }), { name: 'AbortError' })
  assert.equal(started, false)
})

test('another edition is only requested on a miss and never requested twice', async () => {
  let asked = 0
  const clips = () => previewSources('Artist', 'Title', new AbortController().signal,
    async (_, __, provider, alternate) => {
      if (provider === 'deezer') return { ok: false, reason: 'missing' }
      if (alternate) asked++
      return { ok: true, bytes: new Uint8Array([alternate ? 2 : 1]), alternate: true }
    })
  for await (const clip of clips()) { assert.equal(clip[0], 1); break }
  assert.equal(asked, 0)
  const list = []
  for await (const clip of clips()) list.push(clip[0])
  assert.deepEqual(list, [1, 2])
  assert.equal(asked, 1)
})
