// ARTIST AND ALBUM PAGES — pictures of the two rebuilt pages (Brief 275, 2026-12-24): each page's
// first screen and scrolled, for comparing against the approved drawings and for pixel diffs later.
//
// The fake main gives the library's largest artist everything the page can show, all made up:
// a profile (place and years, a story, labels / sound / influences, a band with photos), homemini's
// extras (Top 1000 count, iPods, two records not owned, the nearest artists) and album credits.
// Every album gets a cover (drawn from its name by lib/art.mjs).
//
// Run (pictures only, so jt-heavy or not does not matter):
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artist-album-pages.mjs --label pages-1440 --shots
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/artist-album-pages.mjs --label pages-1000 --shots --width 1000
// RIG_PAGES_BARE=1: the artist has no profile and no extras (what a page says with nothing to say).
// RIG_PAGES_ARTIST / RIG_PAGES_ALBUM: open this artist / this album instead of the largest / the first.

import { readFileSync } from 'node:fs'

const BARE = process.env.RIG_PAGES_BARE === '1'
// the line-up in the synthetic profile below: on a record's credits they are the band
const BAND = ['Ada Marsh', 'Tom Reyes', 'Wen Okafor']
const fnv = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
const key = (n) => String(n ?? '').trim().toLowerCase()

let A = ''
let near = []

function profileOf(name) {
  const member = (who, roles, i) => ({ name: who, roles, photo: { url: `/api/artist-photo/m${fnv(`m${i}:${key(name)}`).toString(16)}.jpg`, source: 'commons' } })
  return {
    version: 1, name, kind: 'group',
    oneLiner: 'A made-up band for the rig.',
    origin: { place: 'Halifax, Nova Scotia', since: '1987', until: '1994' },
    bio: {
      lede: `When ${name} first played under that name, the flyer listed every name they had already tried. They kept the last one because the printer had run out of paper.`,
      body: 'Their records came out of a harbour town with one venue and two record shops. Songs bolted quiet verses onto loud choruses, and the tapes were mixed in a boathouse over two winters.\n\nThe second album found its audience a year after it came out, on college radio first. They toured it for eighteen months and came home to write the third in six weeks.\n\nThey stopped in 1994. The rooms they played are mostly gone; the records are not.',
      sources: [{ label: 'Wikipedia', url: 'https://en.wikipedia.org/' }], checkedAt: '2026-12-01T00:00:00.000Z',
    },
    facts: [
      { label: 'Labels', value: 'Boathouse, Northern Signal' },
      { label: 'Sound', value: 'Alternative rock, noise pop, college rock' },
      { label: 'Influences', value: near.slice(0, 3).join(', ') || 'Nobody in this library' },
    ],
    members: { mode: 'classic', era: '1991–1994', people: [member('Ada Marsh', ['vocals', 'guitar'], 0), member('Tom Reyes', ['bass'], 1), member('Wen Okafor', ['drums'], 2)] },
    updatedAt: '2026-12-01T00:00:00.000Z',
  }
}
const stateOf = (name) => {
  if (BARE || key(name) !== key(A)) return { name, profile: null, source: 'missing', photos: {}, fetchedAt: 1 }
  const profile = profileOf(name)
  const photos = {}
  for (const m of profile.members.people) photos[m.photo.url] = `mem-${m.photo.url.split('/').pop().replace(/\.jpg$/, '')}`
  return { name, profile, source: 'cache', photos, fetchedAt: 1 }
}

