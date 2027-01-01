/**
 * The listening counters only go up (Brief 283).
 *
 * The overrides file holds a song's count as of the last time it finished on this Mac. The library
 * may hold more: an iPod's plays land there and not in the overrides. At launch the overrides were
 * laid over the library as they were, and those plays were gone. Pure and import-free.
 */
const COUNTERS: ReadonlySet<string> = new Set(['playCount', 'lastPlayedAt', 'skipCount'])

/** The value a field takes when the saved override meets the library's own. */
export function keepCounter(field: string, library: unknown, saved: unknown): unknown {
  if (!COUNTERS.has(field)) return saved
  return Math.max(Number(library) || 0, Number(saved) || 0)
}
