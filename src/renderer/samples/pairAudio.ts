import { varispeed } from './render.ts'

/** Positions in the two decoded tracks, or in the preview if that was matched. */
export interface Passage {
  songStart: number
  sourceStart: number
  seconds: number
  /** How many seconds of the original occupy one second of the song. */
  speed: number
}
export type Pcm = Float32Array[]

const rate = 44_100
const bytesPerFrame = 4 // two little-endian signed 16-bit channels
const gapFrames = Math.round(rate * 0.2)

function wav(...parts: Blob[]): Blob {
  const size = parts.reduce((total, part) => total + part.size, 0)
  const header = new ArrayBuffer(44)
  const h = new DataView(header)
  const label = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) h.setUint8(offset + i, text.charCodeAt(i))
  }
  label(0, 'RIFF')
  h.setUint32(4, 36 + size, true)
  label(8, 'WAVEfmt ')
  h.setUint32(16, 16, true)
  h.setUint16(20, 1, true) // PCM
  h.setUint16(22, 2, true)
  h.setUint32(24, rate, true)
  h.setUint32(28, rate * bytesPerFrame, true)
  h.setUint16(32, bytesPerFrame, true)
  h.setUint16(34, 16, true)
  label(36, 'data')
  h.setUint32(40, size, true)
  return new Blob([header, ...parts], { type: 'audio/wav' })
}

function excerpt(pcm: Pcm, start: number, seconds: number) {
  const first = Math.round(start * rate)
  const end = Math.round((start + seconds) * rate)
  const count = end - first
  if (!Number.isFinite(count) || start < 0 || count < 3 || pcm.length < 1 || pcm.length > 2 ||
    pcm.some(channel => end > channel.length)) throw new RangeError('Passage outside the recording')

  return pcm.map(channel => channel.subarray(first, end))
}

function encodeClip([left, right = left]: Pcm) {
  const count = left.length
  const peaks = new Array<number>(320).fill(0)
  const view = new DataView(new ArrayBuffer(count * bytesPerFrame))
  const ramp = Math.min(Math.round(rate * 0.003), Math.floor((count - 1) / 2))
  const encode = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 32768)))
  for (let i = 0; i < count; i++) {
    const gain = Math.min(1, i / ramp, (count - 1 - i) / ramp)
    const l = encode(left[i] * gain)
    const r = encode(right[i] * gain)
    view.setInt16(i * bytesPerFrame, l, true)
    view.setInt16(i * bytesPerFrame + 2, r, true)
    const bin = Math.floor(i * peaks.length / count)
    peaks[bin] = Math.max(peaks[bin], Math.abs(l), Math.abs(r))
  }
  const peak = Math.max(...peaks) || 1
  return { audio: new Blob([view.buffer]), peaks: peaks.map(p => p / peak) }
}

/** Preserve both masters in the A/B. For a speed change the walkthrough
 * plays a turntable-style edit between them. One audio stream keeps the
 * transitions and gaps on the sample clock even with a busy interface. */
export function makePair(song: Pcm, source: Pcm, match: Passage) {
  const original = excerpt(source, match.sourceStart, match.seconds * match.speed)
  const sampled = excerpt(song, match.songStart, match.seconds)
  const a = encodeClip(original)
  const b = encodeClip(sampled)
  const silence = new Blob([new ArrayBuffer(gapFrames * bytesPerFrame)])
  const both = wav(a.audio, silence, b.audio)
  const changed = Math.abs(match.speed - 1) >= 0.015 - Number.EPSILON
  const edit = original[0].length === sampled[0].length ? a : encodeClip(varispeed(original, sampled[0].length))
  const sourceWav = wav(a.audio)
  return {
    song: wav(b.audio), source: sourceWav, both,
    fitted: edit === a ? sourceWav : wav(edit.audio),
    show: changed ? wav(a.audio, silence, edit.audio, silence, b.audio) : both,
    songPeaks: b.peaks, sourcePeaks: a.peaks, fittedPeaks: edit.peaks, gap: gapFrames / rate,
  }
}
