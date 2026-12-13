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
  layoutForScreen, screensWithChange, parseScreenColumns, type ColumnState,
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
    assert.match(read('renderer/components/SongTable.tsx'), /useColumnLayout\(fixedColumns, scrollKey\)/)
    assert.match(read('renderer/hooks/useColumnLayout.ts'), /entries: \{ columnsByScreen: \{ \[screen\]: next \} \}/)
    assert.match(read('renderer/App.tsx'), /primeScreenColumns\(ui\.columnsByScreen\)/)
  })
})
