// The nightly that builds the listening history and the Year in Review facts, at the turn
// of a year (2026-12-29). Two things were wrong the day 2027 began: the history's summary
// was built for 2026 whatever the year was, and the year that had just ended got its last
// build on December 31 at 04:00, twenty hours short. Run here in a scratch home with a
// stand-in node and git that only write down what they were asked.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const repoRoot = join(import.meta.dirname, '..', '..', '..')
const script = join(repoRoot, 'scripts', 'listening-history-nightly.sh')

function run(env: Record<string, string>): { calls: string[][]; log: string; status: number | null } {
  const home = mkdtempSync(join(tmpdir(), 'lh-nightly-'))
  try {
    const bin = join(home, 'bin')
    const wt = join(home, 'checkout')
    const nas = join(home, 'nas')
    mkdirSync(bin, { recursive: true })
    mkdirSync(join(wt, '.git'), { recursive: true })
    mkdirSync(nas, { recursive: true })
    mkdirSync(join(home, 'Library', 'Logs'), { recursive: true })
    mkdirSync(join(home, 'Library', 'Application Support', 'JakeTunes'), { recursive: true })
    const calls = join(home, 'calls.txt')
    // The stand-in node: one line per call, its arguments tab-separated. An inline `-e`
    // program (the NAS copy) is noted by name only.
    writeFileSync(join(bin, 'node'), `#!/bin/bash\nif [ "$1" = "-e" ]; then printf 'inline\\n' >> "${calls}"; exit 0; fi\n(IFS=$'\\t'; printf '%s\\n' "$*") >> "${calls}"\nexit 0\n`)
    writeFileSync(join(bin, 'git'), '#!/bin/bash\nexit 0\n')
    // The stand-in clock: May 2031 for the two things the script asks the date for; the
    // real date for everything else (its log lines).
    writeFileSync(join(bin, 'date'), '#!/bin/bash\ncase "$*" in *+%Y) echo 2031 ;; *+%m) echo 05 ;; *) /bin/date "$@" ;; esac\n')
    chmodSync(join(bin, 'date'), 0o755)
    chmodSync(join(bin, 'node'), 0o755)
    chmodSync(join(bin, 'git'), 0o755)
    const base: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('JT_')))
    const r = spawnSync('/bin/bash', [script], {
      env: { ...base, HOME: home, PATH: `${bin}:/usr/bin:/bin`, JT_NODE: join(bin, 'node'), JT_YIR_WORKTREE: wt, JT_NAS_STATE: nas, ...env },
      encoding: 'utf-8', timeout: 60_000,
    })
    let text = ''
    try { text = readFileSync(calls, 'utf-8') } catch { /* nothing was called */ }
    return {
      calls: text.split('\n').filter(Boolean).map((l) => l.split('\t')),
      log: readFileSync(join(home, 'Library', 'Logs', 'jaketunes-listening-history.log'), 'utf-8'),
      status: r.status,
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

const yearOf = (call: string[]): string | undefined => call[call.indexOf('--year') + 1]
const named = (calls: string[][], name: string): string[][] => calls.filter((c) => c[0]?.endsWith(`/scripts/${name}`))

describe('listening history nightly at the turn of a year', () => {
  test('the history and its summary are built for the year it is, not for 2026', () => {
    const r = run({ JT_YIR_YEAR: '2027', JT_YIR_MONTH: '03' })
    assert.equal(r.status, 0, r.log)
    const history = named(r.calls, 'listening-history.mts')
    assert.equal(history.length, 1)
    assert.ok(history[0]!.includes('--year'), 'the year is passed, not left to the default')
    assert.equal(yearOf(history[0]!), '2027')
  })

  test('outside January only this year is built', () => {
    const r = run({ JT_YIR_YEAR: '2027', JT_YIR_MONTH: '03' })
    assert.deepEqual(named(r.calls, 'year-in-review.mts').map(yearOf), ['2027'])
  })

  test('through January the year that just ended is built too, after this year', () => {
    const r = run({ JT_YIR_YEAR: '2027', JT_YIR_MONTH: '01' })
    assert.equal(r.status, 0, r.log)
    assert.deepEqual(named(r.calls, 'year-in-review.mts').map(yearOf), ['2027', '2026'])
    assert.match(r.log, /built year-in-review-2026\.json/)
    // The copy to the NAS comes after both.
    assert.equal(r.calls[r.calls.length - 1]![0], 'inline')
  })

  test('with no year or month given it asks the clock, in New York', () => {
    const r = run({})
    assert.equal(r.status, 0, r.log)
    assert.equal(yearOf(named(r.calls, 'listening-history.mts')[0]!), '2031')
    assert.deepEqual(named(r.calls, 'year-in-review.mts').map(yearOf), ['2031'])
    const text = readFileSync(script, 'utf-8')
    assert.match(text, /YEAR="\$\{JT_YIR_YEAR:-\$\(TZ=America\/New_York date \+%Y\)\}"/)
    assert.match(text, /MONTH="\$\{JT_YIR_MONTH:-\$\(TZ=America\/New_York date \+%m\)\}"/)
  })
})
