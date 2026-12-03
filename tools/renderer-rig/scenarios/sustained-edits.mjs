// SUSTAINED EDITS — the longest time an edit can wait to be saved while edits keep coming
// (Project Fluidity, 2026-12-02; Jake: "verify the maximum crash-related data-loss window under
// sustained edits, not just isolated changes").
//
//   In Songs, star / unstar the first song every `everyMs` for `forMs` (sustained editing), then
//   stop. Each save the renderer sends carries every edit made before it. If the app quit
//   unexpectedly at any moment, what it would lose is every edit since the last save sent —
//   the "unsaved window". Reported: the longest unsaved window over the run, how many saves went
//   out while the edits went on, and the edit-to-save delay of the last edit. (The rig's main
//   answers at once; the real save takes ~0.2–0.6 s more to land, measured by tools/save-bench.)
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/sustained-edits.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function sustainedEdits(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('songs', () => h.clickText('Songs', { within: '.sidebar', exact: true }), { expect: 'songs' })
  await h.settle(500, 4000)
  const results = {}
  for (const [name, everyMs, forMs] of [['every 400 ms for 15 s', 400, 15000], ['every 1.5 s for 15 s', 1500, 15000]]) {
    const n0 = h.backend.saves.library.length
    const edits = []
    const start = Date.now()
    while (Date.now() - start < forMs) {
      await h.click({ selector: '.songs-row .title-row-star' })
      edits.push(Date.now())
      await sleep(Math.max(0, everyMs - 40))
    }
    const lastEdit = edits[edits.length - 1]
    // wait for the trailing save
    const until = Date.now() + 8000
    while (Date.now() < until) {
      const s = h.backend.saves.library.slice(n0)
      if (s.length && h.backend.t0 + s[s.length - 1].t >= lastEdit) break
      await sleep(50)
    }
    const saves = h.backend.saves.library.slice(n0).map((s) => h.backend.t0 + s.t)
    // unsaved window: at each moment, the age of the oldest edit not yet in a sent save
    let longest = 0
    for (const e of edits) {
      const firstSaveAfter = saves.find((t) => t >= e)
      const wait = (firstSaveAfter ?? Date.now()) - e
      if (wait > longest) longest = wait
    }
    const during = saves.filter((t) => t <= lastEdit).length
    results[name] = { edits: edits.length, savesWhileEditing: during, savesTotal: saves.length, longestUnsavedMs: longest, lastEditToSaveMs: (saves.find((t) => t >= lastEdit) ?? NaN) - lastEdit }
    console.log(`${name}: ${edits.length} edits, ${during} saves while editing, longest an edit waited to be sent ${longest} ms, last edit → save ${results[name].lastEditToSaveMs} ms`)
    await sleep(2500)
  }
  h.note('sustainedEdits', results)
}
