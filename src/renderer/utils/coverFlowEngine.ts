/**
 * Cover Flow's motion (views/CoverFlowView.tsx). The DOM end of
 * common/cover-flow-stage.ts: one position for the whole row, fractional while
 * it glides or follows a finger, and one paint that writes every drawn
 * cover's transform from it. The paint only writes: reading a size there would
 * make the browser lay the whole page out again on every frame (it did, for the
 * scroll bar's width, until 2026-12-21). React draws which covers exist (a window around
 * the centre, keyed by album) and never their transforms, so a glide costs
 * nothing but compositor work: no re-render per frame, no CSS transition to
 * retarget, no snapping. React hears only when the centre cover changes.
 *
 *   glide   to a cover, on a spring that settles in the app's slow speed
 *           (motion.ts: "slow — only Cover Flow and the Home hero") and never
 *           bounces. A new target mid-glide starts from where the covers are,
 *           at the speed they have. Under Reduce Motion the covers are just
 *           there.
 *   drag    the row follows the finger, gives a little past the ends, and on
 *           release carries on, at the finger's speed, to a cover.
 *   scroll  a trackpad swipe moves the row with the fingers; let go, it is one
 *           glide to a cover (common/cover-flow-scroll.ts).
 *   scrub   the scroll bar under the covers sets the position directly.
 *
 * Framework-free, so the static harness drives the very same code.
 */
import {
  coverPose, coverTransform, startGlide, startToss, startSettle, glideAt, flingTarget, rubberBand, dragVelocity, releaseVelocity,
  scrollbarThumb, positionAtScrollbar, type CoverFlowGeometry, type Glide,
} from '../../common/cover-flow-stage'
import { scrollLanding, tossLanding } from '../../common/cover-flow-scroll'
import { createFrameClock } from '../../common/frame-clock'

export interface CoverFlowEngineOptions {
  /** The covers' parent: each cover is a child with data-index. */
  fan: HTMLElement
  /** The scroll bar's track and thumb, when there is one. */
  track?: HTMLElement | null
  thumb?: HTMLElement | null
  count: number
  position: number
  geometry: CoverFlowGeometry
  /** The glide's length now, ms (0 under Reduce Motion). */
  glideMs: () => number
  /** The cover in the middle changed (whole covers only). */
  onCentre: (index: number) => void
  /** The row came to a stop on a cover. */
  onRest?: (index: number) => void
}

/** A swipe's events and the screen's frames keep different time: one frame gets two events, the next
 *  none, and the row's speed would wobble with them. So each frame goes to where the fingers were this
 *  long ago (ms), between two events, */
const HAND_DELAY = 16
/** and closes on that place at this rate (1/s), which rounds off the pixels. */
const FOLLOW_RATE = 65

/** How far a stopped row still goes, at the speed it had. */
const HALT_SECONDS = 0.06
/** The last frame's time stands for now only this long (ms): past it the page had stalled. */
const FRAME_STALE = 25

interface Painted { o: number; z: number; l: number; r: number }

export class CoverFlowEngine {
  private o: CoverFlowEngineOptions
  private pos: number
  private glide: Glide | null = null
  /** The glide a flick began. */
  private tossed: Glide | null = null
  private raf = 0
  /** The time `pos` is for: the last frame. What takes over a moving row starts from there, not from
   *  the middle of a frame, or that part of the frame is a hitch. */
  private at = 0
  private clock = createFrameClock()
  /** Frames are coming, one after another. */
  private live = false
  private centre = -1
  private drag: { startX: number; startPos: number; samples: { t: number; p: number }[] } | null = null
  /** A swipe: the cover it began on, where the fingers have brought it (and when), and the row's speed after them. */
  private scroll: { from: number; to: number; v: number; at: number; hand: { t: number; p: number }[] } | null = null
  /** It moved, and onRest hasn't been told where it stopped. */
  private restDue = false
  private trackWidth = 0
  private painted = new WeakMap<HTMLElement, Painted>()
  /** Where the row is going (or is): a whole cover. */
  target: number

  constructor(options: CoverFlowEngineOptions) {
    this.o = options
    this.pos = this.clampIndex(options.position)
    this.target = this.pos
    this.writeGeometry()
    this.paint()
    this.noteCentre()
  }

  get position(): number { return this.pos }
  /** Nothing is moving it. */
  get resting(): boolean { return !this.glide && !this.scroll && !this.drag && this.pos === this.target }
  get count(): number { return this.o.count }

  private clampIndex(i: number): number {
    if (this.o.count <= 0 || !Number.isFinite(i)) return 0
    return Math.max(0, Math.min(this.o.count - 1, Math.round(i)))
  }

  /** A new list: the row stays where it is if it still can. */
  setCount(count: number): void {
    this.o.count = count
    if (this.target > count - 1 || this.pos > count - 1) this.jumpTo(this.target)
  }

  setGeometry(g: CoverFlowGeometry): void {
    this.o.geometry = g
    this.writeGeometry()
    this.paint()
  }

