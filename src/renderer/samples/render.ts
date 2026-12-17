import type { Chapter, Lane } from './score.ts'
import { fitPhrase } from './stretch.ts'

export interface RenderRequest {
  sampleRate: number
  chapters: Chapter[]
  /** Cropped at the selected cue, in the output sample rate. */
  clips: Partial<Record<number, Float32Array[]>>
}
export interface Sound { channels: Float32Array[]; peaks: number[] }

// Change speed like a turntable. A small windowed-sinc filter keeps high
// frequencies from folding back into the music when a cut speeds up.
export function varispeed(input: Float32Array[], frames: number): Float32Array[] {
  const speed = input[0].length / frames
  if (speed === 1) return input
  const cutoff = Math.min(1, 1 / speed)
  const kernels = Array.from({ length: 64 }, (_, phase) => {
    const weights = new Float32Array(16)
    let sum = 0
    for (let k = 0; k < weights.length; k++) {
      const x = Math.PI * (k - 7 - phase / 64)
      const sinc = x === 0 ? cutoff : Math.sin(cutoff * x) / x
      weights[k] = sinc * (0.5 + 0.5 * Math.cos(x / 8))
      sum += weights[k]
    }
    return weights.map(w => w / sum)
  })
  return input.map(src => {
    const dst = new Float32Array(frames)
    for (let i = 0; i < frames; i++) {
      const at = i * speed, base = Math.floor(at)
      const weights = kernels[Math.floor((at - base) * 64)]
      let sample = 0
      for (let k = 0; k < weights.length; k++) {
        const j = base - 7 + k
        if (j >= 0 && j < src.length) sample += src[j] * weights[k]
      }
      dst[i] = sample
    }
    return dst
  })
}

// Synthesized additions only. A dropping kick tail and an overdriven
// root/fifth/octave chord are re-triggered on the score's grid.
function synth(source: 'sub' | 'chords', frames: number, rate: number): Float32Array {
  const out = new Float32Array(frames)
  const tau = 2 * Math.PI
  for (let i = 0; i < frames; i++) {
    const t = i / rate
    if (source === 'sub') {
      const cycles = 49 * t + 72 * 0.024 * (1 - Math.exp(-t / 0.024))
      out[i] = Math.sin(tau * cycles) * Math.exp(-4 * t)
    } else {
      const phase = tau * 130.81 * t
      const guitar = Math.sin(phase) + 0.75 * Math.sin(1.4983 * phase) + 0.4 * Math.sin(2 * phase)
      out[i] = Math.tanh(2.5 * guitar) * Math.exp(-2 * t)
    }
  }
  return out
}

function renderLane({ sampleRate: rate, clips }: RenderRequest, lane: Lane, frames: number): Sound {
  const { source, cuts, gain } = lane
  const channels = [new Float32Array(frames), new Float32Array(frames)]
  for (const cut of cuts) {
    // Round absolute boundaries so adjacent cuts share the same frame.
    const at = Math.round(cut.at * rate)
    const count = Math.round((cut.at + cut.duration) * rate) - at
    if (at < 0 || count <= 0 || at + count > frames) throw new RangeError('Cut outside the chapter')
    let audio: Float32Array[]
    if (typeof source === 'number') {
      const clip = clips[source]
      if (!clip?.length) throw new Error('Missing sample audio')
      const start = Math.round(cut.from * rate), end = Math.round((cut.from + cut.length) * rate)
      if (start < 0 || end <= start || clip.some(c => end > c.length + 1)) throw new RangeError('Cut outside the source')
      const raw = clip.map(c => c.subarray(start, end))
      audio = cut.preservePitch ? fitPhrase(raw, rate, count) : varispeed(raw, count)
    } else {
      audio = [synth(source, count, rate)]
    }
    const fade = Math.max(1, Math.round(rate * (source === 2 ? 0.001 : 0.004)))
    for (let ch = 0; ch < channels.length; ch++) {
      const src = audio[ch] ?? audio[0], dst = channels[ch]
      for (let i = 0; i < count; i++) dst[at + i] += src[i] * gain * Math.min(1, i / fade, (count - i - 1) / fade)
    }
  }

  // Only the drawing is normalized. The mix retains the relative levels.
  const peaks = Array<number>(400).fill(0)
  for (let i = 0; i < frames; i++) {
    const bucket = Math.floor(i * peaks.length / frames)
    peaks[bucket] = Math.max(peaks[bucket], Math.abs(channels[0][i]), Math.abs(channels[1][i]))
  }
  const max = Math.max(...peaks) || 1
  return { channels, peaks: peaks.map(p => p / max) }
}

// At every frame, the loudest possible combination is either all positive
// lanes or all negative ones. Leave headroom even when a cancelling lane
// gets muted. One trim for the chapter keeps the mix and stereo balance.
function leaveHeadroom(sounds: Sound[], frames: number): void {
  let peak = 0
  for (let ch = 0; ch < 2; ch++) {
    const rows = sounds.map(s => s.channels[ch])
    for (let i = 0; i < frames; i++) {
      let positive = 0, negative = 0
      for (const row of rows) {
        const x = row[i]
        if (x > 0) positive += x
        else negative -= x
      }
      peak = Math.max(peak, positive, negative)
    }
  }
  if (peak > 0.98) {
    const trim = 0.98 / peak
    for (const sound of sounds) for (const row of sound.channels) {
      for (let i = 0; i < frames; i++) row[i] *= trim
    }
  }
}

export function renderStudy(request: RenderRequest): Sound[][] {
  return request.chapters.map(chapter => {
    const frames = Math.round(chapter.duration * request.sampleRate)
    const sounds = chapter.lanes.map(lane => renderLane(request, lane, frames))
    leaveHeadroom(sounds, frames)
    return sounds
  })
}
