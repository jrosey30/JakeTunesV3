/**
 * The library's Cover Flow under a wheel, a thumb wheel or a trackpad (2026-12-22; Jake, on covers
 * that copied the Mac's fading momentum pixel by pixel, stopped, and were then pulled into place:
 * "still flaky and shaky. not smooth not sturdy"). Every swipe is at most two motions, one running
 * into the other:
 *
 *   hand    while the fingers move, the row moves with them, PX_PER_COVER to a cover.
 *   throw   the Mac sends a flick's momentum after the fingers lift, and doesn't say so. It is known
 *           by how it fades: steadily, by about the same share each moment (fingers slow down faster
 *           than that, or not steadily). Once it is sure, this says how far the row has left to go,
 *           ONCE, and the engine makes one glide of it to a cover. The rest of the momentum is
 *           swallowed: nothing bends, corrects or restarts the glide.
 *   settle  fingers that just stop: REST_MS of quiet, and the row goes to the nearest cover.
 *   notch   an event with no other within NOTCH_MS either side is a click of a mouse wheel: one
 *           cover, whatever its size.
 *
 *   halt    a finger laid down stops the momentum, and nothing says that either: it goes quiet while
 *           it should still be sending every frame. The row is stopped on the next cover or so.
 *
 * The fingers are back when what comes no longer looks like that momentum: faster than it could still
 * be, suddenly slower, after a silence, or the other way. A steady drag wrongly taken for a throw is
 * given back the same way, and the row had its speed all along, so it shows as nothing.
 *
 * Either axis moves the covers; a gesture keeps the axis it started on. Pure: no DOM, no clock.
 * useCoverFlowScroll feeds it events and calls quiet() at `at` when none came first.
 */
import type { WheelSample } from './cover-flow-wheel.ts'

export const PX_PER_COVER = 80
export const NOTCH_MS = 40
export const REST_MS = 40
/** A lone event smaller than this is a touch, not a notch (a slow Mac notch is 4 px). */
const NOTCH_MIN_PX = 3.5
const LINE_PX = 40
const PAGE_PX = 800

/** Fading is read over this long (ms), in four quarters: from this speed on (px/ms), the faster the
 *  sooner, because a slow one's few whole pixels waver by themselves. */
const LOOKS: ReadonlyArray<{ ms: number; from: number }> = [{ ms: 100, from: 0.8 }, { ms: 160, from: 0.4 }, { ms: 240, from: 0.12 }]
const LOOK_MS = 240
/** Momentum loses 1/e of its speed in about 325 ms. Anything well outside that is the fingers. */
const FADE_MIN = 180
const FADE_MAX = 500
/** Every quarter slower than the one before: a hand that has only just begun to slow is still a hand. */
const FALLING = 0.98
/** A hand coming to a stop slows more and more; momentum fades at one rate. The second half of the look
 *  may have faded this much more than the first, and a little for the pixels' rounding. */
const EVENLY = 1.35
const EVENLY_BY = 0.04
/** What a flick has left is its speed for this long (ms); its own fade, read from whole pixels, is
 *  only half believed. */
const COAST_MS = 300

/** The momentum after a throw: read over this long. */
const TAIL_LOOK_MS = 48
/** The slowest and the fastest momentum fades (1/e, ms), and how far outside them is the fingers. */
const TAIL_SLOW = 600
const TAIL_FAST = 200
const TAIL_ABOVE = 1.25
const TAIL_ABOVE_BY = 0.06
const TAIL_BELOW = 0.73
/** Below this it is whole pixels and gaps, and says nothing by being slow. */
const TAIL_LOW = 0.25
/** Momentum is never silent for longer than it takes to go this far (px), within these (ms): a touch. */
const TOUCH_PX = 5
const TOUCH_MIN_MS = 40
const TOUCH_MAX_MS = 100
const TAIL_MS = 3000
/** The longest a busy page holds momentum back (ms). */
const BUSY_MS = 250

/** The row, as the event finds it. */
export interface FlowRow {
  count: number
  /** The last thing to move it was this stream. */
  held: boolean
}

export interface ScrollAnswer {
  /** Whole covers to step (mouse notches). */
  step: number
  /** Covers to move the row by, any fraction. */
  move: number
  /** The flick was let go: covers it has left, any fraction, in one glide. Comes after `move`. */
  toss: number
  /** A finger stopped the momentum: stop the row soon. */
  halt: boolean
  /** The fingers stopped: settle on a cover. Comes before `step` and `move`. */
  settle: boolean
  /** preventDefault: the covers own the wheel over them. */
  consume: boolean
  /** Call quiet() at this time (event clock) unless another event comes first. */
  at: number | null
}

