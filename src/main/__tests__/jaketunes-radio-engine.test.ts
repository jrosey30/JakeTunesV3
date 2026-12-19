// JakeTunes Radio's player on the desktop: tunes in mid-song at homemini's
// clock, goes to the next song at the slot's end (the old one fading under it
// for its tail), fetches the next song ahead, and stops clean. Run on fake
// <audio> elements and a fake clock.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRadioEngine, type RadioAudio, type RadioEngineDeps } from '../../renderer/jtRadioEngine.ts'
import { parseRadioStationDoc, REFETCH_EVERY_MS, type RadioSlot, type RadioStationDoc, type RadioStationResult } from '../../common/jaketunes-radio.ts'

/** An <audio> element on the rig's clock: its time moves while it plays, and it ends at its file's length. */
class FakeAudio implements RadioAudio {
  static all: FakeAudio[] = []
  static clock: () => number = () => 0
  /** File seconds by address; longer than any slot when not given. */
  static lengths = new Map<string, number>()
  private _src = ''
  private base = 0
  private playedAt = 0
  volume = 1
  preload = ''
  plays = 0
  paused = true
  released = false
  failOn: Set<string>
  private handlers = new Map<string, Array<() => void>>()
  constructor(failOn: Set<string>) { this.failOn = failOn; FakeAudio.all.push(this) }
  get duration(): number { return this._src ? (FakeAudio.lengths.get(this._src) ?? 100_000) : Number.NaN }
  get currentTime(): number {
    const t = this.paused ? this.base : this.base + (FakeAudio.clock() - this.playedAt) / 1000
    return Number.isFinite(this.duration) ? Math.min(t, this.duration) : t
  }
  set currentTime(v: number) {
    this.base = v
    this.playedAt = FakeAudio.clock()
    queueMicrotask(() => this.fire('seeked'))
  }
  get ended(): boolean { return Number.isFinite(this.duration) && this.currentTime >= this.duration }
  get src(): string { return this._src }
  set src(v: string) {
    this._src = v
    queueMicrotask(() => this.fire(this.failOn.has(v) ? 'error' : 'loadedmetadata'))
  }
  play(): Promise<void> {
    this.plays++
    if (this.paused) { this.playedAt = FakeAudio.clock(); this.paused = false }
    return Promise.resolve()
  }
  pause(): void { if (!this.paused) { this.base = this.currentTime; this.paused = true } }
  load(): void { /* nothing to load */ }
  removeAttribute(name: string): void { if (name === 'src') { this._src = ''; this.released = true } }
  addEventListener(type: string, fn: () => void, opts?: { once?: boolean }): void {
    const l = this.handlers.get(type) ?? []
    l.push(opts?.once ? () => { this.off(type, wrapped); fn() } : fn)
    const wrapped = l[l.length - 1]
    this.handlers.set(type, l)
  }
  private off(type: string, fn: () => void): void { this.handlers.set(type, (this.handlers.get(type) ?? []).filter((f) => f !== fn)) }
  fire(type: string): void { for (const fn of [...(this.handlers.get(type) ?? [])]) fn() }
}

