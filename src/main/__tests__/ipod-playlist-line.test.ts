// Jake (2026-12-13), on "Your playlist on Indie Sleaze. It reaches the iPod at its next sync.": "this is ai slop".
// The line under an iPod playlist's title names the iPod, nothing more (On-The-Go says so).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const raw = readFileSync(join(import.meta.dirname, '../../renderer/views/IpodPlaylistView.tsx'), 'utf8')
// What reaches the screen: the code with its comments taken out.
const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

test('no explaining sentences under an iPod playlist', () => {
  for (const s of ['reaches the iPod', 'worked out from', 'brought home at a sync', 'Approved for', 'own list']) {
    assert.ok(!src.includes(s), s)
  }
  // The iPod's name is already the eyebrow above the title (Jake: "why is there a second gen 1 above play??? waste").
  assert.match(src, /const kindLine = own\?\.source === 'on-the-go' \? 'On-The-Go' : null/)
  assert.match(src, /\{kindLine && <div className="album-page-creditline">\{kindLine\}<\/div>\}/)
})
