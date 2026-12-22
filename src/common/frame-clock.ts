/**
 * An even clock for motion drawn frame by frame. The screen shows frames at an exact beat, but the
 * time requestAnimationFrame gives wanders by the better part of a millisecond (measured 2026-12-22 on
 * a visible window at 120 Hz: 8.33 ms, give or take 0.73). Something moving fast then takes longer and
 * shorter steps, which reads as a shiver. This counts frames at the beat they really have, and is
 * drawn gently back to the time given, so it never drifts. Pure.
 */
const PERIOD_DEFAULT = 1000 / 60
/** How much of each frame's difference is believed, for the time and for the beat. */
const PULL = 0.1
const LEARN = 0.04
/** A pause this long is a new start (ms). */
const PAUSE = 100

export interface FrameClock {
  /** The even time for a frame given `now`. */
  tick(now: number): number
  /** The motion stopped: the next frame starts afresh. */
  rest(): void
}

export function createFrameClock(): FrameClock {
  let raw: number | null = null
  let even = 0
  let period = 0
  /** Gaps the beat was learned from. */
  let seen = 0
  let short = 0
  return {
    tick(now) {
      const dt = raw === null ? Infinity : now - raw
      raw = now
      if (!(dt > 0 && dt < PAUSE)) { even = now; return even }
      // The beat is learned from the first gap. A faster one is believed on the third short gap in a row:
      // one alone is a frame stamped late, or the one after it.
      short = dt < period * 0.7 ? short + 1 : 0
      if (period === 0 || short >= 3) { period = dt; seen = 1; short = 0 }
      const frames = Math.max(1, Math.round(dt / period))
      period += (Math.min(dt / frames, PERIOD_DEFAULT * 3) - period) * Math.max(LEARN, 1 / ++seen)
      const next = even + frames * period
      const off = now - next
      even = Math.abs(off) > period ? Math.max(even, now) : Math.max(even, next + off * PULL)
      return even
    },
    rest() { raw = null },
  }
}
