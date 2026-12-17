/** Fit a short phrase to the grid without repitching it. WSOLA copies grains
 * at the original sample rate. Both channels use the same splice points. */
export function fitPhrase(channels: Float32Array[], sampleRate: number, targetFrames: number): Float32Array[] {
  const length = channels[0]?.length ?? 0
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isSafeInteger(targetFrames) ||
      targetFrames < 0 || channels.some(c => c.length !== length)) throw new RangeError('Invalid phrase dimensions')

  const out = channels.map(() => new Float32Array(targetFrames))
  const overlap = Math.round(sampleRate * 0.012)
  const hop = Math.round(sampleRate * 0.032)
  if (overlap < 2 || length === targetFrames || Math.min(length, targetFrames) < hop + overlap) {
    channels.forEach((c, i) => out[i].set(c.subarray(0, targetFrames)))
    return out
  }

  const span = targetFrames - overlap
  const steps = Math.ceil(span / hop)
  const radius = Math.round(sampleRate * 0.010)
  for (let step = 0; step < steps; step++) {
    const at = Math.round(step * span / steps)
    const size = Math.round((step + 1) * span / steps) - at + overlap
    const ideal = Math.round(at * (length - overlap) / span)
    let start = step === 0 ? 0 : length - size // Anchor the attack and tail.
    if (step > 0 && step < steps - 1) {
      // Coarse search followed by sample-accurate refinement. Prefer the
      // intended timing when multiple offsets have similar waveforms.
      let best = -Infinity
      const score = (pos: number) => {
        let dot = 0, power = 0
        for (let ch = 0; ch < channels.length; ch++) {
          const a = out[ch], b = channels[ch]
          for (let i = 0; i < overlap; i += 4) {
            const x = a[at + i], y = b[pos + i]
            dot += x * y
            power += x * x + y * y
          }
        }
        const similarity = 2 * dot / (power + 1e-12) - 0.02 * Math.abs(pos - ideal) / radius
        if (similarity > best) { best = similarity; start = pos }
      }
      const lo = Math.max(0, ideal - radius), hi = Math.min(length - size, ideal + radius)
      for (let pos = lo; pos <= hi; pos += 4) score(pos)
      const coarse = start
      for (let pos = Math.max(lo, coarse - 3); pos <= Math.min(hi, coarse + 3); pos++) score(pos)
    }
    for (let ch = 0; ch < channels.length; ch++) {
      const src = channels[ch], dst = out[ch]
      const fade = step ? overlap : 0
      for (let i = 0; i < fade; i++) {
        const t = i / (fade - 1)
        dst[at + i] = dst[at + i] * (1 - t) + src[start + i] * t
      }
      dst.set(src.subarray(start + fade, start + size), at + fade)
    }
  }
  return out
}
