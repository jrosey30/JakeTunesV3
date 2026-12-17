// JakeTunes Radio on the desktop (2026-12-13): which song is on homemini's
// clock, and where in it. Twin of JakeTunesMobile ios RadioSchedule.swift
// (RadioClock.position).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  radioPosition, clockOffsetMs, radioGainLinear, radioElementVolume, tailLevel,
  refetchDue, parseRadioStations, parseRadioStationDoc, presetsInOrder, fnv1a64,
  TUNE_IN_TAIL_MS, REFETCH_EVERY_MS,
  type RadioStationDoc, type RadioSlot,
} from '../../common/jaketunes-radio.ts'

const row = (id: number, duration = 200_000) => ({ id, title: `Song ${id}`, artist: `Artist ${id}`, album: `Album ${id}`, duration, path: `:iPod_Control:Music:F01:${id}.m4a` })

function doc(slots: RadioSlot[], extra: Partial<RadioStationDoc> = {}): RadioStationDoc {
  const ids = new Set<number>(slots.map((s) => s.id))
  for (const id of extra.crate?.ids ?? []) ids.add(id)
  return {
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow: 0,
    crate: { day: '2026-12-13', ids: [] },
    slots,
    tracks: [...ids].map((id) => row(id)),
    ...extra,
  }
}

const all = () => true

describe('JakeTunes Radio: what is on the clock', () => {
  const d = doc([
    { id: 1, start: 1_000, dur: 10_000, in: 500, tail: 2_000, gain: -3 },
    { id: 2, start: 11_000, dur: 8_000 },
    { id: 3, start: 19_000, dur: 9_000 },
    { id: 4, start: 28_000, dur: 9_000 },
  ])

  it('mid-song: the song on now, how far in, and where in its file', () => {
    const p = radioPosition(d, 0, 5_000, all)!
    assert.equal(p.trackId, 1)
    assert.equal(p.offsetMs, 4_000)
    assert.equal(p.fileOffsetMs, 4_500, 'the slot starts `in` ms into the file')
    assert.equal(p.msToNext, 6_000)
    assert.equal(p.tailMs, 2_000)
    assert.equal(p.gainDb, -3)
    assert.deepEqual(p.upcoming, [2, 3, 4])
    assert.equal(p.slot.start, 1_000)
  })

  it('a wrong device clock still lands on the right song (homemini minus device)', () => {
    const p = radioPosition(d, 1_000, 4_000, all)!
    assert.equal(p.trackId, 1)
    assert.equal(p.offsetMs, 4_000)
    assert.equal(clockOffsetMs(50_000, 49_000), 1_000)
  })

  it('under a second left, tuning in starts the next song from its top', () => {
    const p = radioPosition(d, 0, 11_000 - TUNE_IN_TAIL_MS + 1, all)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 0)
    assert.equal(p.fileOffsetMs, 0)
  })

  it('a song that cannot play is passed over, from the next one\'s top', () => {
    const p = radioPosition(d, 0, 5_000, (id) => id !== 1)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 0)
    assert.deepEqual(p.upcoming, [3, 4])
  })

  it('nothing to play is null', () => {
    assert.equal(radioPosition(doc([]), 0, 5_000, all), null)
    assert.equal(radioPosition(d, 0, 5_000, () => false), null)
  })

  it('past the end of the schedule: the crate in a fixed order, the same on every device', () => {
    const crate = [10, 11, 12, 13, 14]
    const late = doc([{ id: 1, start: 0, dur: 1_000 }], { crate: { day: '2026-12-13', ids: crate } })
    const a = radioPosition(late, 0, 5_000, all)!
    const b = radioPosition(late, 0, 5_000, all)!
    assert.deepEqual(a, b)
    // FNV-1a 64 of "random|2026-12-13" (Swift's RadioClock.fnv) mod 5 = 3.
    assert.equal(fnv1a64('random|2026-12-13'), 3249091916437757163n)
    assert.equal(a.trackId, 13, 'the loop starts at the crate index the station and day give')
    assert.equal(a.offsetMs, 4_000)
    assert.deepEqual(a.upcoming, [14, 10, 11])
  })
})

