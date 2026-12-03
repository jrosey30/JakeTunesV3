// PAGES — a screenshot of every primary page, for pixel-by-pixel before/after comparison.
//
// Every page in the sidebar's Library, Store and Archive sections, plus an artist, an album, an
// iPod list and two iPod playlists (the iPod the wrong-target scenario installs, so the real
// Top 1000 row is not in this sidebar). Each step waits until the page is quiet, then shoots.
// Run it twice on the same build to learn the noise floor before trusting a difference:
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/pages.mjs --label pages-a --shots
//   python3 tools/renderer-rig/pixel-diff.py .out/results/pages-a .out/results/pages-b
// The iPod (with two playlists) is the one ipod-playlist-wrong-target.mjs installs.
export { setup } from './ipod-playlist-wrong-target.mjs'

const PAGES = ['Home', 'Made for You', 'Songs', 'Artists', 'Albums', 'Live Albums', 'Genres', 'The Music Man', 'Record Shop', 'Downloads']

export default async function pages(h) {
  const { picks } = h.backend
  const shot = (name) => ({ shot: name })
  const side = (text, exact = true) => () => h.clickText(text, { within: '.sidebar', exact })
  await h.move(720, 450)
  await h.move(120, 300)
  await h.settle(400, 3000)

  let i = 0
  const n = () => String(++i).padStart(2, '0')
  for (const p of PAGES) await h.step(p, side(p), shot(`${n()}-${p.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`))

  // the first item after the section heading that reads "Archive" (document order)
  const archive = await h.page(`(() => {
    let seen = false
    for (const e of document.querySelectorAll('.sidebar *')) {
      const own = [...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim()
      if (!e.classList.contains('sidebar-item') && /^archive$/i.test(own)) seen = true
      else if (seen && e.classList.contains('sidebar-item')) return (e.textContent || '').replace(/\\s+/g, ' ').trim()
    }
    return null
  })()`)
  if (archive) await h.step('archive (first)', side(archive), shot(`${n()}-archive`))

  await h.step('artists (again)', side('Artists'), { expect: 'artists' })
  await h.step('artist', () => h.click({ selector: '.ag-name', text: picks.topArtists[0].name }), { expect: 'artist:', ...shot(`${n()}-artist`) })
  await h.step('album (from artist)', () => h.click({ selector: '.ad-cover-title' }), { expect: 'album:', ...shot(`${n()}-album`) })

  await h.waitFor(`!!document.querySelector('.sidebar-ipod-disclosure[aria-label*="Rig iPod"]')`, { timeout: 8000, what: 'the iPod row' })
  await h.step('iPod list (Rig iPod)', side('Rig iPod', false), shot(`${n()}-ipod-rig`))
  // opening the iPod's page unfolds its playlists in the sidebar; unfold by hand only if it didn't
  const shown = `[...document.querySelectorAll('.sidebar .sidebar-item')].some((e) => e.textContent.includes('Rig Playlist A'))`
  if (!(await h.page(shown))) await h.click({ selector: '.sidebar-ipod-disclosure[aria-label*="Rig iPod"]' })
  await h.waitFor(shown, { what: 'the iPod playlists' })
  await h.step('iPod playlist A', side('Rig Playlist A', false), { expect: 'ipod-playlist', ...shot(`${n()}-ipod-playlist-a`) })
  await h.step('iPod playlist B', side('Rig Playlist B', false), { expect: 'ipod-playlist', ...shot(`${n()}-ipod-playlist-b`) })
}
