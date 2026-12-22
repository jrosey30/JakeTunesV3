// The library Cover Flow under a trackpad or a mouse wheel (common/cover-flow-scroll.ts,
// renderer/utils/coverFlowEngine.ts). Jake, 2026-12-21, on swipes that stepped whole covers:
// "need to work on the smoothness and flow. its jumpy and weak"; 2026-12-22, on covers that copied the
// Mac's fading momentum, stopped, and were pulled into place: "still flaky and shaky. not smooth not
// sturdy". The real rules drive the real engine on a fake clock, 125 frames a second.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { createFlowScroll, scrollLanding, tossLanding, PX_PER_COVER, type ScrollAnswer } from '../../common/cover-flow-scroll.ts'

let clock = 0
let queued: ((t: number) => void) | null = null
Object.assign(globalThis, {
  requestAnimationFrame: (f: (t: number) => void) => { queued = f; return 1 },
  cancelAnimationFrame: () => { queued = null },
})
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock } })
// The renderer imports without extensions (Vite); Node wants one.
registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (err) { if (spec.startsWith('.')) return next(`${spec}.ts`, ctx); throw err }
  },
})
const { CoverFlowEngine } = await import('../../renderer/utils/coverFlowEngine.ts')
type Engine = InstanceType<typeof CoverFlowEngine>

interface Ev { d: number; t: number; y?: boolean; cmd?: boolean }
const evs = (ds: number[], every: number, t0 = 1000): Ev[] => ds.map((d, i) => ({ d, t: t0 + Math.round(i * every) }))
/** Fingers, then the Mac's momentum: slower by the same share each event, in whole pixels. */
function flick(peak: number, fade = 325, every = 8, t0 = 1000): Ev[] {
  const ds: number[] = []
  for (let i = 1; i <= 8; i++) ds.push(Math.round((peak * i) / 8))
  for (let v = Math.abs(peak) * Math.exp(-every / fade); v >= 0.5; v *= Math.exp(-every / fade)) ds.push(Math.sign(peak) * Math.max(1, Math.round(v)))
  return evs(ds, every, t0)
}
const START = 100
interface Run { e: Engine; path: { t: number; p: number }[]; rests: number[]; again: boolean }
function run(list: Ev[], o: { count?: number; start?: number; still?: boolean; stall?: [number, number]; busy?: [number, number]; do?: [number, (e: Engine) => void][] } = {}): Run {
  queued = null
  clock = 900
  const rests: number[] = []
  const e = new CoverFlowEngine({
    fan: { children: [], style: { setProperty() { /* no DOM */ } } } as unknown as HTMLElement,
    track: null, thumb: null, count: o.count ?? 300, position: o.start ?? START,
    geometry: { size: 180, top: 20, sides: 6, spacing: 60, sideGap: 110, perspective: 600 } as never,
    glideMs: () => (o.still ? 0 : 560), onCentre: () => { /* unused */ }, onRest: (i: number) => { rests.push(i) },
  })
  const s = createFlowScroll()
  let at: number | null = null
  let tossed = false
  let again = false
  const act = (r: ScrollAnswer, t: number): void => {
    if (r.halt) e.halt()
    if (r.settle) e.scrollEnd()
    if (r.step) e.glideTo(e.target + r.step)
    if (r.move) e.scrollBy(r.move, t)
    // The row handed back to the hand after a throw.
    again ||= tossed && (r.move !== 0 || r.toss !== 0)
    tossed ||= r.toss !== 0
    if (r.toss) e.toss(r.toss)
    at = r.at
  }
  const path: { t: number; p: number }[] = []
  const end = Math.max(list[list.length - 1]?.t ?? 0, ...(o.do ?? []).map((x) => x[0])) + 1500
  let i = 0
  // A busy page: nothing runs, then what waited comes as one event stamped with the newest time.
  if (o.busy) {
    const [from, ms] = o.busy
    const held = list.filter((v) => v.t >= from && v.t < from + ms)
    if (held.length > 0) {
      const one = { ...held[held.length - 1], d: held.reduce((a, v) => a + v.d, 0) }
      list = [...list.filter((v) => v.t < from), one, ...list.filter((v) => v.t >= from + ms)]
    }
  }
  for (; clock <= end; clock++) {
    if (o.busy && clock >= o.busy[0] && clock < o.busy[0] + o.busy[1]) continue
    for (const [t, f] of o.do ?? []) if (t === clock) f(e)
    while (i < list.length && list[i].t <= clock) {
      const v = list[i++]
      act(s.push(
        { deltaX: v.y ? 0 : v.d, deltaY: v.y ? v.d : 0, deltaMode: 0, shiftKey: false, metaKey: v.cmd, timeStamp: v.t },
        { count: e.count, held: e.scrolling },
      ), v.t)
    }
    if (at !== null && clock >= at) act(s.quiet(at), at)
    if (clock % 8 === 0 && !(o.stall && clock >= o.stall[0] && clock <= o.stall[0] + o.stall[1])) {
      const f = queued
      queued = null
      f?.(clock)
      path.push({ t: clock, p: e.position })
    }
  }
  return { e, path, rests, again }
}
const at = (r: Run, t: number): number => r.path.reduce((a, x) => (x.t <= t ? x.p : a), START)
/** Whatever happened: the row is on a cover, still, and the list was told which. */
function rested(r: Run, what: string): void {
  assert.ok(r.e.resting && Number.isInteger(r.e.position), `${what}: left at ${r.e.position}`)
  assert.equal(r.rests[r.rests.length - 1], r.e.position, `${what}: the list shows another album`)
}

