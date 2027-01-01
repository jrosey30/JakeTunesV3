/**
 * Stereo Width on the Mac (2027-01-01). The wiring is run, not read: a small stand-in for Web Audio
 * renders the real graph sample by sample. Only the side moves (left minus right), as on the phone.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildStereoWidth, clampWidth, widthRoomDb, WIDTH_DEFAULTS } from '../../renderer/audio/stereoWidth.ts'
import { eqRoomDb } from '../../renderer/audio/eqRoom.ts'
import { correlationOf } from '../../renderer/audio/adaptiveWidth.ts'

const SR = 48_000
const near = (a: number, b: number, by: number, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b}`)

// ── The stand-in ──────────────────────────────────────────────────────────────
class Param {
  target: number; tau = 0
  private now: number
  constructor(v: number) { this.now = v; this.target = v }
  get value() { return this.now }
  set value(v: number) { this.now = v; this.target = v; this.tau = 0 }
  setTargetAtTime(v: number, _t: number, tau: number) { this.target = v; this.tau = tau }
  cancelScheduledValues() { /* nothing is scheduled ahead here */ }
  step() { if (this.tau) this.now += (this.target - this.now) * (1 - Math.exp(-1 / (this.tau * SR))) }
}
type Wire = { from: Node; out: number; into: number }
class Node {
  wires: Wire[] = []
  channelCount = 2; channelCountMode = 'max'; channelInterpretation = 'speakers'
  private at = -1; private held: number[][] = [[0]]
  run: (input: number[][]) => number[][]
  inputs = 1
  constructor(ctx: Ctx, run: (this: Node, input: number[][]) => number[][]) { this.run = run; ctx.nodes.push(this) }
  connect(to: Node, out = 0, into = 0) { if (!to.wires.some(w => w.from === this && w.out === out && w.into === into)) to.wires.push({ from: this, out, into }); return to }
  disconnect(to: Node) {
    const before = to.wires.length
    to.wires = to.wires.filter(w => w.from !== this)
    if (to.wires.length === before) throw new Error('not connected')
  }
  pull(t: number): number[][] {
    if (this.at === t) return this.held
    this.at = t
    const input: number[][] = []
    for (let i = 0; i < this.inputs; i++) {
      const parts = this.wires.filter(w => w.into === i).map(w => w.from.pull(t)[w.out])
      const wide = Math.max(1, ...parts.map(p => p.length))
      const n = this.channelCountMode === 'explicit' ? this.channelCount : wide
      const sum = new Array<number>(n).fill(0)
      for (const p of parts) for (let c = 0; c < n; c++) sum[c] += p.length === 1 ? p[0] : n === 1 ? (p[0] + p[1]) / 2 : p[c]
      input.push(sum)
    }
    this.held = this.run(input)
    return this.held
  }
}
class Ctx {
  nodes: Node[] = []; made: string[] = []; sampleRate = SR; currentTime = 0; state = 'running'
  private make(name: string, run: (this: Node, input: number[][]) => number[][], extra: object = {}): Node {
    this.made.push(name); return Object.assign(new Node(this, run), extra)
  }
  createGain() { const gain = new Param(1); return this.make('gain', i => { gain.step(); return [i[0].map(x => x * gain.value)] }, { gain }) }
  createChannelSplitter() { return this.make('splitter', i => [[i[0][0]], [i[0][1] ?? 0]]) }
  createChannelMerger() { return this.make('merger', i => [[i[0][0], i[1][0]]], { inputs: 2, channelCount: 1, channelCountMode: 'explicit' }) }
  private filter(name: string, coef: () => [number, number, number, number, number], extra: object) {
    const past = [0, 1].map(() => [0, 0, 0, 0])
    return this.make(name, i => [i[0].map((x, c) => {
      const [b0, b1, b2, a1, a2] = coef(), h = past[c]
      const y = b0 * x + b1 * h[0] + b2 * h[1] - a1 * h[2] - a2 * h[3]
      h[1] = h[0]; h[0] = x; h[3] = h[2]; h[2] = y
      return y
    })], extra)
  }
  createIIRFilter(b: number[], a: number[]) { return this.filter('iir', () => [b[0] / a[0], (b[1] ?? 0) / a[0], 0, (a[1] ?? 0) / a[0], 0], {}) }
  createBiquadFilter() {
    const n = { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param(0) }
    const made = this.filter('biquad', () => {
      // Web Audio reads a low or high pass's Q in dB.
      const me = made as unknown as typeof n
      const w = 2 * Math.PI * me.frequency.value / SR, al = Math.sin(w) / (2 * 10 ** (me.Q.value / 20)), c = Math.cos(w), a0 = 1 + al
      const k = me.type === 'lowpass' ? (1 - c) / 2 : (1 + c) / 2
      return [k / a0, (me.type === 'lowpass' ? 2 * k : -2 * k) / a0, k / a0, -2 * c / a0, (1 - al) / a0]
    }, n)
    return made
  }
  createAnalyser() {
    const ring: number[] = []
    return this.make('analyser', function (this: Node, i) { ring.push(i[0].length > 1 ? (i[0][0] + i[0][1]) / 2 : i[0][0]); return i }, {
      fftSize: 2048,
      getFloatTimeDomainData(into: Float32Array) { const s = ring.length - into.length; for (let k = 0; k < into.length; k++) into[k] = ring[s + k] ?? 0 },
    })
  }
}

