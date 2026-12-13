/**
 * Jake (2026-12-13), the Albums page scrolled to the B's: "lots of album art missing on
 * albums page". The covers were on disk; the page only asked for the first 32 albums'
 * missing covers, and the grid draws only what is on screen, so anything further down
 * kept its blank disc for good. Now every card drawn without a cover asks for it.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf8')

describe('album grid covers', () => {
  it('a card drawn without a cover asks for it', () => {
    const grid = read('renderer/components/AlbumGrid.tsx')
    assert.match(grid, /onMissingArt\?: \(album: Album\) => void/)
    assert.match(grid, /useEffect\(\(\) => \{ if \(!artHash && onMissingArt\) onMissingArt\(album\) \}, \[artHash, album, onMissingArt\]\)/)
    assert.match(grid, /onMissingArt=\{onMissingArt\}/)
  })
  it('both pages that use the grid pass the ask on, and neither stops at the first rows', () => {
    for (const p of ['renderer/views/AlbumsView.tsx', 'renderer/components/TrackGridView.tsx']) {
      const src = read(p)
      assert.match(src, /onMissingArt=\{askForCover\}/, p)
      assert.doesNotMatch(src, /\.slice\(0, 32\)\.filter/, p)
    }
  })
})
