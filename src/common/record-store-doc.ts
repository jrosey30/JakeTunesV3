/**
 * The Record Store, stocked by ChatGPT (Brief 273, 2026-12-22; Jake: "i want
 * chat gpt's recommendations to pop up in a new record store. let's build it
 * from the ground up"). homemini decides what is in the store and every Mac
 * shows the same one; this file reads its answer and lays the page out. Pure.
 *
 * Restocked every morning (Brief 279, 2026-12-30; Jake: "i want chat gpt to update
 * the record room everyday, and i want it to be better organized with little to no
 * redundancy"): homemini puts about twelve out a day and takes away what he saved,
 * owns or turned down. The page is one list: what came today, the rest of each
 * iPod's, albums, songs, then the back room. An album opens to its songs.
 *
 * ⚠️ CONTRACT: JakeTunesMobile backend util/storePicks.ts, GET /api/store-picks
 * and GET /api/store-picks/tracks/:id (200 `{ tracks, until? }` or `{ later: true }`; 404 not an album there).
 */
export interface StoreRecord {
  id: string
  type: 'song' | 'album'
  artist: string
  title: string
  /** One line on why, from ChatGPT. */
  why: string
  week: string
  year?: number
  genre?: string
  artUrl?: string
  /** A 30-second sample, when a catalogue has one, and the song it is. */
  previewUrl?: string
  sampleTitle?: string
  /** As the catalogue credits it: a sample's link is asked for again by this name. */
  sampleArtist?: string
  /** How many songs the album has. */
  trackCount?: number
  /** The iPod list it was picked for: saved from there, it goes on that iPod too. */
  ipodId?: string
  /** Put out on the newest day: homemini's choice, so turning one down moves nothing. */
  front?: boolean
  /** homemini's word on what he has of it: the song (1), or how many of the album's songs. */
  have?: number
  owned?: boolean
  /** Where a Save from the phone is. */
  save?: 'saving' | 'failed' | 'missing'
  /** homemini's shelf for it, for older phones. Never shown here: the style on a card is `genre`. */
  bin?: string
}
export interface StorePage {
  /** The newest day anything was put out; null before the first one. */
  week: string | null
  /** That day is today (New York). An older homemini never says so. */
  fresh: boolean
  /** Nothing has been put out for two mornings. */
  late: boolean
  records: StoreRecord[]
  /** Each iPod's picks of the last few days (2026-12-22; Jake: "have recs per ipod too"). */
  ipods: StoreShelf[]
  /** The back room: one entry for each earlier day. */
  past: Array<{ week: string; records: StoreRecord[] }>
}
export interface StoreShelf { id: string; name: string; records: StoreRecord[] }

const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const https = (v: unknown): string | undefined => (typeof v === 'string' && v.startsWith('https://') ? v : undefined)
const isWeek = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

function records(raw: unknown): StoreRecord[] {
  const out: StoreRecord[] = []
  for (const x of Array.isArray(raw) ? raw : []) {
    const r = o(x)
    const id = s(r.id), artist = s(r.artist), title = s(r.title), why = s(r.why)
    if (!id || !artist || !title || !isWeek(r.week) || (r.type !== 'song' && r.type !== 'album')) continue
    out.push({
      id, type: r.type, artist, title, why, week: r.week,
      year: typeof r.year === 'number' ? r.year : undefined,
      genre: s(r.genre) || undefined,
      artUrl: https(r.artUrl), previewUrl: https(r.previewUrl), sampleTitle: s(r.sampleTitle) || undefined, sampleArtist: s(r.sampleArtist) || undefined,
      trackCount: typeof r.trackCount === 'number' && r.trackCount > 0 ? r.trackCount : undefined,
      ...(s(r.ipodId) ? { ipodId: s(r.ipodId) } : {}),
      ...(r.front === true ? { front: true } : {}),
      ...(typeof r.have === 'number' && r.have > 0 ? { have: r.have } : {}),
      ...(r.owned === true ? { owned: true } : {}),
      ...(r.save === 'saving' || r.save === 'failed' || r.save === 'missing' ? { save: r.save } : {}),
      ...(s(r.bin) ? { bin: s(r.bin) } : {}),
    })
  }
  return out
}

/** homemini's answer, or null when it isn't one. A record that doesn't read is dropped. */
export function parseStorePage(raw: unknown): StorePage | null {
  const b = o(raw)
  if (!Array.isArray(b.records) || !(b.week === null || isWeek(b.week))) return null
  const past = (Array.isArray(b.past) ? b.past : [])
    .map((p) => ({ week: s(o(p).week), records: records(o(p).records) }))
    .filter((p) => isWeek(p.week) && p.records.length > 0)
  const ipods = (Array.isArray(b.ipods) ? b.ipods : [])
    .map((p) => ({ id: s(o(p).id), name: s(o(p).name), records: records(o(p).records) }))
    .filter((p) => p.id && p.name && p.records.length > 0)
  return { week: b.week as string | null, fresh: b.fresh === true, late: b.late === true, records: records(b.records), ipods, past }
}