type Stereo = (t: number) => number[]
/** Plays `song` through a source, the stage and the way out. The stage looks at the song every 250 ms. */
function play(song: Stereo, seconds: number, set: (w: ReturnType<typeof buildStereoWidth>, second: number) => void) {
  const ctx = new Ctx(); let t = 0
  const source = new Node(ctx, () => [song(t)])
  const out = ctx.createGain()
  source.connect(out)
  const stage = buildStereoWidth(ctx as unknown as AudioContext, source as unknown as AudioNode, out as unknown as AudioNode)
  const L: number[] = [], R: number[] = []
  for (t = 0; t < seconds * SR; t++) {
    ctx.currentTime = t / SR
    if (t % (SR / 4) === 0) { set(stage, t / SR); stage.look() }
    const y = out.pull(t)[0]
    for (const n of ctx.nodes) if ('getFloatTimeDomainData' in n && n.wires.length) n.pull(t)
    L.push(y[0]); R.push(y[1] ?? y[0])
  }
  stage.dispose()
  return { L, R, ctx, out, source }
}
const on = (o: Partial<typeof WIDTH_DEFAULTS> = {}) => (w: ReturnType<typeof buildStereoWidth>, s: number) => { if (s === 0) w.set({ ...WIDTH_DEFAULTS, widthOn: true, ...o }) }
const level = (x: number[]) => { const tail = x.slice(-SR / 2); return Math.sqrt(tail.reduce((a, v) => a + v * v, 0) / tail.length) }
const tone = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t / SR)
/** A nearly mono song (so the full setting applies) with a quiet tone on the side. */
const narrow = (hz: number): Stereo => t => {
  const m = 0.3 * tone(1009, t) + 0.3 * tone(7013, t) + 0.3 * tone(61, t), s = 0.01 * tone(hz, t)
  return [m + s, m - s]
}
const sideGainDb = (hz: number, o = {}) => {
  const { L, R } = play(narrow(hz), 3, on(o))
  return 20 * Math.log10(level(L.map((l, i) => (l - R[i]) / 2)) / (0.01 / Math.SQRT2))
}

