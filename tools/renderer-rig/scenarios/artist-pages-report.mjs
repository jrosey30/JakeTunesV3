// The artist-pages scenario's runs, side by side (Desktop Artist Experience, 2026-12-04).
//   node tools/renderer-rig/scenarios/artist-pages-report.mjs <before run.json> <after run.json> [--md out.md]
// Per visit: every picture the header SHOWED (in order), when the bio, members, related row and
// "More from" appeared, layout shifts after the first paint; per case: the totals that matter.
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const mdAt = args.indexOf('--md')
const mdOut = mdAt >= 0 ? args.splice(mdAt, 2)[1] : null
const runs = args.map((p) => {
  const r = JSON.parse(readFileSync(p, 'utf-8'))
  const visits = r.steps.filter((s) => typeof s.note === 'string' && s.note.startsWith('visit ')).map((s) => s.value)
  const rapid = r.steps.find((s) => s.note === 'rapid')?.value
  const corrections = r.steps.find((s) => s.note === 'corrections')?.value
  const boot = r.boot
  const mem = r.steps.filter((s) => s.rendererMemoryMB).map((s) => s.rendererMemoryMB.peakMB).filter((x) => typeof x === 'number')
  const heap = r.steps.map((s) => s.heapMB).filter((x) => typeof x === 'number')
  const mode = r.steps.find((s) => s.note === 'artist-pages')?.value?.mode ?? p
  return { p, mode, visits, rapid, corrections, boot, memPeak: mem.length ? Math.max(...mem) : null, heapPeak: heap.length ? Math.max(...heap) : null }
})

const med = (xs) => { const a = xs.filter((x) => typeof x === 'number').sort((x, y) => x - y); return a.length ? a[Math.floor((a.length - 1) / 2)] : null }
const f = (x) => (x == null ? '–' : String(Math.round(x)))
const lines = []
const say = (s = '') => { lines.push(s); console.log(s) }

say('## Every visit')
say()
say(`| visit | artist kind | ${runs.map((r) => `${r.mode}: pictures shown (ms after click)`).join(' | ')} | ${runs.map((r) => `${r.mode}: bio / members / related / more from`).join(' | ')} |`)
say(`|---|---|${runs.map(() => '---').join('|')}|${runs.map(() => '---').join('|')}|`)
const labels = [...new Set(runs.flatMap((r) => r.visits.map((v) => v.label)))]
for (const label of labels) {
  const vs = runs.map((r) => r.visits.find((v) => v.label === label))
  const kind = vs.find(Boolean)?.type ?? ''
  const pics = vs.map((v) => (!v ? '–' : v.heroes.length ? v.heroes.map((h) => `${h.kind} ${h.t}`).join(' → ') : 'none') + (v && !v.ok ? ' ✗' : ''))
  const parts = vs.map((v) => (!v ? '–' : `${f(v.bio)} / ${f(v.members)} / ${f(v.related)} / ${f(v.moreFrom)}`))
  say(`| ${label} | ${kind} | ${pics.join(' | ')} | ${parts.join(' | ')} |`)
}

say()
say('## Totals')
say()
const cases = [['first visits', (v) => /^first/.test(v.case)], ['Back / Forward', (v) => /back|forward/.test(v.case) && !/offline/.test(v.case)], ['repeat visits', (v) => /^repeat/.test(v.case)], ['offline', (v) => /offline/.test(v.case)]]
say(`| | ${runs.map((r) => r.mode).join(' | ')} |`)
say(`|---|${runs.map(() => '---').join('|')}|`)
const row = (name, fn) => say(`| ${name} | ${runs.map(fn).join(' | ')} |`)
row('visits', (r) => r.visits.length)
row('visits where the page shown was not the one asked for', (r) => r.visits.filter((v) => !v.ok).length)
const notCorrection = (v) => !/^correct/.test(v.case)
row('header pictures swapped after one showed (corrections aside)', (r) => r.visits.filter(notCorrection).reduce((n, v) => n + v.substitutions, 0))
row('visits that opened on the wrong picture (corrections aside)', (r) => r.visits.filter(notCorrection).filter((v) => v.wrongFirst).length)
row('visits that ended on the wrong picture', (r) => r.visits.filter((v) => v.heroes.length && !v.endsRight).length)
for (const [name, fn] of cases) {
  row(`${name}: first picture, median ms`, (r) => f(med(r.visits.filter(fn).map((v) => v.firstHeroMs))))
  row(`${name}: bio, median ms`, (r) => f(med(r.visits.filter(fn).map((v) => v.bio))))
}
row('first visits: members, median ms', (r) => f(med(r.visits.filter((v) => /^first/.test(v.case)).map((v) => v.members))))
row('first visits: related, median ms', (r) => f(med(r.visits.filter((v) => /^first/.test(v.case)).map((v) => v.related))))
row('offline: related shown (visits)', (r) => `${r.visits.filter((v) => /offline/.test(v.case) && v.related != null).length} of ${r.visits.filter((v) => /offline/.test(v.case)).length}`)
row('offline: bio shown (visits)', (r) => `${r.visits.filter((v) => /offline/.test(v.case) && v.bio != null).length} of ${r.visits.filter((v) => /offline/.test(v.case)).length}`)
row('layout shifts after first paint (score)', (r) => r.visits.reduce((n, v) => n + (v.shiftAfterPaint?.score ?? 0), 0).toFixed(3))
row('long tasks during visits (n / ms)', (r) => `${r.visits.reduce((n, v) => n + (v.long?.n ?? 0), 0)} / ${r.visits.reduce((n, v) => n + (v.long?.totalMs ?? 0), 0)}`)
row('rapid hops then 3× Back land right', (r) => (r.rapid ? (r.rapid.pass && r.rapid.afterHops === r.rapid.expectHops ? 'yes' : 'NO') : '–'))
row('a corrected photo wins on Back / Forward (4 checks)', (r) => (r.corrections ? `${Object.values(r.corrections).filter((c) => c.pass).length} of ${Object.keys(r.corrections).length}` : '–'))
row('renderer memory peak, MB', (r) => f(r.memPeak))
row('JS heap peak, MB', (r) => (r.heapPeak == null ? '–' : r.heapPeak.toFixed(1)))
row('JS heap held after GC, MB (median of visits / max)', (r) => { const xs = r.visits.map((v) => v.heapAfterGcMB).filter((x) => typeof x === 'number'); return xs.length ? `${med(xs)} / ${Math.max(...xs)}` : '–' })
row('boot: library loaded / painted / settled ms', (r) => (r.boot ? `${f(r.boot.libraryLoadedMs)} / ${f(r.boot.libraryPaintedMs)} / ${f(r.boot.settledMs)}` : "–"))
const ipcSum = (r, name) => r.visits.reduce((n, v) => n + (v.ipc?.[name] ?? 0), 0)
for (const name of ['artistProfileRefresh', 'artistProfileGet', 'artistProfilePrefetch', 'getRelatedArtists', 'getArtistDiscography', 'getArtistWiki', 'getArtistImage']) row(`calls to main during visits: ${name}`, (r) => ipcSum(r, name))
if (mdOut) writeFileSync(mdOut, lines.join('\n') + '\n')
