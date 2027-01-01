import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { guardStorePermissions } from '../store-permissions.ts'

function asked() {
  let request: (wc: unknown, p: string, cb: (ok: boolean) => void) => void = () => { throw new Error('not set') }
  let check: (wc: unknown, p: string) => boolean = () => { throw new Error('not set') }
  guardStorePermissions({ setPermissionRequestHandler: (h) => { request = h }, setPermissionCheckHandler: (h) => { check = h } })
  return { request: (p: string) => { let got: boolean | null = null; request(null, p, (ok) => { got = ok }); return got }, check: (p: string) => check(null, p) }
}

test('a store page never gets the microphone, the place, the clipboard or a notification', () => {
  const a = asked()
  for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'display-capture', 'openExternal', 'usb', 'midi']) {
    assert.equal(a.request(p), false, p)
    assert.equal(a.check(p), false, p)
  }
  assert.equal(a.request('something-new'), false)
})

test('what the stores use still works: full screen, Copy, sign-in frames, protected playback', () => {
  const a = asked()
  for (const p of ['fullscreen', 'clipboard-sanitized-write', 'storage-access', 'top-level-storage-access', 'mediaKeySystem']) {
    assert.equal(a.request(p), true, p)
    assert.equal(a.check(p), true, p)
  }
})

test('the store window puts the guard on its session before its first page', () => {
  const src = readFileSync(new URL('../store-window.ts', import.meta.url), 'utf8')
  const guard = src.indexOf('guardStorePermissions(wc.session)')
  assert.ok(guard > 0 && guard < src.indexOf('loadURL('), 'guarded first')
})

test('the shipped app can not be started as a bare Node, or told to load code or open a debugger', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(pkg.build.electronFuses, { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false })
})
