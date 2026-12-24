/**
 * This Mac's copy of homemini's artist extras (Brief 275, 2026-12-24): Top 1000 count, iPods,
 * records Jake does not have, nearest library artists (common/artist-extras.ts). One file in
 * userData, read once into memory, so the artist page has them on its first frame and shows the
 * same numbers as the phone.
 *
 * The same shape as the profile sync (artist-profile-client.ts syncAll): 200 names a request to
 * homemini's BATCH route with the etags held; "same" costs a few bytes; "unavailable" is never
 * saved; homemini away or too old changes nothing. It never asks about one artist at a time and
 * never touches /api/artist/:name/profile (a 404 there queues a paid build on homemini).
 *
 * Electron-free: fetch and the file are injected (__tests__/artist-extras-client.test.ts).
 */
import { readFile } from 'node:fs/promises'
import { writeJsonAtomic } from './atomic-write.ts'
import { withCompanionInit } from './hub-companion.ts'
import { ARTIST_EXTRAS_BATCH, ARTIST_EXTRAS_PATH, parseArtistExtras, type ArtistExtras } from '../common/artist-extras.ts'

export interface ExtrasFetchReply { ok: boolean; status: number; json(): Promise<unknown> }
export type ExtrasFetchLike = (url: string, init?: Record<string, unknown>) => Promise<ExtrasFetchReply>

export interface ArtistExtrasClientOptions {
  /** homemini backend origin, e.g. http://homemini:3000. */
  baseUrl: string
  /** userData/artist-extras.json. */
  file: string
  fetchImpl?: ExtrasFetchLike
  warn?: (key: string, msg: string) => void
  timeoutMs?: number
  /** The pause between two requests (this is background work). */
  gapMs?: number
}

export interface ExtrasSyncResult {
  ok: boolean
  /** Artists whose extras are new or different, by name. */
  changed: Record<string, ArtistExtras>
  same: number
  unavailable: number
  dropped: number
  requests: number
  /** homemini has no batch route (an older build). */
  unsupported?: boolean
}

export interface ArtistExtrasClient {
  /** Every artist's extras held on this Mac (disk only, no network). */
  all(): Promise<Record<string, ArtistExtras>>
  /** Refresh the copy for these artists (the library's, as the page asks for them). */
  syncAll(names: readonly string[]): Promise<ExtrasSyncResult>
}

interface Held { etag: string; extras: ArtistExtras }
interface ExtrasFile { v: 1; artists: Record<string, Held> }

export function createArtistExtrasClient(opts: ArtistExtrasClientOptions): ArtistExtrasClient {
  const fetchImpl: ExtrasFetchLike = opts.fetchImpl ?? (fetch as unknown as ExtrasFetchLike)
  const warn = opts.warn ?? ((_k: string, m: string) => console.warn(m))
  const timeoutMs = opts.timeoutMs ?? 20_000
  const gapMs = opts.gapMs ?? 250
  const base = opts.baseUrl.replace(/\/+$/, '')
  let held: Map<string, Held> | null = null
  let running: Promise<ExtrasSyncResult> | null = null

  async function load(): Promise<Map<string, Held>> {
    if (held) return held
    const map = new Map<string, Held>()
    try {
      const raw = JSON.parse(await readFile(opts.file, 'utf-8')) as Partial<ExtrasFile> | null
      if (raw && raw.v === 1 && raw.artists && typeof raw.artists === 'object') {
        for (const [name, entry] of Object.entries(raw.artists)) {
          const extras = parseArtistExtras(entry?.extras)
          if (extras && typeof entry?.etag === 'string' && entry.etag) map.set(name, { etag: entry.etag, extras })
        }
      }
    } catch { /* none yet, or torn: an empty copy, filled by the next sync */ }
    held = map
    return map
  }

  async function save(map: Map<string, Held>): Promise<void> {
    const file: ExtrasFile = { v: 1, artists: Object.fromEntries(map) }
    await writeJsonAtomic(opts.file, file, false)
  }

  async function run(names: readonly string[]): Promise<ExtrasSyncResult> {
    const map = await load()
    const seen = new Set<string>()
    const list: string[] = []
    for (const raw of names) {
      const n = String(raw ?? '').trim()
      if (!n || n.length > 300 || seen.has(n)) continue
      seen.add(n); list.push(n)
    }
    const out: ExtrasSyncResult = { ok: true, changed: {}, same: 0, unavailable: 0, dropped: 0, requests: 0 }
    for (let i = 0; i < list.length; i += ARTIST_EXTRAS_BATCH) {
      if (i > 0 && gapMs > 0) await new Promise((r) => setTimeout(r, gapMs))
      const chunk = list.slice(i, i + ARTIST_EXTRAS_BATCH)
      const have: Record<string, string> = {}
      for (const n of chunk) { const h = map.get(n); if (h) have[n] = h.etag }
      let res: ExtrasFetchReply
      try {
        res = await fetchImpl(`${base}${ARTIST_EXTRAS_PATH}`, withCompanionInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ names: chunk, have }),
          signal: AbortSignal.timeout(timeoutMs),
        }) as Record<string, unknown>)
      } catch (err) {
        warn('unreachable', `[artist-extras] homemini did not answer: ${err instanceof Error ? err.message : String(err)}`)
        out.ok = false
        break
      }
      out.requests++
      if (res.status === 404) { out.ok = false; out.unsupported = true; break }
      if (!res.ok) { warn('status', `[artist-extras] batch answered HTTP ${res.status}`); out.ok = false; break }
      const body = await res.json().catch(() => null) as { extras?: Record<string, unknown> } | null
      if (!body || !body.extras || typeof body.extras !== 'object') {
        warn('shape', '[artist-extras] the batch reply is not a list of extras: nothing changed')
        out.ok = false
        break
      }
      for (const n of chunk) {
        const a = body.extras[n] as { etag?: unknown; extras?: unknown; same?: unknown; unavailable?: unknown } | undefined
        if (!a || typeof a !== 'object') continue
        if (a.same === true) { out.same++; continue }
        if (a.unavailable === true) { out.unavailable++; continue }
        const extras = parseArtistExtras(a.extras)
        if (!extras || typeof a.etag !== 'string' || !a.etag) continue
        map.set(n, { etag: a.etag, extras })
        out.changed[n] = extras
      }
    }
    // An artist that left the library: only a whole run that worked may drop one.
    if (out.ok && list.length > 0) {
      for (const n of [...map.keys()]) if (!seen.has(n)) { map.delete(n); out.dropped++ }
    }
    if (Object.keys(out.changed).length > 0 || out.dropped > 0) {
      try { await save(map) } catch (err) { warn('save', `[artist-extras] could not save: ${err instanceof Error ? err.message : String(err)}`) }
    }
    return out
  }

  return {
    async all() {
      const map = await load()
      const out: Record<string, ArtistExtras> = {}
      for (const [n, h] of map) out[n] = h.extras
      return out
    },
    syncAll(names) {
      if (running) return running
      running = run(names).finally(() => { running = null })
      return running
    },
  }
}
