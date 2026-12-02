/**
 * Stream spool (2026-08-28 — Jake: "yeah still blipping....do the deeper
 * buffering thing").
 *
 * Streaming clients (workmini, any streamSource machine) used to LIVE-PROXY
 * every Range request to homemini — over the WAN when remote, so every
 * wobble of internet jitter reached the player's tiny buffer as an audible
 * blip. The spool makes the WAN unable to touch a playing song:
 *
 *   • First ranged request for a track kicks a FULL-FILE download to local
 *     disk at wire speed (single-flight per track), while the live proxy
 *     keeps serving exactly as before.
 *   • The moment the spool completes (a 3-4 min track lands in well under a
 *     minute at measured office throughput), every subsequent range is
 *     served from LOCAL DISK — 206s with real Content-Range, zero WAN.
 *   • Spooled files persist under an LRU cap, so a REPLAYED track never
 *     crosses the WAN at all.
 *
 * Failure modes are deliberately boring: spool errors fall back to today's
 * live proxy, a failed spool waits out a cooldown before retrying, and a
 * .part file is never served.
 *
 * Electron-free (dir + fetch injected) so node --test loads it.
 */
import { createReadStream } from 'fs'
import { readFile, writeFile, rename, mkdir, stat, readdir, unlink } from 'fs/promises'
import { join } from 'path'
import { Readable } from 'stream'
import { downloadInRangeChunks, RangeHttpError } from './range-chunk-download.ts'
import { writeJsonAtomic } from './atomic-write.ts'

export interface SpoolMeta { contentType: string; total: number; src?: string }
export interface SpoolReady { file: string; contentType: string; total: number }

// ── A spool knows which song it holds (2026-12-02) ──────────────────────
//
// Jake: "the heavy metal redux is playing the wrong songs still when i play it
// on workmini". A spool's key is the library id, and an id can be handed to
// another song: that morning With A Gnome was imported as 16345+, then moved to
// 16356+ when Heavy Metal Redux took 16345-16355. workmini had already spooled
// 16345-16352 (10:04-10:14, Heavy Metal Redux arrived at 10:19) and served those
// files, so Heavy Metal Redux played other songs under its own titles.
//
// So a spool now records which file it is (`src`: the row's audioFingerprint,
// else its fileSize), and a spool whose `src` isn't the row's, or one written
// before the row was added (every spool from before this change has no `src`),
// is deleted and fetched again. With nothing to compare (no row), it serves as before.
export interface SpoolSource {
  /** The row's audioFingerprint, else `size:<fileSize>`. */
  src?: string
  /** The row's dateAdded, ms. A spool older than this held some other song. */
  addedAtMs?: number
}

export function spoolSourceOf(t: { audioFingerprint?: unknown; fileSize?: unknown; dateAdded?: unknown } | null | undefined): SpoolSource {
  if (!t) return {}
  const fp = typeof t.audioFingerprint === 'string' && t.audioFingerprint ? t.audioFingerprint : null
  const size = typeof t.fileSize === 'number' && t.fileSize > 0 ? t.fileSize : null
  const added = typeof t.dateAdded === 'string' ? Date.parse(t.dateAdded) : NaN
  return {
    ...(fp ? { src: fp } : size ? { src: `size:${size}` } : {}),
    ...(Number.isFinite(added) ? { addedAtMs: added } : {}),
  }
}

/** True when a landed spool can't be the row's song (pure). */
export function spoolIsStale(meta: Pick<SpoolMeta, 'src'>, spooledAtMs: number, source: SpoolSource | undefined): boolean {
  if (!source) return false
  if (source.src && meta.src) return meta.src !== source.src
  return source.addedAtMs !== undefined && spooledAtMs < source.addedAtMs
}

/** userData/<this> — the one spool directory (playback and the overnight pre-load). */
export const SPOOL_DIR_NAME = 'stream-spool'
const SPOOL_CAP_BYTES = 6 * 1024 * 1024 * 1024   // 6 GB LRU — replays stay free
const RETRY_COOLDOWN_MS = 60_000

