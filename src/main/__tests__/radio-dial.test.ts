// The receiver's dial (JakeTunes Radio on the desktop, 2026-12-13; Jake: "make
// it like a fucking radio"): where each station sits on the glass, which one
// the needle is on, the knob, and the arrow keys.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  dialPosition, dialNearest, dialStep, knobAngle, dialFromDrag, dialFromWheel, isOnStation,
  dialSnap, dialPlace, sevenSegment, radioTransport, songOnAir, dialRow, dialTicks, DIAL_EDGE, DIAL_CAPTURE, DIAL_LAST,
} from '../../common/radio-dial.ts'
import { radioLineup } from '../../common/jaketunes-radio.ts'

const served = [1, 3, 8, 12]

describe('the dial', () => {
  it('every station\'s place sits evenly across the glass, inside its edges', () => {
    assert.equal(DIAL_LAST, radioLineup([]).length, 'one place per station, the real ones too')
    assert.equal(dialPosition(1), DIAL_EDGE)
    assert.ok(Math.abs(dialPosition(DIAL_LAST) - (1 - DIAL_EDGE)) < 1e-9)
    const gap = dialPosition(2) - dialPosition(1)
    for (let c = 2; c <= DIAL_LAST; c++) assert.ok(Math.abs(dialPosition(c) - dialPosition(c - 1) - gap) < 1e-9)
  })

  it('the nearest station to the needle, and how far off it is (in places)', () => {
    const on = dialNearest(dialPosition(8))
    assert.equal(on.place, 8)
    assert.ok(on.off < 1e-9)
    const between = (dialPosition(3) + dialPosition(4)) / 2
    const n = dialNearest(between + 0.001)
    assert.equal(n.place, 4)
    assert.ok(n.off > 0.4 && n.off < 0.5)
    assert.equal(dialNearest(-1).place, 1, 'past the left end: 1')
    assert.equal(dialNearest(2).place, DIAL_LAST, 'past the right end: the last')
  })

  it('on a station only near it: between stations is quiet', () => {
    assert.equal(isOnStation(dialPosition(5)), true)
    assert.equal(isOnStation(dialPosition(5) + (dialPosition(6) - dialPosition(5)) * (DIAL_CAPTURE - 0.01)), true)
    assert.equal(isOnStation((dialPosition(5) + dialPosition(6)) / 2), false)
  })

  it('← and → go to the next station homemini serves, and stop at the ends', () => {
    assert.equal(dialStep(served, 3, 1), 8)
    assert.equal(dialStep(served, 8, -1), 3)
    assert.equal(dialStep(served, 12, 1), 12, 'no wrap past the right end')
    assert.equal(dialStep(served, 1, -1), 1)
    assert.equal(dialStep(served, 5, 1), 8, 'from between stations, the next one along')
    assert.equal(dialStep(served, 5, -1), 3)
    assert.equal(dialStep(served, null, 1), 1, 'nothing tuned: → the first')
    assert.equal(dialStep(served, null, -1), 12, 'nothing tuned: ← the last')
    assert.equal(dialStep([], 5, 1), null)
  })

  it('the knob turns three quarters of a turn across the dial', () => {
    assert.equal(knobAngle(0), -135)
    assert.equal(knobAngle(0.5), 0)
    assert.equal(knobAngle(1), 135)
    assert.equal(knobAngle(2), 135)
  })

  it('dragging the knob: up or right turns it up, held to the dial', () => {
    assert.ok(Math.abs(dialFromDrag(0.5, 100, 0, 400) - 0.75) < 1e-9)
    assert.ok(Math.abs(dialFromDrag(0.5, 0, -100, 400) - 0.75) < 1e-9, 'up is up')
    assert.equal(dialFromDrag(0.9, 1000, 0, 400), 1)
    assert.equal(dialFromDrag(0.1, -1000, 0, 400), 0)
  })

  it('a scroll wheel moves a notch per station, either way', () => {
    assert.equal(dialFromWheel(served, 3, 120), 8)
    assert.equal(dialFromWheel(served, 8, -120), 3)
    assert.equal(dialFromWheel(served, 8, 0), 8)
    assert.equal(dialFromWheel(served, null, 120), 1)
  })

  it('letting go of the knob snaps to the nearest station homemini serves', () => {
    assert.equal(dialSnap(served, dialPosition(8)), 8)
    assert.equal(dialSnap(served, dialPosition(6)), 8, '6 is not served: 8 is nearer than 3')
    assert.equal(dialSnap(served, dialPosition(5)), 3, 'from 5, 3 is two away and 8 three')
    assert.equal(dialSnap(served, 0), 1)
    assert.equal(dialSnap([], 0.5), null)
  })

  it('the place under the needle, between stations too', () => {
    assert.ok(Math.abs(dialPlace(dialPosition(7)) - 7) < 1e-9)
    assert.ok(Math.abs(dialPlace((dialPosition(7) + dialPosition(8)) / 2) - 7.5) < 1e-9)
  })
})

