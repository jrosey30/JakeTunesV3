import test from 'node:test'
import assert from 'node:assert/strict'
import { fitPhrase } from '../../renderer/samples/stretch.ts'

for (const rate of [44_100, 48_000]) {
  test(`one 77 BPM bar keeps pitch and stereo phase at ${rate} Hz`, () => {
    const target = Math.round(rate * 240 / 77)
    const tone = Float32Array.from({ length: Math.round(3.39 * rate) }, (_, i) => Math.sin(2 * Math.PI * 330 * i / rate))
    const stereo = [tone, tone.map(x => -x / 2)]
    const before = stereo.map(c => c.slice())
    const [left, right] = fitPhrase(stereo, rate, target)
    assert.deepEqual(stereo, before)
    assert.equal(left.length, target)
    assert.equal(right.length, target)
    assert.ok(left.every((x, i) => Number.isFinite(x) && right[i] === -x / 2))
    const cycles = left.reduce((n, x, i) => n + Number(x > 0 && left[i - 1] <= 0), 0)
    assert.ok(Math.abs(cycles * rate / target - 330) < 1)
    assert.ok(left.reduce((sum, x) => sum + x * x, 0) / target > 0.48)
  })
}

test('a quiet mono phrase keeps its attack and tail, including when lengthened', () => {
  const source = new Float32Array(44_100)
  source[0] = 1
  source[source.length - 1] = -1
  for (const frames of [40_000, 44_100, 48_000]) {
    const [out] = fitPhrase([source], 44_100, frames)
    assert.notEqual(out, source)
    assert.equal(out.length, frames)
    assert.equal(out[0], 1)
    assert.equal(out.at(-1), -1)
    assert.ok(out.subarray(1, -1).every(x => x === 0))
  }
})
