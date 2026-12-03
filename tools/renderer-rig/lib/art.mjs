// Synthetic pictures for the app's image schemes. Nothing is read from Jake's
// artwork folder: a cover is drawn from its hash, at the size the page asks for,
// and encoded as a real JPEG (so the renderer pays a real decode per picture).
import { nativeImage } from 'electron'

const VARIANTS = 40
const cache = new Map()

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l)
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) }
  return [f(0), f(8), f(4)]
}

export function seedOf(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

/** A size×size JPEG. style: 'cover' (blocks + gradient) | 'photo' (soft radial). */
export function syntheticJpeg(seed, size, style = 'cover') {
  const v = seed % VARIANTS
  const key = `${style}:${v}@${size}`
  const hit = cache.get(key)
  if (hit) return hit
  const [r1, g1, b1] = hsl((v * 47) % 360, 0.55, 0.42)
  const [r2, g2, b2] = hsl((v * 47 + 60 + (v % 7) * 25) % 360, 0.6, 0.62)
  const buf = Buffer.allocUnsafe(size * size * 4)
  const cell = Math.max(4, size >> 3)
  const cx = size * (0.3 + (v % 5) * 0.1), cy = size * (0.35 + (v % 3) * 0.15)
  let o = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let t
      if (style === 'photo') { const d = Math.hypot(x - cx, y - cy) / size; t = Math.min(1, d * 1.4) }
      else { t = (x + y) / (2 * size); if ((((x / cell) | 0) + ((y / cell) | 0) + v) % 3 === 0) t = 1 - t }
      const n = ((Math.imul(x, 374761393) + Math.imul(y, 668265263) + v) >>> 0) % 21 - 10   // grain, so the JPEG is not trivially small
      const r = r1 + (r2 - r1) * t + n, g = g1 + (g2 - g1) * t + n, b = b1 + (b2 - b1) * t + n
      buf[o++] = b < 0 ? 0 : b > 255 ? 255 : b
      buf[o++] = g < 0 ? 0 : g > 255 ? 255 : g
      buf[o++] = r < 0 ? 0 : r > 255 ? 255 : r
      buf[o++] = 255
    }
  }
  const jpeg = nativeImage.createFromBitmap(buf, { width: size, height: size }).toJPEG(82)
  const body = jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength)
  cache.set(key, body)
  return body
}

const sizeOf = (url, fallback) => {
  const m = /[?&]s=(\d+)/.exec(url)
  return m ? Math.min(1024, Math.max(64, parseInt(m[1], 10))) : fallback
}

/** protocol.handle() handlers for the four schemes the renderer uses. */
export function createArtHandlers({ delayMs = 0, stats }) {
  const wait = () => (delayMs ? new Promise((r) => setTimeout(r, delayMs)) : null)
  const count = (k) => { stats[k] = (stats[k] ?? 0) + 1 }
  return {
    'album-art': async (request) => {
      count('album-art')
      await wait()
      const name = request.url.replace('album-art://', '').split('?')[0]
      return new Response(syntheticJpeg(seedOf(name.replace(/_\d+(?=\.jpg|$)/, '')), sizeOf(request.url, 600), 'cover'), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Art-Source': 'harness' },
      })
    },
    'artist-image': async (request) => {
      count('artist-image')
      await wait()
      const name = request.url.replace('artist-image://', '').split('?')[0]
      return new Response(syntheticJpeg(seedOf(name), sizeOf(request.url, 800), 'photo'), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800', 'X-Art-Source': 'harness' },
      })
    },
    // No custom playlist covers and no audio in the harness: answer at once.
    'playlist-cover': async () => { count('playlist-cover'); return new Response('Not found', { status: 404 }) },
    'ipod-audio': async () => { count('ipod-audio'); return new Response('Not found', { status: 404 }) },
  }
}
