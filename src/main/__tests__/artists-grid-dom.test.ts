/**
 * The Artists list's cells, found on a page built of plain objects: scroll memory, Find and the
 * lazy fill for tiles AND for the rows of names (Brief 275 review). Synthetic names only.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  sectionEls, sectionCells, gridCell, firstBelow, gridPlaceAt, gridRangesNear,
  placeOfArtist, readGridAnchor, resolveGridAnchor, isPutAway,
} from '../../renderer/artistsGridDom.ts'
import { remapLiveness, withLive, noneLive, windowAround, rangesLive, parseAnchorId, SMALL_PAGE } from '../../renderer/artistsLazy.ts'

// ── a page of plain objects, laid out like the real one ──
interface Fake { children: Fake[]; classList: { contains(c: string): boolean }; dataset: Record<string, string>; top: number; height: number; getBoundingClientRect(): { top: number; bottom: number }; scrollTop?: number }
let scroll = 0
const VIEW_TOP = 100
const VIEW_H = 600
function el(cls: string, top: number, height: number, children: Fake[] = [], dataset: Record<string, string> = {}): Fake {
  const classes = cls.split(' ')
  return {
    children, dataset, top, height,
    classList: { contains: (c) => classes.includes(c) },
    getBoundingClientRect() { return { top: VIEW_TOP + this.top - scroll, bottom: VIEW_TOP + this.top - scroll + this.height } },
  }
}
const TILE_H = 180
const ROW_H = 27
const COLS = 4          // tiles a row; also columns of names
const BLOCK = 8         // rows a block is tall, for this page

interface Spec { title: string; tiles: number; rows: number }
/** The page: a wall of 400 px, then each section (heading 40 px, tiles, rows in blocks). */
function page(specs: Spec[]): { root: Fake; sections: Array<{ title: string; items: Array<{ name: string }> }> } {
  let y = 400
  const secs: Fake[] = []
  const sections = specs.map((sp) => ({ title: sp.title, items: Array.from({ length: sp.tiles + sp.rows }, (_, i) => ({ name: `${sp.title}-${i}` })) }))
  specs.forEach((sp, si) => {
    const top = y
    y += 40
    const kids: Fake[] = []
    if (sp.tiles) {
      const tiles = Array.from({ length: sp.tiles }, (_, i) => el('ag-card', y + Math.floor(i / COLS) * TILE_H, TILE_H))
      const h = Math.ceil(sp.tiles / COLS) * TILE_H
      kids.push(el('ag-grid', y, h, tiles))
      y += h
    }
    if (sp.rows) {
      const blocks: Fake[] = []
      const per = COLS * BLOCK
      const indexTop = y
      for (let from = 0; from < sp.rows; from += per) {
        const n = Math.min(per, sp.rows - from)
        const tall = Math.ceil(n / COLS)
        // reads DOWN each column: row k sits at (k mod tall) rows under the block's top
        const rows = Array.from({ length: n }, (_, k) => el('ax-row', y + (k % tall) * ROW_H, ROW_H))
        blocks.push(el('ax-block', y, tall * ROW_H, rows, { from: String(sp.tiles + from) }))
        y += tall * ROW_H
      }
      kids.push(el('ax-index', indexTop, y - indexTop, blocks))
    }
    secs.push(el('ag-sec', top, y - top, kids, { secI: String(si) }))
  })
  const root = el('ag', 0, VIEW_H, [el('ag-wall', 0, 400), ...secs])
  root.getBoundingClientRect = () => ({ top: VIEW_TOP, bottom: VIEW_TOP + VIEW_H })
  Object.defineProperty(root, 'scrollTop', { get: () => scroll })
  return { root, sections }
}
const H = (f: Fake): HTMLElement => f as unknown as HTMLElement
const SPECS: Spec[] = [{ title: 'A', tiles: 6, rows: 40 }, { title: 'B', tiles: 0, rows: 10 }, { title: 'C', tiles: 9, rows: 0 }]

