// JEWEL CASE CLICKS — what a click does while the jewel case is moving (Project Fluidity P3-1).
//
// On Electron 30 every press during a View Transition goes to <html> (renderer/clickRescue.ts).
// The page slide carries those clicks over; the disc handoff (discHandoff.ts) did not, so a
// click during the morph did nothing. Each case below records where the app ends up, every
// page change it made, and every call that could start or change playback:
//
//   sidebar-during-open    Songs in the sidebar, pressed while the disc grows into the album
//                          page → Songs, once
//   page-during-open       the album page's Play, pressed while it is still fading up (you
//                          couldn't see it yet) → stays on the album, nothing plays
//   double-click-cover     the front cover clicked twice, 80 ms apart → one album page
//   sidebar-during-case    Songs pressed while the case is still opening (before the morph)
//                          → Songs, and the album page never opens on its own afterwards
//   sidebar-during-close   Songs pressed while the album page shrinks back into the disc
//                          → Songs; back on Made for You the cover still opens
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/jewel-case-clicks.mjs
export { setup } from './jewel-case.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PLAYBACK = /play|queue|audio|pause|seek/i
// asked for on a timer, whatever the hand does: not a sign that something started playing
const BACKGROUND = new Set(['setPlaybackActive', 'playsElsewhereGet'])
const playbackSince = (h, calls0, usage0) => [
  ...h.backend.callLog.slice(calls0).map((c) => c.name).filter((n) => PLAYBACK.test(n) && !BACKGROUND.has(n)),
  ...h.backend.usage.slice(usage0).map((e) => `usage:${e.name}`).filter((n) => PLAYBACK.test(n)),
]

