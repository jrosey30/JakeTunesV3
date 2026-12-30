// The Record Store (Briefs 273, 279): what came today, the rest of each iPod's, albums, songs, an album's
// songs, Not for me and its Undo, the back room. Made-up records.
// The page's data: JT_STORE_PAGE=<a saved GET /api/store-picks answer>; an album's songs:
// JT_STORE_TRACKS=<a saved GET /api/store-picks/tracks/:id answer>. Neither is ever committed.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/record-store.mjs --shots
import { readFileSync } from 'node:fs'

const GENRES = ['Punk', 'Alternative', 'Hip-Hop', 'Electronic', 'Rock', 'Soul', 'Pop', 'Jazz']
const TODAY = '2026-12-30'
const made = (n, week, tag, more = {}) => Array.from({ length: n }, (_, i) => ({
  id: `${i % 3 ? 'song' : 'album'}:${tag}${i}`, type: i % 3 ? 'song' : 'album', artist: `${tag} Artist ${i}`, week, year: 1980 + i,
  title: i % 5 === 4 ? `A Very Long Title That Has to Wrap Onto Several Lines ${i}` : `${tag} Title ${i}`,
  why: 'A bass-and-drums stomp with a shouted hook that gets more frantic on each pass.', genre: GENRES[i % GENRES.length],
  ...(i % 3 ? {} : { trackCount: 12 }), previewUrl: 'https://example.invalid/a.mp3', ...more,
}))
const PODS = ['Gen 1', 'Indie Sleaze', 'Y2K', 'punkPod']
let page = process.env.JT_STORE_PAGE
  ? JSON.parse(readFileSync(process.env.JT_STORE_PAGE, 'utf8'))
  : {
    week: TODAY, fresh: true, late: false,
    records: [
      ...made(8, TODAY, 'New', { front: true }),
      ...made(7, '2026-12-29', 'Tue').map((r, i) => (i === 0 ? { ...r, have: 1 } : i === 1 ? { ...r, owned: true, have: 1 } : i === 2 ? { ...r, save: 'missing' } : i === 4 ? { ...r, save: 'failed' } : r)),
      ...made(5, '2026-12-28', 'Mon'),
    ],
    ipods: PODS.map((name, n) => ({ id: name, name, records: [
      ...made(1, TODAY, name, { ipodId: name, type: 'song', id: `song:${name}-new` }),
      ...(n < 3 ? made(n + 1, '2026-12-28', `${name} old`, { ipodId: name }) : []),
    ] })),
    past: [{ week: '2026-12-20', records: made(7, '2026-12-20', 'Old') }, { week: '2026-12-18', records: made(5, '2026-12-18', 'Older') }],
  }
page.ipods ??= []
const tracks = process.env.JT_STORE_TRACKS
  ? JSON.parse(readFileSync(process.env.JT_STORE_TRACKS, 'utf8'))
  : { ok: true, tracks: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, title: i === 6 ? 'A Song With a Very Long Name That Has to Wrap Onto Another Line of the Sheet' : `Song ${i + 1}`, seconds: 150 + i * 17, ...(i === 9 ? {} : { previewUrl: 'https://example.invalid/t.mp3' }) })) }
const asked = [], saved = [], songsAsked = []

export function setup(backend) {
  backend.override('recordStoreCached', () => null)
  backend.override('recordStoreRefresh', () => page)
  backend.override('recordStoreSaved', (id) => { saved.push(id); return true })
  backend.override('recordStoreTracks', (id) => { songsAsked.push(id); return tracks.ok === undefined ? { ok: true, tracks: tracks.tracks } : tracks })
  backend.override('recordStoreNotForMe', (id, away) => {
    asked.push([id, away])
    if (away) page = { ...page, gone: page.records.find((r) => r.id === id), at: page.records.findIndex((r) => r.id === id), records: page.records.filter((r) => r.id !== id) }
    else { const records = [...page.records]; records.splice(page.at, 0, page.gone); page = { ...page, records } }
    return true
  })
}

const look = `(() => { const v = document.querySelector('.rs-page'); const cut = [...v.querySelectorAll('.rs-title, .rs-artist, .rs-why, .rs-kind')].filter((e) => e.scrollWidth > e.clientWidth + 1).length
  const n = (sel) => v.querySelectorAll(sel).length
  return { today: n('.rs-today .rs-card'), rows: n('.rs-ipods .rs-card'), grid: n('.rs-grid .rs-card'), cards: n('.rs-card'), why: n('.rs-today .rs-why'), parts: [...v.querySelectorAll('.rs-part h2')].map((e) => e.textContent),
    saves: n('.rs-card .rs-save') + n('.rs-card .rs-owned'), notes: [...v.querySelectorAll('.rs-card .rs-note')].map((e) => e.textContent), cut, fits: v.scrollWidth <= v.clientWidth + 1, line: v.querySelector('.rs-line').textContent } })()`