export function setup(backend) {
  const { picks } = backend
  A = process.env.RIG_PAGES_ARTIST || picks.topArtists[0].name
  near = picks.artistNames.filter((n) => key(n) !== key(A)).slice(0, 6)

  // A cover for every album: the synthetic library has no artwork index.
  const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : null }
  const lib = arg('library') || '15k'
  const path = /^\d+k$/.test(lib) ? new URL(`../.out/fixtures/library-${lib}.json`, import.meta.url) : lib
  const tracks = JSON.parse(readFileSync(path, 'utf-8')).tracks || []
  const map = {}
  for (const t of tracks) {
    if (!t.artist || !t.album) continue
    map[`${t.artist.toLowerCase().trim()}|||${t.album.toLowerCase().trim()}`] = `c${fnv(`${t.artist}|||${t.album}`).toString(16)}`
  }
  backend.override('loadArtworkMap', () => ({ ok: true, map }))

  backend.override('artistProfileAll', async () => ({ ok: true, states: BARE ? [] : [stateOf(A)], complete: true }))
  backend.override('artistProfileGet', async (name) => ({ ok: true, state: stateOf(name) }))
  backend.override('artistProfileRefresh', async (name) => ({ ok: true, state: stateOf(name) }))
  backend.override('artistProfileSync', async () => ({ ok: true }))
  backend.override('artistProfilePrefetch', async () => ({ ok: true, started: 0 }))
  backend.override('artistExtrasAll', async () => ({
    ok: true,
    extras: BARE ? {} : {
      [A]: {
        recordsKnown: true,
        notOwned: [{ title: 'The Winter Tapes', year: 1988, type: 'album' }, { title: 'Last Ferry Home', year: 1994, type: 'album' }],
        near, top1000: 10, ipods: 2,
      },
    },
  }))
  // The album page: his Top 1000 (every sixth song of the artist), and the record's facts, story
  // and personnel as main would answer them from its caches. All made up.
  const mine = tracks.filter((t) => key(t.albumArtist || t.artist) === key(A))
  backend.override('top1000List', async () => ({
    ok: true,
    value: { list: BARE ? [] : mine.filter((_, i) => i % 6 === 0).map((t, i) => ({ id: t.id, rank: 40 + i * 37 })), comparedTo: null },
  }))
  backend.override('getAlbumInfo', async () => (BARE ? { ok: false } : { ok: true, credits: { released: '', label: 'Boathouse', producer: 'Sal Whitcombe', recorded: '' } }))
  backend.override('getAlbumBlurb', async (artist, album) => (BARE ? { ok: false } : {
    ok: true,
    blurb: `${album} was the second album by ${artist}, recorded over two winters in a boathouse with the windows open. It was the first record the band made with a producer, and the first to be pressed outside their own town. The sleeve photograph was taken from the ferry on the morning the tapes were finished. Three of its songs were re-recorded from an earlier cassette, and the last one was cut in a single take.`,
  }))
  backend.override('getAlbumPersonnel', async (artist, album) => {
    if (BARE) return { ok: true, people: [], trackCount: 0 }
    const n = tracks.filter((t) => key(t.albumArtist || t.artist) === key(artist) && key(t.album) === key(album)).length || 10
    const all = Array.from({ length: n }, (_, i) => i + 1)
    const on = (name, roles, nums = all) => ({ name, roles, member: BAND.includes(name), tracks: nums.length, credits: roles.map((role) => ({ role, tracks: nums })) })
    return {
      ok: true, trackCount: n,
      people: [
        on('Ada Marsh', ['lead vocals', 'guitar']), on('Tom Reyes', ['bass', 'backing vocals']), on('Wen Okafor', ['drums']),
        on('Lena Voss', ['cello'], [Math.min(5, n)]), on('Ines Albrecht', ['trumpet'], [Math.min(2, n), Math.min(7, n)]),
        on('Sal Whitcombe', ['producer']), on('Dee Lindqvist', ['mixing']), on('Hollis Bay', ['mastering'], []),
        on('Marta Quill', ['engineer']), on('Jonah Pike', ['design'], []),
      ],
    }
  })
  backend.override('coverColoursAll', async () => ({ ok: true, colours: {} }))
  backend.override('coverColoursLearn', async () => ({ ok: true, changed: 0 }))
}

