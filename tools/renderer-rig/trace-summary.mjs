// Where a renderer's time went, from a Chrome trace the rig recorded (driver.mjs h.trace).
//
//   node tools/renderer-rig/trace-summary.mjs <trace.json> [--json out.json] [--fn name,name…]
//
// The window is the rig's marks (rig-trace-start → rig-trace-end) on the renderer's main thread.
// Every trace event there is reduced to its SELF time (its duration less its children's), so
// nothing is counted twice, and put in one bucket:
//   script      V8: JavaScript, compile, microtasks, timers, rAF callbacks, event dispatch
//   gc          V8 and Blink garbage collection
//   style       style recalc (UpdateLayoutTree)
//   layout      Layout
//   prepaint    PrePaint
//   paint       Paint (the main thread's display lists; raster is on other threads)
//   layerize    Layerize / UpdateLayer / Commit to the compositor
//   intersect   IntersectionObserver computations
//   hittest     hit testing
//   parse       HTML parsing
//   other       the rest (task scheduling, IPC, …)
// Printed: totals for the window, each task over 50 ms with its own split, image decodes on any
// thread, and the CPU profile's heaviest functions (self) plus inclusive time for --fn names.
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const file = args[0]
if (!file) { console.error('usage: trace-summary.mjs <trace.json> [--json out] [--fn a,b]'); process.exit(2) }
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const fnNames = (opt('--fn') || '').split(',').filter(Boolean)
const TOP = Number(opt('--top') || 15)
// --in-task: the CPU profile only inside the longest task (what the long frame ran)
const IN_TASK = args.includes('--in-task')

const raw = JSON.parse(readFileSync(file, 'utf8'))
const events = Array.isArray(raw) ? raw : raw.traceEvents

// ── which thread, which window ──
const threadName = new Map()
for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threadName.set(`${e.pid}:${e.tid}`, e.args?.name)
const marks = events.filter((e) => e.cat?.includes('blink.user_timing') && (e.name === 'rig-trace-start' || e.name === 'rig-trace-end'))
const startMark = marks.find((e) => e.name === 'rig-trace-start')
const endMark = [...marks].reverse().find((e) => e.name === 'rig-trace-end')
if (!startMark || !endMark) { console.error('no rig-trace marks in this trace'); process.exit(1) }
const pid = startMark.pid
const mainTid = [...threadName.entries()].find(([k, v]) => v === 'CrRendererMain' && k.startsWith(`${pid}:`))?.[0].split(':')[1]
const T0 = startMark.ts
const T1 = endMark.ts
const ms = (us) => Math.round(us / 100) / 10

// ── complete events per thread (X, and B/E pairs) ──
function completeEvents(filter) {
  const out = []
  const open = new Map()
  for (const e of events) {
    if (!filter(e)) continue
    if (e.ph === 'X' && typeof e.dur === 'number') out.push({ name: e.name, cat: e.cat, ts: e.ts, dur: e.dur, tid: e.tid, args: e.args })
    else if (e.ph === 'B') { const k = `${e.tid}`; if (!open.has(k)) open.set(k, []); open.get(k).push(e) }
    else if (e.ph === 'E') { const st = open.get(`${e.tid}`); const b = st?.pop(); if (b) out.push({ name: b.name, cat: b.cat, ts: b.ts, dur: e.ts - b.ts, tid: e.tid, args: b.args }) }
  }
  return out.sort((a, b) => a.ts - b.ts || b.dur - a.dur)
}
const main = completeEvents((e) => e.pid === pid && String(e.tid) === String(mainTid)).filter((e) => e.ts + e.dur > T0 && e.ts < T1)

