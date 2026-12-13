/**
 * Where a Full Set's songs are read from (2026-12-13; Electron-free, effects injected).
 *
 * The GTA VI score's declare failed with "Full set failed: tool-failed": one of its 51
 * songs had been offloaded, so its library path was a link to the empty `.jt-streamed`
 * (offload-audio.ts) and ffmpeg decoded an empty file. Now an offloaded song (a link that
 * leads to nothing readable, or an empty file) is fetched from homemini into the merge's
 * scratch dir and merged from there. The library's link stays as it is: the merge reads,
 * it never restores.
 *
 * A failure the user can act on is a LiveSetMergeError: one plain line naming the song,
 * no paths, and it is what the declare shows (mergeErrorForRenderer).
 */
import { lstat, mkdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { safeIpcError } from './safe-ipc-error.ts'

/** A merge failure in words meant for the person who asked for it. */
export class LiveSetMergeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LiveSetMergeError'
  }
}

const PATHLIKE = /(?:\/(?:Users|home|tmp|var|private|Volumes|opt|Applications)\/|[A-Za-z]:\\)/

/** What the live-set-merge IPC sends back: the merge's own line, else a safe code. */
export function mergeErrorForRenderer(err: unknown): string {
  if (err instanceof Error && err.name === 'LiveSetMergeError' && !PATHLIKE.test(err.message)) return err.message
  return safeIpcError(err, 'unknown')
}

export type SourceState = 'local' | 'offloaded' | 'missing'

/** A link whose target is gone or empty, or an empty file: the audio is on homemini. */
export async function sourceState(absPath: string): Promise<SourceState> {
  const own = await lstat(absPath).catch(() => null)
  if (!own) return 'missing'
  const target = await stat(absPath).catch(() => null)
  if (!target) return own.isSymbolicLink() ? 'offloaded' : 'missing'
  return target.size > 0 ? 'local' : 'offloaded'
}

export interface MergeSource { id: number; title: string; absPath: string }

export interface LocalSourcesDeps {
  /** Fetch this song's file from homemini to `dest`, proven. Absent: nothing can fetch it. */
  fetchSong?: (song: MergeSource, dest: string) => Promise<{ ok: true } | { ok: false; error: string }>
  /** Said before each fetch (the merge's progress line). */
  onFetch?: (song: MergeSource, n: number, of: number) => void
}

/**
 * The songs as the merge should read them: a local song as it is, an offloaded one from its
 * fetched copy in `fetchDir`. Throws a LiveSetMergeError naming the first song that can't be read.
 */
export async function localSourcesForMerge<T extends MergeSource>(tracks: readonly T[], fetchDir: string, deps: LocalSourcesDeps): Promise<T[]> {
  const states = await Promise.all(tracks.map((t) => sourceState(t.absPath)))
  const missing = tracks.find((_, i) => states[i] === 'missing')
  if (missing) throw new LiveSetMergeError(`"${missing.title}" has no file on this Mac.`)
  const offloaded = tracks.filter((_, i) => states[i] === 'offloaded')
  if (offloaded.length === 0) return [...tracks]
  if (!deps.fetchSong) throw new LiveSetMergeError(`"${offloaded[0].title}" is on homemini, not this Mac, and couldn’t be fetched.`)
  await mkdir(fetchDir, { recursive: true })
  const fetched = new Map<T, string>()
  let n = 0
  for (const t of offloaded) {
    n++
    deps.onFetch?.(t, n, offloaded.length)
    const dest = join(fetchDir, `${t.id}${extname(t.absPath) || '.m4a'}`)
    const got = await deps.fetchSong(t, dest).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    if (!got.ok) throw new LiveSetMergeError(`Couldn’t get "${t.title}" from homemini: ${got.error.replace(/[.\s]+$/, '')}.`)
    fetched.set(t, dest)
  }
  return tracks.map((t) => (fetched.has(t) ? { ...t, absPath: fetched.get(t)! } : t))
}
