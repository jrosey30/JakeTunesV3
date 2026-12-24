/**
 * Setting a name or a title in pix Chicago so it is never cut (Brief 275). The artist's name and
 * the album's title are the biggest words on their pages, and pix Chicago is wide ("Nirvana" at
 * 84 px is 472 px), so a long one steps down in size, then takes a second and a third line. A
 * line only ever breaks between words, and a size is taken only if the longest word fits.
 *
 * The widths come from the font file (pix-chicago-widths.ts, generated), so the size is a pure
 * function known on the first frame: nothing is measured on screen and nothing re-sets itself
 * after the font loads.
 *
 * Phone twin (the rule, not the numbers): JakeTunesMobile ios ArtistStage.swift ArtistNameSetting.
 */
import { PIX_ADVANCES, PIX_MISSING_ADVANCE, PIX_UNITS_PER_EM } from './pix-chicago-widths.ts'

/** The width of `text` on one line at `size` px. */
export function pixWidth(text: string, size: number): number {
  let units = 0
  for (const ch of text) units += PIX_ADVANCES[ch.codePointAt(0) ?? 0] ?? PIX_MISSING_ADVANCE
  return (units * size) / PIX_UNITS_PER_EM
}

/** How many lines `text` takes at `size` in `width`, breaking only at spaces; Infinity when a word alone is too wide. */
export function pixLines(text: string, size: number, width: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 0
  const space = pixWidth(' ', size)
  let lines = 1
  let used = 0
  for (const word of words) {
    const w = pixWidth(word, size)
    if (w > width) return Infinity
    if (used === 0) used = w
    else if (used + space + w <= width) used += space + w
    else { lines++; used = w }
  }
  return lines
}

export interface PixStep { size: number; lines: number }
export interface PixSetting { size: number; lines: number }

/**
 * The first step (largest first) at which the text fits: at most `step.lines` lines of `width`.
 * Past the last step the smallest size is used on as many lines as it takes; a single word too
 * wide even there is the one case left to the browser (it breaks inside the word, never cuts it).
 */
export function pixFit(text: string, width: number, steps: readonly PixStep[]): PixSetting {
  for (const step of steps) {
    const lines = pixLines(text, step.size, width)
    if (lines <= step.lines) return { size: step.size, lines: Math.max(1, lines) }
  }
  const last = steps[steps.length - 1]
  const lines = pixLines(text, last.size, width)
  return { size: last.size, lines: Number.isFinite(lines) ? Math.max(1, lines) : Math.max(1, Math.ceil(pixWidth(text, last.size) / Math.max(1, width))) }
}

/** The artist's name on the Mac: 84 px on one line, stepping down; then two lines, then three. */
export const ARTIST_NAME_STEPS: readonly PixStep[] = [
  { size: 84, lines: 1 }, { size: 72, lines: 1 }, { size: 60, lines: 1 }, { size: 50, lines: 1 },
  { size: 50, lines: 2 }, { size: 42, lines: 2 }, { size: 36, lines: 2 },
  { size: 36, lines: 3 }, { size: 30, lines: 3 }, { size: 26, lines: 3 }, { size: 22, lines: 3 },
]

/** The album's title on the Mac, in its 404 px column: 44 px on one line, stepping down; then two lines, then three. */
export const ALBUM_TITLE_STEPS: readonly PixStep[] = [
  { size: 44, lines: 1 }, { size: 38, lines: 1 }, { size: 32, lines: 1 },
  { size: 32, lines: 2 }, { size: 28, lines: 2 }, { size: 24, lines: 2 },
  { size: 24, lines: 3 }, { size: 20, lines: 3 }, { size: 18, lines: 4 }, { size: 16, lines: 5 },
]
