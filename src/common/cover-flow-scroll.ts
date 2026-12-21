/**
 * The library's Cover Flow under a wheel, a thumb wheel or a trackpad (2026-12-21; Jake, on
 * swipes that moved whole covers at a time: "jumpy and weak"). A swipe moves the row with the
 * fingers, any part of a cover, and lets go into a glide that ends on one:
 *
 *   notch   an event with no other within NOTCH_MS either side is a click of a mouse wheel:
 *           one cover, whatever its size.
 *   stream  anything closer together (a trackpad, a smooth-scrolling mouse) moves the row by its
 *           pixels, PX_PER_COVER to a cover.
 *   throw   the Mac keeps sending a flick's momentum, slower and slower, for a second or more.
 *           Once that tail is slow the row takes over at the speed it has and glides to a cover;
 *           what is left of the tail is dropped, unless the fingers come back (faster, or the
 *           other way).
 *   rest    REST_MS of quiet ends a stream that was never thrown: the row settles where it is.
 *
 * Either axis moves the covers; a gesture keeps the axis it started on. Pure: no DOM, no clock.
 * useCoverFlowScroll feeds it events and calls quiet() at `at` when none came first.
 */
import type { WheelSample } from './cover-flow-wheel.ts'

export const PX_PER_COVER = 80
export const NOTCH_MS = 40
export const REST_MS = 80
/** Quiet that ends a gesture (and frees its axis). */
const GESTURE_MS = 160
/** A lone event smaller than this is a twitch, not a notch (a slow Mac notch is ~4 px). */
const NOTCH_MIN_PX = 2
const LINE_PX = 40
const PAGE_PX = 800
/** Only a real flick is thrown: it got this fast, covers a second… */
const FLICK_SPEED = 5
/** …and its tail has come down to this, and to half its fastest. */
const TAIL_SPEED = 4
/** Speed is measured over this much of the stream. */
const SPEED_MS = 60
/** The fingers are back when an event is this much bigger than the tail was. */
const BACK_RATIO = 1.6
const BACK_PX = 3

export interface ScrollAnswer {
  /** Whole covers to step (mouse notches). */
  step: number
  /** Covers to move the row by, any fraction. */
  move: number
  /** Let go now, at this many covers a second (0: just settle); null: still held. */
  release: number | null
  /** preventDefault: the covers own the wheel over them. */
  consume: boolean
  /** Call quiet() at this time (event clock) unless another event comes first. */
  at: number | null
}

export interface FlowScroll {
  push(sample: WheelSample): ScrollAnswer
  quiet(now: number): ScrollAnswer
}

interface Gesture {
  axis: 'x' | 'y'
  lastT: number
  pending: { d: number; t: number } | null
  stream: boolean
  /** The stream's last SPEED_MS: when, and how far. */
  recent: { t: number; d: number }[]
  peak: number
  lastD: number
  /** The size of the event the row was thrown on; null while the fingers have it. */
  thrown: { dir: number; d: number } | null
}

const fin = (n: number): number => (Number.isFinite(n) ? n : 0)

export function createFlowScroll(): FlowScroll {
  let g: Gesture | null = null
  const answer = (a: Partial<ScrollAnswer>): ScrollAnswer => ({ step: 0, move: 0, release: null, consume: true, at: null, ...a })

  const notch = (s: Gesture): number => {
    const p = s.pending
    s.pending = null
    return p && Math.abs(p.d) >= NOTCH_MIN_PX ? Math.sign(p.d) : 0
  }

  const startStream = (s: Gesture): void => {
    s.stream = true
    s.recent = []
    s.peak = 0
    s.lastD = 0
    s.thrown = null
  }

  /** One stream event: how far it moves the row, and the speed it is thrown at if this is a flick's tail. */
  const feed = (s: Gesture, d: number, t: number): { move: number; release: number | null } => {
    const dir = Math.sign(d)
    const size = Math.abs(d)
    if (s.thrown) {
      if (dir === s.thrown.dir && size <= s.thrown.d * BACK_RATIO + BACK_PX) return { move: 0, release: null }
      startStream(s)
    }
    s.recent = s.recent.filter((r) => t - r.t < SPEED_MS)
    const since = s.recent.length > 0 ? t - s.recent[0].t : 0
    // Events between the first one and now, over the time they took.
    const speed = since > 0 ? Math.abs(s.recent.slice(1).reduce((a, r) => a + r.d, d)) / PX_PER_COVER / (since / 1000) : 0
    s.recent.push({ t, d })
    if (since >= SPEED_MS / 2) s.peak = Math.max(s.peak, speed)
    const slowing = size <= s.lastD
    s.lastD = size
    if (slowing && since >= SPEED_MS / 2 && s.peak >= FLICK_SPEED && speed <= TAIL_SPEED && speed <= s.peak / 2) {
      s.thrown = { dir, d: size }
      return { move: d / PX_PER_COVER, release: dir * speed }
    }
    return { move: d / PX_PER_COVER, release: null }
  }

  return {
    push(sample) {
      if (sample.ctrlKey || sample.metaKey) return answer({ consume: false, at: g?.pending ? g.pending.t + NOTCH_MS : null })
      const k = sample.deltaMode === 1 ? LINE_PX : sample.deltaMode === 2 ? PAGE_PX : 1
      let dx = fin(sample.deltaX) * k
      let dy = fin(sample.deltaY) * k
      if (sample.shiftKey && dx === 0) { dx = dy; dy = 0 }
      const t = fin(sample.timeStamp)
      let step = 0
      if (g?.pending && t - g.pending.t >= NOTCH_MS) step += notch(g)
      if (g && t - g.lastT >= GESTURE_MS) g = null
      if (!g) {
        if (dx === 0 && dy === 0) return answer({ step })
        g = { axis: Math.abs(dx) > Math.abs(dy) ? 'x' : 'y', lastT: t, pending: null, stream: false, recent: [], peak: 0, lastD: 0, thrown: null }
      }
      const d = g.axis === 'x' ? dx : dy
      const rest = (): number | null => (g?.pending ? g.pending.t + NOTCH_MS : g?.stream && !g.thrown ? t + REST_MS : null)
      if (d === 0) return answer({ step, at: rest() })
      g.lastT = t
      if (!g.stream) {
        const p = g.pending
        if (!p) { g.pending = { d, t }; return answer({ step, at: rest() }) }
        // A neighbour inside NOTCH_MS: fingers, not clicks.
        g.pending = null
        startStream(g)
        const first = feed(g, p.d, p.t)
        const second = feed(g, d, t)
        return answer({ step, move: first.move + second.move, release: second.release, at: rest() })
      }
      const r = feed(g, d, t)
      return answer({ step, move: r.move, release: r.release, at: rest() })
    },
    quiet(now) {
      if (!g) return answer({})
      if (g.pending) return now - g.pending.t < NOTCH_MS ? answer({ at: g.pending.t + NOTCH_MS }) : answer({ step: notch(g) })
      if (!g.stream || g.thrown) return answer({})
      if (now - g.lastT < REST_MS) return answer({ at: g.lastT + REST_MS })
      g.stream = false
      return answer({ release: 0 })
    },
  }
}

/** Where the row lands when it is let go at `position`, having started from the cover `from`: on by
 *  its speed, and at least one cover on once it has clearly left (a short swipe is never undone). */
export function scrollLanding(position: number, velocity: number, from: number, count: number): number {
  if (count <= 0) return 0
  const to = Math.round(position + fin(velocity) * 0.2)
  const left = position - from
  const at = to === from && Math.abs(left) > 0.2 ? from + Math.sign(left) : to
  return Math.max(0, Math.min(count - 1, at))
}
