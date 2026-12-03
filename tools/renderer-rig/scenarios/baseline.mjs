// BASELINE — the route Jake walks most, measured step by step.
//
//   boot (measured by main.mjs) → Songs → smart playlist (Recently Added) →
//   smart playlist (Top 25 Most Played) → a regular playlist → Artists →
//   an artist (click a card) → an album from that artist → Back → Back →
//   Albums → an album → Back → Home
//
// The route is walked TWICE in one run: pass 1 is every page's first visit of
// the session, pass 2 is the same clicks again (pages the app kept or has warm).
//
// Everything picked from the library is picked by rule (lib/backend.mjs `picks`),
// so every run and every library size clicks the same things:
//   the artist    = most albums in the library (ties: most tracks, then name)
//   the playlist  = the largest playlist made on the desktop (id pl-…) that the sidebar shows
//   the albums    = the first cover on the artist page / the first card in Albums
// Cards are clicked on their TITLE: the middle of a cover is the hover ▶, which plays.
// Back is ⌘[ (the renderer's own shortcut, src/renderer/App.tsx:703-705).
const BUILT_IN = new Set(['Listen More Weekly', 'On Repeat', 'Recently Added', 'Recently Played', 'Top 25 Most Played', 'Starred', 'TikTok', 'Bandcamp', 'Savant', 'Top 1000'])

export default async function baseline(h) {
  const { picks } = h.backend
  const artist = picks.topArtists[0]
  const shots = !!h.opts.shots

  const labels = await h.page(`Array.from(document.querySelectorAll('.sidebar .sidebar-item')).map((e) => (e.textContent || '').replace(/\\s+/g, ' ').trim())`)
  const playlist = picks.playlistsBySize.find((p) => /^pl-/.test(p.id) && labels.includes(p.name) && !BUILT_IN.has(p.name) && !/^Best of \d{4}$/.test(p.name))
  if (!playlist) throw new Error('no desktop playlist is shown in the sidebar')
  h.note('picks', { artist: { albums: artist.albums, tracks: artist.tracks }, playlist: { n: playlist.n }, libraryTracks: picks.tracks, sidebarItems: labels.length })

  const side = (text) => () => h.clickText(text, { within: '.sidebar' })
  const back = () => h.key('[', ['meta'])

  // Warm-up (not measured): the pointer enters the window and rests; fonts, GPU and the first hover styles are in.
  await h.move(720, 450)
  await h.move(120, 300)
  await h.settle(400, 3000)

  for (const pass of [1, 2]) {
    const n = (name) => (pass === 1 ? name : `${name} #2`)
    const o = (expect, name) => ({ expect, ...(shots && pass === 1 ? { shot: name } : {}) })
    await h.step(n('songs'), side('Songs'), o('songs', '01-songs'))
    await h.step(n('smart: Recently Added'), side('Recently Added'), o('smart:', '02-recently-added'))
    await h.step(n('smart: Top 25 Most Played'), side('Top 25 Most Played'), o('smart:', '03-top-25'))
    await h.step(n('playlist (largest)'), side(playlist.name), o('playlist:', '04-playlist'))
    await h.step(n('artists'), side('Artists'), o('artists', '05-artists'))
    await h.step(n('artist (card)'), async () => {
      const found = await h.page(`__jtH.find({ selector: '.ag-name', text: ${JSON.stringify(artist.name)} }).length`)
      return h.click(found ? { selector: '.ag-name', text: artist.name } : { selector: '.ag-card .ag-name' })
    }, o('artist:', '06-artist'))
    await h.step(n('album (from artist)'), () => h.click({ selector: '.ad-cover-title' }), o('album:', '07-album-from-artist'))
    await h.step(n('back → artist'), back, o('artist:', '08-back-artist'))
    await h.step(n('back → artists'), back, o('artists', '09-back-artists'))
    await h.step(n('albums'), side('Albums'), o('albums', '10-albums'))
    await h.step(n('album (card)'), () => h.click({ selector: '.album-card-title' }), o('album:', '11-album'))
    await h.step(n('back → albums'), back, o('albums', '12-back-albums'))
    await h.step(n('home'), side('Home'), o('home', '13-home'))
  }
}
