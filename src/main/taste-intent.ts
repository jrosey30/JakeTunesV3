/**
 * How much more he chooses a song than it merely plays, for the suggestion strip (Brief 278).
 *
 * homemini works it out and has the one switch for it; GET /api/taste-intent says `usable: false`
 * until Jake turns it on, and the strip is then exactly what it was. Asked for when a playlist page
 * opens, kept ten minutes in memory, never on disk. No answer, an old build or anything odd is
 * "not usable": this may nudge the taste term, never hold the page up or decide by itself.
 *
 * ⚠️ TWIN: JakeTunesMobile backend/src/routes/tasteIntent.ts.
 */
import { withCompanionInit } from './hub-companion.ts'

export const TASTE_INTENT_KEEP_MS = 10 * 60_000
export const TASTE_INTENT_FRESH_MS = 72 * 3600_000
const TIMEOUT_MS = 1500

export type TasteIntent = { ok: true; usable: false } | { ok: true; usable: true; adj: Record<string, number> }
const NONE: TasteIntent = { ok: true, usable: false }

/** Pure: each song's nudge, -1..1. Anything malformed anywhere is "not usable", never half of it. */
export function parseTasteIntent(o: unknown, nowMs: number): TasteIntent {
  const s = o as { usable?: unknown; builtAt?: unknown; tracks?: unknown } | null
  if (!s || typeof s !== 'object' || s.usable !== true || !s.tracks || typeof s.tracks !== 'object' || Array.isArray(s.tracks)) return NONE
  if (s.builtAt !== undefined) {
    const at = typeof s.builtAt === 'string' ? Date.parse(s.builtAt) : NaN
    if (!(nowMs - at <= TASTE_INTENT_FRESH_MS)) return NONE
  }
  const adj: Record<string, number> = {}
  for (const [id, v] of Object.entries(s.tracks)) {
    if (!/^(0|[1-9]\d{0,14})$/.test(id) || typeof v !== 'number' || !(v >= -1 && v <= 1)) return NONE
    adj[id] = v
  }
  return Object.keys(adj).length ? { ok: true, usable: true, adj } : NONE
}

export interface TasteIntentHost {
  hubBase?: () => string | null
  fetchImpl?: typeof fetch
  now?: () => number
}

export function createTasteIntent(host: TasteIntentHost): () => Promise<TasteIntent> {
  const now = host.now ?? Date.now
  let kept: { at: number; value: TasteIntent } | null = null
  let asking: Promise<TasteIntent> | null = null
  const ask = async (): Promise<TasteIntent> => {
    const base = host.hubBase?.()
    if (!base) return NONE
    try {
      const res = await (host.fetchImpl ?? fetch)(`${base}/api/taste-intent`, withCompanionInit({ headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) }))
      return res.ok ? parseTasteIntent(await res.json(), now()) : NONE
    } catch {
      return NONE
    }
  }
  return () => {
    if (kept && now() - kept.at < TASTE_INTENT_KEEP_MS) return Promise.resolve(kept.value)
    asking ??= ask().then((value) => { kept = { at: now(), value }; asking = null; return value })
    return asking
  }
}

let current: () => Promise<TasteIntent> = async () => NONE
export function startTasteIntent(host: TasteIntentHost): void { current = createTasteIntent(host) }
export const currentTasteIntent = (): Promise<TasteIntent> => current()
