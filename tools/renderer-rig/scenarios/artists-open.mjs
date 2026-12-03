// ARTISTS OPEN — where the time goes when the Artists page opens, next to Albums (Project Fluidity
// Step 4b, P2-1). Each open is recorded as a Chrome trace (driver.mjs h.trace) as well as the usual
// step (dx.nav, long tasks, long animation frames):
//
//   artists-1   Songs → Artists, the first time (no artist photo known yet)
//   albums-1    Songs → Albums
//   artists-2   Songs → Artists again (the page was let go; photos now known to the session)
//   albums-2    Songs → Albums again
//
// Summarise a trace: node tools/renderer-rig/trace-summary.mjs .out/results/<label>/trace-artists-1.json
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artists-open.mjs --label <label>
export default async function artistsOpen(h) {
  await h.move(720, 450)
  await h.settle(400, 3000)
  const songs = () => h.step('songs', () => h.clickText('Songs', { within: '.sidebar', exact: true }), { expect: 'songs' })
  const open = async (name, label, expect) => {
    await songs()
    await h.settle(600, 4000)
    // JT_TRACE_MS: how long after the step settles the trace keeps recording (the background drawing
    // and the idle layout pass that follow an Artists open take a few seconds at 50k)
    const { result: rec } = await h.trace(name, () => h.step(name, () => h.clickText(label, { within: '.sidebar', exact: true }), { expect }), { forMs: Number(process.env.JT_TRACE_MS || 800) })
    const n = rec.nav?.[0]
    const r = { commit: n?.t?.commit ?? null, paint: n?.t?.paint ?? null, settled: n?.t?.settled ?? null, longestFrame: rec.loaf?.maxMs ?? 0, worstGap: rec.frames?.worstGapMs ?? null, loafTop: rec.loaf?.top?.[0] ?? null, cards: await h.page(`document.querySelectorAll('.ag-card, .album-card, .albums-card, [data-album-key]').length`), nodes: await h.page(`document.querySelectorAll('*').length`) }
    h.note(`open-${name}`, r)
    console.log(`ARTISTS OPEN ${name}: ${JSON.stringify(r)}`)
    return r
  }
  await open('artists-1', 'Artists', 'artists')
  await open('albums-1', 'Albums', 'albums')
  await open('artists-2', 'Artists', 'artists')
  await open('albums-2', 'Albums', 'albums')
}
