/**
 * Recently Played shows what Jake listened to, finished or not (Brief 283). The phone's rule, for
 * the time only: nothing here may become a play.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HEARD_KEPT, heardAfter, lookForHeard, NO_WATCH, parseHeard, withHeard, type HeardWatch } from '../../common/recently-heard.ts'
import { NO_PLAYS_ELSEWHERE, withHeardHere } from '../../common/plays-elsewhere.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf-8')

/** Plays `id` from `from` to `to`, four looks a second; how many times it was called heard. */
function play(w: HeardWatch, id: number, from: number, to: number, dur: number, playing = true): { w: HeardWatch; told: number } {
  let told = 0
  for (let pos = from; pos <= to; pos += 0.25) {
    const r = lookForHeard(w, { id, playing, pos, dur })
    w = r.watch
    if (r.now) told += 1
  }
  return { w, told }
}

describe('what counts as heard', () => {
  it('30 seconds, half of a short song, never under 5 (the phone\'s rule)', () => {
    assert.equal(heardAfter(240), 30)
    assert.equal(heardAfter(40), 20)
    assert.equal(heardAfter(6), 5)
  })
  it('once per playing, at 30 seconds', () => {
    assert.equal(play(NO_WATCH, 1, 0, 29, 200).told, 0)
    assert.equal(play(NO_WATCH, 1, 0, 120, 200).told, 1)
  })
  it('a jump ahead is not listening, and neither is a song restored at 2:00 and left paused', () => {
    const a = play(NO_WATCH, 1, 0, 5, 200)
    const b = play(a.w, 1, 150, 160, 200)
    assert.equal(b.told, 0)
    assert.equal(play(NO_WATCH, 1, 120, 170, 200, false).told, 0)
  })
  it('the next song starts from nothing; repeat one counts again', () => {
    const a = play(NO_WATCH, 1, 0, 25, 200)
    assert.equal(play(a.w, 2, 0, 20, 200).told, 0)
    const whole = play(NO_WATCH, 1, 0, 200, 200)
    assert.equal(play(whole.w, 1, 0, 40, 200).told, 1)
  })
  it('song 0 is a song', () => {
    assert.equal(play(NO_WATCH, 0, 0, 40, 200).told, 1)
  })
})

describe('the list of times', () => {
  it('keeps the newest 300', () => {
    let h = {}
    for (let i = 0; i < HEARD_KEPT + 5; i++) h = withHeard(h, i, 1000 + i)
    assert.equal(Object.keys(h).length, HEARD_KEPT)
    assert.equal('0' in h, false)
    assert.equal(String(HEARD_KEPT + 4) in h, true)
  })
  it('never moves a song back', () => assert.deepEqual(withHeard({ 1: 900 }, 1, 500), { 1: 900 }))
  it('a torn or foreign file reads as nothing', () => {
    assert.deepEqual(parseHeard(null), {})
    assert.deepEqual(parseHeard({ heard: [1, 2] }), {})
    assert.deepEqual(parseHeard({ heard: { 1: 5, x: 6, 2: 'a', '': 9 } }), { 1: 5 })
  })
  it('moves the last-played time and no play count', () => {
    const o = withHeardHere({ counts: new Map([[1, 3]]), lastPlayedAt: new Map([[1, 500], [2, 900]]) }, { 1: 800, 2: 100, 3: 50 })
    assert.deepEqual([...o.counts], [[1, 3]])
    assert.deepEqual([...o.lastPlayedAt], [[1, 800], [2, 900], [3, 50]])
    assert.equal(withHeardHere(NO_PLAYS_ELSEWHERE, {}), NO_PLAYS_ELSEWHERE)
  })
})

describe('never a play', () => {
  it('nothing that keeps a heard song writes a play', () => {
    for (const f of ['common/recently-heard.ts', 'renderer/recentlyHeard.ts', 'main/ipc/recently-heard-ipc.ts']) {
      const code = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      assert.doesNotMatch(code, /playCount|record-play|recordPlay|saveMetadataOverride|play-events|dispatch|UPDATE_TRACKS/, f)
    }
  })
  it('the app watches once, and the radio has no song id to hear', () => {
    assert.equal(read('renderer/App.tsx').match(/useRecentlyHeard\(\)/g)?.length, 1)
  })
})