describe('Stereo Width', () => {
  it('moves the side and nothing else: the middle and a mono speaker get the song exactly', () => {
    const song = narrow(3000)
    const { L, R } = play(song, 1.5, on())
    let most = 0
    for (let t = 0; t < L.length; t++) { const [l, r] = song(t); most = Math.max(most, Math.abs(L[t] + R[t] - l - r)) }
    assert.ok(most < 1e-12, `the middle moved by ${most}`)
  })

  it('leaves a mono song exactly as it is, even one with a single channel', () => {
    for (const song of [(t: number) => [0.5 * tone(440, t), 0.5 * tone(440, t)], (t: number) => [0.5 * tone(440, t)]]) {
      const { L, R } = play(song, 1, on())
      for (let t = 0; t < L.length; t++) { assert.equal(L[t], song(t)[0]); assert.equal(R[t], song(t)[0]) }
    }
  })

  it('opens the air, nudges the middle and narrows the bass, as the phone’s does', () => {
    // The gain of the side alone at three places, worked out from the phone's formula.
    const g = (hz: number, lo: number, mid: number, hi: number) => {
      const w = Math.tan(Math.PI * hz / SR)
      const lp = (f: number) => { const a = Math.tan(Math.PI * f / SR), d = a * a + w * w; return [a * a / d, -a * w / d] }
      const [br, bi] = lp(250), [ur, ui] = lp(5000)
      return 20 * Math.log10(Math.hypot(1 + (mid - 1) + (lo - mid) * br + (hi - mid) * (1 - ur), (lo - mid) * bi - (hi - mid) * ui))
    }
    const his = { widthLow: 0.3, widthMid: 1.11, widthHigh: 1.42 }
    for (const hz of [40, 1000, 12_000]) near(sideGainDb(hz, his), g(hz, 0.3, 1.11, 1.42), 0.1, `${hz} Hz`)
    assert.ok(g(40, 0.3, 1.11, 1.42) < -8 && g(12_000, 0.3, 1.11, 1.42) > 2.3)
  })

  it('adds nothing to a song that is already wide', () => {
    const wide: Stereo = t => [0.3 * tone(900, t) + 0.3 * tone(7000, t), 0.3 * tone(1400, t) + 0.3 * tone(9000, t)]
    const { L, R } = play(wide, 3, on({ widthLow: 1 }))
    for (let t = 2 * SR; t < 3 * SR; t++) { const [l, r] = wide(t); near(L[t], l, 1e-3); near(R[t], r, 1e-3) }
  })

  it('off is out of the path: the song passes untouched and nothing else is connected', () => {
    const song = narrow(8000)
    const { L, R, out, source, ctx } = play(song, 0.5, () => {})
    for (let t = 0; t < L.length; t++) assert.deepEqual([L[t], R[t]], song(t))
    assert.deepEqual(out.wires.map(w => w.from), [source])
    assert.ok(!ctx.nodes.some(n => n !== out && n.wires.some(w => w.from === source)))
  })

  it('switched off, it unplugs itself once the sound has glided back; switched on again first, it stays', async () => {
    const ctx = new Ctx(), source = new Node(ctx, () => [[0, 0]]), out = ctx.createGain()
    source.connect(out)
    const stage = buildStereoWidth(ctx as unknown as AudioContext, source as unknown as AudioNode, out as unknown as AudioNode)
    const plugged = () => out.wires.length > 1 && ctx.nodes.some(n => n !== out && n.wires.some(w => w.from === source))
    const wait = () => new Promise(r => setTimeout(r, 750))
    stage.set({ ...WIDTH_DEFAULTS, widthOn: true }); stage.set(WIDTH_DEFAULTS); stage.set({ ...WIDTH_DEFAULTS, widthOn: true })
    await wait(); assert.ok(plugged())
    stage.set(WIDTH_DEFAULTS); assert.ok(plugged(), 'cut off with no glide')
    await wait(); assert.ok(!plugged()); assert.equal(out.wires.length, 1)
    stage.dispose()
  })

  it('turned on and off in the middle of a song it glides, with no step in the sound', () => {
    const song: Stereo = t => { const m = 0.5 * tone(110, t), s = 0.1 * tone(70, t); return [m + s, m - s] }
    const { L } = play(song, 3, (w, s) => { if (s === 1) w.set({ ...WIDTH_DEFAULTS, widthOn: true }); if (s === 2) w.set(WIDTH_DEFAULTS) })
    let jump = 0, plain = 0
    for (let t = 1; t < L.length; t++) { jump = Math.max(jump, Math.abs(L[t] - L[t - 1])); plain = Math.max(plain, Math.abs(song(t)[0] - song(t - 1)[0])) }
    assert.ok(jump < plain * 1.05, `${jump} against ${plain}`)
    near(L[L.length - 1], song(L.length - 1)[0], 1e-4)
  })

  it('a pause is not a reason to change: silence keeps what the song had', () => {
    const wide: Stereo = t => t > 2 * SR ? [0, 0] : [0.3 * tone(900, t) + 0.3 * tone(7000, t), 0.3 * tone(1400, t) + 0.3 * tone(9000, t)]
    let after = { mid: 0, high: 0 }
    play(wide, 4, (w, s) => { on()(w, s); after = w.widths() })
    near(after.mid, 1, 1e-3); near(after.high, 1, 1e-3)
  })

  it('is filters and levels only: no compressor, no limiter, no delay', () => {
    const src = readFileSync(join(import.meta.dirname, '../../renderer/audio/stereoWidth.ts'), 'utf-8')
    const made = new Set(src.match(/\bcreate[A-Z]\w+/g))
    for (const n of made) assert.ok(['createGain', 'createChannelSplitter', 'createChannelMerger', 'createIIRFilter', 'createBiquadFilter', 'createAnalyser'].includes(n), n)
  })

  it('a saved setting outside the slider is brought inside it', () => {
    assert.deepEqual(clampWidth({ widthOn: true, widthLow: -1, widthMid: 1.5, widthHigh: 2.2 }), { widthOn: true, widthLow: 0, widthMid: 1.15, widthHigh: 1.6 })
    const c = clampWidth({ widthOn: true, widthLow: NaN, widthMid: undefined as unknown as number, widthHigh: 1.42 })
    assert.deepEqual(c, { widthOn: true, widthLow: WIDTH_DEFAULTS.widthLow, widthMid: WIDTH_DEFAULTS.widthMid, widthHigh: 1.42 })
  })
})

