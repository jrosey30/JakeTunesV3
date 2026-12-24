// The Artists list as it is wired (Brief 275, 2026-12-24): the rules a reader of the page's own
// source can check. What each rule decides is in artists-list-plan.test.ts.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const renderer = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'renderer')
const read = (rel: string): string => readFileSync(join(renderer, rel), 'utf8')
const view = read('views/ArtistsView.tsx')
const wall = read('components/FavoriteArtistsRow.tsx')
const css = read('styles/artists-grid.css')
const wallCss = read('styles/synced-picks.css')
const groupingCss = read('styles/artist-grouping.css')

/** One component's source: from its declaration to the next one at the left margin. */
function component(src: string, name: string): string {
  const from = src.indexOf(`const ${name} = memo(`)
  assert.ok(from >= 0, `${name} is declared`)
  const rest = src.slice(from + 1)
  const next = rest.search(/\n(?:const \w+ = memo\(|interface |function |export default )/)
  return rest.slice(0, next < 0 ? undefined : next)
}

describe('the Artists list: who gets a picture', () => {
  it('a card owns a record by the rule, worked out from its own songs', () => {
    assert.match(view, /record: ownsARecord\(tracks\)/)
    assert.match(view, /letterParts\(r\.items, \(a\) => a\.record\)/)
  })
  it('a row of the index asks for no picture: it is never handed to the photo observer', () => {
    const row = component(view, 'ArtistRow')
    assert.doesNotMatch(row, /innerRef|observe|Portrait|<img/)
    assert.match(row, /art=\{null\}/)
  })
  it('a tile, a ranked row and the chart\'s top three do ask', () => {
    for (const name of ['ArtistTile', 'RankRow', 'PodiumCard']) assert.match(component(view, name), /innerRef=\{observe\}/, name)
  })
  it('a row does everything a tile does: open, play, the artist menu, a drag of its songs', () => {
    for (const name of ['ArtistTile', 'ArtistRow', 'RankRow', 'PodiumCard']) {
      const c = component(view, name)
      assert.match(c, /<Card\s+kind="artist"/, name)
      for (const prop of [/onOpen=\{\(\) => onOpen\(a\.name\)\}/, /onPlay=\{\(\) => onPlay\(a\)\}/, /onMenu=\{\(e\) => onMenu\(e, a\)\}/, /dragIds=\{\(\) => a\.tracks\.map\(\(t\) => t\.id\)\}/]) assert.match(c, prop, `${name} ${prop}`)
    }
  })
  it('the letter says the whole count, tiles and rows together', () => {
    assert.match(view, /plural\(s\.items\.length, 'artist'\)/)
  })
  it('Most played is the chart: three up front, then ranked rows', () => {
    assert.match(view, /if \(sort === 'played'\) return lay\(\[\{ title: 'Most Played', chart: true,/)
    assert.match(view, /r\.chart \? chartParts\(r\.items\) :/)
  })
})

describe('the Artists list: the top of the page', () => {
  it('Group Artists is in the one ••• menu, and has no button of its own', () => {
    assert.match(view, /const moreItems: MenuEntry\[\] = \[\{ label: 'Group Artists…', onClick: \(\) => setGroupingOpen\(true\) \}\]/)
    assert.doesNotMatch(view, /artists-group-btn/)
    assert.equal((view.match(/setGroupingOpen\(true\)/g) ?? []).length, 1)
  })
  it('the wall is hidden while a filter narrows the page', () => {
    assert.match(view, /\{!q && \(\s*<FavoriteArtistsRow /)
  })
  it('Heavy rotation and New in your library show on A to Z with no filter, from the rules', () => {
    assert.match(view, /if \(sort !== 'az' \|\| q\) return null/)
    assert.match(view, /const rotation = heavyRotation\(heavy, /)
    assert.match(view, /const fresh = newArrivals\(artists\)/)
  })
  it('the wall: ten slots, #1 and #2 big, the menu kept, an empty slot opens the picker', () => {
    assert.match(wall, /fav-tile fav-tile--n\$\{i \+ 1\}/)
    for (const label of ['Replace…', 'Remove', 'Move Left', 'Move Right', 'Choose Artist…']) assert.ok(wall.includes(`label: '${label}'`), label)
    assert.match(wall, /const act = v \? \(\) => open\(i\) : \(\) => choose\(i\)/)
    assert.match(wallCss, /\.fav-wall \{[^}]*grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/)
    assert.match(wallCss, /\.fav-tile--n1 \{ grid-column: span 2; grid-row: span 2; \}/)
    assert.match(wallCss, /\.fav-tile--n2 \{ grid-column: span 2; \}/)
  })
})

describe('the Artists list: one kit, one accent', () => {
  it('the page is on the shared dark kit, on plain ink', () => {
    assert.match(view, /import '\.\.\/styles\/stage\.css'/)
    assert.match(view, /className=\{`artists-view ag jt-stage/)
    assert.match(css, /\.ag\.jt-stage \{ --ad-page: #111113;/)
  })
  it('no second copy of the pixel face or the inks', () => {
    for (const [name, text] of [['artists-grid.css', css], ['synced-picks.css', wallCss]] as const) {
      assert.doesNotMatch(text, /@font-face/, name)
      assert.doesNotMatch(text, /pixChicago/, name)
    }
  })
  it('no teal: the page, the wall and the Group Artists sheet', () => {
    for (const [name, text] of [['artists-grid.css', css], ['synced-picks.css', wallCss], ['artist-grouping.css', groupingCss], ['artists.css', read('styles/artists.css')]] as const) {
      assert.doesNotMatch(text, /#1f7a8c|#186475|\bteal\b/i, name)
    }
  })
  it('in a narrow window the letter rail has its own room: the names never run under it, and it starts under the two-line bar', () => {
    assert.match(view, /sort === 'az' && visible\.length > 0 \? ' ag--rail' : ''/)
    assert.match(css, /\.ag--tight\.ag--rail \.ag-sec\s*\{[^}]*padding-right:\s*46px/)
    assert.match(css, /\.ag--tight \.artists-az-anchor\s*\{[^}]*top:\s*90px/)
  })
  it('a flash is never cut short by an earlier one: typing in Find flashes the same artist on each key', () => {
    const flash = view.slice(view.indexOf('const flashCard = useCallback'), view.indexOf('const find = useFindState'))
    const clear = flash.indexOf('window.clearTimeout(flashTimers.current.get(el))')
    const add = flash.indexOf("el.classList.add('find-hit')")
    assert.ok(clear > 0 && add > clear, 'the earlier timer is cleared before the class goes on')
    assert.match(flash, /flashTimers\.current\.set\(el, window\.setTimeout\(\(\) => el\.classList\.remove\('find-hit'\), 1400\)\)/)
  })
  it('nothing brought into view lands under the slim bar, and the back-to-top button never sits on the rail', () => {
    assert.match(css, /\.ag-sec\s*\{[^}]*scroll-margin-top:\s*58px/)
    assert.match(css, /\.ag-sec \[data-artist-name\]\s*\{[^}]*scroll-margin-top:\s*64px/)
    assert.match(css, /\.ag--tight \.ag-sec \[data-artist-name\]\s*\{[^}]*scroll-margin-top:\s*90px/)
    assert.match(css, /\.ag--tight\.ag--rail \.scroll-top-btn\s*\{[^}]*right:\s*46px/)
  })
  it('the names in the index read down their columns', () => {
    assert.match(css, /\.ax-block \{[^}]*grid-auto-flow: column;/)
    assert.match(view, /gridTemplateRows: `repeat\(\$\{b\.rows\}, auto\)`/)
  })
  it('a window crossing a column breakpoint re-renders no tile and no chart row: the number of columns is one variable on the page', () => {
    // the page says how many columns; the sheet lays them out
    assert.match(view, /'--ax-cols': cols/)
    assert.equal((view.match(/--ax-cols/g) ?? []).length, 1, 'set once, on the page, not on every section')
    // the tiles are their own memo and are never told the columns
    const tiles = view.slice(view.indexOf('const SectionTiles = memo('), view.indexOf('const BlockCells = memo('))
    assert.ok(tiles.length > 0)
    assert.doesNotMatch(tiles, /\bcols\b/)
    // a block's cells are their own memo: a block whose artists did not change is not visited
    const cells = view.slice(view.indexOf('const BlockCells = memo('), view.indexOf('const SectionRows = memo('))
    assert.ok(cells.length > 0)
    assert.doesNotMatch(cells, /\bcols\b/)
    // the chart is cut nine to a column at every width, and the sheet sets its columns
    assert.match(view, /s\.chart \? chartBlocks\(rows\) : rowBlocks\(rows, cols, INDEX_MAX_ROWS\)/)
    assert.match(css, /\.ax-index--chart \{[^}]*grid-template-columns: repeat\(var\(--ax-cols, 3\), minmax\(0, 1fr\)\)/)
    assert.match(css, /\.ax-index--chart \.ax-block \{[^}]*grid-row: span 9;[^}]*grid-template-rows: subgrid/)
    // a section with no rows of names, and the chart, are not handed the columns at all
    assert.match(view, /cols=\{s\.chart \|\| s\.items\.length === s\.tiles \? 0 : cols\}/)
  })
})
