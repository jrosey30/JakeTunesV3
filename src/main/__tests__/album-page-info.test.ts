/**
 * What the album page does with an answer that lands after it is up (Brief 275 review): it goes on
 * the page only where nothing on screen moves, and it is ALWAYS kept, so a short album whose
 * story arrived too late to show has it at the next open. Synthetic records only.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { albumAnswers, keptAlbumInfo, EMPTY_ALBUM_INFO, type AlbumPageInfo } from '../../renderer/albumPageInfo.ts'

let n = 0
const key = (): string => `tin roof summer|||the lanterns|||${n++}`
function pageOf(over: Partial<{ open: boolean; settled: boolean; belowScreen: boolean }> = {}) {
  const state = { open: true, settled: false, belowScreen: false, ...over }
  let shown: AlbumPageInfo | null = null
  const shows: AlbumPageInfo[] = []
  return {
    state, shows,
    page: {
      open: () => state.open, settled: () => state.settled, belowScreen: () => state.belowScreen,
      shown: () => shown, show: (i: AlbumPageInfo) => { shown = i; shows.push(i) },
    },
  }
}

describe('an answer that lands after the album page is up', () => {
  test('before the lower sections are built it goes on the page, and is kept', () => {
    const k = key()
    const p = pageOf()
    albumAnswers(k, p.page)({ blurb: 'Recorded in a week.' })
    assert.equal(p.shows.length, 1)
    assert.equal(p.shows[0].blurb, 'Recorded in a week.')
    assert.equal(keptAlbumInfo(k)?.blurb, 'Recorded in a week.')
  })
  test('a short album, settled, its place on screen: nothing moves now, and the next open has it', () => {
    const k = key()
    const p = pageOf({ settled: true, belowScreen: false })
    albumAnswers(k, p.page)({ blurb: 'Recorded in a week.', label: 'Paper Kite' })
    assert.equal(p.shows.length, 0, 'not shown on this visit')
    // the next open paints from the kept copy on its first frame
    assert.deepEqual(keptAlbumInfo(k), { ...EMPTY_ALBUM_INFO, blurb: 'Recorded in a week.', label: 'Paper Kite' })
  })
  test('settled, but its place is still under the window: it goes on the page', () => {
    const k = key()
    const p = pageOf({ settled: true, belowScreen: true })
    albumAnswers(k, p.page)({ label: 'Paper Kite' })
    assert.equal(p.shows.length, 1)
  })
  test('the page was closed before the answer came: kept all the same, never shown', () => {
    const k = key()
    const p = pageOf()
    const offer = albumAnswers(k, p.page)
    p.state.open = false
    offer({ blurb: 'Recorded in a week.' })
    assert.equal(p.shows.length, 0)
    assert.equal(keptAlbumInfo(k)?.blurb, 'Recorded in a week.')
  })
  test('answers add up: each is laid over what is kept, whichever visit asked', () => {
    const k = key()
    const first = pageOf()
    const offerFirst = albumAnswers(k, first.page)
    first.state.open = false                                  // left before anything came back
    const second = pageOf()
    const offerSecond = albumAnswers(k, second.page)
    offerSecond({ blurb: 'Recorded in a week.' })
    offerSecond({ label: 'Paper Kite' })
    offerFirst({ producer: 'M. Oduya' })                      // the first visit's slow answer lands last
    assert.deepEqual(keptAlbumInfo(k), { ...EMPTY_ALBUM_INFO, blurb: 'Recorded in a week.', label: 'Paper Kite', producer: 'M. Oduya' })
    assert.equal(second.shows.length, 2)
  })
  test('an answer that says what the page already shows changes nothing on it', () => {
    const k = key()
    const p = pageOf()
    const offer = albumAnswers(k, p.page)
    offer({ label: 'Paper Kite' })
    offer({ label: 'Paper Kite' })
    assert.equal(p.shows.length, 1)
  })
})

describe('the album page uses it', () => {
  const view = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'views', 'AlbumDetailView.tsx'), 'utf-8')
  test('every ask is offered through albumAnswers, with the page\'s own facts read at that moment', () => {
    assert.match(view, /const offer = albumAnswers\(albumKey, \{/)
    assert.match(view, /open: \(\) => live,/)
    assert.match(view, /settled: \(\) => settledRef\.current,/)
    assert.match(view, /shown: \(\) => shownRef\.current,/)
    assert.match(view, /show: setInfo,/)
    assert.match(view, /start\.getBoundingClientRect\(\)\.top >= sc\.getBoundingClientRect\(\)\.bottom/)
    assert.doesNotMatch(view, /keepAlbumInfo\(/, 'the page does not keep answers by its own hand any more')
    assert.equal((view.match(/offer\(\{/g) ?? []).length, 3, 'the personnel, the facts, the history')
  })
})
