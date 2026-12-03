/**
 * The sidebar's CD poll, kept cheap (Project Fluidity P4-3, 2026-12-03).
 *
 * The sidebar asks "is there an audio CD?" every 2.5 s, all day, on every Mac (the rig: 24 asks a
 * minute while idle). Each ask ran `drutil status`, a new process: ~4 ms and ~3 ms of CPU on the
 * MacBook, which has no optical drive, about 35,000 launches a day.
 *
 * An audio CD only counts once macOS has mounted it (its tracks are files under /Volumes), so a
 * new disc, or one taken out, always changes what /Volumes lists. While that list is unchanged,
 * the last answer stands (at most MAX_AGE_MS, a safety net); a changed list, or an older answer,
 * asks the drive again. Asks that arrive together share one look.
 *
 * Pure: src/main/__tests__/cd-poll.test.ts.
 */
export const CD_ANSWER_MAX_AGE_MS = 30_000

export interface CdPollDeps<A> {
  /** What /Volumes lists now (any stable signature), or null when it can't be read. */
  volumes: () => Promise<string | null>
  /** The full look: the drive, then the mounts. */
  detect: () => Promise<A>
  now?: () => number
  maxAgeMs?: number
}

export function createCdPoll<A>(deps: CdPollDeps<A>): () => Promise<A> {
  const now = deps.now ?? (() => Date.now())
  const maxAge = deps.maxAgeMs ?? CD_ANSWER_MAX_AGE_MS
  let last: { volumes: string; at: number; answer: A } | null = null
  let inFlight: Promise<A> | null = null
  return (): Promise<A> => {
    if (inFlight) return inFlight
    const p = (async (): Promise<A> => {
      const volumes = await deps.volumes().catch(() => null)
      if (last && volumes !== null && volumes === last.volumes && now() - last.at < maxAge) return last.answer
      const answer = await deps.detect()
      last = volumes === null ? null : { volumes, at: now(), answer }
      return answer
    })().finally(() => { if (inFlight === p) inFlight = null })
    inFlight = p
    return p
  }
}
