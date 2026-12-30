import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDailyMix, playlistFromMix } from '../../renderer/utils/activeMix.ts'

// Brief 281. Jake, 2026-12-30: daily mixes "need to be playlists. nothing else changes."
const src = (p: string): string => readFileSync(new URL(`../../renderer/${p}`, import.meta.url), 'utf8')

describe('daily mixes are playlists', () => {
  it('On Repeat is a playlist already, so its mix is not listed', () => {
    assert.deepEqual([{ id: 'mix-2026-12-30-0' }, { id: 'mix-onrepeat' }, { id: 'vibe-1' }].filter(isDailyMix).map((m) => m.id), ['mix-2026-12-30-0', 'vibe-1'])
  })

  it('saving one makes a playlist of his own: the name, every song, in order', () => {
    const tracks = [{ id: 9 }, { id: 4 }, { id: 7 }] as never
    assert.deepEqual(playlistFromMix({ id: 'mix-1', title: 'Night Drive', subtitle: '', tracks }, 5), { id: 'pl-5', name: 'Night Drive', trackIds: [9, 4, 7] })
  })

  it('neither the row nor the page puts a mix under the tape rules', () => {
    for (const f of ['components/MadeForYou.tsx', 'views/MixDetailView.tsx']) {
      assert.doesNotMatch(src(f), /setTapeSession|saveMixtape|preserveOrder/, f)
    }
    assert.match(src('views/MixDetailView.tsx'), /playTrack\(t, tracks, idx, undefined, true\)/, 'a double-click starts at that song')
  })
})
