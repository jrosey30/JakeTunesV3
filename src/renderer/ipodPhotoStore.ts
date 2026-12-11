// The photo covers this window knows: one answer per key from main, kept so a
// remount never flashes the drawing first (the hooks: ipodPhotoCovers.ts).
// Main says which photos its sync changed (2026-12-11); those this window has
// shown are asked for again, and the old picture stays up until the new one is
// here. No React and no assets: node --test loads it.
export interface IpodPhotoEntry { shown: 'kept' | 'bundled' | 'drawing'; url: string | null }

export interface IpodPhotoApi {
  ipodPhotoGet?: (key: string) => Promise<{ ok: boolean } & IpodPhotoEntry>
  ipodPhotoSync?: () => Promise<{ ok: boolean }>
  onIpodPhotosChanged?: (callback: (keys: string[]) => void) => () => void
}

export function createIpodPhotoStore(getApi: () => IpodPhotoApi) {
  let snap: Record<string, IpodPhotoEntry> = {}
  const listeners = new Set<() => void>()
  const asked = new Set<string>()
  let synced: Promise<void> | null = null

  /** Ask main for one cover; the screens redraw only when the answer differs. */
  async function ask(key: string): Promise<void> {
    const r = await getApi().ipodPhotoGet?.(key).catch(() => null)
    if (!r?.ok) return
    const had = snap[key]
    if (had && had.shown === r.shown && had.url === r.url) return
    snap = { ...snap, [key]: { shown: r.shown, url: r.url } }
    for (const l of listeners) l()
  }

  /** On the first cover shown: listen for changes, and have main follow homemini's photos now. */
  function start(): Promise<void> {
    if (!synced) {
      getApi().onIpodPhotosChanged?.((keys) => { for (const k of keys) if (asked.has(k)) void ask(k) })
      synced = (async () => {
        await getApi().ipodPhotoSync?.().catch(() => null)
        await Promise.all([...asked].map(ask))
      })()
    }
    return synced
  }

  return {
    getSnapshot: () => snap,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },
    ask,
    /** A cover is on screen: asked for once, then followed. */
    want(key: string): void {
      if (asked.has(key)) return
      asked.add(key)
      void ask(key).then(start)
    },
  }
}
