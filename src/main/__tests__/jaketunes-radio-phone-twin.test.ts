// JakeTunes Radio: the desktop and the iPhone play the same song at the same
// place (Jake, 2026-12-13: "make sure jaketunes radio is aligned and synced
// with the one on mobile"). Every case here is the phone's own, with its
// numbers and its expected answers:
//   - RadioClockTests.swift (which song is on, where in it, its marks)
//   - JTRadioEngineTests.swift JTRadioTransitionTests (a song missing at a
//     change, a file that ends early, a deck that falls behind), on
//     feat/home-radio, the build on Jake's phone
//   - RadioScreen.swift lineup / presets (the stations, in order)
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  radioPosition, radioNextOnAir, radioFollow, radioLineup, radioDigits, parseRadioStationDoc,
  MAX_LEAD_MS, FOLLOW_SLACK_MS, RADIO_LINEUP,
  type RadioStationDoc, type RadioSlot,
} from '../../common/jaketunes-radio.ts'

const track = (id: number, ms: number) => ({ id, title: `Song ${id}`, artist: 'Artist', album: 'Album', duration: ms, path: `/tmp/${id}.m4a` })
const all = () => true

/** RadioClockTests.doc(): A 0–180 s, B 180–400 s, C 400–600 s; the crate holds A, B, C and D. */
function phoneDoc(): RadioStationDoc {
  return {
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow: 0,
    crate: { day: '2026-12-12', ids: [1, 2, 3, 4] },
    slots: [{ id: 1, start: 0, dur: 180_000 }, { id: 2, start: 180_000, dur: 220_000 }, { id: 3, start: 400_000, dur: 200_000 }],
    tracks: [track(1, 180_000), track(2, 220_000), track(3, 200_000), track(4, 150_000)],
  }
}

/** RadioClockTests.markedDoc(): A fades (in 400, tail 4 s, -6 dB); B is cold (in 1.2 s, +2.5 dB); C unmeasured. */
function markedDoc(): RadioStationDoc {
  return {
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow: 0,
    crate: { day: '2026-12-12', ids: [1, 2, 3] },
    slots: [
      { id: 1, start: 0, dur: 180_000, in: 400, tail: 4_000, gain: -6 },
      { id: 2, start: 180_000, dur: 220_000, in: 1_200, gain: 2.5 },
      { id: 3, start: 400_000, dur: 200_000 },
    ],
    tracks: [track(1, 185_000), track(2, 222_000), track(3, 200_000)],
  }
}