  /** Glide to a cover, at `velocity` or the speed the row has; returns where it will land. */
  glideTo(index: number, velocity?: number): number {
    const t = this.clampIndex(index)
    this.target = t
    // A press that hasn't moved yet can still take the row.
    if (this.drag && !Number.isNaN(this.drag.startPos)) this.drag = null
    const carried = this.scroll?.v ?? 0
    this.scroll = null
    const ms = this.o.glideMs()
    if (ms <= 0 || Math.abs(t - this.pos) < 1e-4) {
      this.glide = null
      this.setPos(t)
      this.restDue = true
      this.arrive()
      return t
    }
    const now = this.moment()
    const was = this.glide ? glideAt(this.glide, now) : null
    this.glide = startGlide(this.pos, t, now, ms, velocity ?? was?.velocity ?? carried)
    this.run()
    return t
  }

  /** Straight to a cover, no glide (a new list, a restored place). */
  jumpTo(index: number): number {
    const t = this.clampIndex(index)
    this.target = t
    this.glide = null
    this.drag = null
    this.scroll = null
    this.setPos(t)
    return t
  }

  /** A press on the covers. Nothing moves until the pointer does: a click mid-glide lets the glide finish. */
  dragStart(clientX: number, t: number): void {
    this.drag = { startX: clientX, startPos: Number.NaN, samples: [{ t, p: this.pos }] }
  }

  dragMove(clientX: number, t: number): void {
    const d = this.drag
    if (!d) return
    if (Number.isNaN(d.startPos)) {
      // The drag takes the row from wherever the glide had got to.
      this.glide = null
      this.scroll = null
      d.startPos = this.pos
      d.startX = clientX
      d.samples = [{ t, p: this.pos }]
    }
    // Drag left brings the covers on the right to the middle (the row follows the finger).
    const p = rubberBand(d.startPos - (clientX - d.startX) / this.o.geometry.spacing, this.o.count)
    d.samples.push({ t, p })
    if (d.samples.length > 12) d.samples.shift()
    this.pos = p
    this.run()
  }

  /** Let go: carry on by the drag's speed to a cover; returns where it will land. */
  dragEnd(t: number): number {
    const d = this.drag
    this.drag = null
    if (!d || Number.isNaN(d.startPos)) {
      // A press that never moved: the glide under it may have ended meanwhile.
      this.arrive()
      return this.target
    }
    const v = releaseVelocity(this.pos, dragVelocity(d.samples, t), this.o.count)
    return this.glideTo(flingTarget(this.pos, v, this.o.count), v)
  }

  /** A swipe has the row (nothing else has moved it since). */
  get scrolling(): boolean { return this.scroll !== null }

  /** A swipe: the row moves with the fingers, as far as its ends. `t`: when they moved. */
  scrollBy(covers: number, t: number): void {
    if (!this.scroll) {
      const now = this.moment()
      const v = this.glide ? glideAt(this.glide, now).velocity : 0
      // A row already moving is as far behind the fingers as one that had followed them at that speed.
      const to = this.pos + v * (2 / FOLLOW_RATE + HAND_DELAY / 1000)
      this.scroll = { from: this.clampIndex(this.pos), to, v, at: now, hand: [{ t: t - HAND_DELAY, p: to - v * (HAND_DELAY / 1000) }] }
      this.glide = null
    }
    const s = this.scroll
    s.to = Math.max(Math.min(0, s.to), Math.min(Math.max(this.o.count - 1, s.to), s.to + covers))
    s.hand.push({ t: Math.max(t, s.hand[s.hand.length - 1].t), p: s.to })
    if (s.hand.length > 12) s.hand.shift()
    this.target = this.clampIndex(s.to)
    this.run()
  }

  /** Where the fingers had the row at `t`. */
  private handAt(t: number): number {
    const hand = this.scroll?.hand ?? []
    let i = hand.length - 1
    if (i < 0) return this.pos
    if (t >= hand[i].t) return hand[i].p
    while (i > 0 && hand[i - 1].t > t) i--
    if (i === 0) return hand[0].p
    const a = hand[i - 1]
    const b = hand[i]
    return a.p + ((b.p - a.p) * (t - a.t)) / Math.max(1e-6, b.t - a.t)
  }

  /** The fingers stopped: to a cover; returns where it will land. */
  scrollEnd(): number {
    const s = this.scroll
    return s ? this.land(scrollLanding(s.to, s.from, this.o.count), startSettle) : this.target
  }

  /** The fingers let go of a flick with this many covers left in it: one glide; returns where it will land. */
  toss(covers: number): number {
    const s = this.scroll
    if (!s) return this.target
    const to = this.land(tossLanding(s.to, covers, this.o.count), startToss)
    this.tossed = this.glide
    return to
  }

