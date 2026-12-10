/**
 * When the Record Shop's list is rebuilt (2026-12-09).
 *
 * Jake: "ive seen the same songs in the record store for over a week. fix it". The list
 * (discover-feed.json) was rebuilt only 25 s after launch and when the shop was opened with
 * a stale list. The app ran from Dec 5 to Dec 9 without a relaunch, and the one rebuild an
 * open started on Dec 6 never finished and said nothing, so the Dec 5 list stood for four days.
 *
 * Now main also asks every hour and when the Mac wakes, every rebuild says how it ended, and
 * a rebuild that has run for SHOP_STUCK_MS is taken as stuck, so it no longer blocks the next.
 */
export const SHOP_STUCK_MS = 45 * 60 * 1000
export const SHOP_CHECK_EVERY_MS = 60 * 60 * 1000
/** How old a list may get before the hourly and wake checks rebuild it with nobody looking:
 *  a day, not the 3 h the shop's own open uses (each rebuild costs model calls and Apple lookups). */
export const SHOP_UNSEEN_TTL_MS = 24 * 60 * 60 * 1000

export type ShopRefreshCall = 'fresh' | 'run' | 'busy' | 'stuck'

export interface ShopRefreshState {
  now: number
  /** When the list on disk was built (0 = never). */
  builtAt: number
  /** The generation version it was built by, and the current one. */
  ver: number
  currentVer: number
  hasLanes: boolean
  /** How old a list may be before it is rebuilt (DISCOVER_TTL_MS). */
  ttlMs: number
  /** When the rebuild in progress started, or null when none is running. */
  startedAt: number | null
}

/** What to do now: leave a fresh list, start a rebuild, wait for the one running, or replace a stuck one. */
export function shopRefreshCall(s: ShopRefreshState): ShopRefreshCall {
  if (s.startedAt !== null) return s.now - s.startedAt >= SHOP_STUCK_MS ? 'stuck' : 'busy'
  if (!s.hasLanes || s.ver !== s.currentVer || s.now - s.builtAt >= s.ttlMs) return 'run'
  return 'fresh'
}
