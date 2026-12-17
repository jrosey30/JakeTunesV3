import assert from 'node:assert/strict'
import test from 'node:test'
import { findPassage } from '../../renderer/samples/align.ts'

const rate = 11025
const frames = (t: number) => Math.round(t * rate)

// Two different, repeatable instrumental beds, no library audio or network.
function bed(seed: number, step: number) {
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const samples = new Float32Array(rate * 10)
  for (let start = 0; start < samples.length; start += frames(step)) {
    const note = 190 + 920 * random(), phase = random() * 6
    for (let i = 0; i < frames(0.46) && start + i < samples.length; i++) {
      const t = i / rate, p = t * Math.PI * 2 * note
      const tone = Math.sin(p + phase) + 0.55 * Math.sin(2.01 * p) + 0.31 * Math.sin(p * 3)
      samples[start + i] += 0.25 * Math.exp(-7 * t) * (tone + 2.1 * (random() - 0.5) * Math.exp(-15 * t))
    }
  }
  return samples
}

for (const speed of [1, 1.19, 0.9]) {
  test('align the shared passage through a different mix at ' + speed + '×', () => {
    const song = bed(318, 0.237), source = bed(445, 0.213)
    const a = frames(2.458), b = frames(4.291), length = frames(3.429)
    for (let i = 0; i < length; i++) {
      const pos = b + i * speed, j = Math.floor(pos)
      song[a + i] = 0.37 * song[a + i] + source[j] + (pos - j) * (source[j + 1] - source[j])
    }
    // An unknown store preview offset changes the second clock.
    const preview = source.subarray(frames(2.37))
    const match = findPassage(song, preview, rate)
    assert.ok(match)
    assert.ok(match.seconds >= 2 && match.seconds <= 3.5)
    assert.ok(match.songStart >= a / rate - 0.04 && match.songStart + match.seconds < (a + length) / rate + 0.04)
    for (const elapsed of [0, match.seconds]) {
      const expected = (b - frames(2.37)) / rate + (match.songStart + elapsed - a / rate) * speed
      assert.ok(Math.abs(match.sourceStart + elapsed * match.speed - expected) < 0.02)
    }
  })
}

test('silence, a steady tone, unrelated records and a preview missing the sample yield no cue', () => {
  const a = bed(111, 0.28)
  const note = a.map((_, i) => Math.sin(i * 440 * 2 * Math.PI / rate))
  assert.equal(findPassage(a, new Float32Array(a.length)), null)
  assert.equal(findPassage(note, note), null)
  assert.equal(findPassage(a, bed(112, 0.28)), null)
  assert.equal(findPassage(a.subarray(0, frames(4)), a.subarray(frames(6))), null)
})
