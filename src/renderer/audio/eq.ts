/**
 * 10-band parametric equalizer (4.0 §6.5).
 *
 * Web Audio API filter chain that taps into every Howl's HTMLAudio
 * element. Lazy: nothing happens until the user enables EQ in Settings.
 * Once enabled, each playing Howl is routed through:
 *   MediaElementSource → preamp Gain → filter₁ → filter₂ → … → filter₁₀ → destination
 * where each filter is a BiquadFilterNode of type 'peaking' centered
 * on a classic iTunes-style band.
 *
 * Disabled state: filters are never built; new Howls play through
 * Howler's normal HTMLAudio path, no Web Audio involvement. Toggling
 * mid-session takes effect on the NEXT track (existing audio elements
 * already routed cannot be re-routed).
 *
 * MediaElementSource semantics: once an HTMLAudio element is bound
 * to a MediaElementSource, it can't be unbound. We track sources in
 * a WeakMap keyed by the audio element so we don't double-bind.
 */
import { Howl, Howler } from 'howler'
import { logAudioEvent } from '../hooks/useAudio'
import { buildAnnouncerFx } from './announcer-fx'
import { eqRoomDb } from './eqRoom'
import { buildStereoWidth, widthRoomDb, WIDTH_DEFAULTS, type StereoWidth, type WidthSettings } from './stereoWidth'
import { buildStereoMeter, type StereoMeter } from './stereoMeter'

// html5 Howls are captured into this context via createMediaElementSource
// (attachHowlToEq — even with EQ off, so the visualizer has a tap). Howler's
// auto-suspend only looks at html5:false Howls, so 30s after boot it will
// suspend THIS context while music is still playing through it. Result:
// the song keeps advancing, speakers go silent, sliding the volume bar
// "wakes" it (a click can resume the ctx). Never auto-suspend.
Howler.autoSuspend = false

export const EQ_BAND_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
export const EQ_BAND_COUNT = EQ_BAND_FREQUENCIES.length

export interface EqSettings {
  enabled: boolean
  preamp: number          // dB, -12 to +12
  bands: number[]         // 10 entries, dB, -12 to +12 each
  preset: string          // "Flat", "Custom", or a named preset
}

export const DEFAULT_EQ: EqSettings = {
  enabled: false,
  preamp: 0,
  bands: new Array(EQ_BAND_COUNT).fill(0),
  preset: 'Flat',
}

// iTunes-faithful preset table. Values are dB per band, indexed in the
// same order as EQ_BAND_FREQUENCIES (31 Hz first → 16 kHz last).
export const EQ_PRESETS: Record<string, { preamp: number; bands: number[] }> = {
  'Flat':            { preamp: 0,  bands: [ 0,  0,  0,  0,  0,  0,  0,  0,  0,  0] },
  'Acoustic':        { preamp: 0,  bands: [ 5,  4,  4,  2,  3,  2,  3,  4,  3,  2] },
  'Bass Booster':    { preamp: 0,  bands: [ 6,  5,  4,  2,  0,  0,  0,  0,  0,  0] },
  'Bass Reducer':    { preamp: 0,  bands: [-6, -5, -4, -2,  0,  0,  0,  0,  0,  0] },
  // Gentle presence/definition lift (1–8 kHz) — pulls vocals, backing vocals,
  // and instrument detail forward without touching the bass foundation or
  // tipping into harshness. Subtle by design; the rest is the stereo-width pass.
  'Clarity':         { preamp: 0,  bands: [ 0,  0,  0,  0,  0,  1,  2,  2,  1,  0] },
  'Classical':       { preamp: 0,  bands: [ 5,  4,  3,  2, -2, -2,  0,  3,  4,  4] },
  'Dance':           { preamp: 0,  bands: [ 4,  6,  4,  0,  2,  4,  6,  6,  4,  0] },
  'Deep':            { preamp: 0,  bands: [ 5,  3,  2,  1,  3,  2,  1,  0, -2, -4] },
  'Electronic':      { preamp: 0,  bands: [ 4,  4,  1,  0, -2,  2,  1,  1,  4,  5] },
  'Hip-Hop':         { preamp: 0,  bands: [ 5,  4,  2,  3, -1, -1,  2, -1,  2,  3] },
  'Jazz':            { preamp: 0,  bands: [ 4,  3,  1,  2, -2, -2,  0,  1,  3,  4] },
  'Latin':           { preamp: 0,  bands: [ 5,  3,  0,  0, -2, -2, -2,  0,  3,  5] },
  'Loudness':        { preamp: 0,  bands: [ 6,  4,  0,  0, -2,  0, -1,  0,  4,  5] },
  'Lounge':          { preamp: 0,  bands: [-3, -2, -1,  2,  4,  2,  0, -2,  2,  1] },
  'Piano':           { preamp: 0,  bands: [ 3,  2,  0,  2,  3,  1,  3,  4,  3,  3] },
  'Pop':             { preamp: 0,  bands: [-1, -1,  0,  2,  4,  4,  2,  0, -1, -1] },
  'R&B':             { preamp: 0,  bands: [ 3,  6,  5,  1, -2, -1,  2,  2,  3,  4] },
  'Rock':            { preamp: 0,  bands: [ 5,  4,  3,  1, -1, -1,  2,  3,  4,  4] },
  'Small Speakers':  { preamp: 0,  bands: [ 5,  4,  3,  2,  1,  0, -1, -2, -3, -4] },
  'Spoken Word':     { preamp: 0,  bands: [-3, -1,  0,  1,  3,  4,  4,  3,  2,  0] },
  'Treble Booster':  { preamp: 0,  bands: [ 0,  0,  0,  0,  0,  2,  4,  5,  6,  6] },
  'Treble Reducer':  { preamp: 0,  bands: [ 0,  0,  0,  0,  0, -2, -4, -5, -6, -6] },
  'Vocal Booster':   { preamp: 0,  bands: [-2, -3, -3,  1,  3,  3,  2,  1,  0, -2] },
}

