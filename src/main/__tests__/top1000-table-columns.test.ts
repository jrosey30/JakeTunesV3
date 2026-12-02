// The Top 1000's '#' column. 2026-11-25 it went narrow (a mark beside a right-aligned rank);
// 2026-12-02 Jake: "we had it a week ago looked the best", so it is the 11-24 look again: the
// rank, then the weekly movement after it (green ▲3, red ▼12, blue NEW), left-aligned. Kept
// from 11-25: the speaker on the playing row in the rank's place, no speaker column.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { top1000Movement, TOP_1000_RANK_COLUMN_WIDTH } from '../../common/rank-movement.ts'
import { scrollbarWidth, withoutPlayingColumn } from '../../renderer/utils/songTableRules.ts'

const R = join(import.meta.dirname, '..', '..', 'renderer')
const read = (...p: string[]): string => readFileSync(join(R, ...p), 'utf8')

describe('the Top 1000 # column is the 11-24 look', () => {
  test('84 px: "1000 ▼999" fits', () => {
    assert.equal(TOP_1000_RANK_COLUMN_WIDTH, 84)
    assert.match(read('views', 'SmartPlaylistView.tsx'), /width: TOP_1000_RANK_COLUMN_WIDTH,/)
  })
  test('the rank first, then the movement, from homemini', () => {
    const v = read('views', 'SmartPlaylistView.tsx')
    assert.match(v, /const mv = top1000Movement\(rank, top1000Moves\.movement\?\.\[String\(track\.id\)\], top1000Moves\.comparedTo\)/)
    assert.match(v, /<span className="rank-num">\{rank\}<\/span>\s*\{mv && <span className=\{mv\.arrowClass\}[^>]*>\{mv\.arrow\}<\/span>\}/)
    assert.doesNotMatch(v, /compactMovement|rank-mark/)
  })
  test('the movement reads ▲3, ▼12, NEW, or nothing', () => {
    const at = '2026-11-27'
    assert.equal(top1000Movement(3, { lastWeekRank: 6 }, at)?.arrow, '▲3')
    assert.equal(top1000Movement(14, { lastWeekRank: 2 }, at)?.arrow, '▼12')
    assert.equal(top1000Movement(40, { lastWeekRank: null, isNew: true }, at)?.arrow, 'NEW')
    assert.equal(top1000Movement(5, { lastWeekRank: 5 }, at), null)
    assert.equal(top1000Movement(5, { lastWeekRank: 9 }, null), null)
  })
  test('the playing row shows the speaker in the rank\'s place, named for screen readers', () => {
    const v = read('views', 'SmartPlaylistView.tsx')
    assert.match(v, /className="rank-playing" role="img" aria-label=\{`Now playing, number \$\{rank\}`\}[^>]*><SpeakerPlayingIcon \/><\/span>/)
    assert.match(read('styles', 'songs.css'), /\.rank-playing \{[^}]*justify-content: flex-start;/)
  })
})

describe('no empty speaker column', () => {
  test('a lead that shows the speaker drops the table\'s own speaker column', () => {
    const vis = [{ key: 'playing' }, { key: 'title' }, { key: 'time' }]
    assert.deepEqual(withoutPlayingColumn(vis, [24, 240, 50], true), { visible: [{ key: 'title' }, { key: 'time' }], widths: [240, 50] })
    assert.deepEqual(withoutPlayingColumn(vis, [24, 240, 50], false), { visible: vis, widths: [24, 240, 50] })
    assert.match(read('views', 'SmartPlaylistView.tsx'), /showsPlaying: true,/)
    assert.match(read('components', 'SongTable.tsx'), /withoutPlayingColumn\(columns\.visible, columns\.widths, !!lead\?\.showsPlaying\)/)
  })
})

// 2026-12-02, Jake's photo from workmini: "the column headers are off and drifting over their
// respective columns". With a visible (mouse) scrollbar this Electron counts the scrollbar in
// 100cqw, so the pinned bar was 15 px wider than the rows and the header stretched with it.
describe('the pinned bar never makes the header wider than the rows', () => {
  test('the bar is 100cqw less the measured scrollbar', () => {
    const css = read('styles', 'ipod-ad.css')
    assert.match(css, /\.songs-pin > :not\(\.songs-header\) \{[^}]*width: calc\(100cqw - var\(--songs-sb, 0px\)\);/)
    const t = read('components', 'SongTable.tsx')
    assert.match(t, /el\.style\.setProperty\('--songs-sb', `\$\{scrollbarWidth\(el\.offsetWidth, el\.clientWidth, el\.clientLeft\)\}px`\)/)
  })
  test('scrollbarWidth: the box less the inner width and both borders, never negative', () => {
    assert.equal(scrollbarWidth(1000, 985, 0), 15)
    assert.equal(scrollbarWidth(1000, 1000, 0), 0)
    assert.equal(scrollbarWidth(1002, 985, 1), 15)
    assert.equal(scrollbarWidth(1000, 1001, 0), 0)
  })
})
