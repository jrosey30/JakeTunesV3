// IDLE — what the renderer does on its own while nobody touches it (Project Fluidity Step 5, P4-3).
//
// Home is open, nothing plays, no input for IDLE_S seconds (default 300). Recorded: every call
// to main in that window (name, count, mean gap, the slowest), every long task and long animation
// frame, and the renderer's memory at the start and the end.
//
// Run: JT_IDLE_S=300 npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/idle.mjs --label <label> --max-seconds 420
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function idle(h) {
  const seconds = Number(process.env.JT_IDLE_S || 300)
  await h.move(5, 5)
  await h.settle(800, 8000)
  // the app opens on Home; make sure it is there without asking for a page change
  if (!(await h.page(`!!document.querySelector('.home-view')`))) await h.clickText('Home', { within: '.sidebar', exact: true })
  await h.settle(2000, 15000)
  await sleep(5000)   // the page's own first-minute fetches are part of opening it, not of idling
  const calls0 = h.backend.callLog.length
  const t0 = Date.now()
  const mem0 = await h.page(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null`)
  const rec = await h.step('idle', () => sleep(seconds * 1000), { nav: false, quietMs: 10, capMs: seconds * 1000 + 5000 })
  const mem1 = await h.page(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null`)
  const calls = h.backend.callLog.slice(calls0).filter((c) => c.t >= t0 - h.backend.t0 - 50)
  const by = new Map()
  for (const c of calls) {
    const e = by.get(c.name) ?? { n: 0, ts: [], maxMs: 0 }
    e.n++; e.ts.push(c.t); e.maxMs = Math.max(e.maxMs, c.ms ?? 0)
    by.set(c.name, e)
  }
  const rows = [...by.entries()].sort((a, b) => b[1].n - a[1].n).map(([name, e]) => {
    const gaps = e.ts.slice(1).map((t, i) => t - e.ts[i])
    const mean = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length / 1000) : null
    return { name, n: e.n, perMin: +(e.n / (seconds / 60)).toFixed(2), meanGapS: mean }
  })
  const out = {
    seconds, totalCalls: calls.length, perMinute: +(calls.length / (seconds / 60)).toFixed(2), rows,
    long: rec.long, loaf: { n: rec.loaf?.n, maxMs: rec.loaf?.maxMs, totalMs: rec.loaf?.totalMs }, heapMB: [mem0, mem1],
  }
  h.note('idle', out)
  console.log(`IDLE ${seconds}s: ${out.totalCalls} calls (${out.perMinute}/min), long tasks ${rec.long?.n ?? 0}, LoAF ${rec.loaf?.n ?? 0} (max ${rec.loaf?.maxMs ?? 0} ms), heap ${mem0} → ${mem1} MB`)
  for (const r of rows) console.log(`IDLE   ${String(r.n).padStart(4)}  ${String(r.perMin).padStart(5)}/min  every ~${r.meanGapS ?? '-'} s  ${r.name}`)
}