let audioContext: AudioContext | null = null
let preampNode: GainNode | null = null

/** The EQ chain's input node, for OTHER audio paths that must sound
 *  IDENTICAL to element playback (2026-08-23: the sample-accurate album
 *  seam buffers were routing straight to ctx.destination — bypassing
 *  preamp → EQ → width — so every seam carried an audible
 *  character jump. Null until the chain is built; callers fall back to
 *  ctx.destination). */
export function getEqInputNode(): AudioNode | null { return preampNode }
/** The context the element chain lives in. Built on demand, so a caller
 *  that needs to schedule INTO the chain gets the same context the chain
 *  will have — not whichever one Howler happens to own at that moment.
 *  (2026-09-13: when the chain was built before Howler had a context, the
 *  two diverged for the whole session and every sample-accurate seam threw
 *  "cannot connect to an AudioNode belonging to a different audio context"
 *  and fell back to the gapped path. Boot order decided gapless or not.) */
export function getEqAudioContext(): AudioContext | null {
  buildChain()
  return audioContext
}
let filterNodes: BiquadFilterNode[] = []
let analyserNode: AnalyserNode | null = null
let masterTapped = false
let currentSettings: EqSettings = { ...DEFAULT_EQ }
// 4.2.20: tail of the EQ chain (last filter, or the Enhance stage's output
// once built below). Held so we can dynamically connect a recording-tap
// MediaStreamDestination after the chain has already been built (i.e. when
// the user clicks Record mid-playback).
let chainTail: AudioNode | null = null
let enhanceOutput: GainNode | null = null
// Stereo Width and the left/right meter (stereoWidth.ts, stereoMeter.ts).
let stereoWidth: StereoWidth | null = null
let stereoMeter: StereoMeter | null = null
let widthSettings: WidthSettings = { ...WIDTH_DEFAULTS }

// 4.2.20: recording infrastructure. The tail of the chain is connected
// to a MediaStreamAudioDestinationNode whose stream feeds a MediaRecorder.
// Whatever flows through preampNode → filters (music + TTS that's been
// attached via attachClipToBroadcast) is captured. We also tap Howler's
// master gain so html5:false (gapless preload) Howls don't get dropped
// from the recording.
let recordStreamDest: MediaStreamAudioDestinationNode | null = null
let mediaRecorder: MediaRecorder | null = null
let recordChunks: Blob[] = []
let recordStartedAtMs = 0
let recordHowlerMasterTapped = false

// Tracks which HTMLAudio elements have already been routed through the
// EQ chain. createMediaElementSource throws if called twice on the
// same element, so we guard with this WeakMap. Keyed by the element
// itself; held weakly so it's cleaned up when the Howl is GC'd.
const boundSources = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>()

function buildChain(): void {
  if (audioContext) return
  // Reuse Howler's AudioContext so html5:false sounds (post-gapless)
  // and our html5:true MediaElementSource taps are in the SAME ctx.
  // Without this they'd be on separate contexts and the analyser
  // couldn't see the gapless track. Falls back to creating one if
  // Howler hasn't initialized its ctx yet (early app boot).
  const HowlerCtx = (Howler as unknown as { ctx?: AudioContext }).ctx
  if (HowlerCtx) {
    audioContext = HowlerCtx
  } else {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    audioContext = new Ctor()
  }
  preampNode = audioContext.createGain()
  preampNode.gain.value = 1.0
  let tail: AudioNode = preampNode
  filterNodes = EQ_BAND_FREQUENCIES.map(freq => {
    const f = audioContext!.createBiquadFilter()
    f.type = 'peaking'
    f.frequency.value = freq
    f.Q.value = 1.0
    f.gain.value = 0
    tail.connect(f)
    tail = f
    return f
  })
  // ⚠️ Enhance is OUT of the signal path, and this is a restoration, not a
  // preference. The stage below calls itself "always-on", but until
  // 2026-08-10 no music had ever reached it: every playback Howl was
  // html5:false, and attachHowlToEq early-returns on an html5:false Howl
  // because there is no <audio> element to tap. The only thing feeding the
  // chain was TTS via attachClipToBroadcast.
  //
  // On 2026-08-10 I switched all four Howls to html5:true to fix a playback
  // failure (Howler's silent XHR→HTML5 fallback eating the queued play).
  // That switch also, invisibly, routed every song through a saturator, a
  // glue compressor, +1.8 dB of makeup and a limiter for the first time.
  // Jake heard it immediately — "super bass sounds muffly" — which is what a
  // hot modern master sounds like after being squashed by a limiter it was
  // never mixed for. The playback fix was worth keeping; the mastering stage
  // riding in on its back was not.
  //
  // So: bypass. `false` here reproduces the exact signal path Jake's library
  // has had for its whole life — preamp → EQ bands → speakers (and Stereo
  // Width, when he has it on). If Enhance is
  // ever wanted, it needs to be a control Jake can hear himself turn on, not
  // a default that arrives as a side effect of an unrelated bug fix.
  const ENHANCE_IN_PATH = false
  if (ENHANCE_IN_PATH) {
    tail.connect(buildEnhanceChain(audioContext))
    chainTail = enhanceOutput
  } else {
    // The song goes straight to `out`. Stereo Width, when it's on, adds its
    // difference beside it there; off, nothing else is connected.
    const out = audioContext.createGain()
    tail.connect(out)
    out.connect(audioContext.destination)
    chainTail = out
    stereoWidth = buildStereoWidth(audioContext, tail, out)
    stereoMeter = buildStereoMeter(audioContext, out)
    applySettings()
    stereoWidth.set(widthSettings)
  }
  // If recording was started before the chain existed, wire it up now.
  if (recordStreamDest && chainTail) {
    chainTail.connect(recordStreamDest)
  }

  // Analyser for the LCD-pill mini visualizer. Side-branched off the
  // preamp so it captures every html5:true source flowing through the
  // chain WITHOUT being part of the audible signal path.
  //
  // Tuning notes:
  //   fftSize 256 → 128 bins, ~172 Hz each at 44.1 kHz.
  //   smoothing 0.3 — peaks decay quickly between transients so the
  //     bars feel BPM-locked rather than smeared. Higher values made
  //     them stick up.
  //   min/maxDecibels -85/-15 — default is -100/-30, which clips the
  //     loud end of typical music (modern masters peak around -20
  //     dBFS) and floors silence too high.
  analyserNode = audioContext.createAnalyser()
  analyserNode.fftSize = 256
  analyserNode.smoothingTimeConstant = 0.3
  analyserNode.minDecibels = -85
  analyserNode.maxDecibels = -15
  preampNode.connect(analyserNode)

  // Tap Howler's master gain so html5:false Howls (used for the
  // gapless preload, where Howler decodes into an AudioBuffer and
  // routes through its own masterGain → ctx.destination) also feed
  // the analyser. Without this tap the visualizer would go silent
  // after the first gapless transition.
  tapHowlerMaster()
}