describe('the room width needs', () => {
  const F = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
  const his = { enabled: true, preamp: -2, bands: [1, 1, 0, -1, 0, 1, 2, 1, 0, 2] }
  it('grows with the slider, and is nothing when width is off', () => {
    assert.equal(widthRoomDb({ ...WIDTH_DEFAULTS, widthOn: false }), 0)
    near(widthRoomDb({ widthOn: true, widthLow: 0.3, widthMid: 1.11, widthHigh: 1.42 }), 1.75, 1e-9)
    near(widthRoomDb({ widthOn: true, widthLow: 0, widthMid: 1.15, widthHigh: 1.6 }), 2.5, 1e-9)
  })
  it('is shared with the EQ’s own room, never added to it', () => {
    near(eqRoomDb(his, F, 1.75) - eqRoomDb(his, F), 0.25, 1e-9)
    assert.equal(eqRoomDb(his, F, 1), eqRoomDb(his, F))
  })
  it('is there with the EQ off too', () => {
    assert.equal(eqRoomDb({ ...his, enabled: false }, F, 1.75), 1.75)
    assert.equal(eqRoomDb({ ...his, enabled: false }, F), 0)
  })
})

describe('how alike the two sides are', () => {
  const wave = Array.from({ length: 512 }, (_, i) => Math.sin(i / 5)), none = new Array(512).fill(0)
  it('silence says nothing; a song on one side only is as wide as it gets, not "no answer"', () => {
    assert.equal(correlationOf(none, none), null)
    assert.equal(correlationOf(wave, none), 0)
    assert.equal(correlationOf(none, wave), 0)
    assert.ok(Math.abs(correlationOf(wave, wave)! - 1) < 1e-9)
    assert.ok(Math.abs(correlationOf(wave, wave.map((v) => -v))! + 1) < 1e-9)
  })
})
