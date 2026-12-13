// The iPods the app knows, in the order the old iPODS section drew them
// (2026-12-13, common/ipod-menu.ts). The sidebar is always mounted and already
// builds these rows (common/sidebar-ipods.ts ipodSidebarRows, with this Mac's
// pins and registry), so it publishes them here; the iPod menu page and each
// iPod's page read them. Same module-store idiom as ipodPlaylists.ts.
import { useSyncExternalStore } from 'react'

export interface KnownIpodRow {
  /** 'top1000' for the Original, the list id otherwise (common/ipod-menu.ts ipodDeviceOf). */
  device: string
  /** The smart playlist id its page is ('top-1000', 'ipod-list-<id>'). */
  playlistId: string
  /** The row's name (the list's, renamed by hand), and a quieter second part ("planned"). */
  name: string
  detail: string | null
  /** Songs of its list in this library; null until homemini has answered. */
  count: number | null
  planned: boolean
  /** What Jake calls this iPod in words, and the name its Sync writes its own list under. */
  ipodName: string
  setName: string
  /** Its songs, in its list's order. */
  ipodIds: readonly number[]
  /** It holds everything (the Classic): the menu opens Songs (common/ipod-everything.ts). */
  everything: boolean
}

let rows: KnownIpodRow[] = []
const listeners = new Set<() => void>()

const same = (a: readonly KnownIpodRow[], b: readonly KnownIpodRow[]): boolean =>
  a.length === b.length && a.every((r, i) => {
    const o = b[i]
    return r.device === o.device && r.playlistId === o.playlistId && r.name === o.name && r.detail === o.detail
      && r.count === o.count && r.planned === o.planned && r.ipodName === o.ipodName && r.setName === o.setName && r.ipodIds === o.ipodIds && r.everything === o.everything
  })

/** The sidebar says which iPods there are, Top 1000 first. */
export function publishIpods(next: KnownIpodRow[]): void {
  if (same(rows, next)) return
  rows = next
  for (const l of listeners) l()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}
const get = (): KnownIpodRow[] => rows

/** Every iPod, Top 1000 first, as the sidebar last published them. */
export function useKnownIpods(): KnownIpodRow[] {
  return useSyncExternalStore(subscribe, get)
}

// The iPod last opened from the menu: coming back, the highlight is on it.
let lastOpened: string | null = null
export const lastMenuIpod = (): string | null => lastOpened
export function rememberMenuIpod(device: string): void {
  lastOpened = device
}