/** Builds a soft-clip transfer curve for the warmth saturator: mostly
 *  linear through the middle (quiet/normal passages pass essentially
 *  untouched) rounding off only near the extremes. `drive` shapes how hard
 *  the curve leans in. A pure symmetric tanh (asymmetry=0) only ever
 *  generates ODD harmonics (3rd, 5th…) — cleaner but one-note. `asymmetry`
 *  biases the curve slightly off-center (classic single-ended-tube trick),
 *  which additionally generates EVEN harmonics (2nd, 4th…) — that's the
 *  extra richness/"texture" on top of plain warmth. Each half is
 *  normalized independently by its own endpoint so the asymmetry adds
 *  harmonic complexity without shifting the overall output level. */
function makeSaturationCurve(drive: number, asymmetry = 0, samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples)
  const posEnd = Math.tanh(drive + asymmetry)
  const negEnd = Math.tanh(-drive + asymmetry)
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1   // -1..1
    const y = Math.tanh(drive * x + asymmetry)
    curve[i] = y / (y >= 0 ? posEnd : -negEnd)
  }
  return curve
}

/** Always-on "Enhance" mastering stage — every track passes through this,
 *  EQ enabled or not (same reasoning as the visualizer analyser: it sits
 *  at the end of the chain everything already flows through). Ordered
 *  AFTER the user's EQ so it reads as a final polish on top of whatever
 *  tone shaping they've dialed in, not something the EQ then re-colors.
 *
 *    warmth (low shelf + gentle saturation) → clarity (presence peak)
 *    → crispness (air shelf) → glue compressor + makeup gain
 *    → safety limiter (catches any inter-sample peaks the stages above
 *      create — transparent unless something would have clipped anyway)
 *
 *  Returns the stage's INPUT node; the built OUTPUT node is stashed in the
 *  module-level `enhanceOutput` (becomes the new `chainTail` — so
 *  recording/broadcast capture the enhanced signal too, matching what's
 *  actually heard) and is connected to ctx.destination here. */
function buildEnhanceChain(ctx: AudioContext): AudioNode {
  const input = ctx.createGain()
  input.gain.value = 1.0

  // Warmth: a touch of low-mid body, then a gentle soft-clip saturator for
  // analog-style harmonic warmth. oversample='4x' keeps the harmonics it
  // generates from aliasing into harshness — the difference between
  // "warm" and "digitally nasty" at this drive level.
  const warmthShelf = ctx.createBiquadFilter()
  warmthShelf.type = 'lowshelf'
  warmthShelf.frequency.value = 120
  warmthShelf.gain.value = 1.8

  const saturator = ctx.createWaveShaper()
  saturator.curve = makeSaturationCurve(2.5, 0.12)
  saturator.oversample = '4x'

  // Clarity: presence lift where vocals/lead instruments cut through.
  const presence = ctx.createBiquadFilter()
  presence.type = 'peaking'
  presence.frequency.value = 3200
  presence.Q.value = 0.9
  presence.gain.value = 2.5

  // Crispness: gentle air/sparkle lift up top.
  const airShelf = ctx.createBiquadFilter()
  airShelf.type = 'highshelf'
  airShelf.frequency.value = 11000
  airShelf.gain.value = 1.6

  // Punch: mild glue compression (tightens dynamics, feels more "produced")
  // + makeup gain to restore — and slightly exceed — the pre-compression
  // level, which reads as "louder/better" (the same reason A/B loudness
  // tests always favor the louder track).
  const glue = ctx.createDynamicsCompressor()
  glue.threshold.value = -18
  glue.knee.value = 6
  glue.ratio.value = 2.5
  glue.attack.value = 0.006
  glue.release.value = 0.15

  const makeup = ctx.createGain()
  makeup.gain.value = Math.pow(10, 1.8 / 20)   // +1.8 dB

  // Safety limiter: near-transparent (very high ratio, just under 0dBFS)
  // net under the makeup gain + saturator so pushing warmth/loudness can
  // never clip — it only ever engages on genuine peaks.
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -1
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.001
  limiter.release.value = 0.05

  const output = ctx.createGain()
  output.gain.value = 1.0

  input.connect(warmthShelf)
  warmthShelf.connect(saturator)
  saturator.connect(presence)
  presence.connect(airShelf)
  airShelf.connect(glue)
  glue.connect(makeup)
  makeup.connect(limiter)
  limiter.connect(output)
  output.connect(ctx.destination)

  enhanceOutput = output
  return input
}

