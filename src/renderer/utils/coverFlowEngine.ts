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
 *   scroll  a trackpad swipe moves the row with the fingers and lets go the same
 *           way (common/cover-flow-scroll.ts).
 *   scrub   the scroll bar under the covers sets the position directly.
 *
 * Framework-free, so the static harness drives the very same code.
 */
import {
  coverPose, coverTransform, startGlide, glideAt, flingTarget, rubberBand, dragVelocity, releaseVelocity,
  scrollbarThumb, positionAtScrollbar, type CoverFlowGeometry, type Glide,
} from '../../common/cover-flow-stage'
import { scrollLanding } from '../../common/cover-flow-scroll'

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

interface Painted { o: number; z: number; l: number; r: number }

export class CoverFlowEngine {
  private o: CoverFlowEngineOptions
  private pos: number
  private glide: Glide | null = null
  private raf = 0
  private centre = -1
  private drag: { startX: number; startPos: number; samples: { t: number; p: number }[] } | null = null
  private scroll: { raw: number; from: number } | null = null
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
    this.drag = null
    this.scroll = null
    const ms = this.o.glideMs()
    if (ms <= 0 || Math.abs(t - this.pos) < 1e-4) {
      this.glide = null
      this.setPos(t)
      this.o.onRest?.(t)
      return t
    }
    const now = performance.now()
    const was = this.glide ? glideAt(this.glide, now) : null
    this.glide = startGlide(was?.position ?? this.pos, t, now, ms, velocity ?? was?.velocity ?? 0)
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
    if (!d || Number.isNaN(d.startPos)) return this.target
    const v = releaseVelocity(this.pos, dragVelocity(d.samples, t), this.o.count)
    return this.glideTo(flingTarget(this.pos, v, this.o.count), v)
  }

  /** A swipe: the row moves with the fingers, and gives a little past the ends. */
  scrollBy(covers: number): void {
    this.scroll ??= { raw: this.pos, from: Math.round(this.pos) }
    this.glide = null
    this.scroll.raw = Math.max(-1, Math.min(this.o.count, this.scroll.raw + covers))
    this.pos = rubberBand(this.scroll.raw, this.o.count)
    this.target = this.clampIndex(this.pos)
    this.run()
  }

  /** The fingers let go: on by the swipe's speed to a cover; returns where it will land. */
  scrollEnd(velocity: number): number {
    const s = this.scroll
    if (!s) return this.target
    return this.glideTo(scrollLanding(this.pos, velocity, s.from, this.o.count), releaseVelocity(this.pos, velocity, this.o.count))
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

  private noteCentre(): void {
    const c = this.clampIndex(this.pos)
    if (c === this.centre) return
    this.centre = c
    this.o.onCentre(c)
  }

  private run(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number): void => {
    this.raf = 0
    if (this.glide) {
      const g = glideAt(this.glide, now)
      this.pos = g.position
      if (g.done) this.glide = null
    }
    this.paint()
    this.noteCentre()
    if (this.resting) this.o.onRest?.(this.target)
    if (this.glide) this.run()
  }
}
