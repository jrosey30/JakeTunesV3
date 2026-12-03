/**
 * Laptop decode cache for streamed ALAC.
 *
 * Chromium cannot decode ALAC. Homemini is not asked to transcode it:
 * `?fmt=flac` is a JakeTunesMobile backend behavior, and that repo is not
 * changed here. The protocol handler downloads the raw master
 * (`/audio/:id`, no format query) and ffmpeg-decodes it to FLAC on this
 * machine. FLAC is what the existing play-cache already hands Chromium,
 * and its PCM matches the ALAC.
 *
 * The cache is capped (default 2 GB) and evicts least-recently-touched
 * files. It must not grow with the library. A playing track is touched
 * on every serve so a new decode does not evict it.
 *
 * Seeking and gapless, before the decode finishes:
 * a Range request waits on the single in-flight decode, then is served
 * from the completed FLAC. A partial file is never returned — FLAC's
 * seek table is only valid once ffmpeg exits, and swapping containers
 * mid-play is the crackle the serve-pin exists to prevent. The player's
 * Range (including a seek that arrived during the wait) is applied to
 * the finished file, so the offset is a real PCM position, not a guess
 * into a growing encode. Once the FLAC is on disk, later ranges and the
 * next gapless handoff are local reads with Content-Range and a known
 * length, the same as the play-cache.
 *
 * ffmpeg is the PATH binary (`ffmpeg`), not a file bundled in the app.
 * On a Mac that is whichever ffmpeg is on PATH (typically Homebrew).
 */