describe('mouse clicks', () => {
  test('one cover a click, whatever its size, either axis', () => {
    for (const [list, by] of [[evs([40, 40, 40], 100), 3], [evs([4], 1), 1], [evs([-400], 1), -1], [evs([40, 40], 200).map((e) => ({ ...e, y: true })), 2]] as [Ev[], number][]) {
      const r = run(list)
      assert.equal(r.e.position - START, by)
      rested(r, 'clicks')
    }
  })
  test('a touch is not a click', () => assert.equal(run(evs([2, 2, 1], 60)).e.position, START))
  test('slow clicks right after a fast spin all count', () => {
    const spin = evs(Array(10).fill(40), 20)
    const before = run(spin).e.position
    assert.equal(run([...spin, ...evs(Array(5).fill(4), 120, 1400)]).e.position, before + 5)
  })
})

describe('fingers', () => {
  test('the row follows every pixel of a swipe, a moment behind', () => {
    const r = run(evs(Array(60).fill(10), 16))
    for (const t of [1300, 1600, 1900]) {
      const fingers = START + (10 * (Math.floor((t - 1000) / 16) + 1)) / PX_PER_COVER
      assert.ok(Math.abs(at(r, t) - fingers) < 0.6, `${t}: ${at(r, t)} against ${fingers}`)
    }
    rested(r, 'a drag')
  })
  test('an even hand moves the row evenly, whatever the beat of its events', () => {
    // 8 ms events that arrive up to 2 ms late, against frames every 8: some frames get two, some none.
    let seed = 9
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    let owed = 0
    let last = 1000
    const list: Ev[] = []
    for (let t = 1000; t < 1600; t += 7.6) {
      const now = Math.max(last + 1, Math.round(t + rnd() * 2))
      owed += 2 * (now - last)
      const d = Math.round(owed)
      owed -= d
      last = now
      if (d > 0) list.push({ d, t: now })
    }
    const r = run(list)
    const steps = r.path.map((x, i) => ({ t: x.t, by: i ? x.p - r.path[i - 1].p : 0 })).filter((x) => x.t > 1200 && x.t < 1590).map((x) => x.by)
    const even = (2 * 8) / PX_PER_COVER
    for (const by of steps) assert.ok(Math.abs(by - even) < even * 0.06, `a frame moved ${by.toFixed(3)}, not ${even}`)
  })
  test('a hand that stops between two covers: straight to one, there in under half a second', () => {
    for (const n of [42, 47, 52, 58, 63]) {
      const list = evs(Array(n).fill(3), 8)
      const stop = list[n - 1].t
      const r = run(list)
      rested(r, `${n}`)
      const there = r.path.find((x) => x.t > stop && Math.abs(x.p - r.e.position) < 0.005)!.t
      assert.ok(there - stop < 440, `${n}: ${there - stop} ms`)
      const v = r.path.slice(1).map((x, i) => ({ t: x.t, v: Math.abs(x.p - r.path[i].p) * 125, left: Math.abs(x.p - r.e.position) })).filter((x) => x.t > stop && x.left > 0.05)
      // A few frames to turn round, when the nearest cover is the one just passed.
      assert.ok(v.filter((x) => x.v < 0.3).length <= 7, `${n}: stood still first`)
    }
  })
  test('slowing down to aim never takes the row away from the fingers', () => {
    const ds = [...Array(20).fill(14), 12, 10, 8, 7, 6, ...Array(80).fill(5)]
    const r = run(evs(ds, 8))
    const slow0 = 1000 + 25 * 8
    const moved = at(r, slow0 + 640) - at(r, slow0)
    assert.ok(moved > 0.7 * ((80 * 5) / PX_PER_COVER), `the slow part moved ${moved.toFixed(2)} covers`)
    assert.ok(Math.abs(r.e.position - START - ds.reduce((a, b) => a + b, 0) / PX_PER_COVER) <= 1.2)
    rested(r, 'aiming')
  })
  test('a slow, uneven drag is only ever the fingers: from rest, or after a fast swipe', () => {
    // A fixed unevenness (±20% of each step, in whole pixels), so a failure repeats.
    let seed = 7
    const uneven = (): number => { seed = (seed * 16807) % 2147483647; return 0.8 + (0.4 * seed) / 2147483647 }
    const slow = (pxPerSec: number, every: number, t0: number, ms: number): Ev[] => {
      const list: Ev[] = []
      let owed = 0
      for (let t = t0; t < t0 + ms; t += every) {
        owed += (pxPerSec * every * uneven()) / 1000
        const d = Math.floor(owed)
        owed -= d
        if (d > 0) list.push({ d, t: Math.round(t) })
      }
      return list
    }
    for (const every of [8, 16.7]) {
      for (const speed of [60, 80, 125, 180, 250]) {
        for (let n = 0; n < 12; n++) {
          for (const fast of [[], evs([...Array(20).fill(14), 12, 10, 8, 6, 5, 4, 3], 8)] as Ev[][]) {
            const from = fast.length > 0 ? fast[fast.length - 1].t + every : 1000
            const drag = slow(speed, every, from, 3000)
            const r = run([...fast, ...drag])
            const what = `${speed} px/s, every ${every}${fast.length > 0 ? ', after a fast swipe' : ''}`
            // After a fast swipe its last pixels may be taken for momentum once; from then on it is the fingers'.
            const t0 = from + (fast.length > 0 ? 900 : 200)
            for (let t = t0; t + 400 <= from + 3000; t += 100) {
              const px = drag.filter((e) => e.t > t && e.t <= t + 400).reduce((a, e) => a + e.d, 0)
              const moved = at(r, t + 440) - at(r, t + 40)
              assert.ok(moved > 0.6 * (px / PX_PER_COVER) - 0.03, `${what}: ${moved.toFixed(2)} covers for ${px} px at ${t - from} ms`)
            }
            rested(r, what)
          }
        }
      }
    }
  })
  test('a swipe that turns into a steady drag never stalls under the fingers', () => {
    let seed = 11
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (const every of [8, 16.7]) {
      for (const speed of [180, 250, 320, 400]) {
        for (let n = 0; n < 15; n++) {
          const list = evs([...Array(20).fill(14), 12, 10, 8].map((d) => Math.round((d * every) / 8)), every)
          const from = list[list.length - 1].t
          let owed = 0
          for (let t = from + every; t < from + 2500; t += every) {
            owed += (speed * every * (0.8 + 0.4 * rnd())) / 1000
            const d = Math.floor(owed)
            owed -= d
            if (d > 0) list.push({ d, t: Math.round(t) })
          }
          const r = run(list)
          for (let t = from + 200; t < from + 2300; t += 40) {
            const moved = (at(r, t + 120) - at(r, t)) * PX_PER_COVER
            assert.ok(moved > 0.25 * speed * 0.12, `${speed} px/s, every ${every}: ${moved.toFixed(1)} px in 120 ms at ${t - from}`)
          }
        }
      }
    }
  })
  test('a gentle swipe soon after a flick moves the row like any other', () => {
    const f = flick(20)
    const alone = run(f).e.position
    const both = run([...f, ...evs(Array(125).fill(5), 8, f[f.length - 1].t + 100)])
    assert.ok(Math.abs(both.e.position - alone - 625 / PX_PER_COVER) <= 1.2, `${both.e.position - alone}`)
  })
  test('a swipe straight back is not lost', () => {
    const back = flick(-24, 325, 8, 1080)
    const r = run([...evs([5, 10, 15, 20, 20, 20, 20, 20, 20, 20], 8), ...back])
    const px = 170 + back.reduce((a, e) => a + e.d, 0)
    assert.ok(Math.abs(r.e.position - START - px / PX_PER_COVER) <= 2, `${r.e.position - START} for ${px} px`)
    rested(r, 'back')
  })
})

