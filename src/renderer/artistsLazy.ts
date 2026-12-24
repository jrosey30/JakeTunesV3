/**
 * Which artist cards are drawn, and in what order the rest follow (Project Fluidity Step 4b,
 * P2-1, 2026-12-02). Pure: views/ArtistsView.tsx does the DOM part;
 * src/main/__tests__/artists-lazy.test.ts drives these.
 *
 * Measured (the rig, `scenarios/artists-open.mjs`, Chrome traces): opening Artists built and laid
 * out EVERY card in one frame — 1,911 cards / 19,897 elements at 15k (216 ms), 6,391 / 64,697 at
 * 50k (627 ms): style + layout 108 ms / 317 ms, building the elements ~55 ms / ~150 ms, grouping
 * the songs 28 / 83 ms. Image decodes ran off the main thread. Albums draws 42 cards.
 *
 * Now the first frame draws real cards only around where the page lands (`windowAround`); every
 * other card is a one-element stand-in of a card's size in the same grid cell, so the columns are
 * always right whatever the width. The rest are made real in small batches when the renderer is
 * idle, nearest first (`nextFill`), and at once for anything that comes near the screen. When all
 * are real, the page is exactly what it was.
 */

/** Cards made real per idle batch: a few milliseconds of work at most. */
export const FILL_BATCH = 64
/** Around the landing card: real cards before it and after it (a screen above, two below, at ≤ 10 columns). */
export const WINDOW_BEFORE = 48
export const WINDOW_AFTER = 120
/** A page this small is drawn whole at once. */
export const SMALL_PAGE = 160

export interface SectionShape { key: string; count: number }
/** A card's place: its section (index into the shapes) and its index in that section. */
export interface CardPlace { sec: number; index: number }
/** Cards [from, to) of section `sec`. */
export interface CardRange { sec: number; from: number; to: number }

/** Each section's real cards, one flag per card. */
export type Liveness = Uint8Array[]

export function noneLive(shapes: SectionShape[]): Liveness {
  return shapes.map((s) => new Uint8Array(s.count))
}

export function allLive(shapes: SectionShape[]): Liveness {
  return shapes.map((s) => new Uint8Array(s.count).fill(1))
}

export function isAllLive(live: Liveness): boolean {
  for (const l of live) for (let i = 0; i < l.length; i++) if (!l[i]) return false
  return true
}

export function totalCards(shapes: SectionShape[]): number {
  return shapes.reduce((n, s) => n + s.count, 0)
}

/** The ranges covering `before` cards before `at` and `after` cards from it, across sections. */
export function windowAround(shapes: SectionShape[], at: CardPlace, before = WINDOW_BEFORE, after = WINDOW_AFTER): CardRange[] {
  const out: CardRange[] = []
  if (!shapes.length) return out
  const sec0 = Math.min(Math.max(at.sec, 0), shapes.length - 1)
  const idx0 = Math.min(Math.max(at.index, 0), Math.max(shapes[sec0].count - 1, 0))
  // backwards
  let need = before
  let sec = sec0
  let to = idx0
  while (need > 0 && sec >= 0) {
    const from = Math.max(0, to - need)
    if (to > from) out.push({ sec, from, to })
    need -= to - from
    sec--
    if (sec >= 0) to = shapes[sec].count
  }
  // forwards (the landing card included)
  need = after
  sec = sec0
  let from = idx0
  while (need > 0 && sec < shapes.length) {
    const end = Math.min(shapes[sec].count, from + need)
    if (end > from) out.push({ sec, from, to: end })
    need -= end - from
    sec++
    from = 0
  }
  return out
}

/** A copy of `live` with `ranges` made real. */
export function withLive(live: Liveness, ranges: CardRange[]): Liveness {
  const next = live.slice()
  const copied = new Set<number>()
  for (const r of ranges) {
    if (!next[r.sec]) continue
    if (!copied.has(r.sec)) { next[r.sec] = next[r.sec].slice(); copied.add(r.sec) }
    next[r.sec].fill(1, Math.max(0, r.from), Math.min(next[r.sec].length, r.to))
  }
  return next
}

/** Whether every card of `ranges` is real already. */
export function rangesLive(live: Liveness, ranges: CardRange[]): boolean {
  for (const r of ranges) {
    const l = live[r.sec]
    if (!l) continue
    for (let i = Math.max(0, r.from); i < Math.min(l.length, r.to); i++) if (!l[i]) return false
  }
  return true
}

/**
 * The next cards to make real: the stand-ins nearest to `near` (in the page's card order, both
 * ways), at most `max`, as ranges. Empty when all are real.
 */
export function nextFill(shapes: SectionShape[], live: Liveness, near: CardPlace, max = FILL_BATCH): CardRange[] {
  // global positions of the stand-ins, walked outward from `near`
  const offsets: number[] = []
  let g = 0
  for (const s of shapes) { offsets.push(g); g += s.count }
  const total = g
  if (!total) return []
  const sec0 = Math.min(Math.max(near.sec, 0), shapes.length - 1)
  const center = offsets[sec0] + Math.min(Math.max(near.index, 0), Math.max(shapes[sec0].count - 1, 0))
  const placeOf = (pos: number): CardPlace => {
    let lo = 0
    let hi = shapes.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (offsets[mid] <= pos) lo = mid; else hi = mid - 1 }
    return { sec: lo, index: pos - offsets[lo] }
  }
  const picked: number[] = []
  for (let d = 0; picked.length < max && (center - d >= 0 || center + d < total); d++) {
    for (const pos of d === 0 ? [center] : [center + d, center - d]) {
      if (pos < 0 || pos >= total || picked.length >= max) continue
      const p = placeOf(pos)
      if (!live[p.sec]?.[p.index]) picked.push(pos)
    }
  }
  picked.sort((a, b) => a - b)
  const out: CardRange[] = []
  for (const pos of picked) {
    const p = placeOf(pos)
    const last = out[out.length - 1]
    if (last && last.sec === p.sec && last.to === p.index) last.to++
    else out.push({ sec: p.sec, from: p.index, to: p.index + 1 })
  }
  return out
}

/** Which cards are drawn, for the sections it was worked out for. */
export interface GridLiveness { shapes: SectionShape[]; flags: Liveness; all: boolean }

/** Map a liveness onto a new set of sections: a section with the same name and size keeps its flags. */
export function remapLiveness(prev: GridLiveness, shapes: SectionShape[]): GridLiveness {
  if (totalCards(shapes) <= SMALL_PAGE) return { shapes, flags: allLive(shapes), all: true }
  const byKey = new Map(prev.shapes.map((sh, i) => [sh.key, { sh, flags: prev.flags[i] }]))
  const flags = shapes.map((sh) => { const old = byKey.get(sh.key); return old && old.sh.count === sh.count ? old.flags : new Uint8Array(sh.count) })
  return { shapes, flags, all: isAllLive(flags) }
}

/** The id of a remembered place in the grid: the sort, the section and the artist. */
export function anchorId(sort: string, section: string, artist: string): string {
  return JSON.stringify([sort, section, artist])
}

export function parseAnchorId(id: string): { sort: string; section: string; artist: string } | null {
  try {
    const v = JSON.parse(id) as unknown
    if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'string')) return { sort: v[0], section: v[1], artist: v[2] }
  } catch { /* not ours */ }
  return null
}
