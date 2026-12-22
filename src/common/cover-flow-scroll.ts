/**
 * The library's Cover Flow under a wheel, a thumb wheel or a trackpad (2026-12-21; Jake, on
 * swipes that moved whole covers at a time: "jumpy and weak"). The row moves with the fingers,
 * any part of a cover, and comes to rest on one:
 *
 *   notch   an event with no other within NOTCH_MS either side is a click of a mouse wheel:
 *           one cover, whatever its size.
 *   stream  anything closer together (a trackpad, a smooth-scrolling mouse) moves the row by its
 *           pixels, PX_PER_COVER to a cover. Every event moves it: none is ever thrown away.
 *   coast   the Mac keeps sending a flick's momentum, slower and slower, for a second or more, and
 *           doesn't say so. When a stream that was fast enough to be a flick is slowing, how far it has left is known (it fades at a
 *           fixed rate), so each step is made a little longer or shorter and the momentum itself
 *           ends on a cover, or eases into the end of the row. Its last pixels say nothing about
 *           how many are left, so they carry the row the rest of the way as they come. Fingers that are only slowing down
 *           to aim still have the row: their steps count too.
 *   rest    REST_MS of quiet and the row settles on the nearest cover; after a flick, on the next
 *           one along unless it is only just past one.
 *
 * If something else takes the row mid-stream (an arrow key, a click), what is left of the momentum
 * is ignored until the fingers come back. Either axis moves the covers; a gesture keeps the axis it
 * started on. Pure: no DOM, no clock. useCoverFlowScroll feeds it events and calls quiet() at `at`
 * when none came first.
 */
import type { WheelSample } from './cover-flow-wheel.ts'

export const PX_PER_COVER = 80
export const NOTCH_MS = 40
export const REST_MS = 90
/** A lone event smaller than this is a touch, not a notch (a slow Mac notch is 4 px). */
const NOTCH_MIN_PX = 3.5
const LINE_PX = 40
const PAGE_PX = 800
/** Speed, and whether it is falling, are read over this much of the stream, in two halves. */
const LOOK_MS = 100
/** Momentum loses 1/e of its speed in about this long; each flick's own is read as it slows. */
const COAST_MS = 325
const COAST_MIN = 220
const COAST_MAX = 550
/** A half this much slower than the one before it is slowing (momentum: 0.86). */
const SLOWING = 0.94
/** Only a stream that got this fast can be a flick (px/ms); a slow drag is always just the fingers. */
const FLICK_SPEED = 0.45
/** No new low for this long, or this much faster than the lowest: it is the fingers again. Events come
 *  unevenly, so the lowest speed so far is the measure, never one half of a moment against the other. */
const STEADY_MS = 240
const QUICKER = 1.5
const QUICKER_BY = 0.1
/** A flick's momentum is spent this long after it was last fast. */
const SPENT_MS = 1400
/** The most a flick may slide back to its cover. */
const SLIDE_BACK = 0.12
/** Momentum's last pixels: events this small, for no longer than LAST_MS, nor HOLD_MS once there. */
const LAST_PX = 2
const LAST_MS = 600
const HOLD_MS = 120
/** How far a coasting step may be bent. */
const STEP_MIN = 0.5
const STEP_MAX = 1.6
/** The fingers are back when an ignored event is this much bigger than the momentum had come down to. */
const BACK_RATIO = 1.5
const BACK_PX = 2

/** The row, as the event finds it. */
export interface FlowRow {
  position: number
  count: number
  /** The last thing to move it was this stream. */
  held: boolean
}

export interface ScrollAnswer {
  /** Whole covers to step (mouse notches). */
  step: number
  /** Covers to move the row by, any fraction. */
  move: number
  /** The stream is over: settle on a cover. Comes before `step` and `move`. */
  settle: boolean
  /** With settle: the way a flick was going (1, -1), 0 for fingers that just stopped. */
  onward: number
  /** preventDefault: the covers own the wheel over them. */
  consume: boolean
  /** Call quiet() at this time (event clock) unless another event comes first. */
  at: number | null
}

export interface FlowScroll {
  push(sample: WheelSample, row: FlowRow): ScrollAnswer
  quiet(now: number): ScrollAnswer
}

