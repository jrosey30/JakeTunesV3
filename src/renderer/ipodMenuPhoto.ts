// The iPod menu's photo (2026-12-13, main/ipod-menu-photo.ts): asked once a
// session. undefined = still asking; null = this Mac has none (the page draws
// its own screen, as before); a string = the data URL to show.
import { useSyncExternalStore } from 'react'

let photo: string | null | undefined
let asked = false
const listeners = new Set<() => void>()

function ask(): void {
  if (asked) return
  asked = true
  // An older preload has no channel: same as no photo.
  void Promise.resolve(window.electronAPI.ipodMenuPhoto?.())
    .then((r) => { photo = r?.ok && typeof r.photo === 'string' && r.photo.startsWith('data:image/') ? r.photo : null })
    .catch(() => { photo = null })
    .finally(() => { for (const l of listeners) l() })
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  ask()
  return () => { listeners.delete(cb) }
}
const get = (): string | null | undefined => photo

export function useIpodMenuPhoto(): string | null | undefined {
  return useSyncExternalStore(subscribe, get)
}
