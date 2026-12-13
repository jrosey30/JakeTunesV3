// ════════════════════════════════════════════════════════════════════════
//  The Qobuz window (Jake, 2026-12-13: "turn record store search into qobuz
//  window like we have bandcamp")
//
//  The real site (the web player, play.qobuz.com) in the same embedded window
//  as Bandcamp (store-window.ts), on its own cookie jar. Nothing is downloaded
//  through the page: the window's Download button reads the page's address
//  and queues it by id (common/qobuz-page.ts → 'streamrip:download-id').
// ════════════════════════════════════════════════════════════════════════

import { session, type BrowserWindow } from 'electron'
import type { IpcRegistrar } from '../ipc-register.ts'
import { isAllowedQobuzNavUrl } from '../url-safety'
import { registerStoreWindow, REAL_BROWSER_UA } from '../store-window'
import { QOBUZ_HOME } from '../../common/qobuz-page'
import { QOBUZ_PARTITION } from './partition'
import { QOBUZ_SIGN_IN_HOSTS } from '../store-sign-in'

export interface QobuzStoreDeps {
  ipc: IpcRegistrar
  getMainWindow: () => BrowserWindow | null
}

export function registerQobuzStore(deps: QobuzStoreDeps): void {
  // Every request on the jar looks like an ordinary Chrome (www.qobuz.com sits behind a bot check).
  session.fromPartition(QOBUZ_PARTITION).setUserAgent(REAL_BROWSER_UA)
  registerStoreWindow({
    ipc: deps.ipc,
    getMainWindow: deps.getMainWindow,
    name: 'qobuz',
    partition: QOBUZ_PARTITION,
    home: QOBUZ_HOME,
    allowNav: isAllowedQobuzNavUrl,
    // "Sign in with Google / Apple / Facebook" (Jake, 2026-12-13): their
    // popups open in a sign-in window on this jar instead of Safari.
    signInHosts: QOBUZ_SIGN_IN_HOSTS,
  })
}