interface Gesture {
  axis: 'x' | 'y'
  lastT: number
  /** The first event, until a second says what it was. */
  pending: number | null
  moved: boolean
  recent: { t: number; d: number }[]
  /** It has been fast enough to be a flick. */
  flick: boolean
  /** That flick is slowing: its momentum is what comes. */
  coasting: boolean
  /** The last time it was. */
  fastAt: number | null
  /** Its lowest speed since it began slowing, and when. */
  low: number
  slowedAt: number
  /** The cover the momentum is being brought to. */
  goal: number | null
  /** The rate it is slowing at, summed over the readings so far (1/ms). */
  fade: { sum: number; n: number }
  /** Its last pixels: since when, and how fast they close on the goal (1/e of the way in `ms`). */
  last: { since: number; ms: number; there: number | null } | null
  /** Something else took the row: how small the momentum has come down to since. */
  ignoring: number | null
}

const fin = (n: number): number => (Number.isFinite(n) ? n : 0)

export function createFlowScroll(): FlowScroll {
  let g: Gesture | null = null
  const answer = (a: Partial<ScrollAnswer>): ScrollAnswer => ({ step: 0, move: 0, settle: false, onward: 0, consume: true, at: null, ...a })
  const notch = (d: number): number => (Math.abs(d) >= NOTCH_MIN_PX ? Math.sign(d) : 0)
  const restAt = (): number | null => (!g ? null : g.lastT + (g.pending !== null ? NOTCH_MS : REST_MS))
  /** The gesture is over: what it leaves to do. */
  const finish = (): Partial<ScrollAnswer> => {
    const was = g
    g = null
    if (!was) return {}
    if (was.pending !== null) return { step: notch(was.pending) }
    const onward = was.fastAt !== null && was.lastT - was.fastAt < SPENT_MS ? Math.sign(was.recent[was.recent.length - 1]?.d ?? 0) : 0
    return { settle: was.moved && was.ignoring === null, onward }
  }

  /** The fingers have it. */
  const hand = (s: Gesture): void => {
    s.coasting = false
    s.low = Infinity
    s.goal = null
    s.fade = { sum: 0, n: 0 }
    s.last = null
  }

  /** How many covers this event moves the row. */
  const feed = (s: Gesture, d: number, t: number, row: FlowRow): number => {
    const dir = Math.sign(d)
    const size = Math.abs(d)
    if (s.moved && s.ignoring === null && !row.held) s.ignoring = Math.abs(s.recent[s.recent.length - 1]?.d ?? size)
    const last = s.recent[s.recent.length - 1]
    if (last && Math.sign(last.d) !== dir) {
      s.recent = []
      s.flick = false
      s.fastAt = null
      hand(s)
      s.ignoring = null
    }
    if (s.ignoring !== null) {
      if (size <= s.ignoring * BACK_RATIO + BACK_PX) {
        s.ignoring = Math.min(s.ignoring, size)
        s.recent = [{ t, d }]
        return 0
      }
      s.ignoring = null
      s.recent = []
    }
    s.moved = true
    s.recent.push({ t, d })
    while (s.recent.length > 1 && t - s.recent[0].t > LOOK_MS) s.recent.shift()
    const move = d / PX_PER_COVER
    const span = t - s.recent[0].t
    if (span < LOOK_MS / 2) return move

    // Two halves of the last moment, each by the time it covers.
    const mid = s.recent[0].t + span / 2
    let before = 0
    let after = 0
    for (const r of s.recent.slice(1)) { if (r.t <= mid) before += Math.abs(r.d); else after += Math.abs(r.d) }
    const pxPerMs = after / (span / 2)
    if (pxPerMs >= FLICK_SPEED) { s.flick = true; s.fastAt = t }
    if (s.flick && after <= before * SLOWING && (!s.coasting || pxPerMs <= s.low * SLOWING)) {
      s.coasting = true
      s.low = pxPerMs
      s.slowedAt = t
    }
    // Momentum never grows again.
    if (s.last && size > LAST_PX) { s.flick = pxPerMs >= FLICK_SPEED; hand(s) }
    if (s.last && (t - s.last.since > LAST_MS || (s.last.there !== null && t - s.last.there > HOLD_MS))) {
      // Momentum would have ended by now: these are the fingers, slowly.
      s.flick = false
      hand(s)
    }
    if (!s.last && s.coasting && (t - s.slowedAt > STEADY_MS || pxPerMs > s.low * QUICKER + QUICKER_BY)) {
      s.flick = pxPerMs >= FLICK_SPEED
      hand(s)
    }
    if (!s.coasting) return move
    if (after > 0 && before > after && size > LAST_PX) s.fade = { sum: s.fade.sum + Math.log(before / after) / (span / 2), n: s.fade.n + 1 }
    const coast = s.fade.n < 4 ? COAST_MS : Math.max(COAST_MIN, Math.min(COAST_MAX, s.fade.n / s.fade.sum))

    const speed = pxPerMs / PX_PER_COVER
    const clamp = (i: number): number => Math.max(0, Math.min(row.count - 1, i))
    const left = dir * (Math.abs(move) + speed * coast)
    const end = row.position + left
    if (s.last === null) {
      if (s.goal === null || dir * (s.goal - row.position) <= 0 || Math.abs(s.goal - end) > 0.8) s.goal = clamp(Math.round(end))
      if (size <= LAST_PX && s.fade.n >= 4) s.last = { since: t, ms: Math.max(60, Math.min(250, Math.abs(s.goal - row.position) / speed)), there: null }
    }
    const toGoal = (s.goal ?? row.position) - row.position
    if (s.last) {
      if (Math.abs(toGoal) < 0.03) s.last.there ??= t
      return toGoal * (1 - Math.exp(-(t - s.lastT) / s.last.ms))
    }
    return move * Math.max(clamp(end) !== end ? 0 : STEP_MIN, Math.min(STEP_MAX, toGoal / left))
  }

  return {
    push(sample, row) {
      // A zoom is not ours, but a swipe it interrupts still has to come to rest.
      if (sample.ctrlKey || sample.metaKey) return answer({ consume: false, at: restAt() })
      const k = sample.deltaMode === 1 ? LINE_PX : sample.deltaMode === 2 ? PAGE_PX : 1
      let dx = fin(sample.deltaX) * k
      let dy = fin(sample.deltaY) * k
      if (sample.shiftKey && dx === 0) { dx = dy; dy = 0 }
      const t = fin(sample.timeStamp)
      const at = restAt()
      const over = at !== null && t >= at ? finish() : {}
      if (!g) {
        if (dx === 0 && dy === 0) return answer(over)
        const axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
        g = { axis, lastT: t, pending: axis === 'x' ? dx : dy, moved: false, recent: [], flick: false, coasting: false, fastAt: null, low: Infinity, slowedAt: 0, goal: null, fade: { sum: 0, n: 0 }, last: null, ignoring: null }
        return answer({ ...over, at: restAt() })
      }
      const d = g.axis === 'x' ? dx : dy
      if (d === 0) return answer({ at: restAt() })
      let move = 0
      if (g.pending !== null) {
        // A neighbour inside NOTCH_MS: fingers, not clicks.
        const first = g.pending
        g.pending = null
        g.recent.push({ t: g.lastT, d: first })
        move = first / PX_PER_COVER
      }
      move += feed(g, d, t, row)
      g.lastT = t
      return answer({ move, at: restAt() })
    },
    quiet(now) {
      const at = restAt()
      if (at === null) return answer({})
      return now < at ? answer({ at }) : answer(finish())
    },
  }
}

/** The cover a stream that began on `from` settles on: the nearest, but at least one along once the
 *  row has clearly left it (a short swipe is never undone), and the next one the way a flick was
 *  going (`onward`), so a flick doesn't slide back. */
export function scrollLanding(position: number, from: number, count: number, onward = 0): number {
  if (count <= 0) return 0
  const past = onward * (position - Math.round(position))
  const near = Math.round(position) + (past > SLIDE_BACK ? onward : 0)
  const off = position - from
  const at = near === from && Math.abs(off) > 0.2 ? from + Math.sign(off) : near
  return Math.max(0, Math.min(count - 1, at))
}
