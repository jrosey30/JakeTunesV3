// The receiver wears each station's FM number (2026-12-16; Jake: "assign each station its
// respective FM number"): the dial, the presets and the display say the same one, and Next goes
// along the dial. With --shots, a screenshot of 107.8 on and of the last one.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/radio-dial.mjs --shots
const STATIONS = [[1, 'top100', 'Top 100'], [2, 'plaid', 'Plaid Radio'], [3, 'classic-rock', 'Classic Rock'], [4, 'deep-cuts', 'Deep Cuts'],
  [5, 'ax', 'WAXB 137.5 FM'], [6, 'y2k', 'Y2K'], [7, 'indie-sleaze', 'Indie Sleaze'], [8, 'punk', 'Punk'], [9, 'twelve-inch', '12" Radio'],
  [10, 'one-hit-wonder', 'One Hit Wonder'], [11, 'rocksurgence', 'Rocksurgence'], [12, 'random', 'Random Radio']]
  .map(([channel, id, name]) => ({ id, channel, name }))

export function setup(backend) {
  backend.playSilence = true
  const { artist, album, trackIds, cues } = backend.picks.liveAlbum
  const row = { id: trackIds[0], title: cues[0].title, artist, album, duration: 180000, path: ':iPod_Control:Music:F01:radio.m4a' }
  backend.override('jtRadioStations', () => ({ ok: true, stations: STATIONS }))
  backend.override('jtRadioStation', (id) => ({ ok: true, doc: {
    station: STATIONS.find((s) => s.id === id) ?? STATIONS[11], serverNow: Date.now(), crate: { day: '2026-12-16', ids: [row.id] },
    slots: [{ id: row.id, start: Date.now() - 100, dur: 600000 }], tracks: [row],
  } }))
}

const shown = `document.querySelector('.jt-rx-digits')?.getAttribute('aria-label') ?? null`
const marks = `[...document.querySelectorAll('.jt-rx-mark')].map((m) => m.textContent.trim())`
const presets = `[...document.querySelectorAll('.jt-rx-preset-ch')].map((m) => m.textContent.trim())`
const overlap = `(() => { const r = [...document.querySelectorAll('.jt-rx-mark')].map((m) => m.getBoundingClientRect()); return r.some((a, i) => r[i + 1] && a.right > r[i + 1].left - 2) })()`

export default async function radioDial(h) {
  await h.clickText('Radio', { within: '.sidebar' })
  await h.settle()
  await h.clickText('Random Radio')
  await h.waitFor(`${shown} === '107.8 FM'`, { timeout: 8000, what: '107.8 on the display' })
  await h.settle()
  const seen = { marks: await h.page(marks), presets: await h.page(presets), overlap: await h.page(overlap) }
  await h.screenshot('random-on')
  await h.page(`document.querySelector('.jt-rx').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`)
  await h.waitFor(`${shown} === '111.1 FM'`, { timeout: 5000, what: 'the next along the dial' })
  await h.clickText('Rocksurgence')
  await h.waitFor(`${shown} === '330.9 FM'`, { timeout: 5000, what: 'the last one' })
  await h.settle()
  await h.screenshot('rocksurgence-on')
  const want = ['88.2', '89.8', '91.2', '95.4', '100.0', '102.4', '103.8', '106.0', '107.8', '111.1', '137.5', '330.9']
  const pass = !seen.overlap && JSON.stringify(seen.marks) === JSON.stringify(want) && JSON.stringify(seen.presets) === JSON.stringify(want)
  h.note('radioDial', { pass, ...seen })
  console.log(`radio dial: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(seen)}`)
}
