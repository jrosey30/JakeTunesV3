// Jake (2026-12-13): "archive the radio mode on the top bar." The old Radio Mode (WJLR 330.9) has
// no way in: no top-bar button, no menu item or shortcut, no "Start <artist> Radio" right-click
// (it turned the same mode on, and with the button gone nothing could turn it off). The code stays.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SHORTCUTS } from '../../common/keymap.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf8')

test('no top-bar button', () => {
  assert.doesNotMatch(read('renderer/components/playback/Toolbar.tsx'), /radio-mode-btn/)
})
test('no menu item or shortcut', () => {
  assert.equal(SHORTCUTS.some((k) => k.id === 'radio-mode'), false)
  assert.doesNotMatch(read('main/app-menu.ts'), /i\('radio-mode'\)/)
})
test('no Start Artist Radio in the right-click menus', () => {
  assert.doesNotMatch(read('renderer/utils/libraryMenus.ts'), /jaketunes-start-artist-radio/)
})

// Jake (2026-12-13), on the round Record button beside it: "retire this button". It recorded the
// WJLR broadcast; the code stays.
test('no Record button on the top bar', () => {
  assert.doesNotMatch(read('renderer/components/playback/Toolbar.tsx'), /className=\{`transport-toggle dj-btn record-btn/)
})
