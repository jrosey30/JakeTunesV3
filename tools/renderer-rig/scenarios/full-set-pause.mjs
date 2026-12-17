// A Full Set's button is play and pause (2026-12-16; Jake: "when i press play on a full set,
// shouldnt it show the pause bars? and vice versa?"). Pressed on the card, then on the show's page.
// With --shots, the card and the page while the show plays.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/full-set-pause.mjs --shots
export function setup(backend) {
  backend.playSilence = true
  const a = backend.picks.liveAlbum
  backend.override('loadLiveSets', () => ({ ok: true, sets: { [`${a.artist}|||${a.album}`]: {
    mergedTrackId: a.trackIds[0], cues: a.cues, totalDurationMs: a.cues.reduce((n, c) => n + c.durationMs, 0), createdAt: '2026-01-01T00:00:00.000Z',
  } } }))
}

const CARD = '.fs-tile .jt-play--overlay'
const PAGE = '.concert-detail .apd-btn--orange'
const card = `(() => { const b = document.querySelector('${CARD}'); return { round: b.offsetWidth === b.offsetHeight, bars: !!b.querySelector('.jt-pause-icon'), says: b.getAttribute('aria-label') } })()`
const page = `document.querySelector('${PAGE}').innerText.trim()`

export default async function fullSetPause(h) {
  const seen = {}
  await h.clickText('Full Sets', { within: '.sidebar' })
  await h.waitFor(`!!document.querySelector('${CARD}')`)
  await h.settle()
  seen.card0 = await h.page(card)
  await h.click(CARD)
  await h.waitFor(`!!document.querySelector('${CARD} .jt-pause-icon')`, { timeout: 6000, what: 'the pause bars' })
  await h.settle()
  seen.cardPlaying = await h.page(card)
  await h.screenshot('card-playing')
  await h.click(CARD)
  await h.waitFor(`!!document.querySelector('${CARD} .jt-play-icon')`, { timeout: 6000, what: 'the triangle again' })
  await h.click(CARD)
  await h.waitFor(`!!document.querySelector('${CARD} .jt-pause-icon')`, { timeout: 6000, what: 'carrying on' })
  await h.click('.fs-tile-title')
  await h.waitFor(`!!document.querySelector('${PAGE}')`)
  await h.settle()
  seen.pagePlaying = await h.page(page)
  await h.screenshot('page-playing')
  await h.click(PAGE)
  await h.waitFor(`/Play Full Set/.test(document.querySelector('${PAGE}').innerText)`, { timeout: 6000, what: 'paused on the page' })
  seen.pagePaused = await h.page(page)
  await h.click(PAGE)
  await h.waitFor(`/Pause/.test(document.querySelector('${PAGE}').innerText)`, { timeout: 6000, what: 'playing on the page' })
  const pass = seen.card0.round && !seen.card0.bars && seen.cardPlaying.bars && /^Pause /.test(seen.cardPlaying.says) && seen.pagePlaying === 'Pause' && seen.pagePaused === 'Play Full Set'
  h.note('fullSetPause', { pass, ...seen })
  console.log(`full set pause: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(seen)}`)
}
