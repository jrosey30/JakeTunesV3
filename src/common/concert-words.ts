/**
 * ConcertWords: every word on the Full Set page and the Full Sets list, in one
 * place (the phone's ConcertWords is the same idea). Plain and short, one line
 * each, nothing that explains itself (Jake, 2026-12-13, on the old page: "it
 * just looks cheap"; "plain and short"; "cant be redundant").
 *
 * Also the page's few rules about what to show, so the page and its tests
 * agree: the title's parentheses go on a quiet line (the album page's rule,
 * Brief 228), and the band, the show and the year are each said once.
 *
 * Pure: no imports from the renderer, no IPC.
 */
import { posterVenue, posterYear } from './artist-page.ts'
import { titleNamesVenue } from './concert-poster.ts'
import { resumeLine } from './fullset-resume.ts'

export const ConcertWords = {
  listTitle: 'Full Sets',
  listEmpty: 'No Full Sets yet. Choose Declare Full Set on a live album.',
  back: '← Full Sets',
  gone: 'This Full Set is no longer here.',
  play: 'Play Full Set',
  playing: 'Playing',
  startOver: 'Start from the beginning',
  more: 'More',
  choosePoster: 'Choose Poster…',
  notes: 'Notes…',
  notesDone: 'Done',
  goToArtist: 'Go to Artist',
  goToAlbum: 'Go to Album',
  remove: 'Remove Full Set',
  inLibrary: 'Already in your library',
  posterFailed: "Couldn't set the poster.",
  addSong: (title: string): string => `Add “${title}” to My Library`,
  addAll: (n: number): string => `Add All ${n} Songs to My Library`,
  songs: (n: number): string => `${n} song${n === 1 ? '' : 's'}`,
  /** "Paused in 'Rooster' · 41:12" (common/fullset-resume.ts). */
  paused: resumeLine,
} as const

/**
 * "Unplugged (Live at the Majestic Theatre, Brooklyn, NY - April 1996)" →
 * title "Unplugged", quiet "Live at the Majestic Theatre, Brooklyn, NY - April 1996".
 * A tag that only says Live (or "Live Set") is dropped: the page is a Full Set.
 */
export function showTitleParts(show: string): { title: string; quiet: string } {
  const s = show.trim()
  const m = /^(.*?\S)\s*[([]([^()[\]]+)[)\]]\s*$/.exec(s)
  if (!m) return { title: s, quiet: '' }
  const inner = m[2].trim()
  return { title: m[1].trim(), quiet: /^live(?: set)?$/i.test(inner) ? '' : inner }
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

/** The one facts line under the title: venue and year unless the title already says them, then songs and length. */
export function showFacts(o: { title: string; quiet: string; venue?: string; city?: string; date?: string; songs: number; totalMs: number }): string[] {
  const said = `${o.title} ${o.quiet}`
  const venue = posterVenue(o.venue)
  const year = posterYear(o.date)
  return [
    venue && !titleNamesVenue(said, venue, o.city) ? venue : '',
    year && !said.includes(year) ? year : '',
    ConcertWords.songs(o.songs),
    clock(o.totalMs),
  ].filter(Boolean)
}

/** The title steps down as it gets longer, so the column beside the poster stays shorter than the poster. */
export function showTitleSize(title: string): 'large' | 'medium' | 'small' {
  const n = title.length
  return n <= 24 ? 'large' : n <= 40 ? 'medium' : 'small'
}
