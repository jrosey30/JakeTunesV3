// Cover Flow's stage (src/common/cover-flow-stage.ts): the classic iTunes
// side-scroll. Every cover's place for any position, whole or between two
// covers mid-glide; which covers are drawn; the glide on the app's one curve;
// a fling; the ends; the scroll bar under the covers.
//
// Jake, 2026-12-13, on the jukebox arc: "this is dumb. we should just have
// normal cover flow....better graphics wise though. smooth flowing."
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  coverFlowGeometry, coverPose, coverTransform, coverWindow, visibleSides,
  cubicBezier, parseCubicBezier, startGlide, glideAt, flingTarget, rubberBand,
  dragVelocity, scrollbarThumb, positionAtScrollbar, type CoverFlowGeometry,
} from '../../common/cover-flow-stage.ts'

const G: CoverFlowGeometry = coverFlowGeometry(1000, 300)

describe('coverFlowGeometry', () => {
  test('the cover is sized from the band\'s height and sits near its top', () => {
    assert.ok(G.size >= 150 && G.size <= 200, `size ${G.size}`)
    assert.ok(G.top > 0 && G.top + G.size < 300 * 0.8, 'room under the cover for its reflection and the title')
  })
  test('side covers are turned 60-70 degrees and sit behind the centre one', () => {
    assert.ok(G.angle >= 60 && G.angle <= 70)
    assert.ok(G.depth > 0)
  })
  test('the first side cover clears the centre one; the rest overlap like records', () => {
    assert.ok(G.sideGap > G.size / 2)
    assert.ok(G.spacing < G.size * Math.cos((G.angle * Math.PI) / 180), 'neighbours overlap')
  })
  test('a wider band shows more covers each way, never fewer than 3 or more than 12', () => {
    const narrow = coverFlowGeometry(600, 300).sides
    const wide = coverFlowGeometry(1600, 300).sides
    assert.ok(narrow >= 3 && wide <= 12 && wide > narrow, `${narrow} → ${wide}`)
    assert.ok(G.sides >= 4, `a 1000 px band shows ${G.sides} each way`)
  })
  test('odd sizes never break it', () => {
    for (const [w, h] of [[0, 0], [-5, 300], [Number.NaN, Number.NaN], [100000, 5]]) {
      const g = coverFlowGeometry(w, h)
      for (const v of Object.values(g)) assert.ok(Number.isFinite(v), `${w}×${h}: ${JSON.stringify(g)}`)
      assert.ok(g.size > 0 && g.sides >= 1)
    }
  })
})

describe('coverPose: the centre cover', () => {
  const c = coverPose(0, G)
  test('faces you, flat, in the middle, in front of everything', () => {
    assert.equal(c.x, 0)
    assert.equal(c.z, 0)
    assert.equal(c.rotateY, 0)
    assert.equal(c.scale, 1)
    assert.equal(c.opacity, 1)
    assert.equal(c.shade, 0)
    for (const o of [-3, -1, -0.4, 0.4, 1, 3]) assert.ok(c.zIndex > coverPose(o, G).zIndex, `above ${o}`)
  })
  test('is the largest: every side cover sits further back', () => {
    for (const o of [-5, -1, 1, 5]) assert.ok(coverPose(o, G).z < c.z)
  })
})

describe('coverPose: side covers', () => {
  test('left and right are mirror images, turned toward the centre', () => {
    for (const o of [0.3, 1, 2, 4.5]) {
      const l = coverPose(-o, G)
      const r = coverPose(o, G)
      assert.equal(l.x, -r.x)
      assert.equal(l.rotateY, -r.rotateY)
      assert.equal(l.z, r.z)
      assert.equal(l.zIndex, r.zIndex)
    }
    // Left covers face right (positive rotateY), right covers face left.
    assert.equal(coverPose(-1, G).rotateY, G.angle)
    assert.equal(coverPose(1, G).rotateY, -G.angle)
  })
  test('the first side cover is sideGap out; each further one spacing more', () => {
    assert.equal(coverPose(1, G).x, G.sideGap)
    assert.equal(coverPose(2, G).x, G.sideGap + G.spacing)
    assert.equal(coverPose(-4, G).x, -(G.sideGap + 3 * G.spacing))
  })
  test('every side cover is turned the same and sits at the same depth', () => {
    for (const o of [1, 2, 3, 6]) {
      assert.equal(coverPose(o, G).rotateY, -G.angle)
      assert.equal(coverPose(o, G).z, -G.depth)
    }
  })
  test('nearer the centre is always drawn on top (the row overlaps outward)', () => {
    for (let o = 0; o < 10; o += 0.25) assert.ok(coverPose(o, G).zIndex > coverPose(o + 0.5, G).zIndex, `${o}`)
  })
  test('covers past the last visible one fade out over one step, then are gone', () => {
    assert.equal(coverPose(G.sides, G).opacity, 1)
    assert.ok(coverPose(G.sides + 0.5, G).opacity > 0 && coverPose(G.sides + 0.5, G).opacity < 1)
    assert.equal(coverPose(G.sides + 1, G).opacity, 0)
    assert.equal(coverPose(-(G.sides + 3), G).opacity, 0)
  })
  test('side covers are darker than the centre one, the same on both sides', () => {
    assert.ok(coverPose(1, G).shade > 0.15)
    assert.equal(coverPose(-2, G).shade, coverPose(2, G).shade)
  })
})

