import { artistContributors, dropListed, dropVetoed, itunesVerify, deezerTrack } from './discover-feed.ts'
import { brainMatchCandidates, type BrainScoreTrack } from './discovery-brain.ts'
import { pageKey } from '../common/record-shop-page.ts'
import { mirrorRocksurgence, readRocksurgence, type WeeklyPick } from './rocksurgence-reader.ts'

type Track = BrainScoreTrack & { artist?: string; albumArtist?: string; title?: string }
type Hit = { artist: string; title: string; artUrl?: string; previewUrl?: string; genre?: string }
type Host = {
  library: () => Promise<unknown[]>
  feedback: () => Promise<Parameters<typeof dropVetoed>[1]>
  listed: () => Promise<Parameters<typeof dropListed>[1]>
  lookup?: (p: WeeklyPick) => Promise<Hit | null>
  score?: typeof brainMatchCandidates
  /** This Mac's copy of the weeks (the only place the shelf reads). */
  directory?: string
  /** The NAS folder, only while the NAS answers; copied into `directory` first. */
  source?: () => Promise<string | undefined>
}

// Never request the URL supplied by a batch. The source link opens only on
// an explicit click. Previews and art must come from a matched catalogue hit.
async function lookup(p: WeeklyPick): Promise<Hit | null> {
  const hit = await deezerTrack(p.artist, p.title,
    (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(3500) })).catch(() => null)
  if (hit?.previewUrl && pageKey(hit) === pageKey(p)) return hit
  const apple = await itunesVerify(p.artist + ' ' + p.title, 'song', p)
  return apple && pageKey(apple) === pageKey(p) ? apple : hit
}

export function weeklySource(host: Host) {
  // DISPOSABLE, in memory only. Keep at most 10 weeks' lookups, oldest first.
  const cache = new Map<string, { until: number; answer: Promise<Hit | null> }>()
  function metadata(p: WeeklyPick) {
    const key = pageKey(p)
    const entry = cache.get(key)
    if (entry && entry.until > Date.now()) return entry.answer
    const answer = Promise.resolve().then(() => (host.lookup ?? lookup)(p)).catch(() => null)
    cache.delete(key)
    cache.set(key, { until: Date.now() + 30 * 60_000, answer })
    if (cache.size > 50) cache.delete(cache.keys().next().value!)
    return answer
  }
  async function build(week?: string) {
    if (host.source && host.directory) await mirrorRocksurgence(host.source, host.directory)
    const batch = await readRocksurgence(week, host.directory)
    if (!batch) return null
    const [rows, feedback, listed] = await Promise.all([host.library(), host.feedback(), host.listed()])
    const tracks = rows as Track[]
    const wanted = new Set(batch.picks.map(pageKey))
    const titles = new Set(batch.picks.map(p => pageKey({ artist: '', title: p.title })))
    for (const t of tracks) {
      if (!t?.title || !titles.has(pageKey({ artist: '', title: t.title }))) continue
      for (const who of [t.artist, t.albumArtist]) {
        for (const artist of artistContributors(who ?? '')) wanted.delete(pageKey({ artist, title: t.title }))
      }
    }
    const eligible = batch.picks.filter(p => wanted.has(pageKey(p))).map(p => ({ ...p, type: 'song' as const }))
    const visible = dropListed(dropVetoed([{ cards: eligible }], feedback, Date.now()), listed)[0]?.cards ?? []
    const cards = await Promise.all(visible.map(async p => {
      const hit = await metadata(p)
      const exact = hit && pageKey(hit) === pageKey(p) ? hit : undefined
      return { lane: 'rocksurgence', type: p.type, artist: p.artist, title: p.title, year: String(p.year),
        why: p.why, sourceUrl: p.url, artUrl: exact?.artUrl, previewUrl: exact?.previewUrl, genre: exact?.genre || 'Rock' }
    }))
    const scores = cards.length ? await (host.score ?? brainMatchCandidates)(cards, tracks).catch(() => null) : null
    return { week: batch.week, weeks: batch.weeks, cards: cards.map((c, i) => ({ ...c, brainPct: scores?.[i] })) }
  }
  const work = new Map<string, ReturnType<typeof build>>()
  return (week?: unknown) => {
    if (week !== undefined && (typeof week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(week))) return Promise.resolve(null)
    const key = week ?? 'latest'
    const current = work.get(key)
    if (current) return current
    const job = Promise.resolve().then(() => build(week)).catch((err) => {
      if (err?.code !== 'ENOENT') console.warn('[rocksurgence] shelf unavailable', err?.code ?? 'read failed')
      return null
    }).finally(() => { work.delete(key) })
    work.set(key, job)
    return job
  }
}