describe('a flick', () => {
  test('is one motion: it only slows down, never stops short, never gets a second push', () => {
    let seed = 3
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (const every of [8, 16.7]) {
      for (const fade of [250, 325, 420]) {
        for (let peak = 7; peak <= 70; peak += 3) {
          let last = 0
          const list = flick((peak * every) / 8, fade, every).map((e) => { last = Math.max(last + 1, Math.round(e.t + (rnd() * 2 - 1) * 1.5)); return { ...e, t: last } })
          const r = run(list)
          const what = `${peak} px, ${fade} ms, every ${every}`
          rested(r, what)
          const speed = r.path.slice(1).map((x, i) => ({ v: (x.p - r.path[i].p) * 125, left: Math.abs(r.e.position - x.p), t: x.t }))
          const top = speed.reduce((a, x, i) => (x.v > speed[a].v ? i : a), 0)
          const let_go = 1000 + 8 * every
          let low = Infinity
          for (const x of speed.slice(top)) {
            if (x.left < 0.001) break
            // From the moment it is known to be thrown.
            if (x.t > let_go + 260) assert.ok(x.v - low < 0.5, `${what}: a second push, ${low.toFixed(2)} then ${x.v.toFixed(2)} covers a second at ${x.t - let_go} ms`)
            assert.ok(x.left < 0.15 || x.v > 0.4, `${what}: all but stopped ${x.left.toFixed(2)} covers short`)
            low = Math.min(low, x.v)
          }
          const there = r.path.find((x) => Math.abs(x.p - r.e.position) < 0.05)!.t
          assert.ok(there - let_go < 1300, `${what}: took ${there - let_go} ms to land`)
        }
      }
    }
  })
  test('events that come unevenly, as a real trackpad\'s do, never slide it back', () => {
    let seed = 5
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    let flicks = 0
    let back = 0
    for (const every of [8, 16.7]) {
      for (const fade of [250, 325, 420, 550]) {
        for (let peak = 6; peak <= 70; peak += 4) {
          for (let n = 0; n < 3; n++) {
            let last = 0
            const list = flick(peak, fade, every).map((e) => { last = Math.max(last + 1, Math.round(e.t + (rnd() * 2 - 1) * 1.5)); return { ...e, t: last } })
            const r = run(list)
            let furthest = -Infinity
            let slid = 0
            for (const x of r.path) { furthest = Math.max(furthest, x.p); slid = Math.max(slid, furthest - x.p) }
            flicks++
            if (slid > 0.15) back++
            rested(r, `${peak} px, ${fade} ms, every ${every}`)
          }
        }
      }
    }
    assert.ok(back / flicks < 0.03, `${back} of ${flicks} flicks slid back`)
  })
  test('ends on a cover, about as far as it was thrown, with no jump at the end', () => {
    for (const every of [8, 16.7]) {
      for (const fade of [250, 325, 420]) {
        for (let peak = 8; peak <= 64; peak += 4) {
          const list = flick(peak, fade, every)
          const r = run(list)
          const what = `${peak} px, ${fade} ms, every ${every}`
          rested(r, what)
          const raw = list.reduce((a, e) => a + e.d, 0) / PX_PER_COVER
          assert.ok(Math.abs(r.e.position - START - raw) <= Math.max(1.6, raw * 0.3), `${what}: ${r.e.position - START} for ${raw}`)
          const speed = r.path.slice(1).map((x, i) => (x.p - r.path[i].p) * 125)
          let low = Infinity
          let surge = 0
          for (const v of speed.slice(speed.indexOf(Math.max(...speed)))) { low = Math.min(low, v); surge = Math.max(surge, v - low) }
          assert.ok(surge < 2.2, `${what}: sped up again by ${surge.toFixed(2)} covers a second`)
          assert.ok(Math.min(...speed) > -0.6, `${what}: went back`)
        }
      }
    }
  })
  test('into an end: it eases there and stays, never past it', () => {
    for (const [start, peak, end] of [[296, 40, 299], [3, -40, 0]]) {
      const r = run(flick(peak), { start })
      assert.ok(r.path.every((x) => x.p >= -0.001 && x.p <= 299.001))
      assert.equal(r.e.position, end)
      rested(r, 'the end')
    }
  })
})

