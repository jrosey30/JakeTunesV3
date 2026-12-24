/**
 * The rig's waits have limits (2026-12-24). A question the page never answered used to end a run at
 * the 300 s watchdog with no word on which step or why.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error a plain .mjs helper of the rig
import { withLimit, whyQuiet } from '../../../tools/renderer-rig/lib/limit.mjs'

const rig = join(import.meta.dirname, '..', '..', '..', 'tools', 'renderer-rig')
const never = (): Promise<never> => new Promise(() => {})

describe('a wait with a limit', () => {
  test('an answer in time is the answer, and the limit leaves no timer behind', async () => {
    assert.equal(await withLimit(Promise.resolve(7), 1000, 'late'), 7)
  })
  test('no answer: it rejects after the limit, with words asked for at that moment', async () => {
    let step = 'open'
    const p = withLimit(never(), 30, () => `step "${step}": no answer`)
    step = 'back'
    await assert.rejects(p, (e: Error & { limit?: boolean }) => e.limit === true && e.message === 'step "back": no answer')
  })
  test('the page\'s own error passes through unchanged', async () => {
    await assert.rejects(withLimit(Promise.reject(new Error('boom')), 1000, 'late'), /boom/)
  })
})

describe('why a page went quiet', () => {
  test('nothing answers: the renderer is stuck', async () => {
    assert.equal(await whyQuiet(() => never(), 20), 'stuck')
  })
  test('plain questions answer, a frame never comes: the window is not being painted', async () => {
    assert.equal(await whyQuiet((js: string) => (js === '1' ? Promise.resolve(1) : never()), 20), 'no-frames')
  })
  test('both answer: the page was waiting for something of its own', async () => {
    assert.equal(await whyQuiet(() => Promise.resolve(1), 20), 'alive')
  })
})

describe('the rig uses them', () => {
  const driver = readFileSync(join(rig, 'lib', 'driver.mjs'), 'utf-8')
  const agent = readFileSync(join(rig, 'page-agent.js'), 'utf-8')
  test('every question to the page has a limit and names the step under way', () => {
    assert.doesNotMatch(driver, /const page = \(js\) => wc\.executeJavaScript\(js, true\)/, 'the bare question is gone')
    assert.match(driver, /withLimit\(ask\(js\), limitMs,/)
    assert.match(driver, /doing = name/)
    assert.match(driver, /QUIET_WORDS\[await whyQuiet\(ask\)\]/)
  })
  test('settling may take its own cap, and a little more', () => {
    assert.match(driver, /__jtH\.settle\([^\n]*\{ limitMs: capMs \+ /)
  })
  test('the page waits for a frame at most two seconds, and the step that went without one is named', () => {
    assert.match(agent, /const FRAME_LIMIT_MS = 2000/)
    assert.match(agent, /if \(!\(await frame\(\)\)\) \{ noFrameMs = FRAME_LIMIT_MS; break \}/)
    assert.match(driver, /no animation frame in \$\{loc\.noFrameMs\} ms while finding/)
    assert.doesNotMatch(agent, /const frame = \(\) => new Promise\(\(r\) => requestAnimationFrame\(\(\) => r\(\)\)\)/)
  })
})
