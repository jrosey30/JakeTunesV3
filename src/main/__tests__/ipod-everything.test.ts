// Jake (2026-12-13): "there shouldnt be an ipod classic as an ipod playlist...and if there is...it
// just shoots you to the songs page". ⚠️ TWIN of homemini's util/ipodEverything.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { holdsEverything } from '../../common/ipod-everything.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '../..', p), 'utf8')

test('an iPod whose purpose is Everything holds everything; others do not', () => {
  assert.equal(holdsEverything({ purpose: 'Everything' }), true)
  assert.equal(holdsEverything({ purpose: ' everything ' }), true)
  assert.equal(holdsEverything({ purpose: 'Punk' }), false)
  assert.equal(holdsEverything({ purpose: null }), false)
  assert.equal(holdsEverything({}), false)
})

test('the iPod menu opens Songs for it, and Go Anywhere offers it as no playlist', () => {
  assert.match(read('renderer/views/IpodMenuView.tsx'), /if \(row\.everything\) \{ dispatch\(\{ type: 'SET_VIEW', view: 'songs' \}\); return \}/)
  assert.match(read('renderer/components/sidebar/Sidebar.tsx'), /everything: holdsEverything\(ipodLists\.find\(\(l\) => l\.id === device\) \?\? \{\}\)/)
  assert.match(read('renderer/components/GoAnywhere.tsx'), /ipodLists\.filter\(\(l\) => !holdsEverything\(l\)\)\.map/)
})
