import test from 'node:test'
import assert from 'node:assert/strict'
import { timeline, playhead, stamp } from '../../renderer/samples/passageTimeline.ts'

const cue = { songStart: 90, sourceStart: 14, seconds: 4, speed: 1.25 }

test('source, speed change and finished recording use their own clocks and hold at the cut', () => {
  const steps = timeline(cue, true, 0.2)
  assert.deepEqual(steps.map(c => c.scene), ['source', 'fitted', 'song'])
  assert.equal(playhead(steps, 5.1).clock, 19)
  assert.equal(playhead(steps, 5.2).scene, 'fitted')
  assert.equal(playhead(steps, 7.2).clock, 16.5)
  assert.equal(playhead(steps, 9.39).fraction, 1)
  assert.equal(playhead(steps, 10.4).scene, 'song')
  assert.equal(playhead(steps, 10.4).clock, 91)
  assert.equal(stamp(playhead(steps, 10.4).clock), '1:31.00')
  assert.equal(stamp(59.999), '1:00.00')
})

test('switching at the same point accounts for the length of the original phrase', () => {
  const steps = timeline(cue, true, 0.2)
  const t = playhead(steps, 2.5, 'source')
  const dst = playhead(steps, t.fraction * steps[2].duration, 'song')
  assert.equal(t.clock, 16.5)
  assert.equal(dst.clock, 92)
  assert.equal(dst.fraction, t.fraction)
})

test('no speed change means no repeated middle chapter', () => {
  const steps = timeline({ ...cue, speed: 1 }, false, 0.2)
  assert.deepEqual(steps.map(c => c.scene), ['source', 'song'])
  assert.equal(playhead(steps, 4.2).clock, cue.songStart)
})
