// SCROLL RESTORE — a remembered position on a page whose content arrives late (Project Fluidity P1-4).
//
// The Record Shop's For You page (NewForYouView, scroll key 'discover-page') is filled by one IPC
// call, getDiscoverFeed, that the page asks for on mount. After a relaunch nothing is cached, so
// the page mounts short and the remembered position can't be reached yet. This scenario scrolls
// the page deep, then relaunches with that call held back, recording the page's scrollTop every
// frame from the first frame the page exists (page-agent.js traceScroll):
//
//   late         the feed comes 1.5 s after the page: where is the first frame, does it jump,
//                and where does it end up?
//   wheel        the feed comes 3 s late, and the hand scrolls up with the wheel in the meantime:
//                the page must stay where the hand put it (no pull back when the feed lands).
//   keys         the same with PageUp from the keyboard, focus on the page's body.
//   keys-in-page the same with the focus in the page, so PageUp scrolls it.
//   space        the same with Space (play / pause in the app; it scrolls nothing): the page must
//                still land on the remembered position.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/scroll-restore.mjs
const SEL = '.df-view'
const FEED_AT = Date.parse('2026-12-01T12:00:00Z')

// The page files cards into crates (common/record-shop-page.ts), one shelf each: a card per
// crate id spreads the feed over every shelf, so the page is tall.
const CRATE_IDS = ['punk', 'grunge', 'rock', 'alt', 'rap', 'electronic', 'soul', 'pop', 'other']

export function setup(backend) {
  const lanes = Array.from({ length: 4 }, (_, i) => ({
    id: `rig-lane-${i}`,
    title: `Rig lane ${i + 1}`,
    cards: Array.from({ length: 36 }, (_, j) => ({
      lane: `rig-lane-${i}`, type: j % 3 === 0 ? 'album' : 'song', bin: CRATE_IDS[j % CRATE_IDS.length],
      artist: `Rig Artist ${i}-${j}`, title: `Rig Title ${i}-${j}`, year: String(1970 + ((i * 36 + j) % 40)), why: 'Picked for the rig.',
    })),
  }))
  backend.override('getDiscoverFeed', { ok: true, lanes, generatedAt: FEED_AT })
}

/** One trace → what a person would have seen. */
function readTrace(trace, inputs, target, { inputAfter = null } = {}) {
  const rows = trace || []
  if (rows.length === 0) return { frames: 0 }
  const first = rows[0]
  const inputTimes = (inputs || []).filter((e) => e.t >= first.t - 50).map((e) => e.t)
  const nearInput = (t) => inputTimes.some((it) => t - it >= -20 && t - it <= 250)
  // a move nobody asked for: the scrollTop changed by more than 2 px with no input just before it
  const jumps = []
  for (let i = 1; i < rows.length; i++) {
    const d = rows[i].top - rows[i - 1].top
    if (Math.abs(d) > 2 && !nearInput(rows[i].t)) jumps.push({ atMs: rows[i].t - first.t, from: rows[i - 1].top, to: rows[i].top })
  }
  const last = rows[rows.length - 1]
  const out = {
    target,
    firstFrame: { top: first.top, scrollHeight: first.h },
    firstFrameAtTarget: Math.abs(first.top - target) <= 2,
    jumps,
    final: last.top,
    finalAtTarget: Math.abs(last.top - target) <= 2,
    reserveSeen: rows.some((r) => r.reserve),
  }
  if (inputAfter !== null) {
    const lastInput = Math.max(...inputTimes, -Infinity)
    const atInput = [...rows].reverse().find((r) => r.t <= lastInput + 250) ?? first
    out.afterInput = atInput.top
    // pulled back = the page moved back toward the remembered position after the hand let go
    out.pulledBack = jumps.some((j) => j.atMs + first.t > lastInput && Math.abs(j.to - target) < Math.abs(j.from - target))
  }
  return out
}

