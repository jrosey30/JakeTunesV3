// ARTISTS LAZY — the Artists page draws real cards near the view first and the rest after
// (Project Fluidity Step 4b, artistsLazy.ts). This checks what a person would notice, on any build:
//
//   return     scrolled deep, to Songs, back through the sidebar: the same artist at the top, the
//              same distance into its card (both on the first frame and once settled)
//   relaunch   the same, across a relaunch
//   az         the A–Z rail pressed at once after opening (while the rest is still being drawn):
//              the letter's cards on screen, no stand-in in view
//   jump       a scrollbar-style jump to 80% at once after opening: no stand-in in view a frame later
//   find       ⌘F for an artist near the end, at once after opening: its card is found and flashed
//   shots      the same artists brought to the top (scrollIntoView) on both builds, once everything
//              is drawn: screenshots to compare pixel by pixel
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artists-lazy.mjs --label <label>
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ROOT = '.artists-view'
const J = JSON.stringify

/** In the page: the artist whose card is at the top of the view, and how far the view is past its top. */
const TOP_CARD = `(() => {
  const root = document.querySelector(${J(ROOT)}); if (!root) return null
  const y = root.getBoundingClientRect().top
  let best = null
  for (const sec of root.querySelectorAll(':scope > .ag-sec')) {
    const r = sec.getBoundingClientRect(); if (r.bottom <= y || r.top > y + root.clientHeight) continue
    for (const c of sec.querySelectorAll(':scope > .ag-grid > *, :scope > .ax-index > .ax-block > *')) {
      const cr = c.getBoundingClientRect()
      if (cr.bottom > y) { best = { artist: c.getAttribute('data-artist-name'), standIn: c.matches('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand'), offset: Math.round(y - cr.top), section: sec.querySelector('h2')?.firstChild?.textContent?.trim() }; break }
    }
    if (best) break
  }
  return best
})()`
/** Stand-ins and real cards inside the view right now. */
const IN_VIEW = `(() => {
  const root = document.querySelector(${J(ROOT)}); if (!root) return null
  const r = root.getBoundingClientRect(); let standIns = 0, cards = 0
  for (const c of root.querySelectorAll('.ag-grid > *, .ax-block > *')) { const cr = c.getBoundingClientRect(); if (cr.bottom < r.top || cr.top > r.bottom) continue; if (c.matches('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand')) standIns++; else cards++ }
  return { standIns, cards, top: Math.round(root.scrollTop) }
})()`
const ALL_DRAWN = `document.querySelectorAll('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand').length === 0`
const nextFrame = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`

export default async function artistsLazy(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  const out = {}
  const openArtists = async () => { await h.clickText('Artists', { within: '.sidebar', exact: true }) }
  const toSongs = async () => { await h.clickText('Songs', { within: '.sidebar', exact: true }); await h.waitFor(`!document.querySelector(${J(ROOT)})`, { timeout: 5000, what: 'Artists gone' }); await h.settle(400, 3000) }
  const firstFrameTop = async () => {
    // poll until the Artists page exists, then read the top card in that same frame
    for (let i = 0; i < 200; i++) {
      const t = await h.page(`document.querySelector(${J(ROOT)}) ? ${TOP_CARD} : null`)
      if (t) return t
      await sleep(5)
    }
    return null
  }

  // ── return: deep, away, back ──
  await openArtists()
  await h.waitFor(ALL_DRAWN, { timeout: 15000, what: 'every card drawn' })
  await h.settle(500, 4000)
  const max = await h.page(`(() => { const el = document.querySelector(${J(ROOT)}); return el.scrollHeight - el.clientHeight })()`)
  // an artist near the end, for ⌘F later (named while every card is drawn)
  const findTarget = await h.page(`(() => { const cards = [...document.querySelectorAll(${J(ROOT)} + ' > .ag-sec [data-artist-name]')]; return cards[Math.floor(cards.length * 0.93)].getAttribute('data-artist-name') })()`)
  await h.scrollTo(ROOT, { top: Math.round(max * 0.62) })
  await sleep(300)
  await h.wheel({ x: 900, y: 500 }, { deltaY: -40, ticks: 2, gapMs: 30, precise: true })   // a real scroll, so the place is remembered
  await sleep(900)
  const left = await h.page(TOP_CARD)
  await toSongs()
  await openArtists()
  const back1 = await firstFrameTop()
  await h.settle(500, 5000)
  const back2 = await h.page(TOP_CARD)
  out.return = { left, firstFrame: back1, settled: back2, same: !!left && !!back2 && left.artist === back2.artist && Math.abs(left.offset - back2.offset) <= 2 && back1?.artist === left.artist }
  console.log(`ARTISTS LAZY return: ${J(out.return)}`)

  // ── relaunch ──
  await h.relaunch()
  await h.waitFor(`!!document.querySelector(${J(ROOT)})`, { timeout: 8000, what: 'Artists after relaunch' })
  await h.settle(800, 6000)
  const afterRelaunch = await h.page(TOP_CARD)
  out.relaunch = { left: back2, after: afterRelaunch, same: !!back2 && !!afterRelaunch && back2.artist === afterRelaunch.artist && Math.abs(back2.offset - afterRelaunch.offset) <= 2 }
  console.log(`ARTISTS LAZY relaunch: ${J(out.relaunch)}`)

  // ── az, jump, find: at once after opening ──
  await h.scrollTo(ROOT, { top: 0 }); await sleep(900)
  await toSongs()
  await openArtists()
  await h.waitFor(`!!document.querySelector('.artists-az-letter')`, { timeout: 5000, what: 'the A–Z rail' })
  await h.page(`(() => { const b = [...document.querySelectorAll('.artists-az-letter')].find((x) => x.textContent === 'S' && !x.disabled); b && b.click() })()`)
  await h.page(nextFrame)
  const az = await h.page(IN_VIEW)
  const azTop = await h.page(TOP_CARD)
  out.az = { ...az, topSection: azTop?.section ?? null }
  console.log(`ARTISTS LAZY az: ${J(out.az)}`)

  await toSongs(); await openArtists()
  await h.waitFor(`!!document.querySelector(${J(ROOT)})`, { timeout: 5000, what: 'Artists' })
  await h.scrollTo(ROOT, { ratio: 0.8 })
  await h.page(nextFrame)
  out.jump = await h.page(IN_VIEW)
  console.log(`ARTISTS LAZY jump: ${J(out.jump)}`)

  await toSongs(); await openArtists()
  await h.waitFor(`!!document.querySelector(${J(ROOT)})`, { timeout: 5000, what: 'Artists' })
  const target = findTarget
  await h.key('f', ['meta'])
  await sleep(150)
  await h.type(String(target), { gapMs: 10 })
  await sleep(400)
  // the card asked for (earlier matches while typing flash too): flashed, and in view
  out.find = await h.page(`(() => { const root = document.querySelector(${J(ROOT)}); const hit = root.querySelector(':scope > .ag-sec [data-artist-name="' + CSS.escape(${J(target)}) + '"]'); if (!hit) return { flashed: false, drawn: false }; const r = hit.getBoundingClientRect(), rr = root.getBoundingClientRect(); return { flashed: hit.classList.contains('find-hit'), drawn: true, inView: r.top >= rr.top - 2 && r.bottom <= rr.bottom + 2 } })()`)
  out.find.wanted = target
  console.log(`ARTISTS LAZY find: ${J(out.find)}`)
  await h.key('Escape')
  await sleep(300)

  // ── shots: the same artists at the top, everything drawn ──
  await h.waitFor(ALL_DRAWN, { timeout: 15000, what: 'every card drawn' })
  await h.settle(500, 4000)
  // Lay every section out once (a pass down the whole page, a screen at a time), so the heights
  // above any artist are real heights on both builds: the comparison is then of what is drawn,
  // not of where estimated heights put a fraction of a pixel.
  await h.page(`(async () => { const el = document.querySelector(${J(ROOT)}); const f = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); for (let y = 0; y <= el.scrollHeight; y += el.clientHeight) { el.scrollTop = y; await f() } el.scrollTop = 0; await f() })()`)
  await sleep(500)
  const names = await h.page(`(() => { const cards = [...document.querySelectorAll(${J(ROOT)} + ' > .ag-sec [data-artist-name]')]; return [0.1, 0.35, 0.6, 0.85, 0.98].map((f) => cards[Math.floor(cards.length * f)].getAttribute('data-artist-name')) })()`)
  out.shots = []
  for (const [i, name] of names.entries()) {
    await h.page(`(() => { const c = document.querySelector(${J(ROOT)} + ' > .ag-sec [data-artist-name="' + CSS.escape(${J(name)}) + '"]'); c.scrollIntoView({ block: 'start' }) })()`)
    await sleep(500)
    await h.page(`(() => { const c = document.querySelector(${J(ROOT)} + ' > .ag-sec [data-artist-name="' + CSS.escape(${J(name)}) + '"]'); c.scrollIntoView({ block: 'start' }) })()`)
    await h.move(5, 5)
    // photos arrive on their own clock: shoot once every card in view has settled (same photos, all
    // loaded, unchanged for 800 ms), so two builds are compared on layout, not on arrival times
    let last = ''
    let same = 0
    for (let k = 0; k < 60 && same < 8; k++) {
      await sleep(100)
      const sig = await h.page(`(() => { const root = document.querySelector(${J(ROOT)}); const rr = root.getBoundingClientRect(); const parts = []; for (const c of root.querySelectorAll('[data-artist-name]')) { const r = c.getBoundingClientRect(); if (r.bottom < rr.top || r.top > rr.bottom) continue; const img = c.querySelector('img'); parts.push(img ? (img.complete && img.naturalWidth ? 'i' : 'p') : 'n') } return parts.includes('p') ? 'loading' : parts.join('') })()`)
      same = sig !== 'loading' && sig === last ? same + 1 : 0
      last = sig
    }
    await h.screenshot(`artists-at-${i + 1}`)
    out.shots.push({ name, top: await h.page(TOP_CARD) })
  }
  const verdict = {
    return: out.return.same ? 'SAME ARTIST' : 'MOVED',
    relaunch: out.relaunch.same ? 'SAME ARTIST' : 'MOVED',
    az: out.az.standIns === 0 && out.az.cards > 0 ? `CARDS (${out.az.topSection})` : `STAND-INS ${out.az.standIns}`,
    jump: out.jump.standIns === 0 && out.jump.cards > 0 ? 'CARDS' : `STAND-INS ${out.jump.standIns}`,
    find: out.find.flashed && out.find.inView ? 'FOUND' : 'MISSED',
  }
  h.note('artistsLazy', { out, verdict })
  console.log(`ARTISTS LAZY VERDICT: ${J(verdict)}`)
}
