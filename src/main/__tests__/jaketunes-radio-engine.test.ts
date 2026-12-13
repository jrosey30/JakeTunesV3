// JakeTunes Radio's player on the desktop: tunes in mid-song at homemini's
// clock, goes to the next song at the slot's end (the old one fading under it
// for its tail), fetches the next song ahead, and stops clean. Run on fake
// <audio> elements and a fake clock.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRadioEngine, type RadioAudio, type RadioEngineDeps } from '../../renderer/jtRadioEngine.ts'
import { REFETCH_EVERY_MS, type RadioStationDoc, type RadioStationResult } from '../../common/jaketunes-radio.ts'

class FakeAudio implements RadioAudio {
  static all: FakeAudio[] = []
  private _src = ''
  currentTime = 0
  volume = 1
  preload = ''
  duration = 300
  plays = 0
  paused = true
  released = false
  failOn: Set<string>
  private handlers = new Map<string, Array<() => void>>()
  constructor(failOn: Set<string>) { this.failOn = failOn; FakeAudio.all.push(this) }
  get src(): string { return this._src }
  set src(v: string) {
    this._src = v
    queueMicrotask(() => this.fire(this.failOn.has(v) ? 'error' : 'loadedmetadata'))
  }
  play(): Promise<void> { this.plays++; this.paused = false; return Promise.resolve() }
  pause(): void { this.paused = true }
  load(): void { /* nothing to load */ }
  removeAttribute(name: string): void { if (name === 'src') { this._src = ''; this.released = true } }
  addEventListener(type: string, fn: () => void): void {
    const l = this.handlers.get(type) ?? []
    l.push(fn)
    this.handlers.set(type, l)
  }
  fire(type: string): void { for (const fn of this.handlers.get(type) ?? []) fn() }
}

function rig(doc: RadioStationDoc | null, opts: { deviceNow?: number; failOn?: string[] } = {}) {
  FakeAudio.all = []
  let now = opts.deviceNow ?? 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  let fetches = 0
  const failOn = new Set(opts.failOn ?? [])
  const deps: RadioEngineDeps = {
    fetchStation: async (): Promise<RadioStationResult> => {
      fetches++
      return doc ? { ok: true, doc: { ...doc, serverNow: doc.serverNow + (now - (opts.deviceNow ?? 0)) } } : { ok: false, reason: 'unreachable' }
    },
    makeAudio: () => new FakeAudio(failOn),
    urlFor: async (row) => (row.path ? `ipod-audio://${row.id}` : null),
    now: () => now,
    setTimer: (fn, ms) => { const h = ++seq; timers.set(h, { at: now + Math.max(0, ms), fn }); return h },
    clearTimer: (h) => { timers.delete(h) },
  }
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  /** Move the clock, running every timer that comes due, in order. */
  const advance = async (ms: number) => {
    const end = now + ms
    for (;;) {
      await flush()
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      now = due[1].at
      due[1].fn()
    }
    now = end
    await flush()
  }
  return { deps, flush, advance, fetches: () => fetches, timers }
}

const row = (id: number, duration = 200_000) => ({ id, title: `Song ${id}`, artist: `Artist ${id}`, album: `Album ${id}`, duration, path: `:iPod_Control:Music:F01:${id}.m4a` })

function stationDoc(serverNow: number): RadioStationDoc {
  return {
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow,
    crate: { day: '2026-12-13', ids: [] },
    slots: [
      { id: 1, start: 0, dur: 200_000, in: 500, tail: 3_000, gain: -6 },
      { id: 2, start: 200_000, dur: 180_000, in: 250 },
      { id: 3, start: 380_000, dur: 150_000 },
      { id: 4, start: 530_000, dur: 10 * 3_600_000 },
    ],
    tracks: [row(1), row(2), row(3), row(4)],
  }
}

const bySrc = (src: string) => FakeAudio.all.find((a) => a.src === src)

