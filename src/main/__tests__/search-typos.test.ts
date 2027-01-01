import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterSongs, sortSongs } from '../../renderer/utils/songTableRules.ts'
import { buildIndex, search } from '../../renderer/utils/searchIndex.ts'
import { buildWords, closestWord, correctQuery, filterRows } from '../../renderer/utils/closeWords.ts'

// Made-up library: real band names, no one's real list.
const song = (id: number, title: string, artist: string, album: string) => ({ id, title, artist, album, genre: 'Rock', year: 1990 + id })
const songs = [
  song(1, 'Airbag', 'Radiohead', 'OK Computer'), song(2, 'Creep', 'Radiohead', 'Pablo Honey'),
  song(3, 'Halo', 'Beyoncé', 'I Am'), song(4, 'Come Together', 'The Beatles', 'Abbey Road'),
  song(5, 'The Beat', 'Beaten', 'Beats'), song(6, 'Don’t Stop', 'Fleetwood Mac', 'Rumours'),
  song(7, 'Under Pressure', 'Queen', 'Hot Space'), song(8, 'Little Sister', 'Queens of the Stone Age', 'Lullabies'),
  song(9, 'Hollow', 'Hollow Hand', 'Metal Cats'), song(10, 'One', 'Metallica', 'Justice'), song(11, 'Песня', 'Кино', 'Группа'),
]
const ids = (q: string) => filterSongs(songs as never, q).map((s) => (s as { id: number }).id)

test('no words: the very same list, so the page’s own order is untouched', () => {
  assert.equal(filterSongs(songs as never, ''), songs)
  assert.equal(filterSongs(songs as never, '   '), songs)
})

test('a search that finds something is exactly what it was: no close match is added', () => {
  assert.deepEqual(ids('radiohead'), [1, 2])
  assert.deepEqual(ids('radio'), [1, 2])
  assert.deepEqual(ids('queen'), [7, 8])
  assert.deepEqual(ids('beat'), [4, 5])
  assert.deepEqual(ids('1991 airbag'), [1])
})

test('a misspelled word finds what was meant, and only that', () => {
  assert.deepEqual(ids('radiohed'), [1, 2])
  assert.deepEqual(ids('raidohead creep'), [2])
  assert.deepEqual(ids('beatels'), [4])
  assert.deepEqual(ids('metalica'), [10])
  assert.deepEqual(ids('fleetwod mac'), [6])
  assert.deepEqual(ids('quene'), [7, 8])
})

test('accents and apostrophes: typed without them, found', () => {
  assert.deepEqual(ids('beyonce'), [3])
  assert.deepEqual(ids('Beyoncé'), [3])
  assert.deepEqual(ids('beyonse'), [3])
  assert.deepEqual(ids('dont stop'), [6])
  assert.deepEqual(ids('кино'), [11])
})

test('nonsense, short words and marks find nothing rather than something random', () => {
  for (const q of ['zzqxv', 'teh', 'asdfgh', '!!!', '@']) assert.deepEqual(ids(q), [], q)
})

test('found by a typo, the rows still follow the page’s sort', () => {
  const found = filterSongs(songs as never, 'radiohed') as never[]
  assert.deepEqual((sortSongs(found, { column: 'title', direction: 'desc' } as never) as { id: number }[]).map((s) => s.id), [2, 1])
})

test('another letter is often another word: only slips are taken for short ones', () => {
  const w = buildWords(['slut blink blank blank blank memories morrison'])
  assert.equal(closestWord('slnt', w), null)
  assert.equal(closestWord('blnk', w), 'blank')
  assert.equal(closestWord('morisey', w), null)
  assert.equal(correctQuery('blink blank', w), null)
})

test('a record’s fields never run into each other', () => {
  const rows = [{ text: 'Abbey Road\nThe Beatles' }]
  assert.deepEqual(filterRows(rows, ['road the'], (r) => r.text), [])
  assert.deepEqual(filterRows(rows, ['abey road'], (r) => r.text), rows)
})

test('the box at the top of the window: a misspelled artist comes up, a right one is as before', () => {
  const idx = buildIndex(songs as never, [])
  const names = (q: string) => search(idx, q).artists.map((a) => (a.row as { name: string }).name)
  assert.deepEqual(names('radiohed'), ['Radiohead'])
  assert.deepEqual(names('beyonse'), ['Beyoncé'])
  assert.equal(search(idx, 'radiohed').tracks.length, 2)
  assert.equal(search(idx, 'zzqxv').topHit, null)
})

test('punctuation keeps its meaning: "r&b" and "o’" never turn into loose letters', () => {
  const rows = [song(1, 'Harder Better', 'Duo', 'X'), song(2, 'Slow', 'Some R&B', 'Y'), song(3, 'Back', "The O'Jays", 'Z'), song(4, 'Oh', 'Otto', 'J J')]
  const f = (q: string) => filterSongs(rows as never, q).map((s) => (s as { id: number }).id)
  assert.deepEqual(f('r&b'), [2])
  assert.deepEqual(f("o'"), [3])
  assert.deepEqual(f('o’j'), [3])
  assert.deepEqual(f('j.'), [])
  assert.deepEqual(f('ojays'), [3])
})

test('a band he doesn’t own is not turned into one he does', () => {
  const w = buildWords(['morissette megalithic lizzy nirvana alanis came mama fast kershaw'])
  for (const q of ['morrissey', 'megadeth', 'lizzo', 'camel', 'magma', 'faust', 'kesha']) assert.equal(closestWord(q, w), null, q)
  assert.equal(closestWord('nirvanna', w), 'nirvana')
})

test('a correction is said, and only when it found something', () => {
  const idx = buildIndex(songs as never, [])
  assert.equal(search(idx, 'radiohed').corrected, 'radiohead')
  assert.equal(search(idx, 'radiohead').corrected, undefined)
  assert.equal(search(idx, 'zzqxv').corrected, undefined)
  assert.equal(search(idx, 'one two three four five six radiohed').corrected, undefined)
})
