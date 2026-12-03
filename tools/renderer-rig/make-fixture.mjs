// make-fixture.mjs — deterministic synthetic libraries for the renderer rig.
//
//   node tools/renderer-rig/make-fixture.mjs                 → .out/fixtures/library-{15k,30k,50k}.json
//   node tools/renderer-rig/make-fixture.mjs --sizes 15k     → just one
//
// Same seed → byte-identical files on every machine, so a number measured on one
// run can be compared with any later run. The shape follows Jake's real library
// (2026-12-02: 14,934 tracks, 2,674 artists, 3,782 albums, 45 playlists, largest
// desktop playlist 518 songs; ~18% of tracks per artist name, ~25% per album),
// with none of its content: every name here is generated.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const here = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const sizesArg = argv.includes('--sizes') ? argv[argv.indexOf('--sizes') + 1] : '15k,30k,50k'
const outDir = join(here, '.out', 'fixtures')

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['Blue', 'Night', 'River', 'Static', 'Gold', 'Paper', 'Echo', 'Velvet', 'Neon', 'Glass', 'Summer', 'Ghost', 'Iron', 'Honey', 'Silver', 'Wild', 'Quiet', 'Electric', 'Broken', 'Hollow', 'Crystal', 'Desert', 'Midnight', 'Rose', 'Thunder', 'Satellite', 'Ocean', 'Cherry', 'Fever', 'Lantern', 'Canyon', 'Orbit', 'Shadow', 'Signal', 'Harbor', 'Mirror', 'Smoke', 'Saint', 'Tiger', 'Window']
const ACCENTED = ['Sigur Rós', 'Beyoncé', 'Motörhead', 'Café Tacvba', 'Björk', 'Mötley Crüe', 'Jóhann', 'Ólafur', 'Zoë', 'Señor']
const GENRES = ['Rock', 'Indie Rock', 'Hip-Hop', 'Pop', 'Electronic', 'Jazz', 'Soul', 'Punk', 'Alternative', 'Classic Rock', 'R&B', 'Folk', 'Metal', 'Country', 'Reggae', 'Funk', 'Grunge', 'Indie Pop', 'Blues', 'Ambient', 'House', 'Garage Rock', 'Post-Punk', 'Shoegaze', 'Americana Rock']
const CODECS = [['alac', 0.62], ['aac', 0.3], ['mp3', 0.06], ['flac', 0.02]]

