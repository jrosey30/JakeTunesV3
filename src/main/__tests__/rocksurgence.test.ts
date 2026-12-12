import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readRocksurgence, parseRocksurgenceBatch } from '../rocksurgence-reader.ts'
import { weeklySource } from '../rocksurgence-shelf.ts'
import { buildShopPage } from '../../common/record-shop-page.ts'

const week = '2025-01-03'
const picks = ['One', 'Two', 'Three', 'Four', 'Five'].map((artist, i) => ({
  artist, title: 'Track ' + i, year: 2024, why: 'A great riff.', url: 'https://example.org/' + i,
}))
const data = (date = week, songs = picks) => JSON.stringify({ version: 1, week: date, picks: songs })
const file = (dir: string, date = week) => join(dir, 'rocksurgence-' + date + '.json')

test('weekly format: date, version, cardinality, years, artists, safe sources', () => {
  assert.deepEqual(parseRocksurgenceBatch(data(), week), picks)
  for (const bad of [{ year: 2018 }, { year: 2026 }, { url: 'javascript:alert(1)' },
    { url: 'https://user:pass@example.org/' }, { artist: 'The Two' }, { title: '' }, { why: ' ' }]) {
    assert.throws(() => parseRocksurgenceBatch(data(week, [{ ...picks[0], ...bad }, ...picks.slice(1)]), week))
  }
  assert.throws(() => parseRocksurgenceBatch(data(week, picks.slice(1)), week))
  assert.throws(() => parseRocksurgenceBatch(data(), '2025-01-10'))
  assert.throws(() => parseRocksurgenceBatch(data().replace('"version":1', '"version":2'), week))
  assert.throws(() => parseRocksurgenceBatch(data('2025-01-04'), '2025-01-04'))
})

test('read only a valid dated file; partial, oversized, future and linked files cannot replace last Friday', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jt-weekly-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const now = new Date('2025-01-25T12:00:00Z')
  await writeFile(file(dir), data())
  await writeFile(file(dir, '2025-01-10'), '{')
  await writeFile(file(dir, '2025-01-17'), ' '.repeat(33000))
  await symlink(file(dir), file(dir, '2025-01-24'))
  await writeFile(file(dir, '2025-01-31'), data('2025-01-31'))
  const result = await readRocksurgence(undefined, dir, now)
  assert.equal(result?.week, week)
  assert.deepEqual(result?.weeks, ['2025-01-17', '2025-01-10', week])
  assert.equal(await readRocksurgence('../elsewhere', dir, now), null)
  await writeFile(file(dir, '2025-01-17'), data('2025-01-17'))
  assert.equal((await readRocksurgence(undefined, dir, now))?.week, '2025-01-17')
  assert.equal((await readRocksurgence(week, dir, now))?.week, week)
})

test('ownership, vetoes and list checks precede lookups; mismatched previews never attach', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'jt-shelf-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(file(directory), data())
  let lookups = 0
  const read = weeklySource({ directory, library: async () => [picks[0]],
    feedback: async () => ({ notForMe: { two: true }, served: {} }),
    listed: async () => a => a === 'Three',
    lookup: async p => { lookups++; return { ...p, title: p.artist === 'Four' ? p.title + ' Live' : p.title, previewUrl: 'sample' } },
    score: async () => [77, 88] })
  const one = read()
  assert.equal(read(), one)
  const shelf = await one
  assert.deepEqual(shelf?.cards.map(c => [c.artist, c.previewUrl, c.brainPct]), [['Four', undefined, 77], ['Five', 'sample', 88]])
  await read(week)
  assert.equal(lookups, 2)
  assert.equal(await read('not-a-date'), null)
})

test('one card per song; iPod list assignment wins, weekly order beats generic lanes', () => {
  const cards = picks.map(p => ({ artist: p.artist, title: p.title, type: 'song' as const, lane: 'rocksurgence', year: '2024' }))
  const page = buildShopPage({ weekly: cards, wanted: [{ listId: 'a', listName: 'a', title: 'Wanted', cards: [cards[0]] }],
    lanes: [{ id: 'songs', cards: cards.slice().reverse() }], year: '2024' })
  assert.equal(page.ipods[0].cards.length, 1)
  assert.deepEqual(page.weekly.map(s => s.card), cards.slice(1))
  assert.equal(page.outThisYear.length, 0)
  assert.equal(page.counts.total, 5)
})

// 2026-12-12 (Jake: "Use Synology Cloud Sync to pull the JakeTunes Rocksurgence
// Google Drive folder into a dedicated NAS folder, download-only. Have JakeTunes
// read from that location using the existing infrastructure"). The NAS is never
// read on the shelf's path: a valid Friday is copied to this Mac when the NAS
// answers, and the shelf reads the copy, so it holds away from home.
import { mirrorRocksurgence } from '../rocksurgence-reader.ts'
import { readFile, readdir as readdirP, mkdir as mkdirP } from 'node:fs/promises'

test('a valid Friday on the NAS is copied here; a broken, linked or oversized one is not', async t => {
  const nas = await mkdtemp(join(tmpdir(), 'jt-nas-'))
  const local = join(await mkdtemp(join(tmpdir(), 'jt-local-')), 'rocksurgence')
  t.after(() => Promise.all([rm(nas, { recursive: true, force: true }), rm(local, { recursive: true, force: true })]))
  await writeFile(file(nas), data())
  await writeFile(file(nas, '2025-01-10'), '{')
  await writeFile(file(nas, '2025-01-17'), ' '.repeat(33000))
  await symlink(file(nas), file(nas, '2025-01-24'))
  await writeFile(join(nas, 'notes.txt'), 'hi')
  assert.deepEqual(await mirrorRocksurgence(async () => nas, local), [week])
  assert.deepEqual((await readdirP(local)).sort(), ['rocksurgence-' + week + '.json'])
  assert.equal(await readFile(file(local), 'utf8'), data())
  assert.deepEqual(await mirrorRocksurgence(async () => nas, local), [], 'a week already here is not copied again')
  // The half-synced Friday finishes syncing: it is copied on the next look.
  await writeFile(file(nas, '2025-01-10'), data('2025-01-10'))
  assert.deepEqual(await mirrorRocksurgence(async () => nas, local), ['2025-01-10'])
})

test('away from home or the NAS slow: nothing is touched and the copies here still serve', async t => {
  const local = join(await mkdtemp(join(tmpdir(), 'jt-local-')), 'rocksurgence')
  t.after(() => rm(local, { recursive: true, force: true }))
  await mkdirP(local, { recursive: true })
  await writeFile(file(local), data())
  assert.deepEqual(await mirrorRocksurgence(async () => undefined, local), [])
  assert.equal((await readRocksurgence(undefined, local, new Date('2025-01-25T12:00:00Z')))?.week, week)
})

test('the shelf copies from the NAS first, then reads only the copy', async t => {
  const nas = await mkdtemp(join(tmpdir(), 'jt-nas-'))
  const local = join(await mkdtemp(join(tmpdir(), 'jt-local-')), 'rocksurgence')
  t.after(() => Promise.all([rm(nas, { recursive: true, force: true }), rm(local, { recursive: true, force: true })]))
  await writeFile(file(nas), data())
  const read = weeklySource({ directory: local, source: async () => nas, library: async () => [],
    feedback: async () => ({ notForMe: {}, served: {} }), listed: async () => () => false,
    lookup: async () => null, score: async () => [] })
  assert.equal((await read())?.cards.length, 5)
  await rm(nas, { recursive: true, force: true })
  assert.equal((await read())?.cards.length, 5, 'still there with the NAS gone')
})
