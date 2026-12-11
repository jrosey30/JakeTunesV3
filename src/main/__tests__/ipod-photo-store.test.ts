/**
 * The window's copy of the iPod photo covers (renderer/ipodPhotoStore.ts).
 * 2026-12-11: three photos changed on homemini, this Mac's files followed in a
 * minute, and the open window kept the old pictures until a relaunch, because
 * it asked main for each cover once per launch.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createIpodPhotoStore, type IpodPhotoApi } from '../../renderer/ipodPhotoStore.ts'

type Answer = Awaited<ReturnType<NonNullable<IpodPhotoApi['ipodPhotoGet']>>>
const kept = (url: string): Answer => ({ ok: true, shown: 'kept', url })
const settle = () => new Promise<void>((r) => setImmediate(r))

function setUp(first: Record<string, Answer>) {
  const answers = { ...first }
  const gets: string[] = []
  let heard: ((keys: string[]) => void) | null = null
  let subscriptions = 0
  const api: IpodPhotoApi = {
    async ipodPhotoGet(key) { gets.push(key); const a = answers[key]; if (!a) throw new Error('no answer'); return a },
    async ipodPhotoSync() { return { ok: true } },
    onIpodPhotosChanged(cb) { subscriptions++; heard = cb; return () => {} },
  }
  const store = createIpodPhotoStore(() => api)
  let emits = 0
  store.subscribe(() => { emits++ })
  return { answers, gets, store, say: (keys: string[]) => heard!(keys), emits: () => emits, subscriptions: () => subscriptions }
}

describe('the window follows a photo that changes while it is open', () => {
  it('a changed photo shows without a relaunch, and the old one stays up until the new one is here', async () => {
    const t = setUp({ a: kept('old') })
    t.store.want('a')
    await settle()
    assert.equal(t.store.getSnapshot().a?.url, 'old')
    t.answers.a = kept('new')
    t.say(['a'])
    assert.equal(t.store.getSnapshot().a?.url, 'old')
    await settle()
    assert.equal(t.store.getSnapshot().a?.url, 'new')
  })

  it('a removed photo gives way to the drawing', async () => {
    const t = setUp({ a: kept('old') })
    t.store.want('a')
    await settle()
    t.answers.a = { ok: true, shown: 'drawing', url: null }
    t.say(['a'])
    await settle()
    assert.deepEqual(t.store.getSnapshot().a, { shown: 'drawing', url: null })
  })

  it('only covers this window has shown are asked for', async () => {
    const t = setUp({ a: kept('1'), b: kept('2') })
    t.store.want('a')
    await settle()
    t.gets.length = 0
    t.say(['b'])
    await settle()
    assert.deepEqual(t.gets, [])
    t.say(['a', 'b'])
    await settle()
    assert.deepEqual(t.gets, ['a'])
  })

  it('the same answer, or none, redraws nothing', async () => {
    const t = setUp({ a: kept('1') })
    t.store.want('a')
    await settle()
    const before = t.emits()
    const snap = t.store.getSnapshot()
    t.say(['a'])
    await settle()
    delete t.answers.a
    t.say(['a'])
    await settle()
    assert.equal(t.emits(), before)
    assert.equal(t.store.getSnapshot(), snap)
  })

  it('a remount asks nothing again, and main is listened to once', async () => {
    const t = setUp({ a: kept('1'), b: kept('2') })
    t.store.want('a')
    t.store.want('b')
    await settle()
    const asked = t.gets.length
    t.store.want('a')
    await settle()
    assert.equal(t.gets.length, asked)
    assert.equal(t.store.getSnapshot().a?.url, '1')
    assert.equal(t.subscriptions(), 1)
  })
})

describe('the wiring', () => {
  const src = (p: string) => readFileSync(join(import.meta.dirname, '../..', p), 'utf-8')
  it('main sends the keys on the channel the window listens to', () => {
    assert.match(src('main/ipc/ipod-lists-ipc.ts'), /webContents\.send\('ipod-photos-changed', keys\)/)
    assert.match(src('preload/index.ts'), /ipcRenderer\.on\('ipod-photos-changed', handler\)/)
    assert.match(src('renderer/ipodPhotoCovers.ts'), /createIpodPhotoStore\(\(\) => window\.electronAPI\)/)
  })
})