// ── Thin links: a bigger spool, and pre-loaded tracks are pinned ─────────
//
// 2026-10-19 (Jake: "workmini downloads the songs you're most likely to play
// … I'd use up to about 30 GB"). On a stream-compressed machine the spool is
// also where the overnight pre-load (overnight-preload.ts) lands tonight's
// tracks, so the cap grows to 30 GB, and the keys the pre-load picked are
// written to preload-pins.json in the spool dir. The cap pass skips pinned
// keys: a random daytime track can push out other daytime tracks, never the
// pre-load. Each night rewrites the pin list from scratch, so a song that
// falls off the priority list becomes an ordinary evictable spool again.
// Fat links keep 6 GB and ignore the pin file entirely — even a stale one.
export const THIN_LINK_SPOOL_CAP_BYTES = 30e9
export const PRELOAD_PINS_FILE = 'preload-pins.json'
export interface SpoolLimits { capBytes: number; honorPins: boolean }
const FAT_LINK_LIMITS: SpoolLimits = { capBytes: SPOOL_CAP_BYTES, honorPins: false }

/** Cap + pin policy for this machine's spool (thin = the stream-compressed marker). */
export function spoolLimitsFor(thinLink: boolean): SpoolLimits {
  return thinLink ? { capBytes: THIN_LINK_SPOOL_CAP_BYTES, honorPins: true } : FAT_LINK_LIMITS
}

/** Keys the overnight pre-load protects from eviction (empty when none). */
export async function readPreloadPins(dir: string): Promise<Set<string>> {
  try {
    const raw = JSON.parse(await readFile(join(dir, PRELOAD_PINS_FILE), 'utf-8')) as { keys?: unknown }
    return new Set(Array.isArray(raw?.keys) ? raw.keys.filter((k): k is string => typeof k === 'string') : [])
  } catch {
    return new Set()   // no pin file = nothing pinned (every fat-link machine)
  }
}

export async function writePreloadPins(dir: string, keys: readonly string[]): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeJsonAtomic(join(dir, PRELOAD_PINS_FILE), { v: 1, keys: [...keys], writtenAt: new Date().toISOString() }, false)
}

const inFlight = new Map<string, Promise<void>>()
const failedAt = new Map<string, number>()

// ── One spool at a time, newest first ────────────────────────────────────
//
// The spool exists to keep WAN jitter away from a playing song. Unbounded,
// it does the exact opposite. Measured on workmini 2026-09-08: 140 tracks
// downloading AT ONCE, 920 MB spooled, the whole link split 140 ways — so
// the ONE track actually playing got a sliver, its buffer drained, and the
// music stopped and started. Every range request kicks a spool, and a
// library view or a queue walk touches many tracks, so "many at once" is
// the normal case, not an edge case.
//
// Two rules fix it:
//   • ACTIVE_LIMIT 1 — a spool takes the link, finishes fast (a 5 MB AAC
//     track lands in ~9s at office throughput), and gets out of the way.
//     Serial is not slower overall; it just stops starving the listener.
//   • LIFO — the most recently requested track is the one being listened
//     to. FIFO would make the playing song wait behind a queue of stale
//     interest from a scroll five minutes ago.
//
// Same doctrine as the cache-fill rate limit: a batch job yields to
// playback.
const ACTIVE_LIMIT = 1
// Waiting interest goes stale; a huge backlog is just the same starvation
// deferred. Oldest waiters fall off.
const WAITING_LIMIT = 24
let activeSpools = 0
const waiting: Array<{ key: string; start: () => void }> = []

function pumpSpools(): void {
  while (activeSpools < ACTIVE_LIMIT) {
    const next = waiting.pop()          // LIFO: newest interest wins
    if (!next) return
    activeSpools++
    next.start()
  }
}

/** Test seam: how many downloads are running and queued. */
export function spoolQueueState(): { active: number; waiting: number } {
  return { active: activeSpools, waiting: waiting.length }
}

const donePath = (dir: string, key: string): string => join(dir, `${key}.done`)
const metaPath = (dir: string, key: string): string => join(dir, `${key}.meta.json`)

