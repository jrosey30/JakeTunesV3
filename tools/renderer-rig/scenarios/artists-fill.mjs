// ARTISTS FILL — the hand on the Artists page while its cards are still being drawn (Project
// Fluidity Step 5 check of Step 4b's progressive drawing). Each case starts the moment the page
// appears, before the background drawing has finished:
//
//   flick     a fast trackpad flick (precise deltas, ~12,000 px in ~0.3 s), then a fast one back:
//             every frame, how many stand-ins were inside the view (must be 0), and the frames
//   end       the End key, then Home: stand-ins in view a frame later (0)
//   tab       focus the first card, Tab 40 times fast: focus moves card to card in page order, no
//             card skipped, never lost to <body>
//   az        the A–Z rail: M, T, B, 150 ms apart: each lands with its letter at the top and no
//             stand-in in view
//
// Run: npm run rig -- --library 50k --scenario tools/renderer-rig/scenarios/artists-fill.mjs --label <label>
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ROOT = '.artists-view'
const J = JSON.stringify

// Every frame: stand-ins whose cells are inside the view (the page's own grid only).
const WATCH = `(() => {
  const root = document.querySelector(${J(ROOT)}); window.__rigFill = { frames: 0, worst: 0, framesWithStandIns: 0, stop: false }
  const tick = () => {
    const w = window.__rigFill; if (w.stop) return
    const r = root.getBoundingClientRect(); let n = 0
    for (const c of root.querySelectorAll('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand')) { const cr = c.getBoundingClientRect(); if (cr.bottom > r.top && cr.top < r.bottom) n++ }
    w.frames++; if (n) { w.framesWithStandIns++; w.worst = Math.max(w.worst, n) }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})()`
const STOP = `(() => { const w = window.__rigFill; w.stop = true; return { frames: w.frames, framesWithStandIns: w.framesWithStandIns, worst: w.worst, standInsLeft: document.querySelectorAll('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand').length } })()`
const IN_VIEW = `(() => { const root = document.querySelector(${J(ROOT)}); const r = root.getBoundingClientRect(); let s = 0, c = 0; for (const e of root.querySelectorAll('.ag-grid > *, .ax-block > *')) { const er = e.getBoundingClientRect(); if (er.bottom < r.top || er.top > r.bottom) continue; if (e.matches('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand')) s++; else c++ } return { standIns: s, cards: c } })()`
// the letter of the first card in view (a section's top sits on the previous section's bottom)
const TOP_SECTION = `(() => { const root = document.querySelector(${J(ROOT)}); const y = root.getBoundingClientRect().top; for (const s of root.querySelectorAll(':scope > .ag-sec')) { const r = s.getBoundingClientRect(); if (r.bottom <= y || r.top > y + root.clientHeight) continue; for (const c of s.querySelectorAll(':scope > .ag-grid > *, :scope > .ax-index > .ax-block > *')) { if (c.getBoundingClientRect().bottom > y) return s.getAttribute('data-letter') } } return null })()`

