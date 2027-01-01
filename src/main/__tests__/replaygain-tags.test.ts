import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

// The rules of scripts/replaygain-tags.py. They import nothing but Python's own library.
const SCRIPTS = join(import.meta.dirname, '..', '..', '..', 'scripts')
function py(expr: string): unknown {
  const r = spawnSync('python3', ['-c', `import sys,json,importlib.util as u\ns=u.spec_from_file_location("r",sys.argv[1]);r=u.module_from_spec(s);sys.dont_write_bytecode=True;s.loader.exec_module(r)\nprint(json.dumps(${expr}))`, join(SCRIPTS, 'replaygain-tags.py')], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

test('a loud song is turned down, a quiet one up, to -18 LUFS; the peak is a fraction of full scale', () => {
  assert.deepEqual(py('[r.gain_tag(-8), r.gain_tag(-23.5), r.peak_tag(0), r.peak_tag(-6.0206)]'), ['-10.00 dB', '5.50 dB', '1.000000', '0.500000'])
})

test('an album gets one gain for all its songs, so the steps between them stay', () => {
  const [a, b] = py('(lambda A: [r.wanted_tags(s, A) for s in A])([dict(lufs=-10, peak=-1, seconds=200), dict(lufs=-20, peak=-3, seconds=200)])') as Record<string, string>[]
  assert.equal(a.REPLAYGAIN_ALBUM_GAIN, b.REPLAYGAIN_ALBUM_GAIN)
  assert.equal(a.REPLAYGAIN_ALBUM_GAIN, '-5.40 dB')
  assert.equal(b.REPLAYGAIN_ALBUM_PEAK, a.REPLAYGAIN_TRACK_PEAK)
  assert.notEqual(a.REPLAYGAIN_TRACK_GAIN, b.REPLAYGAIN_TRACK_GAIN)
})

test('a longer song counts for more', () => {
  assert.ok((py('r.album_loudness([(-10, 600), (-20, 60)])') as number) > (py('r.album_loudness([(-10, 60), (-20, 600)])') as number))
})

test('a song with no album is on its own; an album is named by its album artist', () => {
  assert.equal(py('r.album_key(dict(album="", artist="A"))'), null)
  assert.deepEqual(py('r.album_key(dict(album="X ", albumartist="Various", artist="A"))'), ['various', 'x'])
  assert.equal('REPLAYGAIN_ALBUM_GAIN' in (py('r.wanted_tags(dict(lufs=-10, peak=-1), None)') as object), false)
})

test('tagged already means every tag it would write', () => {
  assert.deepEqual(py('[r.already_done(set(r.TRACK_KEYS), False), r.already_done(set(r.TRACK_KEYS), True), r.already_done(set(r.TRACK_KEYS + r.ALBUM_KEYS), True)]'), [true, false, true])
})

test('silence has no loudness to write', () => {
  assert.deepEqual(py('[r.measurable(-99, -99), r.measurable(float("-inf"), 0), r.measurable(None, 0), r.measurable(-14.2, -0.3)]'), [false, false, false, true])
})

test('the real library and every mount need a second yes', () => {
  assert.deepEqual(py('[r.needs_library_ok(p, "/Users/x") for p in ("/Users/x/Music2/JakeTunesLibrary/a.m4a", "/Volumes/iPod/a.m4a", "/Users/x/Music/JakeTunesLibrary/a.m4a", "/Users/x/Desktop/a.m4a", "/Users/x/Music2-copy/a.m4a")]'), [true, true, true, false, false])
})

test('changing anything takes --apply', () => {
  const r = spawnSync('python3', [join(SCRIPTS, 'replaygain-tags.py'), '/Volumes/none/a.m4a', '--apply'], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Nothing was changed/)
})
