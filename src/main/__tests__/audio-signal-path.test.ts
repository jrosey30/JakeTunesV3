/**
 * A lock on what is allowed to touch Jake's music on its way to the speakers.
 *
 * Jake, 2026-08-10, after the muffled-audio night: "it sounds fine but it can
 * go off the rails im worried."
 *
 * He is worried about the right thing. The bug that caused that night was not
 * a stage someone added — it was a stage that had existed for months, called
 * itself "always-on", and had never actually run. Every playback Howl was
 * html5:false, and attachHowlToEq early-returns on those because there is no
 * <audio> element to tap. When an unrelated playback fix flipped those Howls
 * to html5:true, a saturator, a glue compressor, +1.8 dB of makeup and a
 * limiter switched themselves on across the whole library, and nothing in the
 * codebase noticed or could have noticed.
 *
 * That is the class of failure this file exists to catch: not "someone wrote
 * bad DSP" but "the signal path changed and no one meant it to." So this test
 * reads the source and asserts the SHAPE of the graph. It deliberately does
 * not import eq.ts — that module reaches for Howler and a real AudioContext,
 * neither of which exist under `node --test`. Reading the text is the point
 * anyway: the question is what the code is wired to do, not what it does on
 * one run.
 *
 * If this test fails, that is not necessarily a bug — it means the audible
 * path changed. Listen to the result, decide on purpose, and update the
 * allow-list below in the same commit.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dirname, '../../renderer/audio')
const eq = readFileSync(join(SRC, 'eq.ts'), 'utf-8')
const width = readFileSync(join(SRC, 'stereoWidth.ts'), 'utf-8')

/** The body of a top-level `function name(...)` declaration, brace-matched. */
function bodyOf(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `${name}() not found — did it get renamed?`)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1)
  }
  assert.fail(`unbalanced braces in ${name}()`)
}

describe('the music signal path', () => {
  test('buildChain creates only gain, EQ biquads and the analyser', () => {
    // Everything music flows through is built here. A compressor, a
    // waveshaper, a convolver or a delay appearing in this list means
    // something is now processing every song Jake plays.
    const ALLOWED = new Set(['createGain', 'createBiquadFilter', 'createAnalyser'])
    const found = new Set(bodyOf(eq, 'buildChain').match(/create[A-Z]\w+/g) || [])
    const unexpected = [...found].filter(n => !ALLOWED.has(n))
    assert.deepEqual(unexpected, [],
      `new node type(s) in the music path: ${unexpected.join(', ')}. ` +
      'Every song now goes through them. Confirm that is intended, listen to it, then update ALLOWED.')
  })

  test('the Enhance mastering stage stays out of the path', () => {
    // Bypassed, not deleted — the DSP is fine, it just must not be a default
    // that arrives as a side effect of something else. Const-false also lets
    // the bundler drop it from the app entirely.
    assert.match(eq, /const ENHANCE_IN_PATH = false/,
      'ENHANCE_IN_PATH is not const-false — the saturator, glue compressor and limiter are back on Jake\'s music.')
  })

  test('the EQ bands are flat until the user enables EQ', () => {
    // applySettings zeroes every band gain unless currentSettings.enabled.
    // Without this an unrelated default change could bake in a tone curve.
    assert.match(eq, /glide\(f\.gain, currentSettings\.enabled \? \(currentSettings\.bands\[i\] \|\| 0\) : 0\)/,
      'EQ band gains are no longer gated on currentSettings.enabled.')
  })

  test('Howler must not auto-suspend the context that carries html5 music', () => {
    // html5 Howls are MediaElementSource-tapped into this ctx. Howler's
    // auto-suspend only counts html5:false Howls, so it will mute every
    // song 30s after boot. Sliding the volume bar was the user-facing
    // "wake" because a click can resume the ctx.
    assert.match(eq, /Howler\.autoSuspend = false/,
      'Howler.autoSuspend is not pinned false — html5 music will go silent when Howler suspends the shared context')
  })

  test('mix auto-advance cannot leave the HTMLAudioElement at volume 0', () => {
    // Howler's volume()/fade() queue under _playLock and never drain.
    // Mixes promote 24 times without a click. The snap must write the
    // element directly, and Play must resume the graph under the gesture.
    assert.match(eq, /export function snapHowlOutputVolume/,
      'snapHowlOutputVolume missing — mix seams stay silent until the volume slider')
    assert.match(eq, /export function primeAudioGraph/,
      'primeAudioGraph missing — mix Play click never resumes the AudioContext')
    assert.match(bodyOf(eq, 'snapHowlOutputVolume'), /node\.volume = vol/,
      'snapHowlOutputVolume no longer writes HTMLAudioElement.volume')
    assert.match(bodyOf(eq, 'snapHowlOutputVolume'), /!h\._playLock/,
      'snapHowlOutputVolume calls howl.volume() during playLock — that poisons Howler\'s queue')
    assert.match(bodyOf(eq, 'attachHowlToEq'), /audioEl\.volume = 0\.001/,
      'attachHowlToEq binds MediaElementSource at volume 0 — Chromium sticks mute until a gesture')
  })

  test('broadcast FX reach the announcer only, never music', () => {
    // ensureBroadcastFx builds the convolver + a hard compressor for Radio
    // Mode station IDs. One caller, and it takes an HTMLAudioElement — if it
    // ever gets called from buildChain or attachHowlToEq, music inherits a
    // radio-processing chain.
    const callers = (eq.match(/^\s*ensureBroadcastFx\(\)/gm) || []).length
    assert.equal(callers, 1, `ensureBroadcastFx() has ${callers} call sites; only attachAnnouncerToBroadcast may call it.`)
    assert.doesNotMatch(bodyOf(eq, 'buildChain'), /ensureBroadcastFx/, 'broadcast FX wired into the music path')
    assert.doesNotMatch(bodyOf(eq, 'attachHowlToEq'), /ensureBroadcastFx/, 'broadcast FX wired into the music path')
  })
})

