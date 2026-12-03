/**
 * Putting a page back where it was when its content comes late (renderer/scrollRestore.ts,
 * Project Fluidity P1-4). The plan is driven frame by frame over a fake scroller whose content
 * arrives on a clock, the way hooks/useScrollPersistence.ts drives it over a real one.
 *
 * In the rig before this (scenarios/scroll-restore.mjs): the Record Shop relaunched with its feed
 * 1.5 s late painted at 0 and jumped to 2000; Page Up pressed while it waited was overruled when
 * the feed landed.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { correctedReserve, initialReserve, isSubjectKey, keysToForget, planRestore, RESTORE_WAIT_MS, SUBJECT_KEYS_KEPT } from '../../renderer/scrollRestore.ts'

/** A scroller: content height over time, the room added under it, and the browser's clamp. */
function scroller(o: { clientHeight: number; contentAt: (t: number) => number; reserveCounts?: boolean }) {
  let reserve = 0
  let top = 0
  let t = 0
  const counts = o.reserveCounts ?? true
  const scrollHeight = (): number => Math.max(o.clientHeight, o.contentAt(t) + (counts ? reserve : 0))
  const clamp = (): void => { top = Math.max(0, Math.min(top, scrollHeight() - o.clientHeight)) }
  return {
    get top() { return top },
    get reserve() { return reserve },
    scrollHeight,
    clientHeight: o.clientHeight,
    setReserve(px: number) { reserve = px; clamp() },
    scrollTo(px: number) { top = px; clamp() },
    /** the hand scrolls by dy */
    hand(dy: number) { top += dy; clamp() },
    advance(ms: number) { t += ms; clamp() },
    get t() { return t },
  }
}

/** The hook's restore, over the fake: the mount, then one plan per 16 ms frame. */
function restore(el: ReturnType<typeof scroller>, target: number, script: Record<number, (el: ReturnType<typeof scroller>) => void> = {}) {
  const frames: Array<{ t: number; top: number; reserve: number }> = []
  el.scrollTo(target)
  if (Math.abs(el.top - target) <= 2) return { frames: [{ t: 0, top: el.top, reserve: 0 }], firstTop: el.top, tookOver: false }
  let reserve = initialReserve(target, el.scrollHeight(), el.clientHeight)
  el.setReserve(reserve)
  const measured = correctedReserve(reserve, target, el.scrollHeight(), el.clientHeight)
  if (measured !== reserve) { reserve = measured; el.setReserve(reserve) }
  el.scrollTo(target)
  const firstTop = el.top
  frames.push({ t: 0, top: el.top, reserve })
  let tookOver = false
  const reserves: number[] = [reserve]
  for (let i = 0; i < 400; i++) {
    el.advance(16)
    for (const [at, act] of Object.entries(script)) if (Number(at) > el.t - 16 && Number(at) <= el.t) { act(el); tookOver = true }
    // `natural` as the hook measures it: scrollHeight less the room it added
    const plan = planRestore(target, reserve, { natural: el.scrollHeight() - reserve, clientHeight: el.clientHeight, scrollTop: el.top, userTookOver: tookOver, expired: el.t > RESTORE_WAIT_MS })
    if (plan.reserve !== reserve) { reserve = plan.reserve; el.setReserve(reserve) }
    reserves.push(reserve)
    if (plan.scrollTo !== null) el.scrollTo(plan.scrollTo)
    frames.push({ t: el.t, top: el.top, reserve })
    if (plan.done) break
  }
  return { frames, firstTop, tookOver, reserves }
}

/** Every move of the page no hand made. */
const unasked = (frames: Array<{ t: number; top: number }>, handAt: number[] = []) =>
  frames.slice(1).filter((f, i) => Math.abs(f.top - frames[i].top) > 2 && !handAt.some((h) => f.t >= h && f.t < h + 16))