describe('the display\'s digits', () => {
  it('seven segments, the way a hi-fi lights them', () => {
    assert.equal(sevenSegment('8'), 'abcdefg')
    assert.equal(sevenSegment('1'), 'bc')
    assert.equal(sevenSegment('2'), 'abdeg')
    assert.equal(sevenSegment('0'), 'abcdef')
    assert.equal(sevenSegment('7'), 'abc')
    assert.equal(sevenSegment('-'), 'g')
    assert.equal(sevenSegment(' '), '')
  })
})

describe('the toolbar pill\'s buttons while the radio is on (Jake: "station should appear in the now playing pill")', () => {
  it('radio off: the buttons are the library\'s, as before', () => {
    assert.deepEqual(radioTransport(false, served, null, 'play-pause'), { to: 'library' })
    assert.deepEqual(radioTransport(false, served, null, 'next'), { to: 'library' })
  })
  it('play/pause is power; next / previous tune the next / previous station, never skip a song', () => {
    assert.deepEqual(radioTransport(true, served, 8, 'play-pause'), { to: 'off' })
    assert.deepEqual(radioTransport(true, served, 8, 'next'), { to: 'tune', place: 12 })
    assert.deepEqual(radioTransport(true, served, 8, 'previous'), { to: 'tune', place: 3 })
    assert.deepEqual(radioTransport(true, served, 12, 'next'), { to: 'tune', place: served[0] }, 'round to the first')
    assert.deepEqual(radioTransport(true, served, served[0], 'previous'), { to: 'tune', place: 12 }, 'and back to the last')
    assert.deepEqual(radioTransport(true, [8], 8, 'next'), { to: 'stay' }, 'only one station')
    assert.deepEqual(radioTransport(true, [], 8, 'next'), { to: 'stay' })
  })
})

// 2026-12-19, Jake on the thirteen-station dial: "this looks too merged together. neaten up".
it('neighbours on the dial never share a row, so a number has two places of room', () => {
  for (let p = 2; p <= DIAL_LAST; p++) assert.notEqual(dialRow(p), dialRow(p - 1))
  assert.equal(dialRow(1), 'above')
})

it('every station has its own long tick, at its own place, on its number\'s side', () => {
  const long = dialTicks().filter((t) => t.station !== null)
  assert.deepEqual(long.map((t) => t.station), Array.from({ length: DIAL_LAST }, (_, i) => i + 1))
  for (const t of long) {
    assert.ok(Math.abs(t.pos - dialPosition(t.station!)) < 1e-9)
    assert.equal(t.row, dialRow(t.station!))
  }
})

it('the short ticks are even, from the first station to the last', () => {
  const ticks = dialTicks()
  const gaps = ticks.slice(1).map((t, i) => t.pos - ticks[i].pos)
  for (const g of gaps) assert.ok(Math.abs(g - gaps[0]) < 1e-9)
  assert.ok(Math.abs(ticks[0].pos - dialPosition(1)) < 1e-9)
  assert.ok(Math.abs(ticks[ticks.length - 1].pos - dialPosition(DIAL_LAST)) < 1e-9)
})

describe('Star Current Song while the radio is on', () => {
  it('means the song on the air, never the paused one under it', () => {
    assert.equal(songOnAir({ stationId: 'plaid', status: 'on', track: { id: 0 } }, 7), 0)
    assert.equal(songOnAir({ stationId: 'plaid', status: 'tuning', track: { id: 3 } }, 7), null)
    assert.equal(songOnAir({ stationId: 'wfan', status: 'on', track: null }, 7), null)
    assert.equal(songOnAir({ stationId: null, status: 'off', track: null }, 7), 7)
    assert.equal(songOnAir({ stationId: null, status: 'off', track: null }, undefined), null)
  })
})
