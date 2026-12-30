import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDailyMix, playlistFromMix, withDayOfMixes } from '../../renderer/utils/activeMix.ts'

// Brief 281. Jake, 2026-12-30: daily mixes "need to be playlists. nothing else changes."
const src = (p: string): string => readFileSync(new URL(`../../renderer/${p}`, import.meta.url), 'utf8')

describe('daily mixes are playlists', () => {
  it('On Repeat is a playlist already, so its mix is not listed', () => {
    assert.deepEqual([{ id: 'mix-2026-12-30-0' }, { id: 'mix-onrepeat' }, { id: 'vibe-1' }].filter(isDailyMix).map((m) => m.id), ['mix-2026-12-30-0', 'vibe-1'])
  })

  const tracks = [{ id: 9 }, { id: 4 }, { id: 7 }] as never
  const mix = { id: 'mix-daily-0', title: 'Daily Mix 1', subtitle: '', tracks }
  const now = new Date(2026, 11, 30, 12)

  it('saving one makes a playlist of his own: the name, every song, in order', () => {
    assert.deepEqual(playlistFromMix(mix, [], now), { id: `pl-${now.getTime()}`, name: 'Daily Mix 1', trackIds: [9, 4, 7] })
  })

  it('saving it twice makes one; another day under the same name gets the date', () => {
    assert.equal(playlistFromMix(mix, [{ id: 'a', name: 'Daily Mix 1', trackIds: [9, 4, 7] }], now), null)
    const own = [{ id: 'a', name: 'Daily Mix 1', trackIds: [1, 2, 3] }]
    const made = playlistFromMix(mix, own, now)!
    assert.equal(made.name, 'Daily Mix 1 (Dec 30)')
    assert.equal(playlistFromMix(mix, [...own, made], now), null)
  })

  it('a new day takes the old one\'s place, and his own vibe stays in front', () => {
    const m = (id: string) => ({ id, title: id, subtitle: '', tracks: [] })
    assert.deepEqual(withDayOfMixes([m('vibe-1'), m('mix-daily-0')], [m('mix-2')]).map((x) => x.id), ['vibe-1', 'mix-2'])
  })

  it('neither the row nor the page puts a mix under the tape rules', () => {
    for (const f of ['components/MadeForYou.tsx', 'views/MixDetailView.tsx']) {
      assert.doesNotMatch(src(f), /setTapeSession|saveMixtape|preserveOrder/, f)
    }
    assert.match(src('views/MixDetailView.tsx'), /playTrack\(t, tracks, idx, undefined, true\)/, 'a double-click starts at that song')
  })
})
