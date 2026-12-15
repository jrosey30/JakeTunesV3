// Cover Flow over the song list, the iTunes 8-10 way (src/common/cover-flow-list.ts).
// Jake, 2026-12-13: "yes do it the apple way". The covers on top follow the
// list below in its own order; moving one moves the other.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  listAlbumOrder, sameListAlbums, rowRuns, albumAtRow, scrollTopToShow, clampDivider, parseCoverFlowSplit,
  COVER_FLOW_SPLIT_DEFAULT, COVER_FLOW_SPLIT_MIN, COVER_FLOW_LIST_MIN,
} from '../../common/cover-flow-list.ts'

describe('listAlbumOrder: the covers in the order the list shows their songs', () => {
  test('albums come in the order their first song appears', () => {
    const idx = listAlbumOrder(['b', 'b', 'a', 'c', 'a', 'b'])
    assert.deepEqual(idx.order, ['b', 'a', 'c'])
    assert.deepEqual(idx.rowsOf, [[0, 1, 5], [2, 4], [3]])
    assert.deepEqual(Array.from(idx.albumOfRow), [0, 0, 1, 2, 1, 0])
  })
  test('re-sorting the list re-orders the covers', () => {
    assert.deepEqual(listAlbumOrder(['a', 'b', 'c']).order, ['a', 'b', 'c'])
    assert.deepEqual(listAlbumOrder(['c', 'b', 'a']).order, ['c', 'b', 'a'])
  })
  test('filtering drops the albums with no song left', () => {
    assert.deepEqual(listAlbumOrder(['c']).order, ['c'])
    assert.deepEqual(listAlbumOrder([]).order, [])
  })
  test('15,000 songs in 4,000 albums, quickly', () => {
    const keys = Array.from({ length: 15000 }, (_, i) => `album-${(i * 7919) % 4000}`)
    const t0 = performance.now()
    const idx = listAlbumOrder(keys)
    const ms = performance.now() - t0
    assert.equal(idx.order.length, 4000)
    assert.equal(idx.rowsOf.reduce((n, r) => n + r.length, 0), 15000)
    assert.ok(ms < 100, `${ms.toFixed(1)} ms`)
  })
})

describe('album ↔ rows', () => {
  const idx = listAlbumOrder(['b', 'b', 'a', 'c', 'a', 'b'])
  test('albumAtRow: the cover a row belongs to', () => {
    assert.equal(albumAtRow(idx, 0), 0)
    assert.equal(albumAtRow(idx, 4), 1)
    assert.equal(albumAtRow(idx, 3), 2)
    assert.equal(albumAtRow(idx, -1), -1)
    assert.equal(albumAtRow(idx, 6), -1)
    assert.equal(albumAtRow(idx, Number.NaN), -1)
  })
  test('rowRuns: an album sorted together is one run; scattered by the sort, several', () => {
    assert.deepEqual(rowRuns([3, 4, 5, 6]), [{ from: 3, to: 7 }])
    assert.deepEqual(rowRuns([0, 1, 5]), [{ from: 0, to: 2 }, { from: 5, to: 6 }])
    assert.deepEqual(rowRuns([]), [])
  })
})

describe('scrollTopToShow: the list follows the covers', () => {
  const view = { scrollTop: 0, viewHeight: 180, rowHeight: 18, bodyTop: 20, head: 20 }
  test('an album already in full view: the list stays put', () => {
    assert.equal(scrollTopToShow({ from: 2, to: 5 }, view), null)
  })
  test('below the view: its first song goes near the top, one song above it for context', () => {
    assert.equal(scrollTopToShow({ from: 40, to: 52 }, view), 20 + 39 * 18 - 20)
  })
  test('above the view: the same', () => {
    assert.equal(scrollTopToShow({ from: 10, to: 12 }, { ...view, scrollTop: 2000 }), 20 + 9 * 18 - 20)
  })
  test('cut off at the bottom: brought up', () => {
    // rows 8..10 end at 20 + 10*18 = 200 > 180
    assert.equal(scrollTopToShow({ from: 8, to: 10 }, view), 20 + 7 * 18 - 20)
  })
  test('the first album never scrolls above the top', () => {
    assert.equal(scrollTopToShow({ from: 0, to: 3 }, { ...view, scrollTop: 500 }), 0)
  })
})

describe('the divider between the covers and the list', () => {
  test('kept between the least the covers and the list need', () => {
    assert.equal(clampDivider(300, 800), 300)
    assert.equal(clampDivider(10, 800), COVER_FLOW_SPLIT_MIN)
    assert.equal(clampDivider(790, 800), 800 - COVER_FLOW_LIST_MIN)
  })
  test('a window too short for both: the covers keep their least', () => {
    assert.equal(clampDivider(300, 100), COVER_FLOW_SPLIT_MIN)
  })
  test('nonsense is the default', () => {
    assert.equal(clampDivider(Number.NaN, 800), COVER_FLOW_SPLIT_DEFAULT)
  })
  test('the saved height: a number in range, or nothing', () => {
    assert.equal(parseCoverFlowSplit(312), 312)
    assert.equal(parseCoverFlowSplit(312.6), 313)
    assert.equal(parseCoverFlowSplit('312'), null)
    assert.equal(parseCoverFlowSplit(-4), null)
    assert.equal(parseCoverFlowSplit(99999), null)
    assert.equal(parseCoverFlowSplit(undefined), null)
  })
})

describe('a library change that moves no song leaves both halves alone', () => {
  const view = readFileSync(new URL('../../renderer/views/CoverFlowView.tsx', import.meta.url), 'utf8')
  test('a play or a star is the same list; a new order, a new song or a moved song is not', () => {
    const a = listAlbumOrder(['a', 'a', 'b', 'c'])
    assert.ok(sameListAlbums(a, listAlbumOrder(['a', 'a', 'b', 'c'])))
    assert.ok(!sameListAlbums(a, listAlbumOrder(['b', 'a', 'a', 'c'])))
    assert.ok(!sameListAlbums(a, listAlbumOrder(['a', 'a', 'b', 'c', 'c'])))
    assert.ok(!sameListAlbums(a, listAlbumOrder(['a', 'b', 'a', 'c'])), 'same albums, another row')
    assert.ok(!sameListAlbums(a, listAlbumOrder(['a', 'a', 'b', 'd'])))
  })
  test('the view keeps the index it has, so nothing scrolls, jumps or cuts a drag short', () => {
    assert.match(view, /if \(!sameListAlbums\(kept\.current, grouped\.index\)\) kept\.current = grouped\.index\s+const index = kept\.current/)
  })
  test('the search box keeps its arrows, and Return on a button presses it', () => {
    assert.match(view, /overlayOpen\(\)\) return\s+if \(isTypingTarget\(e\.target as HTMLElement\)\) return/)
    assert.match(view, /e\.key === 'Enter' && !e\.defaultPrevented && !\(e\.target as HTMLElement\)\.closest\('button, a'\)/)
  })
})
