/**
 * The Record Store's client (Brief 273): homemini's GET /api/store-picks, kept
 * on this Mac's disk so the page paints at once and opens with homemini away.
 *
 * "Not for me" is homemini's to keep, so it counts on every Mac. A click goes on
 * this disk first and is done; homemini hears it now or when it next answers,
 * and it stays here until an answer from after that has it. Every Save goes the
 * same way (Brief 279): homemini takes a saved record off the shelves the next
 * morning, on every Mac and the phone, and puts an iPod's pick on that iPod once
 * it is in the library.
 *
 * An album's songs are asked for when its sheet opens and kept in memory only
 * as long as homemini says the samples' links are good (`until`), never longer.
 * Pure of electron: fetch is injected.
 */
import { readFile } from 'node:fs/promises'
import { withCompanionInit } from './hub-companion.ts'
import { writeJsonAtomic } from './atomic-write.ts'
import { parseStorePage, parseTracksAnswer, without, type StorePage, type StoreTracksAnswer } from '../common/record-store-doc.ts'
import type { FetchLike } from './friend-share-client.ts'

const TIMEOUT_MS = 10_000

interface Said { away: boolean; sent: boolean }
/** A Save's own line among them. */
const SAVED = 'saved '

export function createRecordStoreClient(opts: { baseUrl: string; cachePath: string; saidPath: string; fetchImpl?: FetchLike; now?: () => number }) {
  const now = opts.now ?? (() => Date.now())
  const songs = new Map<string, Extract<StoreTracksAnswer, { ok: true }> & { until: number }>()
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike)
  const base = opts.baseUrl.replace(/\/+$/, '').replace(/\/audio$/, '')
  const init = (method: string) => withCompanionInit({ method, signal: AbortSignal.timeout(TIMEOUT_MS) }) as Record<string, unknown>

  const said = new Map<string, Said>()
  const ready = (async () => {
    try {
      const raw = JSON.parse(await readFile(opts.saidPath, 'utf8')) as Record<string, { away?: unknown; sent?: unknown }>
      for (const [id, v] of Object.entries(raw)) if (typeof v?.away === 'boolean') said.set(id, { away: v.away, sent: v.sent === true })
    } catch { /* nothing said yet */ }
  })()
  let writing: Promise<unknown> = Promise.resolve()
  const keep = (): Promise<unknown> => (writing = writing.then(() => writeJsonAtomic(opts.saidPath,
    Object.fromEntries([...said].map(([id, v]) => [id, { away: v.away, sent: v.sent }])))).catch((err) => { console.warn('[record-store] not kept:', (err as Error).message) }))
  const seen = (page: StorePage): StorePage => without(page, (id) => said.get(id)?.away === true)

  // One conversation with homemini at a time, so an Undo never arrives before its "Not for me".
  let net: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = net.then(fn)
    net = run.catch(() => undefined)
    return run
  }
  /** Tell homemini what it hasn't heard. False: it isn't answering. One it refuses stays for next time. */
  async function tell(): Promise<boolean> {
    await ready
    for (const [id, v] of [...said]) {
      if (v.sent) continue
      try {
        const { status } = id.startsWith(SAVED)
          ? await fetchImpl(`${base}/api/store-picks/saved/${encodeURIComponent(id.slice(SAVED.length))}`, init('PUT'))
          : await fetchImpl(`${base}/api/store-picks/not-for-me/${encodeURIComponent(id)}`, init(v.away ? 'PUT' : 'DELETE'))
        // 404: no such record there, so there is nothing left to say.
        if (status !== 200 && status !== 404) continue
      } catch { return false }
      // Clicked again meanwhile: the newer word is still to be sent.
      if (said.get(id) === v) said.set(id, { ...v, sent: true })
      await keep()
    }
    return true
  }

  return {
    /** The copy on disk, or null. */
    async cached(): Promise<StorePage | null> {
      await ready
      try {
        const page = parseStorePage(JSON.parse(await readFile(opts.cachePath, 'utf8')))
        return page && seen(page)
      } catch { return null }
    },
    /** homemini's store now; null when it didn't answer (the copy on disk stands). */
    refresh(): Promise<StorePage | null> {
      return inTurn(async () => {
        if (!(await tell())) return null
        const heard = [...said].filter(([, v]) => v.sent)
        try {
          const res = await fetchImpl(`${base}/api/store-picks`, init('GET'))
          const page = res.status === 200 ? parseStorePage(await res.json()) : null
          if (!page) return null
          await writeJsonAtomic(opts.cachePath, page).catch(() => { /* the next visit asks again */ })
          // This answer already has them.
          for (const [id, v] of heard) if (said.get(id) === v) said.delete(id)
          if (heard.length) await keep()
          return seen(page)
        } catch { return null }
      })
    },
    /** Take a record away for good, or bring it back. Done once it is on this disk. */
    async notForMe(id: string, away: boolean): Promise<void> {
      await ready
      said.set(id, { away, sent: false })
      await keep()
      void inTurn(tell)
    },
    /** An album's songs, each with a sample when a catalogue has one. */
    async tracks(id: string): Promise<StoreTracksAnswer> {
      const held = songs.get(id)
      if (held && now() < held.until) return held
      songs.delete(id)
      try {
        const res = await fetchImpl(`${base}/api/store-picks/tracks/${encodeURIComponent(id)}`, init('GET'))
        if (res.status === 404) return { ok: false, why: 'none' }
        const a = res.status === 200 ? parseTracksAnswer(await res.json()) : null
        if (!a) return { ok: false, why: 'away' }
        // Kept only while homemini says its links are good, and only a list with songs in it.
        if (a.ok && a.tracks.length && a.until !== undefined) songs.set(id, { ...a, until: a.until })
        return a
      } catch { return { ok: false, why: 'away' } }
    },
    /** He saved it. Done once it is on this disk. */
    async saved(id: string): Promise<void> {
      await ready
      said.set(SAVED + id, { away: false, sent: false })
      await keep()
      void inTurn(tell)
    },
    /** Send what homemini missed, if anything. */
    async catchUp(): Promise<void> { await inTurn(tell) },
  }
}
