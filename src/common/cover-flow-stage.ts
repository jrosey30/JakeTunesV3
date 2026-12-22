/**
 * Cover Flow's stage, the classic iTunes side-scroll (2026-12-13; Jake, on the
 * jukebox arc it replaces: "this is dumb. we should just have normal cover
 * flow....better graphics wise though. smooth flowing.").
 *
 * The centre cover faces you, flat and largest. The covers on each side are
 * turned toward it and sit further back, overlapping like a row of records,
 * as many as the band is wide. Pure: the renderer (utils/coverFlowEngine.ts)
 * asks it where each cover goes for the position the row is at, a whole
 * number at rest and anything between two while it glides, and writes one
 * transform per cover. Nothing here moves a cover up or down or tips it
 * forward: the jukebox arc stacked the next album UNDER the centre one
 * (translateY + rotateX), which is what Jake saw.
 *
 * Tests: src/main/__tests__/cover-flow-stage.test.ts.
 */

export interface CoverFlowGeometry {
  /** The centre cover's side, px. */
  size: number
  /** The covers' top edge inside the band, px. */
  top: number
  /** Stage centre → the first side cover's centre, px. */
  sideGap: number
  /** Each further side cover sits this much further out, px. */
  spacing: number
  /** How far the side covers sit behind the centre one, px. */
  depth: number
  /** The side covers' turn, degrees. */
  angle: number
  /** The band's CSS perspective, px. */
  perspective: number
  /** Covers fully drawn on each side (the next one fades in). */
  sides: number
}

export interface CoverPose {
  offset: number
  x: number
  z: number
  rotateY: number
  scale: number
  opacity: number
  zIndex: number
  /** How dark the cover is drawn, 0 (the centre) to SHADE_MAX. */
  shade: number
}

const ANGLE = 66
const SHADE_MAX = 0.5
const MIN_SIDES = 3
const MAX_SIDES = 12
/** Covers drawn beyond the visible ones, so the next one is there before it shows. */
const WINDOW_MARGIN = 4
/** A fling carries on for this long at the speed it was let go. */
const FLING_SECONDS = 0.25
/** The fastest a throw counts, covers a second (a synthetic or wild drag
 *  must not sail through dozens of albums: 60 × 0.25 s = 15 covers). */
const FLING_MAX_SPEED = 60
/** Past either end the row gives at most this much, in covers. */
const OVERSCROLL = 0.5
/** The scroll bar's thumb is never narrower than this, px. */
const THUMB_MIN = 28

const fin = (n: number, d = 0): number => (Number.isFinite(n) ? n : d)
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n))
/** −0 → 0 (a centre cover is at 0, not −0). */
const z0 = (n: number): number => (n === 0 ? 0 : n)

/** Everything from the band's size. */
export function coverFlowGeometry(width: number, height: number): CoverFlowGeometry {
  const w = Math.max(0, fin(width))
  const h = Math.max(0, fin(height))
  const size = Math.round(clamp(h * 0.56, 60, 360))
  const top = Math.round(clamp(h * 0.06, 6, 40))
  const sideGap = size * 0.82
  const spacing = size * 0.28
  const depth = size * 0.5
  const perspective = size * 3
  // The side covers' centres that land inside the band, seen from the front.
  const shrink = perspective / (perspective + depth)
  const fit = Math.floor((w / 2 / shrink - sideGap) / spacing) + 1
  const sides = clamp(Number.isFinite(fit) ? fit : MIN_SIDES, MIN_SIDES, MAX_SIDES)
  return { size, top, sideGap, spacing, depth, angle: ANGLE, perspective, sides }
}

/** Covers to keep drawn each side of the centre (the visible ones and a margin). */
export function visibleSides(g: CoverFlowGeometry): number {
  return g.sides + WINDOW_MARGIN
}

/**
 * Where a cover goes, `offset` covers from the centre (fractional mid-glide).
 * Between the centre and the first side place the cover turns and steps back
 * on a smoothstep, so it leaves the centre and lands on the side gently. It
 * moves across at the row's own speed plus the same smoothstep, so it slots
 * into the row without a hitch; x only ever grows, so the row never folds back
 * on itself.
 */
