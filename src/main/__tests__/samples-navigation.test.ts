import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildGoItems, goAction, searchGo } from '../../renderer/goAnywhere.ts'
import { locationKey } from '../../renderer/keptView.ts'
import { restoreActionFor, savedLocation } from '../../renderer/nav-history.ts'
import { backLabelForLocation, pageNameOf } from '../../renderer/utils/albumBackLabel.ts'

const renderer = (path: string) => readFileSync(join(import.meta.dirname, '../../renderer', path), 'utf8')

describe('Samples navigation', () => {
  it('opens a library page from the sidebar', () => {
    const sidebar = renderer('components/sidebar/Sidebar.tsx')
    const library = sidebar.slice(sidebar.indexOf('const libraryItems'), sidebar.indexOf('const smartPlaylists'))
    assert.equal(library.match(/label: 'Samples', view: 'samples'/g)?.length, 1)
    assert.match(renderer('components/MainContent.tsx'), /case 'samples':\s*viewElement = <SamplesView \/>/)
  })

  it('opens the page from Go Anywhere even with a playlist of the same name', () => {
    const items = buildGoItems({
      playlists: [{ id: 'p', name: 'Samples' }], smartPlaylists: [], artists: [], albums: [], ipods: [], concerts: [],
    })
    for (const query of ['Samples', 'sampled', 'original recordings']) {
      const first = searchGo(items, query)[0]
      assert.deepEqual(first?.target, { kind: 'page', view: 'samples' }, query)
      assert.equal(goAction(first, true), 'open')
    }
  })

  it('reopens Samples after leaving an album or playlist without retaining its subject', () => {
    const page = savedLocation({ currentView: 'samples', activePlaylistId: 'p', pendingAlbumKey: 'artist|||record' })
    assert.equal(locationKey(page), 'samples')
    assert.equal(page.playlistId, null)
    assert.equal(page.albumKey, null)
    assert.deepEqual(restoreActionFor(page), { type: 'SET_VIEW', view: 'samples' })
    assert.equal(pageNameOf(page.view), 'Samples')
    assert.equal(backLabelForLocation(page), '← Samples')
  })
})
