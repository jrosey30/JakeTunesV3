/**
 * The library Cover Flow's wheel and trackpad (common/cover-flow-scroll.ts holds the rules; this is
 * the DOM end). A native, non-passive listener: React attaches onWheel passive, and a swipe would
 * also read as back/forward. The timer runs on the event clock (`at` − the event's time), as in
 * useCoverFlowWheel: a busy page must not read a swipe's events as lone clicks.
 */
import { useEffect, useRef, type RefObject } from 'react'
import { createFlowScroll, type FlowRow, type ScrollAnswer } from '../../common/cover-flow-scroll'

/** A timer this late means the page was busy (ms). */
const LATE_MS = 12

export interface CoverFlowScrollHandlers {
  /** Mouse clicks: whole covers. */
  step: (covers: number) => void
  /** The fingers: the row moves with them. */
  move: (covers: number, t: number) => void
  /** A flick was let go: this many covers left, in one glide. */
  toss: (covers: number) => void
  /** A finger stopped the momentum. */
  halt: () => void
  /** The fingers stopped: come to rest on a cover. */
  settle: () => void
  /** The row as it is now. */
  row: () => FlowRow
}

export function useCoverFlowScroll(ref: RefObject<HTMLElement>, handlers: CoverFlowScrollHandlers, mounted: boolean): void {
  const live = useRef(handlers)
  live.current = handlers
  useEffect(() => {
    const el = ref.current
    if (!el || !mounted) return
    const scroll = createFlowScroll()
    let timer: number | null = null
    const act = (r: ScrollAnswer, now: number): void => {
      if (r.halt) live.current.halt()
      if (r.settle) live.current.settle()
      if (r.step !== 0) live.current.step(r.step)
      if (r.move !== 0) live.current.move(r.move, now)
      if (r.toss !== 0) live.current.toss(r.toss)
      if (timer !== null) window.clearTimeout(timer)
      const at = r.at
      const quiet = (again: boolean): void => {
        // A page that was busy fires this late, with events still waiting behind it: they go first.
        if (again && performance.now() - at! > LATE_MS) { timer = window.setTimeout(() => quiet(false), LATE_MS); return }
        timer = null
        act(scroll.quiet(at!), at!)
      }
      timer = at === null ? null : window.setTimeout(() => quiet(true), Math.max(0, at - now))
    }
    const onWheel = (e: WheelEvent): void => {
      const r = scroll.push(e, live.current.row())
      if (r.consume && e.cancelable) e.preventDefault()
      act(r, e.timeStamp)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [ref, mounted])
}
