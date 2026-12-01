/**
 * The name ticker: names never clip (Jake's rule).
 *
 * The toolbar pill's song / artist / album lines (.now-playing-line-*) used to
 * end in "…" when a name outran the pill. The phone's Now Playing ticks long
 * names past like an iPod mini (TickerText.swift); this gives the desktop the
 * same behaviour, with the same numbers (common/lcd-ticker.ts):
 * fits → as before; a little long → shrinks to fit; long → scrolls.
 *
 * The same hook carries every other single-line name with a fixed place to
 * sit (2026-11-30): sidebar rows, the title bar's breadcrumb, the windowed
 * album grid's captions (every card the same height) and the pill's notices.
 * Names with room to grow wrap instead (CSS); a ticker is only for a line
 * that can't. `useNameTicker(rootRef, selector)` watches `selector` under the
 * root; `useLcdTicker` is the pill's.
 *
 * Why a behaviour attached from outside, not markup inside NowPlaying.tsx:
 * NowPlaying is on CLAUDE.md's Do-Not-Touch list. This hook only READS its
 * lines — it watches the root for line/text changes, measures, and decorates
 * the line's child elements (an em font-size for a shrink, a Web Animation
 * for a scroll). A line's text must sit in child elements for that (a bare
 * text line can't move); every caller's markup puts it in a span. It never
 * adds, removes or reorders nodes React owns, and it observes text/children
 * only (never its own attributes), so its own decoration can't retrigger it.
 * The class names it reads are locked by src/main/__tests__/lcd-ticker.test.ts.
 */
import { useEffect, type RefObject } from 'react'
import { planLcdFit } from '../../../common/lcd-ticker'
import { MOTION_EASE, MOTION_MS, prefersReducedMotion } from '../../motion'

/** Under Reduce Motion a long name shrinks to fit down to this, then ends in "…". */
const REDUCED_MIN_SCALE = 0.72

/** The pill's activity line (a notice, the sync step). Its text changes on
 *  every file of a sync, so it never fades: a fade per step kept it near
 *  invisible and restarted its scroll from the start each time. */
const NO_FADE_SELECTOR = '.now-playing-info--activity'

export const LCD_LINE_SELECTOR = [
  '.now-playing-line-primary', '.now-playing-line-secondary', '.now-playing-line-tertiary',
  // A notice or the sync step: one line, "JakeTunes — <message>" (2026-11-30).
  '.now-playing-info--activity:not(.now-playing-info--broadcast)',
].join(', ')

export interface NameTickerOptions {
  /** Fade a line in when its name changes (the pill's new-song fade). Default true. */
  fadeOnChange?: boolean
  /** Under Reduce Motion a long name holds still: 'ellipsis' shrinks it and
   *  ends what still doesn't fit in "…" (the pill, as before); 'wrap' leaves
   *  it full size and the line's CSS wraps it ([data-lcd="still"]). */
  still?: 'ellipsis' | 'wrap'
  /** Re-measure a line when a class changes on it or above it — a selected
   *  sidebar row turns bold, and a bold name is wider. */
  refitOnClass?: boolean
}

interface LineState { text: string; width: number; anims: Animation[] }

function lineOf(node: Node | null, selector: string): Element | null {
  const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement)
  return el ? el.closest(selector) : null
}

/** The toolbar pill's lines. */
export function useLcdTicker(rootRef: RefObject<HTMLElement>): void {
  useNameTicker(rootRef, LCD_LINE_SELECTOR)
}

