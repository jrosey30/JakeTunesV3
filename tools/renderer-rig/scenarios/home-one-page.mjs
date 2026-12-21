// Home and Made for You are one page (2026-12-21; Jake: "home and made for you need to be remarried
// and watered down slightly"): the rows in order, the month row on one line that scrolls sideways and
// opens its playlist, and neither Made for You nor the months in the sidebar. --shots takes pictures.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/home-one-page.mjs --shots
const MONTHS = ['2025-11', '2025-12', ...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`), '2027-01']
const MIXES = ['Rig Mix Alpha', 'Rig Mix Beta', 'Rig Mix Gamma', 'Rig Mix Delta', 'Rig Mix Epsilon'].map((title, i) => ({ id: `rig-mix-${i}`, title, subtitle: '', trackIds: Array.from({ length: 10 }, (_, k) => 100 + i * 10 + k) }))

export function setup(backend) {
  const at = Date.now()
  backend.override('getReleaseMonths', () => ({ ok: true, v: 1, builtAt: new Date(at).toISOString(), from: 2025, pending: 0, months: MONTHS,
    tracks: MONTHS.flatMap((ym, i) => Array.from({ length: 8 }, (_, k) => [String(200 + i * 10 + k), ym, `${ym}-15`, 'mb'])) }))
  backend.override('getMobileMixes', () => ({ ok: true, date: '2026-12-21', mixes: MIXES }))
  const items = Array.from({ length: 10 }, (_, i) => ({ id: 400 + i, plays: 20 - i }))
  backend.override('homeShelvesGet', () => ({ ok: true, state: { source: 'homemini', reachable: true, fetchedAt: at, doc: { listenMore: null, listeningALot: items, onRepeat: items.map((x) => x.id), recentlyAdded: [] } } }))
}

const titles = `[...document.querySelectorAll('.home-view .home-section-title')].map((e) => e.textContent.trim())`
const side = `[...document.querySelectorAll('.sidebar .sidebar-item, .sidebar .sidebar-section-title')].map((e) => e.textContent.trim())`
const row = `(() => { const r = document.querySelector('.home-month-row .home-card-row'); const c = [...r.children].map((e) => e.getBoundingClientRect()); return {
  names: [...r.querySelectorAll('.home-album-title')].map((e) => e.textContent.trim()), oneLine: new Set(c.map((b) => Math.round(b.top))).size === 1,
  scrolls: r.scrollWidth > r.clientWidth, visible: c.filter((b) => b.right <= r.getBoundingClientRect().right).length } })()`
const sideways = `(() => { const v = document.querySelector('.home-view'); return v.scrollWidth <= v.clientWidth + 1 })()`

export default async function homeOnePage(h) {
  await h.clickText('Home', { within: '.sidebar', exact: true })
  await h.waitFor(`!!document.querySelector('.home-month-row') && !!document.querySelector('.home-mixes')`, { timeout: 8000, what: 'the mixtapes and the month row' })
  await h.settle()
  const seen = { titles: await h.page(titles), row: await h.page(row), pageFits: await h.page(sideways) }
  const s = await h.page(side)
  seen.sidebarClean = !s.some((t) => t === 'Made for You' || /^(January|December) 20\d\d$/.test(t) || /^20\d\d$/.test(t))
  await h.screenshot('home-top')
  await h.page(`document.querySelector('.home-month-row').scrollIntoView({ block: 'center' })`)
  await h.settle()
  await h.screenshot('home-months')
  await h.page(`(() => { const r = document.querySelector('.home-month-row .home-card-row'); r.scrollLeft = r.scrollWidth })()`)
  await h.settle()
  await h.clickText('Earlier Years', { within: '.home-month-row' })
  await h.settle()
  seen.earlier = (await h.page(titles)).includes('2025')
  seen.below = await h.page(`(() => { const v = document.querySelector('.home-view'); const s = [...v.querySelectorAll('.home-section')]; return s.map((e) => [e.getAttribute('aria-label') ?? e.className, Math.round(e.getBoundingClientRect().top), getComputedStyle(e).opacity]) })()`)
  await new Promise((r) => setTimeout(r, 1500))
  await h.screenshot('home-earlier')
  await h.page(`(() => { const r = document.querySelector('.home-month-row .home-card-row'); r.scrollLeft = 0 })()`)
  await h.settle()
  await h.clickText('December 2026', { within: '.home-month-row' })
  await h.waitFor(`!document.querySelector('.home-month-row')`, { timeout: 5000, what: 'the month\'s playlist' }).catch(() => {})
  await h.settle()
  seen.opened = await h.page(`!document.querySelector('.home-month-row') && document.body.textContent.includes('December 2026')`)
  await h.screenshot('month-open')
  const order = ['On Repeat', 'New Music, Month by Month', 'Recently Added']
  const at = order.map((t) => seen.titles.indexOf(t))
  const mixAt = seen.titles.findIndex((t) => t === 'Your Mixes' || t === 'Mixtapes')
  const pass = mixAt >= 0 && mixAt < at[0] && at[0] < at[1] && at[1] < at[2] && !seen.titles.includes('Listen More') &&
    seen.row.names[0] === 'January 2027' && seen.row.names[1] === 'December 2026' && seen.row.names.at(-1) === 'Earlier Years' &&
    seen.row.oneLine && seen.row.scrolls && seen.row.visible === 5 && seen.pageFits && seen.sidebarClean && seen.earlier && seen.opened
  h.note('homeOnePage', { pass, ...seen })
  console.log(`home one page: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(seen)}`)
}
