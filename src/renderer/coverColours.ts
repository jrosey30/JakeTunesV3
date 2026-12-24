/**
 * Each cover's colour, for the artist and album pages (Brief 275). A page is drawn in its
 * cover's own colour (common/page-tint.ts); the colour is measured from a small copy of the
 * cover once, kept in memory, and handed to main to keep between launches
 * (main/cover-colours.ts), so from the second time on it is on the page's first frame.
 *
 *   knownCoverColour(hash)  — what is held now (no I/O). The page's first frame.
 *   learnCoverColour(hash)  — measure it (a 64 px copy through album-art://, averaged). A colour
 *                             that differs from the one held (the cover's bytes changed under
 *                             the same name) replaces it for the NEXT visit.
 *
 * ⚠️ TWIN: the measuring is JakeTunesMobile ios ArtworkColorExtractor.swift (a plain average of
 * the cover, saturation ×1.6, brightness held to 0.85): common/page-tint.ts coverColour.
 */
import { averageRgb, coverColour, toHex, type Rgb } from '../common/page-tint'
import { albumArtUrl, artRevision } from './artRevision'

const held = new Map<string, Rgb>()
const running = new Map<string, Promise<Rgb | null>>()

const fromHex = (hex: string): Rgb | null => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  return m ? { r: parseInt(m[1], 16) / 255, g: parseInt(m[2], 16) / 255, b: parseInt(m[3], 16) / 255 } : null
}

/** The table main kept (boot). Never replaces a colour measured this session. */
export function seedCoverColours(colours: Record<string, string> | null | undefined): void {
  if (!colours || typeof colours !== 'object') return
  for (const [hash, hex] of Object.entries(colours)) {
    if (held.has(hash) || typeof hex !== 'string') continue
    const c = fromHex(hex)
    if (c) held.set(hash, c)
  }
}

export function knownCoverColour(hash: string | null | undefined): Rgb | null {
  return (hash && held.get(hash)) || null
}

async function measure(hash: string): Promise<Rgb | null> {
  const reply = await fetch(albumArtUrl(hash, 64, artRevision(hash)))
  if (!reply.ok) return null
  const bitmap = await createImageBitmap(await reply.blob(), { resizeWidth: 32, resizeHeight: 32, resizeQuality: 'medium' })
  try {
    const canvas = new OffscreenCanvas(32, 32)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0, 32, 32)
    const avg = averageRgb(ctx.getImageData(0, 0, 32, 32).data)
    return avg ? coverColour(avg) : null
  } finally {
    bitmap.close()
  }
}

/** Measure this cover (once per session per cover) and keep the answer. Null when it cannot be read. */
export function learnCoverColour(hash: string | null | undefined): Promise<Rgb | null> {
  if (!hash) return Promise.resolve(null)
  let job = running.get(hash)
  if (!job) {
    job = measure(hash).then((c) => {
      if (!c) return null
      const before = held.get(hash)
      const hex = toHex(c).slice(1)
      if (!before || toHex(before).slice(1) !== hex) {
        held.set(hash, c)
        window.electronAPI.coverColoursLearn?.({ [hash]: hex })?.catch((err: unknown) =>
          console.warn('[cover-colours] not kept:', err instanceof Error ? err.message : err))
      }
      return c
    }).catch((err: unknown) => {
      console.warn('[cover-colours] could not measure a cover:', err instanceof Error ? err.message : err)
      running.delete(hash)
      return null
    })
    running.set(hash, job)
  }
  return job
}
