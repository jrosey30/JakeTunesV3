import { libraryAudioUrl } from '../../common/library-audio-url'
import { withFileVersion } from '../audio/audioUrlVersion'
import type { Track } from '../types'
import type { Original } from './discovery'
import type { makePair, Passage, Pcm } from './pairAudio'

export interface MatchedPassage {
  match: Passage
  pair: ReturnType<typeof makePair>
  hasEdit: boolean
  preview: boolean
}
const limit = 128 * 1024 * 1024
const rate = 44100

async function read(url: string, preview: boolean, signal: AbortSignal): Promise<Pcm> {
  const max = preview ? 10 * 1024 * 1024 : limit
  const response = await fetch(url, { signal, credentials: 'omit' })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    throw new Error('Audio unavailable')
  }
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if ((length += value.byteLength) > max) { await reader.cancel(); throw new Error('Recording too large') }
    parts.push(value)
  }
  signal.throwIfAborted()
  const bytes = await new Blob(parts).arrayBuffer()
  parts.length = 0
  const decoded = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes)
  signal.throwIfAborted()
  if (decoded.duration > (preview ? 100 : 600)) throw new Error('Recording too long')
  // Web Audio's buffers belong to the decoder. Only transfer our own copies.
  return Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, i) => decoded.getChannelData(i).slice())
}

/** Analyze the selected pair only, on demand. A store clip's zero is the
 * start of that clip, never presented as the time on the original album. */
export async function locatePassage(song: Track, source: Original, previewUrl: string | undefined,
  signal: AbortSignal, progress: (s: string) => void): Promise<MatchedPassage | null> {
  const local = source.owned[0]
  const root = await window.electronAPI.getMusicLibraryPath()
  signal.throwIfAborted()
  const readLocal = (t: Track) => {
    const path = libraryAudioUrl(root, t.path)
    if (!path || t.audioMissing || t.duration > 600000 || t.fileSize > limit) throw new Error('Audio unavailable')
    return read(withFileVersion(path, t.path), false, signal)
  }
  const worker = new Worker(new URL('./passage.worker.ts', import.meta.url), { type: 'module' })
  let input: Pcm | undefined
  let rejectWork: ((reason: unknown) => void) | undefined
  let fault = false
  worker.onerror = worker.onmessageerror = () => { fault = true; rejectWork?.(new Error('Audio analysis unavailable')) }
  const stop = () => { worker.terminate(); rejectWork?.(signal.reason) }
  signal.addEventListener('abort', stop)
  let compared = false
  try {
    const compare = async (original: Pcm) => {
      signal.throwIfAborted()
      if (!compared) {
        progress('Reading your song…')
        input = await readLocal(song)
      }
      signal.throwIfAborted()
      if (fault) throw new Error('Audio analysis unavailable')
      progress('Finding the same sound in both recordings…')
      const result = await new Promise<MatchedPassage | null>((resolve, reject) => {
        rejectWork = reject
        worker.onmessage = e => resolve(e.data ? { ...e.data, preview: !local } : null)
        const buffers = [...(input ?? []), ...original].map(c => c.buffer as ArrayBuffer)
        worker.postMessage({ song: input, source: original }, buffers)
        input = undefined
      })
      compared = true
      return result
    }
    progress(local ? 'Reading the original…' : 'Checking the original preview…')
    if (local) return await compare(await readLocal(local))
    const clip = async (url?: string) => {
      if (!url || !/^(https:|blob:)/i.test(url)) return null
      let audio: Pcm
      try { audio = await read(url, true, signal) } catch { signal.throwIfAborted(); return null }
      return compare(audio)
    }
    const first = await clip(previewUrl)
    if (first) return first
    signal.throwIfAborted()
    progress('Checking for another preview…')
    const alternate = await window.electronAPI.refreshDeezerPreview(source.artist, source.title).catch(() => null)
    signal.throwIfAborted()
    if (alternate?.ok && alternate.previewUrl !== previewUrl) {
      const second = await clip(alternate.previewUrl)
      if (second) return second
    }
    if (!compared) throw new Error('Preview unavailable')
    return null
  } finally {
    signal.removeEventListener('abort', stop)
    worker.terminate()
  }
}
