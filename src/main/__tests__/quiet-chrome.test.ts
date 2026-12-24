/**
 * Jake (2026-12-13), three lines he called AI slop or wrong:
 *  - "this sentence on every incomplete album is AI slop 'Live Mode needs the complete
 *    album — track 1 is missing'": an incomplete album offers no Declare Full Set and
 *    says nothing about it.
 *  - "AI slop" (the album page's "Double-click a song to play from there · right-click for
 *    the full song menu"): gone.
 *  - "cant have the full library album count at the bottom when on another page besides
 *    something that has access to every single song in library": the library's total shows
 *    on Songs, Albums, Artists and Genres only.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { libraryTotalShows } from '../../renderer/components/chrome/libraryTotalViews.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf8')

describe('quiet chrome', () => {
  it('no page or menu says Live Mode needs the complete album', () => {
    for (const p of ['renderer/views/AlbumDetailView.tsx', 'renderer/utils/libraryMenus.ts']) {
      assert.doesNotMatch(read(p), /needs the complete album/, p)
    }
  })
  it('an incomplete album has no Declare Full Set on its page or in its menu', () => {
    // Brief 275: the page's Declare Full Set is the album menu's own entry (the "•••"), so the
    // menu's rule below is the page's too; the page's handler still refuses an incomplete record
    // and draws no Declare button of its own.
    const page = read('renderer/views/AlbumDetailView.tsx')
    assert.match(page, /menuFor\(tracks\)\.map\(\(e\) => \(\s*'label' in e && e\.label === 'Declare Full Set'/)
    assert.match(page, /const handleDeclare = useCallback\(\(\) => \{\s*if \(!completeness\.complete\) return/)
    assert.doesNotMatch(page, /album-page-liveset-declare/)
    assert.match(read('renderer/utils/libraryMenus.ts'), /: !verifyLiveSetCompleteness\(ordered\)\.complete\s*\?\s*\[\]/)
  })
  it('the album page has no usage hint in its footer', () => {
    assert.doesNotMatch(read('renderer/views/AlbumDetailView.tsx'), /Double-click a song|apd-statusbar-hint/)
  })
  it('the library total shows only where every song is', () => {
    for (const v of ['songs', 'albums', 'artists', 'genres']) assert.equal(libraryTotalShows(v), true, v)
    for (const v of ['home', 'album-detail', 'playlist', 'smart-playlist', 'artist-detail', 'concerts', 'discovery', 'ipod-playlist', 'musicman']) {
      assert.equal(libraryTotalShows(v), false, v)
    }
    assert.match(read('renderer/components/chrome/StatusBar.tsx'), /libraryTotalShows\(state\.currentView\) \? summary : ''/)
  })
})