export default async function artistAlbumPages(h) {
  const side = (text) => () => h.clickText(text, { within: '.sidebar', exact: true })
  const scrollTo = (sel, top) => h.page(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) el.scrollTop = ${top}; return el ? el.scrollTop : null })()`)
  await h.move(720, 450)
  await h.settle(400, 3000)

  await h.step('artists', side('Artists'), { expect: 'artists' })
  await h.step('artist', () => h.click({ selector: '.ag-name', text: A }), { expect: 'artist:', shot: '01-artist' })
  h.note('artist page', await h.page(`(() => {
    const q = (s) => [...document.querySelectorAll(s)].map((e) => (e.textContent || '').trim())
    const name = document.querySelector('.ad-name')
    return {
      eyebrow: q('.ad-eyebrow')[0] ?? null, name: q('.ad-name')[0] ?? null,
      nameSize: name ? getComputedStyle(name).fontSize : null, nameFits: name ? name.scrollWidth <= name.clientWidth + 1 : null,
      numbers: q('.ad-num'), sections: q('.ad-sec'), songs: q('.ad-song-title').length, tiles: q('.ad-cover-title').length,
      posters: document.querySelectorAll('.ad-poster').length, members: q('.ad-member-name'), near: q('.ad-near-name'), facts: q('.ad-facts dt'),
      page: getComputedStyle(document.querySelector('.artist-detail')).backgroundColor,
      cut: [...document.querySelectorAll('.artist-detail *')].filter((e) => getComputedStyle(e).textOverflow === 'ellipsis').length,
    }
  })()`))
  await scrollTo('.artist-detail', 400)
  await h.settle(300, 3000)
  await h.screenshot('02-artist-scrolled')
  await scrollTo('.artist-detail', 100000)
  await h.settle(300, 3000)
  await h.screenshot('03-artist-end')
  await scrollTo('.artist-detail', 0)
  await h.settle(200, 3000)

  const album = process.env.RIG_PAGES_ALBUM
  await h.step('album (from artist)', () => h.click(album ? { selector: '.ad-cover-title', text: album } : { selector: '.ad-cover-title' }), { expect: 'album:', shot: '04-album' })
  const albumFacts = () => h.page(`(() => {
    const q = (s) => [...document.querySelectorAll(s)].map((e) => (e.textContent || '').trim())
    const title = document.querySelector('.apg-title')
    const left = document.querySelector('.apg-left')
    const page = document.querySelector('.album-page')
    return {
      eyebrow: q('.apg-eyebrow')[0] ?? null, title: q('.apg-title')[0] ?? null,
      titleSize: title ? getComputedStyle(title).fontSize : null, titleFits: title ? title.scrollWidth <= title.clientWidth + 1 : null,
      buttons: q('.apg-actions .ad-btn'), pager: q('.apg-pager')[0] ?? null,
      rows: document.querySelectorAll('.apg-songs .songs-row').length, playLines: document.querySelectorAll('.songs-playline').length,
      numbers: q('.apg-nums .ad-num'), sections: q('.apg-right .ad-sec'), band: q('.apg-band .ad-member-name'),
      credits: q('.apg-credits dt'), creditsAll: q('.apg-credits-all')[0] ?? null, moreBy: q('.apg-moreby .ad-cover-title').length,
      leftTop: left ? Math.round(left.getBoundingClientRect().top - page.getBoundingClientRect().top) : null,
      cover: (() => { const c = document.querySelector('.album-page-cover'); return c ? Math.round(c.getBoundingClientRect().width) : null })(),
      page: page ? getComputedStyle(page).backgroundColor : null,
      cut: [...document.querySelectorAll('.album-page *:not(.title-row-text):not(.songs-cell):not(.songs-header-cell)')].filter((e) => getComputedStyle(e).textOverflow === 'ellipsis').length,
      sideways: (() => { const sc = document.querySelector('.apd-scroll'); return sc ? sc.scrollWidth - sc.clientWidth : null })(),
    }
  })()`)
  h.note('album page', await albumFacts())
  await scrollTo('.apd-scroll', 420)
  await h.settle(300, 3000)
  await h.screenshot('05-album-scrolled')
  h.note('album page, scrolled (the left column holds still: leftTop)', await albumFacts())
  // a record with no credits has no "All N credits" (the bare run)
  if (await h.page(`!!document.querySelector('.apg-credits-all')`)) await h.step('all credits', () => h.click({ selector: '.apg-credits-all' }), { nav: false })
  await scrollTo('.apd-scroll', 100000)
  await h.settle(300, 3000)
  await h.screenshot('06-album-end')
  await scrollTo('.apd-scroll', 0)
  await h.step('next album (the pager)', () => h.click({ selector: '.apg-pager-btn:not(:disabled)' }), { expect: 'album:', shot: '07-album-next' })
}
