// What a save costs the main process, measured the same way for the old save and the new one
// (Project Fluidity; the method is the audit's, Dr. Claude/268-fluidity/work/state-cache/bench-save.mjs):
//   - every stretch the event loop could not turn for > 4 ms (a 1 ms heartbeat), and the longest
//   - GC pauses, process CPU (all threads, so the save worker's work is in it)
//   - wall time to the save's answer, and until its background work (NAS copy, bookkeeping) settles
//   - memory: peak process RSS above its level at the start (all threads), sampled every ms
//   - named synchronous steps on this thread (timed())
import { performance, PerformanceObserver, monitorEventLoopDelay } from 'node:perf_hooks'

export const r1 = (x) => Math.round(x * 10) / 10
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let steps = []
export const timed = (name, fn) => { const t = performance.now(); const out = fn(); steps.push({ name, ms: performance.now() - t }); return out }

const blocks = []
let hbLast = performance.now()
let rssPeak = 0
const hb = setInterval(() => {
  const n = performance.now()
  if (n - hbLast > 4) blocks.push({ at: hbLast, ms: n - hbLast })
  hbLast = n
  const rss = process.memoryUsage.rss()
  if (rss > rssPeak) rssPeak = rss
}, 1)
const hist = monitorEventLoopDelay({ resolution: 1 }); hist.enable()
const gcs = []
const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) gcs.push({ at: e.startTime, ms: e.duration }) })
obs.observe({ entryTypes: ['gc'] })

/** fn returns { result, background?: Promise } — background is what the app does not wait for. */
export async function measure(label, fn) {
  await sleep(60)
  if (global.gc) global.gc()
  await sleep(20)
  steps = []; blocks.length = 0; gcs.length = 0; hist.reset()
  const rss0 = process.memoryUsage.rss()
  rssPeak = rss0
  const c0 = process.cpuUsage(); const t0 = performance.now()
  hbLast = t0
  const { result, background } = await fn()
  const tHandler = performance.now()
  await background
  const tAll = performance.now()
  await sleep(20)
  const cpu = process.cpuUsage(c0)
  const inH = blocks.filter((b) => b.at < tHandler)
  const after = blocks.filter((b) => b.at >= tHandler)
  const sum = (a) => a.reduce((s, b) => s + b.ms, 0)
  return {
    label, ok: result?.ok ?? true,
    handlerMs: tHandler - t0, withBackgroundMs: tAll - t0, cpuMs: (cpu.user + cpu.system) / 1000,
    blockedMs: sum(inH) + sum(after), blockedInHandlerMs: sum(inH), blockedAfterReturnMs: sum(after),
    longestBlockMs: Math.max(0, ...blocks.map((b) => b.ms)), blocksOver20: blocks.filter((b) => b.ms >= 20).length, blocksOver50: blocks.filter((b) => b.ms >= 50).length,
    blockList: blocks.map((b) => Math.round(b.ms)),
    loopDelayMaxMs: hist.max / 1e6, gcN: gcs.length, gcMs: sum(gcs), gcMaxMs: Math.max(0, ...gcs.map((g) => g.ms)),
    peakExtraMB: (rssPeak - rss0) / 1048576,
    steps: steps.map((s) => ({ name: s.name, ms: s.ms })),
  }
}

const KEYS = ['handlerMs', 'withBackgroundMs', 'cpuMs', 'blockedMs', 'blockedInHandlerMs', 'blockedAfterReturnMs', 'longestBlockMs', 'blocksOver20', 'loopDelayMaxMs', 'gcMs', 'peakExtraMB']
export function report(rows, extra = {}) {
  const col = (k) => rows.map((r) => r[k]).sort((a, b) => a - b)
  const med = (k) => { const c = col(k); return c[Math.floor(c.length / 2)] }
  const st = (k) => { const c = col(k); return `${r1(c[0])} / ${r1(med(k))} / ${r1(c[c.length - 1])}` }
  console.log(`\n### ${rows[0].label}   (n=${rows.length}; best / median / worst)`)
  for (const k of KEYS) console.log(`  ${k.padEnd(22)} ${st(k)}`)
  const names = [...new Set(rows.flatMap((r) => r.steps.map((s) => s.name)))]
  for (const n of names) { const v = rows.map((r) => r.steps.filter((s) => s.name === n).reduce((a, s) => a + s.ms, 0)).sort((a, b) => a - b); console.log(`    step ${n.padEnd(58)} ${r1(v[0])} / ${r1(v[Math.floor(v.length / 2)])} / ${r1(v[v.length - 1])}`) }
  const best = rows.reduce((a, b) => (a.blockedMs <= b.blockedMs ? a : b))
  console.log(`  main-thread stalls > 4 ms in the least-blocked run: [${best.blockList.join(', ')}] ms`)
  const out = { label: rows[0].label, n: rows.length, ...extra, ...Object.fromEntries(KEYS.map((k) => { const c = col(k); return [k, { best: r1(c[0]), med: r1(med(k)), worst: r1(c[c.length - 1]) }] })) }
  console.log('JSON ' + JSON.stringify(out))
  return out
}

export function stop() { clearInterval(hb); hist.disable(); obs.disconnect() }
