/**
 * Related artists on the artist page (2026-10-22, Jake: "the desktop reads the
 * SAME homemini route the phone uses, so both devices show the identical
 * list" and "never list the artist on their own page").
 *
 * homemini names the band(s), the band's notable members, their side projects
 * and a few similar artists (GET /api/artist/:name/related — Claude Haiku,
 * the question below, cached a day on homemini). This Mac asks homemini first,
 * with the companion header like its other homemini reads, and only asks
 * Claude itself — the same question, the same parse — when homemini is
 * unreachable or errors, so the section never goes blank.
 *
 * Cache: the one this handler always had (a day, per artist, in main), now
 * holding only homemini's answers. A local fallback answer is not kept, so
 * the next look asks homemini again and the two devices converge as soon as
 * it is back. (homemini caches a day itself.)
 *
 * On disk too (2026-12-04, Desktop Artist Experience): homemini's answer per
 * artist in `dir`, so the first visit after a relaunch shows the list at once
 * instead of asking again, and offline it shows instead of waiting out the
 * 15 s timeout and then asking Claude (which fails too offline). A copy older
 * than a day is shown at once and asked for again behind it; the next visit
 * gets the new list.
 *
 * ⚠️ TWIN: JakeTunesMobile backend/src/util/relatedArtists.ts (the prompt, the
 * parse, the self filter, the 16 cap — change them in both or neither) and
 * backend/src/routes/relatedArtists.ts (the route). Phone chips:
 * ios/JakeTunesMobile/RelatedArtists.swift.
 *
 * Electron-free: the Claude call and fetch are injected; node --test loads it.
 */
import { parseRelatedArtists, type RelatedArtist } from './artist-groups-core.ts'
import { nameKey } from '../common/fold-text.ts'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withCompanionInit } from './hub-companion.ts'
import type { ProfileFetchLike } from './artist-profile-client.ts'

/** Cached a day per artist (band lineups don't change). */
export const RELATED_TTL_MS = 24 * 60 * 60 * 1000
/** The first 16. */
export const RELATED_MAX = 16
export const RELATED_MAX_TOKENS = 800
/** A first lookup on homemini asks Claude (a few seconds); longer than this and the Mac asks for itself. */
const HOMEMINI_TIMEOUT_MS = 15_000

export const RELATED_SYSTEM = 'You are a precise music encyclopedia listing artists a fan should explore. Return only real, well-established MUSICAL artists related to the subject — bands, their NOTABLE members (ones with real recording careers of their own), those members\' own bands/side projects, and a few genuinely similar or closely-allied recording artists. NEVER include producers, engineers, managers, songwriters-for-hire, or minor/early former members who left before the act\'s success or had no recording career of their own (e.g. for the Beatles: exclude George Martin, Pete Best, Stuart Sutcliffe). Never invent a relationship.'

export function relatedUserPrompt(name: string): string {
  return `List the recording artists most directly related to "${name}" — for a fan who likes them and wants similar or adjacent artists to explore. Include: the band(s) they are/were in, that band's NOTABLE members (the ones with real careers of their own), those members' side projects/aliases/other bands, and a few genuinely similar artists. EXCLUDE producers, engineers, managers, and minor/early members. Return ONLY JSON — an array of {"name","relation"} where relation is one of "band","member","sideProject","similar" (use "similar" for similar/adjacent artists). 6–12 entries, most relevant first. No prose, no code fence.`
}

// ── Never the artist itself ─────────────────────────────────────────────────

/** An artist's name as the list compares it: the shared name fold (accents,
 *  case, punctuation — "Beyoncé" is "Beyonce"), minus a leading "the"
 *  ("The Beatles" is "Beatles"). */
export function selfKey(name: string): string {
  return nameKey(name).replace(/^the /, '')
}

/** The list without the artist whose page it is: the model sometimes names the
 *  act itself ("Red Hot Chili Peppers · band" on its own page). Order kept; a
 *  name that folds to nothing is never treated as self.
 *  ⚠️ TWIN: JakeTunesMobile backend/src/util/relatedArtists.ts dropSelf and
 *  ios RelatedArtists.swift withoutSelf. */
export function dropSelf(related: RelatedArtist[], artist: string): RelatedArtist[] {
  const me = selfKey(artist)
  if (!me) return related
  return related.filter((r) => selfKey(r.name) !== me)
}

// ── The client ──────────────────────────────────────────────────────────────

/** Where the list came from: homemini (the one both devices share) or this Mac's own ask. */
export type RelatedSource = 'homemini' | 'local'
export type RelatedReply =
  | { ok: true; related: RelatedArtist[]; source: RelatedSource }
  | { ok: false; error: string }

export interface RelatedArtistsOptions {
  /** homemini backend origin, e.g. http://homemini:3000 (no trailing slash needed). */
  baseUrl: string
  /** This Mac's own ask (the fallback): (system, user) → the reply's text. Throws on failure. */
  askLocal: (system: string, user: string) => Promise<string>
  fetchImpl?: ProfileFetchLike
  now?: () => number
  timeoutMs?: number
  warn?: (key: string, msg: string) => void
  /** How a thrown error reads in the reply (main passes safeIpcError). */
  errorText?: (err: unknown) => string
  /** Where homemini's answers are kept (userData/related-artists); none = memory only. */
  dir?: string
}

