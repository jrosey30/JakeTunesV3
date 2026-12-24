/**
 * The artist page's arithmetic and wording (2026-10-20 rebuild) — the parts
 * that are easy to get subtly wrong and worth a test: the top-songs ranking,
 * which picture the header shows, and how dates and show details read on a
 * poster. What the page SAYS (the line above the name, the numbers, the story,
 * the groups) is common/artist-page-plan.ts (Brief 275). Pure; the view (renderer/views/ArtistDetailView.tsx) only
 * lays these out.
 *
 * Plays are passed in as a function so the page counts the way the rest of
 * the app does: this Mac's plays plus the phone's and workmini's
 * (common/plays-elsewhere.ts playsEverywhere).
 */
import { isTop25Rankable } from './top25-rankable.ts'

export interface PageTrackLike {
  id: number
  title?: string
  album?: string
  duration?: number
  dateAdded?: string
  year?: number | string
  trackNumber?: number | string
  discNumber?: number | string
}

export interface RankedSong<T> { track: T; plays: number; /** 0–1 of the top song's plays */ bar: number }

/**
 * "Your <Artist>": the artist's most-played songs. A song under a minute never
 * takes a slot (Jake: nothing under 1 min in ANY ranking — its plays still
 * count in the totals). Unplayed songs don't rank. Ties: the earlier-added
 * song first, then title, so the order is stable between visits.
 */
export function topSongs<T extends PageTrackLike>(tracks: readonly T[], playsOf: (t: T) => number, n = 5): RankedSong<T>[] {
  const ranked = tracks
    .filter((t) => isTop25Rankable(t))
    .map((t) => ({ track: t, plays: playsOf(t) }))
    .filter((r) => r.plays > 0)
    .sort((a, b) => b.plays - a.plays
      || (Date.parse(a.track.dateAdded || '') || 0) - (Date.parse(b.track.dateAdded || '') || 0)
      || String(a.track.title || '').localeCompare(String(b.track.title || '')))
    .slice(0, n)
  const top = ranked[0]?.plays || 1
  return ranked.map((r) => ({ ...r, bar: r.plays / top }))
}

/**
 * "All N": every song of the artist, most played first (the same tie rule), the unplayed after
 * them in the order given (the page's own: record by record). A song under a minute is a song,
 * so it is here; it only never takes one of the top five places.
 */
export function allSongs<T extends PageTrackLike>(tracks: readonly T[], playsOf: (t: T) => number): RankedSong<T>[] {
  const rows = tracks.map((t, i) => ({ track: t, plays: Math.max(0, playsOf(t)), i }))
  rows.sort((a, b) => b.plays - a.plays
    || (a.plays === 0 ? a.i - b.i : 0)
    || (Date.parse(a.track.dateAdded || '') || 0) - (Date.parse(b.track.dateAdded || '') || 0)
    || String(a.track.title || '').localeCompare(String(b.track.title || '')))
  const top = rows[0]?.plays || 1
  return rows.map((r) => ({ track: r.track, plays: r.plays, bar: r.plays / top }))
}

