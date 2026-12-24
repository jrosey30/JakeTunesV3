/**
 * The Artists list's cells, read from the page (Brief 275 review, 2026-12-24).
 *
 * A section is its tiles (one grid) and then its rows, in blocks that read down their columns.
 * Three things have to find a cell by its place, or a place by its pixels, whichever kind of cell
 * it is: scroll memory (the artist at the top of the page when you left), Find (the artist to
 * bring into view) and the lazy fill (which stand-ins are near the screen). They lived inside
 * views/ArtistsView.tsx, where only a source regex could look at them; here node --test drives
 * them on a page built of plain objects (src/main/__tests__/artists-grid-dom.test.ts).
 *
 * They read only: children, classList.contains, dataset, getBoundingClientRect.
 */
import { anchorId, parseAnchorId, type CardPlace, type CardRange } from './artistsLazy.ts'

/** The grid's sections, in page order (the page's own children: no search through every card). */
export function sectionEls(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const el of Array.from(root.children) as HTMLElement[]) if (el.dataset && el.dataset.secI !== undefined) out.push(el)
  return out
}

/** A section's cells in item order: its tiles (one grid), then its rows in blocks that read down. */
export function sectionCells(sec: Element): { grid: Element | null; blocks: HTMLElement[] } {
  let grid: Element | null = null
  const blocks: HTMLElement[] = []
  for (const el of Array.from(sec.children)) {
    if (el.classList.contains('ag-grid')) grid = el
    else if (el.classList.contains('ax-index')) for (const b of Array.from(el.children)) blocks.push(b as HTMLElement)
  }
  return { grid, blocks }
}

/** The cell (tile, row or stand-in) for item `index` of section `sec`. */
export function gridCell(root: HTMLElement, sec: number, index: number): HTMLElement | null {
  const el = sectionEls(root).find((x) => x.dataset.secI === String(sec))
  if (!el) return null
  const { grid, blocks } = sectionCells(el)
  const tiles = grid?.children.length ?? 0
  if (index < tiles) return (grid!.children[index] as HTMLElement | undefined) ?? null
  for (const b of blocks) {
    const from = Number(b.dataset.from)
    if (index >= from && index < from + b.children.length) return b.children[index - from] as HTMLElement
  }
  return null
}

/** The first child of `parent` whose bottom is below `y` (children in page order). */
export function firstBelow(children: ArrayLike<Element>, y: number): number {
  let lo = 0
  let hi = children.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (children[mid].getBoundingClientRect().bottom > y) hi = mid; else lo = mid + 1
  }
  return lo
}

/**
 * The item at `dy` px below the top of the view: its section, its index, and how far the view's
 * top is past the top of its cell (null above the first section: the wall, the shelves). Among the
 * rows it is the first item of the block there: a block reads down its columns, so its rows are
 * not in page order, and a block's first row sits at the block's top.
 */
export function gridPlaceAt(root: HTMLElement, dy: number): (CardPlace & { offset: number }) | null {
  const y = root.getBoundingClientRect().top + dy
  const secs = sectionEls(root)
  if (!secs.length || secs[0].getBoundingClientRect().top > y) return null
  const si = Math.min(firstBelow(secs, y), secs.length - 1)
  const { grid, blocks } = sectionCells(secs[si])
  const sec = Number(secs[si].dataset.secI)
  const tiles = grid?.children.length ?? 0
  const inRows = blocks.length > 0 && (tiles === 0 || blocks[0].getBoundingClientRect().top <= y)
  if (inRows) {
    const b = blocks[Math.min(firstBelow(blocks, y), blocks.length - 1)]
    return { sec, index: Number(b.dataset.from), offset: y - b.getBoundingClientRect().top }
  }
  if (!grid || !tiles) return null
  const index = Math.min(firstBelow(grid.children, y), tiles - 1)
  return { sec, index, offset: y - grid.children[index].getBoundingClientRect().top }
}

/** The items whose cells lie from `above` px over the view's top to `below` px under its bottom. */
export function gridRangesNear(root: HTMLElement, above: number, below: number): CardRange[] {
  const r = root.getBoundingClientRect()
  const y0 = r.top - above
  const y1 = r.bottom + below
  const out: CardRange[] = []
  for (const secEl of sectionEls(root)) {
    const sr = secEl.getBoundingClientRect()
    if (sr.bottom < y0 || sr.top > y1) continue
    const sec = Number(secEl.dataset.secI)
    const { grid, blocks } = sectionCells(secEl)
    if (grid && grid.children.length) {
      const from = firstBelow(grid.children, y0)
      let to = firstBelow(grid.children, y1)
      // include the whole last row that starts above y1
      while (to < grid.children.length && grid.children[to].getBoundingClientRect().top <= y1) to++
      if (to > from) out.push({ sec, from, to })
    }
    // a block of rows near the view is drawn whole (at most a screen of names)
    for (const b of blocks) {
      const br = b.getBoundingClientRect()
      if (br.bottom < y0 || br.top > y1) continue
      const from = Number(b.dataset.from)
      out.push({ sec, from, to: from + b.children.length })
    }
  }
  return out
}

// ── scroll memory and Find, in the page's own terms ──

/** What the helpers need of a section: its title and its artists, tiles first, then rows. */
export interface PlacedSection { title: string; items: readonly { name: string }[] }

/** Where an artist is in the list (its tile or its row): the first section that has it. */
export function placeOfArtist(sections: readonly PlacedSection[], name: string): CardPlace | null {
  for (let sec = 0; sec < sections.length; sec++) {
    const index = sections[sec].items.findIndex((a) => a.name === name)
    if (index >= 0) return { sec, index }
  }
  return null
}

/** The page's place as an artist: the one at the top of the view, and how far past its top. */
export function readGridAnchor(root: HTMLElement, sections: readonly PlacedSection[], sort: string): { id: string; offset: number } | null {
  const at = gridPlaceAt(root, 0)
  if (!at) return null
  const s = sections[at.sec]
  const a = s?.items[at.index]
  return s && a ? { id: anchorId(sort, s.title, a.name), offset: at.offset } : null
}

/** The scrollTop that shows a remembered place again, as the page is laid out now (null: not here). */
export function resolveGridAnchor(root: HTMLElement, sections: readonly PlacedSection[], sort: string, mark: { id: string; offset: number }): number | null {
  const m = parseAnchorId(mark.id)
  if (!m || m.sort !== sort) return null
  const sec = sections.findIndex((s) => s.title === m.section)
  const index = sec >= 0 ? sections[sec].items.findIndex((a) => a.name === m.artist) : -1
  const cell = index >= 0 ? gridCell(root, sec, index) : null
  if (!cell) return null
  return cell.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop + mark.offset
}

// ── a page that is put away ──

/**
 * True while the page is not the one on screen. A kept page under an artist page is only
 * `visibility: hidden` (main-content.css .main-content-view--parked): it still has a box, so
 * `offsetParent` alone called it shown, and End on an artist page scrolled the hidden list too.
 */
export function isPutAway(el: HTMLElement, styleOf: (el: HTMLElement) => { visibility: string } = (e) => getComputedStyle(e)): boolean {
  return el.offsetParent === null || styleOf(el).visibility === 'hidden'
}
