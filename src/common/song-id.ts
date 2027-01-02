/**
 * What a library song id is: a whole number from 0 up. Ids start at 0, so the
 * first song ever imported is song 0 (2026-12-18: every iPod check asked for
 * "> 0", and the day that song was put on an iPod's list this Mac refused the
 * whole list for six days).
 *
 * Never `.map(Number).filter((n) => n >= 0)`: Number(null), Number('') and
 * Number([]) are 0, and a blank in a file would become that song. Use these.
 */
export function isSongId(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
}

/** A song id as a number or as its digits ("204"), else null. */
export function toSongId(v: unknown): number | null {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v
  return isSongId(n) ? n : null
}

/** The song ids in a list read from a file, the wire or IPC; anything else in it is dropped. */
export function songIdsFrom(raw: unknown): number[] {
  return (Array.isArray(raw) ? raw : []).map(toSongId).filter((n): n is number => n !== null)
}

/** Song ids from homemini mix tracks (`{ id }`). A blank id is never song 0. */
export function songIdsFromMixTracks(tracks: unknown): number[] {
  if (!Array.isArray(tracks)) return []
  return songIdsFrom(tracks.map((t) => (t && typeof t === 'object' ? (t as { id?: unknown }).id : undefined)))
}

/** Library rows by song id. A blank id is never song 0. */
export function tracksBySongId<T extends { id?: unknown }>(tracks: readonly T[]): Map<number, T> {
  const byId = new Map<number, T>()
  for (const t of tracks) {
    const id = toSongId(t?.id)
    if (id !== null) byId.set(id, t)
  }
  return byId
}
