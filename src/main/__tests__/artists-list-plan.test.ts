// The Artists list's rules (Brief 275, 2026-12-24): who gets a picture, how the names under the
// pictures are set, Heavy rotation, New in your library. Every artist and number here is made up.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  ownsARecord, letterParts, chartParts, rowBlocks, chartBlocks, indexColumns, chartColumns, heavyRotation, newArrivals, arrivedWhen,
  RECORD_MIN_SONGS, HEAVY_MAX, ARRIVALS_MAX,
} from '../../common/artists-list-plan.ts'

const songs = (...albums: Array<[string, number]>): Array<{ album: string }> =>
  albums.flatMap(([album, n]) => Array.from({ length: n }, () => ({ album })))

describe('who owns a record', () => {
  it('an album with four or more of the artist\'s songs is a record', () => {
    assert.equal(RECORD_MIN_SONGS, 4)
    assert.equal(ownsARecord(songs(['Tin Roof Summer', 4])), true)
    assert.equal(ownsARecord(songs(['Tin Roof Summer', 11], ['Kite Season', 2])), true)
  })
  it('three songs of one album, or a song each on many albums, is a song or two', () => {
    assert.equal(ownsARecord(songs(['Tin Roof Summer', 3])), false)
    assert.equal(ownsARecord(songs(['A', 1], ['B', 1], ['C', 1], ['D', 1], ['E', 1])), false)
    assert.equal(ownsARecord([]), false)
  })
  it('songs with no album never add up to a record', () => {
    assert.equal(ownsARecord([{ album: '' }, { album: '' }, { album: ' ' }, {}, { album: null }, { album: '' }]), false)
  })
  it('one album however its name is typed: case and outer spaces aside', () => {
    assert.equal(ownsARecord([{ album: 'Low Tide Radio' }, { album: 'low tide radio' }, { album: ' Low Tide Radio ' }, { album: 'LOW TIDE RADIO' }]), true)
  })
})

describe('a section: pictures, then names', () => {
  const items = ['Ada', 'Bo', 'Cy', 'Di', 'Ed'].map((name, i) => ({ name, owns: i % 2 === 0 }))
  it('owners are tiles, the rest are rows, each in the order they came', () => {
    const p = letterParts(items, (a) => a.owns)
    assert.deepEqual(p.tiles.map((a) => a.name), ['Ada', 'Cy', 'Ed'])
    assert.deepEqual(p.rows.map((a) => a.name), ['Bo', 'Di'])
  })
  it('nobody is dropped and nobody is in both', () => {
    const p = letterParts(items, (a) => a.owns)
    assert.equal(p.tiles.length + p.rows.length, items.length)
    assert.equal(new Set([...p.tiles, ...p.rows]).size, items.length)
  })
  it('the chart: the first three up front, everyone else ranked under them', () => {
    const p = chartParts(items)
    assert.deepEqual(p.tiles.map((a) => a.name), ['Ada', 'Bo', 'Cy'])
    assert.deepEqual(p.rows.map((a) => a.name), ['Di', 'Ed'])
    assert.deepEqual(chartParts(items.slice(0, 2)), { tiles: items.slice(0, 2), rows: [] })
  })
})

describe('names in columns that read down', () => {
  it('36 names in 4 columns: one block of 9 rows', () => {
    assert.deepEqual(rowBlocks(36, 4, 24), [{ from: 0, to: 36, rows: 9 }])
  })
  it('a block never runs taller than its limit: the next block carries on', () => {
    assert.deepEqual(rowBlocks(100, 4, 24), [{ from: 0, to: 96, rows: 24 }, { from: 96, to: 100, rows: 1 }])
    assert.deepEqual(rowBlocks(60, 3, 9), [{ from: 0, to: 27, rows: 9 }, { from: 27, to: 54, rows: 9 }, { from: 54, to: 60, rows: 2 }])
  })
  it('a short block is as tall as it needs: 5 names in 4 columns is 2 rows', () => {
    assert.deepEqual(rowBlocks(5, 4, 24), [{ from: 0, to: 5, rows: 2 }])
    assert.deepEqual(rowBlocks(1, 4, 24), [{ from: 0, to: 1, rows: 1 }])
  })
  it('nothing: no block', () => {
    assert.deepEqual(rowBlocks(0, 4, 24), [])
  })
  it('every name is in exactly one block, in order', () => {
    for (const [n, cols, max] of [[1, 1, 1], [97, 4, 24], [250, 3, 9], [31, 2, 7]] as const) {
      const blocks = rowBlocks(n, cols, max)
      let at = 0
      for (const b of blocks) {
        assert.equal(b.from, at)
        assert.ok(b.to > b.from && b.rows >= 1 && b.rows <= max && b.rows * cols >= b.to - b.from)
        at = b.to
      }
      assert.equal(at, n)
    }
  })
  it('the chart\'s rows are cut nine to a column whatever the width: a wider or narrower window only moves the columns', () => {
    assert.deepEqual(chartBlocks(20), [{ from: 0, to: 9, rows: 9 }, { from: 9, to: 18, rows: 9 }, { from: 18, to: 20, rows: 2 }])
    assert.deepEqual(chartBlocks(9), [{ from: 0, to: 9, rows: 9 }])
    assert.deepEqual(chartBlocks(0), [])
    // read across three columns it is the same order the page had: 4-12, 13-21, 22-30, then the next band
    const bands = chartBlocks(60)
    assert.deepEqual(bands.slice(0, 4).map((b) => b.from), [0, 9, 18, 27])
  })
  it('columns by the room there is', () => {
    assert.deepEqual([1200, 960, 959, 640, 639, 420, 419].map(indexColumns), [4, 4, 3, 3, 2, 2, 1])
    assert.deepEqual([1200, 940, 939, 600, 599].map(chartColumns), [3, 3, 2, 2, 1])
  })
})