export interface FlowScroll {
  push(sample: WheelSample, row: FlowRow): ScrollAnswer
  quiet(now: number): ScrollAnswer
}

interface Moved { t: number; d: number }

interface Gesture {
  axis: 'x' | 'y'
  lastT: number
  /** The first event, until a second says what it was. */
  pending: number | null
  moved: boolean
  recent: Moved[]
}

/** Momentum nobody follows any more. */
interface Tail { axis: 'x' | 'y'; dir: number; since: number; speed: number; recent: Moved[] }

const fin = (n: number): number => (Number.isFinite(n) ? n : 0)

/** px/ms over the events after the first (whose own pixels came before it), and over `least` ms. */
function speedOf(list: readonly Moved[], least = 1): number {
  if (list.length < 2) return 0
  let px = 0
  for (let i = 1; i < list.length; i++) px += Math.abs(list[i].d)
  return px / Math.max(least, list[list.length - 1].t - list[0].t)
}

/** How fast, and how long it takes to fade (1/e), when momentum is what these events look like. */
function fading(all: readonly Moved[], look: number): { speed: number; fade: number } | null {
  const end = all[all.length - 1].t
  const recent = all.filter((r) => end - r.t <= look)
  const first = recent[0]
  const span = end - first.t
  if (span < look * 0.8) return null
  const part = span / 4
  const q = [0, 0, 0, 0]
  // An event's pixels belong to the time since the one before it, so uneven events don't read as speed.
  for (let i = 1; i < recent.length; i++) {
    const a = recent[i - 1].t - first.t
    const b = recent[i].t - first.t
    const rate = Math.abs(recent[i].d) / Math.max(1e-6, b - a)
    for (let k = 0; k < 4; k++) q[k] += rate * Math.max(0, Math.min(b, (k + 1) * part) - Math.max(a, k * part))
  }
  if (q[1] > q[0] * FALLING || q[2] > q[1] * FALLING || q[3] > q[2] * FALLING) return null
  const early = Math.log((q[0] + q[1]) / (q[1] + q[2]))
  const late = Math.log((q[1] + q[2]) / (q[2] + q[3]))
  if (late > early * EVENLY + EVENLY_BY) return null
  const fade = (part * 3) / -Math.log(q[3] / q[0])
  if (!(fade >= FADE_MIN && fade <= FADE_MAX)) return null
  // The last quarter's speed is its middle's; it has faded a little since.
  return { speed: (q[3] / part) * Math.exp(-part / 2 / fade), fade }
}

function thrown(recent: readonly Moved[]): { speed: number; fade: number } | null {
  for (const look of LOOKS) {
    const seen = fading(recent, look.ms)
    if (seen && seen.speed >= look.from) return seen
  }
  return null
}