/** The spooled file, if fully landed — null while downloading or absent. */
export async function spoolReady(dir: string, key: string, source?: SpoolSource): Promise<SpoolReady | null> {
  try {
    const [meta, st] = await Promise.all([
      readFile(metaPath(dir, key), 'utf-8').then((t) => JSON.parse(t) as SpoolMeta),
      stat(donePath(dir, key)),
    ])
    if (!meta?.total || st.size !== meta.total) return null   // torn spool = never served
    if (spoolIsStale(meta, st.mtimeMs, source)) {
      // Another song's file under this id: gone, and fetched again for this one.
      await unlink(donePath(dir, key)).catch(() => undefined)
      await unlink(metaPath(dir, key)).catch(() => undefined)
      console.warn(`[stream-spool] ${key} held another song (id reused) — dropped, fetching again`)
      return null
    }
    return { file: donePath(dir, key), contentType: meta.contentType || 'audio/mpeg', total: meta.total }
  } catch {
    return null
  }
}

// ── Thin links: pace the spool, never let it take the whole pipe ─────────
//
// Measured on workmini 2026-10-19 (Jake: "totally freezing and having
// trouble playing music"): the office↔home tunnel carries only ~300 KB/s.
// One serial spool still downloaded at wire speed, filled every buffer on
// the path, and held the tunnel's round trip at 0.5–2 s for as long as
// music played — the playing song's own live proxy stalled behind it, and
// the NAS mount riding the same tunnel froze Finder. With JakeTunes quit
// the same tunnel answered in ~60 ms. ACTIVE_LIMIT 1 fixed "140 at once";
// it can't fix "one at full speed" on a link this thin.
//
// So on a stream-compressed machine (the marker that already says "this
// link is thin") the spool averages 3× the stream's own bitrate: a 256 kbps
// track spools at 96 KB/s — a 4-minute song lands in ~80 s, while the live
// proxy and everything else on the tunnel keep their headroom. Fat links
// pass 0 and download in one plain request, exactly as before.
//
// HOW it paces changed the same evening: #179 read the body slowly
// (pacedBody), and undici dropped the half-read socket after ~30 s
// (UND_ERR_SOCKET — failures went from 14/h to 35–45/h). Now the file comes
// down in Range chunks, each read at wire speed, with the waiting done
// BETWEEN requests (range-chunk-download.ts).
export const SPOOL_PACE_MULTIPLE = 3

/** Bytes/second for a spool on a thin link carrying `kbps` streams. */
export function spoolPaceFor(kbps: number): number {
  return Math.round((kbps * 1000 / 8) * SPOOL_PACE_MULTIPLE)
}

/** Download one track to `${key}.done` + meta. Throws on any failure, after
 *  removing its .part — a torn spool is never left behind or served.
 *  `paceBytesPerSec` > 0: Range chunks averaging that rate; 0: one request. */
async function landSpool(
  dir: string, key: string, url: string, fetchFn: typeof fetch, paceBytesPerSec: number,
  signal: AbortSignal, stallMs = 0, onHeaders?: () => void, headers?: Record<string, string>, src?: string,
): Promise<number> {
  const part = join(dir, `${key}.part.${process.pid}`)
  try {
    // A dropped connection rejects into the catch below (cooldown + .part
    // cleanup) instead of an uncaught exception dialog and a spool slot that
    // never frees (2026-10-17); downloadInRangeChunks also verifies the size.
    const got = await downloadInRangeChunks(url, part, {
      fetchFn, bytesPerSec: paceBytesPerSec, signal, stallMs, headers,
      onFirstResponse: () => onHeaders?.(),
    })
    const contentType = got.contentType || 'audio/mpeg'
    await writeFile(metaPath(dir, key), JSON.stringify({ contentType, total: got.bytes, ...(src ? { src } : {}) } satisfies SpoolMeta))
    await rename(part, donePath(dir, key))
    return got.bytes
  } catch (err) {
    try { await unlink(part) } catch { /* never landed */ }
    throw err
  }
}

/** Kick a full-file download (single-flight, cooldown after failure).
 *  `paceBytesPerSec` > 0 caps the average rate (thin links); 0 = wire speed. */