/** "Friday, December 18" */
export function weekWords(week: string): string {
  return new Date(`${week}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
}

/** A record on the page; one picked for an iPod says which while it is among the new ones. */
export type ShownRecord = StoreRecord & { forIpod?: string }
export interface StoreLayout {
  /** "New today", or "New Tuesday" when the newest day isn't today. */
  title: string
  /** What the newest day put out: the store's, then each iPod's. */
  fresh: ShownRecord[]
  /** The rest of each iPod's, from the days before. */
  ipods: StoreShelf[]
  /** The rest of the store's, from the days before. */
  albums: StoreRecord[]
  songs: StoreRecord[]
  /** How many records the back room holds. */
  back: number
}

/** The page from homemini's answer alone: every record in one place. */
export function storeLayout(page: StorePage): StoreLayout {
  const isNew = (r: StoreRecord): boolean => r.week === page.week
  const rest = page.records.filter((r) => !isNew(r))
  return {
    title: page.fresh || !page.week ? 'New today' : `New ${new Date(`${page.week}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}`,
    fresh: [...page.records.filter(isNew), ...page.ipods.flatMap((p) => p.records.filter(isNew).map((r) => ({ ...r, forIpod: p.name })))],
    ipods: page.ipods.map((p) => ({ ...p, records: p.records.filter((r) => !isNew(r)) })).filter((p) => p.records.length > 0),
    albums: rest.filter((r) => r.type === 'album'),
    songs: rest.filter((r) => r.type === 'song'),
    back: page.past.reduce((n, p) => n + p.records.length, 0),
  }
}

/** "Wednesday, December 30. 12 new today, 16 from the days before." What is new and what is left, never a total. */
export function storeLine(page: StorePage): string {
  if (!page.week) return ''
  const l = storeLayout(page)
  const left = l.albums.length + l.songs.length + l.ipods.reduce((n, p) => n + p.records.length, 0)
  if (page.fresh) {
    const n = l.fresh.length
    return `${weekWords(page.week)}.${n ? ` ${n} new today${left ? `, ${left} from the days before` : ''}.` : left ? ` ${left} from the days before.` : ''}`
  }
  const n = l.fresh.length + left
  return `${page.late ? 'New records haven’t arrived yet.' : 'Nothing new yet today.'}${n ? ` ${n} from the days before.` : ''}`
}

/** What became of a Save from the phone that got him nothing. The record stays on the shelf, with Save to try from here. */
export function saveNote(save: StoreRecord['save']): string {
  return save === 'missing' ? 'Couldn’t find a copy' : save === 'failed' ? 'The download didn’t finish' : ''
}

// ── An album's songs ────────────────────────────────────────────────────

export interface StoreTrack {
  n: number
  disc?: number
  title: string
  seconds?: number
  /** A 30-second sample, played as given. Its link runs out: see the answer's `until`. */
  previewUrl?: string
}
/** What the page gets when it asks for an album's songs. `until`: the samples' links are good until then (epoch ms);
 *  past it the list is asked for again before a row plays. `none`: no list for it. `away`: no answer right now. */
export type StoreTracksAnswer = { ok: true; tracks: StoreTrack[]; until?: number } | { ok: false; why: 'none' | 'away' }

/** homemini's 200 for an album's songs: the list, or `{ later: true }` when a catalogue did not answer. null: not an answer. */
export function parseTracksAnswer(raw: unknown): StoreTracksAnswer | null {
  const b = o(raw), tracks = parseStoreTracks(raw)
  if (!tracks) return b.later === true ? { ok: false, why: 'away' } : null
  return { ok: true, tracks, ...(typeof b.until === 'number' && b.until > 0 ? { until: b.until } : {}) }
}

/** homemini's list of an album's songs, or null when it isn't one. A song that doesn't read is dropped. */
export function parseStoreTracks(raw: unknown): StoreTrack[] | null {
  const list = o(raw).tracks
  if (!Array.isArray(list)) return null
  const out: StoreTrack[] = []
  for (const x of list) {
    const t = o(x), title = s(t.title)
    if (!title || typeof t.n !== 'number' || !Number.isInteger(t.n) || t.n < 1) continue
    out.push({
      n: t.n,
      ...(typeof t.disc === 'number' && Number.isInteger(t.disc) && t.disc > 0 ? { disc: t.disc } : {}),
      title,
      ...(typeof t.seconds === 'number' && t.seconds > 0 ? { seconds: Math.round(t.seconds) } : {}),
      ...(https(t.previewUrl) ? { previewUrl: https(t.previewUrl) } : {}),
    })
  }
  return out
}

/** "4:47" */
export function trackLength(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return ''
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`
}

/** "10 songs, 41 minutes"; the minutes only when every song's length is known. */
export function tracksLine(tracks: readonly StoreTrack[]): string {
  const n = `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`
  if (!tracks.length || tracks.some((t) => !t.seconds)) return n
  const min = Math.max(1, Math.round(tracks.reduce((sum, t) => sum + t.seconds!, 0) / 60))
  return `${n}, ${min} ${min === 1 ? 'minute' : 'minutes'}`
}

/** The page without some of its records, everything else where it was. */
export function without(page: StorePage, gone: (id: string) => boolean): StorePage {
  return {
    ...page,
    records: page.records.filter((r) => !gone(r.id)),
    ipods: page.ipods.map((p) => ({ ...p, records: p.records.filter((r) => !gone(r.id)) })).filter((p) => p.records.length > 0),
    past: page.past.map((p) => ({ ...p, records: p.records.filter((r) => !gone(r.id)) })).filter((p) => p.records.length > 0),
  }
}