function tapHowlerMaster(): void {
  if (masterTapped || !analyserNode) return
  const masterGain = (Howler as unknown as { masterGain?: GainNode }).masterGain
  if (!masterGain) return
  try {
    masterGain.connect(analyserNode)
    masterTapped = true
  } catch { /* ignore — already connected, or ctx mismatch */ }
}

/** Build the EQ/analyser chain + tap Howler.masterGain on demand. The
 *  visualizer calls this when it opens: an html5:false (Web Audio) Howl —
 *  gapless preload, click-to-play promotion — has no <audio> element to route
 *  through attachHowlToEq, so without this the chain (and the analyser the
 *  visualizer reads) is never built, leaving the visualizer on its idle
 *  shimmer. Safe to call repeatedly — buildChain no-ops once built, the tap
 *  once tapped. */
export function ensureVisualizerChain(): void {
  buildChain()
  tapHowlerMaster()
}

/** Resume the graph that actually reaches the speakers.
 *  html5 Howls are captured via createMediaElementSource, so a suspended
 *  OR interrupted context = silence while the <audio> element keeps
 *  advancing (UI looks like it's playing). Howler's own auto-resume only
 *  runs for html5:false Howls. */
export function resumeEqContext(): void {
  const ctx = audioContext ?? (Howler as unknown as { ctx?: AudioContext }).ctx ?? null
  if (!ctx) return
  if (ctx.state !== 'running' && ctx.state !== 'closed') {
    void ctx.resume().catch(() => { /* ignore */ })
  }
}

/**
 * Build + resume the speaker graph during a user gesture (Play click).
 *
 * Mixes auto-advance 24 times with no gesture. The first click has to
 * leave the AudioContext running, or every later song is silence with
 * a moving scrubber until the volume slider (a gesture) resumes it.
 */
export function primeAudioGraph(): void {
  buildChain()
  tapHowlerMaster()
  resumeEqContext()
}

type HowlVolumeInternals = Howl & {
  _sounds?: Array<{ _node?: HTMLAudioElement }>
  _playLock?: boolean
}

/**
 * Write volume onto the actual HTMLAudioElement, bypassing Howler's
 * `_playLock` queue.
 *
 * howler.js queues `volume()` / `fade()` while play() is in-flight, and
 * `_loadQueue('play')` only pops tasks whose event is `'play'`. Those
 * volume tasks sit at the front of the queue forever. Mixes hit this
 * on every natural-end promote: scrubber runs, speakers stay at 0,
 * dragging the volume slider finally calls `volume()` with the lock
 * clear and "wakes" it.
 *
 * Never call `howl.volume()` while `_playLock` is set — that poisons
 * the queue. Write `node.volume` directly either way.
 */
export function snapHowlOutputVolume(howl: Howl | null | undefined, target: number): void {
  if (!howl || !Number.isFinite(target)) return
  const vol = Math.max(0, Math.min(1, target))
  const h = howl as HowlVolumeInternals
  if (!h._playLock) {
    try { howl.volume(vol) } catch { /* ignore */ }
  }
  const sounds = h._sounds
  if (sounds) {
    for (const s of sounds) {
      const node = s._node
      if (node instanceof HTMLAudioElement) {
        try {
          node.muted = false
          node.volume = vol
        } catch { /* ignore */ }
      }
    }
  }
  resumeEqContext()
}

/** A new setting over about a tenth of a second: in one step it jumps in the middle of a song. A chain
 *  nothing has played through yet (its clock stands still) takes it at once. */
function glide(param: AudioParam, to: number): void {
  if (!audioContext || audioContext.state !== 'running') { param.value = to; return }
  const now = audioContext.currentTime
  param.cancelScheduledValues(now)
  param.setTargetAtTime(to, now, 0.03)
}

function applySettings(): void {
  if (!audioContext || !preampNode || filterNodes.length === 0) return
  // Preamp: convert dB to linear gain (10^(dB/20)).
  // Less what the curve and Stereo Width add (eqRoom.ts): a boost with nowhere to go squared songs off.
  const preampDb = (currentSettings.enabled ? currentSettings.preamp : 0) - eqRoomDb(currentSettings, EQ_BAND_FREQUENCIES, widthRoomDb(widthSettings))
  glide(preampNode.gain, Math.pow(10, preampDb / 20))
  for (let i = 0; i < EQ_BAND_COUNT; i++) {
    const f = filterNodes[i]
    if (!f) continue
    glide(f.gain, currentSettings.enabled ? (currentSettings.bands[i] || 0) : 0)
  }
}

/** Stereo Width, from Preferences. Heard at once; kept for later if nothing has played yet. */
export function setStereoWidth(next: WidthSettings): void {
  widthSettings = { ...next }
  applySettings()
  stereoWidth?.set(widthSettings)
}

/** How alike left and right are in what's playing now, -1 to +1 (the meter in Preferences). */
export function getCorrelation(): number {
  return stereoMeter?.correlation() ?? 1
}

/** Push new EQ settings; values take effect immediately on tracks
 *  that are already routed through the chain. */
export function setEqSettings(next: EqSettings): void {
  currentSettings = {
    enabled: !!next.enabled,
    preamp: clamp(next.preamp, -12, 12),
    bands: (next.bands || []).slice(0, EQ_BAND_COUNT)
      .concat(new Array(EQ_BAND_COUNT).fill(0))
      .slice(0, EQ_BAND_COUNT)
      .map(v => clamp(v, -12, 12)),
    preset: next.preset || 'Custom',
  }
  if (!currentSettings.enabled) {
    // Don't build the chain just to be a no-op. Settings are stashed
    // and will apply if/when the user enables.
    if (audioContext) applySettings()
    return
  }
  buildChain()
  applySettings()
  // Resume on user gesture if needed (Chromium autoplay policy).
  if (audioContext && audioContext.state === 'suspended') {
    void audioContext.resume()
  }
}

