/**
 * Where Jake left off in each Full Set, on this Mac only (common/fullset-resume.ts
 * holds the rules). One small file in the app's data folder,
 * `fullset-positions.json`, keyed by mergedTrackId; never library.json, never
 * the NAS. Written through writeJsonAtomic, one write at a time, in order.
 */
import { readFile } from 'node:fs/promises'
import { writeJsonAtomic } from './atomic-write.ts'
import { parseFullSetPositions, withSpot, type FullSetPositions, type SavedSpot } from '../common/fullset-resume.ts'

export const FULLSET_POSITIONS_FILE = 'fullset-positions.json'

export interface FullSetPositionsStore {
  load: () => Promise<FullSetPositions>
  /** `null` clears the spot. Rejects when the write fails or the input is bad. */
  set: (mergedTrackId: number, spot: SavedSpot | null) => Promise<void>
}

export function createFullSetPositionsStore(
  path: string,
  write: (path: string, data: unknown) => Promise<void> = (p, d) => writeJsonAtomic(p, d),
): FullSetPositionsStore {
  let doc: FullSetPositions | null = null
  let chain: Promise<unknown> = Promise.resolve()

  async function current(): Promise<FullSetPositions> {
    if (doc) return doc
    try {
      doc = parseFullSetPositions(JSON.parse(await readFile(path, 'utf-8')))
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') console.warn('[fullset-positions] unreadable, starting empty:', err instanceof Error ? err.message : err)
      doc = parseFullSetPositions(null)
    }
    return doc
  }

  function queue<T>(job: () => Promise<T>): Promise<T> {
    const run = chain.then(job)
    chain = run.catch((err) => { console.warn('[fullset-positions] write failed:', err instanceof Error ? err.message : err) })
    return run
  }

  return {
    load: () => queue(current),
    set: (mergedTrackId, spot) => {
      if (!Number.isInteger(mergedTrackId) || mergedTrackId <= 0) return Promise.reject(new Error('bad merged track id'))
      return queue(async () => {
        const before = await current()
        const next = withSpot(before, mergedTrackId, spot)
        if (next === before) return
        await write(path, next)
        doc = next
      })
    },
  }
}