function rig(doc: RadioStationDoc | null, opts: { deviceNow?: number; failOn?: string[]; lengths?: Record<string, number>; missing?: Set<string> } = {}) {
  FakeAudio.all = []
  FakeAudio.lengths = new Map(Object.entries(opts.lengths ?? {}).map(([id, s]) => [id.includes(':') ? id : `ipod-audio://${id}`, s]))
  let now = opts.deviceNow ?? 0
  FakeAudio.clock = () => now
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
    urlFor: async (row) => (row.voice && opts.missing?.has(row.voice) ? null : row.voice ? `blob:${row.voice}` : row.path ? `ipod-audio://${row.id}` : null),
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
  /** Step the clock until `done`, at most `limit` ms; the clock when it came true. */
  const until = async (done: () => boolean, limit = 20_000): Promise<number> => {
    const stop = now + limit
    while (!done() && now < stop) await advance(10)
    return now
  }
  return { deps, flush, advance, until, now: () => now, fetches: () => fetches, timers }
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

  it('a soft opening sounds under the end of the song before it, and the song kicks in on the clock', async () => {
    const doc = stationDoc(190_000)
    doc.slots[1] = { id: 2, start: 200_000, dur: 180_000, in: 5_000, lead: 4_000, gain: -6 }
    const r = rig(doc, { deviceNow: 190_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    const a = bySrc('ipod-audio://1')!, b = bySrc('ipod-audio://2')!
    assert.equal(b.currentTime, 1, 'waits at its first sound')
    await r.advance(5_900)
    assert.equal(b.plays, 0)
    await r.advance(200)
    assert.equal(b.plays, 1, '4 s before its turn')
    assert.ok(Math.abs(b.volume - 0.501) < 0.001, 'at its own level')
    assert.equal(e.snapshot().track?.id, 1, 'the song before it is still the one on')
    assert.ok(Math.abs(a.volume - 0.501) < 0.001, 'and at full level')
    e.setVolume(0.5)
    assert.ok(Math.abs(b.volume - 0.2505) < 0.001, 'the volume moves both')
    await r.advance(3_950)
    assert.equal(e.snapshot().track?.id, 2)
    assert.ok(Math.abs(b.currentTime - 5.05) < 0.1, `kicks in on time, never set back (${b.currentTime})`)
    await r.advance(10_000)
    assert.ok(Math.abs(b.currentTime - 15.05) < 0.1)
  })

  it('the DJ it was planned under is missing: only a little of the opening plays under the song before', async () => {
    const doc = stationDoc(190_000)
    doc.slots.splice(1, 1, { id: -1, start: 200_000, dur: 6_000, voice: 'id-random-dj-1' }, { id: 2, start: 206_000, dur: 174_000, in: 6_000, lead: 5_000 })
    doc.tracks.push({ ...row(2), id: -1, path: '', voice: 'id-random-dj-1' } as never)
    const r = rig(doc, { deviceNow: 190_000, missing: new Set(['id-random-dj-1']) })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.advance(8_500)
    const b = bySrc('ipod-audio://2')!
    assert.equal(b.plays, 0)
    await r.advance(500)
    assert.equal(b.plays, 1)
    assert.ok(Math.abs(b.currentTime - 5) < 0.3, String(b.currentTime))
    await r.advance(1_500)
    assert.equal(e.snapshot().track?.id, 2)
    assert.ok(Math.abs(b.currentTime - 6.5) < 0.3, String(b.currentTime))
  })

  it('the song before it ends early while the opening plays: it plays on, never jumping', async () => {
    const doc = stationDoc(190_000)
    doc.slots[0] = { id: 1, start: 0, dur: 200_000 }
    doc.slots[1] = { id: 2, start: 200_000, dur: 180_000, in: 5_000, lead: 4_000 }
    const r = rig(doc, { deviceNow: 190_000, lengths: { 1: 198 } })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.advance(7_900)
    const b = bySrc('ipod-audio://2')!
    const before = b.currentTime
    await r.advance(1_000)
    assert.equal(e.snapshot().track?.id, 2)
    assert.ok(Math.abs(b.currentTime - before - 1) < 0.05, `${before} ${b.currentTime}`)
  })

  it('turned off while a soft opening sounds: both are let go', async () => {
    const doc = stationDoc(190_000)
    doc.slots[1] = { id: 2, start: 200_000, dur: 180_000, in: 5_000, lead: 4_000 }
    const r = rig(doc, { deviceNow: 190_000 })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.advance(7_000)
    const b = bySrc('ipod-audio://2')!
    assert.equal(b.plays, 1)
    e.stop()
    assert.ok(b.paused && b.released)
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

/**
 * The phone's JTRadioTransitionTests (feat/home-radio, the build on Jake's
 * phone), on the desktop's player: same slots, same files, same moments.
 * Slots back to back from the moment of tuning; every file 4 s unless given.
 */
function phoneSlots(slots: Array<{ dur: number; in?: number; tail?: number }>, opts: { noPath?: number[] } = {}): RadioStationDoc {
  let at = 0
  const out = slots.map((s, i) => {
    const slot: RadioSlot = { id: i + 1, start: at, dur: s.dur }
    if (s.in !== undefined) slot.in = s.in
    if (s.tail !== undefined) slot.tail = s.tail
    at += s.dur
    return slot
  })
  return {
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow: 0,
    crate: { day: '2026-12-12', ids: out.map((s) => s.id) },
    slots: out,
    tracks: out.map((s) => (opts.noPath?.includes(s.id) ? { ...row(s.id, 4_000), path: undefined } : row(s.id, 4_000))),
  }
}
const fourSeconds = { 1: 4, 2: 4, 3: 4, 4: 4 }
const playing = (id: number) => FakeAudio.all.find((a) => a.src === `ipod-audio://${id}` && !a.paused && !a.released)

describe('JakeTunes Radio player: the phone\'s transition cases', () => {
  it('testTheNextSongStartsOnTheClockWhateverTheFileLength', async () => {
    const r = rig(phoneSlots([{ dur: 1_500 }, { dur: 3_000 }, { dur: 3_000 }]), { lengths: fourSeconds })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    const at = await r.until(() => e.snapshot().track?.id === 2)
    assert.ok(Math.abs(at - 1_500) <= 50, `on its moment, not when the file ran out: ${at}`)
    await r.advance(500)
    assert.ok(Math.abs(playing(2)!.currentTime - 0.5) < 0.06)
  })

  it('testANextSongStartsAtItsIn: read from 0.8 s into its file', async () => {
    const r = rig(phoneSlots([{ dur: 1_500 }, { dur: 2_500, in: 800 }, { dur: 3_000 }]), { lengths: fourSeconds })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.until(() => e.snapshot().track?.id === 2)
    await r.advance(400)
    assert.ok(Math.abs(playing(2)!.currentTime - 1.2) < 0.06)
  })

  it('testAFadingSongSoundsUnderTheNextThenStops / testAColdEndingButtsWithNoOverlap', async () => {
    const r = rig(phoneSlots([{ dur: 1_500, tail: 1_200 }, { dur: 1_500 }, { dur: 3_000 }]), { lengths: fourSeconds })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.until(() => e.snapshot().track?.id === 2)
    await r.advance(300)
    assert.ok(playing(1) && playing(2), 'the first song is still fading under the second')
    await r.advance(1_300)
    assert.equal(playing(1), undefined, 'and then it stops')
    await r.until(() => e.snapshot().track?.id === 3)
    await r.advance(50)
    assert.equal(playing(2), undefined, 'a cold ending: no overlap')
    assert.ok(playing(3))
  })

  it('testASongMissingAtAChangeIsPassedOverAndTheNextKeepsItsOwnLength: C at 1.5 s, D at 4.0 s', async () => {
    const r = rig(phoneSlots([{ dur: 1_500 }, { dur: 2_000 }, { dur: 2_500 }, { dur: 3_000 }], { noPath: [2] }), { lengths: fourSeconds })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    const c = await r.until(() => e.snapshot().track?.id === 3)
    assert.ok(Math.abs(c - 1_500) <= 50, `C is on when A ends: ${c}`)
    const d = await r.until(() => e.snapshot().track?.id === 4)
    assert.ok(Math.abs(d - 4_000) <= 50, `1.5 + 2.5, not 1.5 + 2 + 2.5: ${d}`)
  })

  it('testADeckThatFallsBehindStillPlaysItsSongToTheEnd: B waits for A (2.3 s), from its start', async () => {
    const r = rig(phoneSlots([{ dur: 1_500 }, { dur: 3_000 }, { dur: 3_000 }]), { lengths: fourSeconds })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.advance(200)
    const a = playing(1)!
    a.pause()                     // the system's pause, not the listener's
    await r.advance(800)
    void a.play()
    let aReached = 0
    while (e.snapshot().track?.id === 1 && r.now() < 6_000) {
      aReached = Math.max(aReached, a.currentTime)
      await r.advance(10)
    }
    assert.equal(e.snapshot().track?.id, 2)
    assert.ok(aReached > 1.35, `A played to its slot's end, not cut where the clock said: ${aReached}`)
    assert.ok(Math.abs(r.now() - 2_300) <= 120, `B waited for A: ${r.now()}`)
    await r.advance(500)
    assert.ok(Math.abs(playing(2)!.currentTime - 0.5) < 0.15, 'B from its start')
  })

  it('testAFileThatEndsEarlyMovesTheNextChangeUpWithIt: B at 1.0 s, C at 3.0 s', async () => {
    const r = rig(phoneSlots([{ dur: 1_500 }, { dur: 2_000 }, { dur: 3_000 }]), { lengths: { 1: 1, 2: 4, 3: 4 } })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    const b = await r.until(() => e.snapshot().track?.id === 2)
    assert.ok(Math.abs(b - 1_000) <= 120, `B is on when A's file ends: ${b}`)
    const c = await r.until(() => e.snapshot().track?.id === 3)
    assert.ok(Math.abs(c - 3_000) <= 150, `C follows B's own length: ${c}`)
  })

  it('tuned in past the end of a file shorter than its slot: the next song, from its start', async () => {
    const d = phoneSlots([{ dur: 3_000 }, { dur: 3_000 }, { dur: 3_000 }])
    d.serverNow = 2_000
    const r = rig(d, { deviceNow: 2_000, lengths: { 1: 1, 2: 4, 3: 4 } })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    assert.equal(e.snapshot().track?.id, 2)
    assert.equal(e.snapshot().status, 'on')
    assert.ok(playing(2))
    assert.ok(playing(2)!.currentTime < 0.05)
  })

  it('a radio song is never handed to anything that counts plays: the engine only plays, pauses and lets go', async () => {
    const r = rig(phoneSlots([{ dur: 1_500 }, { dur: 3_000 }]), { lengths: fourSeconds })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.until(() => e.snapshot().track?.id === 2)
    assert.deepEqual(Object.keys(e).sort(), ['clock', 'setVolume', 'snapshot', 'stop', 'subscribe', 'tune'])
  })

  it('the pill\'s clock: how far into the song (from where its sound starts) and how long it is', async () => {
    const r = rig(stationDoc(50_000), { deviceNow: 50_000 })
    const e = createRadioEngine(r.deps)
    assert.equal(e.clock(), null, 'off: no clock')
    await e.tune('random')
    await r.flush()
    assert.deepEqual(e.clock(), { elapsedMs: 50_000, durationMs: 200_000 })
    await r.advance(2_000)
    assert.deepEqual(e.clock(), { elapsedMs: 52_000, durationMs: 200_000 })
    e.stop()
    assert.equal(e.clock(), null)
  })
})

/** A station as homemini sends it: a song, a commercial, the station's ID, a song. */
function docWithBreaks(): RadioStationDoc {
  const doc = parseRadioStationDoc({
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow: 0,
    crate: { day: '2026-12-19', ids: [1, 2] },
    slots: [
      { id: 1, start: 0, dur: 4_000 },
      { id: -1, start: 4_000, dur: 3_000, voice: 'id-ads-acme-one' },
      { id: -2, start: 7_000, dur: 2_000, voice: 'id-random-1' },
      { id: 2, start: 9_000, dur: 60_000 },
    ],
    tracks: [row(1, 4_000), row(2, 60_000)],
  })
  assert.ok(doc)
  return doc
}

describe('JakeTunes Radio player: commercials and station IDs (Jake, 2026-12-19)', () => {
  const lengths = { 1: 4, 2: 60, 'blob:id-ads-acme-one': 3, 'blob:id-random-1': 2 }
  it('a commercial and an ID play between the songs, each in its own time, on the clock', async () => {
    const r = rig(docWithBreaks(), { lengths })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    const ad = await r.until(() => e.snapshot().track?.voice === 'id-ads-acme-one')
    assert.ok(Math.abs(ad - 4_000) <= 50, `${ad}`)
    await r.advance(100)
    assert.equal(bySrc('blob:id-ads-acme-one')!.plays, 1)
    assert.equal(e.snapshot().track?.title, 'Random Radio')
    assert.equal(e.clock()?.durationMs, 3_000)
    const id = await r.until(() => e.snapshot().track?.voice === 'id-random-1')
    assert.ok(Math.abs(id - 7_000) <= 50, `${id}`)
    const song = await r.until(() => e.snapshot().track?.id === 2)
    assert.ok(Math.abs(song - 9_000) <= 50, `${song}`)
  })

  it('tuning in during a commercial hears the rest of it', async () => {
    const r = rig({ ...docWithBreaks(), serverNow: 5_000 }, { deviceNow: 5_000, lengths })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.flush()
    assert.equal(bySrc('blob:id-ads-acme-one')!.currentTime, 1)
  })

  it('a commercial that can\'t be fetched is passed over, and the music goes on', async () => {
    const r = rig(docWithBreaks(), { lengths, failOn: ['blob:id-ads-acme-one', 'blob:id-random-1'] })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    const at = await r.until(() => e.snapshot().track?.id === 2)
    assert.ok(Math.abs(at - 4_000) <= 50, `${at}`)
  })
})

describe('JakeTunes Radio player: a break homemini doesn\'t have yet (a restart, news still being made)', () => {
  const doc = (): RadioStationDoc => {
    const d = docWithBreaks()
    let at = 0
    const dur = [60_000, 3_000, 2_000, 60_000]
    return { ...d, slots: d.slots.map((s, i) => { const x = { ...s, start: at, dur: dur[i] }; at += dur[i]; return x }) }
  }
  const lengths = { 1: 60, 2: 60, 'blob:id-ads-acme-one': 3, 'blob:id-random-1': 2 }
  it('is asked for again while the song before it plays, and goes on the air', async () => {
    const missing = new Set(['id-ads-acme-one'])
    const r = rig(doc(), { lengths, missing })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.advance(10_000)
    missing.clear()
    await r.until(() => e.snapshot().track?.id !== 1, 60_000)
    assert.equal(e.snapshot().track?.voice, 'id-ads-acme-one')
    assert.ok(Math.abs(r.now() - 60_000) <= 50, `${r.now()}`)
  })
  it('a commercial and the ID after it both missing: both are asked for again, and both go on', async () => {
    const missing = new Set(['id-ads-acme-one', 'id-random-1'])
    const r = rig(doc(), { lengths, missing })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    await r.advance(15_000)
    missing.clear()
    const ad = await r.until(() => e.snapshot().track?.voice === 'id-ads-acme-one', 60_000)
    assert.ok(Math.abs(ad - 60_000) <= 50, `${ad}`)
    const id = await r.until(() => e.snapshot().track?.voice === 'id-random-1')
    assert.ok(Math.abs(id - 63_000) <= 50, `${id}`)
  })
  it('one that came but won\'t play is not fetched over and over', async () => {
    const r = rig(doc(), { lengths, failOn: ['blob:id-ads-acme-one'] })
    let asked = 0
    const urlFor = r.deps.urlFor
    const e = createRadioEngine({ ...r.deps, urlFor: (row) => { if (row.voice === 'id-ads-acme-one') asked++; return urlFor(row) } })
    await e.tune('random')
    await r.advance(50_000)
    assert.equal(asked, 1)
  })
  it('still missing when its turn comes: passed over on time, and nothing is left running after stop', async () => {
    const r = rig(doc(), { lengths, missing: new Set(['id-ads-acme-one', 'id-random-1']) })
    const e = createRadioEngine(r.deps)
    await e.tune('random')
    const at = await r.until(() => e.snapshot().track?.id === 2, 90_000)
    assert.ok(Math.abs(at - 60_000) <= 50, `${at}`)
    e.stop()
    assert.equal(r.timers.size, 0)
  })
})
