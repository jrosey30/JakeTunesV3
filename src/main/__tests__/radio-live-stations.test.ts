// The real stations on the desktop's dial (2026-12-21; Jake: "can we get the real radio stations on
// desktop??? i dont like how theyre only on mobile"): the phone's four, in their numbers' order among
// JakeTunes's own, always tunable (they need the internet, not homemini), and a player that plays
// one stream, comes back from a dropped one, and lets go of the connection when turned off.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { LIVE_STATIONS, RADIO_LINEUP, radioLineup, liveStation, DIAL_STOPS } from '../../common/jaketunes-radio.ts'
import { DIAL_LAST, radioTransport } from '../../common/radio-dial.ts'
import { createLiveRadio, LIVE_START_GIVE_UP_MS, LIVE_RETRY_MS, LIVE_RETRIES, type LiveAudio } from '../../renderer/jtLiveRadio.ts'

describe('the real stations on the dial', () => {
  it('are the phone\'s four, with its numbers (twin of FMRadioEngine.builtInStations)', () => {
    assert.deepEqual(LIVE_STATIONS.map((s) => `${s.call} ${s.number} ${s.band}`).sort(),
      ['Mets Radio 88.0 FM', 'WEPN 98.7 FM', 'WFAN 101.9 FM', 'WINS 1010 AM'])
    for (const s of LIVE_STATIONS) assert.match(s.url, /^https:\/\//, `${s.call} streams over https`)
    assert.ok(!LIVE_STATIONS.some((s) => /\.m3u8/.test(s.url)), 'no HLS: an <audio> element cannot play it')
  })

  it('never share an id or a channel with a JakeTunes station', () => {
    const ids = new Set(RADIO_LINEUP.map((s) => s.id))
    const channels = new Set(RADIO_LINEUP.map((s) => s.channel))
    for (const s of LIVE_STATIONS) { assert.ok(!ids.has(s.id)); assert.ok(!channels.has(s.channel)) }
  })

  it('sit among JakeTunes\'s stations by number, FM low to high, then AM; one place each', () => {
    const lineup = radioLineup([])
    assert.equal(lineup.length, DIAL_STOPS)
    assert.equal(DIAL_LAST, DIAL_STOPS)
    assert.deepEqual(lineup.map((p) => p.place), lineup.map((_, i) => i + 1))
    assert.deepEqual(lineup.map((p) => p.number), [
      '88.0', '88.2', '89.8', '91.2', '95.4', '98.7', '100.0', '101.9', '102.4', '103.8', '106.0',
      '107.8', '111.1', '112.4', '137.5', '330.9', '1010'])
    assert.equal(lineup.at(-1)?.name, 'WINS')
    assert.equal(lineup.at(-1)?.band, 'AM')
  })

  it('tune with homemini away: only the real ones are served then', () => {
    const lineup = radioLineup([])
    assert.deepEqual(lineup.filter((p) => p.served).map((p) => p.name), ['Mets Radio', 'WEPN', 'WFAN', 'WINS'])
    assert.ok(lineup.filter((p) => p.served).every((p) => p.live))
  })

  it('next and previous step through the real ones too', () => {
    const lineup = radioLineup(RADIO_LINEUP)
    const served = lineup.filter((p) => p.served).map((p) => p.place)
    const wfan = lineup.find((p) => p.id === 'live-wfan')!
    const route = radioTransport(true, served, wfan.place - 1, 'next')
    assert.deepEqual(route, { to: 'tune', place: wfan.place })
    assert.equal(liveStation('live-wins')?.call, 'WINS')
    assert.equal(liveStation('top100'), null)
  })
})

class FakeAudio implements LiveAudio {
  src = ''
  volume = 1
  preload = ''
  played = 0
  paused = 0
  loaded = 0
  attrs: string[] = []
  private on = new Map<string, Array<() => void>>()
  play(): Promise<void> { this.played++; return Promise.resolve() }
  pause(): void { this.paused++ }
  load(): void { this.loaded++ }
  removeAttribute(name: string): void { this.attrs.push(name); if (name === 'src') this.src = '' }
  addEventListener(type: string, fn: () => void): void { this.on.set(type, [...(this.on.get(type) ?? []), fn]) }
  fire(type: string): void { for (const fn of this.on.get(type) ?? []) fn() }
}

function rig() {
  const made: FakeAudio[] = []
  let t = 0
  const timers: Array<{ at: number; fn: () => void; id: number }> = []
  let ids = 0
  const radio = createLiveRadio({
    makeAudio: () => { const a = new FakeAudio(); made.push(a); return a },
    setTimer: (fn, ms) => { const id = ++ids; timers.push({ at: t + ms, fn, id }); return id },
    clearTimer: (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1) },
  })
  const advance = (ms: number): void => {
    const end = t + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const due = timers[0]
      if (!due || due.at > end) { t = end; return }
      timers.shift()
      t = due.at
      due.fn()
    }
  }
  return { radio, made, advance, timers }
}

