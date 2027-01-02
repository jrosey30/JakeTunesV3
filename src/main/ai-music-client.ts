/**
 * homemini's AI-music list (common/ai-music.ts): read it, and keep a song or put it back.
 * Nothing is queued on this Mac: a Keep that homemini didn't hear says so.
 */
import { parseAiMusicList, type AiMusicList } from '../common/ai-music.ts'
import { isSongId } from '../common/song-id.ts'
import { withCompanionInit } from './hub-companion.ts'
import type { FetchLike } from './top1000-client.ts'

export function createAiMusicClient(opts: { baseUrl: string; fetchImpl?: FetchLike; timeoutMs?: number; warn?: (m: string) => void }) {
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike)
  const timeoutMs = opts.timeoutMs ?? 15_000
  const warn = opts.warn ?? ((m: string) => console.warn(m))
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/api/ai-music`
  return {
    async list(): Promise<{ ok: true; list: AiMusicList } | { ok: false }> {
      try {
        const res = await fetchImpl(url, withCompanionInit({ method: 'GET', signal: AbortSignal.timeout(timeoutMs) }) as Record<string, unknown>)
        const list = res.status === 200 ? parseAiMusicList(await res.json()) : null
        return list ? { ok: true, list } : { ok: false }
      } catch (err) {
        warn(`[ai-music] list failed: ${(err as Error)?.message ?? err}`)
        return { ok: false }
      }
    },
    async keep(id: unknown, keep: unknown): Promise<{ ok: boolean }> {
      if (!isSongId(id) || typeof keep !== 'boolean') return { ok: false }
      try {
        const res = await fetchImpl(`${url}/keep`, withCompanionInit({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, keep }), signal: AbortSignal.timeout(timeoutMs) }) as Record<string, unknown>)
        return { ok: res.status === 200 }
      } catch (err) {
        warn(`[ai-music] keep failed: ${(err as Error)?.message ?? err}`)
        return { ok: false }
      }
    },
  }
}
