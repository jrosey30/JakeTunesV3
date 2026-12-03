/**
 * Which artist cards the Artists page draws first, and the order the rest follow
 * (renderer/artistsLazy.ts, Project Fluidity Step 4b). The page draws real cards around where it
 * lands and stand-ins elsewhere; these are the rules that decide which.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  allLive, anchorId, isAllLive, nextFill, noneLive, parseAnchorId, rangesLive, totalCards, windowAround, withLive,
  FILL_BATCH, WINDOW_AFTER, WINDOW_BEFORE, type SectionShape,
} from '../../renderer/artistsLazy.ts'

const shapes = (...counts: number[]): SectionShape[] => counts.map((count, i) => ({ key: `S${i}`, count }))
const liveCount = (live: Uint8Array[]): number => live.reduce((n, l) => n + l.reduce((m, v) => m + v, 0), 0)

describe('the window around where the page lands', () => {
  test('a screen of cards before the landing card and two after, across section boundaries', () => {
    const sh = shapes(60, 40, 200)
    const w = windowAround(sh, { sec: 1, index: 10 })
    const live = withLive(noneLive(sh), w)
    assert.equal(liveCount(live), WINDOW_BEFORE + WINDOW_AFTER)
    // backwards: S1[0..10), then the last 38 of S0
    assert.equal(live[0][21], 0)
    assert.equal(live[0][22], 1)
    assert.equal(live[1][10], 1, 'the landing card is drawn')
    // forwards: S1[10..40) and S2[0..90)
    assert.equal(live[2][89], 1)
    assert.equal(live[2][90], 0)
  })

  test('near the top of the page it takes what there is above', () => {
    const sh = shapes(30, 40)
    // all 40 above (S1's first 10, all of S0) and all 30 from the card to the end
    assert.equal(liveCount(withLive(noneLive(sh), windowAround(sh, { sec: 1, index: 10 }))), 10 + 30 + 30)
  })

  test('at the very top, and at the very end, it never runs past the page', () => {
    const sh = shapes(10, 10)
    assert.equal(liveCount(withLive(noneLive(sh), windowAround(sh, { sec: 0, index: 0 }))), 20)
    assert.equal(liveCount(withLive(noneLive(sh), windowAround(sh, { sec: 1, index: 9 }))), 20)
    assert.deepEqual(windowAround([], { sec: 0, index: 0 }), [])
  })

  test('a place out of range is clamped (a section that shrank since)', () => {
    const sh = shapes(5)
    const w = windowAround(sh, { sec: 3, index: 99 })
    assert.equal(liveCount(withLive(noneLive(sh), w)), 5)
  })
})

describe('the rest, nearest first', () => {
  test('a batch is the stand-ins nearest the view, both ways, at most FILL_BATCH', () => {
    const sh = shapes(500)
    const live = withLive(noneLive(sh), [{ sec: 0, from: 200, to: 300 }])
    const r = nextFill(sh, live, { sec: 0, index: 250 })
    const filled = withLive(live, r)
    assert.equal(liveCount(filled) - liveCount(live), FILL_BATCH)
    assert.equal(filled[0][199], 1, 'just above the drawn cards')
    assert.equal(filled[0][300], 1, 'just below them')
    assert.equal(filled[0][100], 0, 'far ones wait')
  })

  test('repeated batches draw every card, and then there is nothing left to do', () => {
    const sh = shapes(130, 7, 0, 260)
    let live = withLive(noneLive(sh), windowAround(sh, { sec: 3, index: 100 }))
    let rounds = 0
    while (!isAllLive(live)) {
      const r = nextFill(sh, live, { sec: 3, index: 100 })
      assert.ok(r.length > 0)
      live = withLive(live, r)
      assert.ok(++rounds < 100)
    }
    assert.deepEqual(nextFill(sh, live, { sec: 0, index: 0 }), [])
    assert.equal(liveCount(live), totalCards(sh))
  })

  test('ranges are merged runs inside one section', () => {
    const sh = shapes(3, 3)
    const r = nextFill(sh, noneLive(sh), { sec: 0, index: 2 }, 6)
    assert.deepEqual(r, [{ sec: 0, from: 0, to: 3 }, { sec: 1, from: 0, to: 3 }])
  })
})

describe('liveness', () => {
  test('withLive copies only what it changes and never writes past a section', () => {
    const sh = shapes(4, 4)
    const a = noneLive(sh)
    const b = withLive(a, [{ sec: 1, from: 2, to: 99 }])
    assert.notEqual(a[1], b[1])
    assert.equal(a[0], b[0], 'an untouched section keeps its array (so it is not drawn again)')
    assert.deepEqual([...b[1]], [0, 0, 1, 1])
    assert.equal(rangesLive(b, [{ sec: 1, from: 2, to: 4 }]), true)
    assert.equal(rangesLive(b, [{ sec: 1, from: 1, to: 4 }]), false)
  })
  test('all drawn', () => {
    const sh = shapes(2, 3)
    assert.equal(isAllLive(allLive(sh)), true)
    assert.equal(isAllLive(noneLive(sh)), false)
  })
})

describe('the remembered place', () => {
  test('an anchor id carries the sort, the section and the artist, whatever they contain', () => {
    const id = anchorId('az', 'A', 'AC/DC "live", [1979]')
    assert.deepEqual(parseAnchorId(id), { sort: 'az', section: 'A', artist: 'AC/DC "live", [1979]' })
    assert.equal(parseAnchorId('not json'), null)
    assert.equal(parseAnchorId('["a",1,"b"]'), null)
  })
})

import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

describe('the Artists page and the keyboard (Project Fluidity Step 5)', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const view = readFileSync(join(here, '..', '..', 'renderer', 'views', 'ArtistsView.tsx'), 'utf-8')
  const hook = readFileSync(join(here, '..', '..', 'renderer', 'hooks', 'useScrollPersistence.ts'), 'utf-8')
  test('End and Home follow the page\'s end; ⌘↑ / ⌘↓ are the volume and never scroll it', () => {
    assert.match(view, /const toEnd = e\.key === 'End' && plain/)
    assert.match(view, /const toTop = e\.key === 'Home' && plain/)
    assert.doesNotMatch(view, /ArrowDown' && e\.metaKey|ArrowUp' && e\.metaKey/)
  })
  test('keys are watched through the one keyboard (keyboard.ts), never by a window listener', () => {
    assert.match(view, /addKeyLayer\('artists-end-home'/)
    assert.match(view, /addKeyLayer\('artists-pin'/)
    assert.match(hook, /addKeyLayer\(`scroll-restore:\$\{key\}`/)
    for (const src of [view, hook]) assert.doesNotMatch(src, /'keydown'/)
  })
})
