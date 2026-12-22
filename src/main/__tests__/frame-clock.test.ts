// The even clock Cover Flow is drawn by (common/frame-clock.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFrameClock } from '../../common/frame-clock.ts'

let seed = 4
const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
/** The steps of a screen at `every` ms whose given times are off by up to `by`. */
function steps(every: number, by: number, n = 400): { given: number[]; even: number[]; off: number } {
  const c = createFrameClock()
  const given: number[] = []
  const even: number[] = []
  let off = 0
  let was: [number, number] | null = null
  for (let i = 0; i < n; i++) {
    const now = 1000 + i * every + (rnd() * 2 - 1) * by
    const t = c.tick(now)
    if (was) { given.push(now - was[0]); even.push(t - was[1]) }
    off = Math.max(off, Math.abs(t - now))
    was = [now, t]
  }
  return { given, even, off }
}
const spread = (a: number[]): number => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) }

test('a wandering clock is evened out, at 120 and 60 Hz, and never drifts', () => {
  for (const every of [1000 / 120, 1000 / 60]) {
    const s = steps(every, 1.2)
    assert.ok(spread(s.even.slice(40)) < spread(s.given) / 5, `${every}: ${spread(s.even.slice(40))} against ${spread(s.given)}`)
    assert.ok(s.off < 4, `${every}: ${s.off} ms away`)
  }
})
test('a frame that was missed is not lost: the next one takes both steps', () => {
  const c = createFrameClock()
  for (let i = 0; i < 50; i++) c.tick(i * 10)
  const before = c.tick(500)
  assert.ok(Math.abs(c.tick(520) - before - 20) < 0.5)
})
test('a screen that speeds up or slows down is followed', () => {
  const c = createFrameClock()
  let now = 0
  let t = 0
  for (const every of [16.7, 8.3, 16.7]) {
    for (let i = 0; i < 60; i++) { now += every; const next = c.tick(now); assert.ok(next >= t); t = next }
    assert.ok(Math.abs(t - now) < 3, `${every}: ${t - now} ms off`)
  }
})
test('time never runs backwards; a pause starts afresh', () => {
  const c = createFrameClock()
  c.tick(0); c.tick(16)
  assert.equal(c.tick(16), 16)
  assert.equal(c.tick(5000), 5000)
  c.rest()
  assert.equal(c.tick(5004), 5004)
})
test('one badly stamped frame, early or late, does not spoil the beat', () => {
  for (const by of [5, -5]) {
    const c = createFrameClock()
    const even: number[] = []
    let was = 0
    for (let i = 0; i < 600; i++) {
      const t = c.tick(1000 + i * 8.333 + (rnd() * 2 - 1) * 0.6 + (i === 200 ? by : 0))
      if (i > 260) even.push(t - was)
      was = t
    }
    assert.ok(spread(even) < 0.12, `${by}: ${spread(even)}`)
  }
})
test('never back, whatever the screen changes to', () => {
  const c = createFrameClock()
  let now = 0
  let t = -1
  for (const every of [8.33, 12.5, 8.33, 20.8, 8.33, 16.7, 12.5, 25]) {
    for (let i = 0; i < 80; i++) { now += every + (rnd() * 2 - 1) * 0.6; const next = c.tick(now); assert.ok(next >= t, `${every}: ${next - t}`); t = next }
    assert.ok(Math.abs(t - now) < 5, `${every}: ${t - now}`)
  }
})