describe('coverPose between two covers (mid-glide)', () => {
  test('every value moves continuously: no jump anywhere from −10 to +10', () => {
    const d = 0.01
    let prev = coverPose(-10, G)
    for (let o = -10 + d; o <= 10; o += d) {
      const p = coverPose(o, G)
      assert.ok(Math.abs(p.x - prev.x) <= G.sideGap * d * 1.01 + 1e-9, `x jumps at ${o.toFixed(2)}`)
      assert.ok(Math.abs(p.z - prev.z) <= G.depth * d * 1.6, `z jumps at ${o.toFixed(2)}`)
      assert.ok(Math.abs(p.rotateY - prev.rotateY) <= G.angle * d * 1.6, `rotateY jumps at ${o.toFixed(2)}`)
      assert.ok(Math.abs(p.opacity - prev.opacity) <= d * 1.01 + 1e-9, `opacity jumps at ${o.toFixed(2)}`)
      assert.ok(Math.abs(p.shade - prev.shade) <= 0.02, `shade jumps at ${o.toFixed(2)}`)
      prev = p
    }
  })
  test('x only ever increases with the offset (the row never folds back on itself)', () => {
    let prev = -Infinity
    for (let o = -8; o <= 8; o += 0.05) {
      const x = coverPose(o, G).x
      assert.ok(x > prev, `${o}`)
      prev = x
    }
  })
  test('half-way to the centre, a cover is half turned', () => {
    const p = coverPose(0.5, G)
    assert.ok(Math.abs(p.rotateY + G.angle / 2) < 0.01)
    assert.ok(p.x > 0 && p.x < G.sideGap)
  })
})

describe('the next cover is beside the centre one, never below it', () => {
  test('no pose moves a cover up or down, or tips it forward or back', () => {
    for (let o = -6; o <= 6; o += 0.5) {
      const t = coverTransform(coverPose(o, G))
      assert.doesNotMatch(t, /translateY|rotateX|rotateZ|skew/, t)
      assert.match(t, /^translate3d\([-\d.]+px, 0px, [-\d.]+px\) rotateY\([-\d.]+deg\) scale\([\d.]+\)$/, t)
    }
  })
  test('the next and previous covers are out to the side of the centre cover', () => {
    assert.ok(coverPose(1, G).x - G.size / 2 * Math.cos(G.angle * Math.PI / 180) >= G.size / 2 - 1)
  })
})

describe('coverWindow: only covers near the centre are drawn', () => {
  test('a 4,000-album list draws a few dozen, around the position', () => {
    const w = coverWindow(2000, 4000, 10)
    assert.deepEqual(w, { from: 1990, to: 2011 })
    assert.ok(w.to - w.from <= 21)
  })
  test('between two covers it holds both sides', () => {
    assert.deepEqual(coverWindow(5.4, 100, 3), { from: 2, to: 10 })
  })
  test('clamped at the ends; empty list, nothing', () => {
    assert.deepEqual(coverWindow(0, 4000, 10), { from: 0, to: 11 })
    assert.deepEqual(coverWindow(3999, 4000, 10), { from: 3989, to: 4000 })
    assert.deepEqual(coverWindow(-0.3, 5, 10), { from: 0, to: 5 })
    assert.deepEqual(coverWindow(3, 0, 10), { from: 0, to: 0 })
    assert.deepEqual(coverWindow(Number.NaN, 10, 2), { from: 0, to: 3 })
  })
  test('visibleSides: the window reaches past the visible covers so new ones are already there', () => {
    assert.ok(visibleSides(G) > G.sides)
  })
})

