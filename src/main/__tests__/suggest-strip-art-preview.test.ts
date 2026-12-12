/**
 * "Suggested for This Playlist" (2026-12-12, Jake: "the album art doesnt show up
 * in playlist recomendations a lot of the time and add song previews for
 * playlist recs too").
 *
 * Covers: the strip only looked in the covers already in memory and never asked
 * for a missing one (8,548 covers on disk, 18 albums truly without one), so a
 * suggestion whose album hadn't been seen yet stayed a ♪. Now a miss is asked for,
 * like the Home shelves do.
 *
 * Previews: a suggestion is a song in the library, with no preview link of its
 * own; ▶ looks one up by artist and title (the strict Deezer match) and plays it
 * on the preview player, never the music player.
 */
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { stripArtMisses } from '../../renderer/utils/playlistSuggestArt.ts'

describe('the suggestion strip asks for covers it does not have', () => {
  const art: Record<string, string> = { 'the cure|||disintegration': 'h1' }
  const artFor = (t: { artist: string; album: string; albumArtist?: string }) =>
    art[`${(t.albumArtist || t.artist).toLowerCase()}|||${t.album.toLowerCase()}`]

  it('lists every suggestion with no cover, by album artist and album', () => {
    const got = stripArtMisses([
      { artist: 'The Cure', album: 'Disintegration' },
      { artist: 'Westside Cowboy', album: 'This Better Be Something Great' },
      { artist: 'Guest', albumArtist: 'Various Artists', album: 'Comp' },
    ], artFor)
    assert.deepEqual(got, [
      { artist: 'Westside Cowboy', album: 'This Better Be Something Great' },
      { artist: 'Various Artists', album: 'Comp' },
    ])
  })

  it('asks once per album, not once per song', () => {
    const got = stripArtMisses([
      { artist: 'A', album: 'X' },
      { artist: 'A', album: 'X' },
    ], artFor)
    assert.equal(got.length, 1)
  })

  it('asks for nothing when every cover is there', () => {
    assert.deepEqual(stripArtMisses([{ artist: 'The Cure', album: 'Disintegration' }], artFor), [])
  })

  it('never asks for a song with no album', () => {
    assert.deepEqual(stripArtMisses([{ artist: 'A', album: '' }], artFor), [])
  })
})

