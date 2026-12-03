// ARTISTS CLICK — does a click on an artist open it right after a scroll, and is a click that
// stops a glide still kept from opening one? (Project Fluidity Step 4b, P1-5)
//
// The grid turns pointer events off on its cards while it scrolls (`.ag.is-scrolling .ag-card`,
// hooks/useScrollingClass.ts). This records, for each case: when the last scroll event came after
// the hand's last wheel event, whether the grid still called itself scrolling at the press, and
// whether the artist opened.
//
//   wheel   three mouse-wheel ticks (Chromium animates each), then a click 0…400 ms after the last
//   glide   a trackpad-style glide (precise deltas every 8 ms, slowing down over ~0.9 s):
//           a click in the middle of it (must NOT open: that press is the hand stopping the glide),
//           then clicks 0…200 ms after its last event
//   flick   a continuous 1.5 s scroll with the pointer parked on the grid: frames (smoothness)
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artists-click.mjs --label <label>
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ROOT = '.artists-view'

export default async function artistsClick(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('artists', () => h.clickText('Artists', { within: '.sidebar', exact: true }), { expect: 'artists' })
  await h.settle(800, 6000)
  await h.page(`(() => {
    const root = document.querySelector(${JSON.stringify(ROOT)})
    window.__rigScroll = []
    root.addEventListener('scroll', () => window.__rigScroll.push(performance.now()), { passive: true })
  })()`)
  const box = await h.page(`(() => { const r = document.querySelector(${JSON.stringify(ROOT)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.6), top: r.top, bottom: r.bottom } })()`)
  const navCount = () => h.backend.navRows().length
  const backToGrid = async () => {
    if (await h.page(`!!document.querySelector('.artist-detail')`)) { await sleep(600); await h.key('[', ['meta']); await sleep(700); await h.settle(300, 3000) }
  }
  /** A click at the grid's centre `afterMs` after the hand's last scroll input; what happened. */
  async function clickAfter(lastInputAt, afterMs) {
    const wait = lastInputAt + afterMs - Date.now()
    if (wait > 0) await sleep(wait)
    const n0 = navCount()
    // Aim where a hand would: at the card drawn under the pointer, found by geometry (a card that
    // takes no pointer while scrolling is still there to see), or the nearest card if the point
    // falls in the gap between two.
    const at = await h.page(`(() => {
      const root = document.querySelector(${JSON.stringify(ROOT)}); const rr = root.getBoundingClientRect()
      let best = null, bestD = Infinity
      for (const c of root.querySelectorAll(':scope > .ag-sec .ag-card')) {
        const r = c.getBoundingClientRect(); if (r.bottom < rr.top || r.top > rr.bottom) continue
        const inside = ${box.x} >= r.left && ${box.x} <= r.right && ${box.y} >= r.top && ${box.y} <= r.bottom
        const d = inside ? 0 : Math.hypot(r.left + r.width / 2 - ${box.x}, r.top + r.height / 2 - ${box.y})
        // on the card's name (the photo's middle holds the hover ▶, which plays instead of opening)
        const name = c.querySelector('.ag-name'); const nr = name ? name.getBoundingClientRect() : r
        const onPlay = (() => { const p = c.querySelector('.jt-card-play'); if (!p) return false; const pr = p.getBoundingClientRect(); return ${box.x} >= pr.left - 4 && ${box.x} <= pr.right + 4 && ${box.y} >= pr.top - 4 && ${box.y} <= pr.bottom + 4 })()
        if (d < bestD) { bestD = d; best = { c, x: inside && !onPlay ? ${box.x} : Math.round(nr.left + nr.width / 2), y: inside && !onPlay ? ${box.y} : Math.round(nr.top + nr.height / 2) } }
      }
      return { scrolling: root.classList.contains('is-scrolling'), lastScrollAgo: Math.round(performance.now() - (window.__rigScroll.slice(-1)[0] ?? 0)), aimedAt: best ? best.c.getAttribute('data-artist-name') : null, x: best ? best.x : ${box.x}, y: best ? best.y : ${box.y} }
    })()`)
    await h.clickAt(at.x, at.y, { holdMs: 40 })
    delete at.x; delete at.y
    // opened = the artist page is on screen within 1.5 s (the dx.nav row only comes once it settles)
    let opened = false
    for (let i = 0; i < 30 && !opened; i++) { await sleep(50); opened = await h.page(`!!document.querySelector('.artist-detail')`) }
    return { afterMs, ...at, opened }
  }
  const results = { wheel: [], glide: [] }

  // ── wheel: 3 ticks, then a click ──
  for (const after of [0, 60, 120, 180, 240, 300, 400]) {
    await h.scrollTo(ROOT, { top: 1500 + after * 3 })
    await sleep(400)
    await h.page(`window.__rigScroll = []`)
    await h.wheel({ x: box.x, y: box.y }, { deltaY: -120, ticks: 3, gapMs: 16 })
    const last = Date.now()
    const r = await clickAfter(last, after)
    const scrollSpan = await h.page(`window.__rigScroll.length ? Math.round(window.__rigScroll.slice(-1)[0] - window.__rigScroll[0]) : 0`)
    results.wheel.push({ ...r, scrollEventsFor: scrollSpan })
    console.log(`ARTISTS CLICK wheel ${JSON.stringify(results.wheel.slice(-1)[0])}`)
    await backToGrid()
  }

  // ── glide: precise deltas slowing down, a click inside it, then after it ──
  const glide = async (clickInsideAt = null) => {
    await h.page(`window.__rigScroll = []`)
    let v = 60
    const t0 = Date.now()
    let inside = null
    for (let i = 0; v > 0.5; i++) {
      await h.wheel({ x: box.x, y: box.y }, { deltaY: -v, ticks: 1, gapMs: 0, precise: true })
      await sleep(8)
      v *= 0.955
      if (clickInsideAt !== null && inside === null && Date.now() - t0 >= clickInsideAt) inside = clickAfter(Date.now(), 0)
    }
    const span = await h.page(`window.__rigScroll.length ? [window.__rigScroll.length, Math.round(window.__rigScroll.slice(-1)[0] - window.__rigScroll[0])] : [0, 0]`)
    return { last: Date.now(), inside: inside ? await inside : null, ms: Date.now() - t0, scrollEvents: span[0], scrollSpanMs: span[1] }
  }
  {
    await h.scrollTo(ROOT, { top: 800 }); await sleep(400)
    const g = await glide(300)
    results.glide.push({ case: 'click 300 ms into the glide', ...g.inside, glideMs: g.ms, scrollEvents: g.scrollEvents, scrollSpanMs: g.scrollSpanMs })
    console.log(`ARTISTS CLICK glide ${JSON.stringify(results.glide.slice(-1)[0])}`)
    await sleep(800); await backToGrid()
  }
  for (const after of [0, 30, 60, 100, 200]) {
    await h.scrollTo(ROOT, { top: 800 + after * 4 }); await sleep(400)
    const g = await glide(null)
    const r = await clickAfter(g.last, after)
    results.glide.push({ case: `click ${after} ms after the glide`, ...r, glideMs: g.ms, scrollEvents: g.scrollEvents })
    console.log(`ARTISTS CLICK glide ${JSON.stringify(results.glide.slice(-1)[0])}`)
    await backToGrid()
  }

  // ── flick: smoothness with the pointer parked on the grid ──
  await h.scrollTo(ROOT, { top: 0 }); await sleep(500)
  const flick = await h.step('flick', async () => {
    const t0 = Date.now()
    while (Date.now() - t0 < 1500) { await h.wheel({ x: box.x, y: box.y }, { deltaY: -40, ticks: 1, gapMs: 0, precise: true }); await sleep(8) }
  }, { nav: false, quietMs: 300 })
  results.flick = { frames: flick.frames, loaf: { n: flick.loaf?.n, maxMs: flick.loaf?.maxMs }, long: flick.long }
  console.log(`ARTISTS CLICK flick ${JSON.stringify(results.flick)}`)

  const opensAt = (rows) => rows.filter((r) => r.opened).map((r) => r.afterMs)
  const verdict = {
    wheelOpensFrom: Math.min(...opensAt(results.wheel), Infinity),
    wheelIgnoredAt: results.wheel.filter((r) => !r.opened).map((r) => r.afterMs),
    glideInsideOpened: results.glide[0].opened,
    glideOpensFrom: Math.min(...opensAt(results.glide.slice(1)), Infinity),
    flickDropped: results.flick.frames?.dropped, flickWorstGap: results.flick.frames?.worstGapMs,
  }
  h.note('artistsClick', { results, verdict })
  console.log(`ARTISTS CLICK VERDICT: ${JSON.stringify(verdict)}`)
}