describe('the hand comes back', () => {
  const px = (r: Run, a: number, b: number): number => (at(r, b) - at(r, a)) * PX_PER_COVER
  /** `list`, cut where a finger touches the pad. */
  const until = (list: Ev[], t: number): Ev[] => list.filter((e) => e.t < t)
  /** A steady drag in whole pixels. */
  const drag = (pxPerSec: number, t0: number, ms: number): Ev[] => {
    const list: Ev[] = []
    let owed = 0
    for (let t = t0; t < t0 + ms; t += 8) { owed += pxPerSec * 0.008; const d = Math.floor(owed); owed -= d; if (d > 0) list.push({ d, t }) }
    return list
  }
  test('a slow drag soon after a flick moves the row at once', () => {
    for (const [speed, after, slow] of [[1, 700, 120], [2, 1000, 250], [2, 1500, 120], [4, 700, 500], [8, 700, 1000]]) {
      const from = 1064 + after
      const r = run([...until(flick(speed * 8), from - 60), ...drag(slow, from, 1500)])
      // A quarter second in, it goes with the hand.
      const moved = px(r, from + 250, from + 750)
      assert.ok(moved > slow * 0.5 * 0.7, `${speed} px/ms, ${slow} px/s ${after} ms on: ${moved.toFixed(0)} px in half a second`)
      rested(r, 'a drag after a flick')
    }
  })
  test('a finger laid down stops the row', () => {
    for (const [speed, most] of [[1.5, 2.2], [3, 4], [6, 7]]) {
      const touch = 1064 + 150
      const r = run(until(flick(speed * 8), touch))
      const on = r.e.position - at(r, touch)
      assert.ok(on <= most, `${speed} px/ms: ${on.toFixed(1)} covers after the touch`)
      const there = r.path.find((x) => Math.abs(x.p - r.e.position) < 0.02)!.t
      assert.ok(there - touch < 480, `${speed} px/ms: ${there - touch} ms after the touch`)
      rested(r, 'a touch')
    }
  })
  test('a hand that slows to a stop and stays down keeps the row with it', () => {
    let seed = 13
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (const [dist, ms] of [[200, 500], [400, 800], [800, 1000]]) {
      let sum = 0
      for (let n = 0; n < 20; n++) {
        // A reach of the arm: it gathers speed and loses it as evenly.
        const list: Ev[] = []
        let gone = 0
        for (let t = 8; t <= ms; t += 8) {
          const u = Math.min(1, (t + rnd()) / ms)
          const want = dist * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5)
          const d = Math.round(want - gone)
          gone += d
          if (d > 0) list.push({ d, t: 1000 + t })
        }
        const r = run(list)
        sum += r.e.position - START - gone / PX_PER_COVER
        rested(r, 'a reach')
      }
      assert.ok(sum / 20 < Math.max(1.2, (dist / PX_PER_COVER) * 0.2), `${dist} px in ${ms} ms: ran ${(sum / 20).toFixed(2)} covers past the hand`)
    }
  })
  test('a gentle nudge is one motion too', () => {
    for (const speed of [0.4, 0.5, 0.6]) {
      const r = run(flick(speed * 8))
      rested(r, `${speed}`)
      const v = r.path.slice(1).map((x, i) => ({ t: x.t, v: (x.p - r.path[i].p) * 125, left: Math.abs(x.p - r.e.position) }))
      let low = Infinity
      for (const x of v.filter((y) => y.t > 1300 && y.left > 0.01)) {
        assert.ok(x.v - low < 0.6, `${speed} px/ms: a second push, ${low.toFixed(2)} then ${x.v.toFixed(2)}`)
        assert.ok(x.v > -0.4, `${speed} px/ms: slid back`)
        low = Math.min(low, x.v)
      }
    }
  })
  /** The most the row speeds up again once it is on its own (covers/s). */
  const surge = (r: Run, from: number): number => {
    let low = Infinity
    let most = 0
    r.path.slice(1).forEach((x, i) => {
      const was = r.path[i]
      if (x.t <= from) return
      const v = ((x.p - was.p) / (x.t - was.t)) * 1000
      most = Math.max(most, v - low)
      low = Math.min(low, v)
    })
    return most
  }
  test('a page busy for a moment during the glide is not a finger', () => {
    for (const every of [8, 16.7]) {
      for (const ms of [30, 40, 50, 80, 120]) {
        for (let from = 1260; from < 1500; from += 12) {
          const r = run(flick((16 * every) / 8, 325, every), { busy: [from, ms] })
          const by = surge(r, from + ms + 8)
          assert.ok(by < 0.6, `events every ${every}, busy ${ms} ms at ${from}: sped up by ${by.toFixed(1)}`)
          rested(r, 'a busy page')
        }
      }
    }
  })
  test('a flick whose events wander is still one glide', () => {
    let seed = 5
    const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (let n = 0; n < 1500; n++) {
      let last = 0
      const list = flick(12 + (n % 40), 325, 16.7).map((e) => { last = Math.max(last + 1, Math.round(e.t + (rnd() * 2 - 1) * 3)); return { ...e, t: last } })
      assert.ok(!run(list).again, `flick ${n}: the momentum was taken for fingers`)
    }
  })
  test('an album picked during the momentum is reached, touch or not', () => {
    for (const [from, ms] of [[1400, 0], [1400, 60]]) {
      const list = flick(16)
      const r = run(ms ? list : until(list, from + 60), { do: [[from, (e) => { e.glideTo(e.target + 8) }]], ...(ms ? { busy: [from + 20, ms] as [number, number] } : {}) })
      const plain = run(list).e.position
      assert.equal(r.e.position, plain + 8, ms ? 'a busy page' : 'a touch')
      rested(r, 'a pick')
    }
  })
  test('a key right after the page stalled does not jump the row', () => {
    for (const stall of [60, 150, 300]) {
      const r = run(evs(Array(40).fill(12), 8), { stall: [1200, stall], do: [[1200 + stall, (e) => { e.glideTo(e.target + 5) }]] })
      const most = Math.max(...r.path.slice(1).map((x, i) => Math.abs(x.p - r.path[i].p)))
      assert.ok(most < 0.9, `${stall} ms: ${most.toFixed(2)} covers in a frame`)
    }
  })
})