describe('a page whose content comes late', () => {
  const late = (ms: number, height: number) => (t: number) => (t >= ms ? height : 627)

  test('its first frame is already at the remembered position, and nothing moves when the content lands', () => {
    const el = scroller({ clientHeight: 627, contentAt: late(1500, 3201) })
    const r = restore(el, 2000)
    assert.equal(r.firstTop, 2000)
    assert.deepEqual(unasked(r.frames), [])
    const last = r.frames[r.frames.length - 1]
    assert.equal(last.top, 2000)
    assert.equal(last.reserve, 0, 'the room is gone once the content is tall enough')
    assert.ok(last.t >= 1500 && last.t < 1600, `ends as soon as the content lands (${last.t} ms)`)
  })

  test('a page shorter than its window while it loads: the room is measured again and lands it', () => {
    // the browser reports the window's height (627) for a 300 px page, so the first guess is short
    const el = scroller({ clientHeight: 627, contentAt: (t) => (t >= 1500 ? 3201 : 300) })
    const r = restore(el, 2000)
    assert.equal(r.firstTop, 2000)
    assert.equal(r.frames[0].reserve, 2327)
    assert.deepEqual(unasked(r.frames), [])
    assert.equal(r.frames[r.frames.length - 1].top, 2000)
  })

  test('content that comes in pieces: the room shrinks as it grows and never grows back', () => {
    const el = scroller({ clientHeight: 600, contentAt: (t) => Math.min(3000, 600 + Math.floor(t / 200) * 300) })
    const r = restore(el, 2000)
    assert.equal(r.firstTop, 2000)
    assert.deepEqual(unasked(r.frames), [])
    for (let i = 1; i < r.reserves!.length; i++) assert.ok(r.reserves![i] <= r.reserves![i - 1], 'the room never grows')
    assert.equal(r.frames[r.frames.length - 1].top, 2000)
  })

  test('the wheel while it waits: the page stays where the hand put it when the content lands', () => {
    const el = scroller({ clientHeight: 627, contentAt: late(3000, 3201) })
    const r = restore(el, 2000, { 600: (s) => s.hand(-500) })
    assert.equal(r.firstTop, 2000)
    assert.deepEqual(unasked(r.frames, [600]), [])
    assert.equal(r.frames[r.frames.length - 1].top, 1500)
  })

  test('Page Up while it waits (a key anywhere): the same', () => {
    const el = scroller({ clientHeight: 627, contentAt: late(3000, 3201) })
    const r = restore(el, 2000, { 500: (s) => s.hand(-548), 620: (s) => s.hand(-548) })
    assert.deepEqual(unasked(r.frames, [500, 620]), [])
    assert.equal(r.frames[r.frames.length - 1].top, 2000 - 2 * 548)
  })

  test('a key that scrolls nothing (Space is play / pause): the position stays the remembered one', () => {
    const el = scroller({ clientHeight: 627, contentAt: late(1500, 3201) })
    const r = restore(el, 2000, { 300: () => undefined })
    assert.deepEqual(unasked(r.frames, [300]), [])
    assert.equal(r.frames[r.frames.length - 1].top, 2000)
  })

  test('after the hand moves, the room only keeps the hand\'s position reachable', () => {
    const el = scroller({ clientHeight: 627, contentAt: late(3000, 3201) })
    const r = restore(el, 2000, { 600: (s) => s.hand(-1500) })
    const after = r.frames.find((f) => f.t > 600)!
    assert.equal(after.top, 500)
    assert.equal(after.reserve, 500, 'room for 500 + 627 over a 627 page: 500 px, no more')
  })

  test('content that never comes: after 4 s the room goes (a shorter page is a shorter page)', () => {
    const el = scroller({ clientHeight: 627, contentAt: () => 627 })
    const r = restore(el, 2000)
    assert.equal(r.firstTop, 2000)
    const last = r.frames[r.frames.length - 1]
    assert.ok(last.t > RESTORE_WAIT_MS && last.t < RESTORE_WAIT_MS + 40)
    assert.equal(last.reserve, 0)
    assert.equal(last.top, 0, 'clamped by the browser once the room is gone')
  })

  test('a scroller that does not count the room: no runaway, the old re-apply still lands it', () => {
    const el = scroller({ clientHeight: 627, contentAt: late(1500, 3201), reserveCounts: false })
    const r = restore(el, 2000)
    assert.equal(r.firstTop, 0, 'no room, so the first frame is where it clamps (as before)')
    for (let i = 1; i < r.reserves!.length; i++) assert.ok(r.reserves![i] <= r.reserves![0], 'the room never grows past where it started')
    assert.equal(r.frames[r.frames.length - 1].top, 2000)
  })
})

describe('planRestore', () => {
  const f = (o: Partial<Parameters<typeof planRestore>[2]>) => ({ natural: 600, clientHeight: 600, scrollTop: 0, userTookOver: false, expired: false, ...o })
  test('expired: no room, nothing to do', () => {
    assert.deepEqual(planRestore(2000, 2000, f({ expired: true })), { reserve: 0, scrollTo: null, done: true })
  })
  test('holding: room for the target, the target re-applied if something moved it', () => {
    assert.deepEqual(planRestore(2000, 2000, f({ scrollTop: 1990 })), { reserve: 2000, scrollTo: 2000, done: false })
    assert.deepEqual(planRestore(2000, 2000, f({ scrollTop: 2000 })), { reserve: 2000, scrollTo: null, done: false })
  })
  test('the hand: never re-applied', () => {
    assert.deepEqual(planRestore(2000, 2000, f({ scrollTop: 1200, userTookOver: true })), { reserve: 1200, scrollTo: null, done: false })
    assert.deepEqual(planRestore(2000, 1200, f({ scrollTop: 1200, natural: 2000, userTookOver: true })), { reserve: 0, scrollTo: null, done: true })
  })
  test('correctedReserve makes up what the first guess missed, and leaves a good one alone', () => {
    assert.equal(correctedReserve(2000, 2000, 2300, 627), 2327)
    assert.equal(correctedReserve(2000, 2000, 2627, 627), 2000)
    assert.equal(correctedReserve(2000, 2000, 3000, 627), 2000)
  })
  test('initialReserve is what makes the target reachable now', () => {
    assert.equal(initialReserve(2000, 627, 627), 2000)
    assert.equal(initialReserve(2000, 3201, 627), 0)
    assert.equal(initialReserve(100.4, 600, 500), 1)
  })
})

describe('the remembered positions stay within bounds', () => {
  test('a page\'s own key is always kept; the oldest subject pages go first', () => {
    const keys = ['home', 'songs', ...Array.from({ length: SUBJECT_KEYS_KEPT + 5 }, (_, i) => `album-detail:${i}`), 'albums']
    const gone = keysToForget(keys)
    assert.deepEqual(gone, ['album-detail:0', 'album-detail:1', 'album-detail:2', 'album-detail:3', 'album-detail:4'])
    assert.equal(keysToForget(keys.filter((k) => !gone.includes(k))).length, 0)
  })
  test('under the cap nothing goes; fixed keys never count', () => {
    assert.deepEqual(keysToForget(['home', 'artist-detail:A', 'concerts-page'], 1), [])
    assert.equal(isSubjectKey('song-table:playlist-9'), true)
    assert.equal(isSubjectKey('genres-col-genre'), false)
  })
  test('today\'s map (145 entries, 2026-12-02) is well under the cap', () => {
    assert.ok(SUBJECT_KEYS_KEPT >= 2 * 130)
  })
})
