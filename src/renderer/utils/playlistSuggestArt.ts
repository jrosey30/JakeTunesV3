/**
 * The playlist suggestion strip's missing covers (2026-12-12). The strip looked
 * only in the covers already in memory and never asked for one it lacked, so a
 * suggestion from an album not yet seen this session stayed a ♪ (8,548 covers on
 * disk; 18 albums truly have none). These are the albums to ask main for, once
 * each, by the same (album artist, album) the lookup uses.
 */
export interface StripArtSong {
  artist: string
  album: string
  albumArtist?: string
}

export function stripArtMisses<T extends StripArtSong>(
  songs: readonly T[],
  artFor: (t: T) => string | undefined,
): Array<{ artist: string; album: string }> {
  const out: Array<{ artist: string; album: string }> = []
  const seen = new Set<string>()
  for (const t of songs) {
    if (!t.album || artFor(t)) continue
    const artist = t.albumArtist || t.artist || ''
    const key = `${artist.toLowerCase()}|||${t.album.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ artist, album: t.album })
  }
  return out
}
