/**
 * Record Store IPC (Brief 273). The client is ../record-store-client.ts.
 *
 *   'record-store:cached'      ()           → StorePage | null   this Mac's copy, no network
 *   'record-store:refresh'     ()           → StorePage | null   homemini's; null = no answer
 *   'record-store:not-for-me'  (id, away)   → boolean            false = homemini didn't take it
 */
import { app } from 'electron'
import { join } from 'node:path'
import type { IpcRegistrar } from '../ipc-register.ts'
import { MOBILE_BACKEND_URL } from './recommendations-ipc.ts'
import { createRecordStoreClient } from '../record-store-client.ts'

export function registerRecordStoreIpc(ipc: IpcRegistrar): void {
  const client = createRecordStoreClient({ baseUrl: MOBILE_BACKEND_URL, cachePath: join(app.getPath('userData'), 'record-store.json') })
  ipc.handle('record-store:cached', async () => client.cached(), { refuse: null })
  ipc.handle('record-store:refresh', async () => client.refresh(), { refuse: null })
  ipc.handle('record-store:not-for-me', async (_e, id: unknown, away: unknown) =>
    typeof id === 'string' && id.length <= 400 ? client.notForMe(id, away === true) : false, { refuse: false })
}
