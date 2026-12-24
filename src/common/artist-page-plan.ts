/**
 * What the artist page says, decided from what this Mac holds when the page opens (Brief 275,
 * 2026-12-24). Jake's rules, which these functions are: no sentence written to fill space,
 * nothing said twice, nothing under the artist's name, a section with nothing to say is left
 * out heading and all, and Albums, EPs, Singles and Compilations each get their own group.
 *
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/ArtistPagePlan.swift (Brief 274) — the same rules
 * on the phone: the numbers, the first sentence, the record order, the not-owned line, the band's
 * title, "next to", the facts and the repeats check. Two differences, both the Mac drawing's: the
 * line above the name never says "Since" (a year alone), and an artist with one song has no card
 * (the record's tile is how it opens here).
 *
 * Pure. The view (renderer/views/ArtistDetailView.tsx) only lays these out.
 */
import type { ReleaseKind } from './release-kind.ts'

// ── The line above the name ──────────────────────────────────────────────

const US_STATES: Readonly<Record<string, string>> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY',
  louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO',
  montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC',
}

/** "Brooklyn, New York" → "Brooklyn, NY". Only a trailing US state after a comma; "London, England" and a bare "New York" stay. */
export function shortPlace(place: string): string {
  const trimmed = String(place || '').trim()
  const comma = trimmed.lastIndexOf(',')
  if (comma < 0) return trimmed
  const head = trimmed.slice(0, comma).trim()
  const code = US_STATES[trimmed.slice(comma + 1).trim().toLowerCase()]
  return head && code ? `${head}, ${code}` : trimmed
}

export interface EyebrowSong { genre?: string; year?: number | string }

/**
 * "Aberdeen, WA · 1987–1994". Place and years when the profile knows them; else what the songs
 * say (their commonest genre, their years); else nothing. Never "Artist", never "Since".
 */
export function artistEyebrow(origin: { place?: string; since?: string; until?: string } | null | undefined, songs: readonly EyebrowSong[]): string | null {
  const parts: string[] = []
  const place = shortPlace(origin?.place ?? '')
  if (place) parts.push(place)
  const since = String(origin?.since ?? '').trim()
  const until = String(origin?.until ?? '').trim()
  if (since && until) parts.push(since === until ? since : `${since}–${until}`)
  else if (since || until) parts.push(since || until)
  if (parts.length) return parts.join(' · ')

  const genres = new Map<string, number>()
  for (const s of songs) { const g = String(s.genre ?? '').trim(); if (g) genres.set(g, (genres.get(g) ?? 0) + 1) }
  let genre = ''
  let most = 0
  for (const [g, n] of genres) if (n > most || (n === most && g > genre)) { genre = g; most = n }
  if (genre) parts.push(genre)
  const years = songs.map((s) => Number(s.year)).filter((y) => y > 1000 && y < 9999)
  if (years.length) {
    const first = Math.min(...years), last = Math.max(...years)
    parts.push(first === last ? String(first) : `${first}–${last}`)
  }
  return parts.length ? parts.join(' · ') : null
}

// ── The numbers ──────────────────────────────────────────────────────────

export interface PlanNumber { value: number; label: string }

/**
 * Up to four, never a zero: plays, songs, in the Top 1000, iPods; one kind of record takes a
 * free place (albums; with fewer than two, EPs; then singles). Kinds are never added up into
 * "records". An artist with one song has no row at all: there is nothing to count.
 */
export function artistNumbers(p: { plays: number; songs: number; kinds: Partial<Record<ReleaseKind, number>>; top1000?: number; ipods?: number }): PlanNumber[] {
  if (!(p.songs > 1)) return []
  const out: PlanNumber[] = []
  if (p.plays > 0) out.push({ value: p.plays, label: p.plays === 1 ? 'play' : 'plays' })
  out.push({ value: p.songs, label: 'songs' })
  const top = Math.max(0, Math.floor(p.top1000 ?? 0))
  const ipods = Math.max(0, Math.floor(p.ipods ?? 0))
  const taken = out.length + (top > 0 ? 1 : 0) + (ipods > 0 ? 1 : 0)
  const counted: Array<[ReleaseKind, string]> = [['album', 'albums'], ['ep', 'EPs'], ['single', 'singles']]
  const free = counted.find(([k]) => (p.kinds[k] ?? 0) > 1)
  if (taken < 4 && free) out.push({ value: p.kinds[free[0]] ?? 0, label: free[1] })
  if (top > 0) out.push({ value: top, label: 'in the Top 1000' })
  if (ipods > 0) out.push({ value: ipods, label: ipods === 1 ? 'iPod' : 'iPods' })
  return out
}

