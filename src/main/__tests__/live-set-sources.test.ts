/**
 * A Full Set of a show with an offloaded song (2026-12-13, the GTA VI score: 1 of 51 songs
 * was a link to the offload's empty `.jt-streamed`): the merge fetched nothing, ffmpeg
 * decoded an empty file, and the declare said "Full set failed: tool-failed".
 *
 * Now each offloaded song (a link, or an empty file) is fetched from homemini into the
 * merge's scratch dir and merged from there; the library's link is left as it is. A song
 * that can't be fetched fails the merge with one line naming it, and that line, not a
 * generic code, is what the declare shows. Synthetic files only.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LiveSetMergeError, localSourcesForMerge, mergeErrorForRenderer, sourceState } from '../live-set-sources.ts'

async function world(): Promise<{ dir: string; lib: string; scratch: string; sentinel: string; done: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'jt-live-sources-'))
  const lib = join(dir, 'library')
  await mkdir(join(lib, 'F00'), { recursive: true })
  const sentinel = join(lib, '.jt-streamed')
  await writeFile(sentinel, '')
  return { dir, lib, scratch: join(dir, 'scratch'), sentinel, done: () => rm(dir, { recursive: true, force: true }) }
}

test('sourceState: a link to the empty sentinel, an empty file and a dangling link are offloaded; a real file is local', async () => {
  const w = await world()
  try {
    const real = join(w.lib, 'F00', 'real.m4a')
    await writeFile(real, 'audio bytes')
    const linked = join(w.lib, 'F00', 'linked.m4a')
    await symlink(w.sentinel, linked)
    const empty = join(w.lib, 'F00', 'empty.m4a')
    await writeFile(empty, '')
    const dangling = join(w.lib, 'F00', 'dangling.m4a')
    await symlink(join(w.lib, 'nowhere'), dangling)
    const toReal = join(w.lib, 'F00', 'to-real.m4a')
    await symlink(real, toReal)
    assert.equal(await sourceState(real), 'local')
    assert.equal(await sourceState(linked), 'offloaded')
    assert.equal(await sourceState(empty), 'offloaded')
    assert.equal(await sourceState(dangling), 'offloaded')
    assert.equal(await sourceState(toReal), 'local', 'a link to a real file decodes as it is')
    assert.equal(await sourceState(join(w.lib, 'F00', 'absent.m4a')), 'missing')
  } finally { await w.done() }
})

test('an offloaded song is fetched into the scratch dir and merged from there; the library link is untouched', async () => {
  const w = await world()
  try {
    const local = join(w.lib, 'F00', 'one.m4a')
    await writeFile(local, 'song one')
    const linked = join(w.lib, 'F00', 'two.m4a')
    await symlink(w.sentinel, linked)
    const asked: Array<{ id: number; dest: string }> = []
    const got = await localSourcesForMerge([
      { id: 11, title: 'Song 1', artist: 'Test Band', absPath: local, durationMs: 1000 },
      { id: 12, title: 'Song 2', artist: 'Test Band', absPath: linked, durationMs: 1000 },
    ], join(w.scratch, 'fetched'), {
      fetchSong: async (t, dest) => { asked.push({ id: t.id, dest }); await writeFile(dest, 'song two from homemini'); return { ok: true } },
    })
    assert.deepEqual(asked.map((a) => a.id), [12])
    assert.equal(got[0].absPath, local)
    assert.ok(got[1].absPath.startsWith(join(w.scratch, 'fetched')), got[1].absPath)
    assert.ok(got[1].absPath.endsWith('.m4a'), 'keeps the file type')
    assert.equal(await readFile(got[1].absPath, 'utf8'), 'song two from homemini')
    assert.ok((await lstat(linked)).isSymbolicLink(), 'the library entry is still a link')
    assert.equal(await readlink(linked), w.sentinel)
    assert.equal((await readFile(w.sentinel)).length, 0, 'the sentinel is still empty')
  } finally { await w.done() }
})

test('a song that can\'t be fetched fails the merge with one line naming it', async () => {
  const w = await world()
  try {
    const linked = join(w.lib, 'F00', 'two.m4a')
    await symlink(w.sentinel, linked)
    await assert.rejects(
      localSourcesForMerge([{ id: 12, title: 'Song 2', artist: 'Test Band', absPath: linked, durationMs: 1000 }], join(w.scratch, 'fetched'), {
        fetchSong: async () => ({ ok: false, error: 'homemini isn’t answering' }),
      }),
      (err: Error) => {
        assert.equal(err.name, 'LiveSetMergeError')
        assert.match(err.message, /"Song 2"/)
        assert.match(err.message, /homemini isn’t answering/)
        assert.doesNotMatch(err.message, /\//, 'no path in the line')
        return true
      },
    )
  } finally { await w.done() }
})

test('a song with no file at all, or an offloaded one with nothing to fetch it, fails naming it', async () => {
  const w = await world()
  try {
    const linked = join(w.lib, 'F00', 'two.m4a')
    await symlink(w.sentinel, linked)
    await assert.rejects(localSourcesForMerge([{ id: 12, title: 'Song 2', artist: 'B', absPath: linked, durationMs: 1 }], join(w.scratch, 'f'), {}), /"Song 2"/)
    await assert.rejects(localSourcesForMerge([{ id: 13, title: 'Song 3', artist: 'B', absPath: join(w.lib, 'F00', 'gone.m4a'), durationMs: 1 }], join(w.scratch, 'f'), {}), (err: Error) => {
      assert.match(err.message, /"Song 3"/)
      assert.doesNotMatch(err.message, /\//)
      return true
    })
  } finally { await w.done() }
})

test('the declare shows the merge\'s own line; anything else still becomes a safe code', () => {
  assert.equal(mergeErrorForRenderer(new LiveSetMergeError('Couldn’t get "Song 2" from homemini: homemini doesn’t have the file.')), 'Couldn’t get "Song 2" from homemini: homemini doesn’t have the file.')
  assert.equal(mergeErrorForRenderer(new Error('ffmpeg exited with code 1: /Users/someone/Music/x.m4a: Invalid data')), 'tool-failed')
  // A line meant for the user that somehow carries a path still doesn't reach the screen.
  assert.doesNotMatch(mergeErrorForRenderer(new LiveSetMergeError('Couldn’t read /Users/someone/x.m4a')), /\/Users\//)
})

test('the live-set-merge IPC fetches offloaded songs from homemini and sends the merge\'s own line', async () => {
  const src = await readFile(new URL('../ipc/live-sets-ipc.ts', import.meta.url), 'utf8')
  const handler = src.slice(src.indexOf("ipc.handle('live-set-merge'"), src.indexOf("ipc.handle('live-set-cleanup'"))
  assert.match(handler, /fetchSong: \(song, dest\) => fetchSongFromHomemini\(\{ id: song\.id, dest, audioBase: host\.audioBase\(\) \}\)/)
  assert.match(handler, /error: mergeErrorForRenderer\(err\)/)
  assert.doesNotMatch(handler, /safeIpcError/)
})
