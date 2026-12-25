/**
 * Dead-track scan and remove must name songs by the song-id rule.
 * Song 0 is a song. A blank id is never that song (common/song-id.ts).
 *
 * 2026-12-25: scan-dead-tracks and remove-dead-tracks mapped every row with
 * `Number(t.id || 0)`. A library row with no id, whose file was missing, was
 * verified as song 0. The scan then listed song 0 as dead even when its file
 * was present, and remove deleted song 0 and kept the broken row.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deadLibraryRows, deadTrackVerifyInputs, keepLiveLibraryRows } from '../dead-track-ids.ts'

const song0 = { id: 0, title: 'New York Telephone Conversation', artist: 'Lou Reed', path: ':ok.m4a', duration: 1000 }
const song1 = { id: 1, title: 'Other', artist: 'Band', path: ':one.m4a', duration: 1000 }
const blank = { title: 'broken row', artist: 'Nobody', path: ':gone.m4a', duration: 1000 }

describe('dead-track ids', () => {
  it('song 0 is verified as song 0; a blank id is not that song', () => {
    const inputs = deadTrackVerifyInputs([song0, blank, { ...song1, id: null }, { ...song1, id: '' }, song1])
    assert.deepEqual(inputs.map((t) => t.id), [0, 1])
    assert.equal(inputs[0].path, ':ok.m4a')
  })

  it('a missing row with no id does not make song 0 look dead', () => {
    const tracks = [song0, blank]
    // The blank row is never verified, so a missing blank cannot put 0 in deadIds.
    assert.deepEqual(deadTrackVerifyInputs(tracks).map((t) => t.id), [0])
    assert.deepEqual(deadLibraryRows(tracks, new Set()).map((t) => t.id), [])
    // If song 0 itself is dead, only that row is named; the blank is not song 0.
    assert.deepEqual(deadLibraryRows(tracks, new Set([0])).map((t) => t.path), [':ok.m4a'])
  })

  it('remove keeps song 0 when only a blank-id row is missing', () => {
    const tracks = [song0, blank]
    const kept = keepLiveLibraryRows(tracks, new Set())
    assert.deepEqual(kept.map((t) => t.path), [':ok.m4a', ':gone.m4a'])
    // A real song 0 removal still leaves the blank row, which is not that song.
    assert.deepEqual(keepLiveLibraryRows(tracks, new Set([0])).map((t) => t.path), [':gone.m4a'])
  })

  it('the scan and remove handlers use the song-id rule, not Number(id || 0)', () => {
    const idx = readFileSync(join(import.meta.dirname, '../index.ts'), 'utf-8')
    const scan = idx.split("ipc.handle('scan-dead-tracks'")[1]?.split("ipc.handle('remove-dead-tracks'")[0] ?? ''
    const remove = idx.split("ipc.handle('remove-dead-tracks'")[1]?.split('prunePlayCache')[0] ?? ''
    assert.match(scan, /deadTrackVerifyInputs\(/, 'scan-dead-tracks does not use the song-id verify inputs')
    assert.match(remove, /deadTrackVerifyInputs\(/, 'remove-dead-tracks does not use the song-id verify inputs')
    assert.doesNotMatch(idx, /Number\(t\.id \|\| 0\)/, 'a dead-track road still turns a blank id into song 0')
    assert.match(scan, /deadLibraryRows\(/, 'scan-dead-tracks still names dead rows with Number(id)')
    assert.match(remove, /keepLiveLibraryRows\(/, 'remove-dead-tracks still drops rows with Number(id)')
  })
})
