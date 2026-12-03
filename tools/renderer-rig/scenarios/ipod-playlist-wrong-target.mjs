// REGRESSION (Project Fluidity P0-1, data integrity): an iPod playlist's Rename… or Delete…
// must never act on a different playlist than the one it was opened on.
//
// The defect (2026-12-02): the iPod playlist page was one page for every playlist (React key
// 'ipod-playlist'), so its open rename field / delete confirmation survived a switch to another
// iPod playlist and then renamed / deleted THAT one.
//
//   A. rename: open A → Rename… → type → click B in the sidebar → Enter
//   B. delete: open A → open B → Delete… → ⌘[ (Back to A) → confirm
//
// PASS = nothing is written to the wrong playlist (and the field / dialog are gone after the switch).
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/ipod-playlist-wrong-target.mjs
const DEVICE = 'rig-ipod'
const A = { id: 'rig-pl-a', name: 'Rig Playlist A' }
const B = { id: 'rig-pl-b', name: 'Rig Playlist B' }

const writes = []
let reset = () => {}

// Installed before boot, so the sidebar's first ask already sees the iPod.
export function setup(backend) {
  const ids = backend.picks.firstTrackIds
  const fresh = () => [A, B].map((p, i) => ({ ...p, device: DEVICE, source: 'jake', trackIds: ids.slice(i, i + 3), createdAt: '2026-01-01T00:00:00.000Z', waiting: false, hold: null, notices: [] }))
  let rows = fresh()
  reset = () => { rows = fresh() }
  const view = () => ({ ok: true, device: DEVICE, playlists: rows, from: 'homemini' })
  backend.override('ipodListsGet', () => ({ ok: true, role: 'hub', lists: [{ id: DEVICE, name: 'Rig iPod', color: null, model: 'mini', purpose: null, ids: ids.concat(rows.flatMap((r) => r.trackIds)), source: 'homemini', note: null, updatedAt: null, registered: true, cap: 1000 }] }))
  backend.override('ipodPlaylistsGet', () => view())
  backend.override('ipodPlaylistsBpm', () => ({ ok: true, bpm: {}, known: true }))
  backend.override('ipodPlaylistsSave', (input) => {
    writes.push({ op: 'save', id: input.id, name: input.name ?? null })
    rows = rows.map((r) => (r.id === input.id && input.name ? { ...r, name: input.name } : r))
    return { ok: true, id: input.id, view: view() }
  })
  backend.override('ipodPlaylistsDelete', (input) => {
    writes.push({ op: 'delete', id: input.id })
    rows = rows.filter((r) => r.id !== input.id)
    return { ok: true, id: input.id, view: view() }
  })
}

export default async function wrongTarget(h) {
  await h.waitFor(`!!document.querySelector('.sidebar-ipod-disclosure[aria-label*="Rig iPod"]')`, { timeout: 8000, what: 'the iPod row' })
  await h.click({ selector: '.sidebar-ipod-disclosure[aria-label*="Rig iPod"]' })
  await h.waitFor(`[...document.querySelectorAll('.sidebar .sidebar-item')].some((e) => e.textContent.includes(${JSON.stringify(A.name)}))`, { what: 'the iPod playlists' })

  const result = { rename: null, delete: null }

  // ── A. rename ──
  await h.step('open A', () => h.clickText(A.name, { within: '.sidebar' }), { expect: 'ipod-playlist' })
  await h.clickText('Rename…', { within: '.album-page-meta, .album-page' })
  await h.waitFor(`!!document.querySelector('input.ipod-playlist-rename')`, { what: 'the rename field' })
  await h.page(`(() => { const i = document.querySelector('input.ipod-playlist-rename'); i.focus(); i.select(); return true })()`)
  await h.type('Renamed On A')
  await h.step('click B while renaming A', () => h.clickText(B.name, { within: '.sidebar' }), { expect: 'ipod-playlist' })
  const afterSwitch = await h.page(`(() => { const i = document.querySelector('input.ipod-playlist-rename'); const t = document.querySelector('h1.album-page-title'); return { fieldOpen: !!i, fieldValue: i ? i.value : null, heading: t ? t.textContent : null } })()`)
  if (afterSwitch.fieldOpen) {
    await h.page(`document.querySelector('input.ipod-playlist-rename').focus()`)
    await h.key('Enter')
    await h.settle(300, 2000)
  }
  const renameWrites = writes.splice(0)
  result.rename = { afterSwitch, writes: renameWrites, wrongTarget: renameWrites.some((w) => w.op === 'save' && w.id !== A.id) }

  // ── B. delete, then Back (the playlists as they were, whatever part A did) ──
  reset()
  await h.step('songs (re-read the iPod)', () => h.clickText('Songs', { within: '.sidebar' }), { expect: 'songs' })
  await h.step('open A again', () => h.clickText(A.name, { within: '.sidebar' }), { expect: 'ipod-playlist' })
  await h.step('open B', () => h.clickText(B.name, { within: '.sidebar' }), { expect: 'ipod-playlist' })
  await h.clickText('Delete…', { within: '.album-page' })
  await h.waitFor(`!!document.querySelector('.confirm-dialog, [role="dialog"], [role="alertdialog"]')`, { what: 'the delete confirmation' })
  await h.key('[', ['meta'])
  await h.settle(300, 3000)
  const dialog = await h.page(`(() => { const d = document.querySelector('.confirm-dialog, [role="dialog"], [role="alertdialog"]'); const t = document.querySelector('h1.album-page-title'); return { open: !!d, text: d ? d.textContent.replace(/\\s+/g, ' ').trim().slice(0, 160) : null, heading: t ? t.textContent : null } })()`)
  if (dialog.open) {
    await h.page(`(() => { const d = document.querySelector('.confirm-dialog, [role="dialog"], [role="alertdialog"]'); const b = [...d.querySelectorAll('button')].find((x) => /delete/i.test(x.textContent)); b && b.click(); return !!b })()`)
    await h.settle(300, 2000)
  }
  const deleteWrites = writes.splice(0)
  result.delete = { afterBack: dialog, writes: deleteWrites, wrongTarget: deleteWrites.some((w) => w.op === 'delete' && w.id !== B.id) }

  h.note('wrong-target', result)
  const failed = result.rename.wrongTarget || result.delete.wrongTarget
  console.log(`WRONG-TARGET ${failed ? 'REPRODUCED (FAIL)' : 'NOT POSSIBLE (PASS)'}: ${JSON.stringify(result)}`)
  if (failed) throw new Error('an iPod playlist action reached a playlist it was not opened on')
}
