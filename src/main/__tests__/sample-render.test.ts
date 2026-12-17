import assert from 'node:assert/strict'
import test from 'node:test'
import { renderStudy, type RenderRequest } from '../../renderer/samples/render.ts'
import type { Cut, Lane } from '../../renderer/samples/score.ts'

const sampleRate = 48_000
const cut: Cut = { at: 0, from: 0, length: 1, duration: 1 }
const lane: Lane = { source: 0, name: 'Record', cuts: [cut], gain: 1 }
function render(lanes: Lane[], clips: RenderRequest['clips'] = {}) {
  return renderStudy({ sampleRate, clips, chapters: [{ lanes, title: '', note: '', duration: 1 }] })[0]
}

test('cuts land at the chosen frame with stereo, level and silent edges intact', () => {
  const left = new Float32Array(sampleRate).fill(1, sampleRate / 2)
  const right = left.map(v => -v / 2)
  const [{ channels: [l, r], peaks }] = render([{
    ...lane, gain: 0.5, cuts: [{ at: 0.25, from: 0.5, length: 0.5, duration: 0.5 }],
  }], { 0: [left, right] })
  assert.equal(l.length, sampleRate)
  assert.ok(l.subarray(0, 12_001).every(v => v === 0))
  assert.equal(l[12_096], 0.25)
  assert.equal(l[24_000], 0.5)
  assert.ok(l.subarray(35_999).every(v => v === 0))
  assert.ok(r.every((v, i) => v === -l[i] / 2))
  assert.equal(left[24_000], 1)
  assert.equal(peaks[50], 0)
  assert.equal(peaks[200], 1)
})

test('varispeed raises pitch and rejects aliases, while fitting a phrase keeps pitch', () => {
  const tone = (hz: number) => Float32Array.from({ length: sampleRate }, (_, i) => Math.sin(2 * Math.PI * hz * i / sampleRate))
  const fast = { ...lane, cuts: [{ ...cut, duration: 0.5 }] }
  const [sped, high, fit] = render([fast, { ...fast, source: 1 },
    { ...lane, cuts: [{ ...cut, duration: 0.9, preservePitch: true }] }], { 0: [tone(330)], 1: [tone(18_000)] })
  const cycles = (a: Float32Array) => a.reduce((n, x, i) => n + Number(x > 0 && a[i - 1] <= 0), 0)
  assert.ok(Math.abs(cycles(sped.channels[0]) - 330) <= 1)
  assert.deepEqual(sped.channels[1], sped.channels[0])
  assert.ok(high.channels[0].every(x => Math.abs(x) < 0.02))
  assert.ok(Math.abs(cycles(fit.channels[0]) - 297) <= 1)
})

test('synth layers, silent lanes and missing audio stay distinct', () => {
  const [sub, chords, silent] = render([{ ...lane, source: 'sub' }, { ...lane, source: 'chords' }, { ...lane, cuts: [] }])
  const bass = sub.channels[0]
  assert.ok(bass.some(x => x > 0.4))
  const cycles = bass.reduce((n, x, i) => n + Number(i >= sampleRate / 2 && x > 0 && bass[i - 1] <= 0), 0)
  assert.ok(cycles === 24 || cycles === 25) // settled near 49 Hz
  assert.ok(chords.channels[0].some(x => x > 0.4))
  assert.ok(silent.peaks.every(x => x === 0))
  assert.throws(() => render([lane]), /Missing sample/)
  assert.throws(() => render([lane], { 0: [new Float32Array(200)] }), /outside the source/)
  assert.throws(() => render([{ ...lane, cuts: [{ ...cut, at: 0.5 }] }]), /outside the chapter/)
})

test('muting a cancelling part cannot clip the mix or shift stereo balance', () => {
  const positive = new Float32Array(sampleRate).fill(1)
  const negative = new Float32Array(sampleRate).fill(-1)
  const [a, b, cancel] = render([lane, { ...lane, gain: 0.5 }, { ...lane, source: 1 }], {
    0: [positive, positive.map(v => v / 2)], 1: [negative],
  })
  const mid = sampleRate / 2
  const mix = a.channels[0][mid] + b.channels[0][mid]
  assert.ok(Math.abs(mix - 0.98) < 1e-6)
  assert.equal(a.channels[0][mid], -cancel.channels[0][mid])
  assert.equal(a.channels[1][mid], b.channels[0][mid])
})
