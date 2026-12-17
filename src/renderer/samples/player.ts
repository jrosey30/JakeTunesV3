import { libraryAudioUrl } from '../../common/library-audio-url'
import { withFileVersion } from '../audio/audioUrlVersion'
import { cueProblem, score, type Chapter, type RecordCue, type Study } from './score'
import type { RenderRequest, Sound } from './render'

const rate = 44100
const maxBytes = 128 * 1024 * 1024
export interface Lesson {
  chapters: Chapter[]
  sounds: Sound[][]
  issues: string[]
}

// Same versioned protocol as the player, including ALAC and homemini.
// Decode sequentially. Retain only the chosen seconds, never a full record.
async function readCue(cue: RecordCue, root: string, decoder: OfflineAudioContext, signal: AbortSignal) {
  const t = cue.track!
  const url = libraryAudioUrl(root, t.path)
  if (!url || t.audioMissing) throw new Error('No audio file')
  if (t.duration > 20 * 60_000 || t.fileSize > maxBytes) throw new Error('Choose a shorter recording')
  const response = await fetch(withFileVersion(url, t.path), { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) })
  if (!response.ok) throw new Error('Audio unavailable')
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('Choose a shorter recording')
  }
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  if (bytes.byteLength > maxBytes) throw new Error('Choose a shorter recording')
  const buffer = await decoder.decodeAudioData(bytes)
  signal.throwIfAborted()
  const problem = cueProblem(cue, buffer.duration)
  if (problem) throw new Error(problem)
  const start = Math.round(rate * cue.start)
  return Array.from({ length: Math.min(buffer.numberOfChannels, 2) }, (_, ch) =>
    buffer.getChannelData(ch).slice(start, start + Math.round(rate * cue.seconds)))
}

function bounce(request: RenderRequest, signal: AbortSignal): Promise<Sound[][]> {
  const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Sound[][]>((resolve, reject) => {
    signal.onabort = () => reject(signal.reason)
    worker.onmessage = (event: MessageEvent<Sound[][]>) => resolve(event.data)
    worker.onerror = () => reject(new Error('Could not build the mix.'))
    worker.onmessageerror = () => reject(new Error('Could not read the mix.'))
    const buffers = Object.values(request.clips).flatMap(clip => clip!.map(channel => channel.buffer as ArrayBuffer))
    worker.postMessage(request, buffers)
  }).finally(() => { signal.onabort = null; worker.terminate() })
}

export async function loadLesson(study: Study, signal: AbortSignal, report: (label: string) => void): Promise<Lesson> {
  const root = await window.electronAPI.getMusicLibraryPath()
  signal.throwIfAborted()
  const decoder = new OfflineAudioContext(2, 1, rate)
  const clips: RenderRequest['clips'] = {}
  const issues: string[] = []
  const ready = new Set<number>()
  for (const [i, cue] of study.records.entries()) {
    if (!cue.track) {
      if (study.power) issues.push(cue.title + ' needs a library match')
      continue
    }
    report('Reading ' + cue.track.title + '…')
    try {
      clips[i] = await readCue(cue, root, decoder, signal)
      ready.add(i)
    } catch (err) {
      signal.throwIfAborted()
      const message = err instanceof Error && !(err instanceof DOMException) ? err.message : 'Could not read audio'
      issues.push(cue.track.title + ' · ' + message)
    }
  }
  const chapters = score(study, ready)
  report('Building the waveforms…')
  const sounds = chapters.length ? await bounce({ sampleRate: rate, chapters, clips }, signal) : []
  return { chapters, sounds, issues }
}

export interface Position { index: number; time: number }

// Use the hardware clock for both sound and playhead. Schedule the whole
// remaining sequence at once so a sleeping tab cannot delay a transition.
export class SamplePlayer {
  private ctx = new AudioContext({ sampleRate: rate })
  private master = this.ctx.createGain()
  private buffers: AudioBuffer[][]
  private nodes: { source: AudioBufferSourceNode; gain: GainNode; chapter: number; row: number }[] = []
  private start = 0
  private first = 0
  private looping = false
  private lesson: Lesson

  constructor(lesson: Lesson) {
    this.lesson = lesson
    this.master.connect(this.ctx.destination)
    this.buffers = lesson.sounds.map(rows => rows.map(({ channels }) => {
      const buffer = this.ctx.createBuffer(channels.length, channels[0].length, rate)
      channels.forEach((c, n) => buffer.getChannelData(n).set(c))
      return buffer
    }))
  }

  volume(value: number) { this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.008) }

  play({ index, time }: Position, loop: boolean) {
    this.stop()
    this.first = index
    this.looping = loop
    this.start = this.ctx.currentTime + 0.012 - time
    let when = this.start
    for (let i = index; i < this.buffers.length; i++) {
      this.buffers[i].forEach((buffer, row) => {
        const source = this.ctx.createBufferSource()
        const gain = this.ctx.createGain()
        source.buffer = buffer
        source.loop = loop
        source.connect(gain).connect(this.master)
        source.start(when + (i === index ? time : 0), i === index ? time : 0)
        this.nodes.push({ source, gain, chapter: i, row })
      })
      if (loop) break
      when += this.lesson.chapters[i].duration
    }
    return this.ctx.resume()
  }

  mix(index: number, muted: number[], solo: number | null) {
    for (const n of this.nodes) {
      const on = n.chapter !== index || (solo === null ? !muted.includes(n.row) : solo === n.row)
      n.gain.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.004)
    }
  }

  position(): Position | null {
    let time = Math.max(0, this.ctx.currentTime - this.start)
    for (let index = this.first; index < this.buffers.length; index++) {
      const length = this.lesson.chapters[index].duration
      if (this.looping) return { index, time: time % this.buffers[index][0].duration }
      if (time < length) return { index, time }
      time -= length
    }
    return null
  }

  stop() {
    for (const { source, gain } of this.nodes) {
      gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.002)
      source.stop(this.ctx.currentTime + 0.01)
    }
    this.nodes = []
  }

  close() {
    this.stop()
    void this.ctx.close()
  }
}
