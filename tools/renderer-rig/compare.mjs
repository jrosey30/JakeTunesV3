// Medians across repeated runs, and before/after.
//
//   node tools/renderer-rig/compare.mjs <labelA> [<labelB>] [--md <file>] [--json <file>]
//
// A label is the prefix of results folders: `baseline` reads .out/results/baseline-<size>-<n>/run.json
// for every size and run it finds. With two labels it prints A, B and B−A per step.
// Per step: median click→commit / →paint / →settled (the app's own dx.nav row), long tasks over
// 50 ms and over 200 ms (summed over the runs), the longest, the worst frame gap (median), and
// long animation frames (LoAF: every frame over 50 ms, which also counts style, layout and paint
// work that the long-task API misses), over 50 / over 200 ms (summed) and the longest.
// The 200 ms rule: any long task over 200 ms in a step is a regression to look at, and B having
// more over-50 ms tasks than A is reported too.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const RESULTS = join(here, '.out', 'results')
const args = process.argv.slice(2)
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v }
const mdOut = flag('--md')
const jsonOut = flag('--json')
const [labelA, labelB] = args
if (!labelA) { console.error('usage: compare.mjs <labelA> [<labelB>] [--md file] [--json file]'); process.exit(2) }

const median = (xs) => {
  const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2)
}