describe('▶ on a library suggestion', () => {
  type Fake = { src: string; currentTime: number; played: number; paused: number; volume: number; volumeAtPlay: number }
  let audio: Fake
  let lookups: Array<[string, string]>
  let answer: { ok: boolean; previewUrl?: string }
  let mod: typeof import('../../renderer/previewPlayer.ts')

  beforeEach(async () => {
    lookups = []
    answer = { ok: true, previewUrl: 'https://cdnt-preview.dzcdn.net/x.mp3' }
    ;(globalThis as Record<string, unknown>).Audio = class {
      src = ''; currentTime = 0; played = 0; paused = 0; volume = 1; volumeAtPlay = -1
      constructor() { audio = this as unknown as Fake }
      addEventListener() {}
      play() { this.played++; this.volumeAtPlay = this.volume; return Promise.resolve() }
      pause() { this.paused++ }
    }
    ;(globalThis as Record<string, unknown>).window = {
      electronAPI: {
        refreshDeezerPreview: async (artist: string, title: string) => { lookups.push([artist, title]); return answer },
      },
    }
    mod = await import(`../../renderer/previewPlayer.ts?fresh=${Math.random()}`)
  })

  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('looks the song up by artist and title and plays what it finds', async () => {
    mod.togglePreviewByName('lib:7', 'Lithium', 'Nirvana')
    assert.equal(mod.getPreviewSnapshot().playingId, 'lib:7', 'shows as playing at once')
    await settle()
    assert.deepEqual(lookups, [['Nirvana', 'Lithium']])
    assert.equal(audio.src, 'https://cdnt-preview.dzcdn.net/x.mp3')
    assert.equal(audio.played, 1)
  })

  it('a second press stops it', async () => {
    mod.togglePreviewByName('lib:7', 'Lithium', 'Nirvana')
    await settle()
    mod.togglePreviewByName('lib:7', 'Lithium', 'Nirvana')
    assert.equal(mod.getPreviewSnapshot().playingId, null)
  })

  it('no preview found: it stops showing as playing and plays nothing', async () => {
    answer = { ok: false }
    mod.togglePreviewByName('lib:8', 'Obscure', 'Nobody')
    await settle()
    assert.equal(mod.getPreviewSnapshot().playingId, null)
    assert.equal(audio.played, 0)
  })

  it("a quick second press is not cancelled by the first clip's load being cut off", async () => {
    // A real <audio>: pausing it while play() is still loading rejects that play().
    let rejectFirst: (() => void) | undefined
    ;(globalThis as Record<string, unknown>).Audio = class {
      src = ''; currentTime = 0; played = 0; paused = 0
      constructor() { audio = this as unknown as Fake }
      addEventListener() {}
      play() {
        this.played++
        return this.played === 1 ? new Promise<void>((_, rej) => { rejectFirst = () => rej(new Error('AbortError')) }) : Promise.resolve()
      }
      pause() { this.paused++; rejectFirst?.() }
    }
    mod = await import(`../../renderer/previewPlayer.ts?fresh=${Math.random()}`)
    mod.togglePreviewByName('lib:1', 'One', 'A')
    await settle()
    mod.togglePreviewByName('lib:2', 'Two', 'B')
    await settle()
    assert.equal(mod.getPreviewSnapshot().playingId, 'lib:2')
    assert.equal(audio.played, 2)
  })

  it('pressing another song while the first is still being looked up plays only the second', async () => {
    mod.togglePreviewByName('lib:1', 'One', 'A')
    mod.togglePreviewByName('lib:2', 'Two', 'B')
    await settle()
    assert.equal(mod.getPreviewSnapshot().playingId, 'lib:2')
    assert.equal(audio.played, 1, 'the first answer arrived too late and was dropped')
  })
})

describe('a preview fades in (2026-12-12: "a slight audio glitch before it does play correctly")', () => {
  // Deezer's clips are cut from the middle of a song: about 30 ms of silence,
  // then the music at full level mid-note, which pops. Measured on three clips.
  let audio: { volume: number; volumeAtPlay: number }
  let mod: typeof import('../../renderer/previewPlayer.ts')

  beforeEach(async () => {
    ;(globalThis as Record<string, unknown>).Audio = class {
      src = ''; currentTime = 0; volume = 1; volumeAtPlay = -1
      constructor() { audio = this }
      addEventListener() {}
      play() { this.volumeAtPlay = this.volume; return Promise.resolve() }
      pause() {}
    }
    ;(globalThis as Record<string, unknown>).window = {
      electronAPI: { refreshDeezerPreview: async () => ({ ok: true, previewUrl: 'https://x.test/a.mp3' }) },
    }
    mod = await import(`../../renderer/previewPlayer.ts?fade=${Math.random()}`)
  })

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('starts silent and is at full level shortly after', async () => {
    mod.playPreview('r:1', 'https://x.test/a.mp3', 'A', 'B')
    assert.equal(audio.volumeAtPlay, 0, 'silent when play starts')
    await wait(mod.PREVIEW_FADE_IN_MS / 2)
    assert.ok(audio.volume > 0 && audio.volume < 1, `rising halfway (${audio.volume})`)
    await wait(mod.PREVIEW_FADE_IN_MS + 60)
    assert.equal(audio.volume, 1)
  })

  it('the by-name preview fades in too', async () => {
    mod.togglePreviewByName('lib:1', 'A', 'B')
    await wait(0)
    assert.equal(audio.volumeAtPlay, 0)
    await wait(mod.PREVIEW_FADE_IN_MS + 60)
    assert.equal(audio.volume, 1)
  })

  it('a second preview restarts the fade from silence', async () => {
    mod.playPreview('r:1', 'https://x.test/a.mp3', 'A', 'B')
    await wait(mod.PREVIEW_FADE_IN_MS + 60)
    mod.playPreview('r:2', 'https://x.test/b.mp3', 'C', 'D')
    assert.equal(audio.volumeAtPlay, 0)
  })
})
