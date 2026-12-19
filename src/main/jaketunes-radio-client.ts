/**
 * JakeTunes Radio client (2026-12-13): the desktop's half of homemini's
 * `GET /api/radio/stations` and `GET /api/radio/:id` (JakeTunesMobile
 * backend/src/routes/radio.ts; the shapes are read by
 * src/common/jaketunes-radio.ts). Read-only toward homemini: GET only. No cache:
 * the radio is live on homemini's clock, so with homemini away there is no
 * radio, and the page says so.
 *
 * The companion header comes from withCompanionInit (hub-companion.ts). Nothing
 * here logs a request, a header or an error's own text, so the token can never
 * reach a log line.
 *
 * Pure of electron: fetch is injected (__tests__/jaketunes-radio-client.test.ts).
 */
import { withCompanionInit } from './hub-companion.ts'
import {
  parseRadioStations, parseRadioStationDoc, RADIO_BREAK_KEY,
  type RadioStationResult, type RadioStationsResult,
} from '../common/jaketunes-radio.ts'

export type { RadioMiss, RadioStationResult, RadioStationsResult } from '../common/jaketunes-radio.ts'

export interface FetchReply { ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer?(): Promise<ArrayBuffer> }
export type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<FetchReply>

export interface JakeTunesRadioClientOptions {
  /** homemini backend origin, e.g. http://homemini:3000. */
  baseUrl: string
  fetchImpl?: FetchLike
  timeoutMs?: number
  warn?: (msg: string) => void
}

export function createJakeTunesRadioClient(opts: JakeTunesRadioClientOptions) {
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike)
  const base = opts.baseUrl.replace(/\/+$/, '')
  const timeoutMs = opts.timeoutMs ?? 8_000
  const warn = opts.warn ?? ((m: string) => console.warn(m))

  async function get(path: string): Promise<{ status: number; body: unknown } | null> {
    try {
      const res = await fetchImpl(`${base}${path}`, withCompanionInit({ signal: AbortSignal.timeout(timeoutMs) }) as Record<string, unknown>)
      if (!res.ok) return { status: res.status, body: null }
      return { status: res.status, body: await res.json().catch(() => undefined) }
    } catch {
      warn(`[jt-radio] homemini didn't answer ${path}`)
      return null
    }
  }

  return {
    async stations(): Promise<RadioStationsResult> {
      const r = await get('/api/radio/stations')
      if (!r || r.body === null) return { ok: false, reason: 'unreachable' }
      const stations = parseRadioStations(r.body)
      return stations ? { ok: true, stations } : { ok: false, reason: 'bad-answer' }
    },
    async station(id: string): Promise<RadioStationResult> {
      const r = await get(`/api/radio/${encodeURIComponent(id)}`)
      if (!r) return { ok: false, reason: 'unreachable' }
      if (r.status === 404) return { ok: false, reason: 'unknown' }
      if (r.body === null) return { ok: false, reason: 'unreachable' }
      const doc = parseRadioStationDoc(r.body)
      return doc ? { ok: true, doc } : { ok: false, reason: 'bad-answer' }
    },
    /** The sound of a commercial, a station ID or the news; null when there is none. */
    async voice(key: string): Promise<Uint8Array | null> {
      if (!RADIO_BREAK_KEY.test(key)) return null
      try {
        const res = await fetchImpl(`${base}/api/radio/voice/${key}`, withCompanionInit({ signal: AbortSignal.timeout(timeoutMs) }) as Record<string, unknown>)
        const bytes = res.ok && res.arrayBuffer ? new Uint8Array(await res.arrayBuffer()) : null
        return bytes?.length ? bytes : null
      } catch {
        warn(`[jt-radio] homemini didn't answer for ${key}`)
        return null
      }
    },
  }
}
