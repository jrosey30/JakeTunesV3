/**
 * Jake (2026-12-13): "custom columns per screen...so if i have last played column in
 * recently played and not recently added...that doesnt mean it should be the same
 * throughout". Each song list keeps its own columns; one it was never changed on shows
 * the shared layout, and the first change there is its own.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  layoutForScreen, screensWithChange, parseScreenColumns, primeColumnCacheFromUiState, getColumnCache, requiredColumn, DEFAULT_HIDDEN, type ColumnState,
} from '../../renderer/utils/columnState.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf8')
const base: ColumnState = { hidden: ['bpm', 'lastPlayed'], widths: { title: 200 }, order: [] }
const hide = (key: string) => (cur: ColumnState): ColumnState => ({ ...cur, hidden: [...cur.hidden, key] })
const show = (key: string) => (cur: ColumnState): ColumnState => ({ ...cur, hidden: cur.hidden.filter((k) => k !== key) })

describe('columns per screen', () => {
  it('a list never changed shows the shared layout', () => {
    assert.deepEqual(layoutForScreen(base, {}, 'smart-playlist:recently-added'), base)
    assert.deepEqual(layoutForScreen(base, {}, undefined), base)
  })
  it('Last Played shown in Recently Played stays hidden in Recently Added', () => {
    const screens = screensWithChange(base, {}, 'smart-playlist:recently-played', show('lastPlayed'))
    assert.equal(layoutForScreen(base, screens, 'smart-playlist:recently-played').hidden.includes('lastPlayed'), false)
    assert.equal(layoutForScreen(base, screens, 'smart-playlist:recently-added').hidden.includes('lastPlayed'), true)
    assert.equal(layoutForScreen(base, screens, 'songs').hidden.includes('lastPlayed'), true)
  })
  it('a second change on a list builds on that list, not the shared layout', () => {
    let screens = screensWithChange(base, {}, 'playlist:7', show('lastPlayed'))
    screens = screensWithChange(base, screens, 'playlist:7', hide('genre'))
    assert.deepEqual(layoutForScreen(base, screens, 'playlist:7').hidden, ['bpm', 'genre'])
  })
  it('a saved map is read back; anything malformed is dropped, never thrown', () => {
    const saved = { 'playlist:7': { hidden: ['bpm'], widths: { title: 300 }, order: ['title', 'artist'] }, bad: 3, worse: { hidden: 'x' } }
    const got = parseScreenColumns(saved)
    assert.deepEqual(Object.keys(got), ['playlist:7'])
    assert.deepEqual(got['playlist:7'], { hidden: ['bpm'], widths: { title: 300 }, order: ['title', 'artist'] })
    assert.deepEqual(parseScreenColumns(null), {})
    assert.deepEqual(parseScreenColumns(['x']), {})
  })
  it('the table names its list, saves only that list, and the app reads them back at start', () => {
    assert.match(read('renderer/components/SongTable.tsx'), /useColumnLayout\(fixedColumns, scrollKey\b/)
    assert.match(read('renderer/hooks/useColumnLayout.ts'), /entries: \{ columnsByScreen: \{ \[screen\]: next \} \}/)
    assert.match(read('renderer/App.tsx'), /primeScreenColumns\(ui\.columnsByScreen\)/)
  })
})

/** Jake (2027-01-01): "in recently played, the column for recently played needs to be there, it doesnt need to be a column on any other page. it can be if i so choose". */
describe('Last Played', () => {
  const RP = 'smart-playlist:recently-played'
  const his: ColumnState = { hidden: ['bpm', 'lastPlayedAt'], widths: {}, order: ['playing', 'title', 'time', 'artist', 'album', 'genre', 'lastPlayedAt'] }
  it('is always on Recently Played, next to the album', () => {
    const got = layoutForScreen(his, {}, RP)
    assert.deepEqual(got.hidden, ['bpm'])
    assert.deepEqual(got.order, ['playing', 'title', 'time', 'artist', 'album', 'lastPlayedAt', 'genre'])
    assert.equal(requiredColumn(RP), 'lastPlayedAt')
  })
  it('next to the album on a Mac where no column was ever moved', () => {
    const fresh: ColumnState = { hidden: [...DEFAULT_HIDDEN], widths: {}, order: [] }
    const got = layoutForScreen(fresh, {}, RP, ['title', 'artist', 'album', 'genre', 'dateAdded', 'lastPlayedAt', 'playCount'])
    assert.deepEqual(got.order, ['title', 'artist', 'album', 'lastPlayedAt', 'genre', 'dateAdded', 'playCount'])
  })
  it('even when that list was saved without it, and then where he put it', () => {
    const own: ColumnState = { hidden: ['lastPlayedAt'], widths: {}, order: ['title', 'lastPlayedAt', 'artist'] }
    const got = layoutForScreen(his, { [RP]: own }, RP)
    assert.deepEqual(got.hidden, [])
    assert.deepEqual(got.order, own.order)
  })
  it('the same answer twice is the same object (a new one each look would redraw the table for ever)', () => {
    assert.equal(layoutForScreen(his, {}, RP), layoutForScreen(his, {}, RP))
  })
  it('is off on every other list until he turns it on there', () => {
    assert.ok(DEFAULT_HIDDEN.includes('lastPlayedAt'))
    for (const s of ['songs', 'smart-playlist:recently-added', 'playlist:7', undefined]) {
      assert.ok(layoutForScreen(his, {}, s).hidden.includes('lastPlayedAt'))
      assert.equal(requiredColumn(s), null)
    }
    const on = screensWithChange(his, {}, 'songs', show('lastPlayedAt'))
    assert.ok(!layoutForScreen(his, on, 'songs').hidden.includes('lastPlayedAt'))
  })
  it('an older save hides it once; turned on after that, it stays on', () => {
    primeColumnCacheFromUiState({ hiddenCols: ['bpm'], colsV: 5 })
    assert.ok(getColumnCache()!.hidden.includes('lastPlayedAt'))
    primeColumnCacheFromUiState({ hiddenCols: ['bpm'], colsV: 6 })
    assert.ok(!getColumnCache()!.hidden.includes('lastPlayedAt'))
  })
  it('the picker on Recently Played does not offer to remove it', () => {
    assert.match(read('renderer/components/SongTable.tsx'), /c\.key !== columns\.required/)
  })
})