export function coverPose(offset: number, g: CoverFlowGeometry): CoverPose {
  const o = fin(offset)
  const a = Math.abs(o)
  const s = Math.sign(o)
  const t = Math.min(a, 1)
  const e = t * t * (3 - 2 * t)
  const x = s * (a <= 1 ? g.spacing * a + (g.sideGap - g.spacing) * e : g.sideGap + (a - 1) * g.spacing)
  const shade = Math.min(SHADE_MAX, e * 0.3 + Math.max(0, a - 1) * 0.04)
  return {
    offset: z0(o),
    x: z0(x),
    z: z0(-g.depth * e),
    // Left covers face right (toward the centre), right covers face left.
    rotateY: z0(-s * g.angle * e),
    scale: 1,
    opacity: clamp(g.sides + 1 - a, 0, 1),
    // Nearer the centre is drawn on top, so the row overlaps outward.
    zIndex: Math.round(1000 - a * 100),
    shade: Math.round(shade * 100) / 100,
  }
}

/** The one transform a cover gets: across and back, turned, never up or down. */
export function coverTransform(p: CoverPose): string {
  return `translate3d(${p.x.toFixed(2)}px, 0px, ${p.z.toFixed(2)}px) rotateY(${p.rotateY.toFixed(2)}deg) scale(${p.scale.toFixed(3)})`
}

/** The covers to draw, [from, to), around a position. */
export function coverWindow(position: number, count: number, radius: number): { from: number; to: number } {
  if (count <= 0) return { from: 0, to: 0 }
  const p = clamp(fin(position), 0, count - 1)
  return {
    from: Math.max(0, Math.floor(p) - radius),
    to: Math.min(count, Math.ceil(p) + radius + 1),
  }
}

// ── The glide ──────────────────────────────────────────────────────────────
//
// A spring that never bounces (critically damped), not a fixed curve: it knows
// its speed as well as its place. A new target mid-glide keeps the speed the
// row already has, so a run of steps is one motion instead of a string of
// starts, and a flick leaves the finger at the finger's speed.

/** How many spring times one glide of motion.ts's slow speed lasts: a one-cover
 *  step is within a fifth of a percent of its place when the slow speed is up. */
const SPRING_TIMES = 9
/** Close enough, and slow enough, to be there (covers, covers a second). */
const REST_DISTANCE = 0.001
const REST_SPEED = 0.02
/** A throw takes this many times as long as its distance would at full speed (3: all of the stopping
 *  is gradual; 2: even braking), within these. */
const TOSS_SLOWING = 2.6
const TOSS_MIN_MS = 180
const TOSS_MAX_MS = 1000
const SETTLE_MS = 340
/** A longer trip (a song far down the list) starts this many covers short of
 *  its end instead of flying past hundreds of covers too fast to see or load.
 *  More than the hardest fling carries (FLING_MAX_SPEED × FLING_SECONDS = 15),
 *  so a fling is never cut short. */
const GLIDE_MAX_COVERS = 20

export interface Glide {
  from: number
  to: number
  start: number
  /** Covers a second at the start. */
  velocity: number
  /** The spring's rate, per second. */
  rate: number
  /** A throw or a settle: how long it takes. */
  ms?: number
}

/** A glide from where the covers are now, at the speed they have now. */
export function startGlide(from: number, to: number, now: number, slowMs: number, velocity = 0): Glide {
  const rate = (SPRING_TIMES * 1000) / Math.max(1, fin(slowMs, 1))
  const near = Math.abs(to - from) > GLIDE_MAX_COVERS ? to - Math.sign(to - from) * GLIDE_MAX_COVERS : from
  const d = near - to
  // Faster than this toward the target would run past it and come back.
  const most = rate * Math.abs(d)
  let v = clamp(fin(velocity), -FLING_MAX_SPEED, FLING_MAX_SPEED)
  if (v * -Math.sign(d) > most) v = -Math.sign(d) * most
  return { from: near, to, start: now, velocity: d === 0 ? 0 : v, rate }
}

/** A throw's one glide: it leaves at the row's own speed, so there is no seam where the fingers let
 *  go, only ever slows down, and stops on `to` at a set moment instead of creeping up to it. */
export function startToss(from: number, to: number, start: number, velocity: number): Glide {
  const d = to - from
  const v = velocity * d > 0 ? Math.abs(fin(velocity)) : 0
  const ms = d === 0 ? 0 : clamp((TOSS_SLOWING * Math.abs(d) * 1000) / Math.max(v, 1e-6), TOSS_MIN_MS, TOSS_MAX_MS)
  // Faster than this it would run past `to` and come back (a hard flick into an end).
  const most = ms > 0 ? (3 * Math.abs(d) * 1000) / ms : 0
  return { from, to, start, velocity: Math.sign(d) * Math.min(v, most), rate: 0, ms }
}