export default async function recordStore(h) {
  const isNew = (r) => r.week === page.week
  const pods = page.ipods.flatMap((p) => p.records)
  const fresh = page.records.filter(isNew).length + pods.filter(isNew).length
  const rest = page.records.filter((r) => !isNew(r))
  const n = page.records.length + pods.length, back = page.past.reduce((t, p) => t + p.records.length, 0)
  await h.clickText('Record Store', { within: '.sidebar', exact: true })
  await h.waitFor(`!!document.querySelector('.rs-today .rs-card')`, { timeout: 8000, what: 'what came today' })
  await h.settle()
  await new Promise((r) => setTimeout(r, 2500))
  const first = await h.page(look)
  await h.screenshot('store-top')
  if (pods.some((r) => !isNew(r))) {
    await h.page(`document.querySelector('.rs-ipods').scrollIntoView()`)
    await h.settle()
    await h.screenshot('store-ipods')
  }
  await h.page(`document.querySelector('.rs-page').scrollTo(0, 99999)`)
  await h.settle()
  await h.screenshot('store-shelves')
  // An album opens to its songs; nothing plays until a click.
  await h.page(`document.querySelector('.rs-today .rs-songs, .rs-grid .rs-songs').click()`)
  await h.waitFor(`!!document.querySelector('.rs-sheet .rs-track, .rs-sheet .rs-songlist-note')`, { timeout: 4000, what: 'the album’s songs' })
  await h.settle()
  const sheet = await h.page(`(() => { const s = document.querySelector('.rs-sheet'); return { songs: s.querySelectorAll('.rs-track').length, plays: s.querySelectorAll('.rs-track-play:not(.rs-track-play--none)').length,
    head: s.querySelector('.rs-songlist-head').textContent, why: !!s.querySelector('.rs-why'), playing: s.querySelectorAll('.rs-track--playing').length, cut: [...s.querySelectorAll('.rs-track-title')].filter((e) => e.scrollWidth > e.clientWidth + 1).length } })()`)
  await h.screenshot('store-album')
  await h.clickText('Close', { within: '.rs-sheet' })
  await h.settle()
  const closed = await h.page(`!document.querySelector('.rs-sheet')`)
  // A small record says why, and Save tells homemini whatever shelf it is on.
  let why = true
  if (rest.some((r) => r.type === 'song')) {
    await h.page(`[...document.querySelectorAll('.rs-part[aria-label="Songs"] .rs-title-open')][0].click()`)
    await h.settle()
    why = await h.page(`!!document.querySelector('.rs-sheet .rs-why') && !document.querySelector('.rs-sheet .rs-songlist')`)
    await h.clickText('Close', { within: '.rs-sheet' })
    await h.settle()
  }
  // Down here, Undo is on the screen.
  await h.page(`document.querySelector('.rs-grid .rs-nope--x').click()`)
  await h.settle()
  const toast = await h.page(`(() => { const r = document.querySelector('.undo-toast').getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight })()`)
  const downTo = await h.page(`document.querySelectorAll('.rs-page .rs-card').length`)
  await h.screenshot('store-undo-below')
  await h.clickText('Undo', { within: '.undo-toast' })
  await h.waitFor(`document.querySelectorAll('.rs-page .rs-card').length === ${n}`, { timeout: 4000, what: 'the small record back' })
  await h.page(`document.querySelector('.rs-page').scrollTo(0, 0)`)
  await h.clickText('Not for me', { within: '.rs-today' })
  await h.settle()
  const gone = await h.page(look)
  await h.screenshot('store-not-for-me')
  await h.clickText('Undo', { within: '.undo-toast' })
  await h.waitFor(`document.querySelectorAll('.rs-page .rs-card').length === ${n}`, { timeout: 4000, what: 'the record back' })
  let past = null
  if (back) {
    await h.clickText(`The back room (${back})`, { within: '.rs-line' })
    await h.settle()
    past = await h.page(`({ h1: document.querySelector('.rs-head h1').textContent, days: [...document.querySelectorAll('.rs-part h2')].map((e) => e.textContent), cards: document.querySelectorAll('.rs-card').length })`)
    await h.screenshot('store-back-room')
  }
  const made = !process.env.JT_STORE_PAGE
  const pass = first.today === fresh && first.why === fresh && first.cards === n && first.rows === pods.filter((r) => !isNew(r)).length && first.grid === rest.length &&
    first.saves === n && first.cut === 0 && first.fits && !/\d+ records/.test(first.line) &&
    sheet.songs > 0 && sheet.playing === 0 && sheet.cut === 0 && sheet.why && songsAsked.length === 1 && closed && why && toast && downTo === n - 1 &&
    gone.cards === n - 1 && gone.today === fresh - 1 && gone.grid === rest.length &&
    asked.length === 4 && asked.every(([, away], i) => away === (i % 2 === 0)) &&
    (!back || (past.h1 === 'The back room' && past.cards === back)) &&
    (!made || (first.notes.join('|') === 'Couldn’t find a copy|The download didn’t finish' && first.parts.join('|') === 'New today 12|For your iPods 6|Albums 5|Songs 7' && past.days[0] === 'Sunday, December 20 7' && sheet.songs === 12 && sheet.plays === 11 && /^Songs12 songs, \d+ minutes$/.test(sheet.head)))
  h.note('recordStore', { pass, first, gone: gone.cards, sheet, closed, why, toast, asked, saved, past })
  console.log(`record store: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify({ first, gone, sheet, closed, why, toast, downTo, asked: asked.length, songsAsked: songsAsked.length, past })}`)
}