// ── 4.4.51: per-app output routing ───────────────────────────────────
// Everything JakeTunes plays — music (MediaElementSource), TTS clips,
// stingers — flows through this one `audioContext` and out its
// destination. `AudioContext.setSinkId()` (Chrome/Electron 110+) lets
// us point that destination at a SPECIFIC device WITHOUT touching the
// macOS system default — so the auto-route-on-call feature can move
// music to an AirPlay speaker while a Teams call keeps using whatever
// the OS output is set to. `sinkId` is a navigator.mediaDevices
// deviceId; '' means "follow the system default."
//
// Cast because the TS 5.3 lib.dom typings predate AudioContext.setSinkId.
type SinkCapableContext = AudioContext & {
  setSinkId?: (id: string) => Promise<void>
  sinkId?: string
}

/** The device JakeTunes' audio is currently routed to ('' = system
 *  default). Used to remember where to route BACK after a call ends. */
export function getAudioOutputSink(): string {
  if (!audioContext) return ''
  const ctx = audioContext as SinkCapableContext
  return typeof ctx.sinkId === 'string' ? ctx.sinkId : ''
}

/** Route the whole app's audio output to `sinkId` ('' = system
 *  default). No-op (with a warning) if the runtime predates setSinkId
 *  or no AudioContext exists yet. */
export async function setAudioOutputSink(sinkId: string): Promise<boolean> {
  if (!audioContext) return false
  const ctx = audioContext as SinkCapableContext
  if (typeof ctx.setSinkId !== 'function') {
    console.warn('[eq] AudioContext.setSinkId unavailable in this runtime — cannot per-app route')
    return false
  }
  try {
    await ctx.setSinkId(sinkId)
    return true
  } catch (err) {
    console.warn('[eq] setSinkId failed:', err)
    return false
  }
}

/** 4.4.8: detach a Howl's HTMLAudio element from the EQ chain. Called
 *  immediately before .unload() so the MediaElementSource node it owns
 *  is removed from the graph instead of dangling there until GC.
 *  Without this, every track played leaves a dead source connected to
 *  preamp; over a session the graph accumulates dozens of dead nodes,
 *  each one a per-sample CPU cost in the audio thread. Most output
 *  paths tolerate this for a long time, but Airfoil's network
 *  resampler is sensitive to upstream timing — accumulated dead nodes
 *  manifest as audible rattle. */
export function detachHowlFromEq(howl: Howl | null | undefined): void {
  if (!howl) return
  const sounds = (howl as unknown as { _sounds?: Array<{ _node?: HTMLAudioElement }> })._sounds
  const audioEl = sounds && sounds[0] && sounds[0]._node
  if (!audioEl || !(audioEl instanceof HTMLAudioElement)) return
  const src = boundSources.get(audioEl)
  if (!src) return
  try { src.disconnect() } catch { /* already disconnected / ctx closed */ }
  // We DON'T delete from boundSources because once an element is bound
  // to a MediaElementSource, it can never be re-bound. Re-binding would
  // throw. Keeping the entry prevents accidental rebind.
}

/** Route a Howl's HTMLAudio element through the EQ + analyser chain.
 *  Always attempts to bind (even when EQ is disabled) because the
 *  visualizer's analyser taps off the same chain. With EQ off the
 *  filters are at 0 dB and the preamp only makes the room Stereo Width
 *  asks for (none when it is off). Safe to call repeatedly — duplicate binds
 *  on the same element are guarded by the WeakMap.
 *
 *  4.4.9: handle the Howler-pool reuse case. When detachHowlFromEq
 *  disconnected the source on unload, the WeakMap entry stayed (you
 *  can't re-bind a MediaElementSource — it'd throw). Howler then
 *  reused the same pool element for the next track; the bound-source
 *  check skipped re-binding; the source stayed disconnected; the audio
 *  element was routed-to-nowhere → music played silently. Fix: if
 *  there's an existing source for this element, just RECONNECT it to
 *  preamp instead of trying to bind. */
export function attachHowlToEq(howl: Howl | null | undefined): void {
  if (!howl) return
  // Reach into Howler internals to get the underlying HTMLAudio element.
  // Howler doesn't expose a public accessor for the html5 mode element.
  const sounds = (howl as unknown as { _sounds?: Array<{ _node?: HTMLAudioElement }> })._sounds
  const audioEl = sounds && sounds[0] && sounds[0]._node
  if (!audioEl || !(audioEl instanceof HTMLAudioElement)) {
    // html5:false Howl (no audio element). Still ensure the chain
    // exists so Howler.masterGain → analyser is wired for visualizer.
    buildChain()
    tapHowlerMaster()
    return
  }
  buildChain()
  tapHowlerMaster()  // retry in case Howler.masterGain wasn't ready at first build
  if (!audioContext || !preampNode) return
  // Chromium can stick a MediaElementSource silent if the element is
  // muted or at volume 0 at bind time — programmatic volume changes
  // then do nothing until a user gesture (the volume slider). Unmute
  // and lift off literal zero BEFORE createMediaElementSource.
  try {
    audioEl.muted = false
    if (audioEl.volume < 0.001) audioEl.volume = 0.001
  } catch { /* ignore */ }
  // 4.4.9: handle the pool-reuse case. If the element was bound earlier
  // and detached on a previous track end, the source is sitting there
  // disconnected. We can't re-bind (createMediaElementSource throws on
  // an already-bound element) but we CAN reconnect the existing source.
  const existing = boundSources.get(audioEl)
  if (existing) {
    try { existing.connect(preampNode) } catch { /* already connected, ignore */ }
    resumeEqContext()
    return
  }
  try {
    const src = audioContext.createMediaElementSource(audioEl)
    src.connect(preampNode)
    boundSources.set(audioEl, src)
    resumeEqContext()
  } catch (err) {
    // createMediaElementSource throws if the element is already bound
    // to a different context, or some browsers throw on cross-origin
    // sources. Either way: silently skip this track.
    console.warn('[eq] could not bind audio element:', err)
  }
}

