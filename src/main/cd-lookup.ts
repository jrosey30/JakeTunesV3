/**
 * Which album is in the drive. MusicBrainz answers a disc's track offsets with every album that is
 * roughly as long, song by song, best guess first or not: for Pinhead Gunpowder's "Jump Salty" the
 * first of four was a Jim Reeves best-of, and the page took it (2026-12-22). A release counts here
 * only when the disc bears it out: its songs are as long as the disc's, or named like them.
 */
export interface LookupTrack { title: string; length?: number | null; recording?: { length?: number | null } }
export interface LookupRelease { media?: Array<{ tracks?: LookupTrack[]; [k: string]: unknown }> }
export interface DiscSong { title: string; duration: number }

/** How far off, on average, the same pressing's songs can be. Jump Salty is 0.5 s off, the strangers 14 to 20 s. */
const CLOSE_MS = 3000

const words = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '')
/** "1 Audio Track", "Track 01": the Mac hasn't named the disc. */
const named = (s: string): boolean => !/^\d*\s*(audio\s*)?track\s*\d*$/i.test(s.trim())
const bare = (s: string): string => words(s.replace(/^\d+\s+/, ''))

/** The release and the side of it (medium) that is this disc, or null when none of them is. */
export function releaseForDisc<R extends LookupRelease>(releases: R[], disc: DiscSong[]): { release: R; tracks: LookupTrack[] } | null {
  let best: { release: R; tracks: LookupTrack[]; names: number; off: number } | null = null
  const nameable = disc.filter((d) => named(d.title)).length
  for (const release of releases) {
    for (const medium of release.media ?? []) {
      const tracks = medium.tracks ?? []
      if (!disc.length || tracks.length !== disc.length) continue
      const names = tracks.filter((t, i) => words(t.title) && named(disc[i]!.title) && [words(disc[i]!.title), bare(disc[i]!.title)].includes(words(t.title))).length
      const lengths = tracks.map((t) => t.length ?? t.recording?.length ?? 0)
      const known = lengths.filter(Boolean).length
      const off = known * 2 >= disc.length
        ? lengths.reduce((sum, ms, i) => sum + (ms ? Math.abs(ms - disc[i]!.duration) : 0), 0) / known : Infinity
      if (off > CLOSE_MS && !(nameable > 0 && names * 2 >= nameable)) continue
      if (!best || names > best.names || (names === best.names && off < best.off)) best = { release, tracks, names, off }
    }
  }
  return best && { release: best.release, tracks: best.tracks }
}
