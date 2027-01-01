/**
 * Stereo Width on the music itself (2027-01-01).
 *
 * From August until now this switch did nothing: the old chain sat on Howler's own output, and the
 * music stopped going that way when playback moved to <audio> elements. It now sits after the EQ
 * (eq.ts), where every song from the library passes (the radio and DJ Mode have their own way out).
 *
 * ⚠️ TWIN of the phone's `bandSplitWiden` (MusicEQ.swift). Only the side moves, left minus right:
 * the bass's side comes in, the middle's goes out a little, the air's more. What is added to the left
 * is taken from the right, so the middle (voice, kick, bass) and a mono speaker get the song sample
 * for sample. The song itself goes straight through; this only adds a difference beside it. Never
 * split the song into bands and add them back: that shifts its timing and raised peaks 3 to 5.5 dB.
 *
 * The mid and high settings are the most it does. A song that is already wide is left alone
 * (adaptiveWidth.ts). Off, nothing here is connected.
 *
 * No Howler and no window in here, so a test can run it.
 */
import { adaptiveWidthFor, correlationOf } from './adaptiveWidth.ts'

export interface WidthSettings {
  widthOn: boolean
  /** Below 250 Hz: 0 is mono, 1 as recorded. */
  widthLow: number
  /** 250 Hz to 5 kHz: 1 as recorded, up to 1.15. */
  widthMid: number
  /** Above 5 kHz: 1 as recorded, up to 1.6. */
  widthHigh: number
}

export const WIDTH_DEFAULTS: WidthSettings = { widthOn: false, widthLow: 0, widthMid: 1.15, widthHigh: 1.6 }

const LOW_HZ = 250
const HIGH_HZ = 5000
/** Two of these in a row are a Linkwitz-Riley half. Web Audio reads a low or high pass's Q in dB. */
const BUTTERWORTH_Q_DB = -3.0103
const LOOK_MS = 250
const GLIDE_S = 0.25
const OFF_GLIDE_S = 0.05
/** A full slider can raise a song's loudest point by 2.1 dB (22 of Jake's songs, EQ off). */
const ROOM_DB = 2.5

const within = (v: number, lo: number, hi: number, otherwise: number): number =>
  Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : otherwise

export function clampWidth(w: WidthSettings): WidthSettings {
  return {
    widthOn: !!w.widthOn,
    widthLow: within(w.widthLow, 0, 1, WIDTH_DEFAULTS.widthLow),
    widthMid: within(w.widthMid, 1, 1.15, WIDTH_DEFAULTS.widthMid),
    widthHigh: within(w.widthHigh, 1, 1.6, WIDTH_DEFAULTS.widthHigh),
  }
}

/** dB the song has to come down so width can't push it past the top. */
export function widthRoomDb(w: WidthSettings): number {
  return w.widthOn ? ROOM_DB * (clampWidth(w).widthHigh - 1) / 0.6 : 0
}

export interface StereoWidth {
  set(w: WidthSettings): void
  /** Look at the song and move toward what it needs. Runs by itself four times a second. */
  look(): void
  widths(): { mid: number; high: number }
  dispose(): void
}