import { createReadStream } from 'fs'
import { mkdir, rename, stat, unlink, readdir, utimes, readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { Readable } from 'stream'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { writeWebBodyToFile } from './web-body-to-file.ts'
import { spoolIsStale, type SpoolSource } from './stream-spool.ts'

const execP = promisify(execFile)

/** 2 GB. A hi-res FLAC is large; the cap is what keeps the laptop from
 *  becoming a second copy of the library. */
export const STREAM_ALAC_CACHE_CAP_BYTES = 2 * 1024 * 1024 * 1024

export interface StreamAlacCacheDeps {
  dir: string
  capBytes?: number
  /** Write the raw ALAC master for this track id to `dest`. */
  fetchRaw: (trackId: string, dest: string) => Promise<void>
  /** Decode that ALAC to a complete FLAC at `tmp`. */
  transcode: (src: string, tmp: string) => Promise<void>
  log?: (msg: string) => void
  /**
   * Which song this id holds now (the library row's fingerprint / size / date added).
   * With it, a decoded copy records the song it is and a copy of another song is never
   * served for this id (Project Fluidity P0-3, 2026-12-02: ids get handed to other songs —
   * the stream spool's id-reuse bug, #532, had this twin here). Without it: as before.
   */
  sourceOf?: (trackId: string | number) => Promise<SpoolSource | undefined>
}

/** What a decoded copy was decoded from: beside `<id>.flac` as `<id>.flac.src.json`. */
interface AlacCopyMeta { src?: string }
const metaPathOf = (flac: string): string => `${flac}.src.json`

export interface StreamAlacCache {
  readonly dir: string
  readonly capBytes: number
  ensureDir(): Promise<void>
  /** The decoded FLAC for this song is on disk now. Never downloads. */
  has(trackId: string | number): Promise<boolean>
  /** Completed FLAC path. Concurrent callers share one decode. */
  ensure(trackId: string | number): Promise<string>
  /** Range (or whole-file) response. Waits out an in-flight decode. */
  serve(trackId: string | number, rangeHeader: string | null): Promise<Response>
  inflightCount(): number
}

function safeId(trackId: string | number): string {
  const id = String(trackId).replace(/[^a-zA-Z0-9._-]/g, '_')
  if (!id) throw new Error('stream-alac-cache: empty track id')
  return id
}

/**
 * Waits between tries when homemini doesn't answer at all or answers 5xx. Its
 * backend restarts on every deploy and refuses connections for a few seconds:
 * five plays failed at once with "fetch failed" on 2026-11-10 13:31:42Z, the
 * second a deploy landed. A 404 (no such song) is never retried.
 */
export const RAW_FETCH_RETRY_WAITS_MS: readonly number[] = [500, 1500, 3000]

/** Download a URL to `dest`. Used for the raw homemini ALAC master. */
export async function downloadUrlToFile(
  url: string,
  dest: string,
  fetchFn: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  retry: { waitsMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const waits = retry.waitsMs ?? RAW_FETCH_RETRY_WAITS_MS
  const sleep = retry.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  let res: Response | null = null
  for (let attempt = 0; ; attempt++) {
    let failure: unknown = null
    try { res = await fetchFn(url, { signal: AbortSignal.timeout(10 * 60_000) }) } catch (err) { failure = err; res = null }
    if (res && res.status < 500) break
    if (attempt >= waits.length) {
      if (failure) throw failure
      break
    }
    await res?.body?.cancel().catch(() => undefined)
    await sleep(waits[attempt])
  }
  if (!res || (!res.ok && res.status !== 206) || !res.body) {
    throw new Error(`alac fetch ${res ? res.status : 'failed'}`)
  }
  // pipeline via writeWebBodyToFile — see web-body-to-file.ts (2026-10-17).
  await writeWebBodyToFile(res.body, dest)
  const st = await stat(dest)
  if (st.size <= 0) throw new Error('alac fetch wrote no bytes')
}

/** PATH `ffmpeg` → FLAC, same args as the play-cache (bit-exact PCM).
 *  `-f flac` is required: the output is `<id>.flac.partial`, and ffmpeg picks
 *  the container from the LAST extension — ".partial" is none, so without it
 *  every streamed ALAC failed ("Unable to choose an output format") and the
 *  song sat on loading (2026-10-09). */
export async function ffmpegAlacToFlac(src: string, tmp: string): Promise<void> {
  await execP('ffmpeg', [
    '-y', '-i', src, '-vn',
    '-c:a', 'flac', '-compression_level', '0',
    '-map_metadata', '0',
    '-f', 'flac',
    tmp,
  ], { timeout: 300000 })
}

/**
 * True when this path is a streamed symlink, missing, or not a regular
 * file. lstat does not follow the link, so a NAS target is never touched.
 * A real local ALAC (not yet stream-converted) returns false — the
 * play-cache transcodes that file in place and we do not re-download it.
 */
export async function localFileNeedsStreamAlacDecode(
  absPath: string,
  lstat: (p: string) => Promise<{ isSymbolicLink(): boolean; isFile(): boolean }>,
): Promise<boolean> {
  try {
    const st = await lstat(absPath)
    if (st.isSymbolicLink()) return true
    return !st.isFile()
  } catch {
    return true
  }
}

function serveFileRange(file: string, total: number, rangeHeader: string | null): Response {
  const headersBase = {
    'Content-Type': 'audio/flac',
    'Accept-Ranges': 'bytes',
    'X-JT-Audio-Source': 'stream-alac-cache',
  }
  if (rangeHeader) {
    const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader)
    if (m) {
      const start = parseInt(m[1], 10)
      const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= total || start > end) {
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

export function createStreamAlacCache(opts: StreamAlacCacheDeps): StreamAlacCache {
  const dir = opts.dir
  const capBytes = opts.capBytes ?? STREAM_ALAC_CACHE_CAP_BYTES
  const fetchRaw = opts.fetchRaw
  const transcode = opts.transcode
  const log = opts.log ?? ((m: string) => console.log(m))
  const inflight = new Map<string, Promise<string>>()

  // Project Fluidity P4-2 (2026-12-03): a decode cut off by a quit or a crash left its
  // `<id>.alac.partial` (the raw download) behind, outside the cap's count, forever: 15 of them
  // from 2026-11-08 were still there. Once, before the first decode, every `.partial` that no
  // decode of this run owns and that is over ten minutes old is removed. It is this cache's own
  // scratch, never a song.
  let swept: Promise<void> | null = null
  const sweepPartials = (): Promise<void> => {
    swept ??= (async () => {
      try {
        const now = Date.now()
        let n = 0
        for (const name of await readdir(dir)) {
          if (!name.endsWith('.partial')) continue
          if (inflight.has(name.split('.')[0])) continue
          const p = join(dir, name)
          const st = await stat(p).catch(() => null)
          if (!st || now - st.mtimeMs < 10 * 60_000) continue
          await unlink(p).then(() => { n++ }, () => undefined)
        }
        if (n) log(`[stream-alac-cache] removed ${n} leftover partial file(s) from interrupted decodes`)
      } catch { /* no folder yet */ }
    })()
    return swept
  }

  async function enforceCap(justWritten: string): Promise<void> {
    try {
      const entries: Array<{ p: string; size: number; at: number }> = []
      let total = 0
      for (const name of await readdir(dir)) {
        if (!name.endsWith('.flac')) continue
        const p = join(dir, name)
        try {
          const st = await stat(p)
          entries.push({ p, size: st.size, at: st.atimeMs || st.mtimeMs })
          total += st.size
        } catch { /* raced a delete */ }
      }
      if (total <= capBytes) return
      entries.sort((a, b) => a.at - b.at)
      for (const e of entries) {
        if (total <= capBytes) break
        if (e.p === justWritten) continue
        try { await unlink(e.p); total -= e.size } catch { /* already gone */ }
        await unlink(metaPathOf(e.p)).catch(() => { /* no record (an older copy) */ })
      }
      log(`[stream-alac-cache] cap ${(capBytes / 1e9).toFixed(1)} GB — evicted down to ${(total / 1e6).toFixed(1)} MB`)
    } catch { /* cap enforcement must never break playback */ }
  }

  const sourceNow = async (trackId: string | number): Promise<SpoolSource | undefined> =>
    opts.sourceOf ? opts.sourceOf(trackId).catch(() => undefined) : undefined

  /** The copy on disk is this id's song now (or nothing says otherwise). */
  async function holdsThisSong(final: string, mtimeMs: number, source: SpoolSource | undefined): Promise<boolean> {
    if (!source) return true
    let meta: AlacCopyMeta = {}
    try { meta = JSON.parse(await readFile(metaPathOf(final), 'utf-8')) as AlacCopyMeta } catch { /* an older copy: no record */ }
    return !spoolIsStale(meta, mtimeMs, source)
  }

  async function ensure(trackId: string | number): Promise<string> {
    const id = safeId(trackId)
    const final = join(dir, `${id}.flac`)
    const source = await sourceNow(trackId)
    try {
      const st = await stat(final)
      if (st.size > 0) {
        if (await holdsThisSong(final, st.mtimeMs, source)) return final
        // Another song's audio under this id: gone, and decoded again for this one.
        await unlink(final).catch(() => undefined)
        await unlink(metaPathOf(final)).catch(() => undefined)
        log(`[stream-alac-cache] ${id} held another song (id reused) — dropped, decoding again`)
      }
    } catch { /* not cached yet */ }

    const existing = inflight.get(id)
    if (existing) return existing

    const p = (async () => {
      const raw = join(dir, `${id}.alac.partial`)
      const tmp = join(dir, `${id}.flac.partial`)
      const metaTmp = `${metaPathOf(final)}.partial`
      try {
        await mkdir(dir, { recursive: true })
        // (inside the decode, once it is registered: a second ask for this id still joins it,
        // and the sweep skips every id with a decode under way, this one included)
        await sweepPartials()
        await fetchRaw(String(trackId), raw)
        await transcode(raw, tmp)
        // The record first, then the copy: a copy never stands without saying what it is.
        if (source?.src) {
          await writeFile(metaTmp, JSON.stringify({ src: source.src } satisfies AlacCopyMeta))
          await rename(metaTmp, metaPathOf(final))
        }
        await rename(tmp, final)
        await unlink(raw).catch((err) => {
          log(`[stream-alac-cache] leftover ALAC ${raw}: ${err instanceof Error ? err.message : err}`)
        })
        await enforceCap(final)
        return final
      } catch (err) {
        await unlink(metaTmp).catch(() => { /* not written */ })
        await unlink(tmp).catch((err) => {
          log(`[stream-alac-cache] partial FLAC cleanup: ${err instanceof Error ? err.message : err}`)
        })
        await unlink(raw).catch((err) => {
          log(`[stream-alac-cache] partial ALAC cleanup: ${err instanceof Error ? err.message : err}`)
        })
        throw err
      } finally {
        inflight.delete(id)
      }
    })()
    inflight.set(id, p)
    return p
  }

  async function serve(trackId: string | number, rangeHeader: string | null): Promise<Response> {
    const file = await ensure(trackId)
    const now = new Date()
    await utimes(file, now, now).catch((err) => {
      log(`[stream-alac-cache] touch failed: ${err instanceof Error ? err.message : err}`)
    })
    const st = await stat(file)
    return serveFileRange(file, st.size, rangeHeader)
  }

  return {
    dir,
    capBytes,
    ensureDir: async () => { await mkdir(dir, { recursive: true }) },
    has: async (trackId) => {
      const final = join(dir, `${safeId(trackId)}.flac`)
      try {
        const st = await stat(final)
        return st.size > 0 && await holdsThisSong(final, st.mtimeMs, await sourceNow(trackId))
      } catch { return false }
    },
    ensure,
    serve,
    inflightCount: () => inflight.size,
  }
}
