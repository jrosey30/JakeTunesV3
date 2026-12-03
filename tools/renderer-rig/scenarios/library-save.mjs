// LIBRARY SAVE — what a save costs the renderer, and a page change that lands on one
// (Project Fluidity Step 3). The renderer's half of a save; main's half is tools/save-bench.
//
//   Star (or unstar) the first song with the star after its name in Songs: the library changes
//   and its save goes out 1 s later (the app's debounce). Measured per save: renderer long tasks (> 50 / > 200 ms), long
//   animation frames, the worst frame gap, and the renderer process's memory (its workers too).
//   Then a page change timed to land as a save goes out (clicks at 980, 1000, 1030 ms after the
//   change), against the same page change with no save near it.
//
// Run with a real-size library, never with --shots (it may be a copy of a real one):
//   npm run rig -- --library tools/save-bench/.out/fixtures/library-15k.json --scenario tools/renderer-rig/scenarios/library-save.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function librarySave(h) {
  const side = (text) => () => h.clickText(text, { within: '.sidebar', exact: true })
  const saves = () => h.backend.saves.library.length
  // The star after the first song's name (StarRating.tsx TitleStar): each click stars or unstars it.
  const star = () => h.click({ selector: '.songs-row .title-row-star' })
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('songs', side('Songs'), { expect: 'songs' })
  await h.settle(500, 4000)

  const results = { saves: [], navDuringSave: [], navQuiet: [] }
  // ── one save at a time: star → the save goes out → it lands ──
  for (let k = 1; k <= 4; k++) {
    const n0 = saves()
    const rec = await h.step(`star → save ${k}`, async () => {
      await star()
      const until = Date.now() + 8000
      while (saves() === n0 && Date.now() < until) await sleep(20)
      if (saves() === n0) throw new Error('no save went out')
    }, { nav: false, quietMs: 400 })
    const sv = h.backend.saves.library[h.backend.saves.library.length - 1]
    results.saves.push({ kind: sv?.kind ?? null, long50: rec.long.over50, long200: rec.long.over200, longest: rec.long.maxMs, loaf50: rec.loaf.n, loafLongest: rec.loaf.maxMs, worstGap: rec.frames.worstGapMs, memExtraMB: rec.rendererMemoryMB?.peakExtraMB ?? null })
    await sleep(600)
  }

  // ── a page change with no save near it (control), then one landing on a save ──
  for (let k = 1; k <= 3; k++) {
    const q = await h.step(`artists (no save) ${k}`, side('Artists'), { expect: 'artists' })
    results.navQuiet.push({ paint: q.nav?.[0]?.t.paint ?? null, long50: q.long.over50, longest: q.long.maxMs, worstGap: q.frames.worstGapMs })
    await h.step(`songs again ${k}`, side('Songs'), { expect: 'songs' })
  }
  for (const offset of [980, 1000, 1030]) {
    const n0 = saves()
    await star()
    await sleep(offset)
    const d = await h.step(`artists ${offset} ms after a change (its save going out)`, side('Artists'), { expect: 'artists', preSettle: false })
    const until = Date.now() + 8000
    while (saves() === n0 && Date.now() < until) await sleep(20)
    results.navDuringSave.push({ offset, paint: d.nav?.[0]?.t.paint ?? null, long50: d.long.over50, longest: d.long.maxMs, loafLongest: d.loaf.maxMs, worstGap: d.frames.worstGapMs })
    await h.step(`songs back ${offset}`, side('Songs'), { expect: 'songs' })
    await sleep(800)
  }
  h.note('librarySave', results)
  console.log('LIBRARY SAVE ' + JSON.stringify(results))
}