describe('the cells of a section', () => {
  test('sections are the page\'s own children that carry a section number, in order', () => {
    const { root } = page(SPECS)
    assert.deepEqual(sectionEls(H(root)).map((s) => s.dataset.secI), ['0', '1', '2'])
  })
  test('a section is its tiles, then its rows in blocks', () => {
    const { root } = page(SPECS)
    const [a, b, c] = sectionEls(H(root))
    assert.equal(sectionCells(a).grid?.children.length, 6)
    assert.deepEqual(sectionCells(a).blocks.map((x) => x.dataset.from), ['6', '38'])
    assert.equal(sectionCells(b).grid, null)
    assert.equal(sectionCells(c).blocks.length, 0)
  })
  test('an item is found by its number whether it is a tile or a row', () => {
    const { root } = page(SPECS)
    const a = root.children[1]
    assert.equal(gridCell(H(root), 0, 2), a.children[0].children[2], 'a tile')
    assert.equal(gridCell(H(root), 0, 6), a.children[1].children[0].children[0], 'the first row')
    assert.equal(gridCell(H(root), 0, 39), a.children[1].children[1].children[1], 'a row of the second block')
    assert.equal(gridCell(H(root), 1, 9), root.children[2].children[0].children[0].children[9], 'a section of rows only')
    assert.equal(gridCell(H(root), 0, 46), null, 'past the end')
    assert.equal(gridCell(H(root), 7, 0), null, 'no such section')
  })
  test('firstBelow: the first child whose bottom is under a line', () => {
    const kids = [el('x', 0, 100), el('x', 100, 100), el('x', 200, 100)] as unknown as Element[]
    scroll = 0
    assert.equal(firstBelow(kids, VIEW_TOP + 150), 1)
    assert.equal(firstBelow(kids, VIEW_TOP - 5), 0)
    assert.equal(firstBelow(kids, VIEW_TOP + 300), 3)
  })
})

describe('scroll memory: the artist at the top of the page', () => {
  test('over the wall there is no place to remember', () => {
    const { root, sections } = page(SPECS)
    scroll = 100
    assert.equal(gridPlaceAt(H(root), 0), null)
    assert.equal(readGridAnchor(H(root), sections, 'az'), null)
  })
  test('among the tiles it is the first tile of the row at the top, and how far past its top', () => {
    const { root, sections } = page(SPECS)
    scroll = 400 + 40 + TILE_H + 30          // 30 px into A's second row of tiles
    assert.deepEqual(gridPlaceAt(H(root), 0), { sec: 0, index: 4, offset: 30 })
    const mark = readGridAnchor(H(root), sections, 'az')!
    assert.deepEqual(parseAnchorId(mark.id), { sort: 'az', section: 'A', artist: 'A-4' })
    assert.equal(mark.offset, 30)
  })
  test('among the names it is the first name of the block at the top', () => {
    const { root, sections } = page(SPECS)
    const rowsTop = 400 + 40 + 2 * TILE_H
    scroll = rowsTop + 8 * ROW_H + 5         // 5 px into A's second block
    assert.deepEqual(gridPlaceAt(H(root), 0), { sec: 0, index: 38, offset: 5 })
    assert.deepEqual(parseAnchorId(readGridAnchor(H(root), sections, 'az')!.id), { sort: 'az', section: 'A', artist: 'A-38' })
  })
  test('a section of names only is remembered too', () => {
    const { root } = page(SPECS)
    const bTop = root.children[2].top
    scroll = bTop + 40 + 10
    assert.deepEqual(gridPlaceAt(H(root), 0), { sec: 1, index: 0, offset: 10 })
  })
  test('coming back: the same place, wherever the cell is now', () => {
    const { root, sections } = page(SPECS)
    scroll = 400 + 40 + 2 * TILE_H + 8 * ROW_H + 5
    const mark = readGridAnchor(H(root), sections, 'az')!
    const was = scroll
    scroll = 0                                   // the page reopened at the top
    assert.equal(resolveGridAnchor(H(root), sections, 'az', mark), was)
    // the same artist after the page above it grew by a row of tiles: its cell is 180 px lower
    // and in another place of its block, and the answer follows the cell
    const taller = page([{ title: 'A', tiles: 10, rows: 40 }, SPECS[1], SPECS[2]])
    const cellTop = 400 + 40 + 3 * TILE_H + (28 % BLOCK) * ROW_H      // item 38 is now the 29th name
    assert.equal(resolveGridAnchor(H(taller.root), taller.sections, 'az', mark), cellTop + mark.offset)
  })
  test('the artist is looked up by name, not by its old number', () => {
    const { root, sections } = page(SPECS)
    scroll = 400 + 40 + TILE_H + 30
    const mark = readGridAnchor(H(root), sections, 'az')!           // A-4
    const moved = page(SPECS)
    moved.sections[0].items.unshift(moved.sections[0].items.splice(4, 1)[0])   // A-4 is now item 0
    scroll = 0
    assert.equal(resolveGridAnchor(H(moved.root), moved.sections, 'az', mark), 400 + 40 + 30)
  })
  test('another order, or an artist no longer here: no answer, so the pixels are used', () => {
    const { root, sections } = page(SPECS)
    scroll = 400 + 40 + 5
    const mark = readGridAnchor(H(root), sections, 'az')!
    assert.equal(resolveGridAnchor(H(root), sections, 'played', mark), null)
    assert.equal(resolveGridAnchor(H(root), [{ title: 'A', items: [] }], 'az', mark), null)
    assert.equal(resolveGridAnchor(H(root), sections, 'az', { id: 'not ours', offset: 0 }), null)
  })
})

