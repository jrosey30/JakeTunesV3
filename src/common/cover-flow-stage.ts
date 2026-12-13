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
const WINDOW_MARGIN = 2
/** A fling carries on for this long at the speed it was let go. */
const FLING_SECONDS = 0.3
/** The fastest a throw counts, covers a second (a synthetic or wild drag
 *  must not sail through hundreds of albums: 60 × 0.3 s = 18 covers). */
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
 * on a smoothstep, so it leaves the centre and lands on the side gently; x
 * runs straight, so the row never folds back on itself.
 */
export function coverPose(offset: number, g: CoverFlowGeometry): CoverPose {
  const o = fin(offset)
  const a = Math.abs(o)
  const s = Math.sign(o)
  const t = Math.min(a, 1)
  const e = t * t * (3 - 2 * t)
  const x = s * (a <= 1 ? g.sideGap * a : g.sideGap + (a - 1) * g.spacing)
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

/** A CSS cubic-bezier as a function of time (0..1) → progress (0..1). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sx = (u: number): number => ((ax * u + bx) * u + cx) * u
  const sy = (u: number): number => ((ay * u + by) * u + cy) * u
  const dx = (u: number): number => (3 * ax * u + 2 * bx) * u + cx
  return (t: number): number => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    // Newton first, then bisection if it wanders.
    let u = t
    for (let i = 0; i < 8; i++) {
      const err = sx(u) - t
      if (Math.abs(err) < 1e-7) return sy(u)
      const d = dx(u)
      if (Math.abs(d) < 1e-6) break
      u -= err / d
    }
    let lo = 0
    let hi = 1
    u = t
    for (let i = 0; i < 40; i++) {
      const v = sx(u)
      if (Math.abs(v - t) < 1e-7) break
      if (v < t) lo = u
      else hi = u
      u = (lo + hi) / 2
    }
    return sy(u)
  }
}

/** "cubic-bezier(a, b, c, d)" → its four numbers (motion.ts MOTION_EASE). */
export function parseCubicBezier(css: string): [number, number, number, number] | null {
  const m = /^\s*cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)\s*$/.exec(css)
  if (!m) return null
  const n = m.slice(1).map(Number)
  return n.every(Number.isFinite) ? [n[0], n[1], n[2], n[3]] : null
}

export interface Glide {
  from: number
  to: number
  start: number
  duration: number
}

/** A glide from where the covers are now; a new target starts a new one from here. */
export function startGlide(from: number, to: number, now: number, duration: number): Glide {
  return { from, to, start: now, duration: Math.max(0, fin(duration)) }
}

export function glideAt(g: Glide, now: number, ease: (t: number) => number): { position: number; done: boolean } {
  const elapsed = now - g.start
  if (g.duration <= 0 || elapsed >= g.duration) return { position: g.to, done: true }
  if (elapsed <= 0) return { position: g.from, done: false }
  return { position: g.from + (g.to - g.from) * ease(elapsed / g.duration), done: false }
}

// ── Drag, fling, the ends ─────────────────────────────────────────────────

/** Where a drag let go at `velocity` covers a second comes to rest. */
export function flingTarget(position: number, velocity: number, count: number): number {
  if (count <= 0) return 0
  const v = clamp(fin(velocity), -FLING_MAX_SPEED, FLING_MAX_SPEED)
  const p = fin(position) + v * FLING_SECONDS
  return clamp(Math.round(p), 0, count - 1)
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
