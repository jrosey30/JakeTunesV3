// THE ARTISTS LIST — pictures of the rebuilt page (Brief 275, 2026-12-24), for comparing against
// the approved drawing: open, A to Z (tiles, then the index of names), a row pointed at, Most
// played (the chart), and a filter typed.
//
// The fake main gives the page everything it can show, all made up from the synthetic library:
// ten favourites ("Your ten": the library's ten artists with the most albums), a month of plays
// for Heavy rotation (one artist under two spellings is the rule's own test, not this one's), and
// New in your library from the fixture's own dates. Photos are lib/art.mjs's (82% of artists).
//
// Run (pictures only, so jt-heavy or not does not matter):
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artists-list.mjs --label artists-list-1440 --shots
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artists-list.mjs --label artists-list-900 --shots --width 900 --height 700
// RIG_LIST_EMPTY_SLOT=1: favourite #7 is empty (the quiet tile that opens the picker).
// RIG_LIST_FILTER: the text typed into the filter (default "st").

const FILTER = process.env.RIG_LIST_FILTER || 'st'

export function setup(backend) {
  const names = backend.picks.artistNames
  const ten = names.slice(0, 10)
  if (process.env.RIG_LIST_EMPTY_SLOT === '1') ten[6] = null
  const favourites = () => ({
    ok: true,
    state: { kind: 'favorite-artists', values: ten, updatedAt: '2026-12-01T12:00:00.000Z', updatedBy: 'phone', pending: false, reachable: true, syncedAt: Date.now(), tailKnown: true },
  })
  const picksOf = (kind) => (kind === 'favorite-artists' ? favourites() : { ok: false, error: 'not in this scenario' })
  backend.override('syncedPicksGet', picksOf)
  backend.override('syncedPicksRefresh', picksOf)
  // The last 30 days: eight artists (the page shows six), none of them on the wall.
  const month = names.slice(12, 20).map((artist, i) => ({ artist, plays: 46 - i * 5 }))
  backend.override('getListeningMemory', () => ({ ok: true, insights: { topArtists7d: month.slice(0, 5), topArtists30d: month } }))
}

// What the page shows, read from the DOM (numbers for the report; the pictures are the proof).
const FACTS = `(() => {
  const root = document.querySelector('.artists-view')
  const q = (s, r = document) => [...r.querySelectorAll(s)]
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } }
  const cols = (el) => (el ? getComputedStyle(el).gridTemplateColumns.split(' ').length : 0)
  const clips = (el) => { const s = getComputedStyle(el); return s.overflowX !== 'visible' || s.overflowY !== 'visible' }
  const isCut = (el) => {
    const a = el.getBoundingClientRect()
    if (!a.width) return false
    if (clips(el) && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) return true
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      if (!clips(p)) continue
      const b = p.getBoundingClientRect()
      if (a.left < b.left - 1 || a.right > b.right + 1 || a.bottom > b.bottom + 1) return true
    }
    return a.right > root.getBoundingClientRect().right + 1
  }
  const cutNames = q('.ag-name, .ag-meta, .ax-name, .ax-count, .rk-name, .rk-note, .pd-name, .fav-name, .ag-title, .ag-h2 span').filter(isCut)
  const cut = cutNames.length
  const sec = q('.ag-sec')[0]
  const wall = document.querySelector('.fav-wall')
  const tiles = q('.fav-tile')
  const inWall = wall ? tiles.every((t) => { const a = t.getBoundingClientRect(), b = wall.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 && a.bottom <= b.bottom + 1 }) : null
  const capsFit = tiles.every((t) => { const c = t.querySelector('.fav-cap'); return !c || c.getBoundingClientRect().top >= t.getBoundingClientRect().top })
  return {
    page: getComputedStyle(root).backgroundColor,
    width: root.clientWidth,
    sideways: root.scrollWidth - root.clientWidth,
    title: document.querySelector('.ag-title')?.textContent,
    titleFont: getComputedStyle(document.querySelector('.ag-title')).fontFamily.split(',')[0],
    count: document.querySelector('.ag-count')?.textContent,
    wall: wall ? { columns: cols(wall), tiles: tiles.length, one: box(tiles[0]), two: box(tiles[1]), three: box(tiles[2]), inWall, capsFit } : null,
    heavy: q('.ag-shelf')[0] ? q('.rk-row', q('.ag-shelf')[0]).map((r) => r.querySelector('.rk-name').textContent + ' / ' + r.querySelector('.rk-note').textContent) : [],
    fresh: q('.ag-shelf')[1] ? q('.rk-row', q('.ag-shelf')[1]).map((r) => r.querySelector('.rk-name').textContent + ' / ' + r.querySelector('.rk-note').textContent) : [],
    pills: q('.ag-sorts .ag-sort').map((b) => b.textContent + (b.classList.contains('ag-sort--on') ? '*' : '')),
    bar: !!document.querySelector('.ag-bar'),
    firstSection: sec ? {
      head: sec.querySelector('.ag-h2, .ag-lab')?.textContent,
      tileColumns: cols(sec.querySelector('.ag-grid')),
      tiles: q('.ag-grid > *', sec).length,
      sub: sec.querySelector('.ax-sub')?.textContent ?? null,
      rowColumns: cols(sec.querySelector('.ax-block')),
      rows: q('.ax-block > *', sec).length,
      firstRows: q('.ax-block > *', sec).slice(0, 3).map((r) => r.textContent),
    } : null,
    sections: q('.ag-sec').length,
    tilesDrawn: q('.ag-card').length,
    rowsDrawn: q('.ax-row').length,
    rowPictures: q('.ax-row img').length,
    rail: !!document.querySelector('.artists-az-rail'),
    cut,
    cutWhich: cutNames.slice(0, 4).map((el) => el.className + ': ' + el.textContent),
    scrollTop: Math.round(root.scrollTop),
  }
})()`

