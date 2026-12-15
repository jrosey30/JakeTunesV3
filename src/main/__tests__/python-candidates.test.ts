// 2026-12-12: Homebrew moved `python3` to a new 3.15 with no mutagen and no librosa. The app found
// no Python with librosa (audio analysis off) and fell back to bare `python3` for tags, so every
// import and a concert's merged file came out with no names inside (main.log: "No module named
// 'mutagen'", 54 times). The older Homebrew Pythons were still installed, with everything.
import { describe, test } from 'node:test'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { pythonCandidatesMac, choosePythons, parseModuleProbe, MODULE_PROBE } from '../python-candidates.ts'

test('the usual three come first, then every versioned Homebrew Python on the Mac, newest first', () => {
  const kegs = ['python@3.12', 'python@3.14', 'python-tk@3.14', 'python@3.15', 'node']
  const got = pythonCandidatesMac(kegs, (p) => !p.includes('3.12'))
  assert.deepEqual(got, [
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
    '/opt/homebrew/opt/python@3.15/bin/python3.15',
    '/opt/homebrew/opt/python@3.14/bin/python3.14',
  ])
})

test('no Homebrew folder: just the usual three', () => {
  assert.deepEqual(pythonCandidatesMac([], () => true).length, 3)
})

// 2026-12-13: the first Python with librosa (Xcode's 3.9) had no mutagen, so the app picked it
// and every tag write failed with "No module named 'mutagen'". A later Homebrew keg had both.

const ABC = ['/a/python3', '/b/python3', '/c/python3', 'python3']
const has = (table: Record<string, string>) => {
  const asked: string[] = []
  const probe = (cmd: string) => {
    asked.push(cmd)
    const mods = table[cmd] ?? ''
    return { librosa: mods.includes('L'), mutagen: mods.includes('M') }
  }
  return { probe, asked }
}

describe('choosePythons', () => {
  test('a Python with librosa but no mutagen loses to a later one with both, for both jobs', () => {
    const { probe } = has({ '/a/python3': '', '/b/python3': 'L', '/c/python3': 'LM' })
    assert.deepEqual(choosePythons(ABC, probe), { analysis: '/c/python3', tags: '/c/python3' })
  })

  test('the order still decides between two with both, and probing stops at the first', () => {
    const { probe, asked } = has({ '/a/python3': 'LM', '/b/python3': 'LM' })
    assert.deepEqual(choosePythons(ABC, probe), { analysis: '/a/python3', tags: '/a/python3' })
    assert.deepEqual(asked, ['/a/python3'])
  })

  test('no Python has both: analysis takes the first with librosa, tags the first with mutagen', () => {
    const { probe } = has({ '/a/python3': 'M', '/b/python3': 'L', '/c/python3': 'M' })
    assert.deepEqual(choosePythons(ABC, probe), { analysis: '/b/python3', tags: '/a/python3' })
  })

  test('no Python has librosa: tags still get one with mutagen', () => {
    const { probe } = has({ '/b/python3': 'M' })
    assert.deepEqual(choosePythons(ABC, probe), { analysis: null, tags: '/b/python3' })
  })

  test('nothing anywhere: both null (the caller falls back to bare python3 for tags)', () => {
    const { probe } = has({})
    assert.deepEqual(choosePythons(ABC, probe), { analysis: null, tags: null })
  })
})

describe('parseModuleProbe', () => {
  test('reads each line the probe prints', () => {
    assert.deepEqual(parseModuleProbe('mutagen 1\nlibrosa 1\n'), { librosa: true, mutagen: true })
    assert.deepEqual(parseModuleProbe('mutagen 0\nlibrosa 1\n'), { librosa: true, mutagen: false })
  })

  test('a probe cut off after mutagen (librosa timed out) still counts mutagen', () => {
    assert.deepEqual(parseModuleProbe('mutagen 1\n'), { librosa: false, mutagen: true })
  })

  test('nothing printed, or noise: neither', () => {
    assert.deepEqual(parseModuleProbe(''), { librosa: false, mutagen: false })
    assert.deepEqual(parseModuleProbe('Traceback\nlibrosa 2\n'), { librosa: false, mutagen: false })
  })

  const python = ['python3', '/usr/bin/python3'].find((p) => spawnSync(p, ['-c', 'pass']).status === 0)
  test('the probe script runs and prints a line for each module', { skip: python ? false : 'no python3 here' }, () => {
    const run = spawnSync(python!, ['-c', MODULE_PROBE], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stdout, /^mutagen [01]\nlibrosa [01]\n$/)
  })
})