export function useNameTicker(rootRef: RefObject<HTMLElement | null>, selector: string, options: NameTickerOptions = {}): void {
  const fadeOnChange = options.fadeOnChange ?? true
  const still = options.still ?? 'ellipsis'
  const refitOnClass = options.refitOnClass ?? false
  useEffect(() => {
    const root = rootRef.current
    if (!root || typeof ResizeObserver === 'undefined') return
    const states = new WeakMap<HTMLElement, LineState>()
    const watched = new Set<HTMLElement>()

    const reset = (line: HTMLElement, s?: LineState): void => {
      for (const a of s?.anims ?? []) a.cancel()
      line.removeAttribute('data-lcd')
      for (const child of Array.from(line.children) as HTMLElement[]) child.style.fontSize = ''
    }

    // 'text': a mutation — only a changed name is worth a measure (a windowed
    // grid mounts and unmounts rows on every scroll; reading every line's
    // width each time would force a layout per row). 'resize': the
    // ResizeObserver — the box moved. 'force': fonts, Reduce Motion, a class.
    const fit = (line: HTMLElement, why: 'text' | 'resize' | 'force' = 'force'): void => {
      const text = line.textContent || ''
      const prev = states.get(line)
      if (prev && why === 'text' && prev.text === text) return
      // Measure at rest: undo our own shrink / scroll first.
      if (prev && why === 'resize' && prev.text === text && prev.width === line.clientWidth) return
      reset(line, prev)
      // A new song: the line fades in, like iTunes' screen (V7 motion). Only
      // on a change of name, never on the clock's ticks (fit() returns above).
      if (fadeOnChange && prev && prev.text !== text && !line.matches(NO_FADE_SELECTOR) && typeof line.animate === 'function' && !prefersReducedMotion()) {
        line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.normal, easing: MOTION_EASE })
      }
      const width = line.clientWidth
      const plan = planLcdFit(line.scrollWidth, width)
      const next: LineState = { text, width, anims: [] }
      states.set(line, next)
      if (plan.kind === 'shrink') {
        line.setAttribute('data-lcd', 'shrink')
        for (const child of Array.from(line.children) as HTMLElement[]) child.style.fontSize = `${plan.scale}em`
      } else if (plan.kind === 'ticker' && prefersReducedMotion() && still === 'wrap') {
        // Reduce Motion, a line that may wrap: full size, on as many lines as
        // it takes (the caller's CSS for [data-lcd="still"]).
        line.setAttribute('data-lcd', 'still')
      } else if (plan.kind === 'ticker' && prefersReducedMotion()) {
        // Reduce Motion: a long name holds still. It shrinks as far as it
        // reads (REDUCED_MIN_SCALE) and what still doesn't fit ends in "…"
        // (toolbar.css [data-lcd="still"]): the end of a very long name is
        // replaced by the ellipsis rather than sliced off at the pill's edge.
        line.setAttribute('data-lcd', 'still')
        const scale = Math.max(REDUCED_MIN_SCALE, Math.floor((width / line.scrollWidth) * 1000) / 1000)
        for (const child of Array.from(line.children) as HTMLElement[]) child.style.fontSize = `${scale}em`
      } else if (plan.kind === 'ticker') {
        line.setAttribute('data-lcd', 'ticker')
        const frames = plan.keyframes.map((k) => ({ offset: k.offset, transform: `translateX(${k.x}px)` }))
        for (const child of Array.from(line.children) as HTMLElement[]) {
          if (typeof child.animate !== 'function') continue
          next.anims.push(child.animate(frames, { duration: plan.durationMs, iterations: Infinity, easing: 'linear' }))
        }
      }
    }

    const ro = new ResizeObserver((entries) => {
      for (const e of entries) fit(e.target as HTMLElement, 'resize')
    })
    const scan = (force = false): void => {
      for (const line of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
        // A new line is measured by the ResizeObserver's first report, all
        // new lines in one batch.
        if (!watched.has(line)) { watched.add(line); ro.observe(line); continue }
        fit(line, force ? 'force' : 'text')
      }
      for (const line of Array.from(watched)) {
        if (!line.isConnected) { ro.unobserve(line); reset(line, states.get(line)); watched.delete(line) }
      }
    }
    // The pill re-renders its clock ~10×/s; only a change inside a name line
    // (or a line coming or going) is worth a look.
    const mo = new MutationObserver((records) => {
      const restyled = new Set<HTMLElement>()
      let touched = false
      for (const r of records) {
        if (r.type === 'attributes') {
          // A class changed (refitOnClass): the lines at or under it.
          const el = r.target as HTMLElement
          for (const line of watched) if (el === line || el.contains(line)) restyled.add(line)
          continue
        }
        if (touched) continue
        touched = lineOf(r.target, selector) != null ||
          (r.type === 'childList' && [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)].some((n) =>
            n.nodeType === 1 && ((n as Element).matches(selector) || (n as Element).querySelector(selector) != null)))
      }
      if (touched) scan()
      for (const line of restyled) fit(line, 'force')
    })
    mo.observe(root, { childList: true, subtree: true, characterData: true, ...(refitOnClass ? { attributes: true, attributeFilter: ['class'] } : {}) })
    // Reduce Motion switched on or off (System Settings, live): plan every
    // line again, scrolling or still.
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const replan = (): void => scan(true)
    mq?.addEventListener('change', replan)
    const motionMo = new MutationObserver(replan)
    motionMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    scan()
    // A name measured in the fallback face is the wrong width once the real
    // font lands.
    let alive = true
    void document.fonts?.ready.then(() => { if (alive) scan(true) })
    return () => {
      alive = false
      mo.disconnect()
      motionMo.disconnect()
      mq?.removeEventListener('change', replan)
      ro.disconnect()
      for (const line of watched) reset(line, states.get(line))
      watched.clear()
    }
  }, [rootRef, selector, fadeOnChange, still, refitOnClass])
}
