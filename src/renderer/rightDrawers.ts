// The right-hand drawers (Up Next, The Music Man, Lyrics, Downloads) share one
// slot: one open at a time. Every door to a drawer (toolbar button, View menu,
// shortcut) asks this rule with the drawers' state as it is NOW, so the menu
// and the button can never disagree. Pure, no React: tested in
// src/main/__tests__/right-drawers.test.ts.

export type RightDrawer = 'queue' | 'musicMan' | 'lyrics' | 'downloads'

export const RIGHT_DRAWERS: readonly RightDrawer[] = ['queue', 'musicMan', 'lyrics', 'downloads']

export type DrawersOpen = Readonly<Record<RightDrawer, boolean>>

export interface DrawerStep {
  /** Drawers to close (each through its own requestClose, so it animates out). */
  close: RightDrawer[]
  /** The drawer to open, or null when this press closes. */
  open: RightDrawer | null
}

/** A press on `which`'s door: open, it closes; shut, it opens and every other open drawer closes. */
export function toggleDrawer(which: RightDrawer, now: DrawersOpen): DrawerStep {
  if (now[which]) return { close: [which], open: null }
  return { close: RIGHT_DRAWERS.filter((d) => d !== which && now[d]), open: which }
}

/** Open `which` (no toggle): every other open drawer closes. Already open, nothing moves. */
export function openDrawer(which: RightDrawer, now: DrawersOpen): DrawerStep {
  if (now[which]) return { close: [], open: null }
  return toggleDrawer(which, now)
}
