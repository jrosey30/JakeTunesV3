/**
 * 4.4.13: persist a scroll container's scrollTop across view unmounts
 * within the same session.
 *
 * 4.5.0-115: cross-launch persistence — scroll positions hydrate from
 * ui-state.json on boot and flush back debounced on scroll.
 */

import { useEffect, useLayoutEffect, useRef } from 'react'
import { initialScroll } from '../artistPageModel'
import { navDxScroll } from '../navDxDom'
import { correctedReserve, initialReserve, keysToForget, planRestore, RESTORE_WAIT_MS } from '../scrollRestore'
import '../styles/scroll-restore.css'
import { addKeyLayer } from '../keyboard'

interface ScrollPosition {
  top: number
  left: number
  /** Where the page was in its own words (a page that passes a ScrollAnchor; Fluidity 4b). */
  anchor?: ScrollAnchorMark
}

/** A place in a page that doesn't depend on the heights above it: an item and how far past its top. */
export interface ScrollAnchorMark { id: string; offset: number }

/**
 * A page whose content above the fold may not all be drawn yet (Artists, Project Fluidity
 * Step 4b) remembers its place by an item, not only by pixels: `read` names the item at the top
 * of the page and how far past its top the page is; `resolve` gives the scrollTop that shows that
 * same place in the page as it is laid out now (null: not there, the pixels are used).
 */
export interface ScrollAnchor {
  read: (el: HTMLElement) => ScrollAnchorMark | null
  resolve: (el: HTMLElement, mark: ScrollAnchorMark) => number | null
}

function anchorMark(v: unknown): ScrollAnchorMark | undefined {
  const a = v as { id?: unknown; offset?: unknown } | null | undefined
  return a && typeof a.id === 'string' && typeof a.offset === 'number' && Number.isFinite(a.offset) ? { id: a.id, offset: a.offset } : undefined
}

const scrollCache = new Map<string, ScrollPosition>()
const SCROLL_UI_KEY = 'scrollPositions'

/** Keys changed since the last flush (a deleted key is sent as null). */
const dirtyKeys = new Set<string>()

let persistTimer: ReturnType<typeof setTimeout> | null = null

export function hydrateScrollCacheFromUiState(state: Record<string, unknown> | null | undefined): void {
  const raw = state?.[SCROLL_UI_KEY]
  if (!raw || typeof raw !== 'object') return
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const v = val as { top?: unknown; left?: unknown; anchor?: unknown }
    if (typeof v?.top === 'number') {
      const anchor = anchorMark(v.anchor)
      scrollCache.set(key, {
        top: v.top,
        left: typeof v.left === 'number' ? v.left : 0,
        ...(anchor ? { anchor } : {}),
      })
    }
  }
  // Within bounds from the start (scrollRestore.ts SUBJECT_KEYS_KEPT); what goes is forgotten
  // on disk too (sent as null).
  for (const k of keysToForget(scrollCache.keys())) {
    scrollCache.delete(k)
    schedulePersistScrollCache(k)
  }
}

/** Most recently used last (a Map keeps insertion order): the oldest subject pages go first. */
function touchScrollKey(key: string): void {
  const pos = scrollCache.get(key)
  if (pos === undefined) return
  scrollCache.delete(key)
  scrollCache.set(key, pos)
}

function rememberScroll(key: string, pos: ScrollPosition): void {
  const isNew = !scrollCache.has(key)
  scrollCache.delete(key)
  scrollCache.set(key, pos)
  schedulePersistScrollCache(key)
  if (!isNew) return
  for (const k of keysToForget(scrollCache.keys())) {
    scrollCache.delete(k)
    schedulePersistScrollCache(k)
  }
}

/**
 * The hand: any of these, anywhere in the window, or any key (watched through the app's one
 * keyboard, keyboard.ts, never taken), makes the position the hand's (P1-4).
 */
const HAND_EVENTS = ['wheel', 'pointerdown', 'touchstart'] as const

function schedulePersistScrollCache(key: string): void {
  dirtyKeys.add(key)
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    persistTimer = null
    void flushScrollCacheToUiState()
  }, 500)
}