function build(n, seed) {
  const rnd = mulberry32(seed)
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const name = (k) => Array.from({ length: k }, () => pick(WORDS)).join(' ')
  const nArtists = Math.round(n * 0.179)
  const artists = []
  const seen = new Set()
  for (let i = 0; i < nArtists; i++) {
    let a = i % 97 === 0 ? `${pick(ACCENTED)} ${pick(WORDS)}` : `${rnd() < 0.3 ? 'The ' : ''}${name(1 + Math.floor(rnd() * 2))}`
    while (seen.has(a)) a = `${a} ${i}`
    seen.add(a)
    artists.push(a)
  }
  // Zipf-ish artist weights: a few artists hold many albums (Jake's biggest: 16 albums / 209 songs).
  const weights = artists.map((_, i) => 1 / Math.pow(i + 1, 0.45))
  const total = weights.reduce((x, y) => x + y, 0)
  const cum = []
  let acc = 0
  for (const w of weights) { acc += w / total; cum.push(acc) }
  const pickArtist = () => { const r = rnd(); let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m } return artists[lo] }
  const tracks = []
  const t0 = Date.UTC(2024, 0, 1)
  const span = Date.UTC(2026, 11, 1) - t0
  let albumNo = 0
  while (tracks.length < n) {
    albumNo++
    const artist = pickArtist()
    const album = `${name(1 + Math.floor(rnd() * 3))}${albumNo % 13 === 0 ? ' (Deluxe Edition)' : ''}`
    const r = rnd()
    const count = Math.min(n - tracks.length, r < 0.6 ? 1 + Math.floor(rnd() * 2) : r < 0.93 ? 3 + Math.floor(rnd() * 9) : 10 + Math.floor(rnd() * 11))
    const year = 1960 + Math.floor(rnd() * 67)
    const genre = pick(GENRES)
    const added = t0 + Math.floor(rnd() * span)
    const compilation = rnd() < 0.04
    for (let k = 0; k < count; k++) {
      const id = tracks.length
      const plays = rnd() < 0.35 ? 0 : Math.floor(Math.pow(rnd(), 3) * 300)
      const codec = (() => { let x = rnd(); for (const [c, p] of CODECS) { if ((x -= p) < 0) return c } return 'alac' })()
      const t = {
        id, title: `${name(1 + Math.floor(rnd() * 3))}`, artist: compilation ? pickArtist() : artist, album, genre, year,
        duration: 90000 + Math.floor(rnd() * 330000), trackNumber: k + 1, trackCount: count, discNumber: 1, discCount: 1,
        playCount: plays, dateAdded: new Date(added).toISOString().slice(0, 10), fileSize: 2_000_000 + Math.floor(rnd() * 60_000_000),
        rating: rnd() < 0.08 ? 5 : 0, path: `:iPod_Control:Music:F${String(id % 50).padStart(2, '0')}:synth_${id}.${codec === 'aac' || codec === 'alac' ? 'm4a' : codec}`,
        codec, audioFingerprint: createHash('sha1').update(`synth-${seed}-${id}`).digest('hex').slice(0, 16),
      }
      if (compilation) t.albumArtist = 'Various Artists'
      if (plays > 0) t.lastPlayedAt = added + Math.floor(rnd() * (Date.UTC(2026, 11, 2) - added))
      if (t.rating === 5) t.starredAt = String(added + 86400000)
      if (rnd() < 0.7) { t.bpm = 70 + Math.floor(rnd() * 110); t.camelotKey = `${1 + Math.floor(rnd() * 12)}${rnd() < 0.5 ? 'A' : 'B'}` }
      tracks.push(t)
    }
  }
  // 45 playlists: 40 made on the desktop (pl-…), 5 from the phone (mobile:…); sizes like Jake's (largest 518).
  const playlists = []
  for (let i = 0; i < 45; i++) {
    const size = i === 0 ? Math.round(518 * n / 14934) : Math.max(5, Math.floor(Math.pow(rnd(), 2) * 300 * n / 14934))
    const ids = new Set()
    while (ids.size < Math.min(size, n)) ids.add(Math.floor(rnd() * n))
    const desktop = i < 40
    playlists.push({ id: desktop ? `pl-${1790000000000 + i * 1000003}` : `mobile:${createHash('sha1').update(`pl-${i}`).digest('hex').slice(0, 8)}`, name: `${name(2)} ${i + 1}`, trackIds: [...ids] })
  }
  return { tracks, playlists }
}

mkdirSync(outDir, { recursive: true })
for (const s of sizesArg.split(',').map((x) => x.trim()).filter(Boolean)) {
  const n = Number(s.replace(/k$/, '')) * (s.endsWith('k') ? 1000 : 1)
  const lib = build(n, 0x4a54 + n)
  const p = join(outDir, `library-${s}.json`)
  writeFileSync(p, JSON.stringify(lib, null, 2))
  const artists = new Set(lib.tracks.map((t) => (t.albumArtist || t.artist).toLowerCase()))
  const albums = new Set(lib.tracks.map((t) => `${(t.albumArtist || t.artist).toLowerCase()}|||${t.album.toLowerCase()}`))
  const sha = createHash('sha256').update(JSON.stringify(lib)).digest('hex').slice(0, 12)
  console.log(`${p}: ${lib.tracks.length} tracks, ${artists.size} artists, ${albums.size} albums, ${lib.playlists.length} playlists (sha256 ${sha})`)
}
