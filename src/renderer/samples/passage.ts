import { libraryAudioUrl } from '../../common/library-audio-url'
import { withFileVersion } from '../audio/audioUrlVersion'
import type { Track } from '../types'
import type { Original } from './discovery'
import type { makePair, Passage, Pcm } from './pairAudio'
import { previewSources, sampleStep, SampleProblem } from './previewSource'
import { listeningCue } from './score'

export interface MatchedPassage {
  match: Passage
  pair: ReturnType<typeof makePair>
  hasEdit: boolean
  preview: boolean
  guided?: boolean
}
// A store clip is playable on its own. It has no pair or album offset.
export interface StorePreview { storePreview: Blob; peaks: number[]; duration: number }

function previewTrace(audio: Pcm) {
  const count = 240
  const samples = audio[0].length
  const peaks = new Array<number>(count).fill(0)
  for (const channel of audio) {
    for (let i = 0; i < samples; i += 8) {
      const bin = Math.floor(count * i / samples)
      peaks[bin] = Math.max(peaks[bin], Math.abs(channel[i]))
    }
  }
  const max = Math.max(...peaks) || 1
  return { peaks: peaks.map(n => n / max), duration: samples / rate }
}
const limit = 128 * 1024 * 1024
const rate = 44100

async function libraryBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw new Error('Audio unavailable')
  }
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if ((length += value.byteLength) > limit) { await reader.cancel(); throw new Error('Recording too large') }
    parts.push(value)
  }
  signal.throwIfAborted()
  return new Blob(parts).arrayBuffer()
}

async function decode(bytes: ArrayBuffer, preview: boolean, signal: AbortSignal): Promise<Pcm> {
  const decoded = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes)
  signal.throwIfAborted()
  if (decoded.duration > (preview ? 100 : 600)) throw new Error('Recording too long')
  // Transfer copies, never Web Audio's own buffers.
  return Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, i) => decoded.getChannelData(i).slice())
}

async function readTrack(track: Track, root: string, label: string, signal: AbortSignal) {
  const url = libraryAudioUrl(root, track.path)
  if (!url || track.audioMissing) throw new SampleProblem('No audio file for ' + label + '.')
  if (track.duration > 600000 || track.fileSize > limit) {
    throw new SampleProblem('The limit is 10 minutes and 128 MB per recording. Try Play instead.')
  }
  try {
    const bytes = await sampleStep(signal, 25000, 'Still waiting for ' + label + '. Try Play, then retry.',
      s => libraryBytes(withFileVersion(url, track.path), s))
    return await sampleStep(signal, 8000, 'Decoding ' + label + ' took too long.', s => decode(bytes, false, s))
  } catch (err) {
    signal.throwIfAborted()
    if (err instanceof SampleProblem) throw err
    throw new SampleProblem('Couldn’t read ' + label + ' from your library. Check that Play works for it.')
  }
}

/** The worker acknowledges startup before we read either recording. A broken
 * bundle, a slow track and an actual negative match are different results. */
async function connect(signal: AbortSignal) {
  let worker: Worker | undefined
  try {
    const w = worker = new Worker(new URL('./passage.worker.ts', import.meta.url), { type: 'module' })
    await sampleStep(signal, 4000, 'The sample player didn’t start. Try again.', () => new Promise<void>((ok, fail) => {
      w.onmessage = e => e.data === 'ready' ? ok() : fail()
      w.onerror = w.onmessageerror = () => fail()
    }))
    return w
  } catch {
    worker?.terminate()
    signal.throwIfAborted()
    throw new SampleProblem('Couldn’t start the sample player. Reopen JakeTunes and retry.')
  }
}

/** A preview's zero is the start of the excerpt, never the album time. */
export async function locatePassage(song: Track, source: Original, signal: AbortSignal,
  progress: (s: string) => void): Promise<MatchedPassage | StorePreview | null> {
  const local = source.owned[0]
  const worker = await connect(signal)
  const task = new AbortController()
  const stop = () => task.abort(signal.reason)
  signal.addEventListener('abort', stop)
  try {
    signal.throwIfAborted()
    const root = await sampleStep(task.signal, 3000, 'The music library didn’t answer. Retry when it’s available.',
      () => window.electronAPI.getMusicLibraryPath())
    let input: Pcm | undefined
    let compared = false
    const compare = async (original: Pcm) => {
      if (!compared) {
        progress('Reading your song…')
        input = await readTrack(song, root, 'your song', task.signal)
      }
      task.signal.throwIfAborted()
      progress('Finding the same sound in both recordings…')
      const result = await sampleStep(task.signal, 14000, 'Matching took too long. Try a shorter version.',
        () => new Promise<MatchedPassage | null>((resolve, reject) => {
          worker.onmessage = e => resolve(e.data ? { ...e.data, preview: !local } : null)
          worker.onerror = worker.onmessageerror = () => reject(new SampleProblem('Audio comparison stopped. Try again.'))
          const buffers = [...(input ?? []), ...original].map(c => c.buffer as ArrayBuffer)
          worker.postMessage({ song: input, source: original, cue: local ? listeningCue(song, source) : undefined }, buffers)
          input = undefined
        }))
      compared = true
      return result
    }

    if (local) {
      progress('Reading the original…')
      const audio = await readTrack(local, root, 'the original', task.signal)
      return await compare(audio)
    }
    progress('Looking for the original preview…')
    let best: MatchedPassage | null = null
    let store: StorePreview | undefined
    for await (const clip of previewSources(source.artist, source.title, task.signal)) {
      progress('Opening the preview…')
      let audio: Pcm
      try {
        audio = await sampleStep(task.signal, 4000, 'The preview couldn’t be decoded.',
          s => decode(clip.slice().buffer as ArrayBuffer, true, s))
      } catch { task.signal.throwIfAborted(); continue }
      // Keep just the first playable clip on this page. The signed link may
      // expire while matching. Never fetch it again or send it to Add.
      if (!store) {
        const type = clip[4] === 0x66 && clip[5] === 0x74 ? 'audio/mp4' :
          clip[0] === 0x52 && clip[1] === 0x49 ? 'audio/wav' : 'audio/mpeg'
        store = { ...previewTrace(audio), storePreview: new Blob([clip.slice().buffer as ArrayBuffer], { type }) }
      }
      const match = await compare(audio)
      if (match && (!best || match.match.seconds > best.match.seconds)) best = match
      if (best && best.match.seconds >= 2) return best
      progress('Checking for another preview…')
    }
    if (!store) throw new SampleProblem('No playable preview for this recording. Try Find on Qobuz.')
    return best ?? store
  } finally {
    signal.removeEventListener('abort', stop)
    task.abort()
    worker.terminate()
  }
}