function bucketOf(name) {
  if (/GC|Sweep|Mark(Compact|ing)|Scavenge|BlinkGC/i.test(name) && !/^GPU/.test(name)) return 'gc'
  if (/^(UpdateLayoutTree|RecalculateStyles|ParseAuthorStyleSheet)$|^Document::(recalcStyle|rebuildLayoutTree|updateStyle|UpdateStyle)|^StyleEngine|StyleRecalc|^Blink\.Style\./.test(name)) return 'style'
  if (/^Layout$|^LocalFrameView::(performLayout|UpdateLayout)|^LayoutView|^LayoutNG|^NGBlockNode|^Blink\.Layout\./.test(name)) return 'layout'
  if (/^PrePaint|^Blink\.PrePaint\./.test(name)) return 'prepaint'
  if (/^Paint$|^PaintImage$|^LocalFrameView::(RunPaintLifecyclePhase|PaintTree)|^Blink\.Paint\.|^PaintController/.test(name)) return 'paint'
  if (/Layerize|UpdateLayer|^Commit|CompositeLayers|PaintArtifactCompositor|cc::|LayerTreeHost|^Blink\.CompositingInputs|^Blink\.Compositing/.test(name)) return 'layerize'
  if (/IntersectionObserver|ComputeIntersections|^Blink\.IntersectionObservation/.test(name)) return 'intersect'
  if (/HitTest/.test(name)) return 'hittest'
  if (name === 'ParseHTML' || /HTMLDocumentParser/.test(name)) return 'parse'
  if (/^(FunctionCall|EvaluateScript|TimerFire|FireAnimationFrame|EventDispatch|RunMicrotasks|FireIdleCallback|CompileScript|CompileCode|v8\.|V8\.|ScriptCompiler|RunMicrotask)/.test(name)) return 'script'
  return 'other'
}

// Self time: walk the events in start order with a stack.
function selfTimes(list) {
  const self = list.map((e) => e.dur)
  const stack = []
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    while (stack.length && list[stack[stack.length - 1]].ts + list[stack[stack.length - 1]].dur <= e.ts) stack.pop()
    if (stack.length) {
      const p = stack[stack.length - 1]
      // only a child that lies inside its parent counts against the parent
      if (e.ts + e.dur <= list[p].ts + list[p].dur + 1) self[p] -= e.dur
    }
    stack.push(i)
  }
  return self.map((v) => Math.max(0, v))
}
const clip = (e) => Math.max(0, Math.min(e.ts + e.dur, T1) - Math.max(e.ts, T0))

const BUCKETS = ['script', 'gc', 'style', 'layout', 'prepaint', 'paint', 'layerize', 'intersect', 'hittest', 'parse', 'other']
function split(list) {
  const self = selfTimes(list)
  const b = Object.fromEntries(BUCKETS.map((k) => [k, 0]))
  const byName = new Map()
  list.forEach((e, i) => {
    const share = e.dur > 0 ? self[i] * (clip(e) / e.dur) : 0
    b[bucketOf(e.name)] += share
    byName.set(e.name, (byName.get(e.name) ?? 0) + share)
  })
  return { b, byName }
}

const isTopTask = (e) => e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask' || e.name === 'ThreadPool_RunTask'
// the outermost tasks only (a RunTask can carry a nested one)
const tasks = main.filter(isTopTask).filter((t, i, arr) => !arr.some((o) => o !== t && o.ts <= t.ts && o.ts + o.dur >= t.ts + t.dur && (o.ts < t.ts || o.dur > t.dur)))
const all = split(main)
const busy = tasks.reduce((n, t) => n + clip(t), 0)

const fmt = (b) => BUCKETS.filter((k) => b[k] >= 50).map((k) => `${k} ${ms(b[k])}`).join(' · ')
const out = { file, windowMs: ms(T1 - T0), busyMs: ms(busy), buckets: Object.fromEntries(BUCKETS.map((k) => [k, ms(all.b[k])])), longTasks: [], decodes: null, profile: null }
console.log(`${file.split('/').pop()}: window ${ms(T1 - T0)} ms, main thread busy ${ms(busy)} ms`)
console.log(`  all:   ${fmt(all.b)}`)

// tasks over 50 ms, each with its own split and what ran inside
for (const t of tasks.filter((t) => t.dur >= 50_000)) {
  const inside = main.filter((e) => e.ts >= t.ts && e.ts + e.dur <= t.ts + t.dur + 1)
  const s = split(inside)
  const top = [...s.byName.entries()].filter(([n]) => !isTopTask({ name: n })).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, v]) => `${n} ${ms(v)}`)
  out.longTasks.push({ atMs: ms(t.ts - T0), ms: ms(t.dur), buckets: Object.fromEntries(BUCKETS.map((k) => [k, ms(s.b[k])])), top })
  console.log(`  task +${ms(t.ts - T0)} ms, ${ms(t.dur)} ms: ${fmt(s.b)}`)
  console.log(`      ${top.join(' · ')}`)
}