// 2027-01-01, Jake: "make stereo width work and take crossfeed out". Width now sits after the EQ, on
// purpose. What it does to the sound is rendered in stereo-width.test.ts; this is the shape.
describe('Stereo Width, the one thing after the EQ', () => {
  test('the song goes straight to the speakers, and width only adds beside it', () => {
    const body = bodyOf(eq, 'buildChain')
    assert.match(body, /tail\.connect\(out\)\s+out\.connect\(audioContext\.destination\)/, 'something sits between the EQ and the speakers')
    assert.match(body, /buildStereoWidth\(audioContext, tail, out\)/)
    assert.match(body, /chainTail = out/, 'a recording no longer gets what is heard')
  })

  test('it is off until a setting says so, and off is not connected', () => {
    assert.match(width, /WIDTH_DEFAULTS: WidthSettings = \{ widthOn: false/)
    assert.equal(width.match(/from\.connect\(/g)?.length, 1)
    assert.match(width, /if \(want\.widthOn\) \{[^}]*\}\s+if \(!connected\) \{ from\.connect\(input\)/)
  })

  test('only the user can change it', () => {
    // A persona, a mixtape or a per-track rule calling it would change Jake's sound by itself.
    const root = join(import.meta.dirname, '../../renderer')
    const callers = readdirSync(root, { recursive: true, encoding: 'utf-8' })
      .filter(f => /\.tsx?$/.test(f) && readFileSync(join(root, f), 'utf-8').includes('setStereoWidth('))
      .map(f => f.split('/').pop()).sort()
    assert.deepEqual(callers, ['App.tsx', 'SettingsModal.tsx', 'eq.ts'])
  })

  test('the level it needs comes off in the preamp, with the EQ on or off', () => {
    assert.match(eq, /\(currentSettings\.enabled \? currentSettings\.preamp : 0\) - eqRoomDb\(currentSettings, EQ_BAND_FREQUENCIES, widthRoomDb\(widthSettings\)\)/)
  })

  test('crossfeed is gone', () => {
    const root = join(import.meta.dirname, '../../renderer')
    const left = readdirSync(root, { recursive: true, encoding: 'utf-8' }).filter(f => /\.tsx?$/.test(f) && /crossfeed/i.test(readFileSync(join(root, f), 'utf-8')))
    assert.deepEqual(left, [])
  })
})
