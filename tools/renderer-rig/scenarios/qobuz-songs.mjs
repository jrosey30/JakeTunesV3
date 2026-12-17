// QOBUZ SONGS — the album's songs beside the Qobuz page (2026-12-15): closed on a
// page with no album, opened on one, a song clicked, and the list that didn't load.
// The page itself is a native view in the app; here it is empty space, so the
// picture shows how much room it keeps. Run with --shots.
let page = { url: 'https://play.qobuz.com/', title: 'Qobuz' }
let answers = true
const titles = ['Morning Bus', 'Paper Lanterns', 'The Long Way Round to Nowhere in Particular (Extended Version)', 'Tin Roof', 'Salt', 'Half a Moon', 'Neighbours', 'Last Orders']
const songs = titles.map((title, i) => ({ id: `90${i}`, number: String(i + 1), title, artist: i === 5 ? 'Guest Singer' : 'The Made Up Band', guest: i === 5 ? 'Guest Singer' : '', length: `3:${10 + i * 5}`, playable: i !== 7 }))

export function setup(backend) {
  backend.override('qobuzNavState', () => ({ ok: true, canGoBack: true, canGoForward: false, ...page }))
  backend.override('streamripGetQobuz', () => ({ ok: true, configured: true }))
  backend.override('qobuzAlbumSongs', () => (answers ? { ok: true, songs } : { ok: false, error: 'Couldn’t load the songs.' }))
  backend.override('streamripDownloadId', () => new Promise(() => {}))
}

export default async function (h) {
  const widths = () => h.page(`(() => { const e = document.querySelector('.store-view-embed').getBoundingClientRect(); const s = document.querySelector('.qobuz-songs')?.getBoundingClientRect(); return { page: [e.left, e.right], songs: s ? [s.left, s.right] : null, height: e.height } })()`)
  await h.clickText('Qobuz', { within: '.sidebar' })
  await h.settle()
  h.note('toggle on a page with no album', await h.page(`!!document.querySelector('.qobuz-songs-toggle')`))
  page = { url: 'https://play.qobuz.com/album/abc123', title: 'Night Buses by The Made Up Band - Qobuz' }
  await h.clickText('Songs', { within: '.sidebar' })
  await h.settle()
  await h.clickText('Qobuz', { within: '.sidebar' })
  await h.waitFor(`!!document.querySelector('.qobuz-songs-toggle')`)
  await h.settle()   // the page has slid in: a click lands where it was aimed
  h.note('closed', await widths())
  await h.click('.qobuz-songs-toggle')
  await h.waitFor(`document.querySelectorAll('.qobuz-song').length === 8`)
  h.note('open', await widths())
  await h.page(`document.querySelectorAll('.qobuz-song')[1].click()`)
  await h.waitFor(`document.querySelectorAll('.qobuz-song')[1].disabled`)
  h.note('clicked song says', await h.page(`document.querySelectorAll('.qobuz-song')[1].innerText`))
  await h.screenshot('songs-open')
  answers = false
  await h.click('.qobuz-songs-toggle')
  await h.click('.qobuz-songs-toggle')
  await h.waitFor(`/Try again/.test(document.querySelector('.qobuz-songs').innerText)`)
  await h.screenshot('songs-failed')
}
