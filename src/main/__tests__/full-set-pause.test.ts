// A Full Set's button is play AND pause (2026-12-16; Jake: "when i press play on a full set,
// shouldnt it show the pause bars? and vice versa?"): on its card and on its page.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pauseTitle } from '../../common/card-rules.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../../renderer', p), 'utf8')

describe('Full Sets: play and pause', () => {
  it('the shared button draws the bars and says Pause while its thing plays', () => {
    const b = read('components/PlayButton.tsx')
    assert.match(b, /const Icon = playing \? PauseIcon : PlayIcon/)
    assert.match(b, /playing \? pauseTitle\(name\)/)
    assert.match(read('components/Card.tsx'), /playing=\{p\.playing\}/)
    assert.equal(pauseTitle('Night One'), 'Pause Night One')
    assert.equal(pauseTitle(' '), 'Pause')
  })
  it('a card: the show that is on pauses and carries on; any other show starts', () => {
    const v = read('views/ConcertsView.tsx')
    assert.match(v, /const current = !!merged && pb\.nowPlaying\?\.id === merged\.id/)
    assert.match(v, /playing=\{current && pb\.isPlaying\}/)
    assert.match(v, /if \(current\) togglePlayPause\(\); else playTrack\(merged, \[merged\], 0, undefined, true\)/)
  })
  it('the page: the button pauses a playing show; its songs never do', () => {
    const v = read('views/ConcertDetailView.tsx')
    assert.match(v, /if \(setPlaying && pb\.isPlaying\) togglePlayPause\(\)\s*\n\s*else startShow\(\)/)
    assert.equal(v.match(/onClick=\{toggleShow\}/g)?.length, 1)
    assert.match(v, /<PauseIcon size=\{10\} \/>\{ConcertWords\.pause\}/)
  })
  it('the disc is round on a tall poster: its height never comes from the art', () => {
    const rule = read('styles/card.css').split('.jt-play--overlay {')[1].split('}')[0]
    assert.match(rule, /aspect-ratio: 1;/)
    assert.doesNotMatch(rule, /\n\s*height:/)
  })
})