export default async function artistsFill(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  const out = {}
  const reopen = async () => {
    await h.clickText('Songs', { within: '.sidebar', exact: true })
    await h.waitFor(`!document.querySelector(${J(ROOT)})`, { timeout: 5000, what: 'Artists gone' })
    await h.settle(400, 3000)
    await h.clickText('Artists', { within: '.sidebar', exact: true })
    await h.waitFor(`!!document.querySelector(${J(ROOT)} + ' .ag-sec')`, { timeout: 8000, what: 'Artists' })
    await h.page(`(${J(ROOT)}, document.querySelector(${J(ROOT)}).scrollTop = 0)`)
    return h.page(`document.querySelectorAll('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand').length`)
  }
  const box = async () => h.page(`(() => { const r = document.querySelector(${J(ROOT)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)

  // ── flick ──
  {
    const standInsAtStart = await reopen()
    const b = await box()
    await h.page(WATCH)
    const rec = await h.step('flick', async () => {
      for (let i = 0; i < 40; i++) { await h.wheel(b, { deltaY: -300, ticks: 1, gapMs: 0, precise: true }); await sleep(8) }
      await sleep(120)
      for (let i = 0; i < 40; i++) { await h.wheel(b, { deltaY: 300, ticks: 1, gapMs: 0, precise: true }); await sleep(8) }
      await sleep(200)
    }, { nav: false, quietMs: 50 })
    const w = await h.page(STOP)
    out.flick = { standInsAtStart, ...w, framesDropped: rec.frames?.dropped, worstGapMs: rec.frames?.worstGapMs, longestFrame: rec.loaf?.maxMs ?? 0 }
    console.log(`ARTISTS FILL flick: ${J(out.flick)}`)
  }

  // ── End, then Home ──
  {
    const standInsAtStart = await reopen()
    const b = await box()
    await h.move(b.x, b.y)
    await h.page(`document.querySelector(${J(ROOT)}).focus({ preventScroll: true })`)
    await h.page(`(() => { const el = document.querySelector(${J(ROOT)}); el.tabIndex = -1; el.focus({ preventScroll: true }) })()`)
    // End and Home scroll smoothly: watch every frame of it, then wait for the page to stop
    const STILL = `new Promise((res) => { const el = document.querySelector(${J(ROOT)}); let last = -1, same = 0; const f = () => { if (el.scrollTop === last) same++; else { same = 0; last = el.scrollTop } if (same >= 6) res(Math.round(el.scrollTop)); else requestAnimationFrame(f) }; requestAnimationFrame(f) })`
    await h.page(WATCH)
    await h.key('End')
    const endTop = await h.page(STILL)
    const atEnd = await h.page(IN_VIEW)
    const max = await h.page(`(() => { const el = document.querySelector(${J(ROOT)}); return Math.round(el.scrollHeight - el.clientHeight) })()`)
    await h.key('Home')
    const homeTop = await h.page(STILL)
    const atHome = await h.page(IN_VIEW)
    const during = await h.page(STOP)
    await h.page(`document.querySelector(${J(ROOT)}).removeAttribute('tabindex')`)
    out.end = { standInsAtStart, endTop, max, homeTop, atEnd, atHome, framesWithStandIns: during.framesWithStandIns, frames: during.frames }
    console.log(`ARTISTS FILL end: ${J(out.end)}`)
  }

  // ── End once the page has finished drawing and laying out (a few seconds after opening) ──
  {
    await reopen()
    await h.waitFor(`document.querySelectorAll('.ag-card-ph, .ax-row-ph, .rk-row-ph, .pd-stand').length === 0`, { timeout: 15000, what: 'every card drawn' })
    await sleep(4000)
    const STILL = `new Promise((res) => { const el = document.querySelector(${J(ROOT)}); let last = -1, same = 0; const f = () => { if (el.scrollTop === last) same++; else { same = 0; last = el.scrollTop } if (same >= 6) res(Math.round(el.scrollTop)); else requestAnimationFrame(f) }; requestAnimationFrame(f) })`
    await h.page(`(() => { const el = document.querySelector(${J(ROOT)}); el.tabIndex = -1; el.focus({ preventScroll: true }) })()`)
    const maxBefore = await h.page(`(() => { const el = document.querySelector(${J(ROOT)}); return Math.round(el.scrollHeight - el.clientHeight) })()`)
    await h.key('End')
    const endTop = await h.page(STILL)
    const max = await h.page(`(() => { const el = document.querySelector(${J(ROOT)}); return Math.round(el.scrollHeight - el.clientHeight) })()`)
    await h.page(`document.querySelector(${J(ROOT)}).removeAttribute('tabindex')`)
    out.endLater = { maxBefore, endTop, max }
    console.log(`ARTISTS FILL end-later: ${J(out.endLater)}`)
  }

  // ── Tab through the cards ──
  {
    const standInsAtStart = await reopen()
    await h.page(`document.querySelector(${J(ROOT)} + ' > .ag-sec [data-artist-name]').focus()`)
    const seen = []
    for (let i = 0; i < 40; i++) {
      await h.key('Tab')
      await sleep(15)
      seen.push(await h.page(`(() => { const a = document.activeElement; const card = a && a.closest && a.closest('[data-artist-name]'); return a === document.body ? '<body>' : card ? (card.closest('.ag-sec') ? card.getAttribute('data-artist-name') : 'shelf:' + card.getAttribute('data-artist-name')) : (a.className || a.tagName) })()`))
    }
    // the page's own order: every card in the A–Z sections, after the first
    const order = await h.page(`[...document.querySelectorAll(${J(ROOT)} + ' > .ag-sec [data-artist-name]')].map((c) => c.getAttribute('data-artist-name'))`)
    const cardsSeen = seen.filter((s) => s && !s.startsWith('shelf:') && order.includes(s))
    // each Tab lands on a card (cards hold a play button, which takes a Tab too), in page order
    let inOrder = true
    let last = 0
    for (const s of cardsSeen) { const i = order.indexOf(s); if (i < last) inOrder = false; last = Math.max(last, i) }
    const distinct = [...new Set(cardsSeen)]
    // cards from the first one visited to the last, less the ones visited: 0 = none skipped
    const idx = distinct.map((s) => order.indexOf(s))
    const skipped = idx.length ? Math.max(...idx) - Math.min(...idx) + 1 - distinct.length : null
    out.tab = { standInsAtStart, presses: 40, cardsVisited: distinct.length, inOrder, skippedCards: skipped, lostToBody: seen.includes('<body>'), last: seen[seen.length - 1] }
    console.log(`ARTISTS FILL tab: ${J(out.tab)}`)
  }

  // ── A–Z: M, T, B ──
  {
    const standInsAtStart = await reopen()
    out.az = { standInsAtStart, jumps: [] }
    for (const L of ['M', 'T', 'B']) {
      await h.page(`(() => { const b = [...document.querySelectorAll('.artists-az-letter')].find((x) => x.textContent === ${J(L)} && !x.disabled); b && b.click() })()`)
      await h.page(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`)
      const v = await h.page(IN_VIEW)
      const top = await h.page(TOP_SECTION)
      out.az.jumps.push({ letter: L, top, ...v })
      await sleep(150)
    }
    await sleep(800)
    out.az.settledTop = await h.page(TOP_SECTION)
    console.log(`ARTISTS FILL az: ${J(out.az)}`)
  }

  const verdict = {
    flick: out.flick.framesWithStandIns === 0 ? `NO STAND-IN SEEN (${out.flick.frames} frames, worst gap ${out.flick.worstGapMs} ms)` : `STAND-INS IN ${out.flick.framesWithStandIns} OF ${out.flick.frames} FRAMES (worst ${out.flick.worst})`,
    end: out.end.framesWithStandIns === 0 && out.end.endTop >= out.end.max - 2 && out.end.homeTop === 0 ? `BOTTOM AND TOP, NO STAND-IN SEEN (${out.end.frames} frames)` : `end ${out.end.endTop}/${out.end.max} home ${out.end.homeTop}, stand-ins in ${out.end.framesWithStandIns} frames`,
    endLater: out.endLater.endTop >= out.endLater.max - 2 && out.endLater.max === out.endLater.maxBefore ? 'BOTTOM, PAGE HEIGHT ALREADY FINAL' : `end ${out.endLater.endTop}/${out.endLater.max} (height before ${out.endLater.maxBefore})`,
    tab: out.tab.inOrder && !out.tab.lostToBody && out.tab.skippedCards === 0 ? `IN ORDER (${out.tab.cardsVisited} cards)` : `ORDER ${out.tab.inOrder} SKIPPED ${out.tab.skippedCards} LOST ${out.tab.lostToBody}`,
    az: out.az.jumps.every((j) => j.top === j.letter && j.standIns === 0) && out.az.settledTop === 'B' ? 'EACH LETTER, CARDS' : J(out.az.jumps.map((j) => `${j.letter}:${j.top}/${j.standIns}`)),
  }
  h.note('artistsFill', { out, verdict })
  console.log(`ARTISTS FILL VERDICT: ${J(verdict)}`)
}
