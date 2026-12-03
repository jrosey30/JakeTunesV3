// REGRESSION (Project Fluidity Step 2: destination identity and intent). Each part reproduces
// one defect from PROJECT-FLUIDITY.md and prints PASS or FAIL; the run's notes hold the details.
//
//   P1-2  playlist A → playlist B → Artists: the slide to Artists must run (it was lost after a
//         same-kind hop: discHandoff.ts kept A's identity).
//   P3-2  artist page (scrolled) → album → Back while the machine is busy for 700 ms: Back must still be a RETURN (no entrance
//         replay, the saved scroll position kept) and slide out to the right. The Back mark
//         lived on a 500 ms timer, so a slow frame turned Back into a fresh arrival.
//   P1-3  open an artist, search for that same artist and pick it (the page already showing),
//         open Albums, Back: Back lands on the artist and must NOT reopen the search (the
//         search return attached itself to the next unrelated page).
//   P0-4  Made for You → mix A → Made for You (sidebar) → mix B → Back → Back: must show mix A (the page
//         showed whichever mix was opened last). Then relaunch on a concert, on an iPod
//         playlist, on a mixtape and on a mix: each must reopen as itself (concert: "This live album
//         is no longer available."; iPod playlist, mixtape and mix: reopened elsewhere).
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/nav-identity.mjs
import { setup as ipodSetup } from './ipod-playlist-wrong-target.mjs'

const BUILT_IN = new Set(['Listen More Weekly', 'On Repeat', 'Recently Added', 'Recently Played', 'Top 25 Most Played', 'Starred', 'TikTok', 'Bandcamp', 'Savant', 'Top 1000'])
const TAPE = { id: 'rig-tape-1', title: 'Rig Tape One' }
const MIXES = [{ id: 'rig-mix-a', title: 'Rig Mix Alpha', subtitle: 'first' }, { id: 'rig-mix-b', title: 'Rig Mix Beta', subtitle: 'second' }]