/** 4.2.20: route an arbitrary HTMLAudioElement (typically a TTS clip)
 *  through the broadcast chain so it (a) plays through the same EQ
 *  pipeline as music, and (b) is captured by an active recording.
 *  Without this, TTS plays direct-to-speakers and is invisible to the
 *  recording tap. Idempotent — duplicate binds on the same element are
 *  guarded by the same boundSources WeakMap as music elements. Caller
 *  is responsible for calling .play() on the returned element.
 *
 *  4.4.6: explicit disconnect on `ended` / `error`. Without this, every
 *  TTS clip in a long Radio Mode session left a dead MediaElementSource
 *  connected to the preamp until the clip's HTMLAudioElement was GC'd,
 *  which is unpredictable. After 80-200 clips the graph accumulates
 *  enough dead nodes that Web Audio's per-sample processing loop
 *  starves at random moments — local speakers tolerate this; Airfoil's
 *  network resampler turns it into audible rattle / distortion. The
 *  user's "fine for a while, then rattly, restart fixes it" matches
 *  this exactly. Disconnecting on end keeps the graph at a stable
 *  ~3-5 live nodes regardless of session length. */
// Every voice clip that talks over the music (V7 steady): the duck watchdog
// asks whether one is actually playing. Registered before any early return,
// so a clip that couldn't be bound still counts.
const talkClips = new Set<HTMLAudioElement>()
function registerTalkClip(audio: HTMLAudioElement): void {
  talkClips.add(audio)
}
/** Is any talk-over clip playing right now? Drops the finished ones. */
export function isTalkOverPlaying(): boolean {
  let playing = false
  for (const a of talkClips) {
    if (a.ended || a.error) { talkClips.delete(a); continue }
    if (!a.paused) playing = true
  }
  return playing
}

export function attachClipToBroadcast(audio: HTMLAudioElement): void {
  registerTalkClip(audio)
  buildChain()
  if (!audioContext || !preampNode) return
  if (boundSources.has(audio)) return
  try {
    const src = audioContext.createMediaElementSource(audio)
    src.connect(preampNode)
    boundSources.set(audio, src)
    if (audioContext.state === 'suspended') {
      void audioContext.resume()
    }
    const cleanup = () => {
      try { src.disconnect() } catch { /* already disconnected / ctx closed */ }
    }
    audio.addEventListener('ended', cleanup, { once: true })
    audio.addEventListener('error', cleanup, { once: true })
  } catch (err) {
    // If MediaElementSource is unavailable (cross-origin, etc.), the
    // clip will still play to the speakers via its native HTMLAudio
    // path — recording just won't capture it. Better than failing.
    console.warn('[broadcast] could not bind clip:', err)
  }
}

/** 4.4.14: detach a clip from the broadcast chain mid-play.
 *  attachClipToBroadcast / attachAnnouncerToBroadcast register
 *  'ended'/'error' listeners that disconnect on natural end. If a
 *  caller cancels mid-play (DJ Mode cancel, manual track skip during
 *  DJ TTS), the audio is paused but 'ended' does NOT fire — the source
 *  node stays connected to preamp / broadcastFx, accumulating in the
 *  graph over a session. Same Airfoil-rattle pattern as 4.4.6, just
 *  for the cancel side. Call this BEFORE nulling out the audio ref
 *  in any cancel path that pauses-and-discards a clip element. */
export function detachClipFromBroadcast(audio: HTMLAudioElement | null): void {
  if (!audio) return
  const src = boundSources.get(audio)
  talkClips.delete(audio)
  if (!src) return
  try { src.disconnect() } catch { /* already disconnected / ctx closed */ }
  // Unlike detachHowlFromEq (which keeps the WeakMap entry because
  // Howler reuses HTMLAudio elements from a pool), one-shot TTS clips
  // are created fresh per utterance and never re-bound, so we delete
  // the entry here. The WeakMap would GC it anyway when the audio
  // element is collected; deleting eagerly just frees the source node
  // reference now.
  boundSources.delete(audio)
}

// ── 4.3.3: Announcer broadcast-FX chain ───────────────────────────────
// A separate sub-chain for the [ANNOUNCER] voice so station-ID drops
// sound like a real radio station ID instead of a TTS line. The graph
// itself lives in announcer-fx.ts, so it can also be rendered offline.
// Output connects into the existing preamp so EQ + recording still see it.
let broadcastFxInput: GainNode | null = null
let broadcastFxOutput: GainNode | null = null

function ensureBroadcastFx(): void {
  if (broadcastFxInput && broadcastFxOutput) return
  buildChain()
  if (!audioContext || !preampNode) return
  const fx = buildAnnouncerFx(audioContext, preampNode)
  broadcastFxInput = fx.input
  broadcastFxOutput = fx.output
}

/** 4.3.3: route an announcer TTS clip through the broadcast-FX chain
 *  (compression + presence EQ + chamber reverb) so it sounds like a
 *  real station ID drop. Falls through to the regular clip-broadcast
 *  routing if the FX chain can't be built. Idempotent.
 *
 *  4.3.4: hardened — if createMediaElementSource throws (or any
 *  routing step fails) we fall back to attachClipToBroadcast so the
 *  audio still PLAYS, just without the FX. Previously a thrown bind
 *  could leave the announcer silent (createMediaElementSource has a
 *  side effect: it routes the element AWAY from the default speakers
 *  even if the bind didn't complete), which manifested as "no station
 *  ID played." */
