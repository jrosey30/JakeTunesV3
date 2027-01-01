/**
 * How far to turn a song down so the EQ's own boost has somewhere to go (2027-01-01).
 *
 * Measured on 22 of Jake's songs through his own curve at full volume: 12 went past the top, by up
 * to 1.6 dB, the worst 2,500 samples a minute squared off. The boost of a curve is known, so the
 * preamp gives that much back, plus what a loud master already sits above its own samples. A preamp
 * turned down counts toward it; one turned UP is asking for louder, and gets it. One
 * level for the whole song, no compressor and no limiter: nothing else may touch the music
 * (audio-signal-path.test.ts). The phone does the same (MusicEQ.swift, EQHeadroom).
 *
 * Pure, no imports, so a test can run it.
 */

/** Loud masters decode, and resample, to about this far past their own samples. */
export const MASTER_OVER_DB = 1.5

/** The loudest point of the curve in dB: peaking filters in a row, as Web Audio computes them. */
export function curvePeakDb(frequencies: readonly number[], gainsDb: readonly number[], q = 1, sampleRate = 48_000): number {
  const sections = frequencies.map((f, i) => {
    const A = 10 ** ((gainsDb[i] || 0) / 40)
    const w = (2 * Math.PI * f) / sampleRate
    const alpha = Math.sin(w) / (2 * q)
    return { A, alpha, cos: Math.cos(w) }
  })
  let peak = 0
  for (let f = 20; f <= 20_000; f *= 1.01) {
    const w = (2 * Math.PI * f) / sampleRate
    const c = Math.cos(w), s = Math.sin(w)
    let db = 0
    for (const { A, alpha, cos } of sections) {
      if (A === 1) continue
      // |H| of (1 ± αA^±1) biquads, both sides multiplied by e^{jw}: real and imaginary fall apart.
      const re = 2 * (c - cos)
      const num = re * re + (2 * alpha * A * s) ** 2
      const den = re * re + (2 * (alpha / A) * s) ** 2
      if (den > 0) db += 10 * Math.log10(num / den)
    }
    if (db > peak) peak = db
  }
  return peak
}

/** dB to take off in the preamp, for the EQ and for Stereo Width (`widthDb`, stereoWidth.ts). Both
 *  need the space above the curve's own peak, so they share it. 0 with both off: off means off. */
export function eqRoomDb(eq: { enabled: boolean; preamp: number; bands: readonly number[] }, frequencies: readonly number[], widthDb = 0): number {
  if (!eq.enabled) return widthDb
  const peak = curvePeakDb(frequencies, eq.bands)
  return Math.max(0, peak + Math.max(widthDb, Math.min(MASTER_OVER_DB, peak)) + Math.min(0, eq.preamp))
}