export function setup(backend) {
  ipodSetup(backend)
  const { picks } = backend
  // Two mixes from homemini, ten songs each.
  backend.override('getMobileMixes', () => ({ ok: true, date: '2026-12-02', mixes: MIXES.map((m, i) => ({ ...m, trackIds: Array.from({ length: 10 }, (_, k) => 100 + i * 10 + k) })) }))
  // One mixtape on the shelf (added 2026-12-02, Step 3: the relaunch case the first run lacked).
  const tapeIds = picks.firstTrackIds.filter((id) => id !== 0).slice(0, 4)
  backend.override('listMixtapes', () => ({ ok: true, mixtapes: [{ ...TAPE, commentary: '', tracks: tapeIds, tapeLength: 60, sideA: [], sideB: [], linerNotes: [], createdAt: '2026-11-01T00:00:00.000Z' }] }))
  // One declared concert: a whole album of the fixture.
  const a = picks.liveAlbum
  if (a) {
    const key = `${a.artist}|||${a.album}`
    const total = a.cues.reduce((n, c) => n + c.durationMs, 0)
    backend.override('loadLiveSets', () => ({ ok: true, sets: { [key]: { mergedTrackId: a.trackIds[0], cues: a.cues, totalDurationMs: total, createdAt: '2026-01-01T00:00:00.000Z' } } }))
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function navIdentity(h) {
  const { picks } = h.backend
  const results = {}
  const say = (name, pass, detail) => { results[name] = { pass, ...detail }; console.log(`${name}: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(detail)}`) }
  const side = (text, exact = true) => () => h.clickText(text, { within: '.sidebar', exact })
  const back = () => h.key('[', ['meta'])
  const kinds = (rec) => (rec.motion?.transitions || []).map((t) => t.kind)
  const navOf = (rec) => (rec.nav || [])[0] || null
  await h.move(720, 450)
  await h.settle(400, 3000)

  // ── P1-2: the slide after a same-kind hop ──
  const labels = await h.page(`Array.from(document.querySelectorAll('.sidebar .sidebar-item')).map((e) => (e.textContent || '').replace(/\\s+/g, ' ').trim())`)
  const pls = picks.playlistsBySize.filter((p) => /^pl-/.test(p.id) && labels.includes(p.name) && !BUILT_IN.has(p.name) && !/^Best of \d{4}$/.test(p.name))
  const [A, B] = pls
  await h.step('P1-2 songs', side('Songs'), { expect: 'songs' })
  await h.step('P1-2 playlist A', side(A.name), { expect: 'playlist:' })
  const control = await h.step('P1-2 artists (from one playlist)', side('Artists'), { expect: 'artists' })
  await h.step('P1-2 songs again', side('Songs'), { expect: 'songs' })
  await h.step('P1-2 playlist A again', side(A.name), { expect: 'playlist:' })
  await h.step('P1-2 playlist B', side(B.name), { expect: 'playlist:' })
  const hop = await h.step('P1-2 artists (after A → B)', side('Artists'), { expect: 'artists' })
  say('P1-2', kinds(hop).includes('slide-in'), { control: kinds(control), afterSameKindHop: kinds(hop) })

  // ── P3-2: Back on a busy machine ──
  // The artist page: its scroll is the shared scroll memory (useScrollPersistence), which a fresh
  // arrival forgets, and it has an entrance (the sections rise in) that a return skips.
  const scroller = `(() => {
    const view = document.querySelector('.main-content-view:not(.main-content-view--parked):not([style*="display: none"])')
    return view && [...view.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 600 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))
  })()`
  await h.step('P3-2 artists', side('Artists'), { expect: 'artists' })
  await h.step('P3-2 artist', () => h.click({ selector: '.ag-name', text: picks.topArtists[0].name }), { expect: 'artist:' })
  const scrolled = await h.page(`(() => { const el = ${scroller}; if (!el) return null; el.scrollTop = Math.min(1200, el.scrollHeight - el.clientHeight - 10); return Math.round(el.scrollTop) })()`)
  await sleep(400)
  await h.step('P3-2 album', () => h.click({ selector: '.ad-cover-title' }), { expect: 'album:' })
  // A slow frame right as Back starts: 700 ms of work in the next animation frame (a busy
  // machine, a big layout, a save). Installed in the page so it lands after the keypress.
  await h.page(`window.addEventListener('keydown', (e) => { if (e.metaKey && e.key === '[') requestAnimationFrame(() => { const t = performance.now(); while (performance.now() - t < 700) {} }) }, { capture: true, once: true })`)
  const busyBack = await h.step('P3-2 back (busy)', back, { expect: 'artist:' })
  const bn = navOf(busyBack)
  const restoredTop = await h.page(`(() => { const el = ${scroller}; return el ? Math.round(el.scrollTop) : null })()`)
  // Compared with the position the app itself remembered (nav.scroll.saved): content that loads
  // above after the scroll moves it (the browser keeps what you see in place), so it can differ
  // from the number this scenario scrolled to.
  const remembered = bn?.scroll?.saved ?? null
  say('P3-2', !!bn && bn.kind === 'return' && remembered !== null && remembered > 0 && restoredTop !== null && Math.abs(restoredTop - remembered) < 4 && kinds(busyBack).includes('slide-out') && !(busyBack.motion?.fades || []).some((f) => f.nav !== 'return' && !f.slide), {
    arrival: bn?.kind ?? null, scrolledTo: scrolled, remembered, scrollAfterBack: restoredTop, motion: kinds(busyBack), fades: (busyBack.motion?.fades || []).map((f) => `${f.name}${f.nav ? ' ' + f.nav : ''}`),
  })

  // ── P1-3: a search that opened the page already showing ──
  const artist = picks.topArtists[0].name
  await h.step('P1-3 artists', side('Artists'), { expect: 'artists' })
  await h.step('P1-3 artist', () => h.click({ selector: '.ag-name', text: artist }), { expect: 'artist:' })
  await h.focus({ selector: '.search-input' })
  // On a page with its own filter the box starts as "This page"; pick JakeTunes (the whole library).
  if (await h.page(`!!document.querySelector('.search-scope-btn')`)) await h.click({ selector: '.search-scope-btn', text: 'JakeTunes' })
  await h.type(artist, { gapMs: 20 })
  // the ARTIST row (a song can have the same title, and picking a song plays it)
  await h.waitFor(`[...document.querySelectorAll('.search-panel .search-panel-row--artist .search-panel-row-title')].some((e) => e.textContent.trim() === ${JSON.stringify(artist)})`, { what: 'the artist in the search results' })
  await h.step('P1-3 pick the same artist', () => h.click({ selector: '.search-panel .search-panel-row--artist .search-panel-row-title', text: artist }), { nav: false })
  await h.step('P1-3 albums', side('Albums'), { expect: 'albums' })
  await h.step('P1-3 back', back, { expect: 'artist:' })
  await sleep(300)
  const searchOpen = await h.page(`!!document.querySelector('.search-panel:not(.search-panel--scope-only) .search-panel-row')`)
  say('P1-3', !searchOpen, { searchReopened: searchOpen })
  if (searchOpen) { await h.key('Escape'); await sleep(200) }

  // ── P0-4 (a): Back to a mix shows that mix ──
  await h.step('P0-4 made for you', side('Made for You'), { expect: 'made-for-you' })
  await h.waitFor(`[...document.querySelectorAll('.home-mixes-row *')].some((e) => e.textContent.trim() === ${JSON.stringify(MIXES[0].title)})`, { what: 'the mix cards', timeout: 8000 })
  await h.step('P0-4 mix A', () => h.clickText(MIXES[0].title, { within: '.home-mixes-row' }), { expect: 'mix-detail' })
  await h.step('P0-4 made for you again', side('Made for You'), { expect: 'made-for-you' })   // a new entry: history keeps mix A behind it
  await h.step('P0-4 mix B', () => h.clickText(MIXES[1].title, { within: '.home-mixes-row' }), { expect: 'mix-detail' })
  await h.step('P0-4 back to made for you', back, { expect: 'made-for-you' })
  await h.step('P0-4 back to mix A', back, { expect: 'mix-detail' })
  const mixShown = await h.page(`(() => { const v = document.querySelector('.main-content-view:not(.main-content-view--parked):not([style*="display: none"])'); return v ? (v.textContent || '').includes(${JSON.stringify(MIXES[0].title)}) ? 'A' : (v.textContent || '').includes(${JSON.stringify(MIXES[1].title)}) ? 'B' : null : null })()`)
  say('P0-4 back to mix', mixShown === 'A', { shown: mixShown })

  // ── P0-4 (b): relaunch reopens the page as itself ──
  const pageText = () => h.page(`(() => { const v = document.querySelector('.main-content-view:not(.main-content-view--parked):not([style*="display: none"])'); return v ? (v.textContent || '').replace(/\\s+/g, ' ').slice(0, 400) : '' })()`)
  const relaunchOn = async (name, open, isIt) => {
    await open()
    await h.settle(600, 5000)
    await sleep(800)   // the page save waits 500 ms
    const before = await pageText()
    await h.relaunch()
    await sleep(500)
    const after = await pageText()
    const view = h.backend.uiState().currentView
    say(`P0-4 relaunch ${name}`, isIt(after), { savedView: view, before: before.slice(0, 80), after: after.slice(0, 120) })
  }
  if (picks.liveAlbum) {
    await relaunchOn('concert', async () => {
      await h.step('P0-4 live albums', side('Live Albums'), { expect: 'concerts' })
      await h.step('P0-4 concert', () => h.click({ selector: '.concert-row' }), { expect: 'concert-detail' })
    }, (t) => !/no longer available/i.test(t) && t.includes(picks.liveAlbum.artist))
  }
  await relaunchOn('iPod playlist', async () => {
    await h.waitFor(`!!document.querySelector('.sidebar-ipod-disclosure[aria-label*="Rig iPod"]')`, { timeout: 8000, what: 'the iPod row' })
    const shown = `[...document.querySelectorAll('.sidebar .sidebar-item')].some((e) => e.textContent.includes('Rig Playlist A'))`
    if (!(await h.page(shown))) await h.click({ selector: '.sidebar-ipod-disclosure[aria-label*="Rig iPod"]' })
    await h.waitFor(shown, { what: 'the iPod playlists' })
    await h.step('P0-4 iPod playlist A', side('Rig Playlist A', false), { expect: 'ipod-playlist' })
  }, (t) => t.includes('Rig Playlist A'))
  await relaunchOn('mixtape', async () => {
    await h.waitFor(`[...document.querySelectorAll('.sidebar .sidebar-item')].some((e) => e.textContent.includes(${JSON.stringify(TAPE.title)}))`, { timeout: 8000, what: 'the mixtape in the sidebar' })
    await h.step('P0-4 mixtape', side(TAPE.title, false), { expect: 'mixtape-detail' })
  }, (t) => t.includes(TAPE.title) && !/isn.t on the shelf/i.test(t))
  await relaunchOn('mix', async () => {
    await h.step('P0-4 made for you (relaunch)', side('Made for You'), { expect: 'made-for-you' })
    await h.waitFor(`[...document.querySelectorAll('.home-mixes-row *')].some((e) => e.textContent.trim() === ${JSON.stringify(MIXES[1].title)})`, { what: 'the mix cards', timeout: 8000 })
    await h.step('P0-4 mix B (relaunch)', () => h.clickText(MIXES[1].title, { within: '.home-mixes-row' }), { expect: 'mix-detail' })
  }, (t) => t.includes(MIXES[1].title))

  h.note('navIdentity', results)
  const failed = Object.entries(results).filter(([, r]) => !r.pass).map(([n]) => n)
  console.log(failed.length ? `NAV IDENTITY: ${failed.length} FAIL (${failed.join(', ')})` : 'NAV IDENTITY: ALL PASS')
}
