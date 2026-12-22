/**
 * What Jake already has of a record in the Record Store (Brief 273): the song, or how many
 * of an album's songs. One pass over the library for all the records at once. Pure.
 *
 * ⚠️ TWIN, byte for byte: JakeTunesV3 src/common/store-owned.ts and JakeTunesMobile
 * backend/src/v3/common/store-owned.ts (homemini leaves out what he owns, the Mac marks it).
 */
import { nameKey } from './fold-text.ts'
import { albumVariantTag, baseAlbumTitle } from './shop-search.ts'

export interface OwnedRow { title?: string | null; artist?: string | null; album?: string | null; albumArtist?: string | null }
export interface OwnedWant { id: string; type: 'song' | 'album'; artist: string; title: string }

const GUEST = /\s*[([](?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]|\s+(?:feat\.?|ft\.?|featuring)\s.*$/gi
const REMASTER = /\s*[([][^)\]]*\bremaster(?:ed)?\b[^)\]]*[)\]]|\s+[-–—]\s+[^-–—]*\bremaster(?:ed)?\b[^-–—]*$/gi
const CREDIT = /\s*(?:,|&|\+|\/|;|\bx\b|\band\b|\bfeat\.?(?=\s)|\bft\.?(?=\s)|\bfeaturing\b|\bwith\b)\s*/i

const key = (s: string): string => nameKey(s, '')
const name = (s: string): string => key(s.replace(/^the\s+/i, '').replace(/\s+and\s+/gi, ' & '))

/** One song under its plain title: no guest, no remaster. "(Live)" and "(Part 2)" stay. */
export function songKey(title: string): string {
  return key(title.replace(GUEST, '').replace(REMASTER, '')) || key(title)
}
const albumKey = (title: string): string => `${key(baseAlbumTitle(title))}#${albumVariantTag(title)}`

/** The whole credit first, then each name in it. */
function credited(artist: string): string[] {
  const parts = artist.split(CREDIT)
  return [...new Set([artist, ...(parts.length > 1 ? parts : [])].map(name).filter(Boolean))]
}

/** Two credits for one act: the same, or one of them is a name in the other. */
export function sameCredit(a: string, b: string): boolean {
  const x = credited(a), y = credited(b)
  return x.length > 0 && y.length > 0 && (y.includes(x[0]!) || x.includes(y[0]!))
}

/** id → 1 for a song he has, or how many different songs of the album. Nothing had: not in it. */
export function countOwned(rows: Iterable<OwnedRow>, wants: readonly OwnedWant[]): Map<string, number> {
  const byName = new Map<string, OwnedWant[]>()
  for (const w of wants) for (const n of credited(w.artist)) byName.set(n, [...(byName.get(n) ?? []), w])
  const titles = new Map(wants.map((w) => [w, w.type === 'song' ? songKey(w.title) : albumKey(w.title)]))
  // A library has a few thousand artists on many thousand rows: each credit is worked out once.
  const credits = new Map<string, OwnedWant[]>()
  const of = (artist: string | null | undefined): OwnedWant[] => {
    if (!artist) return []
    let hit = credits.get(artist)
    if (!hit) {
      hit = [...new Set(credited(artist).flatMap((n) => byName.get(n) ?? []))].filter((w) => sameCredit(w.artist, artist))
      credits.set(artist, hit)
    }
    return hit
  }
  const found = new Map<string, Set<string>>()
  for (const r of rows) {
    const near = [...of(r.artist), ...of(r.albumArtist)]
    if (near.length === 0) continue
    const song = songKey(r.title ?? ''), album = r.album ? albumKey(r.album) : null
    for (const w of near) {
      if ((w.type === 'song' ? song : album) !== titles.get(w)) continue
      let had = found.get(w.id)
      if (!had) found.set(w.id, (had = new Set()))
      had.add(song)
    }
  }
  return new Map([...found].map(([id, had]) => [id, had.size]))
}

/** At least half the album. With no track count, four songs. */
export function isOwned(type: 'song' | 'album', have: number, trackCount?: number): boolean {
  if (type === 'song') return have > 0
  return trackCount ? have * 2 >= trackCount : have >= 4
}