async function flushScrollCacheToUiState(): Promise<void> {
  if (dirtyKeys.size === 0) return
  // Only the positions that changed, as entries of scrollPositions (Project Fluidity
  // P0-2, 2026-12-02). Until then this loaded the whole ui-state, spread it and saved it
  // back: a page change saving at the same moment undid this write, or this one undid
  // the page's (a remembered position was lost 15 times in 18 when the two met). A
  // patch names what it changes and main applies it to what is on disk now
  // (common/ui-state-patch.ts), so neither can erase the other — nor any other key
  // (the 2026-08-07 optConvertBitrate class).
  const entries: Record<string, unknown> = {}
  for (const k of dirtyKeys) entries[k] = scrollCache.get(k) ?? null
  dirtyKeys.clear()
  // A write that fails goes again with the next flush (the whole-map save this replaced
  // healed that way); the value sent then is whatever the position is by then.
  const retryLater = (): void => { for (const k of Object.keys(entries)) dirtyKeys.add(k) }
  try {
    const r = await window.electronAPI.patchUiState({ entries: { [SCROLL_UI_KEY]: entries } })
    if (!r?.ok) retryLater()
  } catch {
    retryLater()   // non-fatal — in-session cache still works
  }
}

export function getSavedScrollTop(key: string): number {
  return scrollCache.get(key)?.top ?? 0
}

export function getSavedScrollLeft(key: string): number {
  return scrollCache.get(key)?.left ?? 0
}

/** The remembered place of a page that passes a ScrollAnchor (null: none, or pixels only). */
export function getSavedScrollAnchor(key: string): ScrollAnchorMark | null {
  return scrollCache.get(key)?.anchor ?? null
}

/**
 * `arrival` (optional): how this page was reached. Left out, the saved
 * position is applied on every mount, as it always was. Given, it is applied
 * on a 'return' (Back / Forward) and on a 'restore' (the page the app reopened
 * on after a relaunch); an 'arrive' starts at the top and forgets the old
 * position, so the next Back lands where you left the page THIS time
 * (artistPageModel.ts initialScroll).
 */
