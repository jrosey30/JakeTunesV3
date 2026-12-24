// The scenario API: what a scenario file gets as `h`.
//
// Input is REAL input: webContents.sendInputEvent puts mouse, wheel and key events
// into Chromium's input pipeline, so pointerdown → pointerup → click, hover, focus
// and the app's own click/pointer listeners behave as they do under a hand.
import { writeFileSync, mkdirSync } from 'node:fs'
import { app, contentTracing } from 'electron'
import { join } from 'node:path'

import { withLimit, whyQuiet, QUIET_WORDS } from './limit.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** One line for a step's motion: each transition (kind, how long it ran) and each page fade. */
function motionText(mo) {
  if (!mo) return ''
  const t = mo.transitions.map((x) => `${x.kind}${x.skipped ? '(skipped)' : x.ranMs !== null ? ` ${Math.round(x.ranMs)}ms` : ''}`)
  const f = mo.fades.map((x) => `fade ${x.name} ${x.durationMs}ms`)
  return t.length || f.length ? `  motion ${[...t, ...f].join(', ')}` : '  motion none'
}

export function createDriver({ win, backend, outDir, log, opts }) {
  const wc = win.webContents
  const steps = []
  const shots = []
  const ask = (js) => wc.executeJavaScript(js, true)
  // Every question to the page has a limit (lib/limit.mjs). Past it the run stops there, saying
  // which step was under way and which of three things was true: the renderer stuck, the window
  // not painted, or the page waiting for something of its own.
  let doing = 'before the first step'
  const PAGE_LIMIT_MS = opts.pageLimitMs ?? 30000
  const page = async (js, { limitMs = PAGE_LIMIT_MS } = {}) => {
    try {
      return await withLimit(ask(js), limitMs, () => `step "${doing}": the page did not answer in ${limitMs} ms (${String(js).slice(0, 90)})`)
    } catch (e) {
      if (!e || !e.limit) throw e
      const said = `${e.message}: ${QUIET_WORDS[await whyQuiet(ask)]}`
      log(`  ! ${said}`)
      throw new Error(said)
    }
  }
  const J = (v) => JSON.stringify(v)
  const CLICK_HOLD_MS = opts.clickHoldMs ?? 40

  async function locate(spec, { timeout = 3000 } = {}) {
    const s = typeof spec === 'string' ? { selector: spec } : spec
    const began = Date.now()
    for (;;) {
      const loc = await page(`__jtH.locate(${J(s)})`)
      if (loc.noFrameMs) log(`  ! step "${doing}": no animation frame in ${loc.noFrameMs} ms while finding ${J(s)}; its place was read as it stood`)
      if (loc.found && loc.connected !== false) return loc
      if (Date.now() - began > timeout) throw new Error(`not found: ${J(s)} (matches: ${loc.count})`)
      await sleep(60)
    }
  }

  const mouse = (type, x, y, extra = {}) => wc.sendInputEvent({ type, x, y, button: 'left', ...extra })

  async function move(x, y) { mouse('mouseMove', x, y, { button: undefined }); await sleep(20) }

  /** Click an element: by selector, or { selector?, text?, exact?, index?, within?, dx?, dy? }. */
  async function click(spec, o = {}) {
    let loc = await locate(spec, o)
    // A hand never clicks something the instant it scrolls into view: it sees it first.
    // Without this pause the rig clicked 25 ms after its own scroll, inside the Artists
    // grid's 150 ms "no clicks while scrolling" window (artists-grid.css .is-scrolling),
    // and the click fell through: every first-visit artist click failed in the
    // 2026-12-02 baseline. 250 ms is a fast human reaction time.
    if (loc.scrolled) { await sleep(o.reactMs ?? 250); loc = await locate({ ...(typeof spec === 'string' ? { selector: spec } : spec), scroll: false }, o) }
    if (!loc.hit && !o.force) log(`  ! click target is covered: ${J(spec)} → top element ${loc.topTag}`)
    await move(loc.x, loc.y)
    const n = o.count ?? 1
    for (let i = 1; i <= n; i++) {
      mouse('mouseDown', loc.x, loc.y, { clickCount: i, modifiers: o.modifiers })
      await sleep(o.holdMs ?? CLICK_HOLD_MS)
      mouse('mouseUp', loc.x, loc.y, { clickCount: i, modifiers: o.modifiers })
      if (i < n) await sleep(40)
    }
    return loc
  }
  /** A click at a point, nothing located or scrolled first (a hand that clicks where it sees something). */
  async function clickAt(x, y, o = {}) {
    await move(x, y)
    mouse('mouseDown', x, y, { clickCount: 1, modifiers: o.modifiers })
    await sleep(o.holdMs ?? CLICK_HOLD_MS)
    mouse('mouseUp', x, y, { clickCount: 1, modifiers: o.modifiers })
  }
  const clickText = (text, o = {}) => click({ text, selector: o.selector, within: o.within, exact: o.exact, index: o.index }, o)
  const doubleClick = (spec, o = {}) => click(spec, { ...o, count: 2 })

  /** One key. keyCode is Electron's accelerator name: 'Down', 'Up', 'Enter', 'Escape', 'Backspace', '[', 'a' … */
  async function key(keyCode, modifiers = []) {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    if (keyCode.length === 1 && !modifiers.some((m) => m === 'meta' || m === 'control' || m === 'alt')) wc.sendInputEvent({ type: 'char', keyCode, modifiers })
    await sleep(8)
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  /** Type text into whatever has focus, one key at a time. */
  async function type(text, { gapMs = 30 } = {}) {
    for (const ch of text) { await key(ch); await sleep(gapMs) }
  }
  /** Wheel over a point (or an element): `ticks` events of `deltaY` px each, one per frame. */
  // precise: a trackpad's pixel deltas (Chromium scrolls by them at once, no wheel-tick animation)
  async function wheel(spec, { deltaY = -120, ticks = 1, gapMs = 16, precise = false } = {}) {
    const loc = typeof spec === 'object' && 'x' in spec ? spec : await locate(spec)
    for (let i = 0; i < ticks; i++) {
      wc.sendInputEvent({ type: 'mouseWheel', x: loc.x, y: loc.y, deltaX: 0, deltaY, canScroll: true, ...(precise ? { hasPreciseScrollingDeltas: true } : {}) })
      await sleep(gapMs)
    }
  }
  /** Set scrollTop of the first element matching selector (ratio 0..1 of its range, or px). */
  const scrollTo = (selector, { ratio, top } = {}) => page(`(() => { const el = document.querySelector(${J(selector)}); if (!el) return null; const max = el.scrollHeight - el.clientHeight; el.scrollTop = ${top !== undefined ? Number(top) : `max * ${Number(ratio ?? 0)}`}; return { top: Math.round(el.scrollTop), max } })()`)

  /** Push one of main's events to the page, e.g. emit('onMenuAction', 'back'). */
  const emit = (name, ...payload) => wc.send('harness:event:' + name, ...payload)

  async function waitFor(js, { timeout = 5000, interval = 50, what } = {}) {
    const began = Date.now()
    for (;;) {
      const v = await page(`(() => { try { return (${js}) } catch (e) { return null } })()`)
      if (v) return v
      if (Date.now() - began > timeout) throw new Error(`timed out waiting for ${what ?? js}`)
      await sleep(interval)
    }
  }
  const settle = (quietMs = 300, capMs = 8000, t0) => page(`__jtH.settle(${quietMs}, ${capMs}, ${t0 === undefined ? 'undefined' : t0})`, { limitMs: capMs + 10000 })

  /**
   * Click into a field and give it focus as a focused window would. The rig's window is never
   * focused (so it can't take Jake's keyboard), and in an unfocused window Chromium moves
   * document.activeElement but sends no focus event: a field that opens something on focus (the
   * search box's results panel) never would. This sends the focus / focusin a hand would cause.
   */
  async function focus(spec, o = {}) {
    const loc = await click(spec, o)
    await page(`(() => { const el = document.activeElement; if (!el || document.hasFocus()) return; el.dispatchEvent(new FocusEvent('focus')); el.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) })()`)
    return loc
  }

  /** Samples the renderer process's working set every 25 ms: { startMB, peakMB, endMB, peakExtraMB }. */
  function rendererMemory() {
    const pid = wc.getOSProcessId()
    const read = () => { const m = app.getAppMetrics().find((x) => x.pid === pid); return m ? m.memory.workingSetSize / 1024 : null }
    const start = read()
    let peak = start ?? 0
    const timer = setInterval(() => { const v = read(); if (v !== null && v > peak) peak = v }, 25)
    return {
      stop() {
        clearInterval(timer)
        const end = read()
        const r = (x) => (x === null ? null : Math.round(x * 10) / 10)
        return { startMB: r(start), peakMB: r(peak), endMB: r(end), peakExtraMB: start === null ? null : r(peak - start) }
      },
    }
  }

  /**
   * A filmstrip: screenshots (720 px wide) every `everyMs` for `forMs` while `action` runs, into
   * <results>/film/<name>/NNN-<ms>ms.png, for looking at an animation frame by frame. Capturing
   * costs the page time: never film a step whose timing is being measured.
   */
  async function film(name, action, { everyMs = 40, forMs = 1500 } = {}) {
    const dir = join(outDir, 'film', name)
    mkdirSync(dir, { recursive: true })
    const t0 = Date.now()
    let i = 0
    const frames = []
    const loop = (async () => {
      while (Date.now() - t0 < forMs) {
        const at = Date.now() - t0
        const img = (await wc.capturePage()).resize({ width: 720, quality: 'good' })
        const file = join(dir, `${String(i++).padStart(3, '0')}-${String(at).padStart(4, '0')}ms.png`)
        writeFileSync(file, img.toPNG())
        frames.push(file)
        await sleep(everyMs)
      }
    })()
    const result = await action()
    await loop
    return { result, frames }
  }

  /**
   * Quit and reopen the app, as Jake would: the renderer reloads from scratch and boots on what
   * the (fake) main process kept — the ui-state it saved, the library — and this waits until it
   * has painted and gone quiet again.
   */
  async function relaunch({ timeout = 90_000 } = {}) {
    const painted = () => backend.usage.filter((e) => e.name === 'launch.library-painted').length
    const before = painted()
    wc.reload()
    const deadline = Date.now() + timeout
    while (painted() <= before) {
      if (Date.now() > deadline) throw new Error('relaunch: the app never painted again')
      await sleep(100)
    }
    return settle(500, 30_000)
  }

  async function screenshot(name, { full = false } = {}) {
    let img = await wc.capturePage()
    if (!full) { const s = img.getSize(); if (s.width > 1440) img = img.resize({ width: 1440, quality: 'best' }) }
    const file = join(outDir, `${name}.png`)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(file, img.toPNG())
    shots.push(file)
    return file
  }

  /**
   * One measured step. `action` does the thing; the step ends when the page is
   * quiet (no DOM change, image load or long task for quietMs) and, for a
   * navigation, when the app's own dx.nav row for it has arrived.
   *   opts.nav        expect a dx.nav row (default true); false for in-page actions
   *   opts.quietMs    default 300    opts.capMs default 8000
   *   opts.shot       take a screenshot at the end, named after the step
   */
  async function step(name, action, o = {}) {
    const quietMs = o.quietMs ?? 300
    const capMs = o.capMs ?? 8000
    doing = name
    if (o.preSettle !== false) await settle(250, 4000)       // start from a quiet page (preSettle: false = act now, mid-whatever)
    const pre = await page(`(() => { const H = __jtH; return { t0: H.mark(), mutations0: H.mutations, images0: H.images } })()`)
    const dx0 = backend.dx.length
    const calls0 = backend.callLog.length
    const saves0 = { ui: backend.saves.ui.length, library: backend.saves.library.length }
    const wall0 = Date.now()
    // The renderer process's memory (all its threads, its Web Workers too) while the step runs.
    const mem = rendererMemory()
    let actionError = null
    let actionResult
    try { actionResult = await action() } catch (e) { actionError = String(e && e.message || e) }
    const s = await settle(quietMs, capMs, pre.t0)
    const memory = mem.stop()
    let nav = backend.navRows(dx0)
    if (o.nav !== false && !actionError) {
      // The app's row is emitted once ITS settle fires (300 ms quiet, polled every 100 ms, capped at 8 s).
      const until = Date.now() + (o.navWaitMs ?? 2500)
      while (!nav.length && Date.now() < until) { await sleep(50); nav = backend.navRows(dx0) }
    }
    const m = await page(`__jtH.since(${pre.t0}, ${J({ mutations0: pre.mutations0, images0: pre.images0, commitList: !!o.commitList, topComponents: o.topComponents })})`)
    const ipc = {}
    for (const c of backend.callLog.slice(calls0)) ipc[c.name] = (ipc[c.name] ?? 0) + 1
    if (!actionError && o.expect) {
      const to = nav[0] && String(nav[0].to)
      if (!to || !(o.expect instanceof RegExp ? o.expect.test(to) : to.replace(/^kept:/, '').startsWith(o.expect))) actionError = `expected a navigation to ${o.expect}, got ${to ?? 'none'}`
    }
    const rec = {
      step: name, ok: !actionError, error: actionError || undefined, wallMs: Date.now() - wall0,
      settle: s, nav: nav.length ? nav : undefined,
      content: m.content, inputs: m.inputs,
      long: m.long, loaf: m.loaf, frames: m.frames, react: m.react, dom: m.dom, events: m.events, shift: m.shift, heapMB: m.heapMB,
      motion: m.motion,
      rendererMemoryMB: memory,
      ipc, saves: { ui: backend.saves.ui.length - saves0.ui, library: backend.saves.library.length - saves0.library },
      result: actionResult === undefined || typeof actionResult === 'object' && actionResult && 'x' in actionResult ? undefined : actionResult,
      note: o.note,
    }
    if (o.shot) rec.shot = await screenshot(typeof o.shot === 'string' ? o.shot : name.replace(/[^a-z0-9]+/gi, '-').toLowerCase())
    steps.push(rec)
    const n0 = nav[0]
    log(`  ${actionError ? '✗' : '·'} ${name.padEnd(34)} ${n0 ? `nav ${String(n0.from).slice(0, 18)}→${String(n0.to).slice(0, 22)} commit ${n0.t.commit} paint ${n0.t.paint} settled ${n0.t.settled} remount ${n0.remount}` : `settled ${s.settledAt}${s.capped ? ' (capped)' : ''}`}  | long ${m.long.n}/${m.long.totalMs}ms max ${m.long.maxMs}  loaf ${m.loaf.n}/${m.loaf.totalMs}ms  gap ${m.frames.worstGapMs}  commits ${m.react.commits}${m.react.profiling ? ` render ${m.react.renderMs}ms` : ''}${motionText(m.motion)}${actionError ? `  ERROR ${actionError}` : ''}`)
    return rec
  }

  /**
   * A Chrome performance trace of `action` and the `forMs` after it (Project Fluidity Step 4b):
   * every task on the renderer's main thread split into script, style, layout, pre-paint, paint,
   * layerize, intersection observers, GC…, plus image decodes on the raster threads and a V8 CPU
   * profile (the build is unminified, so functions keep their names). Marks rig-trace-start /
   * rig-trace-end bound the window. Summarise with `node tools/renderer-rig/trace-summary.mjs`.
   */
  const TRACE_CATEGORIES = [
    'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
    'blink.user_timing', 'v8.execute', 'disabled-by-default-v8.cpu_profiler', 'blink', 'cc', 'toplevel', 'v8', 'loading',
  ]
  async function trace(name, action, { forMs = 1500, categories = TRACE_CATEGORIES } = {}) {
    await contentTracing.startRecording({ included_categories: categories, excluded_categories: ['*'] })
    await sleep(100)
    await page(`performance.mark('rig-trace-start')`)
    let result
    try {
      result = await action()
      await sleep(forMs)
    } finally {
      await page(`performance.mark('rig-trace-end')`)
      await sleep(100)
    }
    mkdirSync(outDir, { recursive: true })
    const file = await contentTracing.stopRecording(join(outDir, `trace-${name}.json`))
    return { result, file }
  }

  /** The page's JS heap after a full garbage collection (DevTools protocol): what is really held,
   *  not what the collector has not got to yet (usedJSHeapSize swings with GC timing). */
  async function gcHeapMB() {
    const d = wc.debugger
    if (!d.isAttached()) d.attach('1.3')
    await d.sendCommand('HeapProfiler.collectGarbage')
    const u = await d.sendCommand('Runtime.getHeapUsage')
    return Math.round((u.usedSize / 1048576) * 10) / 10
  }

  return {
    trace, gcHeapMB,
    page, eval: page, locate, click, clickAt, clickText, doubleClick, move, key, type, wheel, scrollTo, emit, waitFor, settle, sleep, screenshot, step, relaunch, focus, film,
    backend, steps, shots, log, opts,
    describe: () => page('__jtH.describe()'),
    /** Ask the page for facts about elements: count, first text, rect. */
    facts: (selector) => page(`(() => { const els = document.querySelectorAll(${J(selector)}); const e = els[0]; const r = e && e.getBoundingClientRect(); return { count: els.length, text: e ? (e.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120) : null, rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null } })()`),
    note: (key, value) => { steps.push({ note: key, value }) },
  }
}
