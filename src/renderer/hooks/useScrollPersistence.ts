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

interface ScrollPosition {
  top: number
  left: number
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
    const v = val as { top?: unknown; left?: unknown }
    if (typeof v?.top === 'number') {
      scrollCache.set(key, {
        top: v.top,
        left: typeof v.left === 'number' ? v.left : 0,
      })
    }
  }
}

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
): void {
  // True while a restore is still chasing its target on an async page.
  // The recorder effect below must NOT capture positions during this
  // window — before this guard existed, a clamped restore (content not
  // loaded yet → scrollTop pinned to 0) dispatched a scroll event that
  // RECORDED the 0, erasing the saved position on every revisit. That
  // was Jake's "many pages don't remember where I was" (2026-08-07):
  // pages with async content (Home, Discover…) wiped their own memory.
  const restoringRef = useRef(false)

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const remembered = scrollCache.get(key)
    const saved = arrival === undefined ? remembered : (initialScroll(arrival, remembered) ?? undefined)
    navDxScroll({ saved: remembered?.top ?? null })
    if (arrival === 'arrive' && remembered !== undefined) {
      scrollCache.delete(key)
      schedulePersistScrollCache(key)
    }
    if (saved === undefined) { navDxScroll({ restored: el.scrollTop }); return }
    const apply = (): void => {
      el.scrollTop = saved.top
      el.scrollLeft = saved.left
      // 2026-07-08 (the "blank library" P0): a programmatic scrollTop
      // assignment doesn't reach virtualizers synchronously. Dispatching
      // a real scroll event forces every listener (useVirtualScroll's
      // onScroll) to recompute from the ACTUAL DOM position.
      el.dispatchEvent(new Event('scroll'))
    }
    apply()
    navDxScroll({ restored: el.scrollTop })
    if (Math.abs(el.scrollTop - saved.top) <= 2) return   // reached — done

    // The assignment CLAMPED: content hasn't grown tall enough yet
    // (async sections still loading). Keep re-applying as the page
    // grows, for up to 4s — a real user input takes ownership instead.
    restoringRef.current = true
    let raf = 0
    const deadline = performance.now() + 4000
    const cancel = (): void => {
      restoringRef.current = false
      if (raf) cancelAnimationFrame(raf)
      el.removeEventListener('wheel', cancel)
      el.removeEventListener('pointerdown', cancel)
      el.removeEventListener('keydown', cancel)
    }
    const tick = (): void => {
      if (!restoringRef.current) return
      if (el.scrollHeight >= saved.top + el.clientHeight) apply()
      if (Math.abs(el.scrollTop - saved.top) <= 2 || performance.now() > deadline) { cancel(); return }
      raf = requestAnimationFrame(tick)
    }
    el.addEventListener('wheel', cancel, { passive: true })
    el.addEventListener('pointerdown', cancel, { passive: true })
    el.addEventListener('keydown', cancel)
    raf = requestAnimationFrame(tick)
    return cancel
    // `arrival` is fixed for a mounted page (MainContent decides it once per key).
  }, [key, containerRef]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const handler = () => {
      if (restoringRef.current) return   // never record a clamped restore
      scrollCache.set(key, { top: el.scrollTop, left: el.scrollLeft })
      schedulePersistScrollCache(key)
    }
    el.addEventListener('scroll', handler, { passive: true })
    return () => el.removeEventListener('scroll', handler)
  }, [key, containerRef])
}