describe('phone twin: RadioClockTests', () => {
  it('testPositionInsideSlot', () => {
    const p = radioPosition(phoneDoc(), 0, 200_000, all)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 20_000)
    assert.equal(p.upcoming[0], 3)
  })

  it('testPositionUsesServerClockOffset (the device clock five minutes behind)', () => {
    const p = radioPosition(phoneDoc(), 300_000, 200_000 - 300_000, all)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 20_000)
  })

  it('testTuneInsideFinalSecondStartsNextSlot', () => {
    const p = radioPosition(phoneDoc(), 0, 179_400, all)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 0)
  })

  it('testPastScheduleEndFallsBackToCrateLoop', () => {
    const a = radioPosition(phoneDoc(), 0, 700_000, all)!
    const b = radioPosition(phoneDoc(), 0, 700_000, all)!
    assert.ok(a)
    assert.deepEqual(a, b)
    assert.ok([1, 2, 3, 4].includes(a.trackId))
    assert.notEqual(a.trackId, 3, 'the song that just ended doesn\'t open the loop')
    const len = phoneDoc().tracks.find((t) => t.id === a.trackId)!.duration
    assert.ok(a.offsetMs >= 0 && a.offsetMs < len)
  })

  it('testPastScheduleEndKeepsPlayingForHours', () => {
    for (let hour = 1; hour <= 30; hour++) {
      assert.ok(radioPosition(phoneDoc(), 0, hour * 3_600_000, all), `silent ${hour} h after the schedule ended`)
    }
  })

  it('testUnplayableSlotIsPassedOver', () => {
    const p = radioPosition(phoneDoc(), 0, 200_000, (id) => id !== 2)!
    assert.equal(p.trackId, 3)
    assert.equal(p.offsetMs, 0)
  })

  it('testNothingPlayableReturnsNil', () => {
    assert.equal(radioPosition(phoneDoc(), 0, 200_000, () => false), null)
  })

  it('testDocDecodesTheRouteShape', () => {
    const d = parseRadioStationDoc(JSON.parse('{"station":{"id":"random","channel":12,"name":"Random Radio"},"serverNow":5,"crate":{"day":"2026-12-12","ids":[1]},"slots":[{"id":1,"start":0,"dur":180000}],"tracks":[]}'))!
    assert.equal(d.slots[0].dur, 180_000)
    assert.equal(d.station.channel, 12)
  })

  it('testASlotWithoutMarksDecodesAsPlain', () => {
    const d = parseRadioStationDoc({
      station: { id: 'random', channel: 12, name: 'Random Radio' }, serverNow: 0, crate: { day: '', ids: [] }, tracks: [],
      slots: JSON.parse('[{"id":1,"start":0,"dur":180000},{"id":2,"start":180000,"dur":220000,"in":1200,"tail":3000,"gain":-4.5}]'),
    })!
    assert.equal(d.slots[0].in, undefined); assert.equal(d.slots[0].tail, undefined); assert.equal(d.slots[0].gain, undefined)
    assert.equal(d.slots[1].in, 1_200); assert.equal(d.slots[1].tail, 3_000); assert.equal(d.slots[1].gain, -4.5)
  })

  it('testTheFileIsReadFromWhereTheSoundStarts', () => {
    const p = radioPosition(markedDoc(), 0, 190_000, all)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 10_000)
    assert.equal(p.fileOffsetMs, 11_200)
    assert.equal(p.gainDb, 2.5)
    assert.equal(p.msToNext, 210_000)
    assert.equal(p.tailMs, 0)
  })

  it('testAFadingSongSaysHowLongItSoundsUnderTheNext', () => {
    const p = radioPosition(markedDoc(), 0, 100_000, all)!
    assert.equal(p.trackId, 1)
    assert.equal(p.fileOffsetMs, 100_400)
    assert.equal(p.tailMs, 4_000)
    assert.equal(p.gainDb, -6)
    assert.equal(p.msToNext, 80_000)
  })

  it('testTheNextSongsMarksComeWithIt', () => {
    const p = radioPosition(markedDoc(), 0, 100_000, all)!
    assert.deepEqual(p.upcomingSlots.map((s) => s.id), p.upcoming)
    assert.equal(p.upcomingSlots[0].in, 1_200)
    assert.equal(p.upcomingSlots[0].gain, 2.5)
  })

  it('testTuningInDuringATailStartsTheNewSongOnly', () => {
    const p = radioPosition(markedDoc(), 0, 181_500, all)!
    assert.equal(p.trackId, 2)
    assert.equal(p.offsetMs, 1_500)
    assert.equal(p.fileOffsetMs, 2_700)
  })

  it('testAnUnmeasuredSlotPlaysFromZeroAtItsOwnLevel', () => {
    const p = radioPosition(markedDoc(), 0, 450_000, all)!
    assert.equal(p.trackId, 3)
    assert.equal(p.fileOffsetMs, 50_000)
    assert.equal(p.gainDb, 0)
    assert.equal(p.tailMs, 0)
  })
})

/** JTRadioTransitionTests.adopt: slots back to back from 0 (the phone's `firstStartsIn: 0`). */
function backToBack(durs: Array<[number, number?]>): RadioStationDoc {
  let at = 0
  const slots: RadioSlot[] = durs.map(([dur, inMs], i) => {
    const s: RadioSlot = { id: i + 1, start: at, dur }
    if (inMs !== undefined) s.in = inMs
    at += dur
    return s
  })
  return {
    station: { id: 'random', channel: 12, name: 'Random Radio' },
    serverNow: 0,
    crate: { day: '2026-12-12', ids: slots.map((s) => s.id) },
    slots,
    tracks: slots.map((s) => track(s.id, 4_000)),
  }
}

