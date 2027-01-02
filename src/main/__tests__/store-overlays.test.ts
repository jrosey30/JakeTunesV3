// The Bandcamp and Qobuz pages are native views: they draw over everything the app
// draws, so the store steps aside while something is open over it (2027-01-01: the
// search results were cut off behind Bandcamp).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { STORE_OVERLAYS } from '../../renderer/utils/storeOverlays.ts'

const read = (p: string): string => readFileSync(new URL(`../../renderer/${p}`, import.meta.url), 'utf8')
const listed = STORE_OVERLAYS.split(', ')

test('the store steps aside for everything that opens over it, by the class it really has', () => {
  for (const [file, cls] of [
    ['components/playback/SearchPanel.tsx', 'search-panel'],
    ['components/playback/Toolbar.tsx', 'airplay-menu'],
    ['components/chrome/UpdateChoices.tsx', 'update-choices-panel'],
    ['components/CynthiaPopover.tsx', 'cynthia-popover'],
    ['components/ContextMenu.tsx', 'context-menu'],
    ['components/MusicManDrawer.tsx', 'mm-drawer'],
  ]) {
    assert.match(read(file), new RegExp(`className=(?:"|\\{\`)${cls}[" ]`), `${file} no longer draws .${cls}`)
    assert.ok(listed.includes(`.${cls}`), `.${cls} opens behind the store page`)
  }
})

test('the stores use this list', () => {
  assert.match(read('views/EmbeddedStore/useEmbeddedStore.tsx'), /document\.querySelector\(STORE_OVERLAYS\)/)
})
