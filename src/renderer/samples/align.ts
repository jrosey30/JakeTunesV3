/** Compare two mono recordings in a worker. Both offsets are relative to the
 * audio supplied, so an excerpt's offset is in that excerpt, not the full LP.
 * A pitch change here means a turntable-like speed change. A credit alone or
 * similar notes are never sufficient evidence for a cue. */
export interface Passage { songStart: number; sourceStart: number; seconds: number; speed: number }
interface Guess { x: number; y: number; speed: number; votes: number }
interface Line { speed: number; offset: number }
interface Point { x: number; y: number; strength: number }

const size = 1024
const hop = 256
const bins = 48 // log-frequency bins per octave
const shifts = 24 // six semitones either way
const rates = Array.from({ length: 2 * shifts + 1 }, (_, i) => 2 ** ((i - shifts) / bins))
const taps = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(i * 2 * Math.PI / size))
const cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos(i * -2 * Math.PI / size))
const sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin(i * -2 * Math.PI / size))
const reverse = new Uint16Array(size)
for (let i = 1; i < size; i++) reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * size / 2)

// Group spectral peaks into triples. Their log-frequency gaps survive a
// change of playback speed; their absolute frequencies estimate that speed.
function fingerprints(audio: Float32Array): number[][] {
  const re = new Float64Array(size), im = new Float64Array(size)
  const power = new Float64Array(size / 2)
  const groups: number[][] = []
  for (let start = 0; start + size <= audio.length; start += hop) {
    for (let i = 0; i < size; i++) re[reverse[i]] = audio[start + i] * taps[i]
    im.fill(0)
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (2 * half)
      for (let base = 0; base < size; base += 2 * half) {
        for (let i = base, k = 0; i < base + half; i++, k += stride) {
          const j = i + half
          const a = re[j] * cos[k] - im[j] * sin[k], b = re[j] * sin[k] + im[j] * cos[k]
          re[j] = re[i] - a; im[j] = im[i] - b
          re[i] += a; im[i] += b
        }
      }
    }
    for (let k = 11; k <= 441; k++) power[k] = (re[k] ** 2 + im[k] ** 2) * k
    const peaks: number[] = []
    for (let k = 12; k <= 440; k++) {
      if (power[k] < 1e-5 || power[k] <= power[k - 1] || power[k] <= power[k + 1]) continue
      let i = peaks.length
      while (i && power[k] > power[peaks[i - 1]]) i--
      if (i < 8) {
        peaks.splice(i, 0, k)
        if (peaks.length > 8) peaks.pop()
      }
    }
    const pitches = peaks.filter(k => power[k] >= power[peaks[0]] * 0.001).map(k => {
      const delta = (power[k + 1] - power[k - 1]) / (2 * (2 * power[k] - power[k - 1] - power[k + 1]))
      return Math.round(bins * Math.log2((k + delta) / 11.5))
    })
    groups.push(pitches)
  }
  // Low byte: absolute pitch. Two signed nine-bit gaps above it. Use
  // positive gaps for simultaneous peaks, biased gaps for time-separated
  // peaks so a sustained chord cannot masquerade as a changing melody.
  return groups.map((group, t) => {
    const hashes: number[] = []
    const h = group.slice(0, 6).sort((x, y) => x - y)
    for (let i = 0; i < h.length; i++) {
      for (let j = i + 1; j < h.length; j++) {
        if (h[j] - h[i] < 3) continue
        for (let k = j + 1; k < h.length; k++) {
          if (h[k] - h[j] >= 3) hashes.push(((h[k] - h[i]) << 17) | ((h[j] - h[i]) << 8) | h[i])
        }
      }
    }
    // Lag in periods of the first peak, so the same structure can be
    // recognized when playback is faster or slower on the other record.
    for (const f of group.slice(0, 5)) {
      const period = 2 ** (-f / bins)
      const g1 = groups[t + Math.max(1, Math.round(22 * period))]
      const g2 = groups[t + Math.max(2, Math.round(55 * period))]
      if (!g1 || !g2) continue
      for (const p of g1.slice(0, 4)) for (const q of g2.slice(0, 4)) {
        if (Math.abs(p - f) < 3 || Math.abs(q - p) < 3 || Math.abs(q - f) < 3) continue
        hashes.push(((256 + q - f) << 17) | ((256 + p - f) << 8) | f)
      }
    }
    return hashes
  })
}

