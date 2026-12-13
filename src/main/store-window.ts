// ════════════════════════════════════════════════════════════════════════
//  One embedded store window (Bandcamp, Qobuz)
//
//  The real site in a single WebContentsView on its own persistent cookie
//  jar, drawn over a placeholder rectangle the renderer keeps sized. The
//  site's own UI is the store. Moved here from bandcamp-integration (Brief 036
//  v4) when Qobuz got the same window (2026-12-13); Bandcamp's channels and
//  behaviour are unchanged.
//
//  Channels, for a store called `name`:
//    <name>:mount / resize / set-visible / unmount   the view's place
//    <name>:nav-state                                back/forward, the page's url and title
//    <name>:go-back / go-forward
//    <name>:open-url                                 load a page the store allows (a search)
//    <name>:url-changed  (main → renderer)           every navigation and title change
// ════════════════════════════════════════════════════════════════════════

import { WebContentsView, BrowserWindow, shell } from 'electron'
import type { IpcRegistrar } from './ipc-register.ts'
import { REFUSED_SENDER } from './ipc-register.ts'

// Electron's default UA includes "Electron/X.X JakeTunes/X.X" tokens that bot
// checks (Fastly in front of bandcamp.com, the guard in front of
// www.qobuz.com) flag as automated traffic. A clean Chrome-on-macOS string;
// the Chromium underneath is real.
export const REAL_BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface Bounds { x: number; y: number; width: number; height: number }

export interface StoreWindowOptions {
  ipc: IpcRegistrar
  getMainWindow: () => BrowserWindow | null
  /** The channel prefix: 'bandcamp', 'qobuz'. */
  name: string
  partition: string
  /** The first page the window opens on. */
  home: string
  /** Pages the window may show; anything else goes to the system browser (https) or nowhere. */
  allowNav: (url: string) => boolean
  /** Extra fields sent with each url-changed event (Bandcamp's artist and album slugs). */
  describe?: (url: string) => Record<string, unknown>
}

export function registerStoreWindow(opts: StoreWindowOptions): void {
  const { ipc, name } = opts
  // Module state per store, so the view + its page + its cookies survive
  // sidebar navigation: leaving the store and coming back resumes the page.
  let view: WebContentsView | null = null
  let viewLoaded = false
  let attached = false
  /** A page asked for before the view existed (a search): opened instead of home. */
  let pending: string | null = null

  const send = (channel: string, payload: unknown): void => {
    const win = opts.getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  const live = (): WebContentsView | null => (view && !view.webContents.isDestroyed() ? view : null)

  function ensureView(): WebContentsView {
    const v0 = live()
    if (v0) return v0
    // Every secure default on. No preload: the site has no access to JakeTunes IPC.
    const v = new WebContentsView({
      webPreferences: {
        partition: opts.partition,
        webSecurity: true,
        allowRunningInsecureContent: false,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    })
    view = v
    const wc = v.webContents
    wc.setUserAgent(REAL_BROWSER_UA)

    // window.open (bot challenges, target=_blank links): never a loose popup
    // outside JakeTunes. Allowed pages load in THIS view; other https links go
    // to the system browser, so a hostile page can't take the window elsewhere.
    wc.setWindowOpenHandler(({ url }) => {
      if (opts.allowNav(url)) { if (!wc.isDestroyed()) void wc.loadURL(url) }
      else if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => {})
      return { action: 'deny' }
    })
    // Same rule on in-view navigations (form redirects, location.assign).
    wc.on('will-navigate', (event, url) => {
      if (!opts.allowNav(url)) {
        event.preventDefault()
        if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => {})
      }
    })

    // The renderer's header follows the page: full loads, the single-page
    // apps' in-page moves, and the title (which a single-page app sets after the move).
    const emit = (): void => {
      if (wc.isDestroyed()) return
      const url = wc.getURL()
      send(`${name}:url-changed`, { url, title: wc.getTitle(), ...(opts.describe ? opts.describe(url) : {}) })
    }
    wc.on('did-navigate', emit)
    wc.on('did-navigate-in-page', emit)
    wc.on('page-title-updated', emit)

    viewLoaded = false
    return v
  }

  ipc.handle(`${name}:mount`, (_e, bounds: Bounds) => {
    const win = opts.getMainWindow()
    if (!win || win.isDestroyed()) return { ok: true as const }
    const v = ensureView()
    if (!attached) { win.contentView.addChildView(v); attached = true }
    v.setBounds(bounds)
    if (!viewLoaded) {
      void v.webContents.loadURL(pending ?? opts.home)
      pending = null
      viewLoaded = true
    }
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })

  ipc.handle(`${name}:resize`, (_e, bounds: Bounds) => {
    const v = live()
    if (v && attached) v.setBounds(bounds)
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })

  // Overlays (menus, sheets, dialogs) can NEVER draw over a native
  // WebContentsView: the renderer hides the store while one is open.
  ipc.handle(`${name}:set-visible`, (_e, visible: boolean) => {
    try { view?.setVisible(!!visible) } catch { /* view gone */ }
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })

  ipc.handle(`${name}:unmount`, () => {
    const win = opts.getMainWindow()
    if (view && attached && win && !win.isDestroyed()) win.contentView.removeChildView(view)
    attached = false
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })

  // Back / forward state, and the page the window is on right now.
  ipc.handle(`${name}:nav-state`, () => {
    const v = live()
    if (!v) return { ok: false as const, canGoBack: false, canGoForward: false, url: '', title: '' }
    const wc = v.webContents
    return { ok: true as const, canGoBack: wc.canGoBack(), canGoForward: wc.canGoForward(), url: wc.getURL(), title: wc.getTitle() }
  }, { public: true })

  ipc.handle(`${name}:go-back`, () => {
    const v = live()
    if (!v) return { ok: false as const }
    if (v.webContents.canGoBack()) v.webContents.goBack()
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })

  ipc.handle(`${name}:go-forward`, () => {
    const v = live()
    if (!v) return { ok: false as const }
    if (v.webContents.canGoForward()) v.webContents.goForward()
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })

  // Open a page the store allows (the app's searches). Before the window has
  // ever been shown it is remembered and opened instead of the start page.
  ipc.handle(`${name}:open-url`, (_e, url: unknown) => {
    const u = typeof url === 'string' ? url.trim() : ''
    if (!opts.allowNav(u)) return { ok: false as const }
    const v = live()
    if (v && viewLoaded) void v.webContents.loadURL(u)
    else pending = u
    return { ok: true as const }
  }, { refuse: REFUSED_SENDER })
}
