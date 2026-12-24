/**
 * "Use a Photo…" on the artist page (Brief 275 review): the file is the one Jake picks in a
 * dialog the MAIN process opens. The page says which artist and nothing else; a path from the
 * page is never read. Synthetic names only.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pickAndSetArtistPhoto } from '../artist-photo-pick.ts'

function deps(over: { chosen?: string | null; jpeg?: { ok: true; bytes: Uint8Array } | { ok: false; error: string } } = {}) {
  const calls: string[] = []
  return {
    calls,
    d: {
      choose: async (title: string) => { calls.push(`choose:${title}`); return over.chosen === undefined ? '/Users/someone/Pictures/lanterns.jpg' : over.chosen },
      toJpeg: async (path: string) => { calls.push(`jpeg:${path}`); return over.jpeg ?? { ok: true as const, bytes: new Uint8Array([1, 2, 3]) } },
      put: async (artist: string, bytes: Uint8Array) => { calls.push(`put:${artist}:${bytes.length}`); return { ok: true as const, state: 'saved' } },
    },
  }
}

describe('Jake picks the photo; main reads only what he picked', () => {
  test('the dialog names the artist, and the picked file is the one read and sent', async () => {
    const { calls, d } = deps()
    assert.deepEqual(await pickAndSetArtistPhoto('The Lanterns', d), { ok: true, state: 'saved' })
    assert.deepEqual(calls, ['choose:Choose a photo of The Lanterns', 'jpeg:/Users/someone/Pictures/lanterns.jpg', 'put:The Lanterns:3'])
  })
  test('cancelled: nothing is read, nothing is sent', async () => {
    const { calls, d } = deps({ chosen: null })
    assert.deepEqual(await pickAndSetArtistPhoto('The Lanterns', d), { ok: false, canceled: true })
    assert.deepEqual(calls, ['choose:Choose a photo of The Lanterns'])
  })
  test('a file that is not a usable picture: its reason, nothing sent', async () => {
    const { calls, d } = deps({ jpeg: { ok: false, error: 'That file is not a picture.' } })
    assert.deepEqual(await pickAndSetArtistPhoto('The Lanterns', d), { ok: false, error: 'That file is not a picture.' })
    assert.equal(calls.some((c) => c.startsWith('put:')), false)
  })
  test('no artist: no dialog at all', async () => {
    const { calls, d } = deps()
    assert.deepEqual(await pickAndSetArtistPhoto('', d), { ok: false, error: 'No artist to set a photo for.' })
    assert.deepEqual(calls, [])
  })
  test('there is no way to hand it a path', () => {
    assert.equal(pickAndSetArtistPhoto.length, 2, 'the artist and the three things it may do')
  })
})

describe('the wiring', () => {
  const src = join(import.meta.dirname, '..', '..')
  const ipc = readFileSync(join(src, 'main', 'ipc', 'artist-profile-ipc.ts'), 'utf-8')
  const preload = readFileSync(join(src, 'preload', 'index.ts'), 'utf-8')
  test('the handler takes the artist and nothing else from the page', () => {
    const at = ipc.indexOf("ipc.handle('artist-profile:set-artist-photo'")
    const handler = ipc.slice(at, ipc.indexOf("ipc.handle('artist-profile:clear-artist-photo'"))
    assert.match(handler, /async \(event, artist: unknown\) =>/)
    assert.doesNotMatch(handler, /\bpath\b/)
    assert.match(handler, /pickAndSetArtistPhoto\(nameOf\(artist\), \{/)
    assert.match(handler, /dialog\.showOpenDialog/)
  })
  test('the page sends only the artist', () => {
    assert.match(preload, /artistPhotoSet: \(artist: string\): Promise<unknown> => ipcRenderer\.invoke\('artist-profile:set-artist-photo', artist\),/)
  })
})
