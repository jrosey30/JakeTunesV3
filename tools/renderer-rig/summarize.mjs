// node tools/renderer-rig/summarize.mjs <run.json> [...more]  → one table row per step
// click→commit / →paint / →settled come from the app's own dx.nav row for the step;
// long tasks: count over 50 ms / over 200 ms / longest, inside the step's window.
import { readFileSync } from 'node:fs'
const pad = (s, n) => String(s).padEnd(n)
for (const f of process.argv.slice(2)) {
  const d = JSON.parse(readFileSync(f, 'utf-8'))
  console.log(`\n${d.meta.label} — ${d.meta.library} (${d.boot.library?.tracks} tracks), electron ${d.meta.electron}, load ${d.meta.machine.loadavgStart.join('/')}`)
  console.log(`boot: library loaded ${d.boot.libraryLoadedMs} ms, painted ${d.boot.libraryPaintedMs} ms, settled ${d.boot.settledMs} ms; long tasks ${d.boot.long.n} (max ${d.boot.long.maxMs} ms)`)
  console.log(pad('step', 30) + pad('ok', 4) + pad('remount', 8) + pad('commit', 8) + pad('paint', 8) + pad('settled', 9) + pad('long>50', 8) + pad('long>200', 9) + 'longest')
  for (const s of d.steps) {
    if (!s.step) continue
    const nav = (s.nav || [])[0]
    const t = nav?.t || {}
    const lt = s.long || {}
    const over50 = lt.over50 ?? (lt.list || []).filter((e) => e.ms > 50).length
    const over200 = lt.over200 ?? (lt.list || []).filter((e) => e.ms > 200).length
    console.log(pad(s.step.slice(0, 29), 30) + pad(s.ok ? 'ok' : 'FAIL', 4) + pad(nav ? nav.remount : '-', 8) + pad(t.commit ?? '-', 8) + pad(t.paint ?? '-', 8) + pad(t.settled ?? '-', 9) + pad(over50, 8) + pad(over200, 9) + (lt.maxMs ?? '-'))
    if (!s.ok) console.log('    ' + String(s.error).slice(0, 160))
  }
}
