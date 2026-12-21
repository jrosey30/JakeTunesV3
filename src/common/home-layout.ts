/**
 * The desktop Home's layout. V7 (2026-11-24) cut it from ~16 rows and moved
 * the rest to a Made for You page; on 2026-12-21 the two became one page again,
 * with less on it (Jake, 2026-12-13: "remarried and watered down slightly"; he
 * agreed to this list):
 *
 *   1. Tonight on JakeTunes   one album: cover, title, artist · year, one line
 *                             tying it to an upcoming show when there is one,
 *                             one Music Man line, ▶ Play and Shuffle
 *   2. Mixtapes               today's tapes (or mixes), Make me a vibe
 *   3. the shelves            On Repeat; New Music, Month by Month; Recently Added
 *   4. Shows                  upcoming shows / "Were you there?"
 *   5. one Music News line
 *
 * Year in Review joins in December only (after the hero), the month the reveal
 * lands. What was cut is CUT_FROM_HOME and HIDDEN_WITH_MADE_FOR_YOU.
 *
 * Phone twin in spirit (the "V7 and Mobile V3 stay aligned" rule): the phone's
 * Home is hero → For you → New Music, Month by Month → Tonight → Listening Room.
 *
 * Pure: no DOM, no React — main, renderer and tests share it.
 */
import { nameKey } from './fold-text.ts'

/** A Home section, top to bottom. */
export type HomeSection = 'welcome' | 'hero' | 'year-in-review' | 'mixtapes' | 'shelves' | 'shows' | 'news'

export interface HomeLayoutInput {
  now: Date
  /** No songs at all: the welcome (import / Record Shop) instead of everything else. */
  libraryEmpty: boolean
  /** Shows the Shows band would draw: upcoming plus "you'd like this" (HomeShows). */
  shows: number
  /** Music News headlines (the one line under Shows, the phone's Tonight news line). */
  news: number
}

const NY = 'America/New_York'
/** Made once: building an Intl.DateTimeFormat is slow, and the Home asks on every render. */
const NY_MONTH = new Intl.DateTimeFormat('en-US', { timeZone: NY, month: 'numeric' })

/** The month (1–12) in New York, where Jake is and the Year in Review's clock runs. */
export function nyMonth(now: Date): number {
  return Number(NY_MONTH.format(now))
}

/** Year in Review is on the Home in December only (Jake, V7: "Year in Review on Home only in December"). */
export function yearInReviewOnHome(now: Date): boolean {
  return nyMonth(now) === 12
}

/**
 * Which sections the Home draws, in order. Each one may still draw nothing
 * when its own data is empty: the hero with no album, a shelf with no songs,
 * the Year in Review card before this Mac has the year's facts. This decides
 * what is ALLOWED on the Home; nothing outside this list is.
 */
export function homeSections(i: HomeLayoutInput): HomeSection[] {
  if (i.libraryEmpty) return ['welcome']
  const out: HomeSection[] = ['hero']
  if (yearInReviewOnHome(i.now)) out.push('year-in-review')
  out.push('mixtapes', 'shelves')
  if (i.shows > 0) out.push('shows')
  if (i.news > 0) out.push('news')
  return out
}

/**
 * What left the Home for a page of its own. `door` is how you get there. The
 * rest of what V7 moved off the Home (to Made for You) came back or was cut
 * when the two became one page again (2026-12-21).
 */
export const MOVED_OFF_HOME = {
  'music-news': { to: 'music-news', door: 'the Home’s news line › See All', note: 'headlines, your artists first' },
} as const

/**
 * Drawn on Made for You until it became part of the Home; Jake agreed to drop
 * both (they overlap with On Repeat). The component is kept, unrouted. The
 * island ten themselves still have their editable shelf on Albums.
 */
export const HIDDEN_WITH_MADE_FOR_YOU = {
  'island-albums': { drawnIn: 'components/TonightOnJakeTunes.tsx', note: 'the Cover Flow and its jewel case' },
  'now-digging': { drawnIn: 'components/TonightOnJakeTunes.tsx', note: 'new bands you can’t stop playing, last 30 days' },
} as const

/**
 * What lived at the top of the Record Shop's For You page, which has no door
 * since the Record Shop gave way to the Qobuz and Bandcamp windows (Jake,
 * 2026-12-13). The page and these bands (components/ShopNewReleases.tsx) are
 * kept, unrouted, until they get a new home.
 */