// image decodes on any thread of the renderer
const dec = completeEvents((e) => e.pid === pid && /Decode Image|ImageDecodeTask|Decode LazyPixelRef|ImageFrameGenerator::decode/.test(e.name)).filter((e) => e.ts >= T0 && e.ts <= T1)
out.decodes = { n: dec.length, ms: ms(dec.reduce((n, e) => n + e.dur, 0)), onMain: ms(dec.filter((e) => String(e.tid) === String(mainTid)).reduce((n, e) => n + e.dur, 0)) }
console.log(`  image decodes: ${out.decodes.n}, ${out.decodes.ms} ms in all, ${out.decodes.onMain} ms on the main thread`)

// ── the CPU profile ──
const chunks = events.filter((e) => e.pid === pid && (e.name === 'ProfileChunk' || e.name === 'Profile'))
if (chunks.length) {
  const nodes = new Map()
  const samples = []
  let profStart = null
  const threadOf = new Map()   // profile id → tid
  for (const e of chunks) if (e.name === 'Profile') { profStart = e.args?.data?.startTime ?? profStart; threadOf.set(e.id, e.tid) }
  let t = profStart ?? 0
  for (const e of chunks.filter((c) => c.name === 'ProfileChunk')) {
    if (String(e.tid) !== String(mainTid) && String(threadOf.get(e.id)) !== String(mainTid)) continue
    const cp = e.args?.data?.cpuProfile || {}
    for (const n of cp.nodes || []) nodes.set(n.id, n)
    const deltas = e.args?.data?.timeDeltas || []
    ;(cp.samples || []).forEach((id, i) => { t += deltas[i] ?? 0; samples.push({ id, t }) })
  }
  const self = new Map()
  const incl = new Map()
  const label = (n) => { const cf = n.callFrame || {}; return `${cf.functionName || '(anonymous)'}${cf.url ? ` ${cf.url.split('/').pop()}:${(cf.lineNumber ?? -1) + 1}` : ''}` }
  const longest = tasks.reduce((m, t) => (!m || t.dur > m.dur ? t : m), null)
  const [P0, P1] = IN_TASK && longest ? [longest.ts, longest.ts + longest.dur] : [T0, T1]
  if (IN_TASK && longest) console.log(`  (CPU profile inside the longest task: +${ms(longest.ts - T0)} ms, ${ms(longest.dur)} ms)`)
  for (let i = 0; i < samples.length - 1; i++) {
    const s = samples[i]
    if (s.t < P0 || s.t > P1) continue
    const dt = Math.min(samples[i + 1].t - s.t, 10_000)
    const n = nodes.get(s.id)
    if (!n) continue
    const name = label(n)
    if (/^\((idle|program|root)\)/.test(name)) continue
    self.set(name, (self.get(name) ?? 0) + dt)
    const seen = new Set()
    for (let p = n; p; p = nodes.get(p.parent)) {
      const fnm = p.callFrame?.functionName || ''
      if (fnNames.includes(fnm) && !seen.has(fnm)) { seen.add(fnm); incl.set(fnm, (incl.get(fnm) ?? 0) + dt) }
    }
  }
  const topSelf = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.max(25, TOP))
  out.profile = { topSelf: topSelf.map(([n, v]) => [n, ms(v)]), inclusive: Object.fromEntries(fnNames.map((f) => [f, ms(incl.get(f) ?? 0)])) }
  console.log('  JS, heaviest functions (self):')
  for (const [n, v] of topSelf.slice(0, TOP)) console.log(`      ${String(ms(v)).padStart(7)} ms  ${n}`)
  if (fnNames.length) console.log(`  JS inclusive: ${fnNames.map((f) => `${f} ${ms(incl.get(f) ?? 0)}`).join(' · ')}`)
}
const jsonOut = opt('--json')
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(out, null, 2))
