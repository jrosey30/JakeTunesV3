/**
 * A concert that keeps every song in the library too (2026-12-13; Jake: "make alice in chains
 * unplugged a live concert as well as individual songs in library"; on Justice's GTA VI score, "i
 * want all 51 songs in my library still though"). A declared show hides its songs from the library
 * unless each is "promoted" (renderer/liveSets.ts libraryHiddenTrackIds); this promotes them all at
 * once. homemini and the phone read the same `promotedTrackIds` (backend util/liveSets.ts).
 */
interface KeepEntry { cues: readonly { trackId: number }[]; promotedTrackIds?: readonly number[] }

/** How many of the show's songs are still hidden from the library. */
export function songsNotKept(entry: KeepEntry): number {
  const kept = new Set(entry.promotedTrackIds ?? [])
  return new Set(entry.cues.map((c) => c.trackId).filter((id) => !kept.has(id))).size
}

/** The entry with every song kept; the same object when nothing is left to keep. */
export function withEverySongKept<E extends KeepEntry>(entry: E): E {
  if (songsNotKept(entry) === 0) return entry
  const kept = [...(entry.promotedTrackIds ?? [])]
  const seen = new Set(kept)
  for (const c of entry.cues) if (!seen.has(c.trackId)) { seen.add(c.trackId); kept.push(c.trackId) }
  return { ...entry, promotedTrackIds: kept }
}

/**
 * Every declared show keeps all its songs in the library (2026-12-13; Jake: "i think we release the
 * live concert tracks into the library as well as keep the full set mode. but full set mode still
 * needs to work"). The shows that still hide a song, each with every song kept; the full set (its
 * merged recording) is untouched. Pure.
 */
export function showsToKeepWhole<E extends KeepEntry>(sets: Record<string, E>): Array<[string, E]> {
  const out: Array<[string, E]> = []
  for (const [key, entry] of Object.entries(sets)) {
    if (!entry || !Array.isArray(entry.cues)) continue
    const whole = withEverySongKept(entry)
    if (whole !== entry) out.push([key, whole])
  }
  return out
}
