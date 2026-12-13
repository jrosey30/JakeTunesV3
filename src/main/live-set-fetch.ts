/**
 * A Full Set's fetch of one offloaded song (2026-12-13), through what the app already uses
 * to bring a song back from homemini for an iPod Sync (ipod-local-start.ts `land`):
 * homemini's audio-identity first (audio-identity.ts), the raw file from /audio/:id with
 * the resumable download (ipod-prefetch.ts fetchResumable) sent as a copy, then the whole
 * file proven against homemini's own size and sha1 (notHomeminisFile). Only a proven file
 * is put at `dest`; the library is never touched.
 */
import { rename } from 'node:fs/promises'
import { askAudioIdentity, hubBaseFromAudioBase, isPending, oneIdentity } from './audio-identity.ts'
import { discardPart, fetchResumable, type FetchLike } from './ipod-prefetch.ts'
import { copyFetchInit, notHomeminisFile } from './ipod-local-start.ts'
import { rawAudioUrl } from './offload-audio.ts'

/** homemini hashes a file it was asked about in about 1.5 s; a long show's songs can queue behind each other. */
const PENDING_WAITS_MS = [1_500, 3_000, 5_000, 10_000, 20_000]
const TRIES = 2

export async function fetchSongFromHomemini(opts: {
  id: number
  dest: string
  audioBase: string
  fetchImpl?: FetchLike
  withInit?: (init: RequestInit) => RequestInit
  wait?: (ms: number) => Promise<void>
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const withInit = opts.withInit ?? copyFetchInit
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const ask = async () => oneIdentity(await askAudioIdentity({ baseUrl: hubBaseFromAudioBase(opts.audioBase), ids: [opts.id], fetchImpl, withInit }), opts.id)

  let remote = await ask()
  for (const ms of PENDING_WAITS_MS) {
    if (typeof remote === 'string' || !isPending(remote)) break
    await wait(ms)
    remote = await ask()
  }
  if (remote === 'unreachable') return { ok: false, error: 'homemini isn’t answering' }
  if (remote === 'unsupported') return { ok: false, error: 'homemini can’t say what its copy is' }
  if (remote === null) return { ok: false, error: 'homemini doesn’t have the file' }
  if (isPending(remote)) return { ok: false, error: 'homemini is still checking its copy' }

  const part = `${opts.dest}.part`
  let last = 'the download failed'
  for (let i = 0; i < TRIES; i++) {
    const got = await fetchResumable({ url: rawAudioUrl(opts.audioBase, opts.id), partPath: part, fetchImpl, shouldStop: () => false, withInit })
    if (!got.ok) {
      if (/^homemini 404\b/.test(got.error)) { await discardPart(part); return { ok: false, error: 'homemini doesn’t have the file' } }
      last = got.error
      if (got.noRoom) break
      continue
    }
    const wrong = await notHomeminisFile(part, remote)
    if (wrong) { await discardPart(part); last = wrong; continue }
    await rename(part, opts.dest)
    await discardPart(part)   // the resume note beside it
    return { ok: true }
  }
  await discardPart(part)
  return { ok: false, error: last }
}
