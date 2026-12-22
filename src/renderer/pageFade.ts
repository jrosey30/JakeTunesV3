/**
 * One page changes into another: the new page fades in over the old one, in place, in
 * --motion-normal. Nothing slides, and nothing on the page makes an entrance of its own.
 *
 * Until 2026-12-21 the old page went off one side of the window as the new one came in from the
 * other, and then the page's own blocks rose one after another (Jake: "the window to window
 * animations are weird. i dont like it"). A window is too wide to throw across in 0.2 s.
 *
 * It is a View Transition on the content area only (styles/motion.css names
 * `.main-content-shell-view` `jt-page` while :root.jt-page-vt is on), so the sidebar, the toolbar
 * and Now Playing never move and keep drawing live. The page you leave is a still picture until
 * the new one covers it: there is no blank moment between them.
 *
 * MainContent's useDiscHandoffView (discHandoff.ts) holds the old view for the frame the browser
 * captures it and calls runPageFade; the jewel-case disc handoff keeps its own transition and wins
 * when it applies.
 *
 * A change within one kind of page (album to album, one playlist to another), Reduce Motion, or no
 * View Transitions: the new page is just there.
 */
import { flushSync } from 'react-dom'
import { prefersReducedMotion } from './motion'
import { documentClickRescuer } from './clickRescue'

const VT_CLASS = 'jt-page-vt'
let runSeq = 0

/**
 * Does this page change fade? Only between different kinds of page: the page held on screen for
 * the picture renders with the new state, so within one kind it would already show the new subject.
 */
const LIST_PAGES = new Set(['playlist', 'smart-playlist'])
export function fadesBetween(fromView: string, toView: string): boolean {
  if (fromView === toView) return false
  if (LIST_PAGES.has(fromView) && LIST_PAGES.has(toView)) return false
  return true
}

export function pageFadeSupported(): boolean {
  return typeof document !== 'undefined'
    && typeof document.startViewTransition === 'function'
    && document.visibilityState === 'visible'
    && !prefersReducedMotion()
}

/**
 * Fade: `release` renders the new page synchronously (inside flushSync,
 * once the old one has been captured). Always calls `release` exactly once.
 */
export function runPageFade(release: () => void): void {
  const root = document.documentElement
  const run = ++runSeq
  let released = false
  const doRelease = (): void => {
    if (released) return
    released = true
    flushSync(release)
  }
  const done = (): void => { if (run === runSeq) root.classList.remove(VT_CLASS) }
  root.classList.add(VT_CLASS)
  let vt: ViewTransition
  try {
    vt = document.startViewTransition(() => { doRelease() })
  } catch (err) {
    console.warn('[page-fade] View Transition refused; the page just appears', err)
    doRelease()
    done()
    return
  }
  // A press during the fade ends it and its click is carried over (clickRescue.ts).
  const rescuer = documentClickRescuer()
  rescuer.arm(vt)
  const end = (): void => { if (run === runSeq) rescuer.disarm(vt); done() }
  vt.finished.then(end, end)
  vt.ready.catch(() => { /* skipped (window hidden, a newer transition): the swap stands */ })
  // A transition the browser never starts must not strand the old page.
  vt.updateCallbackDone.catch(() => doRelease())
}
