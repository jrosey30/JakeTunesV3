// AI MUSIC (Preferences › AI): the list, Keep, the songs he kept, Delete asked first, and no answer.
//   npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/ai-music.mjs --label ai-music
// AI_MUSIC_LIST=<a JSON file of homemini's answer> shows a real one, with a COPY of a real library.
import { readFileSync } from 'node:fs'

const real = process.env.AI_MUSIC_LIST ? JSON.parse(readFileSync(process.env.AI_MUSIC_LIST, 'utf-8')) : null
const list = real ?? { flagged: [{ id: 3, why: 'confirmed', says: 'made with suno' }, { id: 40, why: 'probable', isrc: 'QT8CK2600001', year: 2026, deezer: 1, since: 2026 }, { id: 77, why: 'probable', isrc: 'QT8CK2600002', year: 2026, deezer: 2, since: 2016, listed: true }], kept: [], checked: 5676, toCheck: 0 }
let away = false
export function setup(backend) {
  backend.override('aiMusicGet', () => (away ? { ok: false } : { ok: true, list: structuredClone(list) }))
  backend.override('aiMusicKeep', ({ id, keep }) => {
    if (away) return { ok: false }
    if (keep) { list.flagged = list.flagged.filter((f) => f.id !== id); list.kept.push(id) } else { list.kept = list.kept.filter((k) => k !== id); list.flagged.push({ id, why: 'probable' }) }
    return { ok: true }
  })
}
const ROWS = `[...document.querySelectorAll('.ai-music-row')].map((e) => e.innerText.replace(/\\n+/g, ' / '))`
const SAYS = `[...document.querySelectorAll('.ai-music-status, .ai-music .imp-help')].map((e) => e.innerText)`

export default async function aiMusic(h) {
  const open = async () => {
    h.emit('onMenuAction', 'open-preferences')
    await h.settle(300, 3000)
    await h.clickText('AI', { within: '.imp-modal', exact: true })
    await h.settle(300, 3000)
  }
  const note = async (name) => { h.note(name, { rows: await h.page(ROWS), says: await h.page(SAYS) }); await h.screenshot(name) }
  await open()
  await note('1-list')
  await h.clickText('Why?', { within: '.ai-music-row:nth-child(3)', exact: true })
  await h.settle(300, 2000)
  await note('1b-why')
  await h.clickText('Hide', { within: '.ai-music-row:nth-child(3)', exact: true })
  await h.settle(200, 2000)
  await h.clickText('Keep', { within: '.ai-music-row', exact: true })
  await h.settle(300, 3000)
  await h.clickText('Show', { within: '.ai-music', exact: true })
  await h.settle(300, 2000)
  await note('2-kept')
  await h.clickText('Delete…', { within: '.ai-music-row', exact: true })
  await h.settle(900, 3000)
  h.note('3-delete-asks', await h.page(`document.querySelector('.confirm-dialog')?.innerText`))
  await h.screenshot('3-delete-asks')
  await h.clickText('Delete', { within: '.confirm-dialog', exact: true })
  await h.settle(400, 3000)
  await note('4-deleted')
  away = true
  await h.clickText('Keep', { within: '.ai-music-row', exact: true })
  await h.settle(300, 2000)
  await note('5-away')
}
