// The Record Store (Brief 273): the front table, the bins, Not for me and its Undo, Past weeks.
// The page's data: JT_STORE_PAGE=<a saved GET /api/store-picks answer>, else made-up records.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/record-store.mjs --shots
import { readFileSync } from 'node:fs'

const GENRES = ['Punk', 'Alternative', 'Hip-Hop', 'Electronic', 'Rock', 'Soul', 'Pop', 'Jazz']
const made = (n, week, tag) => Array.from({ length: n }, (_, i) => ({
  id: `song:${tag}${i}`, type: i % 3 ? 'song' : 'album', artist: `${tag} Artist ${i}`, week, year: 1980 + i,
  title: i % 5 === 4 ? `A Very Long Title That Has to Wrap Onto Several Lines ${i}` : `${tag} Title ${i}`,
  why: 'A bass-and-drums stomp with a shouted hook that gets more frantic on each pass.', genre: GENRES[i % GENRES.length], ...(i < 6 ? { front: true } : {}), ...(i % 3 ? {} : { trackCount: 12 }), previewUrl: 'https://example.invalid/a.mp3',
}))
let page = process.env.JT_STORE_PAGE
  ? JSON.parse(readFileSync(process.env.JT_STORE_PAGE, 'utf8'))
  : { week: '2026-12-18', late: true, records: made(30, '2026-12-18', 'New'), ipods: ['Gen 1', 'Indie Sleaze', 'Y2K', 'punkPod'].map((name) => ({ id: name, name, records: made(5, '2026-12-18', name).map((r) => ({ ...r, front: undefined, ipodId: name })) })), past: [{ week: '2026-12-11', records: made(12, '2026-12-11', 'Old') }] }
page.ipods ??= []
const asked = []

export function setup(backend) {
  backend.override('recordStoreCached', () => null)
  backend.override('recordStoreRefresh', () => page)
  backend.override('recordStoreNotForMe', (id, away) => {
    asked.push([id, away])
    if (away) page = { ...page, gone: page.records.find((r) => r.id === id), at: page.records.findIndex((r) => r.id === id), records: page.records.filter((r) => r.id !== id) }
    else { const records = [...page.records]; records.splice(page.at, 0, page.gone); page = { ...page, records } }
    return true
  })
}

const look = `(() => { const v = document.querySelector('.rs-page'); const cut = [...v.querySelectorAll('.rs-title, .rs-artist, .rs-why')].filter((e) => e.scrollWidth > e.clientWidth + 1).length
  return { front: v.querySelectorAll('.rs-front .rs-card').length, bins: [...v.querySelectorAll('.rs-bins h2')].map((e) => e.textContent), cards: v.querySelectorAll('.rs-card').length, cut, fits: v.scrollWidth <= v.clientWidth + 1, line: v.querySelector('.rs-line').textContent } })()`

export default async function recordStore(h) {
  const n = page.records.length + page.ipods.reduce((t, p) => t + p.records.length, 0), hasPast = page.past.length > 0
  await h.clickText('Record Store', { within: '.sidebar', exact: true })
  await h.waitFor(`!!document.querySelector('.rs-front .rs-card')`, { timeout: 8000, what: 'the front table' })
  await h.settle()
  await new Promise((r) => setTimeout(r, 2500))
  const first = await h.page(look)
  await h.screenshot('store-top')
  if (page.ipods.length) {
    await h.page(`document.querySelector('.rs-ipods').scrollIntoView()`)
    await h.settle()
    await h.screenshot('store-ipods')
  }
  await h.page(`document.querySelector('.rs-page').scrollTo(0, 99999)`)
  await h.settle()
  await h.screenshot('store-bins')
  // Down here, a small record opens with its reason, and Undo is on the screen.
  await h.page(`document.querySelector('.rs-bins:not(.rs-ipods) .rs-title-open').click()`)
  await h.settle()
  const why = await h.page(`document.querySelector('.rs-sheet .rs-why')?.textContent ?? null`)
  await h.screenshot('store-record')
  await h.clickText('Close', { within: '.rs-sheet' })
  await h.settle()
  const closed = await h.page(`!document.querySelector('.rs-sheet')`)
  await h.page(`document.querySelector('.rs-bins:not(.rs-ipods) .rs-nope--x').click()`)
  await h.settle()
  const toast = await h.page(`(() => { const r = document.querySelector('.undo-toast').getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight })()`)
  const downTo = await h.page(`document.querySelectorAll('.rs-page .rs-card').length`)
  await h.screenshot('store-undo-below')
  await h.clickText('Undo', { within: '.undo-toast' })
  await h.waitFor(`document.querySelectorAll('.rs-page .rs-card').length === ${n}`, { timeout: 4000, what: 'the small record back' })
  await h.page(`document.querySelector('.rs-page').scrollTo(0, 0)`)
  await h.clickText('Not for me', { within: '.rs-front' })
  await h.settle()
  const gone = await h.page(look)
  await h.screenshot('store-not-for-me')
  await h.clickText('Undo', { within: '.undo-toast' })
  await h.waitFor(`document.querySelectorAll('.rs-page .rs-card').length === ${n}`, { timeout: 4000, what: 'the record back' })
  let past = null
  if (hasPast) {
    await h.clickText('Past weeks', { within: '.rs-line' })
    await h.settle()
    past = await h.page(`({ h1: document.querySelector('.rs-head h1').textContent, weeks: [...document.querySelectorAll('.rs-bin h2')].map((e) => e.textContent) })`)
    await h.screenshot('store-past')
  }
  const pass = first.front === Math.min(6, n) && first.cards === n && first.cut === 0 && first.fits && gone.cards === n - 1 &&
    !!why && closed && toast && downTo === n - 1 && gone.front === Math.min(6, n) - 1 &&
    asked.length === 4 && asked.every(([, away], i) => away === (i % 2 === 0)) && (!hasPast || (past.h1 === 'Past weeks' && past.weeks[0] === 'Friday, December 11'))
  h.note('recordStore', { pass, first, gone: gone.cards, why, closed, toast, asked, past })
  console.log(`record store: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify({ first, gone, why, closed, toast, downTo, asked: asked.length, past })}`)
}