export function attachAnnouncerToBroadcast(audio: HTMLAudioElement): void {
  registerTalkClip(audio)
  ensureBroadcastFx()
  if (!audioContext || !broadcastFxInput) {
    attachClipToBroadcast(audio)
    return
  }
  if (boundSources.has(audio)) return
  try {
    const src = audioContext.createMediaElementSource(audio)
    src.connect(broadcastFxInput)
    boundSources.set(audio, src)
    if (audioContext.state === 'suspended') {
      void audioContext.resume()
    }
    logAudioEvent('announcer-fx.bound')
    // 4.4.6: same cleanup-on-end as attachClipToBroadcast — keeps the
    // FX chain's input free of dead source nodes after each station
    // ID drop. Otherwise the broadcast chain (which includes a
    // DynamicsCompressor) ends up summing dozens of dead inputs into
    // its compressor over a session, which is one of the worst
    // CPU-cost-per-dead-node configurations in Web Audio.
    const cleanup = () => {
      try { src.disconnect() } catch { /* already disconnected / ctx closed */ }
    }
    audio.addEventListener('ended', cleanup, { once: true })
    audio.addEventListener('error', cleanup, { once: true })
  } catch (err) {
    console.warn('[announcer-fx] could not bind clip, falling back to plain routing:', err)
    logAudioEvent('announcer-fx.bind-failed', { err: String(err) })
    // attachClipToBroadcast may also fail (the element's already been
    // touched by createMediaElementSource above) — but we try anyway.
    try { attachClipToBroadcast(audio) } catch { /* ignore */ }
  }
}

/** 4.3.3: get the audio context + preamp so external modules (stingers)
 *  can play synthesized sounds INTO the same chain — guarantees they
 *  flow through EQ and into the recording tap. */
export function getBroadcastDestination(): { ctx: AudioContext; node: AudioNode } | null {
  buildChain()
  if (!audioContext || !preampNode) return null
  return { ctx: audioContext, node: preampNode }
}

/** 4.2.20: start recording the broadcast (music + TTS routed via
 *  attachClipToBroadcast). Builds the chain if it doesn't exist yet,
 *  taps the chain tail + Howler's master gain into a MediaStream, and
 *  starts a MediaRecorder against that stream. Audio is held in chunks
 *  in module state until stopRecording() is called. */