describe('Find: where an artist is', () => {
  test('a tile, a name in the rows, and nobody', () => {
    const { sections } = page(SPECS)
    assert.deepEqual(placeOfArtist(sections, 'A-2'), { sec: 0, index: 2 })
    assert.deepEqual(placeOfArtist(sections, 'A-41'), { sec: 0, index: 41 })
    assert.deepEqual(placeOfArtist(sections, 'B-9'), { sec: 1, index: 9 })
    assert.equal(placeOfArtist(sections, 'Nobody'), null)
  })
  test('a name that is still a stand-in is drawn with its neighbours, and then has a cell', () => {
    const { root, sections } = page(SPECS)
    const shapes = sections.map((s) => ({ key: s.title, count: s.items.length }))
    const at = placeOfArtist(sections, 'A-41')!
    const live = withLive(noneLive(shapes), windowAround(shapes, at))
    assert.ok(rangesLive(live, [{ sec: at.sec, from: at.index, to: at.index + 1 }]))
    assert.ok(gridCell(H(root), at.sec, at.index))
  })
})

describe('the lazy fill: what is near the screen', () => {
  test('tiles near the view by whole rows; a block of names near the view whole', () => {
    const { root } = page(SPECS)
    scroll = 400                                  // A's heading at the top of the view
    const near = gridRangesNear(H(root), 0, 0)
    // view: 600 px = heading 40 + two rows of tiles 360 + 200 px of names (block 1 is 216 px tall)
    assert.deepEqual(near, [{ sec: 0, from: 0, to: 6 }, { sec: 0, from: 6, to: 38 }])
  })
  test('with room above and below, more of the page counts as near', () => {
    const { root } = page(SPECS)
    scroll = 400
    const near = gridRangesNear(H(root), 600, 1200)
    assert.deepEqual(near.filter((r) => r.sec === 0), [{ sec: 0, from: 0, to: 6 }, { sec: 0, from: 6, to: 38 }, { sec: 0, from: 38, to: 46 }])
    assert.deepEqual(near.filter((r) => r.sec === 1), [{ sec: 1, from: 0, to: 10 }])
    assert.ok(near.some((r) => r.sec === 2 && r.from === 0))
  })
  test('nothing of a section far away', () => {
    const { root } = page(SPECS)
    scroll = 0
    assert.deepEqual(gridRangesNear(H(root), 0, 0).filter((r) => r.sec > 0), [])
  })
  test('new sections keep what was drawn where the section is the same', () => {
    const big = [{ key: 'A', count: SMALL_PAGE }, { key: 'B', count: 50 }]
    const prev = { shapes: big, flags: withLive(noneLive(big), [{ sec: 0, from: 0, to: 30 }]), all: false }
    const next = remapLiveness(prev, [{ key: 'B', count: 50 }, { key: 'A', count: SMALL_PAGE }, { key: 'C', count: 5 }])
    assert.equal(next.all, false)
    assert.equal(next.flags[1][29], 1, 'A kept its drawn cards under its new number')
    assert.equal(next.flags[1][30], 0)
    assert.equal(next.flags[2].length, 5)
    const resized = remapLiveness(prev, [{ key: 'A', count: SMALL_PAGE + 1 }, { key: 'B', count: 50 }])
    assert.equal(resized.flags[0][0], 0, 'a section whose size changed starts again')
    assert.equal(remapLiveness(prev, [{ key: 'A', count: 12 }]).all, true, 'a small page is drawn whole')
  })
})

describe('a page that is put away', () => {
  const box = (offsetParent: unknown): HTMLElement => ({ offsetParent } as unknown as HTMLElement)
  test('display:none has no box', () => {
    assert.equal(isPutAway(box(null), () => ({ visibility: 'visible' })), true)
  })
  test('a kept page under an artist page has a box and is only hidden: put away all the same', () => {
    assert.equal(isPutAway(box({}), () => ({ visibility: 'hidden' })), true)
  })
  test('the page on screen is not', () => {
    assert.equal(isPutAway(box({}), () => ({ visibility: 'visible' })), false)
  })
  test('the view asks it before measuring in idle time and before following End or Home', () => {
    const view = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'views', 'ArtistsView.tsx'), 'utf-8')
    assert.doesNotMatch(view, /offsetParent/)
    assert.match(view, /root\.classList\.contains\('is-scrolling'\) \|\| isPutAway\(root\)/)
    assert.match(view, /\(!toEnd && !toTop\) \|\| isPutAway\(root\)/)
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'styles', 'main-content.css'), 'utf-8')
    assert.match(css, /\.main-content-view--parked\s*\{[^}]*visibility:\s*hidden/, 'the kept page is hidden this way')
  })
})