export function ensureSpool(dir: string, key: string, url: string, fetchFn: typeof fetch = fetch, paceBytesPerSec = 0, limits: SpoolLimits = FAT_LINK_LIMITS, source?: SpoolSource): void {
  if (inFlight.has(key)) return
  const lastFail = failedAt.get(key)
  if (lastFail && Date.now() - lastFail < RETRY_COOLDOWN_MS) return
  // Registered in inFlight while QUEUED as well as while downloading, so a
  // repeat request for the same track can't stack a second entry.
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  waiting.push({ key, start: release })
  while (waiting.length > WAITING_LIMIT) waiting.shift()   // drop stalest interest
  const run = (async () => {
    await gate
    try {
    await mkdir(dir, { recursive: true })
    if (await spoolReady(dir, key, source)) return
    try {
      const written = await landSpool(dir, key, url, fetchFn, paceBytesPerSec, AbortSignal.timeout(10 * 60_000), 0, undefined, undefined, source?.src)
      failedAt.delete(key)
      console.log(`[stream-spool] landed ${key} (${(written / 1e6).toFixed(1)} MB) — serving local from here`)
      void enforceSpoolCap(dir, limits.capBytes, limits.honorPins)
    } catch (err) {
      failedAt.set(key, Date.now())
      console.warn(`[stream-spool] ${key} failed (live proxy continues):`, err instanceof Error ? err.message : err)
    }
    } finally {
      activeSpools--
      pumpSpools()
    }
  })()
  inFlight.set(key, run)
  void run.finally(() => inFlight.delete(key))
  pumpSpools()
}

/** Oldest spooled tracks fall off past the cap. .part files are never touched.
 *  `honorPins` (thin links only): keys in preload-pins.json are never evicted —
 *  they still count toward the total, so daytime tracks make room around them. */
export async function enforceSpoolCap(dir: string, cap = SPOOL_CAP_BYTES, honorPins = false): Promise<void> {
  try {
    const pins = honorPins ? await readPreloadPins(dir) : new Set<string>()
    const entries: Array<{ key: string; size: number; mtime: number }> = []
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.done')) continue
      try {
        const st = await stat(join(dir, name))
        entries.push({ key: name.slice(0, -5), size: st.size, mtime: st.mtimeMs })
      } catch { /* raced */ }
    }
    let total = entries.reduce((s, e) => s + e.size, 0)
    if (total <= cap) return
    for (const e of entries.sort((a, b) => a.mtime - b.mtime)) {
      if (total <= cap) break
      if (pins.has(e.key)) continue   // tonight's pre-load stays put
      try {
        await unlink(donePath(dir, e.key))
        await unlink(metaPath(dir, e.key)).catch(() => undefined)
        total -= e.size
      } catch { /* raced */ }
    }
  } catch { /* dir missing — nothing to enforce */ }
}

/** Serve a Range (or whole-file) request from a landed spool — local disk,
 *  proper 206/Content-Range, jitter-immune. Mirrors the ipod-audio local
 *  file serving exactly. */