describe('always comes to rest', () => {
  test('⌘ in the middle of a swipe', () => {
    const list = flick(24).map((e, i) => ({ ...e, cmd: i >= 14 }))
    rested(run(list), '⌘')
  })
  test('a swipe that turns: the other axis is not the row’s, and does not hold it', () => {
    rested(run([...evs([8, 10, 12, 10], 8), ...evs(Array(60).fill(3), 16, 1032).map((e) => ({ ...e, y: true }))]), 'a turn')
  })
  test('a page that stalled, then one more pixel', () => rested(run([...evs([8, 10, 12, 10], 8), { d: 1, t: 1400 }]), 'a stall'))
  test('one album, or none', () => {
    assert.equal(run(flick(20), { count: 1, start: 0 }).e.position, 0)
    assert.equal(run(flick(20), { count: 0, start: 0 }).e.position, 0)
  })
  test('Reduce Motion', () => rested(run(flick(20), { still: true }), 'still'))
})

describe('something else takes the row', () => {
  test('an arrow key during the momentum wins; the fingers get it back', () => {
    const f = flick(24)
    const key: [number, (e: Engine) => void] = [1150, (e) => { e.glideTo(50) }]
    assert.equal(run(f, { do: [key] }).e.position, 50)
    const again = evs(Array(20).fill(24), 8, 1400)
    assert.ok(run([...f.filter((e) => e.t < 1400), ...again], { do: [key] }).e.position > 53)
  })
  test('a press as the swipe settles can still drag the row', () => {
    const swipe = evs([10, 12, 12, 10], 8)
    const grab: [number, (e: Engine) => void][] = [[1040, (e) => { e.dragStart(600, 1040) }]]
    for (let i = 1; i <= 30; i++) grab.push([1200 + i * 8, (e) => { e.dragMove(600 - i * 8, 1200 + i * 8) }])
    grab.push([1700, (e) => { e.dragEnd(1700) }])
    const r = run(swipe, { do: grab })
    assert.ok(r.e.position >= START + 4, `at ${r.e.position}`)
    rested(r, 'a grab')
  })
  test('a press that never moves, let go after the covers stopped, still tells the list', () => {
    const r = run(evs([40], 1), { do: [[1100, (e) => { e.dragStart(10, 1100) }], [2400, (e) => { e.dragEnd(2400) }]] })
    rested(r, 'a held press')
  })
})