export default async function scrollRestore(h) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('record shop', () => h.clickText('Record Shop', { within: '.sidebar', exact: true }), { expect: 'discovery' })
  await h.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(SEL)}); return !!el && el.scrollHeight > el.clientHeight + 1500 })()`, { timeout: 8000, what: 'the For You lanes' })
  await h.settle(400, 4000)
  const geo = await h.page(`(() => { const el = document.querySelector(${JSON.stringify(SEL)}); return { h: el.scrollHeight, ch: el.clientHeight } })()`)
  const target = Math.min(2000, geo.h - geo.ch - 40)
  const set = await h.scrollTo(SEL, { top: target })
  await sleep(1500)   // the position is remembered (500 ms debounce, then the patch)
  const saved = h.backend.uiState()?.scrollPositions?.['discover-page'] ?? null
  console.log(`SCROLL RESTORE: page ${geo.h}px tall, ${geo.ch}px shown; scrolled to ${set?.top}; remembered ${JSON.stringify(saved)}`)

  const page = (js) => h.page(js)
  async function trial(name, feedDelayMs, act) {
    await page(`sessionStorage.setItem('jtRigScrollTrace', ${JSON.stringify(JSON.stringify({ selector: SEL, forMs: feedDelayMs + 4500 }))})`)
    h.backend.setDelay('getDiscoverFeed', feedDelayMs)
    await h.relaunch()
    if (act) await act()
    await sleep(feedDelayMs + 2500)
    h.backend.setDelay('getDiscoverFeed', 0)
    const trace = await page(`window.__jtH.scrollTrace`)
    const inputs = await page(`window.__jtH.inputLog`)
    const r = readTrace(trace, inputs, target, { inputAfter: act ? true : null })
    h.note(`scroll-${name}`, { ...r, trace })
    console.log(`SCROLL RESTORE ${name}: ${JSON.stringify(r)}`)
    // the next trial starts from the remembered position again
    await h.scrollTo(SEL, { top: target })
    await sleep(1200)
    return r
  }

  const late = await trial('late', 1500, null)
  const wheel = await trial('wheel', 3000, async () => {
    const loc = await page(`(() => { const r = document.querySelector(${JSON.stringify(SEL)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
    await h.wheel(loc, { deltaY: 120, ticks: 5, gapMs: 30 })   // wheel up (positive deltaY scrolls up in sendInputEvent)
  })
  const keys = await trial('keys', 3000, async () => {
    await page(`document.activeElement && document.activeElement !== document.body && document.activeElement.blur()`)
    await h.key('PageUp'); await sleep(120); await h.key('PageUp')
  })
  // the same keys with the focus in the page (the rig gives the scroller a tabindex and focuses it
  // without scrolling), so Page Up really scrolls it while the feed is still on its way
  const keysInPage = await trial('keys-in-page', 3000, async () => {
    await page(`(() => { const el = document.querySelector(${JSON.stringify(SEL)}); el.tabIndex = -1; el.focus({ preventScroll: true }); return document.activeElement === el })()`)
    await h.key('PageUp'); await sleep(120); await h.key('PageUp')
    await sleep(200)
    await page(`(() => { const el = document.querySelector(${JSON.stringify(SEL)}); el.blur(); el.removeAttribute('tabindex') })()`)
  })
  const space = await trial('space', 1500, async () => {
    await page(`document.activeElement && document.activeElement !== document.body && document.activeElement.blur()`)
    await h.key('Space')
    await sleep(60)
    await h.key('Space')   // play, then pause again: the music is as it was
  })
  const verdict = {
    late: late.firstFrameAtTarget && late.finalAtTarget && late.jumps.length === 0 ? 'NO JUMP' : 'JUMPED',
    wheel: wheel.pulledBack ? 'PULLED BACK' : 'STAYED',
    keys: keys.pulledBack ? 'PULLED BACK' : 'STAYED',
    'keys-in-page': keysInPage.pulledBack ? 'PULLED BACK' : `STAYED at ${keysInPage.final}`,
    space: space.finalAtTarget ? 'RESTORED' : 'LOST',
  }
  h.note('scrollRestore', verdict)
  console.log(`SCROLL RESTORE VERDICT: ${JSON.stringify(verdict)}`)
}