export interface RelatedArtistsClient {
  get(artist: string): Promise<RelatedReply>
}

export function createRelatedArtistsClient(opts: RelatedArtistsOptions): RelatedArtistsClient {
  const fetchImpl: ProfileFetchLike = opts.fetchImpl ?? (fetch as unknown as ProfileFetchLike)
  const now = opts.now ?? Date.now
  const warn = opts.warn ?? ((_k: string, m: string) => console.warn(m))
  const timeoutMs = opts.timeoutMs ?? HOMEMINI_TIMEOUT_MS
  const errorText = opts.errorText ?? ((err: unknown) => (err instanceof Error ? err.message : String(err)))
  const base = opts.baseUrl.replace(/\/+$/, '')
  const cache = new Map<string, { related: RelatedArtist[]; at: number }>()
  const fileOf = (key: string): string | null => (opts.dir ? join(opts.dir, `${createHash('md5').update(key).digest('hex')}.json`) : null)

  async function fromDisk(key: string): Promise<{ related: RelatedArtist[]; at: number } | null> {
    const file = fileOf(key)
    if (!file) return null
    try {
      const j = JSON.parse(await readFile(file, 'utf-8')) as { key?: unknown; related?: unknown; at?: unknown }
      if (j.key !== key || !Array.isArray(j.related) || typeof j.at !== 'number' || j.at > now()) return null
      return { related: parseRelatedArtists(JSON.stringify(j.related)), at: j.at }
    } catch { return null /* none, or torn */ }
  }

  async function toDisk(key: string, hit: { related: RelatedArtist[]; at: number }): Promise<void> {
    const file = fileOf(key)
    if (!file || !opts.dir) return
    try {
      await mkdir(opts.dir, { recursive: true })
      const tmp = `${file}.${process.pid}.${now()}.tmp`
      await writeFile(tmp, JSON.stringify({ key, ...hit }))
      await rename(tmp, file)
    } catch (err) {
      warn('related:disk', `[related] could not keep the list for ${key}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** homemini's list into memory and disk; null when homemini could not give one. */
  async function askHub(name: string, key: string): Promise<RelatedArtist[] | null> {
    const hub = await fromHomemini(name)
    if (!hub) return null
    const related = dropSelf(hub, name).slice(0, RELATED_MAX)
    const hit = { related, at: now() }
    cache.set(key, hit)
    await toDisk(key, hit)
    return related
  }

  const behind = new Map<string, Promise<unknown>>()
  function refreshBehind(name: string, key: string): void {
    if (behind.has(key)) return
    const run = askHub(name, key).catch(() => null).finally(() => { behind.delete(key) })
    behind.set(key, run)
  }

  /** homemini's list, or null for any reason it could not give one. */
  async function fromHomemini(name: string): Promise<RelatedArtist[] | null> {
    let res
    try {
      res = await fetchImpl(`${base}/api/artist/${encodeURIComponent(name)}/related`, withCompanionInit({ signal: AbortSignal.timeout(timeoutMs) }) as Record<string, unknown>)
    } catch (err) {
      warn('related:away', `[related] homemini unreachable for ${name}: ${err instanceof Error ? err.message : String(err)} — asking locally`)
      return null
    }
    if (!res.ok) {
      warn('related:http', `[related] homemini answered ${res.status} for ${name} — asking locally`)
      return null
    }
    const body = await res.json().catch(() => null) as { ok?: unknown; related?: unknown } | null
    if (!body || body.ok === false || !Array.isArray(body.related)) {
      warn('related:junk', `[related] homemini's answer for ${name} was not a list — asking locally`)
      return null
    }
    // Through the same parse and whitelist as a local answer: one set of rules.
    return parseRelatedArtists(JSON.stringify(body.related))
  }

  return {
    async get(artist: string): Promise<RelatedReply> {
      const name = String(artist || '').trim()
      if (!name) return { ok: true, related: [], source: 'local' }
      const key = name.toLowerCase()
      let hit = cache.get(key)
      if (!hit) { const kept = await fromDisk(key); if (kept) { hit = kept; cache.set(key, kept) } }
      if (hit) {
        // A day old or more: shown now, asked for again behind it.
        if (now() - hit.at >= RELATED_TTL_MS) refreshBehind(name, key)
        return { ok: true, related: dropSelf(hit.related, name).slice(0, RELATED_MAX), source: 'homemini' }
      }

      const hub = await askHub(name, key)
      if (hub) return { ok: true, related: hub, source: 'homemini' }
      try {
        const text = await opts.askLocal(RELATED_SYSTEM, relatedUserPrompt(name))
        return { ok: true, related: dropSelf(parseRelatedArtists(text), name).slice(0, RELATED_MAX), source: 'local' }
      } catch (err) {
        return { ok: false, error: errorText(err) }
      }
    },
  }
}