// ── The story ────────────────────────────────────────────────────────────

const SHORT_WORDS = new Set(['st', 'dr', 'mr', 'mrs', 'ms', 'jr', 'sr', 'vs', 'feat', 'ft', 'no', 'vol', 'mt', 'ave', 'inc', 'co'])
const CLOSERS = '”"’\')'
const OPENERS = '“"‘\'('

/**
 * Up to the first full stop that ends a sentence: followed by a space and a capital, a digit or
 * an opening quote, and not after an initial or a short abbreviation ("J. Mascis", "St. Vincent",
 * "Dr. Dre", "R.E.M. Records").
 */
export function firstSentence(text: string): string {
  const chars = [...String(text ?? '')]
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c !== '.' && c !== '!' && c !== '?') continue
    let end = i
    while (end + 1 < chars.length && CLOSERS.includes(chars[end + 1])) end++
    if (end + 1 >= chars.length) return chars.slice(0, end + 1).join('').trim()
    if (!/\s/.test(chars[end + 1])) continue
    let j = end + 1
    while (j < chars.length && /\s/.test(chars[j])) j++
    const next = chars[j]
    const startsNew = j >= chars.length || /[\p{Lu}\p{N}]/u.test(next) || OPENERS.includes(next)
    let w = i - 1
    let word = ''
    while (w >= 0 && !/\s/.test(chars[w])) { word = chars[w] + word; w-- }
    const abbreviation = c === '.' && ([...word].length <= 1 || SHORT_WORDS.has(word.toLowerCase()) || word.includes('.'))
    if (startsNew && !abbreviation) return chars.slice(0, end + 1).join('').trim()
  }
  return chars.join('').trim()
}

export interface Story {
  /** The first sentence, set large. */
  sentence: string
  /** What follows it, shown under it: the rest of the same opening, or, after a one-sentence
   *  opening, the story's first two sentences. '' when there is nothing more. */
  next: string
  /** The rest, a paragraph each, behind "Read the whole story". [] = no link. */
  rest: string[]
}

const paragraphs = (text: string): string[] => String(text ?? '').split(/\n+/).map((s) => s.trim()).filter(Boolean)

/** The story from a bio's opening and body. Every word of the bio appears once: sentence, then next, then rest. */
export function artistStory(bio: { lede?: string; body?: string } | null | undefined): Story | null {
  if (!bio) return null
  const lede = String(bio.lede ?? '').trim()
  const body = paragraphs(bio.body ?? '')
  const opening = lede || body[0] || ''
  const sentence = firstSentence(opening)
  if (!sentence) return null
  const next = opening.startsWith(sentence) ? opening.slice(sentence.length).trim() : ''
  // An opening that is one sentence (most are) has nothing under it, and the page's left half
  // stood empty beside five top songs. As drawn: the first two sentences of the story go under it,
  // and the link opens what is left.
  if (lede && !next && body.length > 0) {
    const first = body[0]
    const one = firstSentence(first)
    const afterOne = first.startsWith(one) ? first.slice(one.length).trim() : ''
    const two = afterOne ? firstSentence(afterOne) : ''
    const afterTwo = two && afterOne.startsWith(two) ? afterOne.slice(two.length).trim() : ''
    if (one && first.startsWith(one)) {
      return { sentence, next: two ? `${one} ${two}` : one, rest: [...(afterTwo ? [afterTwo] : []), ...body.slice(1)] }
    }
  }
  return { sentence, next, rest: lede ? body : body.slice(1) }
}