const toSections = `(() => { const root = document.querySelector('.artists-view'); const s = document.querySelector('.ag-sorts'); root.scrollTop = s.offsetTop + s.offsetHeight + 4; return root.scrollTop })()`
const toTop = `(() => { document.querySelector('.artists-view').scrollTop = 0; return 0 })()`

export default async function artistsList(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('open', () => h.clickText('Artists', { within: '.sidebar', exact: true }), { expect: 'artists', shot: '01-open' })
  await h.settle(1200, 6000)   // the wall's and the shelves' pictures
  await h.screenshot('01-open-settled')
  h.note('open', await h.page(FACTS))

  // A to Z, scrolled to the letters: the slim bar, tiles, "A song or two", the rail
  await h.step('az', () => h.page(toSections), { nav: false })
  await h.settle(900, 5000)
  await h.screenshot('02-az')
  h.note('az', await h.page(FACTS))

  // point at a row of the index: it lights and the small ▶ appears
  await h.step('to-the-index', () => h.page(`(() => { const root = document.querySelector('.artists-view'); const sub = document.querySelector('.ag-sec .ax-sub'); if (!sub) return null; root.scrollTop += sub.getBoundingClientRect().top - root.getBoundingClientRect().top - 260; return root.scrollTop })()`), { nav: false })
  await h.settle(900, 5000)
  const row = await h.page(`(() => { const r = document.querySelectorAll('.ag-sec .ax-row')[1]; if (!r) return null; const b = r.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), name: r.querySelector('.ax-name').textContent } })()`)
  if (row) {
    await h.move(row.x, row.y)
    await h.settle(300, 2000)
    await h.screenshot('03-az-row-pointed-at')
    h.note('row', { ...row, play: await h.page(`(() => { const b = document.querySelector('.ag-sec .ax-row:hover .jt-play--overlay'); return b ? getComputedStyle(b).opacity : null })()`) })
    // a click on the row opens the artist's page; back returns to the same place
    const before = await h.page(`Math.round(document.querySelector('.artists-view').scrollTop)`)
    await h.step('row-opens', () => h.click({ selector: '.ag-sec .ax-row .ax-name', index: 1 }), { expect: 'artist:' })
    await h.settle(500, 4000)
    await h.step('back', () => h.clickText('Artists', { within: '.sidebar', exact: true }), { expect: 'artists' })
    await h.settle(600, 4000)
    h.note('back', { before, after: await h.page(`Math.round(document.querySelector('.artists-view').scrollTop)`) })
  }
  await h.move(720, 450)

  // Most played: the chart, from the top of the page and scrolled
  await h.step('top', () => h.page(toTop), { nav: false })
  await h.settle(400, 3000)
  await h.step('most-played', () => h.click({ selector: '.ag-sorts .ag-sort', text: 'Most played' }), { nav: false })
  await h.settle(1200, 6000)
  await h.screenshot('04-most-played')
  h.note('most-played', await h.page(FACTS))
  await h.step('most-played-scrolled', () => h.page(toSections), { nav: false })
  await h.settle(900, 5000)
  await h.screenshot('05-most-played-scrolled')
  h.note('chart', await h.page(`(() => {
    const q = (s) => [...document.querySelectorAll(s)]
    return {
      podium: q('.pd').map((p) => p.querySelector('.pd-rank').textContent + ' ' + p.querySelector('.pd-name').textContent + ' / ' + p.querySelector('.pd-plays').textContent),
      rowColumns: getComputedStyle(document.querySelector('.ax-index--chart .ax-block')).gridTemplateColumns.split(' ').length,
      firstRows: q('.ax-index--chart .rk-row').slice(0, 4).map((r) => r.querySelector('.rk-rank').textContent + ' ' + r.querySelector('.rk-name').textContent + ' / ' + r.querySelector('.rk-note').textContent),
      bar: !!document.querySelector('.ag-bar'),
    }
  })()`))

  // from the slim bar back to A to Z, then a filter typed
  await h.step('az-from-bar', () => h.click({ selector: '.ag-bar .ag-sort', text: 'A–Z' }), { nav: false })
  await h.settle(600, 4000)
  await h.step('top-again', () => h.page(toTop), { nav: false })
  await h.step('filter', () => h.page(`(() => {
    const input = document.querySelector('.ag-head .list-filter-input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(FILTER)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`), { nav: false })
  await h.settle(900, 5000)
  await h.screenshot('06-filter')
  h.note('filter', await h.page(FACTS))
}
