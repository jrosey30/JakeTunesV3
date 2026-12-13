// 2026-12-12: Homebrew moved `python3` to a new 3.15 with no mutagen and no librosa. The app found
// no Python with librosa (audio analysis off) and fell back to bare `python3` for tags, so every
// import and a concert's merged file came out with no names inside (main.log: "No module named
// 'mutagen'", 54 times). The older Homebrew Pythons were still installed, with everything.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pythonCandidatesMac } from '../python-candidates.ts'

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