/** "3:30" from milliseconds — seconds floored, like every song time in the app (SongsView / AlbumDetailView). */
export function clock(ms: number | undefined): string {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** "45 min" / "1 hr 12 min" from milliseconds — the album page's own formula (AlbumDetailView formatTotalDuration). */
export function lengthLabel(ms: number): string {
  const totalSecs = Math.floor((Number(ms) || 0) / 1000)
  const hrs = Math.floor(totalSecs / 3600)
  const mins = Math.round((totalSecs % 3600) / 60)
  if (hrs > 0) return `${hrs} hr ${mins} min`
  return `${mins} min`
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/**
 * Which picture the header shows (⚠️ TWIN: JakeTunesMobile ios ArtistPage
 * `heroSource`, Mobile #501 — same order; one difference, below):
 *  1. 'hero' — a header photo homemini chose. One sourced from the app's own
 *     artist image ('library') counts too: homemini stores one only when the
 *     artist image as it stands puts a face under this header's bottom fade
 *     or outside its window, and the stored file is that image re-framed for
 *     THIS wide header (Mobile backend buildHero/frameHero; QA 10/22: Fat
 *     Dog, Jurassic 5, Guided By Voices, The Chemical Brothers showed faces
 *     under the fade). The phone keeps today's artist image for it, framed
 *     for its own tall header — the wide crop would cut a band to its middle
 *     members there (ArtistPageModel.heroSource).
 *  2. 'cover' — `heroNeedsPhoto`: no photo shows the right line-up (Sublime's
 *     own image is the 2023 band). Never the artist image; the most played
 *     record's cover, else the newest record's.
 *  3. 'artistImage' — today's artist image (the cover only if it has none).
 */
export function headerPhotoChoice(p: { hero?: { source?: string } | null; heroNeedsPhoto?: boolean } | null | undefined): 'hero' | 'cover' | 'artistImage' {
  if (p?.hero) return 'hero'
  if (p?.heroNeedsPhoto) return 'cover'
  return 'artistImage'
}

/**
 * How the header photo meets its window (Jake, 2026-10-22, on the phone: "some
 * of the artist headers cut off band members or a member").
 *
 * The window is `object-fit: cover`: a wide band photo in a window narrower
 * than the photo is cropped at its sides, and the outer members go. The
 * builder frames every header it picks at about 2:1 for a 1440-wide window
 * (878 × 440), so that is right at that width and wrong below it: at the
 * narrowest window (900) the photo's window is 541 × 440 and only 61% of a 2:1
 * photo shows. A TALL group portrait (Camper Van Beethoven: five men in two
 * rows, served 600 × 520 on purpose) is the other way round: cover keeps a
 * 440px slice of it and the slice runs through the foreheads of one row or
 * the chins of the other.
 *
 *   'cover'  — the window is as wide as the photo's proportions, or wider and
 *              the photo is not much taller than it (the crop is only
 *              vertical, and the builder kept every face inside it), or the
 *              act is a person (one face: the crop is what fills the header).
 *   'width'  — a group in a window narrower than its photo: the picture by its
 *              whole width, anchored to the top, dissolving into the ink
 *              below. No member is cropped out; the window's spare height is
 *              the ink the name and stats already sit on.
 *   'height' — a group's tall header photo in a much wider window: the
 *              picture by its whole height, right-aligned (the left of the
 *              window is already ink under the name and the fade), its left
 *              edge dissolving. Every row of faces is shown.
 *
 * `framed` is true for a header photo the profile chose (its builder framed or
 * Jake picked it for this window); the app's own artist image (a generic
 * square portrait) keeps its cover however tall it is.
 *
 * Phone twin: JakeTunesMobile ios/JakeTunesMobile/ArtistHeroFraming.swift. The phone's
 * window is always narrower than a band photo, so it decides by the kind and
 * the picture's shape alone (a person's wide photo fills; anything else shows
 * whole).
 */
export type HeroPhotoFit = 'cover' | 'width' | 'height'

export function heroPhotoFit(
  kind: string | null | undefined,
  box: { width: number; height: number },
  image: { width: number; height: number },
  framed = true,
): HeroPhotoFit {
  if (String(kind || '').trim().toLowerCase() === 'person') return 'cover'
  if (!(box.width > 0) || !(box.height > 0) || !(image.width > 0) || !(image.height > 0)) return 'cover'
  const boxAspect = box.width / box.height
  const imageAspect = image.width / image.height
  // Three percent is rounding, not cropping: a window that is that close to
  // the photo's own proportions stays a full-height cover.
  if (boxAspect < imageAspect * 0.97) return 'width'
  // Cover would keep less than 70% of the picture's height.
  if (framed && imageAspect < boxAspect * 0.7) return 'height'
  return 'cover'
}

const LONG_MONTHS: Record<string, string> = {
  january: 'Jan', february: 'Feb', march: 'Mar', april: 'Apr', may: 'May', june: 'Jun', july: 'Jul',
  august: 'Aug', september: 'Sep', sept: 'Sep', october: 'Oct', november: 'Nov', december: 'Dec',
}

/**
 * A show date as a poster caption prints it: "October 3, 2026" → "Oct 3, 2026";
 * "2023 (exact date not published)" → "2023". Anything else passes through.
 */
export function posterDate(date?: string): string {
  if (!date) return ''
  const bare = date.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  return bare.replace(/\b(january|february|march|april|may|june|july|august|september|sept|october|november|december)\b/gi,
    (m) => LONG_MONTHS[m.toLowerCase()] ?? m)
}

/** The year a poster's footer line can carry: "2023" from "2023 (exact date not published)", "2026" from "Oct 3, 2026". */
export function posterYear(date?: string): string {
  const m = /\b(1[89]\d\d|20\d\d)\b/.exec(date || '')
  return m ? m[1] : ''
}

/**
 * The caption under a live poster: venue on top, then city · date · set.
 * Only grounded details; a show with no venue is captioned by its title. A
 * declared show is a "full set" — or a "studio live set" when its own
 * details say it was taped in a studio (Alive & In Person at The Diamond Mine).
 */
export function liveCaption(c: { title: string; venue?: string; city?: string; date?: string; songs?: number; fullSet?: boolean; studio?: boolean }): { head: string; meta: string } {
  const head = posterVenue(c.venue) || c.title
  const kind = c.fullSet ? (c.studio ? 'studio live set' : 'full set') : ''
  const set = c.songs && c.songs > 0 ? [kind, plural(c.songs, 'song')].filter(Boolean).join(', ') : kind
  const meta = [c.city, posterDate(c.date), set].filter(Boolean).join(' · ')
  return { head, meta }
}

/** The show line on a made poster: "The Diamond Mine · Queens, NY · 2023". */
export function posterShowLine(c: { venue?: string; city?: string; date?: string; year?: number | string }): string {
  const when = posterYear(c.date) || (Number(c.year) > 0 ? String(c.year) : '')
  return [c.venue, c.city, when].filter(Boolean).join(' · ')
}

/**
 * A venue name the way a poster prints it: drops a trailing "Recording
 * Studio(s)" so "The Diamond Mine Recording Studio" sets as "The Diamond
 * Mine". A bare "Studios" is part of the name and stays — "Sony Music
 * Studios" (Nirvana's Unplugged) is not "Sony Music", and "Abbey Road
 * Studios" stays whole.
 */
export function posterVenue(venue?: string): string {
  if (!venue) return ''
  return venue.replace(/\s+recording\s+studios?$/i, '').trim() || venue
}
