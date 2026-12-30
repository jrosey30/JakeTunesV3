/**
 * Record Store IPC (Brief 273). The client is ../record-store-client.ts.
 *
 *   'store-picks:cached'      ()           → StorePage | null   this Mac's copy, no network
 *   'store-picks:refresh'     ()           → StorePage | null   homemini's; null = no answer
 *   'store-picks:not-for-me'  (id, away)   → boolean            true once it is on this Mac's disk
 *   'store-picks:saved'       (id)         → boolean            he saved it; the same
 *   'store-picks:tracks'      (id)         → StoreTracksAnswer  an album's songs, or why there are none to show
 */
import { app } from 'electron'
import { join } from 'node:path'
import type { IpcRegistrar } from '../ipc-register.ts'
import { MOBILE_BACKEND_URL } from './recommendations-ipc.ts'
import { createRecordStoreClient } from '../record-store-client.ts'

export function registerRecordStoreIpc(ipc: IpcRegistrar): void {
  const client = createRecordStoreClient({ baseUrl: MOBILE_BACKEND_URL, cachePath: join(app.getPath('userData'), 'record-store.json'), saidPath: join(app.getPath('userData'), 'record-store-said.json') })
  // A "Not for me" from when homemini was away.
  setTimeout(() => { void client.catchUp() }, 60_000).unref()
  ipc.handle('store-picks:cached', async () => client.cached(), { refuse: null })
  ipc.handle('store-picks:refresh', async () => client.refresh(), { refuse: null })
  ipc.handle('store-picks:not-for-me', async (_e, id: unknown, away: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 400) return false
    await client.notForMe(id, away === true)
    return true
  }, { refuse: false })
  ipc.handle('store-picks:saved', async (_e, id: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 400) return false
    await client.saved(id)
    return true
  }, { refuse: false })
  ipc.handle('store-picks:tracks', async (_e, id: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 400) return { ok: false, why: 'none' }
    return client.tracks(id)
  }, { refuse: { ok: false, why: 'away' } })
}
