// ════════════════════════════════════════════════════════════════════════
//  Bandcamp Store integration — v4 wiring
//
//  v4 strategy: embed bandcamp.com on the persist:bandcamp partition as
//  a single WebContentsView. Bandcamp's own UI is the Store UI; we only
//  intercept downloads and route them into the library via importOneFile.
//
//  This module owns:
//    - The embedded window, through the shared store-window.ts (Qobuz uses
//      the same one)
//    - The download-router attachment on the partition's session
//
//  Pre-v4 scrape modules (data/, personalization/) are archived under
//  _archive/; see Brief 036 v4 §4 Phase A.
// ════════════════════════════════════════════════════════════════════════

import type { BrowserWindow } from 'electron'
import type { IpcRegistrar } from '../ipc-register.ts'
import { BANDCAMP_PARTITION } from './partition'
import { bandcampSession } from './acquisition/auth'
import { attachDownloadRouter, ImportedTrackRecord, BatchSummary } from './acquisition/download-router'
import { isAllowedBandcampNavUrl } from '../url-safety'
import { registerStoreWindow, REAL_BROWSER_UA } from '../store-window'

export interface BandcampDeps {
  ipc: IpcRegistrar
  getMainWindow: () => BrowserWindow | null
  /** Wraps importOneFile() for absolute audio paths. Receives a `source`
   *  tag (always 'bandcamp' from here) that gets persisted on each
   *  track record. Matches the download-router contract: implementations
   *  may return the richer BatchSummary or a bare array (router normalizes). */
  importDownloaded: (absPaths: string[], source?: string) => Promise<ImportedTrackRecord[] | BatchSummary>
  /** Absolute directory where Bandcamp downloads land; importOneFile
   *  copies them into the canonical library layout afterwards. */
  pendingImportsDir: string
}

const BANDCAMP_HOME = 'https://bandcamp.com'

function send(deps: BandcampDeps, channel: string, payload: unknown): void {
  const win = deps.getMainWindow()
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

// 4.5: parse a Bandcamp URL into a {artistSlug, albumSlug} pair so the
// renderer can match against the library. Artist subdomain → slug;
// /album/foo or /track/foo → albumSlug (track-level URLs surface the
// SAME album-context match — granularity is per-album in the UI).
// Null slugs for non-artist pages (bandcamp.com home, search, account, etc.).
function parseBandcampUrl(url: string): { artistSlug: string | null; albumSlug: string | null } {
  try {
    const u = new URL(url)
    if (!u.hostname.endsWith('.bandcamp.com')) return { artistSlug: null, albumSlug: null }
    const sub = u.hostname.slice(0, -'.bandcamp.com'.length)
    if (!sub || sub === 'www') return { artistSlug: null, albumSlug: null }
    const m = u.pathname.match(/^\/(?:album|track)\/([^/]+)/)
    return { artistSlug: sub, albumSlug: m ? m[1] : null }
  } catch {
    return { artistSlug: null, albumSlug: null }
  }
}

export function registerBandcampIntegration(deps: BandcampDeps): void {
  const { ipc } = deps
  // Override the partition's UA before anything else so every request
  // (page loads, XHR, downloads) and the in-page navigator.userAgent both
  // present as a real Chrome on macOS — defuses Fastly's bot challenge.
  bandcampSession().setUserAgent(REAL_BROWSER_UA)

  // Download interception is attached to the partition's session at startup
  // so downloads route through importOneFile even if the user never opens
  // the Store view (Bandcamp could spawn a download from a new tab). The
  // attach function itself removes any prior listener, so we don't need a
  // module-level guard — works across electron-vite main reloads too.
  attachDownloadRouter(bandcampSession(), {
    pendingImportsDir: deps.pendingImportsDir,
    importDownloaded: deps.importDownloaded,
    onTrackImported: (track) => send(deps, 'bandcamp:track-imported', track),
    onImportFailed: (reason) => send(deps, 'bandcamp:import-failed', reason),
    onAllDuplicates: (info) => send(deps, 'bandcamp:all-duplicates', info),
  })

  // The embedded window (store-window.ts): mount/resize/unmount, overlays,
  // back/forward, and the library-ownership header's url-changed events.
  registerStoreWindow({
    ipc,
    getMainWindow: deps.getMainWindow,
    name: 'bandcamp',
    partition: BANDCAMP_PARTITION,
    home: BANDCAMP_HOME,
    allowNav: isAllowedBandcampNavUrl,
    describe: parseBandcampUrl,
  })
}
