/**
 * The Record Store, stocked by ChatGPT (Brief 273, 2026-12-22; Jake: "i want
 * chat gpt's recommendations to pop up in a new record store. let's build it
 * from the ground up"). homemini decides what is in the store and every Mac
 * shows the same one; this file reads its answer and lays the page out. Pure.
 *
 * ⚠️ CONTRACT: JakeTunesMobile backend util/storePicks.ts, GET /api/store-picks.
 */
import { CRATES, fileGenre } from './record-shop-bins.ts'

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
  /** On the front table: homemini's choice, so turning one down moves nothing. */
  front?: boolean
}
export interface StorePage {
  /** The newest week in the store; null before the first one. */
  week: string | null
  /** The newest Friday's records aren't here yet. */
  late: boolean
  records: StoreRecord[]
  /** Each iPod's newest picks (2026-12-22; Jake: "have recs per ipod too"). */
  ipods: StoreShelf[]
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
  return { week: b.week as string | null, late: b.late === true, records: records(b.records), ipods, past }
}

/** "Friday, December 18" */
export function weekWords(week: string): string {
  return new Date(`${week}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
}

/** "10 records, picked by ChatGPT. Friday, December 18" */
export function storeLine(page: StorePage): string {
  const n = page.records.length + page.ipods.reduce((t, p) => t + p.records.length, 0)
  return `${n} ${n === 1 ? 'record' : 'records'}, picked by ChatGPT. ${page.week ? weekWords(page.week) : ''}`.trim()
}

export interface StoreBin { id: string; label: string; records: StoreRecord[] }

/** The front table, then the bins: Jake's own crates in their order, no empty one. */
export function layOut(all: readonly StoreRecord[]): { front: StoreRecord[]; bins: StoreBin[] } {
  const rest = all.filter((r) => !r.front)
  return {
    front: all.filter((r) => r.front),
    bins: CRATES
      .map((c) => ({ id: c.id, label: c.label, records: rest.filter((r) => fileGenre(r.genre).bin === c.id) }))
      .filter((b) => b.records.length > 0),
  }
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
