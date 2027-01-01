// SMALL AND USEFUL (Brief 283) — pictures of what changed: Songs (no Last Played column), Recently
// Played (always with one), and every Preferences tab.
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/small-useful.mjs --label small-useful --shots
const HEADS = `[...document.querySelectorAll('.songs-header-cell')].map((e) => e.textContent.trim()).filter(Boolean)`
const TABS = ['Playback', 'EQ', 'Library', 'Music Sources', 'Backups', 'Storage', 'Audio', 'AI']

export default async function smallUseful(h) {
  const side = (text) => () => h.clickText(text, { within: '.sidebar', exact: true })
  await h.step('Songs', side('Songs'))
  await h.screenshot('01-songs')
  h.note('songs columns', await h.page(HEADS))
  await h.step('Recently Played', side('Recently Played'))
  await h.screenshot('02-recently-played')
  h.note('recently played columns', await h.page(HEADS))
  h.emit('onMenuAction', 'open-preferences')
  await h.settle(300, 3000)
  for (const [i, t] of TABS.entries()) {
    await h.clickText(t, { within: '.imp-modal', exact: true })
    await h.settle(200, 2000)
    await h.screenshot(`1${i}-${t.toLowerCase().replace(/[^a-z]+/g, '-')}`)
  }
}
