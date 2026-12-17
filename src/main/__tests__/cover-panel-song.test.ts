// The sidebar's cover follows the radio (2026-12-16; Jake: "can we also get the
// bottom left to actually be the song playing if on radio?").
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { coverPanelSong } from '../../common/cover-panel-song.ts'

const parked = { id: 1, title: 'Parked', artist: 'A', album: 'Old' }
const onAir = { id: 2, title: 'On Air', artist: 'B', album: 'New', rating: 5 }
const row = { id: 2, title: 'On Air', artist: 'B', album: 'New' }

describe('whose cover the bottom-left square wears', () => {
  it('the radio on: the song on the air, the library\'s own copy of it', () => {
    assert.deepEqual(coverPanelSong({ status: 'on', track: row }, [parked, onAir], parked), { song: onAir, radioOn: true })
  })
  it('a radio song this library does not have still shows, as the station sent it', () => {
    assert.deepEqual(coverPanelSong({ status: 'on', track: row }, [parked], parked), { song: row, radioOn: true })
  })
  it('tuning never shows the paused library song', () => {
    assert.deepEqual(coverPanelSong({ status: 'tuning', track: null }, [parked], parked), { song: null, radioOn: true })
  })
  it('radio off, unreachable or with nothing on: the library\'s song', () => {
    for (const status of ['off', 'unreachable', 'nothing'] as const) {
      assert.deepEqual(coverPanelSong({ status, track: null }, [parked], parked), { song: parked, radioOn: false })
    }
  })
  it('the panel asks it, and reads the parked song nowhere else', () => {
    const src = readFileSync(join(import.meta.dirname, '../../renderer/components/sidebar/AlbumArtPanel.tsx'), 'utf8')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
    assert.match(src, /coverPanelSong\(radio, libState\.tracks, state\.nowPlaying\)/)
    assert.equal(src.match(/state\.nowPlaying/g)?.length, 2, 'the call and its memo key')
  })
})
