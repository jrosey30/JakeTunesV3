import { BrowserWindow } from 'electron'
// Cover Flow under a trackpad: real wheel input (a slow drag, a nudge, a swipe, a flick, twice each),
// and the row's place read from the covers on every frame. Prints, for each: how far the row's step
// strays from one frame to the next, the longest it stood still before it was there, and frames missed.
// --art-index gives every cover a picture; without one they are blank and nothing is decoded.
const tau = 325
const swipe = (peak, dt = 8, n = 12) => { const d = []; for (let i = 0; i < n; i++) d.push(Math.max(1, Math.round(peak * Math.sin(((i + 1) / (n + 2)) * Math.PI * 0.62)))); let v = d.at(-1); for (;;) { v *= Math.exp(-dt / tau); if (v < 0.55) break; d.push(Math.max(1, Math.round(v))) } return d }
const slow = (px, n) => Array.from({ length: n }, (_, i) => Math.max(1, Math.round(px + Math.sin(i * 1.7) * 0.6)))
export const GESTURES = { slow: slow(3, 120), nudge: swipe(7), swipe: swipe(16), flick: swipe(38) }
export default async function (h) {
  await h.clickText('Songs', { within: '.sidebar' }); await h.waitFor(`!!document.querySelector('.view-mode-segment')`, { timeout: 8000, what: 'buttons' }); await h.settle()
  await h.page(`[...document.querySelectorAll('button')].find((b)=>/flow/i.test((b.title||''))).click()`)
  await h.waitFor(`!!document.querySelector('.coverflow-card')`, { timeout: 8000, what: 'covers' }); await h.settle()
  await h.page(`window.__rec = () => { const fan = document.querySelector('.coverflow-fan'); const g = { size: parseFloat(fan.style.getPropertyValue('--cf-size')) }; const out = []; let on = true; let commits = 0; const mo = new MutationObserver((l) => { for (const m of l) if (m.type === 'childList') commits++ }); mo.observe(document.querySelector('.coverflow-stage'), { childList: true, subtree: true }); const wh = []; const w = (e) => wh.push([e.timeStamp, e.deltaX, e.deltaY]); addEventListener('wheel', w, { capture: true, passive: true });
    const los = []; const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) los.push([e.startTime, e.duration]) }); po.observe({ type: 'long-animation-frame' });
    const f = (t) => { if (!on) return; let p = null; const kids = [...fan.children].filter((c) => c.dataset.index !== undefined); const last = kids.at(-1); const x = parseFloat(last.style.transform.slice(12)); p = +last.dataset.index - (1 + (x - g.size * 0.82) / (g.size * 0.28)); out.push([t, performance.now(), p, commits]); requestAnimationFrame(f) }; requestAnimationFrame(f);
    return () => { on = false; mo.disconnect(); po.disconnect(); removeEventListener('wheel', w, { capture: true }); return { frames: out, wheel: wh, los } } }; 0`)
  const box = await h.page(`(()=>{const r=document.querySelector('.coverflow-stage').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  const all = {}
  for (const round of [1, 2]) for (const [name, ds] of Object.entries(GESTURES)) {
    await h.page(`window.__stop = window.__rec(); 0`)
    const t0 = performance.now(); let i = 0
    await new Promise((done) => { const tick = () => { while (i < ds.length && performance.now() - t0 >= i * 8) { BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'mouseWheel', x: Math.round(box.x), y: Math.round(box.y), deltaX: -ds[i], deltaY: 0, canScroll: true, hasPreciseScrollingDeltas: true }); i++ } if (i < ds.length) setTimeout(tick, 1); else done() }; tick() })
    await h.sleep(1500)
    all[name + round] = await h.page(`window.__stop()`)
  }
  h.note('flow', all)
  for (const [name, { frames: f }] of Object.entries(all)) {
    const by = f.map((x, i) => (i ? x[2] - f[i - 1][2] : 0))
    const first = by.findIndex((d) => Math.abs(d) > 0.001)
    const rest = by.length - [...by].reverse().findIndex((d) => Math.abs(d) > 0.001)
    let still = 0, run = 0, missed = 0, stray = 0, way = 0
    for (let i = first + 1; i < rest - 1; i++) {
      run = Math.abs(by[i]) < 0.002 && Math.abs(f[rest - 1][2] - f[i][2]) > 0.05 ? run + 1 : 0
      still = Math.max(still, run)
      missed += Math.max(0, Math.round((f[i][0] - f[i - 1][0]) / 8.33) - 1)
      stray += Math.abs(by[i] - (by[i - 1] + by[i + 1]) / 2)
      way += Math.abs(by[i])
    }
    h.log(`cover-flow ${name.padEnd(7)} ${way.toFixed(1)} covers in ${Math.round(f[rest - 1][0] - f[first][0])} ms | uneven ${((100 * stray) / way).toFixed(1)}% | stood still ${still} frames | missed ${missed}`)
  }
}
