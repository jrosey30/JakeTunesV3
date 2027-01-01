/**
 * Nothing on screen names a machine (Brief 283; Jake: "hunt any AI slop"). The one word about the
 * network is "Offline", as on the phone. Read from the source: every string or line of text with a
 * space in it, in the window's own code.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(import.meta.dirname, '../..')
const MACHINE = /homemini|\bNAS\b|\bthe hub\b|iTunesDB|\bthe brain\b/i
/** A protected page (CLAUDE.md, Do Not Touch), waiting for Jake's yes. */
const WAITING = new Set(['renderer/views/DeviceView.tsx'])

/** The sentences in a file that name a machine. Comments and log lines are not on screen. */
export function machineNames(code: string): string[] {
  const s = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*/g, '$1')
  const hits: string[] = []
  for (const m of s.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`|>[^<>{}\n]+</g)) {
    const inner = m[0].slice(1, -1).trim()
    if (!MACHINE.test(inner) || !inner.includes(' ')) continue
    if (/console\.\w+\([^)]*$/.test(s.slice(Math.max(0, m.index - 120), m.index))) continue
    hits.push(inner)
  }
  return hits
}

it('the check finds one', () => {
  assert.equal(machineNames("setNotice('homemini is away')").length, 1)
  assert.equal(machineNames('<p>Can’t reach the hub</p>').length, 1)
  assert.equal(machineNames("console.log('homemini is away'); // homemini is away\nif (x === 'homemini') {}").length, 0)
})
it('no page names a machine', () => {
  const files = globSync('renderer/**/*.{ts,tsx}', { cwd: SRC }).filter((f) => !WAITING.has(f))
  assert.ok(files.length > 200)
  const bad = files.flatMap((f) => machineNames(readFileSync(join(SRC, f), 'utf-8')).map((t) => `${relative('.', f)}: ${t.slice(0, 120)}`))
  assert.deepEqual(bad, [])
})
