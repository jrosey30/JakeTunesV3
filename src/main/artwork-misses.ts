/**
 * Albums the internet has no cover for, remembered (Project Fluidity Step 5, 2026-12-03).
 *
 * The usage log, 2026-11-27 → 12-03: `fetch-album-art` failed 135 times ("No matching artwork
 * found") and succeeded 21. On workmini they came in bursts of exactly 16, one per launch: the
 * renderer's start-up sample (App.tsx STARTUP_NETWORK_ART_CAP) takes the first 16 albums with no
 * art, in library order, so every launch asked the same 16 again: a MusicBrainz lookup (one a
 * second, shared with lookups a person is waiting on), a Cover Art Archive check and two Deezer
 * searches each.
 *
 * An automatic fetch that finds nothing is remembered for MISS_TTL_MS; the next automatic fetch
 * of that album answers at once. A fetch a person asked for (`force`, Get Info's "Get Album
 * Artwork") always goes to the network, and a cover found for an album forgets its miss.
 * DISPOSABLE: losing the file only means asking again. Bounded: MAX_MISSES, oldest first.
 */
import { readFile } from 'fs/promises'
import { writeJsonAtomic } from './atomic-write.ts'
import { latestWins } from './single-flight.ts'

export const MISS_TTL_MS = 30 * 24 * 3600_000
export const MAX_MISSES = 5000

export interface MissMemory {
  /** An automatic fetch of this album found nothing less than MISS_TTL_MS ago. */
  remembered(key: string): Promise<boolean>
  note(key: string): Promise<void>
  forget(key: string): Promise<void>
}

export function createMissMemory(file: string, now: () => number = () => Date.now()): MissMemory {
  let misses: Map<string, number> | null = null
  const load = async (): Promise<Map<string, number>> => {
    if (misses) return misses
    const m = new Map<string, number>()
    try {
      const raw = JSON.parse(await readFile(file, 'utf-8')) as Record<string, unknown>
      for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && Number.isFinite(v)) m.set(k, v)
    } catch { /* none yet, or unreadable: start empty */ }
    misses ??= m
    return misses
  }
  const save = latestWins(async () => {
    if (!misses) return
    try { await writeJsonAtomic(file, Object.fromEntries(misses), false) } catch { /* disposable */ }
  })
  return {
    async remembered(key) {
      const m = await load()
      const at = m.get(key)
      if (at === undefined) return false
      if (now() - at < MISS_TTL_MS) return true
      m.delete(key)
      void save()
      return false
    },
    async note(key) {
      const m = await load()
      m.delete(key)
      m.set(key, now())
      while (m.size > MAX_MISSES) m.delete(m.keys().next().value as string)
      await save()
    },
    async forget(key) {
      const m = await load()
      if (m.delete(key)) await save()
    },
  }
}
