/**
 * What left and right are doing in the sound that leaves the app: the number in Preferences, and a
 * line in the log when one side goes missing. Only ever listens; nothing plays through it.
 */
import { correlationOf } from './adaptiveWidth.ts'

export interface StereoMeter {
  /** +1 mono, 0 unrelated, -1 opposite. Silence reads as 1. */
  correlation(): number
  dispose(): void
}

const WATCH_MS = 2000

export function buildStereoMeter(ctx: AudioContext, tap: AudioNode): StereoMeter {
  const input = ctx.createGain()
  input.channelCount = 2
  input.channelCountMode = 'explicit'   // a one-channel song is both sides, not the left one
  const ears = ctx.createChannelSplitter(2)
  tap.connect(input); input.connect(ears)
  const probes = [0, 1].map(c => { const a = ctx.createAnalyser(); a.fftSize = 2048; ears.connect(a, c); return a })
  const heard = probes.map(a => new Float32Array(a.fftSize))
  const listen = (): void => { probes.forEach((a, c) => a.getFloatTimeDomainData(heard[c])) }

  // Jake, 2026-08-30: "sometimes it only plays one side of the stereo audio". A side 20 dB under the
  // other for three looks in a row is one line, at most once a minute.
  let lopsided = 0, told = 0
  const timer = setInterval(() => {
    listen()
    const [l, r] = heard.map(x => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length))
    if (Math.max(l, r) < 0.005) { lopsided = 0; return }
    lopsided = Math.min(l, r) < Math.max(l, r) * 0.1 ? lopsided + 1 : 0
    if (lopsided < 3 || Date.now() - told < 60_000) return
    told = Date.now()
    console.warn('[dx.stereo.one-sided]', { rmsL: l.toFixed(4), rmsR: r.toFixed(4), ctxState: ctx.state, destChannels: ctx.destination.maxChannelCount })
  }, WATCH_MS)

  return {
    correlation() { listen(); return correlationOf(heard[0], heard[1]) ?? 1 },
    dispose() { clearInterval(timer); try { tap.disconnect(input) } catch { /* the chain went first */ } },
  }
}