export default async function jewelCaseClicks(h) {
  const back = () => h.key('[', ['meta'])
  const view = () => h.page(`(() => { const a = document.querySelector('.main-content-view:not(.main-content-view--parked)'); return a ? (a.getAttribute('data-view') || '') : '' })()`)
  const where = async () => (h.backend.navRows().slice(-1)[0] || {}).to || null
  await h.move(720, 450)
  await h.settle(400, 3000)

  const songsLoc = async () => h.locate({ text: 'Songs', within: '.sidebar', exact: true })
  const toShelf = async () => {
    if ((await where()) !== 'made-for-you') await h.clickText('Made for You', { within: '.sidebar', exact: true })
    await h.waitFor(`!!document.querySelector('.tn-flow-cover--front') && !document.documentElement.classList.contains('jt-disc-vt')`, { timeout: 8000, what: 'the island covers' })
    await h.settle(500, 4000)
  }
  /** Poll until the disc morph is running (the root carries jt-disc-vt), then act. */
  const duringMorph = async (act, capMs = 3000) => {
    const until = Date.now() + capMs
    while (Date.now() < until) {
      if (await h.page(`document.documentElement.classList.contains('jt-disc-vt')`)) { const at = Date.now(); await act(); return at }
      await sleep(8)
    }
    return null
  }
  const results = {}
  async function trial(name, fn) {
    await toShelf()
    const nav0 = h.backend.navRows().length
    const calls0 = h.backend.callLog.length
    const usage0 = h.backend.usage.length
    const audio0 = h.backend.audioLog.length
    const note = await fn()
    await sleep(2500)
    await h.settle(400, 4000)
    const navs = h.backend.navRows(nav0).map((n) => `${n.from} → ${n.to}`)
    const playback = playbackSince(h, calls0, usage0)
    const audio = h.backend.audioLog.slice(audio0)
    const r = { ...note, navs, endedOn: await where(), playbackCalls: playback, audioLines: audio.length }
    results[name] = r
    console.log(`JEWEL CLICKS ${name}: ${JSON.stringify(r)}`)
    return r
  }

  const openCase = () => h.click({ selector: '.tn-flow-cover--front' })

  // the control: Play clicked on the album page once it is there — what playing looks like here
  await trial('play-control', async () => {
    await openCase()
    await h.waitFor(`!document.documentElement.classList.contains('jt-disc-vt') && !!document.querySelector('.apd-btn--orange')`, { timeout: 8000, what: 'the album page' })
    await h.settle(400, 3000)
    await h.click({ selector: '.apd-btn--orange' })
    return {}
  })
  await trial('sidebar-during-open', async () => {
    const songs = await songsLoc()
    await openCase()
    const at = await duringMorph(() => h.clickAt(songs.x, songs.y))
    return { pressedDuringMorph: at !== null }
  })
  await trial('page-during-open', async () => {
    await openCase()
    // where the album page's Play button will be (the page is already live under the morph)
    const at = await duringMorph(async () => {
      const loc = await h.page(`(() => { const b = document.querySelector('.apd-btn--orange'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), what: b.className || b.getAttribute('aria-label') } })()`)
      if (loc) await h.clickAt(loc.x, loc.y)
      return loc
    })
    return { pressedDuringMorph: at !== null }
  })
  await trial('double-click-cover', async () => {
    const loc = await h.locate({ selector: '.tn-flow-cover--front' })
    await h.clickAt(loc.x, loc.y)
    await sleep(80)
    await h.clickAt(loc.x, loc.y)
    return {}
  })
  await trial('sidebar-during-case', async () => {
    const songs = await songsLoc()
    await openCase()
    await sleep(150)
    const inMorph = await h.page(`document.documentElement.classList.contains('jt-disc-vt')`)
    await h.clickAt(songs.x, songs.y)
    return { morphAlreadyRunning: inMorph }
  })
  // open the case properly, then press Songs while it closes
  await toShelf()
  await openCase()
  await h.waitFor(`!document.documentElement.classList.contains('jt-disc-vt') && !!document.querySelector('.album-page-cover')`, { timeout: 8000, what: 'the album page' })
  await h.settle(500, 4000)
  {
    const nav0 = h.backend.navRows().length
    const calls0 = h.backend.callLog.length
    const usage0 = h.backend.usage.length
    const songs = await songsLoc()
    await back()
    const at = await duringMorph(() => h.clickAt(songs.x, songs.y))
    await sleep(2500)
    await h.settle(400, 4000)
    const navs = h.backend.navRows(nav0).map((n) => `${n.from} → ${n.to}`)
    const endedOn = await where()
    // back on the shelf: the cover still opens (the case isn't stuck)
    await toShelf()
    const before = h.backend.navRows().length
    await openCase()
    await sleep(2500)
    const reopened = h.backend.navRows(before).some((n) => String(n.to).startsWith('album'))
    const playback = playbackSince(h, calls0, usage0)
    results['sidebar-during-close'] = { pressedDuringMorph: at !== null, navs, endedOn, coverOpensAfter: reopened, playbackCalls: playback }
    console.log(`JEWEL CLICKS sidebar-during-close: ${JSON.stringify(results['sidebar-during-close'])}`)
    await back()
    await sleep(1500)
  }
  void view

  const albumNavs = (r) => r.navs.filter((n) => / → album/.test(n)).length
  const verdict = {
    'play-control': results['play-control'].playbackCalls.length > 0 ? `PLAY SEEN (${results['play-control'].playbackCalls.slice(0, 3).join(', ')})` : 'PLAY NOT SEEN: the check is blind',
    'sidebar-during-open': results['sidebar-during-open'].endedOn === 'songs' ? 'SONGS' : `STAYED ON ${results['sidebar-during-open'].endedOn}`,
    'page-during-open': results['page-during-open'].playbackCalls.length === 0 && String(results['page-during-open'].endedOn).startsWith('album') && albumNavs(results['page-during-open']) === 1 ? 'NOTHING PLAYED' : 'ACTED',
    'double-click-cover': albumNavs(results['double-click-cover']) === 1 ? 'ONE ALBUM PAGE' : `${albumNavs(results['double-click-cover'])} ALBUM PAGES`,
    'sidebar-during-case': results['sidebar-during-case'].endedOn === 'songs' && albumNavs(results['sidebar-during-case']) === 0 ? 'SONGS, NO ALBUM'
      : `${results['sidebar-during-case'].endedOn} (${albumNavs(results['sidebar-during-case'])} album)`,
    'sidebar-during-close': results['sidebar-during-close'].endedOn === 'songs' && results['sidebar-during-close'].coverOpensAfter ? 'SONGS, CASE WORKS' : `${results['sidebar-during-close'].endedOn}, reopens ${results['sidebar-during-close'].coverOpensAfter}`,
  }
  h.note('jewelCaseClicks', { results, verdict })
  console.log(`JEWEL CLICKS VERDICT: ${JSON.stringify(verdict)}`)
}
