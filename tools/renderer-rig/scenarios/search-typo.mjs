// A misspelled artist, typed in the box at the top and in "This page" (the Fuse.js brief, 2027-01-01):
// the one that was meant comes up in both, and a right spelling shows what it always did.
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/search-typo.mjs --label search-typo --shots
// RIG_ARTIST / RIG_TYPO pick the words; without them, the biggest artist with one letter left out.
const ROWS = `[...document.querySelectorAll('.search-panel .search-panel-row-title')].map((e) => e.textContent.trim())`

export default async function searchTypo(h) {
  const artist = process.env.RIG_ARTIST || h.backend.picks.topArtists.map((a) => a.name).find((n) => n.split(' ').some((w) => w.length > 6))
  const long = artist.split(' ').find((w) => w.length > 6) || artist
  const typo = process.env.RIG_TYPO || artist.replace(long, long.slice(0, 4) + long.slice(5)).toLowerCase()
  h.note('typed', { artist, typo })
  await h.step('Songs', () => h.clickText('Songs', { within: '.sidebar', exact: true }))
  for (const [scope, words, name] of [['JakeTunes', typo, '1-box-typo'], ['JakeTunes', artist, '2-box-right'], ['page', typo, '3-page-typo']]) {
    await h.focus({ selector: '.search-input' })
    await h.key('a', ['meta']); await h.key('Backspace')
    await h.page(`[...document.querySelectorAll('.search-scope-btn')].find((b) => (b.textContent.trim() === 'JakeTunes') === ${scope === 'JakeTunes'})?.click()`)
    await h.focus({ selector: '.search-input' })
    await h.type(words, { gapMs: 30 })
    await h.settle(400, 3000)
    await h.screenshot(name)
    h.note(name, scope === 'page'
      ? await h.page(`[...document.querySelectorAll('.songs-row')].slice(0, 5).map((e) => e.textContent.trim().slice(0, 90))`)
      : (await h.page(ROWS)).slice(0, 8))
  }
}