describe('the glide: the app\'s one curve, slow speed', () => {
  const ease = cubicBezier(0.22, 1, 0.36, 1)
  test('the curve starts at 0, ends at 1, never goes back, and is mostly done early', () => {
    assert.equal(ease(0), 0)
    assert.equal(ease(1), 1)
    let prev = 0
    for (let t = 0.01; t <= 1; t += 0.01) {
      const v = ease(t)
      assert.ok(v >= prev - 1e-9)
      prev = v
    }
    assert.ok(ease(0.3) > 0.6, `ease-out: ${ease(0.3)}`)
  })
  test('parseCubicBezier reads motion.ts MOTION_EASE', () => {
    assert.deepEqual(parseCubicBezier('cubic-bezier(0.22, 1, 0.36, 1)'), [0.22, 1, 0.36, 1])
    assert.equal(parseCubicBezier('ease-out'), null)
  })
  test('from → to over the duration', () => {
    const g = startGlide(3, 7, 1000, 560)
    assert.deepEqual(glideAt(g, 1000, ease), { position: 3, done: false })
    const mid = glideAt(g, 1280, ease)
    assert.ok(mid.position > 5 && mid.position < 7 && !mid.done)
    assert.deepEqual(glideAt(g, 1560, ease), { position: 7, done: true })
    assert.deepEqual(glideAt(g, 9999, ease), { position: 7, done: true })
  })
  test('a new target mid-glide starts from where the covers ARE (no jump)', () => {
    const g = startGlide(3, 7, 1000, 560)
    const here = glideAt(g, 1100, ease).position
    const g2 = startGlide(here, 9, 1100, 560)
    assert.equal(glideAt(g2, 1100, ease).position, here)
  })
  test('Reduce Motion (duration 0): the covers are just there', () => {
    assert.deepEqual(glideAt(startGlide(3, 7, 1000, 0), 1000, ease), { position: 7, done: true })
  })
})

describe('drag, fling and the ends', () => {
  test('a still release lands on the nearest cover', () => {
    assert.equal(flingTarget(4.4, 0, 100), 4)
    assert.equal(flingTarget(4.6, 0, 100), 5)
  })
  test('a fast release carries on the way it was going, further the faster', () => {
    const slow = flingTarget(10, 8, 100)
    const fast = flingTarget(10, 30, 100)
    assert.ok(slow > 10 && fast > slow, `${slow} ${fast}`)
    assert.ok(flingTarget(10, -30, 100) < 10)
  })
  test('even the hardest throw carries a screenful or so, never hundreds', () => {
    const far = flingTarget(100, 5000, 4000)
    assert.ok(far > 110 && far <= 125, `${far}`)
    assert.ok(flingTarget(100, -5000, 4000) >= 75)
  })
  test('a fling stops at the ends', () => {
    assert.equal(flingTarget(98, 500, 100), 99)
    assert.equal(flingTarget(1, -500, 100), 0)
    assert.equal(flingTarget(1, Number.NaN, 0), 0)
  })
  test('past either end the row gives a little, never more than half a cover', () => {
    assert.equal(rubberBand(5, 10), 5)
    assert.ok(rubberBand(-3, 10) < 0 && rubberBand(-3, 10) > -0.5)
    assert.ok(rubberBand(15, 10) > 9 && rubberBand(15, 10) < 9.5)
    assert.ok(rubberBand(-1, 10) > rubberBand(-3, 10), 'further out gives a little more')
  })
  test('dragVelocity: covers per second over the last 100 ms of the drag', () => {
    const s = [{ t: 0, p: 0 }, { t: 900, p: 1 }, { t: 950, p: 2 }, { t: 1000, p: 3 }]
    assert.equal(dragVelocity(s, 1000), 20)
    assert.equal(dragVelocity([{ t: 0, p: 0 }], 0), 0)
    assert.equal(dragVelocity([{ t: 0, p: 0 }, { t: 10, p: 5 }], 500), 0, 'a drag held still before release is no fling')
  })
})

describe('the scroll bar under the covers', () => {
  test('the thumb runs from the left end to the right end', () => {
    assert.equal(scrollbarThumb(0, 100, 400, 5).left, 0)
    const end = scrollbarThumb(99, 100, 400, 5)
    assert.equal(end.left + end.width, 400)
  })
  test('the thumb shows how much of the set is on screen, never too small to grab', () => {
    assert.equal(scrollbarThumb(0, 11, 400, 5).width, 400)
    assert.equal(scrollbarThumb(0, 4000, 400, 5).width, 28)
  })
  test('positionAtScrollbar is the thumb run backwards', () => {
    for (const p of [0, 13.5, 50, 99]) {
      const th = scrollbarThumb(p, 100, 400, 5)
      assert.ok(Math.abs(positionAtScrollbar(th.left + th.width / 2, 100, 400, 5) - p) < 1e-9, `${p}`)
    }
    assert.equal(positionAtScrollbar(-50, 100, 400, 5), 0)
    assert.equal(positionAtScrollbar(9999, 100, 400, 5), 99)
  })
})
