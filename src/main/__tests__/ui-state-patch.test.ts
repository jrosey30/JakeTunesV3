/**
 * ui-state writes never undo each other (Project Fluidity P0-2, 2026-12-02).
 *
 * Every writer used to load the whole file, spread it and save it back. Two in flight at
 * once each saved the copy they had loaded, and the later save undid the earlier: measured
 * in Electron, a remembered scroll position was lost 15 times in 18 when a page changed
 * during a scroll flush; column widths, the current page and the sidebar width went the
 * same way. Writers now send patches naming only what they change (common/ui-state-patch.ts),
 * applied to what is on disk inside the one write queue (main/ui-state-store.ts).
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from './temp-dirs.ts'
import { applyUiStatePatch, uiStatePatchProblem } from '../../common/ui-state-patch.ts'
import { createUiStateStore } from '../ui-state-store.ts'

const disk = async (p: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(p, 'utf-8'))

describe('a patch changes only what it names', () => {
  const current = { currentView: 'albums', sidebarWidth: 226, colWidthMap: { title: 240, artist: 180 }, scrollPositions: { songs: { top: 10, left: 0 }, albums: { top: 99, left: 0 } }, optConvertBitrate: true }

  test('set replaces the named top-level keys and nothing else', () => {
    const next = applyUiStatePatch(current, { set: { currentView: 'songs' } })
    assert.deepEqual(next, { ...current, currentView: 'songs' })
  })
  test('entries change the named entries of one map and nothing else, null removes', () => {
    const next = applyUiStatePatch(current, { entries: { scrollPositions: { songs: { top: 500, left: 0 }, albums: null, 'album-detail:x': { top: 7, left: 0 } } } })
    assert.deepEqual(next.scrollPositions, { songs: { top: 500, left: 0 }, 'album-detail:x': { top: 7, left: 0 } })
    assert.deepEqual(next.colWidthMap, current.colWidthMap)
    assert.equal(next.optConvertBitrate, true)
  })
  test('entries never replace a nested map wholesale: other entries survive', () => {
    const next = applyUiStatePatch(current, { entries: { colWidthMap: { title: 333 } } })
    assert.deepEqual(next.colWidthMap, { title: 333, artist: 180 })
  })
  test('undefined is skipped, as JSON would drop it; the inputs are never mutated', () => {
    const before = JSON.stringify(current)
    const next = applyUiStatePatch(current, { set: { sidebarWidth: undefined, currentView: 'home' } })
    assert.equal(next.sidebarWidth, 226)
    assert.equal(JSON.stringify(current), before)
  })
  test('malformed patches are refused, never half-applied', () => {
    assert.equal(uiStatePatchProblem(null), 'not an object')
    assert.match(String(uiStatePatchProblem({ replace: {} })), /unknown part/)
    assert.match(String(uiStatePatchProblem({ set: { __proto__x: 1, constructor: 1 } })), /forbidden key/)
    assert.match(String(uiStatePatchProblem({ set: { a: 1 }, entries: { a: {} } })), /both set and entries/)
    assert.match(String(uiStatePatchProblem({ entries: { a: [1] } })), /not an object/)
    assert.throws(() => applyUiStatePatch(current, { entries: { scrollPositions: 'x' as never } }))
  })
})

describe('the real write queue: concurrent writers keep each other\'s changes', () => {
  async function fixture() {
    const dir = await tempDir('ui-state-')
    const path = join(dir, 'ui-state.json')
    await writeFile(path, JSON.stringify({ currentView: 'smart-playlist', sidebarWidth: 226, scrollPositions: { songs: { top: 0, left: 0 } }, colWidthMap: { title: 240 }, optConvertBitrate: true }))
    return { dir, path, store: createUiStateStore(() => path) }
  }

  test('TODAY\'S BUG, reproduced: two load→spread→save writers lose one write', async () => {
    const { path, store } = await fixture()
    // Both load before either saves — what a page change during a scroll flush does.
    const scrollSnap = await disk(path)
    const pageSnap = await disk(path)
    await store.write((cur) => ({ ...cur, ...{ ...scrollSnap, scrollPositions: { songs: { top: 4200, left: 0 } } } }))
    await store.write((cur) => ({ ...cur, ...{ ...pageSnap, currentView: 'artist-detail' } }))
    const after = await disk(path)
    assert.deepEqual(after.scrollPositions, { songs: { top: 0, left: 0 } }, 'the stale snapshot undid the scroll write (old pattern)')
  })

  test('patches in flight together all land, whatever the order', async () => {
    const { path, store } = await fixture()
    await Promise.all([
      store.write((c) => applyUiStatePatch(c, { entries: { scrollPositions: { songs: { top: 4200, left: 0 } } } })),
      store.write((c) => applyUiStatePatch(c, { set: { currentView: 'artist-detail', sidebarWidth: 260 } })),
      store.write((c) => applyUiStatePatch(c, { set: { colWidthMap: { title: 333 } } })),
      store.write((c) => applyUiStatePatch(c, { entries: { scrollPositions: { 'album-detail:x': { top: 7, left: 0 } } } })),
    ])
    const after = await disk(path)
    assert.deepEqual(after.scrollPositions, { songs: { top: 4200, left: 0 }, 'album-detail:x': { top: 7, left: 0 } })
    assert.equal(after.currentView, 'artist-detail')
    assert.equal(after.sidebarWidth, 260)
    assert.deepEqual(after.colWidthMap, { title: 333 })
    assert.equal(after.optConvertBitrate, true, 'a key nobody named is untouched')
  })

  test('a damaged file is salvaged before it is written over, and no temp file is left', async () => {
    const { dir, path, store } = await fixture()
    await writeFile(path, JSON.stringify({ currentView: 'songs', optConvertBitrate: true, colWidthMap: { title: 240 } }) + 'gar"bage}')
    await store.write((c) => applyUiStatePatch(c, { set: { sidebarWidth: 300 } }))
    const after = await disk(path)
    assert.equal(after.optConvertBitrate, true)
    assert.equal(after.sidebarWidth, 300)
    assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.tmp')), [])
  })

  test('a write that throws leaves the file as it was and no temp file', async () => {
    const { dir, path, store } = await fixture()
    const before = await readFile(path, 'utf-8')
    const r = await store.write(() => { throw new Error('bad patch') })
    assert.equal(r.ok, false)
    assert.equal(await readFile(path, 'utf-8'), before)
    assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.tmp')), [])
  })
})

describe('wiring: every renderer writer patches; none re-saves a loaded copy', () => {
  const read = (rel: string): string => readFileSync(join(import.meta.dirname, '..', '..', 'renderer', rel), 'utf8')
  test('no saveUiState call spreads a loaded state', () => {
    const files = ['App.tsx', 'hooks/useScrollPersistence.ts', 'hooks/useWjlrPicks.ts', 'views/SmartPlaylistView.tsx', 'components/HomeShows.tsx', 'components/ShowDuplicatesModal.tsx']
    for (const f of files) assert.doesNotMatch(read(f), /saveUiState\(\{\s*\.\.\./, `${f} re-saves a loaded copy`)
  })
  test('the scroll memory sends only the positions that changed', () => {
    assert.match(read('hooks/useScrollPersistence.ts'), /patchUiState\(\{ entries: \{ \[SCROLL_UI_KEY\]: entries \} \}\)/)
  })
  test('main applies patches on the same queue as saves', () => {
    const ipc = readFileSync(join(import.meta.dirname, '..', 'ipc', 'ui-state-ipc.ts'), 'utf8')
    assert.match(ipc, /ipc\.handle\('patch-ui-state'/)
    assert.match(ipc, /queueUiStateWrite\(\(current\) => applyUiStatePatch\(current, patch\)\)/)
    assert.match(ipc, /queueUiStateWrite\(\(current\) => \(\{ \.\.\.current, \.\.\.uiState \}\)\)/)
  })
})
