/**
 * Where a CD's song is right now. macOS mounts a disc as "Audio CD" with "1 Audio Track.aiff",
 * looks it up, then renames the volume and every file while the disc sits there (Jump Salty,
 * 2026-12-22: all 12 songs skipped, each asked for by the name it had when the page opened).
 */
import { join } from 'path'

const BYTES_PER_MS = 176.4   // CD audio: 44,100 frames a second, 4 bytes each

export const isCdTrack = (name: string): boolean => /\.(aiff|aif)$/i.test(name)
export const byTrackNumber = (a: string, b: string): number => (parseInt(a) || 0) - (parseInt(b) || 0)

export interface DiscReader {
  size(path: string): Promise<number>          // throws when there is no such file
  volume(): Promise<string | undefined>
  list(dir: string): Promise<string[]>
}

/** The song's path now, or null when it isn't on the disc in the drive. */
export async function findCdTrack(t: { number: number; duration: number; filePath: string }, disc: DiscReader): Promise<string | null> {
  try { await disc.size(t.filePath); return t.filePath } catch { /* renamed, or gone */ }
  const volume = await disc.volume()
  if (!volume) return null
  const name = (await disc.list(volume)).filter(isCdTrack).sort(byTrackNumber)[t.number - 1]
  if (!name) return null
  const path = join(volume, name)
  // Another disc would go in under this one's names, so the length has to match.
  return Math.abs((await disc.size(path)) - t.duration * BYTES_PER_MS) < 1000 * BYTES_PER_MS ? path : null
}
