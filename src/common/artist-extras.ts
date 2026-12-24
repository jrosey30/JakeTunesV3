/**
 * What homemini knows about an artist that this Mac does not work out for itself (Brief 275):
 * how many of their songs are in the published Top 1000, how many iPods carry them, the records
 * Jake does not have, and the library artists nearest to them. The phone's artist page reads the
 * same answers, so the two never disagree.
 *
 * ⚠️ CONTRACT: JakeTunesMobile backend/src/routes/artistExtras.ts + util/artistExtras.ts.
 *   POST /api/artist-extras/batch   { names: string[] (≤ 250), have?: { name: etag } }
 *     → { ok, extras: { [name]: { etag, extras } | { same: true } | { unavailable: true } } }
 *   It never queues work on homemini and never answers "missing". `unavailable` (homemini could
 *   not read something just then) is never saved: what is held stays.
 * Phone twin: ios/JakeTunesMobile/ArtistExtras.swift.
 *
 * Pure and import-free.
 */
export interface ArtistExtrasRecord { title: string; year?: number; type?: string }

export interface ArtistExtras {
  /** homemini is sure which artist this is, so `notOwned` may be shown. */
  recordsKnown: boolean
  notOwned: ArtistExtrasRecord[]
  /** Library artists nearest to this one, by name. */
  near: string[]
  top1000: number
  ipods: number
}

export const ARTIST_EXTRAS_PATH = '/api/artist-extras/batch'
/** Names per request (homemini takes 250; the phone asks 200 too). */
export const ARTIST_EXTRAS_BATCH = 200

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** One artist's extras from homemini's JSON, or null when it is not that shape. Unknown fields are dropped. */
export function parseArtistExtras(raw: unknown): ArtistExtras | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const notOwned: ArtistExtrasRecord[] = []
  if (Array.isArray(r.notOwned)) {
    for (const item of r.notOwned.slice(0, 200)) {
      if (!item || typeof item !== 'object') continue
      const it = item as Record<string, unknown>
      const title = typeof it.title === 'string' ? it.title.trim().slice(0, 300) : ''
      if (!title) continue
      const rec: ArtistExtrasRecord = { title }
      if (typeof it.year === 'number' && it.year > 1000 && it.year < 9999) rec.year = Math.floor(it.year)
      if (typeof it.type === 'string' && it.type.trim()) rec.type = it.type.trim().slice(0, 40)
      notOwned.push(rec)
    }
  }
  const near = Array.isArray(r.near)
    ? r.near.filter((n): n is string => typeof n === 'string' && !!n.trim()).map((n) => n.trim().slice(0, 300)).slice(0, 40)
    : []
  return { recordsKnown: r.recordsKnown === true, notOwned, near, top1000: count(r.top1000), ipods: count(r.ipods) }
}