describe('where it settles', () => {
  test('a throw lands where it would have stopped, always ahead of the row', () => {
    assert.equal(tossLanding(10, 4.3, 100), 14)
    assert.equal(tossLanding(10.4, 0.3, 100), 11)
    assert.equal(tossLanding(10.9, 0.3, 100), 12)
    assert.equal(tossLanding(10.6, -0.3, 100), 10)
    assert.equal(tossLanding(97, 9, 100), 99)
    assert.equal(tossLanding(2, -9, 100), 0)
    assert.equal(tossLanding(0, 3, 0), 0)
  })
  test('the nearest cover; a short swipe moves one; a brush of the fingers does not', () => {
    assert.equal(scrollLanding(7.3, 3, 100), 7)
    assert.equal(scrollLanding(7.4, 3, 100), 8)
    assert.equal(scrollLanding(2.6, 7, 100), 2)
    assert.equal(scrollLanding(6.8, 3, 100), 7)
    assert.equal(scrollLanding(5.3, 5, 100), 6)
    assert.equal(scrollLanding(4.7, 5, 100), 4)
    assert.equal(scrollLanding(5.1, 5, 100), 5)
    assert.equal(scrollLanding(99.4, 99, 100), 99)
    assert.equal(scrollLanding(0, 0, 0), 0)
  })
})

describe('nothing in the way of a frame (source locks)', () => {
  const read = (p: string): string => readFileSync(new URL(`../../renderer/${p}`, import.meta.url), 'utf8')
  test('the row is drawn by the even clock', () => {
    assert.match(read('utils/coverFlowEngine.ts'), /const now = this\.clock\.tick\(given\)/)
  })
  test('a passing title holds still', () => {
    const css = read('styles/coverflow.css')
    const caption = css.slice(css.indexOf('.coverflow-caption {'), css.indexOf('.coverflow-caption-title {'))
    assert.ok(caption.length > 100)
    assert.doesNotMatch(caption, /animation:|transition:/)
    assert.match(read('views/CoverFlowView.tsx'), /<div className="coverflow-caption">/)
  })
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
  test('the list keeps its place when it moved the covers, Reduce Motion too', () => {
    const src = read('views/CoverFlowView.tsx')
    assert.match(src, /onRestRef\.current = \(i\) => showAlbumRows\(i, origin\.current === 'covers'\)/)
  })
})