/** `from` already plays into `to`. Width adds its difference beside it. */
export function buildStereoWidth(ctx: AudioContext, from: AudioNode, to: AudioNode): StereoWidth {
  const level = (v: number): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g }
  // Two channels always: a one-channel song has no side, and must not look like a left-only one.
  const input = level(1)
  input.channelCount = 2
  input.channelCountMode = 'explicit'

  const ears = ctx.createChannelSplitter(2)
  const side = level(1), halfLeft = level(0.5), halfRight = level(-0.5)
  input.connect(ears)
  ears.connect(halfLeft, 0); ears.connect(halfRight, 1)
  halfLeft.connect(side); halfRight.connect(side)

  /** The phone's one-pole low pass. */
  const under = (hz: number): IIRFilterNode => {
    const t = Math.tan(Math.PI * hz / ctx.sampleRate)
    return ctx.createIIRFilter([t, t], [1 + t, t - 1])
  }
  const bass = under(LOW_HZ), belowAir = under(HIGH_HZ), minus = level(-1)
  const all = level(0), low = level(0), air = level(0)
  side.connect(all)
  side.connect(bass); bass.connect(low)
  side.connect(air); side.connect(belowAir); belowAir.connect(minus); minus.connect(air)

  const change = level(1), opposite = level(-1), both = ctx.createChannelMerger(2)
  for (const part of [all, low, air]) part.connect(change)
  change.connect(both, 0, 0)
  change.connect(opposite); opposite.connect(both, 0, 1)

  // What the song is like in each band, before anything is done to it. Only ever looked at.
  const ear = (...band: Array<[type: BiquadFilterType, hz: number]>): (() => number | null) => {
    let tail: AudioNode = input
    for (const [type, hz] of band) {
      for (let i = 0; i < 2; i++) {
        const f = ctx.createBiquadFilter()
        f.type = type; f.frequency.value = hz; f.Q.value = BUTTERWORTH_Q_DB
        tail.connect(f); tail = f
      }
    }
    const two = ctx.createChannelSplitter(2)
    tail.connect(two)
    const probes = [0, 1].map(c => { const a = ctx.createAnalyser(); a.fftSize = 8192; two.connect(a, c); return a })
    const heard = probes.map(a => new Float32Array(a.fftSize))
    return () => { probes.forEach((a, c) => a.getFloatTimeDomainData(heard[c])); return correlationOf(heard[0], heard[1]) }
  }
  const midEar = ear(['highpass', LOW_HZ], ['lowpass', HIGH_HZ]), highEar = ear(['highpass', HIGH_HZ])

  let want = WIDTH_DEFAULTS
  let now = { mid: 1, high: 1 }
  let connected = false
  let timer: ReturnType<typeof setInterval> | null = null
  let leaving: ReturnType<typeof setTimeout> | null = null

  const move = (param: AudioParam, to: number, over: number): void => {
    param.cancelScheduledValues(ctx.currentTime)
    param.setTargetAtTime(to, ctx.currentTime, over)
  }
  const apply = (lowW: number, midW: number, highW: number, over: number): void => {
    move(all.gain, midW - 1, over); move(low.gain, lowW - midW, over); move(air.gain, highW - midW, over)
  }
  const unplug = (): void => {
    if (leaving) { clearTimeout(leaving); leaving = null }
    if (!connected) return
    connected = false
    try { from.disconnect(input) } catch { /* the chain was taken down first */ }
    try { both.disconnect(to) } catch { /* same */ }
  }
  const look = (): void => {
    if (!want.widthOn) return
    const mid = midEar(), high = highEar()
    // Silence says nothing about the song: keep what it had.
    now = {
      mid: mid === null ? Math.min(now.mid, want.widthMid) : adaptiveWidthFor(want.widthMid, mid),
      high: high === null ? Math.min(now.high, want.widthHigh) : adaptiveWidthFor(want.widthHigh, high),
    }
    apply(want.widthLow, now.mid, now.high, GLIDE_S)
  }

  return {
    set(w) {
      want = clampWidth(w)
      if (want.widthOn) {
        if (leaving) { clearTimeout(leaving); leaving = null }
        if (!connected) { from.connect(input); both.connect(to); connected = true }
        timer ??= setInterval(look, LOOK_MS)
        look()
        return
      }
      if (timer) { clearInterval(timer); timer = null }
      now = { mid: 1, high: 1 }
      if (!connected) return
      apply(1, 1, 1, OFF_GLIDE_S)
      leaving ??= setTimeout(unplug, OFF_GLIDE_S * 12_000)
    },
    look,
    widths: () => ({ ...now }),
    dispose() { if (timer) clearInterval(timer); timer = null; unplug() },
  }
}