export function startRecording(): { ok: boolean; error?: string } {
  if (mediaRecorder) return { ok: false, error: 'already recording' }
  buildChain()
  if (!audioContext) return { ok: false, error: 'no audio context' }
  try {
    recordStreamDest = audioContext.createMediaStreamDestination()
    if (chainTail) chainTail.connect(recordStreamDest)
    // Also tap Howler's master gain — handles html5:false Howls (gapless
    // preload promotes) that don't go through the chainTail. If we've
    // already tapped it once for this recording, skip; otherwise wire it.
    if (!recordHowlerMasterTapped) {
      const masterGain = (Howler as unknown as { masterGain?: GainNode }).masterGain
      if (masterGain) {
        try { masterGain.connect(recordStreamDest) } catch { /* already connected */ }
        recordHowlerMasterTapped = true
      }
    }
    // Choose the best supported MediaRecorder mimeType. Chromium prefers
    // webm/opus. We hand it to ffmpeg in main for the final MP3 step.
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
    ]
    const mimeType = candidates.find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) || ''
    recordChunks = []
    mediaRecorder = new MediaRecorder(recordStreamDest.stream, mimeType ? { mimeType } : undefined)
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordChunks.push(e.data)
    }
    mediaRecorder.start(1000) // emit a chunk every second so a crash mid-show doesn't lose everything
    recordStartedAtMs = Date.now()
    if (audioContext.state === 'suspended') void audioContext.resume()
    return { ok: true }
  } catch (err) {
    console.warn('[broadcast] startRecording failed:', err)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** 4.2.20: stop recording. Resolves with a Blob of the captured audio
 *  (webm/opus by default) and the duration in seconds. Caller is
 *  responsible for transcoding to MP3 in main and offering save dialog. */
export function stopRecording(): Promise<{ ok: boolean; blob?: Blob; durationSec?: number; mimeType?: string; error?: string }> {
  return new Promise((resolve) => {
    if (!mediaRecorder) {
      resolve({ ok: false, error: 'not recording' })
      return
    }
    const rec = mediaRecorder
    const chunks = recordChunks
    const startedAt = recordStartedAtMs
    const mimeType = rec.mimeType || 'audio/webm'
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType })
      const durationSec = (Date.now() - startedAt) / 1000
      // Tear down the stream destination so future startRecording calls
      // build a fresh tap. Keep the Howler master tap state so we don't
      // double-connect on the next start.
      try {
        if (chainTail && recordStreamDest) chainTail.disconnect(recordStreamDest)
      } catch { /* ignore */ }
      try {
        const masterGain = (Howler as unknown as { masterGain?: GainNode }).masterGain
        if (recordHowlerMasterTapped && masterGain && recordStreamDest) {
          masterGain.disconnect(recordStreamDest)
        }
      } catch { /* ignore */ }
      recordHowlerMasterTapped = false
      recordStreamDest = null
      mediaRecorder = null
      recordChunks = []
      resolve({ ok: true, blob, durationSec, mimeType })
    }
    try {
      rec.stop()
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

export function isRecording(): boolean {
  return mediaRecorder !== null
}

/** 4.4.8: emergency escape-hatch. Disconnect every source we've ever
 *  bound, clear the WeakMap (caveat: WeakMap doesn't iterate, so we
 *  rely on disconnects being graceful), null the chain so the next
 *  attach call rebuilds it cleanly. Available as window.__resetAudio()
 *  in the dev console for manual recovery if audio gets weird. */
export function resetBroadcastChain(): void {
  // Disconnect named chain nodes if they exist. Their input/output
  // connections to preamp/destination drop. Source nodes inside
  // boundSources will GC over time as their HTMLAudioElements are
  // released.
  try { broadcastFxOutput?.disconnect() } catch { /* ignore */ }
  try { broadcastFxInput?.disconnect() } catch { /* ignore */ }
  try { preampNode?.disconnect() } catch { /* ignore */ }
  try { analyserNode?.disconnect() } catch { /* ignore */ }
  try { enhanceOutput?.disconnect() } catch { /* ignore */ }
  stereoWidth?.dispose()
  stereoMeter?.dispose()
  try { chainTail?.disconnect() } catch { /* ignore */ }
  for (const f of filterNodes) {
    try { f.disconnect() } catch { /* ignore */ }
  }
  // Null the references so buildChain() rebuilds them next time.
  preampNode = null
  filterNodes = []
  analyserNode = null
  broadcastFxInput = null
  broadcastFxOutput = null
  enhanceOutput = null
  stereoWidth = null
  stereoMeter = null
  chainTail = null
  masterTapped = false
  console.log('[broadcast] chain reset — next attach will rebuild')
}

if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__resetAudio = resetBroadcastChain
}

/** Read N visualizer band amplitudes (0–255) from the analyser, with
 *  log-spaced (octave-style) bucketing across 60 Hz–12 kHz and pink-
 *  noise compensation so the bass bin doesn't permanently dominate.
 *
 *  Music's natural spectral energy decays ~3 dB per octave (pink-noise
 *  distribution), so a naive linear-bucketed analyser gives you the
 *  "left-bar-always-tallest" look. We counter with two corrections:
 *
 *    1. Log-spaced edges: each band covers a fixed number of octaves
 *       instead of a fixed number of Hz.
 *    2. Per-band gain that ramps up with frequency (~3 dB/octave) to
 *       offset the energy decay.
 *
 *  Returns null when no audio chain has been built yet. */
export function getVisualizerBins(numBins: number): Uint8Array | null {
  if (!analyserNode || !audioContext) return null
  const raw = new Uint8Array(analyserNode.frequencyBinCount)
  analyserNode.getByteFrequencyData(raw)

  const sampleRate = audioContext.sampleRate
  const nyquist = sampleRate / 2
  const hzPerBin = nyquist / raw.length

  // Visualizer covers 60 Hz to 12 kHz — 7.6 octaves. Below 60 Hz is
  // sub-bass mud that's mostly irrelevant on small speakers; above
  // 12 kHz is air/sparkle that also tends to spike on transients
  // unhelpfully. 5 bands → ~1.5 octaves each.
  const F_MIN = 60
  const F_MAX = 12000
  const out = new Uint8Array(numBins)
  for (let i = 0; i < numBins; i++) {
    const lo = F_MIN * Math.pow(F_MAX / F_MIN, i / numBins)
    const hi = F_MIN * Math.pow(F_MAX / F_MIN, (i + 1) / numBins)
    const loBin = Math.max(1, Math.floor(lo / hzPerBin))
    const hiBin = Math.min(raw.length, Math.max(loBin + 1, Math.ceil(hi / hzPerBin)))
    let sum = 0, count = 0
    for (let j = loBin; j < hiBin; j++) {
      sum += raw[j]
      count++
    }
    let avg = count > 0 ? sum / count : 0
    // Pink-noise compensation, applied ADDITIVELY in byte-space (the
    // bytes already encode dB, so adding bytes = adding dB; multiplying
    // them was over-shooting and saturating all bars). +1 dB/octave
    // ≈ +3.5 bytes/octave above the bass band.
    const bandCenterOctaves = Math.log2((lo + hi) / 2 / F_MIN)
    avg = Math.min(255, avg + bandCenterOctaves * 3.5)
    // Vocal duck — bands 2 and 3 cover the 470 Hz – 3.6 kHz range
    // where sustained vocal content lives. Without this, singing
    // dominated the visualizer and it stopped feeling beat-aligned.
    // Bands 0, 1 (kick + bass) and 4 (hi-hats / snare snap) carry
    // the rhythm — those stay at full strength. Only applied at the
    // 5-band default; other counts pass through unweighted.
    if (numBins === 5) avg = avg * VOCAL_DUCK[i]
    out[i] = Math.round(avg)
  }
  return out
}

// Per-band visualizer weighting for the default 5-band layout.
// Indices 2/3 (vocal range) attenuated to bias toward rhythm.
const VOCAL_DUCK: readonly number[] = [1.0, 1.0, 0.6, 0.65, 1.0]

/** Read N time-domain samples (0–255, centered on 128) from the
 *  analyser for an oscilloscope-style waveform. Used by the LCD-pill
 *  mini visualizer. Returns null when no audio chain has been built
 *  yet. */
export function getVisualizerWaveform(numSamples: number): Uint8Array | null {
  if (!analyserNode) return null
  // getByteTimeDomainData fills a buffer with `frequencyBinCount` (=
  // fftSize/2) samples; we downsample to `numSamples` so the canvas
  // gets a clean point-per-pixel stride regardless of FFT size.
  const raw = new Uint8Array(analyserNode.frequencyBinCount)
  analyserNode.getByteTimeDomainData(raw)
  if (numSamples >= raw.length) return raw.slice()
  const out = new Uint8Array(numSamples)
  const stride = raw.length / numSamples
  for (let i = 0; i < numSamples; i++) {
    out[i] = raw[Math.floor(i * stride)]
  }
  return out
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}
