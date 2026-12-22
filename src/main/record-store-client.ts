/**
 * The Record Store's client (Brief 273): homemini's GET /api/store-picks, kept
 * on this Mac's disk so the page paints at once and opens with homemini away.
 * "Not for me" is homemini's to keep, so it counts on every Mac.
 * Pure of electron: fetch is injected.
 */
import { readFile } from 'node:fs/promises'
import { withCompanionInit } from './hub-companion.ts'
import { writeJsonAtomic } from './atomic-write.ts'
import { parseStorePage, type StorePage } from '../common/record-store-doc.ts'
import type { FetchLike } from './friend-share-client.ts'

const TIMEOUT_MS = 10_000

export function createRecordStoreClient(opts: { baseUrl: string; cachePath: string; fetchImpl?: FetchLike }) {
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike)
  const base = opts.baseUrl.replace(/\/+$/, '').replace(/\/audio$/, '')
  const init = (method: string) => withCompanionInit({ method, signal: AbortSignal.timeout(TIMEOUT_MS) }) as Record<string, unknown>
  return {
    /** The copy on disk, or null. */
    async cached(): Promise<StorePage | null> {
      try { return parseStorePage(JSON.parse(await readFile(opts.cachePath, 'utf8'))) } catch { return null }
    },
    /** homemini's store now; null when it didn't answer (the copy on disk stands). */
    async refresh(): Promise<StorePage | null> {
      try {
        const res = await fetchImpl(`${base}/api/store-picks`, init('GET'))
        const page = res.status === 200 ? parseStorePage(await res.json()) : null
        if (page) await writeJsonAtomic(opts.cachePath, page).catch(() => { /* the next visit asks again */ })
        return page
      } catch { return null }
    },
    /** Take a record away for good, or bring it back. False: homemini didn't take it. */
    async notForMe(id: string, away: boolean): Promise<boolean> {
      try { return (await fetchImpl(`${base}/api/store-picks/not-for-me/${encodeURIComponent(id)}`, init(away ? 'PUT' : 'DELETE'))).status === 200 } catch { return false }
    },
  }
}
