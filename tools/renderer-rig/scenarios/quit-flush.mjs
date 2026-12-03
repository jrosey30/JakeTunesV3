// QUIT FLUSH — a change made just before quitting is saved (Project Fluidity Step 3).
//
//   Star a song, and 150 ms later send what main's before-quit now sends ('library-save-flush').
//   The save must reach main within 600 ms of that request — well inside its 1 s debounce — and
//   the renderer must answer 'library-save-flushed'. Before Step 3 nothing listened: the save
//   sat in the debounce, and a real quit (which doesn't wait for it) lost that change.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/quit-flush.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function quitFlush(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('songs', () => h.clickText('Songs', { within: '.sidebar', exact: true }), { expect: 'songs' })
  await h.settle(500, 4000)
  const results = []
  for (let k = 1; k <= 3; k++) {
    const n0 = h.backend.saves.library.length
    const flushed0 = h.backend.callLog.filter((c) => c.name === 'librarySaveFlushed').length
    await h.click({ selector: '.songs-row .title-row-star' })
    await sleep(150)
    const asked = Date.now()
    h.emit('onLibrarySaveFlush')
    while (h.backend.saves.library.length === n0 && Date.now() - asked < 600) await sleep(10)
    const savedAfterMs = h.backend.saves.library.length > n0 ? Date.now() - asked : null
    await sleep(300)
    const answered = h.backend.callLog.filter((c) => c.name === 'librarySaveFlushed').length > flushed0
    results.push({ savedWithin600ms: savedAfterMs !== null, savedAfterMs, answered })
    console.log(`flush ${k}: ${savedAfterMs !== null ? `saved ${savedAfterMs} ms after the request` : 'NOT saved within 600 ms (a quit would lose it)'}${answered ? ', renderer answered' : ', no answer'}`)
    await sleep(1500)   // let any debounced save land before the next round
  }
  h.note('quitFlush', results)
  const pass = results.every((r) => r.savedWithin600ms && r.answered)
  console.log(`QUIT FLUSH: ${pass ? 'PASS' : 'FAIL'}`)
}