export const HIDDEN_WITH_FOR_YOU = {
  'new-this-week': { drawnIn: 'components/ShopNewReleases.tsx', note: 'Pitchfork’s best new albums, with previews' },
  'on-the-horizon': { drawnIn: 'components/ShopNewReleases.tsx', note: 'upcoming releases by your artists' },
} as const

export type MovedFeature = keyof typeof MOVED_OFF_HOME

/** What was cut outright, by the V7 plan and (Listen More) on 2026-12-21. Their
 *  data still feeds other pages (the listening facts the Artists page, Listen
 *  More the Listen More Weekly playlist), but no band draws them. */
export const CUT_FROM_HOME = ['todays-pick', 'rediscover', 'listening-quote', 'listen-more'] as const

// ── the hero's album ───────────────────────────────────────────────────

/**
 * The hero's fallback when there is no album you're living in: the album with
 * the most songs on On Repeat (ties: the one that comes first). `albumKeys` is
 * On Repeat's songs, in order, as album keys. Null for an empty list.
 */
export function topOnRepeatAlbum(albumKeys: readonly string[]): string | null {
  const count = new Map<string, number>()
  for (const k of albumKeys) if (k) count.set(k, (count.get(k) ?? 0) + 1)
  let best: string | null = null
  let bestN = 0
  for (const [k, n] of count) if (n > bestN) { best = k; bestN = n }   // Map keeps first-seen order: ties stay with the earlier
  return best
}

/** How long the hero holds its space waiting for an answer before drawing what it has. */
export const HERO_HOLD_MS = 1500

export type HeroChoice =
  | { kind: 'hold' }
  | { kind: 'living' }
  | { kind: 'on-repeat'; albumKey: string }
  | { kind: 'none' }

/**
 * Which album the hero draws, without ever flashing one and swapping it for
 * another on launch: the album you're living in wins; until homemini (or this
 * Mac's fallback) has answered, the hero holds its space, empty; after that,
 * On Repeat's top album; else nothing. `onRepeat` null = not known yet.
 * After HERO_HOLD_MS it stops waiting and draws what it has.
 */
export function heroChoice(i: { answered: boolean; living: boolean; onRepeat: readonly string[] | null; waitedMs: number }): HeroChoice {
  if (i.living) return { kind: 'living' }
  const patient = i.waitedMs < HERO_HOLD_MS
  if (!i.answered && patient) return { kind: 'hold' }
  if (i.onRepeat === null && patient) return { kind: 'hold' }
  const top = i.onRepeat ? topOnRepeatAlbum(i.onRepeat) : null
  return top ? { kind: 'on-repeat', albumKey: top } : { kind: 'none' }
}

// ── the hero's show line ───────────────────────────────────────────────

/** The bits of a concerts feed item the hero needs (common/concerts-feed.ts ConcertItem). */
export interface HeroShow {
  /** New York YYYY-MM-DD of the run's next night. */
  date: string
  venue: string
  artists: readonly string[]
  headliners?: readonly string[]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-12-05" → "Dec 5" (a calendar day: never handed to Date, which would read it as UTC). */
export function shortDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return ymd
  return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}`
}

/**
 * The hero's line about a show: the soonest show on or after `today` (New
 * York YYYY-MM-DD) whose bill names the hero's artist — "Live at Brooklyn
 * Paramount, Dec 5". Null when there is none; the hero never invents one.
 */
export function heroShowLine(artist: string, shows: readonly HeroShow[], today: string): string | null {
  const key = nameKey(artist)
  if (!key) return null
  let best: HeroShow | null = null
  for (const s of shows) {
    if (!s.date || s.date < today || !s.venue) continue
    const names = [...s.artists, ...(s.headliners ?? [])]
    if (!names.some((n) => nameKey(n) === key)) continue
    if (!best || s.date < best.date) best = s
  }
  return best ? `Live at ${best.venue}, ${shortDay(best.date)}` : null
}

/** "Geese · 2025", or the artist alone when the year is unknown. */
export function heroByline(artist: string, year: string | number | null | undefined): string {
  const y = typeof year === 'number' ? (year > 0 ? String(year) : '') : String(year ?? '').trim()
  return /^\d{4}$/.test(y) ? `${artist} · ${y}` : artist
}