describe('phone twin: JTRadioTransitionTests (feat/home-radio), the song changes', () => {
  it('testTheNextSongStartsOnTheClockWhateverTheFileLength: at 1.5 s, the next from its top', () => {
    const d = backToBack([[1_500], [3_000], [3_000]])
    const c = radioNextOnAir(d, d.slots[0], 1_500, 0, false, all)!
    assert.equal(c.slot.id, 2)
    assert.equal(c.leadMs, 0)
    assert.equal(c.fileStartMs, 0)
  })

  it('testANextSongStartsAtItsIn: read from 0.8 s into its file', () => {
    const d = backToBack([[1_500], [2_500, 800], [3_000]])
    assert.equal(radioNextOnAir(d, d.slots[0], 1_500, 0, false, all)!.fileStartMs, 800)
  })

  it('testASongMissingAtAChangeIsPassedOverAndTheNextKeepsItsOwnLength: D at 1.5 + 2.5 s, not 1.5 + 2 + 2.5', () => {
    const d = backToBack([[1_500], [2_000], [2_500], [3_000]])
    const here = (id: number) => id !== 2
    const c = radioNextOnAir(d, d.slots[0], 1_500, 0, false, here)!
    assert.equal(c.slot.id, 3, 'C goes on when A ends')
    assert.equal(c.fileStartMs, 0)
    // C's change comes when the air reaches C's end; the air runs `leadMs` ahead of the clock.
    const dAtClock = c.slot.start + c.slot.dur - c.leadMs
    assert.equal(dAtClock, 4_000)
    const after = radioNextOnAir(d, c.slot, c.slot.start + c.slot.dur, c.leadMs, false, here)!
    assert.equal(after.slot.id, 4)
    assert.equal(after.leadMs, 2_000)
  })

  it('testAFileThatEndsEarlyMovesTheNextChangeUpWithIt: B at 1.0 s, C at 3.0 s', () => {
    const d = backToBack([[1_500], [2_000], [3_000]])
    const b = radioNextOnAir(d, d.slots[0], 1_000, 0, true, all)!
    assert.equal(b.slot.id, 2)
    assert.equal(b.fileStartMs, 0, 'B from its start')
    assert.equal(b.slot.start + b.slot.dur - b.leadMs, 3_000)
  })

  it('testADeckThatFallsBehindStillPlaysItsSongToTheEnd: paused 0.8 s, B waits for A (2.3 s), B from its start', () => {
    const d = backToBack([[1_500], [3_000], [3_000]])
    // At 1.0 s on the clock the deck has only played 0.2 s of A.
    const lead = radioFollow(0, 1_000, 200)
    assert.equal(lead, -800)
    const aEndsAtClock = d.slots[0].start + d.slots[0].dur - lead
    assert.equal(aEndsAtClock, 2_300, 'A played to its slot\'s end, not cut where the clock said')
    const b = radioNextOnAir(d, d.slots[0], 1_500, lead, false, all)!
    assert.equal(b.slot.id, 2)
    assert.equal(b.fileStartMs, 0, 'B from its start')
  })

  it('the air follows a deck behind it, never one ahead, and never for under 80 ms', () => {
    assert.equal(radioFollow(0, 1_000, 1_000 - FOLLOW_SLACK_MS), 0)
    assert.equal(radioFollow(0, 1_000, 1_000 - FOLLOW_SLACK_MS - 1), -(FOLLOW_SLACK_MS + 1))
    assert.equal(radioFollow(-300, 1_000, 1_400), -300, 'a deck ahead is the drift check\'s')
    assert.equal(radioFollow(500, 1_000, 900), 400)
    assert.equal(radioFollow(0, 1_000, Number.NaN), 0)
  })

  it('a change that lands far past its song, or over an hour off the clock, goes back to the clock', () => {
    const d = backToBack([[1_500], [2_000], [3_000]])
    assert.equal(radioNextOnAir(d, d.slots[0], 3_600, 0, false, all), null, 'past B\'s end already: rejoin')
    assert.equal(radioNextOnAir(d, d.slots[0], 1_500, -MAX_LEAD_MS - 1, false, all), null, 'over an hour behind')
    const far = backToBack([[1_500], [2_000]])
    far.slots[1].start = 1_500 + MAX_LEAD_MS + 1
    assert.equal(radioNextOnAir(far, far.slots[0], 1_500, 0, false, all), null, 'over an hour ahead')
    assert.equal(radioNextOnAir(d, d.slots[0], 1_500, 0, false, () => false), null, 'nothing to play')
  })
})