  /** A finger stopped a flick: the row stops too, on the next cover or so. An album picked since is
   *  still gone to. */
  halt(): number {
    if (!this.glide || this.glide !== this.tossed) return this.target
    const v = glideAt(this.glide, this.moment()).velocity
    // All but there already.
    if (Math.abs(this.target - this.pos) < 1) return this.target
    return this.land(tossLanding(this.pos, v * HALT_SECONDS, this.o.count), startToss, v)
  }

  private land(to: number, start: typeof startToss, v = this.scroll?.v ?? 0): number {
    if (this.o.glideMs() <= 0 || Math.abs(to - this.pos) < 1e-4) return this.glideTo(to)
    this.target = to
    this.scroll = null
    this.glide = start(this.pos, to, this.moment(), v)
    this.run()
    return to
  }

  /** The scroll bar: the thumb under the pointer, `x` px into the track. */
  scrubTo(x: number): void {
    const track = this.o.track
    if (!track) return
    this.glide = null
    this.scroll = null
    this.pos = positionAtScrollbar(x, this.o.count, this.trackWidth, this.o.geometry.sides)
    this.run()
  }

  scrubEnd(): number {
    return this.glideTo(this.pos)
  }

  /** Paint now: covers React just mounted get their place before the browser draws. */
  paint(): void {
    const g = this.o.geometry
    for (const node of Array.from(this.o.fan.children)) {
      const el = node as HTMLElement
      const raw = el.dataset.index
      if (raw === undefined) continue
      const pose = coverPose(Number(raw) - this.pos, g)
      el.style.transform = coverTransform(pose)
      // Only what changed is written: opacity, stacking and shade are still
      // for every cover but the few passing the middle or the edges.
      const l = pose.offset < 0 ? pose.shade : 0
      const r = pose.offset > 0 ? pose.shade : 0
      const was = this.painted.get(el)
      if (!was || was.o !== pose.opacity || was.z !== pose.zIndex || was.l !== l || was.r !== r) {
        el.style.opacity = String(pose.opacity)
        el.style.visibility = pose.opacity <= 0 ? 'hidden' : ''
        el.style.zIndex = String(pose.zIndex)
        el.style.setProperty('--cf-shade-l', String(l))
        el.style.setProperty('--cf-shade-r', String(r))
        this.painted.set(el, { o: pose.opacity, z: pose.zIndex, l, r })
      }
    }
    const { track, thumb } = this.o
    if (track && thumb) {
      const th = scrollbarThumb(this.pos, this.o.count, this.trackWidth, g.sides)
      thumb.style.width = `${th.width}px`
      thumb.style.transform = `translate3d(${th.left.toFixed(2)}px, 0, 0)`
    }
  }

  destroy(): void {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.glide = null
    this.drag = null
  }

  private writeGeometry(): void {
    const g = this.o.geometry
    const fan = this.o.fan
    this.trackWidth = this.o.track?.clientWidth ?? 0
    fan.style.setProperty('--cf-size', `${g.size}px`)
    fan.style.setProperty('--cf-top', `${g.top}px`)
    fan.style.perspective = `${Math.round(g.perspective)}px`
    fan.style.perspectiveOrigin = `50% ${Math.round(g.top + g.size / 2)}px`
  }

  private setPos(p: number): void {
    this.pos = p
    this.paint()
    this.noteCentre()
  }

  private arrive(): void {
    if (!this.restDue || !this.resting) return
    this.restDue = false
    this.o.onRest?.(this.target)
  }

  private noteCentre(): void {
    const c = this.clampIndex(this.pos)
    if (c === this.centre) return
    this.centre = c
    this.o.onCentre(c)
  }

  private moment(): number {
    const now = performance.now()
    return this.live && this.at > 0 && now - this.at < FRAME_STALE ? this.at : now
  }

  private run(): void {
    this.restDue = true
    if (!this.live) {
      // The first frame after a rest: nothing to be even with, and the pause is not time to catch up.
      this.live = true
      this.at = 0
      this.clock.rest()
      if (this.scroll) this.scroll.at = performance.now()
    }
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (given: number): void => {
    this.raf = 0
    const now = this.clock.tick(given)
    this.at = now
    if (this.glide) {
      const g = glideAt(this.glide, now)
      this.pos = g.position
      if (g.done) this.glide = null
    } else if (this.scroll) {
      const s = this.scroll
      const dt = Math.max(0, Math.min(0.1, (now - s.at) / 1000))
      s.at = Math.max(s.at, now)
      const aim = this.handAt(now - HAND_DELAY)
      const x = this.pos - aim
      const c = s.v + FOLLOW_RATE * x
      const e = Math.exp(-FOLLOW_RATE * dt)
      this.pos = aim + (x + c * dt) * e
      s.v = (s.v - FOLLOW_RATE * c * dt) * e
    }
    this.paint()
    this.noteCentre()
    this.arrive()
    if (this.glide || (this.scroll && (Math.abs(this.pos - this.scroll.to) > 5e-4 || Math.abs(this.scroll.v) > 5e-3))) this.run()
    else if (!this.raf) this.live = false
  }
}