describe('Heavy rotation', () => {
  const cards = new Map([['paper lanterns', { name: 'The Paper Lanterns' }], ['mirror lake', { name: 'Mirror Lake' }], ['odd hours', { name: 'Odd Hours' }]])
  const cardOf = (artist: string): { name: string } | undefined => cards.get(artist.toLowerCase().replace(/^the /, ''))
  it('up to six, most played first', () => {
    assert.equal(HEAVY_MAX, 6)
    const many = Array.from({ length: 9 }, (_, i) => ({ artist: `A${i}`, plays: 20 - i }))
    const got = heavyRotation(many, (artist) => ({ name: artist }))
    assert.deepEqual(got.map((x) => x.plays), [20, 19, 18, 17, 16, 15])
  })
  it('never the same artist twice: two spellings are one row with both plays', () => {
    const got = heavyRotation([{ artist: 'Mirror Lake', plays: 9 }, { artist: 'The Paper Lanterns', plays: 7 }, { artist: 'Paper Lanterns', plays: 5 }], cardOf)
    assert.deepEqual(got.map((x) => [x.card.name, x.plays]), [['The Paper Lanterns', 12], ['Mirror Lake', 9]])
  })
  it('an artist no longer in the library is left out, and the row goes to the next one', () => {
    const got = heavyRotation([{ artist: 'Gone Band', plays: 30 }, { artist: 'Odd Hours', plays: 4 }], cardOf)
    assert.deepEqual(got.map((x) => x.card.name), ['Odd Hours'])
  })
  it('no plays, no row', () => {
    assert.deepEqual(heavyRotation([{ artist: 'Odd Hours', plays: 0 }], cardOf), [])
    assert.deepEqual(heavyRotation([], cardOf), [])
  })
})

describe('New in your library', () => {
  const a = (name: string, added: string): { name: string; added: string } => ({ name, added })
  it('the six that arrived last, newest first; the same day keeps the list\'s order', () => {
    assert.equal(ARRIVALS_MAX, 6)
    const list = [a('Ada', '2026-12-01'), a('Bo', '2026-12-20'), a('Cy', ''), a('Di', '2026-12-20'), a('Ed', '2026-11-02'), a('Flo', '2026-12-24'), a('Gus', '2026-10-01'), a('Hal', '2026-12-10')]
    assert.deepEqual(newArrivals(list).map((x) => x.name), ['Flo', 'Bo', 'Di', 'Hal', 'Ada', 'Ed'])
  })
  it('an artist with no date is not an arrival', () => {
    assert.deepEqual(newArrivals([a('Cy', '')]), [])
  })
  it('when: today, yesterday, days this week, then the date; the year only when it is another year', () => {
    const today = '2026-12-24'
    assert.equal(arrivedWhen('2026-12-24', today), 'today')
    assert.equal(arrivedWhen('2026-12-23', today), 'yesterday')
    assert.equal(arrivedWhen('2026-12-21', today), '3 days ago')
    assert.equal(arrivedWhen('2026-12-18', today), '6 days ago')
    assert.equal(arrivedWhen('2026-12-17', today), 'Dec 17')
    assert.equal(arrivedWhen('2026-03-02', today), 'Mar 2')
    assert.equal(arrivedWhen('2025-12-30', today), 'Dec 30, 2025')
  })
  it('a date after today (a clock that was wrong) or no date says nothing made up', () => {
    assert.equal(arrivedWhen('2026-12-26', '2026-12-24'), 'Dec 26')
    assert.equal(arrivedWhen('', '2026-12-24'), '')
    assert.equal(arrivedWhen('not a date', '2026-12-24'), '')
  })
})
