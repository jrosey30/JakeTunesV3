/**
 * One Justification playlist (Jake, 2026-12-12): "We should never forget the first 10
 * justifications". The ten became one playlist; a song from one of them shows its edition's
 * roman numeral in a small column of its own between Album and Genre. Songs added since have none.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EDITION_COUNT, editionIndex, romanNumeral } from '../../renderer/utils/justification.ts'
import { SONG_COLUMNS, SONG_COLUMN_KEYS, columnsOffered, sortSongs } from '../../renderer/utils/songTableRules.ts'
import { orderColumnKeys } from '../../renderer/utils/columnState.ts'

const R = join(import.meta.dirname, '..', '..', 'renderer')
const read = (...p: string[]): string => readFileSync(join(R, ...p), 'utf8')

describe('which edition a song came from', () => {
  it('reads the playlist’s own record; a song in two keeps the first', () => {
    const x = editionIndex([{ n: 2, name: 'II', trackIds: [0, 5] }, { n: 1, name: 'Justification', trackIds: [5, 6] }])
    assert.deepEqual([...x!.of].sort((a, b) => a[0] - b[0]), [[0, 2], [5, 1], [6, 1]])
    assert.equal(x!.names.get(1), 'Justification')
  })
  it('a playlist with no record, or a broken one, has no editions', () => {
    for (const v of [undefined, null, [], {}, 'x', [null], [{ n: 0, name: 'a', trackIds: [1] }], [{ n: 11, name: 'a', trackIds: [1] }], [{ n: 1, name: 'a', trackIds: [null, ''] }]]) {
      assert.equal(editionIndex(v), undefined)
    }
  })
  it('I to X', () => {
    assert.deepEqual(Array.from({ length: EDITION_COUNT }, (_, i) => romanNumeral(i + 1)), ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'])
  })
})

describe('the column', () => {
  it('sits between Album and Genre, also in an order saved before it existed', () => {
    const at = SONG_COLUMN_KEYS.indexOf('edition')
    assert.deepEqual(SONG_COLUMN_KEYS.slice(at - 1, at + 2), ['album', 'edition', 'genre'])
    const old = SONG_COLUMN_KEYS.filter((k) => k !== 'edition')
    const now = orderColumnKeys(old, SONG_COLUMN_KEYS)
    assert.deepEqual(now.slice(now.indexOf('album'), now.indexOf('album') + 3), ['album', 'edition', 'genre'])
  })
  it('is only there on a playlist that has editions', () => {
    assert.equal(columnsOffered(SONG_COLUMNS, false).some((c) => c.key === 'edition'), false)
    assert.equal(columnsOffered(SONG_COLUMNS, true).some((c) => c.key === 'edition'), true)
    assert.equal(columnsOffered(SONG_COLUMNS, false).length, SONG_COLUMNS.length - 1)
    assert.match(read('hooks', 'useColumnLayout.ts'), /columnsOffered\(/)
  })
  it('sorts I to X, with songs from no edition after them either way', () => {
    const rows = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]
    const of = new Map([[1, 10], [2, 2], [4, 1]])
    const ids = (d: 'asc' | 'desc') => sortSongs(rows, { column: 'edition', direction: d }, undefined, of).map((r) => r.id)
    assert.deepEqual(ids('asc'), [4, 2, 1, 3])
    assert.deepEqual(ids('desc'), [1, 2, 4, 3])
  })
})

describe('how it looks', () => {
  const css = read('styles', 'songs.css')
  it('much smaller than the row, in the same font', () => {
    const rule = /\.songs-cell--edition \{([^}]*)\}/.exec(css)![1]
    const size = Number(/font-size: ([\d.]+)em/.exec(rule)![1])
    assert.ok(size >= 0.62 && size <= 0.75, `${size}em`)
    assert.doesNotMatch(rule, /font-family/)
  })
  it('ten colours, each its own, each readable on the white and the striped row', () => {
    const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
    const colours = Array.from({ length: EDITION_COUNT }, (_, i) => new RegExp(`\\.ed-${i + 1} \\{ color: (#[0-9a-f]{6}); \\}`, 'i').exec(css)![1].toLowerCase())
    assert.equal(new Set(colours).size, EDITION_COUNT)
    for (const c of colours) for (const bg of ['#ffffff', '#edf3fe']) assert.ok(ratio(c, bg) >= 4.5, `${c} on ${bg}: ${ratio(c, bg).toFixed(2)}`)
    assert.match(css, /\.songs-row--selected \.songs-cell--edition \{ color: #fff; \}/)
    // A row Find jumped to is selected too, on pale orange: white ink would vanish there.
    assert.match(read('styles', 'app.css'), /\.songs-row--selected\.songs-row--find \.songs-cell--edition,\n/)
  })
})

describe('the sidebar', () => {
  it('one Justification is a plain row; the fold is only for more than one', () => {
    const s = read('components', 'sidebar', 'Sidebar.tsx')
    assert.match(s, /justifications\.length > 1 && \(/)
    assert.match(s, /!\(justifications\.length > 1 && isJustificationPlaylist\(pl\.name\)\)/)
  })
})