// Local voting lets one or two bars stand out even when both records are
// several minutes long. Count a frame once so a single chord can't win.
function candidates(song: number[][], source: number[][]): Guess[] {
  const index: number[][] = []
  source.forEach((frame, y) => {
    for (const h of frame) (index[h >> 8] ??= []).push((y << 8) | (h & 255))
  })
  const stride = source.length + 256
  const last = new Int32Array(rates.length * stride).fill(-1)
  const votes = new Uint16Array(last.length)
  const guesses: Guess[] = []
  for (let start = 0; start < song.length; start += 36) {
    const center = Math.min(song.length - 1, start + 40)
    const hits: number[] = []
    for (let x = start; x < Math.min(start + 78, song.length); x++) {
      for (const hash of song[x]) {
        const records = index[hash >> 8]
        if (!records || records.length > 150) continue // too common to be useful
        for (const entry of records) {
          const s = (hash & 255) - (entry & 255) + shifts
          if (s < 0 || s >= rates.length) continue
          const position = (entry >> 8) + (center - x) * rates[s]
          const cell = s * stride + 128 + Math.floor(position)
          for (let k = cell; k <= cell + 1; k++) {
            if (last[k] === x) continue
            last[k] = x
            if (++votes[k] === 5) hits.push(k)
          }
        }
      }
    }
    // Sustained notes also vote for nearby offsets. A narrow peak is
    // better evidence than the same count across a broad neighborhood.
    const prominence = (k: number) => votes[k] - 0.4 * (votes[k - 2] + votes[k + 2])
    hits.sort((a, b) => prominence(b) - prominence(a))
    for (const k of hits.slice(0, 6)) {
      guesses.push({ x: center * hop + size / 2, y: (k % stride - 128) * hop + size / 2,
        speed: rates[Math.floor(k / stride)], votes: prominence(k) })
    }
    votes.fill(0)
    last.fill(-1)
  }
  return guesses.sort((a, b) => b.votes - a.votes).slice(0, 32)
}

function whiten(audio: Float32Array): Float32Array {
  const out = new Float32Array(audio.length)
  for (let i = 2; i < audio.length; i++) out[i] = audio[i] - audio[i - 2]
  return out
}

// Locate short, phase-coherent waveform matches at sample resolution around
// each candidate. All coordinates in this stage are in samples.
function anchors(a: Float32Array, b: Float32Array, guess: Guess): Point[] {
  const points: Point[] = []
  const clip = new Float32Array(128)
  for (let x = guess.x - 24 * hop; x < guess.x + 24 * hop; x += 2 * hop) {
    if (x < 192 || x >= a.length - 192) continue
    const predicted = Math.round(guess.y + (x - guess.x) * guess.speed)
    let aa = 0
    for (let j = 0; j < clip.length; j++) {
      const u = x + (2 * j - 128) / guess.speed, t = Math.floor(u)
      clip[j] = a[t] + (u - t) * (a[t + 1] - a[t])
      aa += clip[j] ** 2
    }
    if (aa < 1e-8) continue
    let strength = 0, y = 0
    for (let v = Math.max(128, predicted - 420); v < Math.min(b.length - 128, predicted + 421); v++) {
      let ab = 0, bb = 0
      for (let j = 0; j < clip.length; j++) {
        const z = b[v + j * 2 - 128]
        ab += clip[j] * z; bb += z * z
      }
      const score = ab / Math.sqrt(aa * bb + 1e-15)
      if (score > strength) { strength = score; y = v }
    }
    if (strength > 0.36) points.push({ x, y, strength })
  }
  return points
}

// Fit a straight line to consistent landmarks, excluding spurious matches.
function estimate(points: Point[], speed: number): Line | null {
  let best: Point[] = []
  for (const p of points) for (const q of points) {
    if (q.x - p.x < hop * 12) continue
    const slope = (q.y - p.y) / (q.x - p.x)
    if (Math.abs(slope - speed) > 0.024) continue
    const close = points.filter(t => Math.abs(t.y - p.y - slope * (t.x - p.x)) < 2.5)
    if (close.length > best.length) best = close
  }
  if (best.length < 4) return null
  const mx = best.reduce((s, p) => s + p.x, 0) / best.length
  const my = best.reduce((s, p) => s + p.y, 0) / best.length
  const slope = best.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / best.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  return { speed: slope, offset: my - slope * mx }
}