function load(label) {
  const bySize = {}
  for (const dir of readdirSync(RESULTS)) {
    const m = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\w+)-(\\d+)$`).exec(dir)
    if (!m) continue
    const f = join(RESULTS, dir, 'run.json')
    if (!existsSync(f)) continue
    ;(bySize[m[1]] ??= []).push(JSON.parse(readFileSync(f, 'utf-8')))
  }
  const out = {}
  for (const [size, runs] of Object.entries(bySize)) {
    const steps = new Map()
    for (const r of runs) {
      for (const s of r.steps) {
        if (!s.step) continue
        const e = steps.get(s.step) ?? { runs: 0, ok: 0, commit: [], paint: [], settled: [], over50: 0, over200: 0, longest: 0, gap: [], loaf50: 0, loaf200: 0, loafMax: 0, remount: new Set(), errors: [] }
        const t = (s.nav || [])[0]?.t || {}
        const lt = s.long || {}
        e.runs++
        if (s.ok) e.ok++; else e.errors.push(String(s.error).slice(0, 140))
        e.commit.push(t.commit); e.paint.push(t.paint); e.settled.push(t.settled)
        e.over50 += lt.over50 ?? 0
        e.over200 += lt.over200 ?? 0
        e.longest = Math.max(e.longest, lt.maxMs ?? 0)
        e.gap.push(s.frames?.worstGapMs)
        const lf = s.loaf || {}
        e.loaf50 += lf.n ?? 0
        e.loaf200 += lf.over200 ?? (lf.top || []).filter((x) => x.ms > 200).length
        e.loafMax = Math.max(e.loafMax, lf.maxMs ?? 0)
        if ((s.nav || [])[0]) e.remount.add(String(s.nav[0].remount))
        steps.set(s.step, e)
      }
    }
    const boot = {
      runs: runs.length,
      libraryLoadedMs: median(runs.map((r) => r.boot.libraryLoadedMs)),
      libraryPaintedMs: median(runs.map((r) => r.boot.libraryPaintedMs)),
      settledMs: median(runs.map((r) => r.boot.settledMs)),
      longOver50: runs.reduce((n, r) => n + (r.boot.long?.over50 ?? (r.boot.long?.list || []).filter((x) => x.ms > 50).length), 0),
      longOver200: runs.reduce((n, r) => n + (r.boot.long?.over200 ?? (r.boot.long?.list || []).filter((x) => x.ms > 200).length), 0),
      longest: Math.max(...runs.map((r) => r.boot.long?.maxMs ?? 0)),
    }
    out[size] = {
      tracks: runs[0].boot.library?.tracks,
      bundle: runs[0].meta.bundle?.file,
      load: runs.map((r) => r.meta.machine?.loadavgStart?.[0]),
      boot,
      steps: [...steps].map(([step, e]) => ({
        step, runs: e.runs, ok: e.ok,
        remount: [...e.remount].join('/'),
        commit: median(e.commit), paint: median(e.paint), settled: median(e.settled),
        over50: e.over50, over200: e.over200, longest: e.longest, worstGap: median(e.gap) === null ? null : Math.round(median(e.gap)), loaf50: e.loaf50, loaf200: e.loaf200, loafMax: e.loafMax,
        errors: [...new Set(e.errors)],
      })),
    }
  }
  return out
}

const A = load(labelA)
const B = labelB ? load(labelB) : null
const lines = []
const p = (s) => lines.push(s)
const d = (b, a) => (typeof a === 'number' && typeof b === 'number' ? (b - a > 0 ? `+${b - a}` : String(b - a)) : '')
const sizeOrder = (s) => parseInt(s, 10) || 0

for (const size of Object.keys(A).sort((x, y) => sizeOrder(x) - sizeOrder(y))) {
  const a = A[size]
  const b = B?.[size]
  p(`\n### ${size} (${a.tracks} tracks)`)
  p(`${labelA}: ${a.boot.runs} runs, bundle ${a.bundle}, load ${a.load.join(' / ')}` + (b ? `  ·  ${labelB}: ${b.boot.runs} runs, bundle ${b.bundle}, load ${b.load.join(' / ')}` : ''))
  const bootRow = (x) => `loaded ${x.libraryLoadedMs} · painted ${x.libraryPaintedMs} · settled ${x.settledMs} ms · long >50: ${x.longOver50}, >200: ${x.longOver200}, longest ${x.longest} ms`
  p(`\nBoot (median): ${labelA} ${bootRow(a.boot)}` + (b ? `\nBoot (median): ${labelB} ${bootRow(b.boot)}` : ''))
  p('')
  if (!b) {
    p('| step | ok | commit | paint | settled | long >50 | long >200 | longest | LoAF >50 | LoAF >200 | LoAF longest | worst frame gap |')
    p('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
    for (const s of a.steps) p(`| ${s.step} | ${s.ok}/${s.runs} | ${s.commit ?? '–'} | ${s.paint ?? '–'} | ${s.settled ?? '–'} | ${s.over50} | ${s.over200} | ${s.longest} | ${s.loaf50} | ${s.loaf200} | ${s.loafMax} | ${s.worstGap ?? '–'} |`)
  } else {
    p(`| step | ok A/B | paint A | paint B | Δ | settled A | settled B | Δ | long >50 A/B | long >200 A/B | longest A/B | LoAF >50 A/B | LoAF >200 A/B | LoAF longest A/B |`)
    p('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
    const bs = new Map(b.steps.map((s) => [s.step, s]))
    for (const s of a.steps) {
      const t = bs.get(s.step) ?? {}
      p(`| ${s.step} | ${s.ok}/${s.runs} · ${t.ok ?? '–'}/${t.runs ?? '–'} | ${s.paint ?? '–'} | ${t.paint ?? '–'} | ${d(t.paint, s.paint)} | ${s.settled ?? '–'} | ${t.settled ?? '–'} | ${d(t.settled, s.settled)} | ${s.over50}/${t.over50 ?? '–'} | ${s.over200}/${t.over200 ?? '–'} | ${s.longest}/${t.longest ?? '–'} | ${s.loaf50}/${t.loaf50 ?? '–'} | ${s.loaf200}/${t.loaf200 ?? '–'} | ${s.loafMax}/${t.loafMax ?? '–'} |`)
    }
  }
  const flagged = []
  for (const [lab, x] of [[labelA, a], ...(b ? [[labelB, b]] : [])]) {
    for (const s of x.steps) {
      if (s.ok < s.runs) flagged.push(`${lab} · ${s.step}: failed ${s.runs - s.ok}/${s.runs} — ${s.errors[0]}`)
      if (s.over200) flagged.push(`${lab} · ${s.step}: ${s.over200} long task(s) over 200 ms (longest ${s.longest} ms)`)
      if (s.loaf200) flagged.push(`${lab} · ${s.step}: ${s.loaf200} frame(s) over 200 ms (LoAF, longest ${s.loafMax} ms)`)
    }
  }
  if (b) {
    const as = new Map(a.steps.map((s) => [s.step, s]))
    for (const s of b.steps) { const o = as.get(s.step); if (o && s.over50 > o.over50) flagged.push(`${labelB} · ${s.step}: more long tasks over 50 ms than ${labelA} (${o.over50} → ${s.over50})`) }
  }
  if (flagged.length) { p(''); for (const f of flagged) p(`- ${f}`) }
}

const text = lines.join('\n')
console.log(text)
if (mdOut) writeFileSync(mdOut, text + '\n')
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ [labelA]: A, ...(B ? { [labelB]: B } : {}) }, null, 1) + '\n')
