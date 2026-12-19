/**
 * The Top 1000 from homemini (contract: common/top1000-doc.ts). No caching here. Pure of
 * electron — fetch is injected so it runs under node:test (__tests__/top1000-client.test.ts).
 */
import { withCompanionInit } from './hub-companion.ts'
import { parseQuizList, type QuizListEntry, type QuizProgress } from '../common/top1000-doc.ts'

export interface FetchReply { ok: boolean; status: number; json(): Promise<unknown> }
export type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<FetchReply>

export interface Top1000ClientOptions {
  baseUrl: string
  fetchImpl?: FetchLike
  timeoutMs?: number
  warn?: (msg: string) => void
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const OFFLINE = 'Offline.'

export function createTop1000Client(opts: Top1000ClientOptions) {
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike)
  const timeoutMs = opts.timeoutMs ?? 15_000
  const warn = opts.warn ?? ((m: string) => console.warn(m))
  const base = `${opts.baseUrl.replace(/\/+$/, '')}/api/top1000`

  async function call(path: string, init: Record<string, unknown>): Promise<{ status: number; body: unknown } | null> {
    try {
      const res = await fetchImpl(`${base}${path}`, withCompanionInit({ ...init, signal: AbortSignal.timeout(timeoutMs) }) as Record<string, unknown>)
      return { status: res.status, body: await res.json().catch(() => null) }
    } catch (err) {
      warn(`[top1000] ${path || '/'} failed: ${(err as Error)?.message ?? err}`)
      return null
    }
  }

  return {
    /** The published Top 1000 (playlist, sidebar, iPod sync). */
    async list(): Promise<Result<{ progress: QuizProgress; list: QuizListEntry[]; comparedTo?: string | null }>> {
      const r = await call('', { method: 'GET' })
      if (!r) return { ok: false, error: OFFLINE }
      const doc = r.status === 200 ? parseQuizList(r.body) : null
      return doc ? { ok: true, value: doc } : { ok: false, error: 'The Top 1000 list came back unreadable.' }
    },
  }
}