// ── The records ──────────────────────────────────────────────────────────

/** The groups, in page order. Live is the poster shelf, after them. */
export const RECORD_GROUP_ORDER: readonly ReleaseKind[] = ['album', 'ep', 'single', 'compilation']

/** In the order they came out; the ones with no year last, by title. */
export function recordOrder<G extends { name: string; year: number | string }>(records: readonly G[]): G[] {
  const year = (g: G): number => { const y = Number(g.year); return y > 0 ? y : 0 }
  return [...records].sort((a, b) => {
    const x = year(a), y = year(b)
    if (x && y && x !== y) return x - y
    if (x && !y) return -1
    if (!x && y) return 1
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  })
}

// ── Records he does not have ─────────────────────────────────────────────

export interface NotOwnedRecord { title: string; year?: number; type?: string }

const foldTitle = (s: string): string => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * Albums and EPs of this artist that are not in the library: only when homemini is sure who the
 * artist is (`recordsKnown`), once each, and never one whose title he has.
 */
export function notOwnedRecords(extras: { recordsKnown?: boolean; notOwned?: readonly NotOwnedRecord[] } | null | undefined, ownedTitles: readonly string[]): NotOwnedRecord[] {
  if (!extras?.recordsKnown) return []
  const seen = new Set(ownedTitles.map(foldTitle))
  const out: NotOwnedRecord[] = []
  for (const r of extras.notOwned ?? []) {
    const type = String(r.type ?? '').toLowerCase()
    if (type !== 'album' && type !== 'ep') continue
    const k = foldTitle(r.title)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(r)
  }
  return out
}

/** "2 Wire albums you don’t have", "1 Wire album and 2 EPs you don’t have". */
export function notOwnedLine(name: string, records: readonly NotOwnedRecord[]): string | null {
  const albums = records.filter((r) => String(r.type ?? '').toLowerCase() === 'album').length
  const eps = records.filter((r) => String(r.type ?? '').toLowerCase() === 'ep').length
  const parts: string[] = []
  if (albums > 0) parts.push(`${albums} ${name} ${albums === 1 ? 'album' : 'albums'}`)
  if (eps > 0) parts.push(albums > 0 ? `${eps} ${eps === 1 ? 'EP' : 'EPs'}` : `${eps} ${name} ${eps === 1 ? 'EP' : 'EPs'}`)
  return parts.length ? `${parts.join(' and ')} you don’t have` : null
}

// ── The band ─────────────────────────────────────────────────────────────

/** "The band", or "The band · 1991–1994" for a classic line-up. */
export function bandTitle(members: { mode?: string; era?: string } | null | undefined): string {
  const era = String(members?.era ?? '').trim()
  return members?.mode === 'classic' && era ? `The band · ${era}` : 'The band'
}

