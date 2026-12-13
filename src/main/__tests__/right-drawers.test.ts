import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDrawer, toggleDrawer, RIGHT_DRAWERS, type DrawersOpen, type RightDrawer } from '../../renderer/rightDrawers.ts'

const SHUT: DrawersOpen = { queue: false, musicMan: false, lyrics: false, downloads: false }
const only = (d: RightDrawer): DrawersOpen => ({ ...SHUT, [d]: true })

describe('right-hand drawers: one at a time', () => {
  it('a shut drawer opens and nothing else moves when the slot is empty', () => {
    assert.deepEqual(toggleDrawer('musicMan', SHUT), { close: [], open: 'musicMan' })
  })
  it('an open drawer closes on its own door (the menu could only open it before)', () => {
    assert.deepEqual(toggleDrawer('musicMan', only('musicMan')), { close: ['musicMan'], open: null })
  })
  for (const which of RIGHT_DRAWERS) {
    for (const other of RIGHT_DRAWERS.filter((d) => d !== which)) {
      it(`opening ${which} closes ${other}`, () => {
        assert.deepEqual(toggleDrawer(which, only(other)), { close: [other], open: which })
      })
    }
  }
  it('opening the Music Man over Downloads closes Downloads', () => {
    assert.deepEqual(toggleDrawer('musicMan', only('downloads')), { close: ['downloads'], open: 'musicMan' })
  })
  it('openDrawer never closes the drawer it was asked to open', () => {
    assert.deepEqual(openDrawer('queue', only('queue')), { close: [], open: null })
    assert.deepEqual(openDrawer('queue', only('lyrics')), { close: ['lyrics'], open: 'queue' })
  })
  it('the menu and the button agree over a run of presses (state read fresh each time)', () => {
    let now: DrawersOpen = SHUT
    const press = (d: RightDrawer) => {
      const step = toggleDrawer(d, now)
      const next = { ...now }
      for (const c of step.close) next[c] = false
      if (step.open) next[step.open] = true
      now = next
    }
    press('downloads'); assert.deepEqual(now, only('downloads'))
    press('musicMan'); assert.deepEqual(now, only('musicMan'))
    press('musicMan'); assert.deepEqual(now, SHUT)
    press('musicMan'); press('queue'); assert.deepEqual(now, only('queue'))
  })
})

describe('App.tsx: the View menu and the toolbar use the same toggle', () => {
  const app = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'App.tsx'), 'utf8')
  const cases: Array<[action: string, fn: string, prop: string]> = [
    ['toggle-music-man', 'toggleMusicMan', 'onToggleMusicMan'],
    ['toggle-up-next', 'toggleQueue', 'onToggleQueue'],
    ['toggle-lyrics', 'toggleLyrics', 'onToggleLyrics'],
  ]
  for (const [action, fn, prop] of cases) {
    it(`${action}: menu goes through a ref refreshed every render; toolbar gets the same function`, () => {
      // The menu listener is registered once at mount; calling the toggle
      // directly there reads mount-time state (the old ⇧⌘M bug: open only).
      assert.match(app, new RegExp(`case '${action}': ${fn}Ref\\.current\\(\\); break`))
      assert.match(app, new RegExp(`\\n  ${fn}Ref\\.current = ${fn}\\n`))
      // Lyrics' button moved to the sidebar (2026-12-13): it reaches the same toggle through the
      // 'toggle-lyrics' window event, which goes through the same ref.
      if (action === 'toggle-lyrics') assert.match(app, /addEventListener\('toggle-lyrics'/)
      else assert.match(app, new RegExp(`${prop}=\\{${fn}\\}`))
      assert.match(app, new RegExp(`const ${fn} = \\(\\) =>[\\s\\S]{0,200}?toggleDrawer\\('`))
    })
  }
  it('the toggles close other drawers only through the shared rule', () => {
    const body = app.slice(app.indexOf('const drawersNow'), app.indexOf("useEscape('up-next'"))
    assert.ok(body.length > 0)
    assert.doesNotMatch(body.replace(/const runDrawerStep[\s\S]*?\n  \}\n/, ''), /Ref\.current\?\.requestClose\(\)/)
  })
})