describe('JakeTunes Radio player', () => {
  it('tunes in mid-song, at the clock\'s place, at Jake\'s volume times the gain', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000 })
    const e = createRadioEngine(r.deps)
    e.setVolume(0.5)
    await e.tune('random')
    await r.flush()
    const a = bySrc('ipod-audio://1')!
    assert.ok(a, 'the song on now is loaded')
    assert.equal(a.currentTime, 50.5, '`in` (0.5 s) plus 50 s into the slot')
    assert.ok(Math.abs(a.volume - 0.5 * 0.501) < 0.001)
    assert.equal(a.plays, 1)
    assert.equal(e.snapshot().status, 'on')
    assert.equal(e.snapshot().track?.id, 1)
    assert.equal(e.snapshot().station?.name, 'Random Radio')
    const b = bySrc('ipod-audio://2')!
    assert.ok(b, 'the next song is fetched ahead')
    assert.equal(b.plays, 0)
    assert.equal(b.currentTime, 0.25, 'and waits at its own start')
  })

  it('a wrong Mac clock still lands on the right place', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 40_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    assert.equal(bySrc('ipod-audio://1')!.currentTime, 50.5)
  })

  it('at the slot\'s end the next song starts and the old one fades out under it for its tail', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000 })
    const e = createRadioEngine(r.deps)
    e.setVolume(1)
    await e.tune('random')
    await r.flush()
    const a = bySrc('ipod-audio://1')!
    const b = bySrc('ipod-audio://2')!
    await r.advance(150_000)            // the clock reaches 200 000: song 2's slot
    assert.equal(b.plays, 1)
    assert.equal(e.snapshot().track?.id, 2)
    assert.equal(a.paused, false, 'song 1 still sounds under song 2')
    await r.advance(1_500)
    assert.ok(a.volume > 0.2 && a.volume < 0.3, `halfway down its tail: ${a.volume}`)
    await r.advance(2_000)
    assert.equal(a.paused, true)
    assert.equal(a.released, true, 'and is let go when its tail is over')
    assert.ok(bySrc('ipod-audio://3'), 'song 3 is fetched ahead')
  })

  it('a song with no tail stops the moment the next starts', async () => {
    const r = rig(stationDoc(250_000), { deviceNow: 250_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    const b = bySrc('ipod-audio://2')!
    assert.equal(b.plays, 1)
    await r.advance(130_000)
    assert.equal(b.paused, true)
    assert.equal(bySrc('ipod-audio://3')!.plays, 1)
  })

  it('a song whose file won\'t load is passed over, to the next song on the clock', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000, failOn: ['ipod-audio://1'] })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    const b = FakeAudio.all.find((a) => a.src === 'ipod-audio://2' && a.plays > 0)
    assert.ok(b, 'song 2 plays')
    assert.equal(e.snapshot().track?.id, 2)
  })

  it('homemini away: one plain state, nothing playing', async () => {
    const r = rig(null)
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    assert.equal(e.snapshot().status, 'unreachable')
    assert.equal(e.snapshot().stationId, null)
    assert.equal(FakeAudio.all.length, 0)
  })

  it('stopping lets go of every element and nothing starts again', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    e.stop()
    for (const a of FakeAudio.all) { assert.equal(a.paused, true); assert.equal(a.released, true) }
    assert.equal(e.snapshot().status, 'off')
    assert.equal(e.snapshot().stationId, null)
    const played = FakeAudio.all.reduce((n, a) => n + a.plays, 0)
    await r.advance(600_000)
    assert.equal(FakeAudio.all.reduce((n, a) => n + a.plays, 0), played, 'no song after stop')
    assert.equal(r.timers.size, 0, 'no timer left behind')
  })

  it('volume follows Jake\'s slider while on', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    e.setVolume(0.2)
    assert.ok(Math.abs(bySrc('ipod-audio://1')!.volume - 0.2 * 0.501) < 0.001)
  })

  it('homemini is asked again every half hour while a station is on', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    assert.equal(r.fetches(), 1)
    await r.advance(150_000)
    assert.equal(r.fetches(), 1, 'not yet')
    await r.advance(REFETCH_EVERY_MS)
    assert.ok(r.fetches() >= 2)
  })
})