export function useScrollPersistence(
  key: string,
  containerRef: React.RefObject<HTMLElement | null>,
  arrival?: 'arrive' | 'return' | 'restore',
  anchor?: ScrollAnchor,
): void {
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  // True while the restore owns the position: the recorder below must NOT capture positions
  // then. Before this guard existed, a clamped restore (content not loaded yet → scrollTop
  // pinned to 0) dispatched a scroll event that RECORDED the 0, erasing the saved position on
  // every revisit. That was Jake's "many pages don't remember where I was" (2026-08-07): pages
  // with async content (Home, Discover…) wiped their own memory.
  const restoringRef = useRef(false)

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const remembered = scrollCache.get(key)
    touchScrollKey(key)
    const saved = arrival === undefined ? remembered : (initialScroll(arrival, remembered) ?? undefined)
    navDxScroll({ saved: remembered?.top ?? null })
    if (arrival === 'arrive' && remembered !== undefined) {
      scrollCache.delete(key)
      schedulePersistScrollCache(key)
    }
    if (saved === undefined) { navDxScroll({ restored: el.scrollTop }); return }
    // A page with an anchor is put back at the same item, wherever the layout above it puts it now.
    // (initialScroll hands back the remembered position itself, anchor included)
    const savedAnchor = remembered !== undefined && saved === remembered ? remembered.anchor : undefined
    const fromAnchor = savedAnchor && anchorRef.current ? anchorRef.current.resolve(el, savedAnchor) : null
    const targetTop = fromAnchor ?? saved.top
    const apply = (top: number): void => {
      el.scrollTop = top
      el.scrollLeft = saved.left
      // 2026-07-08 (the "blank library" P0): a programmatic scrollTop
      // assignment doesn't reach virtualizers synchronously. Dispatching
      // a real scroll event forces every listener (useVirtualScroll's
      // onScroll) to recompute from the ACTUAL DOM position.
      el.dispatchEvent(new Event('scroll'))
    }
    // Landed: the anchor of the place it landed on is kept at once, so a page remembered only in
    // pixels (before its anchor existed) is remembered by its anchor from this visit on.
    const noteAnchor = (): void => {
      const pos = scrollCache.get(key)
      const mark = pos ? anchorRef.current?.read(el) : null
      if (pos && mark) rememberScroll(key, { ...pos, anchor: mark })
    }
    apply(targetTop)
    if (Math.abs(el.scrollTop - targetTop) <= 2) { navDxScroll({ restored: el.scrollTop }); noteAnchor(); return }   // reached — done

    // The assignment CLAMPED: the content isn't tall enough yet (async sections still loading).
    // Project Fluidity P1-4 (2026-12-02): until then the page painted where it clamped (the top)
    // and jumped when the content came. Now it gets the room it needs under its content, so its
    // first frame is already at the position and the content fills in where it belongs; the hand
    // takes over at its first wheel, press, touch or key, and nothing moves under it after that
    // (scrollRestore.ts has the rules).
    restoringRef.current = true
    const inlineAnchor = el.style.overflowAnchor
    // The room is an empty block after the content (styles/scroll-restore.css). A scroller that
    // already draws its own ::after doesn't get one: it is restored the old way (re-applied as
    // its content grows), as is one where the room didn't make the position reachable.
    const after = getComputedStyle(el, '::after').content
    const canReserve = after === 'none' || after === 'normal'
    const setReserve = (px: number): void => {
      if (px > 0) {
        el.style.setProperty('--jt-scroll-reserve', `${px}px`)
        el.setAttribute('data-jt-scroll-reserve', '')
      } else {
        el.style.removeProperty('--jt-scroll-reserve')
        el.removeAttribute('data-jt-scroll-reserve')
      }
    }
    let reserve = canReserve ? initialReserve(targetTop, el.scrollHeight, el.clientHeight) : 0
    // Content arriving above the fold must not nudge the position while the restore holds it.
    el.style.overflowAnchor = 'none'
    if (reserve) {
      setReserve(reserve)
      const measured = correctedReserve(reserve, targetTop, el.scrollHeight, el.clientHeight)
      if (measured !== reserve) { reserve = measured; setReserve(reserve) }
      apply(targetTop)
      if (Math.abs(el.scrollTop - targetTop) > 2) { reserve = 0; setReserve(0) }
    }
    navDxScroll({ restored: el.scrollTop })

    const deadline = performance.now() + RESTORE_WAIT_MS
    let raf = 0
    let looping = true
    let handTookOver = false
    const stopLoop = (): void => {
      if (!looping) return
      looping = false
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      if (reserve) { reserve = 0; setReserve(0) }
      el.style.overflowAnchor = inlineAnchor
    }
    let releaseKeys: (() => void) | null = null
    const stopListening = (): void => {
      for (const t of HAND_EVENTS) window.removeEventListener(t, onHand, true)
      releaseKeys?.()
      releaseKeys = null
    }
    function onHand(): void {
      handTookOver = true
      restoringRef.current = false   // what the hand does from here is remembered
      if (!looping) stopListening()
    }
    for (const t of HAND_EVENTS) window.addEventListener(t, onHand, { capture: true, passive: true })
    releaseKeys = addKeyLayer(`scroll-restore:${key}`, () => { onHand() })
    const tick = (): void => {
      raf = 0
      if (!looping) return
      const plan = planRestore(targetTop, reserve, {
        natural: el.scrollHeight - reserve,
        clientHeight: el.clientHeight,
        scrollTop: el.scrollTop,
        userTookOver: handTookOver,
        expired: performance.now() > deadline,
      })
      if (plan.reserve !== reserve) { reserve = plan.reserve; setReserve(reserve) }
      // Only where it can land: an assignment that clamps would just fire scroll events.
      if (plan.scrollTo !== null && el.scrollHeight >= plan.scrollTo + el.clientHeight) apply(plan.scrollTo)
      if (!plan.done) { raf = requestAnimationFrame(tick); return }
      stopLoop()
      if (handTookOver || Math.abs(el.scrollTop - targetTop) <= 2) {
        restoringRef.current = false
        stopListening()
        if (!handTookOver) noteAnchor()
      }
      // Gave up short of the position (its content never came): the scroll the page makes as it
      // loses the room is not the hand's, so positions stay unrecorded until the hand moves.
    }
    raf = requestAnimationFrame(tick)
    return () => {
      stopLoop()
      stopListening()
      restoringRef.current = false
    }
    // `arrival` is fixed for a mounted page (MainContent decides it once per key).
  }, [key, containerRef]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const handler = () => {
      if (restoringRef.current) return   // never record a position the restore is holding
      const mark = anchorRef.current?.read(el) ?? null
      rememberScroll(key, mark ? { top: el.scrollTop, left: el.scrollLeft, anchor: mark } : { top: el.scrollTop, left: el.scrollLeft })
    }
    el.addEventListener('scroll', handler, { passive: true })
    return () => el.removeEventListener('scroll', handler)
  }, [key, containerRef])
}