export function createFlowScroll(): FlowScroll {
  let g: Gesture | null = null
  let tail: Tail | null = null
  const answer = (a: Partial<ScrollAnswer>): ScrollAnswer => ({ step: 0, move: 0, toss: 0, halt: false, settle: false, consume: true, at: null, ...a })
  const notch = (d: number): number => (Math.abs(d) >= NOTCH_MIN_PX ? Math.sign(d) : 0)
  /** The least momentum could be by now (px/ms). */
  const least = (s: Tail, t: number): number => s.speed * Math.exp(-(t - s.since) / TAIL_FAST) * TAIL_BELOW
  /** When silence means the momentum was stopped, or is over. */
  const touchAt = (s: Tail): number => {
    const last = s.recent[s.recent.length - 1].t
    const speed = s.speed * Math.exp(-(last - s.since) / COAST_MS)
    return last + Math.max(TOUCH_MIN_MS, Math.min(TOUCH_MAX_MS, TOUCH_PX / speed))
  }
  const restAt = (): number | null => (g ? g.lastT + (g.pending !== null ? NOTCH_MS : REST_MS) : tail ? touchAt(tail) : null)
  /** A busy page hands over what waited as one event: late, but as big as the time it covers. */
  const waited = (dx: number, dy: number, t: number): boolean => {
    if (!tail) return false
    const d = (tail.axis === 'x' ? dx : dy) * tail.dir
    const gap = t - tail.recent[tail.recent.length - 1].t
    return gap > 0 && gap < BUSY_MS && d > 2 && d / gap >= least(tail, t) * 0.9
  }
  /** It went quiet: what that leaves to do. */
  const finish = (): Partial<ScrollAnswer> => {
    const was = g
    g = null
    if (!was) {
      const stopped = tail !== null
      tail = null
      return { halt: stopped }
    }
    return was.pending !== null ? { step: notch(was.pending) } : { settle: was.moved }
  }

  /** Still the momentum of the last throw: swallowed. */
  const swallow = (dx: number, dy: number, t: number): boolean => {
    if (!tail) return false
    const d = tail.axis === 'x' ? dx : dy
    if (d === 0) return true
    const age = t - tail.since
    if (age > TAIL_MS || Math.sign(d) !== tail.dir) { tail = null; return false }
    tail.recent.push({ t, d })
    while (tail.recent.length > 2 && t - tail.recent[0].t > TAIL_LOOK_MS) tail.recent.shift()
    const speed = speedOf(tail.recent, TAIL_LOOK_MS)
    const most = tail.speed * Math.exp(-age / TAIL_SLOW) * TAIL_ABOVE + TAIL_ABOVE_BY
    // Judged only on what came after the throw.
    const settled = age >= TAIL_LOOK_MS
    const slow = least(tail, t)
    if (settled && (speed > most || (slow > TAIL_LOW && speedOf(tail.recent) < slow))) { tail = null; return false }
    return true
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
      const over = at !== null && t >= at && !waited(dx, dy, t) ? finish() : {}
      if (swallow(dx, dy, t)) return answer({ at: restAt() })
      if (!g) {
        if (dx === 0 && dy === 0) return answer(over)
        const axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
        g = { axis, lastT: t, pending: axis === 'x' ? dx : dy, moved: false, recent: [] }
        return answer({ ...over, at: restAt() })
      }
      const d = g.axis === 'x' ? dx : dy
      if (d === 0) return answer({ at: restAt() })
      const dir = Math.sign(d)
      // Something else took the row (an arrow key, a click): what is left of this swipe is nobody's.
      if (g.moved && !row.held) {
        const recent = [...g.recent, { t, d }]
        tail = { axis: g.axis, dir, since: t, speed: speedOf(recent), recent: recent.slice(-2) }
        g = null
        return answer({ at: restAt() })
      }
      let move = 0
      if (g.pending !== null) {
        // A neighbour inside NOTCH_MS: fingers, not clicks.
        g.recent.push({ t: g.lastT, d: g.pending })
        move = g.pending / PX_PER_COVER
        g.pending = null
      }
      if (g.recent.length > 0 && Math.sign(g.recent[g.recent.length - 1].d) !== dir) g.recent = []
      g.moved = true
      g.lastT = t
      g.recent.push({ t, d })
      while (g.recent.length > 1 && t - g.recent[0].t > LOOK_MS) g.recent.shift()
      move += d / PX_PER_COVER
      const throw_ = thrown(g.recent)
      if (!throw_) return answer({ move, at: restAt() })
      tail = { axis: g.axis, dir, since: t, speed: throw_.speed, recent: g.recent.filter((r) => t - r.t <= TAIL_LOOK_MS) }
      g = null
      return answer({ move, toss: (dir * throw_.speed * Math.sqrt(COAST_MS * throw_.fade)) / PX_PER_COVER, at: restAt() })
    },
    quiet(now) {
      const at = restAt()
      if (at === null) return answer({})
      return now < at ? answer({ at }) : answer(finish())
    },
  }
}

/** The cover fingers that began on `from` settle on: the nearest, or the next one along when the row is
 *  a good third of the way to it, so it isn't pulled back; a brush (a fifth) from `from` is undone. */
export function scrollLanding(position: number, from: number, count: number): number {
  if (count <= 0) return 0
  const off = position - from
  const dir = Math.sign(off)
  const near = Math.round(position)
  const past = dir * (position - near)
  const at = past > (near === from ? 0.2 : 0.35) ? near + dir : near
  return Math.max(0, Math.min(count - 1, at))
}

/** The cover a throw lands on: where it would have stopped, rounded, and never behind the row. */
export function tossLanding(position: number, covers: number, count: number): number {
  if (count <= 0) return 0
  const dir = Math.sign(covers)
  const at = Math.round(position + covers)
  const ahead = dir * (at - position) > 0.25 ? at : at + dir
  return Math.max(0, Math.min(count - 1, ahead))
}