describe('phone twin: RadioScreen.lineup / presets', () => {
  it('the thirteen stations, in the phone\'s order', () => {
    assert.deepEqual(RADIO_LINEUP.map((s) => `${s.channel} ${s.id} ${s.name}`), [
      '1 top100 Top 100', '2 plaid Plaid Radio', '3 classic-rock Classic Rock', '4 deep-cuts Deep Cuts',
      '5 ax AX Radio', '6 y2k Y2K', '7 indie-sleaze Indie Sleaze', '8 punk Punk',
      '9 twelve-inch 12" Radio', '10 one-hit-wonder One Hit Wonder', '11 rocksurgence Rocksurgence', '12 random Random Radio',
      '13 justification Justification',
    ])
  })

  it('a station homemini serves takes its id and name by channel; the rest are there, not served', () => {
    const p = radioLineup([{ id: 'random-2', channel: 12, name: 'Random' }, { id: 'punk', channel: 8, name: 'Punk' }])
    const by = (ch: number) => p.find((x) => x.channel === ch)
    assert.equal(p.length, 17, 'thirteen of JakeTunes\'s and the four real ones')
    assert.deepEqual(by(12), { channel: 12, id: 'random-2', place: 12, number: '107.8', band: 'FM', name: 'Random', served: true })
    assert.deepEqual(by(8), { channel: 8, id: 'punk', place: 3, number: '89.8', band: 'FM', name: 'Punk', served: true })
    assert.deepEqual(by(1), { channel: 1, id: 'top100', place: 7, number: '100.0', band: 'FM', name: 'Top 100', served: false })
    assert.equal(p.filter((x) => x.served && !x.live).length, 2)
    const logo = radioLineup([{ id: 'punk', channel: 8, name: 'Punk', logo: 'https://x.example/punk.png' }])
    assert.equal(logo.find((x) => x.id === 'punk')?.logo, 'https://x.example/punk.png', 'a logo, when homemini has one, rides along')
  })

  it('along the dial, low to high, by the number on each sticker; the real stations among them, AM last', () => {
    assert.deepEqual(radioLineup([]).map((p) => `${p.place} ${p.number} ${p.band} ${p.id}`), [
      '1 88.0 FM live-mets', '2 88.2 FM deep-cuts', '3 89.8 FM punk', '4 91.2 FM plaid', '5 95.4 FM indie-sleaze', '6 98.7 FM live-wepn',
      '7 100.0 FM top100', '8 101.9 FM live-wfan', '9 102.4 FM y2k', '10 103.8 FM classic-rock', '11 106.0 FM twelve-inch', '12 107.8 FM random',
      '13 111.1 FM one-hit-wonder', '14 112.4 FM justification', '15 137.5 FM ax', '16 330.9 FM rocksurgence', '17 1010 AM live-wins',
    ])
  })

  it('a name is not shown beside its own number', () => {
    assert.equal(radioLineup([{ id: 'ax', channel: 5, name: 'WAXB 137.5 FM' }]).find((p) => p.channel === 5)?.name, 'WAXB')
  })

  it('the display\'s digits: four cells, the point with the digit before it, or -- with nothing tuned', () => {
    assert.deepEqual(radioDigits('107.8'), ['1', '0', '7.', '8'])
    assert.deepEqual(radioDigits('88.2'), [' ', '8', '8.', '2'])
    assert.deepEqual(radioDigits('1111'), ['1', '1', '1', '1'])
    assert.deepEqual(radioDigits(null), [' ', ' ', '-', '-'])
  })
})