const WFAN = LIVE_STATIONS.find((s) => s.id === 'live-wfan')!
const WINS = LIVE_STATIONS.find((s) => s.id === 'live-wins')!

describe('the real stations\' player', () => {
  it('tunes: its stream plays, "tuning" until sound, then "on"', () => {
    const { radio, made } = rig()
    radio.tune(WFAN)
    assert.equal(made.length, 1)
    assert.equal(made[0].src, WFAN.url)
    assert.equal(made[0].played, 1)
    assert.deepEqual(radio.snapshot(), { stationId: 'live-wfan', status: 'tuning' })
    made[0].fire('playing')
    assert.deepEqual(radio.snapshot(), { stationId: 'live-wfan', status: 'on' })
  })

  it('another station lets go of the first stream (nothing plays under it)', () => {
    const { radio, made } = rig()
    radio.tune(WFAN)
    radio.tune(WINS)
    assert.equal(made.length, 2)
    assert.equal(made[0].paused, 1)
    assert.ok(made[0].attrs.includes('src'), 'the first stream\'s connection is let go')
    assert.equal(made[0].loaded, 1)
    made[0].fire('playing')
    assert.equal(radio.snapshot().status, 'tuning', 'a late event from the old stream changes nothing')
    assert.equal(radio.snapshot().stationId, 'live-wins')
  })

  it('off: paused, the stream let go, every timer cleared', () => {
    const { radio, made, timers } = rig()
    radio.tune(WFAN)
    radio.stop()
    assert.deepEqual(radio.snapshot(), { stationId: null, status: 'off' })
    assert.equal(made[0].paused, 1)
    assert.ok(made[0].attrs.includes('src'))
    assert.equal(timers.length, 0)
  })

  it('a dropped stream comes back by itself; it gives up after a few tries', () => {
    const { radio, made, advance } = rig()
    radio.tune(WFAN)
    made[0].fire('playing')
    made[0].fire('error')
    assert.equal(radio.snapshot().status, 'tuning')
    advance(LIVE_RETRY_MS)
    assert.equal(made.length, 2, 'a fresh connection')
    assert.equal(made[1].src, WFAN.url)
    made[1].fire('playing')
    assert.equal(radio.snapshot().status, 'on')
    // Sound again resets the count: then it fails every time.
    for (let i = 0; i < LIVE_RETRIES; i++) { made.at(-1)!.fire('error'); advance(LIVE_RETRY_MS) }
    assert.equal(made.length, 2 + LIVE_RETRIES)
    made.at(-1)!.fire('error')
    assert.deepEqual(radio.snapshot(), { stationId: 'live-wfan', status: 'unreachable' })
    advance(LIVE_RETRY_MS * 5)
    assert.equal(made.length, 2 + LIVE_RETRIES, 'given up: no more tries')
  })

  it('a stream that never makes a sound is tried again, then called unreachable', () => {
    const { radio, made, advance } = rig()
    radio.tune(WFAN)
    for (let i = 0; i <= LIVE_RETRIES; i++) advance(LIVE_START_GIVE_UP_MS + LIVE_RETRY_MS)
    assert.equal(radio.snapshot().status, 'unreachable')
    assert.equal(made.length, 1 + LIVE_RETRIES)
  })

  it('plays at Jake\'s volume, now and after a retry', () => {
    const { radio, made, advance } = rig()
    radio.setVolume(0.4)
    radio.tune(WFAN)
    assert.equal(made[0].volume, 0.4)
    radio.setVolume(0.7)
    assert.equal(made[0].volume, 0.7)
    made[0].fire('error')
    advance(LIVE_RETRY_MS)
    assert.equal(made[1].volume, 0.7)
  })

  it('tells its listeners when anything changes', () => {
    const { radio, made } = rig()
    let heard = 0
    const off = radio.subscribe(() => heard++)
    radio.tune(WFAN)
    made[0].fire('playing')
    radio.stop()
    off()
    radio.tune(WFAN)
    assert.equal(heard, 3)
  })
})

describe('the real stations\' logos', () => {
  it('WFAN, WINS and WEPN wear the phone\'s; the Mets keep their name', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const map = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'radioLogos.ts'), 'utf-8')
    for (const id of ['live-wfan', 'live-wins', 'live-wepn']) assert.match(map, new RegExp(`'${id}': \\w+Logo`))
    assert.doesNotMatch(map, /'live-mets'/)
    for (const f of ['wfan', 'wins', 'wepn']) {
      const png = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'assets', 'station-logos', `${f}.png`))
      assert.equal(png.subarray(1, 4).toString(), 'PNG', `${f}.png is a picture`)
    }
  })
})
