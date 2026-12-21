// The real stations on the desktop's dial (2026-12-21; Jake: "can we get the real radio stations on
// desktop"): seventeen marks, none overlapping; WFAN tunes from its preset and the display and the
// toolbar pill say so; 1010 WINS is the AM end of the dial. With --shots, pictures of both.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/radio-live.mjs --shots
const STATIONS = [[1, 'top100', 'Top 100'], [2, 'plaid', 'Plaid Radio'], [3, 'classic-rock', 'Classic Rock'], [4, 'deep-cuts', 'Deep Cuts'],
  [5, 'ax', 'WAXB 137.5 FM'], [6, 'y2k', 'Y2K'], [7, 'indie-sleaze', 'Indie Sleaze'], [8, 'punk', 'Punk'], [9, 'twelve-inch', '12" Radio'],
  [10, 'one-hit-wonder', 'One Hit Wonder'], [11, 'rocksurgence', 'Rocksurgence'], [12, 'random', 'Random Radio'], [13, 'justification', 'Justification']]
  .map(([channel, id, name]) => ({ id, channel, name }))

export function setup(backend) {
  backend.playSilence = true
  backend.override('jtRadioStations', () => ({ ok: true, stations: STATIONS }))
}

const shown = `document.querySelector('.jt-rx-digits')?.getAttribute('aria-label') ?? null`
const marks = `[...document.querySelectorAll('.jt-rx-mark')].map((m) => m.textContent.trim())`
const overlap = `(() => { const r = [...document.querySelectorAll('.jt-rx-mark')].map((m) => m.getBoundingClientRect()); return r.some((a, i) => r[i + 2] && a.right > r[i + 2].left - 2) })()`
// No name wider than its button, and none broken inside a word: each word sits on one line.
const fits = `[...document.querySelectorAll('.jt-rx-preset-name')].every((n) => n.scrollWidth <= n.clientWidth + 1 && n.textContent.trim().split(/\\s+/).length >= Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight)))`
const pill = `[...document.querySelectorAll('.jt-radio-pill .now-playing-title, .jt-radio-pill .now-playing-artist, .jt-radio-pill .jt-radio-pill-station')].map((m) => m.textContent.trim())`

export default async function radioLive(h) {
  await h.clickText('Radio', { within: '.sidebar' })
  await h.settle()
  await h.clickText('WFAN')
  await h.waitFor(`${shown} === '101.9 FM'`, { timeout: 8000, what: 'WFAN on the display' })
  await h.settle()
  await new Promise((r) => setTimeout(r, 1000))
  const seen = { marks: await h.page(marks), overlap: await h.page(overlap), pill: await h.page(pill), namesFit: await h.page(fits) }
  await h.screenshot('wfan-on')
  await h.clickText('WINS')
  await h.waitFor(`${shown} === '1010 AM'`, { timeout: 5000, what: '1010 WINS' })
  await h.settle()
  seen.winsPill = await h.page(pill)
  await h.screenshot('wins-on')
  const want = ['88.0', '88.2', '89.8', '91.2', '95.4', '98.7', '100.0', '101.9', '102.4', '103.8', '106.0', '107.8', '111.1', '112.4', '137.5', '330.9', '1010']
  const pass = !seen.overlap && seen.namesFit && JSON.stringify(seen.marks) === JSON.stringify(want) &&
    JSON.stringify(seen.pill) === JSON.stringify(['WFAN', 'Sports Radio', '101.9 FM']) &&
    JSON.stringify(seen.winsPill) === JSON.stringify(['WINS', 'All News', '1010 AM'])
  h.note('radioLive', { pass, ...seen })
  console.log(`radio live: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(seen)}`)
}
