/**
 * The merge's fetch of an offloaded song (2026-12-13): homemini's /audio/:id, the app's
 * resumable download (ipod-prefetch.ts fetchResumable), proven whole against homemini's
 * own audio-identity (size and sha1) before the merge may use it. Fake homemini, made-up bytes.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchSongFromHomemini } from '../live-set-fetch.ts'

const BYTES = Buffer.from('a synthetic song, nothing more')
const SHA1 = createHash('sha1').update(BYTES).digest('hex')
const AUDIO_BASE = 'http://hub.test:3000/audio'

type Identity = Record<string, unknown> | null | 'down'
function homemini(identities: Identity[], body: Buffer = BYTES, audioStatus = 200) {
  const urls: string[] = []
  const fetchImpl = async (url: string): Promise<Response> => {
    urls.push(url)
    if (url.includes('/api/audio-identity')) {
      const next = identities.length > 1 ? identities.shift()! : identities[0]
      if (next === 'down') throw new Error('fetch failed')
      return new Response(JSON.stringify({ ok: true, files: { 42: next === null ? { missing: true } : next } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url === `${AUDIO_BASE}/42`) {
      if (audioStatus !== 200) return new Response('no', { status: audioStatus })
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length), etag: '"e1"' } })
    }
    return new Response('?', { status: 500 })
  }
  return { fetchImpl, urls }
}

async function dir(): Promise<string> { return mkdtemp(join(tmpdir(), 'jt-live-fetch-')) }
const noWait = async (): Promise<void> => {}

test('homemini\'s file, proven by its own size and sha1, lands at the destination and nothing else is left', async () => {
  const d = await dir()
  try {
    const hm = homemini([{ size: BYTES.length, sha1: SHA1, etag: '"e1"' }])
    const dest = join(d, '42.m4a')
    assert.deepEqual(await fetchSongFromHomemini({ id: 42, dest, audioBase: AUDIO_BASE, fetchImpl: hm.fetchImpl, wait: noWait }), { ok: true })
    assert.deepEqual(await readFile(dest), BYTES)
    assert.deepEqual(await readdir(d), ['42.m4a'])
    assert.ok(hm.urls.some((u) => u.startsWith('http://hub.test:3000/api/audio-identity?ids=42')))
  } finally { await rm(d, { recursive: true, force: true }) }
})

test('homemini still hashing: asked again, then fetched', async () => {
  const d = await dir()
  try {
    const hm = homemini([{ pending: true }, { pending: true }, { size: BYTES.length, sha1: SHA1, etag: '"e1"' }])
    assert.deepEqual(await fetchSongFromHomemini({ id: 42, dest: join(d, '42.m4a'), audioBase: AUDIO_BASE, fetchImpl: hm.fetchImpl, wait: noWait }), { ok: true })
  } finally { await rm(d, { recursive: true, force: true }) }
})

test('bytes that aren\'t homemini\'s own file are refused, and nothing lands', async () => {
  const d = await dir()
  try {
    const hm = homemini([{ size: BYTES.length, sha1: 'f'.repeat(40), etag: '"e1"' }])
    const dest = join(d, '42.m4a')
    const r = await fetchSongFromHomemini({ id: 42, dest, audioBase: AUDIO_BASE, fetchImpl: hm.fetchImpl, wait: noWait })
    assert.equal(r.ok, false)
    assert.match((r as { error: string }).error, /sha1/)
    assert.equal(existsSync(dest), false)
    assert.deepEqual(await readdir(d), [])
  } finally { await rm(d, { recursive: true, force: true }) }
})

test('homemini has no file, or isn\'t answering: a plain reason, nothing lands', async () => {
  const d = await dir()
  try {
    const gone = await fetchSongFromHomemini({ id: 42, dest: join(d, 'a.m4a'), audioBase: AUDIO_BASE, fetchImpl: homemini([null]).fetchImpl, wait: noWait })
    assert.deepEqual(gone, { ok: false, error: 'homemini doesn’t have the file' })
    const down = await fetchSongFromHomemini({ id: 42, dest: join(d, 'b.m4a'), audioBase: AUDIO_BASE, fetchImpl: homemini(['down']).fetchImpl, wait: noWait })
    assert.deepEqual(down, { ok: false, error: 'homemini isn’t answering' })
    const hashing = await fetchSongFromHomemini({ id: 42, dest: join(d, 'c.m4a'), audioBase: AUDIO_BASE, fetchImpl: homemini([{ pending: true }]).fetchImpl, wait: noWait })
    assert.deepEqual(hashing, { ok: false, error: 'homemini is still checking its copy' })
    const refused = await fetchSongFromHomemini({ id: 42, dest: join(d, 'd.m4a'), audioBase: AUDIO_BASE, fetchImpl: homemini([{ size: BYTES.length, sha1: SHA1, etag: '"e1"' }], BYTES, 404).fetchImpl, wait: noWait })
    assert.deepEqual(refused, { ok: false, error: 'homemini doesn’t have the file' })
    assert.deepEqual(await readdir(d), [])
  } finally { await rm(d, { recursive: true, force: true }) }
})
