// page-agent.js — the harness's eyes inside the page. A classic script, loaded by
// a <script> tag the harness adds to ITS COPY of the built index.html, before the
// app's module bundle runs. It observes; it never changes what the app does.
//
//   window.__jtH.mark()              → a time (performance.now) to measure from
//   window.__jtH.since(t0)           → everything seen since t0 (see below)
//   window.__jtH.settle(q, cap, t0)  → resolves when the DOM has been quiet for q ms
//   window.__jtH.locate(spec)        → where an element is (for real mouse events)
//
// React: a minimal __REACT_DEVTOOLS_GLOBAL_HOOK__ counts commits in any build.
// With the profiling build of react-dom (dist-prof) it also receives React's own
// scheduling-profiler marks: render / commit / layout-effect / passive-effect
// time per commit, and self time per component.
(() => {
  'use strict'
  if (window.__jtH) return
  const now = () => performance.now()
  const H = (window.__jtH = { v: 2, t0: now() })

  // ── long tasks, interactions, layout shifts ──
  const long = (H.long = [])
  const events = (H.events = [])
  const shifts = (H.shifts = [])
  const watch = (type, each, extra) => {
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) each(e) }).observe({ type, buffered: true, ...(extra || {}) }) } catch { /* not supported */ }
  }
  watch('longtask', (e) => long.push({ s: e.startTime, d: e.duration }))
  watch('event', (e) => events.push({ n: e.name, s: e.startTime, ps: e.processingStart, pe: e.processingEnd, d: e.duration, id: e.interactionId || 0 }), { durationThreshold: 16 })
  watch('layout-shift', (e) => shifts.push({ s: e.startTime, v: e.value, input: !!e.hadRecentInput }))
  // Long animation frames (Chrome 123+): a frame that took over 50 ms from its first task to its paint,
  // with the time split into script, style+layout and the rest, and the scripts that ran in it.
  const loaf = (H.loaf = [])
  watch('long-animation-frame', (e) => loaf.push({
    s: e.startTime, d: e.duration, b: e.blockingDuration, rs: e.renderStart, sl: e.styleAndLayoutStart,
    scripts: (e.scripts || []).map((x) => ({ inv: String(x.invoker || '').slice(0, 60), type: x.invokerType, d: x.duration, fsl: x.forcedStyleAndLayoutDuration, fn: x.sourceFunctionName || '', at: (String(x.sourceURL || '').split('/').pop() || '') + ':' + (x.sourceCharPosition ?? '') })),
  }))

  // ── motion: every View Transition the app starts — the page fade (pageFade.ts) and the
  // jewel-case disc handoff (discHandoff.ts) — with the <html> classes that say which and which
  // way (jt-page-vt, jt-disc-vt / --back), and every animation it ran: the
  // pseudo-element, duration, delay, curve, and the first and last keyframe (where it went from
  // and to). Plus CSS animations that start on a page box (the 140 ms page fade). Wrapping
  // startViewTransition returns the app's own transition untouched.
  const motion = (H.motion = [])
  const fades = (H.fades = [])
  const kf = (k) => (k ? { transform: k.transform, opacity: k.opacity, width: k.width, height: k.height, easing: k.easing } : null)
  if (typeof document.startViewTransition === 'function') {
    const start = document.startViewTransition.bind(document)
    document.startViewTransition = function (cb) {
      const root = document.documentElement
      const rec = { s: now(), classes: Array.from(root.classList).filter((c) => /^jt-(page|disc)-vt/.test(c)), morph: root.style.getPropertyValue('--jt-disc-morph') || null, anims: [], ready: null, finished: null, skipped: false }
      motion.push(rec)
      const vt = start(cb)
      vt.ready.then(() => {
        rec.ready = now()
        for (const a of document.getAnimations()) {
          const ef = a.effect
          const pe = ef && ef.pseudoElement
          if (!pe || !pe.startsWith('::view-transition')) continue
          const t = ef.getComputedTiming()
          const ks = ef.getKeyframes()
          rec.anims.push({ pseudo: pe, name: a.animationName || null, durationMs: t.duration, delayMs: t.delay, easing: ef.getTiming().easing, first: kf(ks[0]), last: kf(ks[ks.length - 1]) })
        }
      }, () => { rec.skipped = true })
      vt.finished.then(() => { rec.finished = now() }, () => { rec.finished = now() })
      return vt
    }
  }
  // Every animation the page runs (CSS animations and transitions, Web Animations: the jewel
  // case's lid, tray and disc), sampled each frame while switched on (H.watchAnimations(true)):
  // which element, how long, which curve, from where to where. Off by default: a getAnimations()
  // per frame is not free, and timing runs must not pay for it.
  const seenAnims = new WeakSet()
  const allAnims = (H.allAnims = [])
  let watchingAnims = false
  const describeEl = (el) => el ? (el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')) : null
  const kfAll = (k) => {
    if (!k) return null
    const o = {}
    for (const [p, v] of Object.entries(k)) if (p !== 'offset' && p !== 'computedOffset' && p !== 'composite' && v !== null && v !== '') o[p] = String(v).slice(0, 80)
    return o
  }
  const sampleAnims = () => {
    if (!watchingAnims) return
    for (const a of document.getAnimations()) {
      if (seenAnims.has(a)) continue
      seenAnims.add(a)
      const ef = a.effect
      if (!ef || (ef.pseudoElement && ef.pseudoElement.startsWith('::view-transition'))) continue   // in H.motion already
      const t = ef.getComputedTiming()
      const ks = ef.getKeyframes()
      allAnims.push({ s: now(), type: a.constructor.name, name: a.animationName || a.transitionProperty || a.id || null, target: describeEl(ef.target), pseudo: ef.pseudoElement || null, durationMs: t.duration, delayMs: t.delay, iterations: t.iterations, easing: ef.getTiming().easing, first: kfAll(ks[0]), last: kfAll(ks[ks.length - 1]) })
    }
    requestAnimationFrame(sampleAnims)
  }
  H.watchAnimations = (on) => { const was = watchingAnims; watchingAnims = !!on; if (watchingAnims && !was) requestAnimationFrame(sampleAnims); return watchingAnims }

  document.addEventListener('animationstart', (e) => {
    const el = e.target
    if (!(el instanceof Element) || !el.classList.contains('main-content-view')) return
    const cs = getComputedStyle(el)
    fades.push({ s: now(), name: e.animationName, durationMs: parseFloat(cs.animationDuration) * 1000, easing: cs.animationTimingFunction, nav: el.getAttribute('data-nav'), slide: el.hasAttribute('data-slide') })
  }, true)

  // ── frames: every requestAnimationFrame timestamp ──
  const frames = (H.frames = [])
  const tick = (ts) => { frames.push(ts); requestAnimationFrame(tick) }
  requestAnimationFrame(tick)

  // ── DOM activity (for "settled") ──
  H.lastMutation = now()
  H.mutations = 0
  H.lastImage = 0
  H.images = 0
  const startObserving = () => {
    new MutationObserver((recs) => { H.lastMutation = now(); H.mutations += recs.length })
      .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    const img = (e) => { if (e.target && e.target.tagName === 'IMG') { H.lastImage = now(); H.images++ } }
    document.addEventListener('load', img, true)
    document.addEventListener('error', img, true)
  }
  startObserving()
  // When the page area itself changed (the first change after an input ≈ the new page's commit),
  // and when each pointer / key press arrived (the event's own timestamp).
  const contentMuts = (H.contentMuts = [])
  let contentObserved = null
  const watchContent = () => {
    const el = document.querySelector('.content-area')
    if (el && el !== contentObserved) {
      contentObserved = el
      new MutationObserver(() => { if (contentMuts.length < 20000) contentMuts.push(now()) }).observe(el, { subtree: true, childList: true, attributes: true, characterData: true })
    }
  }
  setInterval(watchContent, 250)
  const inputs = (H.inputs = [])
  const noteInput = (e) => { if (inputs.length < 20000) inputs.push({ type: e.type, t: e.timeStamp, key: e.type === 'keydown' ? e.key : undefined }) }
  window.addEventListener('pointerdown', noteInput, { capture: true, passive: true })
  window.addEventListener('keydown', noteInput, { capture: true, passive: true })

  // ── React ──
  const commits = (H.commits = [])
  let rendererCount = 0
  let cur = null            // the render being measured (profiling build)
  let sliceStart = 0
  let compStart = 0
  let compName = ''
  let lastCommit = null
  const nameOf = (f) => {
    const t = f && f.type
    if (!t) return 'tag' + (f ? f.tag : '?')
    if (typeof t === 'function') return t.displayName || t.name || 'anonymous'
    if (typeof t === 'object') { const r = t.render || t.type; return t.displayName || (r && (r.displayName || r.name)) || 'object' }
    return String(t)
  }
  const openRender = () => (cur ??= { renderMs: 0, slices: 0, comps: new Map(), compN: 0 })
  const profilingHooks = {
    markRenderScheduled() {}, markStateUpdateScheduled() {}, markForceUpdateScheduled() {},
    markRenderStarted() { openRender().slices++; sliceStart = now() },
    markRenderYielded() { if (cur && sliceStart) { cur.renderMs += now() - sliceStart; sliceStart = 0 } },
    markRenderStopped() { if (cur && sliceStart) { cur.renderMs += now() - sliceStart; sliceStart = 0 } },
    markComponentRenderStarted(fiber) { compName = nameOf(fiber); compStart = now() },
    markComponentRenderStopped() {
      if (!compStart) return
      const d = now() - compStart
      compStart = 0
      const c = openRender()
      c.compN++
      const e = c.comps.get(compName)
      if (e) { e[0]++; e[1] += d } else c.comps.set(compName, [1, d])
    },
    markComponentErrored() {}, markComponentSuspended() {},
    markComponentLayoutEffectMountStarted() {}, markComponentLayoutEffectMountStopped() {},
    markComponentLayoutEffectUnmountStarted() {}, markComponentLayoutEffectUnmountStopped() {},
    markComponentPassiveEffectMountStarted() {}, markComponentPassiveEffectMountStopped() {},
    markComponentPassiveEffectUnmountStarted() {}, markComponentPassiveEffectUnmountStopped() {},
    markCommitStarted() {
      const c = openRender()
      cur = null
      lastCommit = { t: now(), renderMs: c.renderMs, slices: c.slices, commitMs: 0, layoutMs: 0, passiveMs: 0, compN: c.compN, comps: c.comps, _ls: 0, _ps: 0 }
    },
    markLayoutEffectsStarted() { if (lastCommit) lastCommit._ls = now() },
    markLayoutEffectsStopped() { if (lastCommit && lastCommit._ls) { lastCommit.layoutMs += now() - lastCommit._ls; lastCommit._ls = 0 } },
    markCommitStopped() {
      if (!lastCommit) return
      lastCommit.commitMs = now() - lastCommit.t
      commits.push(lastCommit)
    },
    markPassiveEffectsStarted() { if (lastCommit) lastCommit._ps = now() },
    markPassiveEffectsStopped() { if (lastCommit && lastCommit._ps) { lastCommit.passiveMs += now() - lastCommit._ps; lastCommit._ps = 0 } },
  }
  let profiling = false
  const hook = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    checkDCE() {},
    inject(internals) {
      const id = ++rendererCount
      hook.renderers.set(id, internals)
      H.react = { version: internals.version, bundleType: internals.bundleType, profiling: false }
      if (typeof internals.injectProfilingHooks === 'function') {
        try { internals.injectProfilingHooks(profilingHooks); profiling = true; H.react.profiling = true } catch { /* count only */ }
      }
      return id
    },
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onCommitFiberRoot(_id, root) {
      // Standard build: just the time of each commit. Profiling build: the marks above made the record.
      if (!profiling) commits.push({ t: now(), renderMs: null, commitMs: null, layoutMs: null, passiveMs: null, compN: null, comps: null })
      else if (lastCommit && root && root.current && typeof root.current.actualDuration === 'number') lastCommit.actualMs = root.current.actualDuration
    },
    onPostCommitFiberRoot() {},
    setStrictMode() {},
    getInternalModuleRanges() { return [] },
    registerInternalModuleStart() {},
    registerInternalModuleStop() {},
  }
  if (!window.__JT_NO_REACT_HOOK__) {
    try { Object.defineProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', { value: hook, configurable: true, writable: true }) } catch { /* someone else owns it */ }
  }

  // ── reading it back ──
  const r1 = (n) => Math.round(n * 10) / 10
  H.mark = () => now()
  H.since = (t0, opts) => {
    const o = opts || {}
    const t1 = now()
    // long tasks that overlap [t0, t1]
    const lt = long.filter((e) => e.s + e.d > t0 && e.s < t1)
    // frames
    let i = frames.length - 1
    while (i > 0 && frames[i - 1] >= t0) i--
    const fs = frames.slice(Math.max(0, i - 1))           // one before t0, so the first gap is whole
    const gaps = []
    for (let k = 1; k < fs.length; k++) gaps.push(fs[k] - fs[k - 1])
    const sorted = gaps.slice().sort((a, b) => a - b)
    const vsync = H.vsync || (sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0)
    const worst = sorted.length ? sorted[sorted.length - 1] : 0
    const cs = commits.filter((c) => c.t >= t0)
    const comps = new Map()
    let renderMs = 0, commitMs = 0, layoutMs = 0, passiveMs = 0, compN = 0, maxRender = 0, maxCommitTotal = 0
    for (const c of cs) {
      if (c.renderMs === null) continue
      renderMs += c.renderMs; commitMs += c.commitMs; layoutMs += c.layoutMs; passiveMs += c.passiveMs; compN += c.compN
      maxRender = Math.max(maxRender, c.renderMs)
      maxCommitTotal = Math.max(maxCommitTotal, c.renderMs + c.commitMs + c.passiveMs)
      for (const [name, [n, ms]] of c.comps) { const e = comps.get(name); if (e) { e[0] += n; e[1] += ms } else comps.set(name, [n, ms]) }
    }
    const top = [...comps.entries()].sort((a, b) => b[1][1] - a[1][1]).slice(0, o.topComponents || 15).map(([name, [n, ms]]) => ({ name, n, ms: r1(ms) }))
    const ev = events.filter((e) => e.s >= t0)
    const lf = loaf.filter((e) => e.s + e.d > t0 && e.s < t1)
    const lfTop = lf.slice().sort((a, b) => b.d - a.d).slice(0, o.loafList ?? 6).map((e) => ({
      at: r1(e.s - t0), ms: r1(e.d), blockingMs: r1(e.b),
      scriptMs: r1(e.scripts.reduce((a, x) => a + x.d, 0)),
      styleLayoutMs: e.sl ? r1(e.s + e.d - e.sl) : 0,
      forcedLayoutMs: r1(e.scripts.reduce((a, x) => a + (x.fsl || 0), 0)),
      scripts: e.scripts.slice().sort((a, b) => b.d - a.d).slice(0, 4).map((x) => ({ invoker: x.inv, type: x.type, ms: r1(x.d), fn: x.fn, at: x.at })),
    }))
    const sh = shifts.filter((e) => e.s >= t0 && !e.input)
    const cm = contentMuts.filter((t) => t >= t0)
    const ins = inputs.filter((e) => e.t >= t0 - 5)
    const mem = performance.memory
    return {
      ms: r1(t1 - t0),
      long: { n: lt.length, over50: lt.filter((e) => e.d > 50).length, over200: lt.filter((e) => e.d > 200).length, totalMs: r1(lt.reduce((a, e) => a + e.d, 0)), maxMs: r1(lt.reduce((a, e) => Math.max(a, e.d), 0)), list: lt.slice(0, 30).map((e) => ({ at: r1(e.s - t0), ms: r1(e.d) })) },
      frames: {
        n: gaps.length, vsyncMs: r1(vsync), worstGapMs: r1(worst),
        dropped: gaps.reduce((a, g) => a + (vsync && g > vsync * 1.5 ? Math.round(g / vsync) - 1 : 0), 0),
        over50: gaps.filter((g) => g > 50).length, over100: gaps.filter((g) => g > 100).length,
        worstAt: gaps.length ? r1(fs[gaps.indexOf(worst)] - t0) : null,
      },
      dom: { mutations: H.mutations - (o.mutations0 || 0), lastMutationAt: r1(H.lastMutation - t0), images: H.images - (o.images0 || 0), nodes: document.getElementsByTagName('*').length },
      react: {
        profiling, commits: cs.length,
        renderMs: profiling ? r1(renderMs) : null, commitMs: profiling ? r1(commitMs) : null, layoutEffectMs: profiling ? r1(layoutMs) : null, passiveEffectMs: profiling ? r1(passiveMs) : null,
        maxRenderMs: profiling ? r1(maxRender) : null, maxCommitTotalMs: profiling ? r1(maxCommitTotal) : null, componentRenders: profiling ? compN : null, top: profiling ? top : null,
        list: o.commitList ? cs.slice(0, 60).map((c) => ({ at: r1(c.t - t0), renderMs: c.renderMs === null ? null : r1(c.renderMs), commitMs: c.commitMs === null ? null : r1(c.commitMs), passiveMs: c.passiveMs === null ? null : r1(c.passiveMs), compN: c.compN })) : undefined,
      },
      content: { firstChangeAt: cm.length ? r1(cm[0] - t0) : null, lastChangeAt: cm.length ? r1(cm[cm.length - 1] - t0) : null, batches: cm.length },
      inputs: ins.slice(0, 60).map((e) => ({ type: e.type, key: e.key, at: r1(e.t - t0) })),
      loaf: { n: lf.length, over200: lf.filter((e) => e.d > 200).length, totalMs: r1(lf.reduce((a, e) => a + e.d, 0)), maxMs: r1(lf.reduce((a, e) => Math.max(a, e.d), 0)), blockingMs: r1(lf.reduce((a, e) => a + e.b, 0)), top: lfTop },
      events: ev.slice(0, 40).map((e) => ({ name: e.n, at: r1(e.s - t0), inputDelayMs: r1(e.ps - e.s), handlerMs: r1(e.pe - e.ps), toPaintMs: r1(e.d), interaction: e.id })),
      shift: { n: sh.length, score: Math.round(sh.reduce((a, e) => a + e.v, 0) * 10000) / 10000 },
      motion: {
        transitions: motion.filter((m) => m.s >= t0).map((m) => ({
          at: r1(m.s - t0),
          kind: m.classes.includes('jt-page-vt') ? 'page-fade'
            : m.classes.includes('jt-disc-vt--back') ? 'disc-close' : m.classes.includes('jt-disc-vt') ? 'disc-open' : 'other',
          classes: m.classes, morph: m.morph, skipped: m.skipped,
          ranMs: m.finished && m.ready ? r1(m.finished - m.ready) : null,
          anims: m.anims,
        })),
        fades: fades.filter((f) => f.s >= t0).map((f) => ({ at: r1(f.s - t0), name: f.name, durationMs: f.durationMs, easing: f.easing, nav: f.nav, slide: f.slide })),
        animations: watchingAnims ? allAnims.filter((x) => x.s >= t0).map((x) => ({ ...x, s: undefined, at: r1(x.s - t0) })) : undefined,
      },
      heapMB: mem ? r1(mem.usedJSHeapSize / 1048576) : null,
      counters: { mutations: H.mutations, images: H.images },
    }
  }
  // Quiet = no DOM mutation, no image load, no long task for `quiet` ms. At most `cap` ms after t0.
  H.settle = (quiet, cap, t0) => new Promise((resolve) => {
    const began = t0 ?? now()
    const lastLong = () => (long.length ? long[long.length - 1].s + long[long.length - 1].d : 0)
    const check = () => {
      const t = now()
      const last = Math.max(H.lastMutation, H.lastImage, lastLong(), began)
      if (t - last >= quiet) return resolve({ settledAt: Math.round(last - began), waited: Math.round(t - began), capped: false })
      if (t - began >= cap) return resolve({ settledAt: Math.round(last - began), waited: Math.round(t - began), capped: true })
      setTimeout(check, Math.min(50, Math.max(5, quiet - (t - last))))
    }
    setTimeout(check, 20)
  })
  // The refresh interval, measured once over 60 quiet frames.
  H.measureVsync = () => new Promise((resolve) => {
    const ts = []
    const f = (t) => { ts.push(t); if (ts.length < 61) requestAnimationFrame(f); else { const g = ts.slice(1).map((x, k) => x - ts[k]).sort((a, b) => a - b); H.vsync = g[g.length >> 1]; resolve(H.vsync) } }
    requestAnimationFrame(f)
  })

  // ── finding things to click ──
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    const cs = getComputedStyle(el)
    return cs.visibility !== 'hidden' && cs.display !== 'none'
  }
  const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim()
  H.find = (spec) => {
    const root = spec.within ? document.querySelector(spec.within) : document
    if (!root) return []
    let els = Array.from(root.querySelectorAll(spec.selector || '*'))
    if (spec.text !== undefined) {
      const want = String(spec.text)
      const match = (el) => { const t = textOf(el); return spec.exact === false ? t.toLowerCase().includes(want.toLowerCase()) : t === want }
      els = els.filter(match)
      // the innermost matches: drop any element that contains another match
      const set = new Set(els)
      els = els.filter((el) => { for (const c of el.querySelectorAll('*')) if (set.has(c)) return false; return true })
    }
    if (spec.visible !== false) els = els.filter(visible)
    return els
  }
  // The next frame, or false when none comes: a window that is not being painted sends none, and
  // a wait with no limit here ended runs at the watchdog with no word on why (2026-12-24).
  const FRAME_LIMIT_MS = 2000
  const frame = () => new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), FRAME_LIMIT_MS)
    requestAnimationFrame(() => { clearTimeout(t); resolve(true) })
  })
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }
  const hitAt = (el, x, y) => { const top = document.elementFromPoint(x, y); return { top, hit: !!top && (top === el || el.contains(top) || top.contains(el)) } }
  // Where an element is, once it has stopped moving. Scrolls it to the middle of its scroller when it is
  // off screen or under something else (a sticky header, the back strip).
  H.locate = async (spec) => {
    const els = H.find(spec)
    const el = els[spec.index || 0]
    if (!el) return { found: false, count: els.length }
    const point = (r) => [r[0] + (spec.dx ?? r[2] / 2), r[1] + (spec.dy ?? r[3] / 2)]
    let r = rectOf(el)
    let [x, y] = point(r)
    let scrolled = false
    if (spec.scroll !== false && (r[1] < 0 || r[1] + r[3] > innerHeight || r[0] < 0 || r[0] + r[2] > innerWidth || !hitAt(el, x, y).hit)) {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      scrolled = true
    }
    // stable for three frames in a row (a smooth scroll, a layout still arriving)
    let same = 0
    let noFrameMs = 0
    for (let i = 0; i < 120 && same < 3; i++) {
      if (!(await frame())) { noFrameMs = FRAME_LIMIT_MS; break }
      const n = rectOf(el)
      same = n.every((v, k) => Math.abs(v - r[k]) < 0.5) ? same + 1 : 0
      r = n
    }
    ;[x, y] = point(r)
    const h = hitAt(el, x, y)
    return {
      found: true, count: els.length, scrolled, noFrameMs, connected: el.isConnected, x: Math.round(x), y: Math.round(y), w: Math.round(r[2]), h: Math.round(r[3]),
      tag: el.tagName.toLowerCase(), cls: typeof el.className === 'string' ? el.className.slice(0, 120) : '', text: textOf(el).slice(0, 80),
      hit: h.hit, topTag: h.top ? h.top.tagName.toLowerCase() + '.' + (typeof h.top.className === 'string' ? h.top.className.split(' ')[0] : '') : null,
    }
  }
  // A scroller's position every frame, from the first frame it exists (Project Fluidity P1-4).
  // Armed through sessionStorage so it survives a relaunch (wc.reload keeps the tab's session):
  //   sessionStorage.jtRigScrollTrace = JSON.stringify({ selector, forMs })
  // H.scrollTrace: [{ t (ms since load), top, h (scrollHeight), ch (clientHeight), reserve (the
  // restore's room under the content, useScrollPersistence.ts) }],
  // one row per frame in which something changed, plus the first.
  H.scrollTrace = []
  H.traceScroll = (selector, forMs = 8000) => {
    H.scrollTrace = []
    const until = now() + forMs
    let last = ''
    const tick = () => {
      const el = document.querySelector(selector)
      if (el) {
        const row = { t: Math.round(now()), top: Math.round(el.scrollTop), h: el.scrollHeight, ch: el.clientHeight, reserve: el.style.getPropertyValue('--jt-scroll-reserve') || '' }
        const sig = `${row.top}|${row.h}|${row.ch}|${row.reserve}`
        if (sig !== last) { H.scrollTrace.push(row); last = sig }
      }
      if (now() < until) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  try {
    const armed = sessionStorage.getItem('jtRigScrollTrace')
    if (armed) {
      sessionStorage.removeItem('jtRigScrollTrace')
      const o = JSON.parse(armed)
      H.traceScroll(o.selector, o.forMs)
    }
  } catch { /* no session storage: no trace */ }
  // Every user-input event the page saw (wheel, pointerdown, keydown), with the time.
  H.inputLog = []
  for (const type of ['wheel', 'pointerdown', 'keydown']) {
    addEventListener(type, (e) => { if (H.inputLog.length < 400) H.inputLog.push({ type, t: Math.round(now()), key: e.key || null }) }, { capture: true, passive: true })
  }
  // A cheap description of what is on screen (for run logs and assertions).
  H.describe = () => {
    const q = (s) => document.querySelectorAll(s).length
    const active = document.querySelector('.main-content-view:not(.main-content-view--parked)')
    return {
      title: document.title,
      activeView: active ? (active.getAttribute('data-view') || active.className) : null,
      views: q('.main-content-view'), parked: q('.main-content-view--parked'),
      rows: q('.song-row, .track-row, tr[data-track-id], [data-row-index]'),
      imgs: q('img'), nodes: q('*'),
      scrollers: Array.from(document.querySelectorAll('*')).filter((e) => e.scrollHeight > e.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)).slice(0, 6)
        .map((e) => ({ cls: (typeof e.className === 'string' ? e.className : '').slice(0, 60), top: Math.round(e.scrollTop), h: e.scrollHeight, ch: e.clientHeight })),
    }
  }
})()
