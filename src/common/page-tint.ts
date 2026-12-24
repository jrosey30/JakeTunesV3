/**
 * The colour of an artist's or an album's page (Brief 275, 2026-12-24): one dark page in the
 * subject's own colour. The hue of its cover is kept, saturation capped at 0.62, brightness
 * 0.135 for hues 40° to 190° (yellow and green read brighter than blue at the same value) and
 * 0.165 otherwise; a grey cover gives #121214; nothing known yet gives ink #0B0B0A. White type
 * reads on every result at 13:1 or better.
 *
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/ArtistStage.swift `ArtistPageTint.dark` (the same
 * numbers, the same branches) and ArtworkColorExtractor.swift `boostSaturation` (coverColour: the
 * cover's plain average, saturation ×1.6, brightness held to 0.85). A change to either side is a
 * change to both, or the phone and the Mac show one record in two colours.
 *
 * Pure and import-free.
 */
export interface Rgb { r: number; g: number; b: number }

/** Nothing known about the cover yet. */
export const PAGE_INK = '#0B0B0A'
/** A grey cover. */
export const PAGE_GREY = '#121214'

const GREY: Rgb = { r: 0.070, g: 0.070, b: 0.078 }

function hueOf(c: Rgb, max: number, delta: number): number {
  let h: number
  if (max === c.r) h = ((c.g - c.b) / delta) % 6
  else if (max === c.g) h = (c.b - c.r) / delta + 2
  else h = (c.r - c.g) / delta + 4
  h *= 60
  return h < 0 ? h + 360 : h
}

function fromHsv(h: number, s: number, v: number): Rgb {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0, g = 0, b = 0
  if (h < 60) { r = c; g = x }
  else if (h < 120) { r = x; g = c }
  else if (h < 180) { g = c; b = x }
  else if (h < 240) { g = x; b = c }
  else if (h < 300) { r = x; b = c }
  else { r = c; b = x }
  return { r: r + m, g: g + m, b: b + m }
}

/** The page colour from a cover's colour (channels 0 to 1). */
export function darkPageColour(c: Rgb): Rgb {
  const max = Math.max(c.r, c.g, c.b), min = Math.min(c.r, c.g, c.b)
  const delta = max - min
  const saturation = max <= 0 ? 0 : delta / max
  if (!(saturation >= 0.10) || !(delta > 0)) return { ...GREY }
  const h = hueOf(c, max, delta)
  const s = Math.min(saturation, 0.62)
  const v = h >= 40 && h < 190 ? 0.135 : 0.165
  return fromHsv(h, s, v)
}

/** A cover's colour from its plain average: more saturated (averages come out muted), never brighter than 0.85. */
export function coverColour(average: Rgb): Rgb {
  const max = Math.max(average.r, average.g, average.b), min = Math.min(average.r, average.g, average.b)
  const delta = max - min
  const v = Math.min(max, 0.85)
  const s = Math.min(max === 0 ? 0 : (delta / max) * 1.6, 1)
  const h = delta !== 0 ? hueOf(average, max, delta) : 0
  return fromHsv(h, s, v)
}

/** The plain average of RGBA pixel data (alpha ignored), channels 0 to 1; null with no pixels. */
export function averageRgb(rgba: ArrayLike<number>): Rgb | null {
  const n = Math.floor(rgba.length / 4)
  if (n <= 0) return null
  let r = 0, g = 0, b = 0
  for (let i = 0; i < n * 4; i += 4) { r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2] }
  return { r: r / n / 255, g: g / n / 255, b: b / n / 255 }
}

export function toHex(c: Rgb): string {
  const h = (v: number): string => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase()
}

/** The page's colour as CSS: the cover's colour darkened, or ink when the cover's colour is not known. */
export function pageColourHex(cover: Rgb | null | undefined): string {
  return cover ? toHex(darkPageColour(cover)) : PAGE_INK
}

/** "r, g, b" (0 to 255) for an rgba() glow in the cover's own colour. */
export function rgbTriplet(c: Rgb): string {
  const n = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)))
  return `${n(c.r)}, ${n(c.g)}, ${n(c.b)}`
}

/** WCAG contrast of white on a colour. */
export function whiteContrast(c: Rgb): number {
  const lin = (v: number): number => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
  const l = 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
  return 1.05 / (l + 0.05)
}
