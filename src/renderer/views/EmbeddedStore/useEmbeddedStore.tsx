import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { subscribeMixtapes, getDeckState } from '../../mixtapes'

// One embedded store (Bandcamp, Qobuz): the page is a placeholder rectangle the
// native WebContentsView paints over on the main side (main/store-window.ts).
// The renderer sends the rectangle's viewport bounds and re-sends on any
// resize. Unmount detaches the view but does NOT destroy it, so the sign-in,
// the scroll position and the page survive sidebar round-trips.

export interface EmbeddedStoreApi {
  mount: (b: Bounds) => Promise<unknown> | undefined
  resize: (b: Bounds) => Promise<unknown> | undefined
  unmount: () => Promise<unknown> | undefined
  setVisible?: (visible: boolean) => Promise<unknown> | undefined
  navState?: () => Promise<{ canGoBack: boolean; canGoForward: boolean; url?: string; title?: string } | null | undefined> | undefined
  goBack?: () => Promise<unknown> | undefined
  goForward?: () => Promise<unknown> | undefined
  onUrlChanged?: (cb: (p: { url: string; title?: string }) => void) => (() => void) | undefined
}
interface Bounds { x: number; y: number; width: number; height: number }

// A native WebContentsView composites ABOVE every piece of renderer DOM, so
// menus, sheets and dialogs would appear BEHIND the store (Jake: "options for
// everything appear behind bandcamp always"). While any of these is in the
// document the store is hidden. The side drawers (Downloads, Up Next, Lyrics,
// the Music Man) open over the content area too.
const OVERLAYS = '.context-menu, .confirm-overlay, .activity-sheet-overlay, [class*="-overlay"], [class*="modal"], .dlp-panel, .queue-panel, .mm-drawer'

export interface EmbeddedStore {
  ref: RefObject<HTMLDivElement>
  /** Room for the tape deck bar when a tape is in it. */
  deckLoaded: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** The page the store shows now, and its title. */
  url: string
  title: string
}

export function useEmbeddedStore(api: EmbeddedStoreApi): EmbeddedStore {
  const ref = useRef<HTMLDivElement>(null)
  const deckLoaded = useSyncExternalStore(subscribeMixtapes, getDeckState) != null
  const [nav, setNav] = useState({ canGoBack: false, canGoForward: false, url: '', title: '' })
  // The api object is rebuilt each render; the effects use the first one (its functions never change).
  const apiRef = useRef(api)

  useEffect(() => {
    const a = apiRef.current
    const el = ref.current
    if (!el) return
    const bounds = (): Bounds => {
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
    }
    void a.mount(bounds())
    const ro = new ResizeObserver(() => { void a.resize(bounds()) })
    ro.observe(el)
    const onWindowResize = (): void => { void a.resize(bounds()) }
    window.addEventListener('resize', onWindowResize)

    let hidden = false
    const checkOverlays = (): void => {
      const anyOpen = !!document.querySelector(OVERLAYS)
      if (anyOpen !== hidden) {
        hidden = anyOpen
        void a.setVisible?.(!anyOpen)
      }
    }
    const mo = new MutationObserver(checkOverlays)
    mo.observe(document.body, { childList: true, subtree: true })
    checkOverlays()

    return () => {
      mo.disconnect()
      void a.setVisible?.(true)
      ro.disconnect()
      window.removeEventListener('resize', onWindowResize)
      void a.unmount()
    }
  }, [])

  // Back/forward and the page: asked on mount and on every move. Single-page
  // sites don't announce every history change, so a second look follows.
  useEffect(() => {
    const a = apiRef.current
    let cancelled = false
    const refresh = (): void => {
      a.navState?.()?.then((r) => {
        if (!cancelled && r) setNav({ canGoBack: !!r.canGoBack, canGoForward: !!r.canGoForward, url: r.url ?? '', title: r.title ?? '' })
      }).catch(() => { /* the view is gone; the buttons stay as they were */ })
    }
    refresh()
    const unsub = a.onUrlChanged?.((p) => {
      if (!cancelled) setNav((n) => ({ ...n, url: p.url, title: p.title ?? n.title }))
      refresh(); setTimeout(refresh, 250)
    }) || (() => {})
    return () => { cancelled = true; unsub() }
  }, [])

  return { ref, deckLoaded, ...nav }
}

/** The store's back and forward arrows, always drawn, dimmed when there is nowhere to go. */
export function StoreNavButtons({ store, api }: { store: EmbeddedStore; api: EmbeddedStoreApi }) {
  return (
    <div className="store-library-header__nav">
      <button className="store-library-header__navbtn" onClick={() => api.goBack?.()} disabled={!store.canGoBack} title="Back" aria-label="Back">‹</button>
      <button className="store-library-header__navbtn" onClick={() => api.goForward?.()} disabled={!store.canGoForward} title="Forward" aria-label="Forward">›</button>
    </div>
  )
}