export function serveSpoolRange(ready: SpoolReady, rangeHeader: string | null): Response {
  const { file, contentType, total } = ready
  const headersBase = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'X-JT-Audio-Source': 'stream-spool',
  }
  if (rangeHeader) {
    const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader)
    if (m) {
      const start = parseInt(m[1], 10)
      const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1
      if (start >= total || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
      }
      const nodeStream = createReadStream(file, { start, end })
      return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
        status: 206,
        headers: {
          ...headersBase,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${total}`,
        },
      })
    }
  }
  const nodeStream = createReadStream(file)
  return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
    status: 200,
    headers: { ...headersBase, 'Content-Length': String(total) },
  })
}

/** The one-call integration for fetchAudioFromHomemini: serve from a landed
 *  spool, else kick the download (ranged requests only — playback's
 *  signature; full-file pulls like pin/ingest must not double-download)
 *  and let the live proxy answer this request. */
export async function spoolAwareServe(
  dir: string,
  key: string,
  url: string,
  rangeHeader: string | null,
  fetchFn: typeof fetch = fetch,
  paceBytesPerSec = 0,
  limits: SpoolLimits = FAT_LINK_LIMITS,
  source?: SpoolSource,
): Promise<Response | null> {
  const ready = await spoolReady(dir, key, source)
  if (ready) return serveSpoolRange(ready, rangeHeader)
  if (rangeHeader) ensureSpool(dir, key, url, fetchFn, paceBytesPerSec, limits, source)
  return null
}

// ── Overnight pre-load: one awaitable download through the same slot ─────
//
// overnight-preload.ts walks a list one track at a time and needs to know
// how each one went. It shares the spool's single download slot
// (ACTIVE_LIMIT) but only takes it when NOTHING else is spooling or waiting:
// playback interest always goes first, and a busy slot comes back as 'busy'
// for the caller to wait out — the pre-load never queues behind (or ahead
// of) a playing song. Same files, same keys, same .part/.done rules.
export type PreloadOutcome =
  | { kind: 'landed'; bytes: number }
  | { kind: 'local'; bytes: number }
  | { kind: 'busy' }
  | { kind: 'missing'; status: number }
  | { kind: 'aborted' }
  | { kind: 'failed'; reason: string }

export interface PreloadSpoolOptions {
  fetchFn?: typeof fetch
  paceBytesPerSec: number
  /** Caller's stop (playback started, window closed). */
  signal?: AbortSignal
  /** Zero bytes this long mid-body = a stalled link. */
  stallMs: number
  /** homemini transcodes the whole file before its first header. */
  headerTimeoutMs: number
  /** The whole download, headers to last byte — a trickle is a bad link too. */
  deadlineMs: number
  limits: SpoolLimits
  /** Which song this key should hold (spoolSourceOf the row). */
  source?: SpoolSource
}

/**
 * What the overnight pre-load says with every request: this is a copy, not
 * someone listening. homemini's batch jobs wait while music is being served,
 * and on 2026-11-10 its brain re-describe sat paused from 01:01 to 03:20
 * because workmini's pre-load (one song after another, 01:00 to 06:00, every
 * night) looked like a listener. homemini's backend already honours the header
 * (JakeTunesMobile util/playbackActivity.ts isFileCopy). A daytime play's
 * spool (ensureSpool) does NOT send it: that one is someone listening.
 */
export const PRELOAD_PURPOSE = { 'X-JakeTunes-Purpose': 'copy' } as const

export async function preloadSpool(dir: string, key: string, url: string, opts: PreloadSpoolOptions): Promise<PreloadOutcome> {
  // Take the slot synchronously (no await before this) so a playback spool
  // can't slip into the same slot between the check and the claim.
  if (inFlight.has(key) || activeSpools >= ACTIVE_LIMIT || waiting.length > 0) return { kind: 'busy' }
  activeSpools++
  let release = (): void => {}
  inFlight.set(key, new Promise<void>((resolve) => { release = resolve }))
  const ac = new AbortController()
  const stop = (): void => ac.abort()
  if (opts.signal?.aborted) ac.abort()
  opts.signal?.addEventListener('abort', stop, { once: true })
  const headerTimer = setTimeout(stop, opts.headerTimeoutMs)
  const deadline = setTimeout(stop, opts.deadlineMs)
  try {
    await mkdir(dir, { recursive: true })
    const ready = await spoolReady(dir, key, opts.source)
    if (ready) return { kind: 'local', bytes: ready.total }
    const bytes = await landSpool(dir, key, url, opts.fetchFn ?? fetch, opts.paceBytesPerSec, ac.signal, opts.stallMs, () => clearTimeout(headerTimer), { ...PRELOAD_PURPOSE }, opts.source?.src)
    failedAt.delete(key)
    await enforceSpoolCap(dir, opts.limits.capBytes, opts.limits.honorPins)
    return { kind: 'landed', bytes }
  } catch (err) {
    if (opts.signal?.aborted) return { kind: 'aborted' }
    if (err instanceof RangeHttpError && err.status >= 400 && err.status < 500) return { kind: 'missing', status: err.status }
    return { kind: 'failed', reason: ac.signal.aborted ? 'timed out (no headers, or too slow)' : err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(headerTimer)
    clearTimeout(deadline)
    opts.signal?.removeEventListener('abort', stop)
    activeSpools--
    inFlight.delete(key)
    release()
    pumpSpools()
  }
}