/** "Vocals, guitar" from a member's parts. */
export function memberRoles(roles: readonly string[] | null | undefined): string {
  const list = (roles ?? []).map((r) => String(r ?? '').trim()).filter(Boolean)
  if (!list.length) return ''
  const line = list.join(', ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

// ── Next to them in the library ──────────────────────────────────────────

/**
 * Only artists that are in the library, by their exact name; never the artist itself; none at
 * all when there would be fewer than three; eight at most.
 */
export function nearArtists<A>(names: readonly string[] | null | undefined, find: (name: string) => A | undefined, self: string): A[] {
  const seen = new Set<string>()
  const found: A[] = []
  for (const n of names ?? []) {
    if (n === self || seen.has(n)) continue
    seen.add(n)
    const a = find(n)
    if (a !== undefined) found.push(a)
  }
  return found.length >= 3 ? found.slice(0, 8) : []
}

// ── The facts ────────────────────────────────────────────────────────────

/**
 * `next`, unless it says what `prev` said (the same artists, the same song counts, the same
 * order): then `prev` itself. Every play and every star hands the page a new library, and a list
 * that is new each time ran everything that waits on it again, the fetch of the neighbours'
 * pictures included.
 */
export function keepIfSame<A extends { name: string; songs: number }>(prev: A[], next: A[]): A[] {
  if (prev.length !== next.length) return next
  for (let i = 0; i < next.length; i++) if (prev[i].name !== next[i].name || prev[i].songs !== next[i].songs) return next
  return prev
}

// ── Every song ──

/** "All N songs" draws this many rows at once (a screen and a half)… */
export const EVERY_SONG_FIRST = 40
/** …and this many more each time the page is idle, until all are drawn. */
export const EVERY_SONG_BATCH = 80

/** How many rows are drawn after the next idle turn. */
export function nextFillCount(drawn: number, total: number, batch = EVERY_SONG_BATCH): number {
  return Math.min(total, drawn + batch)
}

/**
 * Whose record each song is on: the first chapter that has it. Built once for the page; a row
 * used to search every record of every chapter for its own song (rows × songs).
 */
export function personaByTrack(chapters: ReadonlyArray<{ persona: { name: string }; shownAlbums: ReadonlyArray<{ tracks: ReadonlyArray<{ id: number }> }> }>): Map<number, string> {
  const of = new Map<number, string>()
  for (const c of chapters) for (const g of c.shownAlbums) for (const t of g.tracks) if (!of.has(t.id)) of.set(t.id, c.persona.name)
  return of
}

export interface PlanFact { label: string; value: string; url?: string }

const WHERE_AND_WHEN = new Set(['formed', 'from', 'origin', 'born', 'died', 'years', 'years active', 'active', 'founded', 'based', 'hometown'])
const LINKS_OUT = new Set(['website', 'site', 'links'])

export const foldSaid = (s: string): string => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/–/g, '-').trim()

/** The profile's facts minus what the page already says: where and when (the line above the name), the name itself, and a link out. */
export function pageFacts<F extends PlanFact>(facts: readonly F[] | null | undefined, eyebrow: string | null | undefined, name: string): F[] {
  const said = foldSaid(eyebrow ?? '')
  return (facts ?? []).filter((f) => {
    const label = foldSaid(f.label)
    const value = foldSaid(f.value)
    if (!value) return false
    if (WHERE_AND_WHEN.has(label) || LINKS_OUT.has(label)) return false
    if (value === foldSaid(name)) return false
    if (said && said.includes(value)) return false
    return true
  })
}

// ── Covers in the header ─────────────────────────────────────────────────

/**
 * With no photo of the artist their covers stand in: one per picture, most played first, then
 * newest. Four or more: the first four, two by two. Fewer: the top one alone.
 */
export function headerCovers(records: readonly { name: string; plays: number; year: number | string; hash?: string }[]): string[] {
  const seen = new Set<string>()
  const covers = [...records]
    .filter((r) => !!r.hash)
    .sort((a, b) => b.plays - a.plays || (Number(b.year) || 0) - (Number(a.year) || 0) || a.name.localeCompare(b.name))
    .map((r) => r.hash as string)
    .filter((h) => (seen.has(h) ? false : (seen.add(h), true)))
  return covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1)
}

// ── The check ────────────────────────────────────────────────────────────

/** Everything on a page that says something twice, or says nothing (a zero). Empty for every page the view draws. */
export function planRepeats(p: { name: string; eyebrow: string | null; numbers: readonly PlanNumber[]; facts: readonly PlanFact[]; story: Story | null }): string[] {
  const out: string[] = []
  const said = foldSaid(p.eyebrow ?? '')
  for (const f of p.facts) {
    const v = foldSaid(f.value)
    if (said && said.includes(v)) out.push(`fact ${f.label} repeats the line above the name`)
    if (v === foldSaid(p.name)) out.push(`fact ${f.label} is the name`)
  }
  const labels = new Set<string>()
  for (const n of p.numbers) {
    if (labels.has(n.label)) out.push(`number twice: ${n.label}`)
    labels.add(n.label)
    if (!(n.value > 0)) out.push(`a zero: ${n.label}`)
  }
  if (p.story) {
    const parts = [p.story.sentence, p.story.next, ...p.story.rest].filter(Boolean)
    if (new Set(parts).size !== parts.length) out.push('the story says a line twice')
  }
  return out
}