/** Fingers that stopped between two covers: to one of them, from the speed the row still has, and there
 *  at a set moment. */
export function startSettle(from: number, to: number, start: number, velocity: number): Glide {
  const most = (3 * Math.abs(to - from) * 1000) / SETTLE_MS
  return { from, to, start, velocity: clamp(fin(velocity), -most, most), rate: 0, ms: SETTLE_MS }
}

/** The curve with that speed at one end and none at the other. */
function tossAt(g: Glide, ms: number, now: number): { position: number; velocity: number; done: boolean } {
  const u = Math.max(0, now - g.start) / Math.max(1e-6, ms)
  if (u >= 1) return { position: g.to, velocity: 0, done: true }
  const s = ms / 1000
  const d = g.to - g.from
  const run = g.velocity * s
  return {
    position: g.from + run * (u - 2 * u * u + u * u * u) + d * (3 * u * u - 2 * u * u * u),
    velocity: (run * (1 - 4 * u + 3 * u * u) + d * (6 * u - 6 * u * u)) / s,
    done: false,
  }
}

export function glideAt(g: Glide, now: number): { position: number; velocity: number; done: boolean } {
  if (g.ms !== undefined) return tossAt(g, g.ms, now)
  const t = Math.max(0, now - g.start) / 1000
  const d = g.from - g.to
  const k = g.velocity + g.rate * d
  const e = Math.exp(-g.rate * t)
  const off = (d + k * t) * e
  const velocity = (g.velocity - g.rate * k * t) * e
  if (Math.abs(off) < REST_DISTANCE && Math.abs(velocity) < REST_SPEED) return { position: g.to, velocity: 0, done: true }
  return { position: g.to + off, velocity, done: false }
}

// ── Drag, fling, the ends ─────────────────────────────────────────────────

/** Where a drag let go at `velocity` covers a second comes to rest. */
export function flingTarget(position: number, velocity: number, count: number): number {
  if (count <= 0) return 0
  const v = clamp(fin(velocity), -FLING_MAX_SPEED, FLING_MAX_SPEED)
  const p = fin(position) + v * FLING_SECONDS
  return clamp(Math.round(p), 0, count - 1)
}

/** The speed a drag lets go at: none past either end, or the row would be thrown further out. */
export function releaseVelocity(position: number, velocity: number, count: number): number {
  return position < 0 || position > count - 1 ? 0 : fin(velocity)
}

/** A dragged position past either end gives a little, never more than OVERSCROLL. */
export function rubberBand(position: number, count: number): number {
  const p = fin(position)
  const hi = Math.max(0, count - 1)
  if (p < 0) return -OVERSCROLL * (1 - Math.exp(p / OVERSCROLL))
  if (p > hi) return hi + OVERSCROLL * (1 - Math.exp(-(p - hi) / OVERSCROLL))
  return p
}

/** Covers per second over the last `windowMs` of a drag (0 when it was held still). */
export function dragVelocity(samples: ReadonlyArray<{ t: number; p: number }>, now: number, windowMs = 100): number {
  const recent = samples.filter((s) => s.t >= now - windowMs)
  if (recent.length < 2) return 0
  const first = recent[0]
  const last = recent[recent.length - 1]
  const dt = last.t - first.t
  if (dt <= 0) return 0
  return ((last.p - first.p) * 1000) / dt
}

// ── The scroll bar under the covers ───────────────────────────────────────

function thumbWidth(count: number, trackWidth: number, sides: number): number {
  const visible = 2 * sides + 1
  if (count <= visible) return trackWidth
  return Math.min(trackWidth, Math.max(THUMB_MIN, (trackWidth * visible) / count))
}

/** The thumb for a position: its left edge and width in the track, px. */
export function scrollbarThumb(position: number, count: number, trackWidth: number, sides: number): { left: number; width: number } {
  const w = Math.max(0, fin(trackWidth))
  const width = thumbWidth(count, w, sides)
  const frac = count <= 1 ? 0 : clamp(fin(position) / (count - 1), 0, 1)
  return { left: (w - width) * frac, width }
}

/** The position whose thumb is centred at `x` in the track. */
export function positionAtScrollbar(x: number, count: number, trackWidth: number, sides: number): number {
  if (count <= 1) return 0
  const w = Math.max(0, fin(trackWidth))
  const width = thumbWidth(count, w, sides)
  const run = w - width
  if (run <= 0) return 0
  return clamp((fin(x) - width / 2) / run, 0, 1) * (count - 1)
}
