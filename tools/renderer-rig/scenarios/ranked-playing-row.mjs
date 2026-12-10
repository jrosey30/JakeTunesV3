// The song playing from the Top 1000 or Top 25 keeps its rank and weekly movement, with the
// speaker before them (2026-12-09: the speaker was drawn in the rank's place).
// Plays row 3 of each list and checks the row playing, then playing and selected. With --shots,
// a screenshot of each.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/ranked-playing-row.mjs --shots
const ROW = 2
const COUNT = 60

export function setup(backend) {
  backend.playSilence = true
  // Songs 1000–1059, ranked 1–60; last week's ranks run the other way, so every row moved.
  backend.override('top1000List', () => ({ ok: true, value: {
    version: 1, generatedAt: '2026-12-09T12:00:00.000Z', progress: 50, comparedTo: '2026-12-04T11:00:00.000Z',
    list: Array.from({ length: COUNT }, (_, i) => ({ id: String(1000 + i), rank: i + 1, pIn: 1, lastWeekRank: COUNT - i, isNew: false })),
  } }))
}

const cell = (row) => `(() => {
  const r = document.querySelector('.songs-row[data-row-idx="${row}"]')
  const rank = r?.querySelector('.songs-cell--rank')
  return r && { rank: rank?.innerText.replace(/\\s+/g, ' ').trim() ?? null, speakerFirst: !!rank?.querySelector('svg') && rank.querySelector('svg').getBoundingClientRect().right <= (rank.querySelector('.rank-num')?.getBoundingClientRect().left ?? -1),
    speakerColumn: !!r.querySelector('.songs-cell--icon'), playing: r.classList.contains('songs-row--playing'), selected: r.classList.contains('songs-row--selected') }
})()`

export default async function rankedPlayingRow(h) {
  const out = {}
  await h.move(720, 450)
  await h.settle(400, 3000)
  for (const name of ['Top 1000', 'Top 25 Most Played']) {
    const key = name === 'Top 1000' ? 'top1000' : 'top25'
    // Top 25 is in the sidebar twice: the last one is the playlist, the first is the iPod's copy.
    await h.page(`(() => { const all = [...document.querySelectorAll('.sidebar .sidebar-item')].filter((e) => e.textContent.trim().startsWith(${JSON.stringify(name)})); document.querySelector('[data-rig]')?.removeAttribute('data-rig'); all.at(-1).setAttribute('data-rig', 'go') })()`)
    await h.step(name, () => h.click({ selector: '.sidebar [data-rig=go]' }), { expect: name === 'Top 1000' ? 'smart:top-1000' : 'smart:top-25' })
    await h.waitFor(`/^1\\b/.test(document.querySelector('.songs-row[data-row-idx="0"] .songs-cell--rank')?.innerText ?? '')`, { timeout: 8000, what: `${name} rows` })
    await h.settle(400, 3000)
    const idle = await h.page(cell(ROW))
    // Double-click plays it and leaves it selected.
    const at = await h.page(`(() => { const b = document.querySelector('.songs-row[data-row-idx="${ROW}"] .songs-cell--title').getBoundingClientRect(); return [b.left + 30, b.top + b.height / 2] })()`)
    await h.clickAt(at[0], at[1])
    await h.page(`document.querySelector('.songs-row[data-row-idx="${ROW}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
    await h.waitFor(`document.querySelector('.songs-row[data-row-idx="${ROW}"]').classList.contains('songs-row--playing')`, { timeout: 5000, what: 'the playing row' })
    await h.settle(300, 2000)
    const selected = await h.page(cell(ROW))
    await h.screenshot(`${key}-playing-selected`)
    // Another row selected: playing only.
    await h.clickAt(at[0], at[1] + 5 * (await h.page(`document.querySelector('.songs-row').getBoundingClientRect().height`)))
    await h.settle(300, 2000)
    const playing = await h.page(cell(ROW))
    await h.screenshot(`${key}-playing`)
    const right = (c, sel) => c?.playing && c.selected === sel && c.rank === idle.rank && /^3\b.*[▲▼—]|^3\b.*NEW/.test(c.rank) && c.speakerFirst && !c.speakerColumn
    out[key] = { pass: !!(right(selected, true) && right(playing, false)), idle, selected, playing }
    console.log(`${key}: ${out[key].pass ? 'PASS' : 'FAIL'} ${JSON.stringify(out[key])}`)
  }
  h.note('rankedPlayingRow', out)
}
