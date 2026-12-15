/**
 * The iPod menu (2026-12-13). Jake: "move ipod section under radio. just call
 * it iPod. and from there it is an interactive menu that brings you to each
 * ipod playlist as we know them today. sub playlists need a new way of
 * appearing on the ipod page subtly but easy to find", then "the top
 * 1000....however. should be the exception to the rule".
 *
 * The sidebar's iPODS section became one "iPod" row (LIBRARY, after Full Sets)
 * that opens a page drawn as an iPod's own screen menu: one row per iPod list,
 * in the order the section had (common/sidebar-ipods.ts), each opening that
 * iPod's page. The Top 1000 keeps its own sidebar row and is not in the menu.
 * Each iPod's own playlists (defaults, On-The-Go, Jake's) are one quiet line
 * on its page (renderer/components/IpodPlaylistLine.tsx).
 *
 * Pure — node --test loads it (src/main/__tests__/ipod-menu.test.ts).
 */
import { TOP_1000_PLAYLIST_ID } from './sidebar-ipods.ts'
import { parseIpodListPlaylistId } from './ipod-list-doc.ts'

/** The menu page's view name (renderer/types.ts ViewName). */
export const IPOD_MENU_VIEW = 'ipod-menu'

/** The menu's rows: every iPod row but the Top 1000's, in the order given. */
export function ipodMenuRows<T extends { playlistId: string }>(rows: readonly T[]): T[] {
  return rows.filter((r) => r.playlistId !== TOP_1000_PLAYLIST_ID)
}

/** The key homemini keeps an iPod's playlists under: 'top1000' for the Original, the list id otherwise. */
export function ipodDeviceOf(row: { playlistId: string; key: string }): string {
  return row.playlistId === TOP_1000_PLAYLIST_ID ? 'top1000' : parseIpodListPlaylistId(row.playlistId) ?? row.key
}

/**
 * What an iPod is called: `ipodName` in words ("punkPod", "The Original"), and
 * `setName`, the name its Sync writes its own list under ("Top 1000" on the
 * Original; the iPod's registry name, else the list's, on any other).
 */
export function ipodWords(
  row: { playlistId: string; key: string; name: string; detail: string | null; primary: boolean },
  registryName: string | null | undefined,
): { device: string; ipodName: string; setName: string } {
  const device = ipodDeviceOf(row)
  if (device === 'top1000') {
    return { device, ipodName: row.primary && row.detail ? row.name : 'The Original', setName: 'Top 1000' }
  }
  return { device, ipodName: row.name, setName: registryName?.trim() || row.name }
}

export type IpodMenuKey = { kind: 'move'; at: number } | { kind: 'open'; at: number } | { kind: 'none' }

/**
 * A key on the menu, in accelerator spelling (common/keymap.ts eventKeyName).
 * Up / Down move one row and stop at the ends, as the click wheel does;
 * Return and Right open the highlighted row.
 */
export function ipodMenuKey(key: string, at: number, count: number): IpodMenuKey {
  if (count <= 0) return { kind: 'none' }
  const here = Math.min(Math.max(at, 0), count - 1)
  if (key === 'Down') return { kind: 'move', at: Math.min(here + 1, count - 1) }
  if (key === 'Up') return { kind: 'move', at: Math.max(here - 1, 0) }
  if (key === 'Return' || key === 'Right') return { kind: 'open', at: here }
  return { kind: 'none' }
}

/** On an iPod's page opened from the menu: these go back to it (Escape does too, through useEscape). */
export function backToMenuKey(key: string): boolean {
  return key === 'Left' || key === 'Backspace' || key === 'Delete'
}

/** Back lands on the menu (NavigationContext's backTo). */
export function cameFromMenu(backTo: { view: string } | null | undefined): boolean {
  return backTo?.view === IPOD_MENU_VIEW
}

/** Where the highlight starts: on the iPod last opened from the menu, else the first row. */
export function menuHighlight(rows: readonly { device: string }[], last: string | null): number {
  if (!last) return 0
  const i = rows.findIndex((r) => r.device === last)
  return i < 0 ? 0 : i
}

export interface IpodSubPlaylist {
  id: string
  name: string
  kind: 'default' | 'on-the-go' | 'own' | 'other'
  /** Jake's own, not on homemini yet. */
  waiting: boolean
  /** homemini held it until Jake answers (its page asks). */
  held: boolean
}

/**
 * The playlists on one iPod, in the order the iPod shows them: the defaults
 * (the iPod's own list is its page, never one of them), On-The-Go, then the
 * rest in the order homemini serves them.
 */
export function ipodSubPlaylists(
  defaults: readonly { id: string; name: string; kind: string }[],
  stored: readonly { id: string; name: string; source: string; waiting?: boolean; hold?: unknown }[],
): IpodSubPlaylist[] {
  const out: IpodSubPlaylist[] = defaults
    .filter((d) => d.kind !== 'set')
    .map((d) => ({ id: d.id, name: d.name, kind: 'default', waiting: false, held: false }))
  const row = (p: (typeof stored)[number]): IpodSubPlaylist => ({
    id: p.id,
    name: p.name,
    kind: p.source === 'on-the-go' ? 'on-the-go' : p.source === 'jake' ? 'own' : 'other',
    waiting: !!p.waiting,
    held: !!p.hold,
  })
  for (const p of stored) if (p.source === 'on-the-go') out.push(row(p))
  for (const p of stored) if (p.source !== 'on-the-go') out.push(row(p))
  return out
}

// ── The menu on Jake's iPod photo (2026-12-13) ──────────────────────────
// Jake: "put the screen on this image and really blend it in so it looks like
// its on that ipod. and make it bigger and take up more space". The photo is
// Apple's 1st-gen iPod, kept only on his Mac (main/ipod-menu-photo.ts). The
// menu is drawn into its LCD by percentages of the photo, so it scales with it.

/** The photo, in pixels. */
export const IPOD_PHOTO = { width: 1864, height: 2000 } as const
/** The LCD's lit area on the photo, in its pixels (measured). Corners ~14px. */
export const IPOD_PHOTO_LCD = { x: 548, y: 101, right: 1269, bottom: 684, radius: 14 } as const

const pct = (n: number, of: number): string => `${((n / of) * 100).toFixed(4)}%`

/** Where the screen goes, as CSS percentages of the photo; the corner as cqw of the photo's width. */
export function lcdBox(): { left: string; top: string; width: string; height: string; radiusCqw: number } {
  const L = IPOD_PHOTO_LCD
  return {
    left: pct(L.x, IPOD_PHOTO.width),
    top: pct(L.y, IPOD_PHOTO.height),
    width: pct(L.right - L.x, IPOD_PHOTO.width),
    height: pct(L.bottom - L.y, IPOD_PHOTO.height),
    radiusCqw: (L.radius / IPOD_PHOTO.width) * 100,
  }
}

/** The list's scroll position that keeps a row whole in view (unchanged when it already is). */
export function keepInView(r: { rowTop: number; rowHeight: number; scrollTop: number; viewHeight: number }): number {
  if (r.rowTop < r.scrollTop) return r.rowTop
  if (r.rowTop + r.rowHeight > r.scrollTop + r.viewHeight) return r.rowTop + r.rowHeight - r.viewHeight
  return r.scrollTop
}
