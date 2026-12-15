// The iPod menu's photo (2026-12-13): Apple's photo of a 1st-gen iPod that
// Jake keeps on his own Mac (userData/ipod-menu-photo.webp). The repo is
// public, so the photo is never in it: main reads it at run time, from that
// one place, and hands the page a data URL (the CSP allows data: images).
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, symlinkSync, rmSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readIpodMenuPhoto, ipodMenuPhotoPath, IPOD_MENU_PHOTO_FILE, MAX_PHOTO_BYTES } from '../ipod-menu-photo.ts'

const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(8)])

describe('reading the iPod menu photo', () => {
  let root = ''
  before(() => { root = mkdtempSync(join(tmpdir(), 'ipod-menu-photo-')) })
  after(() => { rmSync(root, { recursive: true, force: true }) })
  const fresh = (name: string): string => { const d = join(root, name); mkdirSync(d); return d }

  it('one file, in the user data folder', () => {
    assert.equal(IPOD_MENU_PHOTO_FILE, 'ipod-menu-photo.webp')
    assert.equal(ipodMenuPhotoPath('/u/data'), '/u/data/ipod-menu-photo.webp')
  })
  it('no file: null (the page stays as it is)', async () => {
    assert.equal(await readIpodMenuPhoto(fresh('none')), null)
  })
  it('a WebP: a data URL of it', async () => {
    const d = fresh('good')
    writeFileSync(join(d, IPOD_MENU_PHOTO_FILE), WEBP)
    assert.equal(await readIpodMenuPhoto(d), `data:image/webp;base64,${WEBP.toString('base64')}`)
  })
  it('a link out of the user data folder is refused', async () => {
    const outside = fresh('outside')
    writeFileSync(join(outside, 'secret.webp'), WEBP)
    const d = fresh('linked')
    symlinkSync(join(outside, 'secret.webp'), join(d, IPOD_MENU_PHOTO_FILE))
    assert.equal(await readIpodMenuPhoto(d), null)
  })
  it('not a picture, a folder, or too big: null', async () => {
    const a = fresh('text')
    writeFileSync(join(a, IPOD_MENU_PHOTO_FILE), 'not a picture at all')
    assert.equal(await readIpodMenuPhoto(a), null)
    const b = fresh('dir')
    mkdirSync(join(b, IPOD_MENU_PHOTO_FILE))
    assert.equal(await readIpodMenuPhoto(b), null)
    const c = fresh('big')
    writeFileSync(join(c, IPOD_MENU_PHOTO_FILE), Buffer.concat([WEBP, Buffer.alloc(MAX_PHOTO_BYTES)]))
    assert.equal(await readIpodMenuPhoto(c), null)
  })
  it('the channel takes nothing from the page: no path ever crosses', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../ipod-menu-photo.ts', import.meta.url), 'utf-8')
    assert.match(src, /ipc\.handle\('ipod-menu-photo:get', async \(\) =>/)
  })
  it('the photo is not in the repo', () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [e.name])
    assert.ok(!walk(join(import.meta.dirname, '..', '..')).some((n) => /ipod-menu-photo\.(webp|jpe?g|png)$/i.test(n)))
  })
})