describe('JakeTunes Radio: level', () => {
  it('gain in dB, held to the phone\'s -12…+6', () => {
    assert.equal(radioGainLinear(0), 1)
    assert.ok(Math.abs(radioGainLinear(-6) - 0.501) < 0.001)
    assert.equal(radioGainLinear(-40), radioGainLinear(-12))
    assert.equal(radioGainLinear(20), radioGainLinear(6))
    assert.equal(radioGainLinear(Number.NaN), 1)
  })
  it('the element\'s volume: Jake\'s volume times the gain, never over 1', () => {
    assert.equal(radioElementVolume(0.5, 0), 0.5)
    assert.ok(Math.abs(radioElementVolume(1, -6) - 0.501) < 0.001)
    assert.equal(radioElementVolume(1, 6), 1, 'an element cannot go over 1')
    assert.ok(Math.abs(radioElementVolume(0.4, 6) - 0.798) < 0.001)
    assert.equal(radioElementVolume(0.8, 0, 0.5), 0.4, 'a tail fading out')
    assert.equal(radioElementVolume(0, 6), 0)
  })
  it('a tail goes down in a straight line to nothing', () => {
    assert.equal(tailLevel(0, 2_000), 1)
    assert.equal(tailLevel(1_000, 2_000), 0.5)
    assert.equal(tailLevel(2_000, 2_000), 0)
    assert.equal(tailLevel(5_000, 2_000), 0)
    assert.equal(tailLevel(10, 0), 0)
  })
})

describe('JakeTunes Radio: asking homemini again', () => {
  const d = doc([{ id: 1, start: 0, dur: 10 * 3_600_000 }])
  it('every half hour, and whenever the plan has under two hours left', () => {
    assert.equal(refetchDue(d, 1_000, 0, 1_000), false)
    assert.equal(refetchDue(d, 1_000, 0, REFETCH_EVERY_MS), true)
    assert.equal(refetchDue(d, 8.5 * 3_600_000, 8.5 * 3_600_000, 8.5 * 3_600_000), true)
  })
})

describe('JakeTunes Radio: reading homemini\'s answers', () => {
  it('stations: only well-formed ones, by channel', () => {
    const s = parseRadioStations({ stations: [{ id: 'random', channel: 12, name: 'Random Radio' }, { id: 'top100', channel: 1, name: 'Top 100' }, { id: 7 }] })
    assert.deepEqual(s, [{ id: 'random', channel: 12, name: 'Random Radio' }, { id: 'top100', channel: 1, name: 'Top 100' }])
    assert.deepEqual(presetsInOrder(s!).map((x) => x.id), ['top100', 'random'])
    assert.equal(parseRadioStations('<html>'), null)
    // A station's logo, when homemini has one: an address the window can load.
    const withLogo = parseRadioStations({ stations: [
      { id: 'punk', channel: 8, name: 'Punk', logo: 'https://homemini.example/logos/punk.png' },
      { id: 'y2k', channel: 6, name: 'Y2K', logo: 'javascript:alert(1)' },
      { id: 'ax', channel: 5, name: 'AX Radio', logo: 7 },
    ] })!
    assert.equal(withLogo[0].logo, 'https://homemini.example/logos/punk.png')
    assert.equal('logo' in withLogo[1], false, 'only http(s) or an image data: address')
    assert.equal('logo' in withLogo[2], false)
    assert.equal(parseRadioStations({}), null)
  })
  it('a station: slots with their marks, rows by number id', () => {
    const body = {
      station: { id: 'random', channel: 12, name: 'Random Radio' },
      serverNow: 123,
      crate: { day: '2026-12-13', ids: [1, 2] },
      slots: [{ id: 1, start: 0, dur: 1_000, in: 20, tail: 300, gain: -2.5 }, { id: 2, start: 1_000, dur: 2_000 }, { id: 'x' }],
      tracks: [{ ...row(1), id: '1' }, row(2)],
    }
    const d = parseRadioStationDoc(body)!
    assert.equal(d.serverNow, 123)
    assert.deepEqual(d.slots, [{ id: 1, start: 0, dur: 1_000, in: 20, tail: 300, gain: -2.5 }, { id: 2, start: 1_000, dur: 2_000 }])
    assert.deepEqual(d.tracks.map((t) => t.id), [1, 2])
    assert.equal(parseRadioStationDoc({ ...body, serverNow: 'soon' }), null)
    assert.equal(parseRadioStationDoc({ ...body, station: null }), null)
    assert.equal(parseRadioStationDoc(null), null)
  })
})
