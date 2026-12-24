/**
 * Each cover's colour, kept between launches (Brief 275): the artist and album pages are drawn
 * on a dark page in their cover's own colour (common/page-tint.ts), and a page that had to
 * measure its cover first would open in ink and then change colour. The renderer measures a
 * cover once (renderer/coverColours.ts) and hands the answer here; at boot the whole table goes
 * back, so the colour is on the page's first frame.
 *
 * userData/cover-colours.json: { v: 1, colours: { "<artwork hash>": "RRGGBB" } }. The key is the
 * artwork's hash (its content's name); a cover whose bytes change under one hash is measured
 * again on the next visit and corrected here. Regenerable: deleting the file costs one quiet
 * colour change per page. Capped (oldest learned first to go).
 *
 * Electron-free (__tests__/cover-colours.test.ts).
 */
import { readFile } from 'node:fs/promises'
import { writeJsonAtomic } from './atomic-write.ts'

export const COVER_COLOURS_MAX = 30_000
const HASH = /^[A-Za-z0-9_-]{6,80}$/
const HEX = /^[0-9A-Fa-f]{6}$/

export interface CoverColourStore {
  all(): Promise<Record<string, string>>
  /** New or corrected colours. Resolves when they are in memory; the file follows `saveDelayMs` later. */
  learn(entries: unknown): Promise<number>
  /** Write now what is waiting (quit, tests). */
  flush(): Promise<void>
}

export function createCoverColourStore(opts: { file: string; saveDelayMs?: number; max?: number; warn?: (msg: string) => void }): CoverColourStore {
  const max = opts.max ?? COVER_COLOURS_MAX
  const warn = opts.warn ?? ((m: string) => console.warn(m))
  let held: Map<string, string> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let dirty = false
  let writing: Promise<void> = Promise.resolve()

  async function load(): Promise<Map<string, string>> {
    if (held) return held
    const map = new Map<string, string>()
    try {
      const raw = JSON.parse(await readFile(opts.file, 'utf-8')) as { v?: unknown; colours?: unknown } | null
      if (raw && raw.v === 1 && raw.colours && typeof raw.colours === 'object') {
        for (const [hash, hex] of Object.entries(raw.colours as Record<string, unknown>)) {
          if (HASH.test(hash) && typeof hex === 'string' && HEX.test(hex)) map.set(hash, hex.toUpperCase())
        }
      }
    } catch { /* none yet, or torn: learned again as pages open */ }
    held = map
    return map
  }

  function flush(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = null }
    if (!dirty || !held) return writing
    dirty = false
    const snapshot = { v: 1, colours: Object.fromEntries(held) }
    writing = writing.then(() => writeJsonAtomic(opts.file, snapshot, false)).catch((err: unknown) => {
      warn(`[cover-colours] could not save: ${err instanceof Error ? err.message : String(err)}`)
    })
    return writing
  }

  return {
    async all() { return Object.fromEntries(await load()) },
    async learn(entries) {
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return 0
      const map = await load()
      let changed = 0
      for (const [hash, hex] of Object.entries(entries as Record<string, unknown>).slice(0, 500)) {
        if (!HASH.test(hash) || typeof hex !== 'string' || !HEX.test(hex)) continue
        const value = hex.toUpperCase()
        if (map.get(hash) === value) continue
        map.delete(hash)            // re-insert: newest learned last
        map.set(hash, value)
        changed++
      }
      while (map.size > max) { const oldest = map.keys().next().value; if (oldest === undefined) break; map.delete(oldest) }
      if (changed > 0) {
        dirty = true
        if (!timer) { timer = setTimeout(() => { timer = null; void flush() }, opts.saveDelayMs ?? 5000); (timer as { unref?: () => void }).unref?.() }
      }
      return changed
    },
    flush,
  }
}
