// The library Cover Flow under a trackpad or a mouse wheel (common/cover-flow-scroll.ts,
// renderer/utils/coverFlowEngine.ts). Jake, 2026-12-21, on swipes that stepped whole covers:
// "need to work on the smoothness and flow. its jumpy and weak".
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createFlowScroll, scrollLanding, PX_PER_COVER, type ScrollAnswer } from '../../common/cover-flow-scroll.ts'

type Ev = { d: number; t: number; y?: boolean }
const evs = (ds: number[], every: number, t0 = 1000): Ev[] => ds.map((d, i) => ({ d, t: t0 + i * every }))

/** Runs a recording as the renderer would: quiet() at `at` when no event came first. */
function run(list: Ev[]): { step: number; moved: number; releases: { v: number; t: number }[]; movedAfterThrow: number } {
  const s = createFlowScroll()
  const out = { step: 0, moved: 0, releases: [] as { v: number; t: number }[], movedAfterThrow: 0 }
  let at: number | null = null
  const take = (r: ScrollAnswer, t: number): void => {
    out.step += r.step
    if (out.releases.length > 0) out.movedAfterThrow += r.move
    out.moved += r.move
    if (r.release !== null) out.releases.push({ v: r.release, t })
    at = r.at
  }
  for (const e of list) {
    while (at !== null && at <= e.t) { const n: number = at; take(s.quiet(n), n) }
    take(s.push({ deltaX: e.y ? 0 : e.d, deltaY: e.y ? e.d : 0, deltaMode: 0, shiftKey: false, timeStamp: e.t }), e.t)
  }
  for (let i = 0; at !== null && i < 5; i++) { const n: number = at; take(s.quiet(n), n) }
  return out
}
/** Fingers, then the Mac's momentum tail. */
const flick = (fingers: number[], decay = 0.96): number[] => {
  const ds = [...fingers]
  for (let v = fingers[fingers.length - 1] * decay; Math.abs(v) >= 1; v *= decay) ds.push(Math.round(v))
  return ds
}
const FAST = flick([3, 8, 14, 18, 20, 20])

describe('mouse clicks', () => {
  test('one cover a click, whatever its size, either axis', () => {
    assert.deepEqual([run(evs([40, 40, 40], 100)).step, run(evs([4], 1)).step, run(evs([-400], 1)).step], [3, 1, -1])
    assert.equal(run(evs([40, 40], 200).map((e) => ({ ...e, y: true }))).step, 2)
    assert.equal(run(evs([1], 1)).step, 0, 'a twitch')
  })
  test('a click moves nothing by pixels', () => assert.equal(run(evs([40, 40], 100)).moved, 0))
})

describe('fingers', () => {
  test('the row moves by every pixel of a swipe, no steps', () => {
    const r = run(evs([4, 6, 8, 8, 6, 4], 16))
    assert.equal(r.step, 0)
    assert.ok(Math.abs(r.moved - 36 / PX_PER_COVER) < 1e-9, `${r.moved}`)
  })
  test('a slow drag is held to the end, then settles: never thrown', () => {
    const r = run(evs([...Array(60).fill(3), 2, 1, 1], 16))
    assert.deepEqual(r.releases.map((x) => x.v), [0])
    assert.ok(Math.abs(r.moved - 184 / PX_PER_COVER) < 1e-9)
  })
  test('a flick is let go once, still moving its way, while its tail is still coming', () => {
    for (const dir of [1, -1]) {
      const list = evs(FAST.map((d) => d * dir), 8)
      const r = run(list)
      assert.equal(r.releases.length, 1)
      const { v, t } = r.releases[0]
      assert.ok(v * dir > 1 && v * dir <= 4, `let go at ${v}`)
      assert.ok(t < list[list.length - 1].t - 80, 'the row does not wait for the last of the momentum')
      assert.equal(r.movedAfterThrow, 0, 'what is left of the tail moves nothing')
    }
  })
  test('fingers back during the tail take the row again, faster or the other way', () => {
    const tail = evs(FAST, 8)
    const thrown = run(tail).releases[0].t
    const before = tail.filter((e) => e.t <= thrown + 40)
    const last = before[before.length - 1].t
    for (const again of [[20, 24, 24, 20], [-6, -8, -8, -6]]) {
      const r = run([...before, ...again.map((d, i) => ({ d, t: last + 8 * (i + 1) }))])
      assert.ok(Math.abs(r.movedAfterThrow - again.reduce((a, b) => a + b, 0) / PX_PER_COVER) < 1e-9)
      assert.equal(r.releases.length, 2)
    }
  })
  test('a pinch is not a scroll', () => {
    const r = createFlowScroll().push({ deltaX: 0, deltaY: 30, deltaMode: 0, shiftKey: false, ctrlKey: true, timeStamp: 1 })
    assert.deepEqual([r.consume, r.step, r.move], [false, 0, 0])
  })
})

describe('where it lands', () => {
  test('the nearest cover, on by its speed, never past the ends', () => {
    assert.equal(scrollLanding(7.4, 0, 3, 100), 7)
    assert.equal(scrollLanding(7.4, 3, 3, 100), 8)
    assert.equal(scrollLanding(-0.4, -4, 2, 100), 0)
    assert.equal(scrollLanding(99.4, 4, 97, 100), 99)
    assert.equal(scrollLanding(0, 0, 0, 0), 0)
  })
  test('a short swipe still moves one; a brush of the fingers does not', () => {
    assert.equal(scrollLanding(5.3, 0, 5, 100), 6)
    assert.equal(scrollLanding(4.7, 0, 5, 100), 4)
    assert.equal(scrollLanding(5.1, 0, 5, 100), 5)
  })
})

describe('nothing in the way of a frame (source locks)', () => {
  const read = (p: string): string => readFileSync(new URL(`../../renderer/${p}`, import.meta.url), 'utf8')
  test('the per-frame paint reads no size from the page', () => {
    const src = read('utils/coverFlowEngine.ts')
    const paint = src.slice(src.indexOf('  paint(): void {'), src.indexOf('  destroy(): void {'))
    assert.ok(paint.length > 200)
    assert.doesNotMatch(paint, /client(Width|Height)|offset(Width|Height|Top|Left)|getBoundingClientRect|getComputedStyle/)
  })
  test('a passing cover redraws no song table and looks for no artwork', () => {
    const src = read('views/CoverFlowView.tsx')
    assert.match(src, /const songList = useMemo\(\(\) => list\(link\), \[list, link\]\)/)
    assert.equal(src.match(/list\(link\)/g)?.length, 1)
    assert.match(src, /setTimeout\(\(\) => \{\s*const missing/)
  })
})
