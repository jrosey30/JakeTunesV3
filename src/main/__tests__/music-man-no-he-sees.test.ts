// The Music Man drawer shows no "He sees" box (2026-12-13, Jake: "what the fuck is that ai slop").
// What he can see still rides into his prompt (contextLine); only the box on screen is gone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dirname, '../../renderer/components/MusicManDrawer.tsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

test('the drawer draws no "He sees" box', () => {
  assert.doesNotMatch(src, /He sees/)
  assert.doesNotMatch(src, /mm-drawer-context/)
})

test('what he can see still reaches his prompt', () => {
  assert.match(src, /contextLine=\{context \|\| undefined\}/)
})
