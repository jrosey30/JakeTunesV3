/**
 * One song from a Qobuz album (Jake, 2026-12-15: "i want to give myself the
 * option while on qobuz to also download a specific song from an album vs.
 * only the whole album. so something next to the new download button").
 *
 * Songs sits beside Download on an album's page and opens that album's songs
 * next to the page; a click downloads that one by its Qobuz id.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { qobuzSongRows, qobuzSongName, type QobuzListingTrack } from '../../common/qobuz-page.ts'

const src = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
const track = (over: Partial<QobuzListingTrack>): QobuzListingTrack => ({ id: '1', title: 'Song', ...over })

describe('the songs of a Qobuz album', () => {
  it('reads as the record does: number, title, length, in order', () => {
    const rows = qobuzSongRows({ artist: 'The Made Up Band', tracks: [
      track({ id: '11', title: 'Opener', trackNumber: 1, discNumber: 1, durationSec: 215, performer: 'The Made Up Band' }),
      track({ id: '12', title: 'Closer (Live)', trackNumber: 2, discNumber: 1, durationSec: 3725, performer: 'The Made Up Band' }),
    ] })
    assert.deepEqual(rows, [
      { id: '11', number: '1', title: 'Opener', artist: 'The Made Up Band', guest: '', length: '3:35', playable: true },
      { id: '12', number: '2', title: 'Closer (Live)', artist: 'The Made Up Band', guest: '', length: '1:02:05', playable: true },
    ])
  })
  it('numbers a set of more than one disc by disc', () => {
    const rows = qobuzSongRows({ artist: 'A', tracks: [track({ id: '1', trackNumber: 1, discNumber: 1 }), track({ id: '2', trackNumber: 1, discNumber: 2 })] })
    assert.deepEqual(rows.map((r) => r.number), ['1-1', '2-1'])
  })
  it('names the artist of a song that is someone else’s (a compilation, a soundtrack)', () => {
    const [own, other] = qobuzSongRows({ artist: 'Various Artists', tracks: [track({ id: '1', performer: 'various artists' }), track({ id: '2', performer: 'Guest Band' })] })
    assert.equal(own.guest, '')
    assert.equal(other.guest, 'Guest Band')
    assert.equal(other.artist, 'Guest Band')
  })
  it('a song Qobuz can’t send is off, and only then', () => {
    const rows = qobuzSongRows({ artist: 'A', tracks: [track({ id: '1', streamable: false }), track({ id: '2', streamable: true }), track({ id: '3' })] })
    assert.deepEqual(rows.map((r) => r.playable), [false, true, true])
  })
  it('a listing with no numbers, lengths or artist still gives every song a row', () => {
    const rows = qobuzSongRows({ tracks: [track({ id: '1', title: 'One' }), track({ id: '2', title: 'Two' })] })
    assert.deepEqual(rows.map((r) => [r.number, r.length, r.artist]), [['1', '', ''], ['2', '', '']])
  })
  it('is called by its title and artist in Downloads', () => {
    assert.equal(qobuzSongName({ title: 'Opener', artist: 'The Made Up Band' }), 'Opener by The Made Up Band')
    assert.equal(qobuzSongName({ title: 'Opener', artist: '' }), 'Opener')
  })
})

describe('Songs, beside Download', () => {
  const view = src('renderer/views/QobuzStore/QobuzView.tsx')
  const panel = src('renderer/views/QobuzStore/QobuzSongs.tsx')
  const css = src('renderer/views/QobuzStore/qobuz-store.css')
  it('is there for an album only, right after Download', () => {
    assert.match(view, />\{label\}<\/button>\s*\{albumId \? \(\s*<button[^>]*className="qobuz-songs-toggle"/)
    assert.match(view, /const albumId = target\?\.mediaType === 'album' \? target\.id : null/)
  })
  it('opens next to the page, which shrinks: the Qobuz page covers anything drawn over it', () => {
    assert.match(view, /className="qobuz-body"/)
    assert.match(css, /\.qobuz-body \{[^}]*display: flex/)
    assert.match(css, /\.qobuz-body \.store-view-embed \{[^}]*min-width: 0/)
    assert.doesNotMatch(css, /\.qobuz-songs \{[^}]*position: (absolute|fixed)/)
  })
  it('a click queues that one song by its Qobuz id, like any download', () => {
    assert.match(view, /enqueue\(\{ kind: 'id', source: 'qobuz', mediaType: 'track', id: song\.id, desc: qobuzSongName\(song\), artist: song\.artist, title: song\.title \}\)/)
    assert.match(panel, /onClick=\{\(\) => onPick\(song\)\}/)
  })
  it('with no Qobuz account, opening Songs says so (the list could never load)', () => {
    assert.match(view, /const toggleSongs = \(\): void => \{\s*if \(!songsOpen\) \{ setNotConnected\(false\); void connected\(\) \}\s*setSongsOpen\(!songsOpen\)/)
    assert.match(view, /aria-expanded=\{songsOpen\} onClick=\{toggleSongs\}/)
  })
  it('an answer for a page Jake has left is dropped', () => {
    assert.match(panel, /let live = true/)
    assert.match(panel, /return \(\) => \{ live = false \}/)
  })
  it('main answers from the album’s own listing, by a plain id only', () => {
    const main = src('main/streamrip-store/index.ts')
    const at = main.indexOf("ipc.handle('streamrip:qobuz-album-songs'")
    assert.ok(at > 0)
    const body = main.slice(at, at + 900)
    assert.match(body, /isQobuzId/)
    assert.match(body, /qobuzAlbumTrackList\(id, heard\)/)
    assert.match(body, /refuse: REFUSED_SENDER/)
    assert.match(src('preload/index.ts'), /ipcRenderer\.invoke\('streamrip:qobuz-album-songs', albumId\)/)
  })
})