// Verify the alignment on new windows across the entire proposed passage.
// Search a few samples to either side to track sub-bin drift, then use the
// longer baseline to get a final speed and intercept.
function verify(a: Float32Array, b: Float32Array, center: number, line: Line, rate: number) {
  const step = Math.round(rate / 50)
  const start = Math.max(0, center - 6 * rate, Math.ceil(-line.offset / line.speed))
  const end = Math.min(a.length, center + 6 * rate, Math.floor((b.length - 1 - line.offset) / line.speed))
  const clip = new Float32Array(step)
  const points: Point[] = []
  for (let x = start; x + step <= end; x += step) {
    const predicted = line.offset + line.speed * x
    const radius = 2 + Math.round(Math.abs(x - center) * 0.0002)
    let power = 0
    for (let i = 0; i < step; i++) {
      const y = predicted + line.speed * i, k = Math.floor(y)
      clip[i] = y - k
      power += a[x + i] ** 2
    }
    if (power < 1e-7) continue
    let strength = 0, y = 0
    for (let lag = -radius; lag <= radius; lag++) {
      if (predicted + lag < 0 || predicted + lag + step * line.speed >= b.length - 1) continue
      let dot = 0, bb = 0
      for (let i = 0; i < step; i++) {
        const k = Math.floor(predicted + line.speed * i) + lag
        const z = b[k] + clip[i] * (b[k + 1] - b[k])
        bb += z * z; dot += a[x + i] * z
      }
      const score = dot / Math.sqrt(power * bb + 1e-14)
      if (score > strength) { strength = score; y = predicted + lag }
    }
    if (strength > 0.38) points.push({ x, y, strength })
  }
  let best: Point[] = []
  for (let i = 0; i < points.length; i++) {
    const first = points[i]
    if (first.x > center + 0.5 * rate) break
    let j = i
    while (j + 1 < points.length && points[j + 1].x - points[j].x <= 11 * step && points[j + 1].x - first.x < 6 * rate - step) j++
    if (points[j].x >= center - 0.5 * rate && j + 1 - i > best.length) best = points.slice(i, j + 1)
  }
  if (!best.length) return null
  const lo = best[0].x, hi = best[best.length - 1].x + step
  if ((hi - lo) / rate < 0.8 || best.length * step < 0.36 * (hi - lo)) return null
  const corrected = estimate(best.filter((_, i) => i % Math.ceil(best.length / 26) === 0), line.speed)
  if (!corrected) return null
  const weight = best.reduce((sum, t) => sum + (Math.abs(t.y - t.x * corrected.speed - corrected.offset) < 3 ? t.strength : 0), 0)
  if (weight < 0.29 * (hi - lo) / step) return null
  const speed = corrected.speed
  // Confirm the same line on 20 ms slices without allowing each to seek.
  // Require many high-correlation slices and trim weak edges at both ends.
  const hits: number[] = []
  const strong: number[] = []
  for (let x = lo; x + step <= hi; x += step) {
    let aa = 0, bb = 0, ab = 0
    for (let i = 0; i < step; i++) {
      const y = (x + i) * speed + corrected.offset, k = Math.floor(y)
      const u = a[x + i], v = b[k] + (y - k) * (b[k + 1] - b[k])
      aa += u * u; bb += v * v; ab += u * v
    }
    const score = ab / Math.sqrt(aa * bb + 1e-14)
    if (score > 0.44) hits.push(x)
    if (score > 0.71) strong.push(x)
  }
  let i = 0, j = hits.length - 1
  while (i + 4 < j && hits[i + 4] - hits[i] > 6 * step) i++
  while (j - 4 > i && hits[j] - hits[j - 4] > 6 * step) j--
  if (j - i < 17 || strong.length < 13 || (hits[j] - hits[i] + step) / rate < 0.79 || hits[j] - hits[i] > step * (j - i) * 2.1) return null
  // A similar drum or chord can correlate for one beat in unrelated
  // recordings. Short cues need sustained evidence inside the trimmed cut.
  const slices = (hits[j] - hits[i]) / step + 1
  if (slices * step < rate * 1.5 &&
    strong.filter(x => x >= hits[i] && x <= hits[j]).length < slices * 0.7) return null
  const songStart = Math.max(hits[i], Math.ceil(-corrected.offset / speed)) / rate
  const sourceStart = Math.max(0, songStart * speed + corrected.offset / rate)
  const seconds = Math.min((hits[j] + step) / rate - songStart, (b.length / rate - sourceStart) / speed)
  return { weight, passage: { songStart, sourceStart, seconds, speed } }
}

export function findPassage(song: Float32Array, source: Float32Array, rate = 11025): Passage | null {
  if (!Number.isInteger(rate) || rate < 8000 || Math.min(song.length, source.length) < rate * 0.8) return null
  const guesses = candidates(fingerprints(song), fingerprints(source))
  if (!guesses.length) return null
  const a = whiten(song), b = whiten(source)
  let result: ReturnType<typeof verify> = null
  for (const guess of guesses) {
    if (result && result.weight >= 140) break
    if (result && Math.abs(guess.x / rate - result.passage.songStart - result.passage.seconds / 2) < result.passage.seconds / 2) continue
    const line = estimate(anchors(a, b, guess), guess.speed)
    if (!line) continue
    const section = verify(a, b, guess.x, line, rate)
    if (section && section.weight > (result?.weight ?? 0)) result = section
  }
  return result?.passage ?? null
}
