import { recordingKey } from '../common/sample-identity.ts'

type Provider = 'apple' | 'deezer'
export type SamplePreviewResult =
  | { ok: true; bytes: Uint8Array; alternate?: true }
  | { ok: false; reason: 'missing' | 'timeout' | 'unavailable' }

// The renderer can play a cross-origin URL with <audio> even when it cannot
// read the bytes for comparison. Resolve a fresh clip here, never a URL from
// the renderer. In particular, Deezer signs these links with an expiry.
function clipUrl(raw: unknown, provider: Provider): URL | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 8192) return
  let url: URL
  try { url = new URL(raw) } catch { return }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return
  const allowed = provider === 'apple'
    ? /^audio(?:-ssl)?\.itunes\.apple\.com$/
    : /^cdn[st]?-preview(?:-[a-z0-9])?\.dzcdn\.net$/
  return allowed.test(url.hostname) ? url : undefined
}

// Check the decoded stream too. Content-Length can be absent or describe
// compressed bytes. The enclosing request aborts unread bodies on every exit.
async function read(url: URL, signal: AbortSignal, audio: boolean): Promise<Uint8Array> {
  signal.throwIfAborted()
  const res = await fetch(url, { signal, redirect: 'error', credentials: 'omit' })
  const cap = audio ? 10 * 1024 * 1024 : 512 * 1024
  if (res.status !== 200 || res.redirected || !res.body || Number(res.headers.get('content-length')) > cap) {
    throw new Error('Preview response unavailable')
  }
  const type = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (audio && type && !type.startsWith('audio/') && type !== 'application/octet-stream') {
    throw new Error('Unexpected preview response')
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    signal.throwIfAborted()
    if (done) break
    length += value.byteLength
    if (length > cap) throw new Error('Preview response too large')
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const part of chunks) { bytes.set(part, offset); offset += part.length }
  return bytes
}

async function searchClips(query: string | readonly number[], key: string, provider: Provider, signal: AbortSignal): Promise<URL[] | null> {
  const apple = provider === 'apple'
  let search: URL
  if (typeof query === 'string') {
    search = new URL(apple ? 'https://itunes.apple.com/search?entity=song' : 'https://api.deezer.com/search')
    search.searchParams.set(apple ? 'term' : 'q', query)
    search.searchParams.set('limit', '25')
  } else {
    search = new URL('https://itunes.apple.com/lookup')
    search.searchParams.set('id', query.join(','))
    search.searchParams.set('country', 'US')
  }
  const data = JSON.parse(new TextDecoder().decode(await read(search, signal, false)))
  const rows = apple ? data?.results : data?.data
  if (!Array.isArray(rows)) return null
  // Different releases can contain different excerpts. Try only one
  // additional edition on demand. A signed URL change alone is not one.
  const choices: URL[] = []
  // Apple can return editions out of order. Keep only the requested IDs,
  // album first, and still check the recording and URL below.
  const candidates = typeof query === 'string' ? rows.slice(0, 25) : query.map(id => rows.find(row => row?.trackId === id))
  for (const row of candidates) {
    const artist = apple ? row?.artistName : row?.artist?.name
    const title = apple ? row?.trackName : row?.title
    if (typeof artist !== 'string' || typeof title !== 'string' || recordingKey(artist, title) !== key) continue
    const url = clipUrl(apple ? row.previewUrl : row.preview, provider)
    if (!url || choices.some(x => x.pathname === url.pathname)) continue
    choices.push(url)
    if (choices.length === 2) break
  }
  return choices
}

const expo83 = recordingKey('Backyard Heavies', 'Expo 83')
const appleTrackIds = new Map<string, readonly number[]>([
  [recordingKey('Pete Rock & C.L. Smooth', 'The Basement'), [217510046]],
  [recordingKey('George Duke', 'I Love You More'), [1448329028, 429846636]],
])

async function resolvePreview(query: string, key: string, provider: Provider, alternate: boolean, signal: AbortSignal): Promise<SamplePreviewResult> {
  let choices = await searchClips(query, key, provider, signal)
  // Only retry a clean miss. Scepter 12314 is indexed with and without
  // “The”, and as Expo '83. Apple search can also omit known releases.
  const fallback = key === expo83 ? 'Backyard Heavies' : provider === 'apple' ? appleTrackIds.get(key) : undefined
  if (choices?.length === 0 && fallback) {
    const retry = AbortSignal.any([signal, AbortSignal.timeout(1500)])
    try { choices = await searchClips(fallback, key, provider, retry) }
    catch { return { ok: false, reason: retry.aborted ? 'timeout' : 'unavailable' } }
  }
  if (!choices) return { ok: false, reason: 'unavailable' }
  const url = choices[alternate ? 1 : 0]
  if (url) {
    const bytes = await read(url, signal, true)
    // M4A, ID3 or MPEG/ADTS sync. A CDN error page can have an audio MIME
    // type. Web Audio still has to decode the clip and check its duration.
    const mp4 = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
    const sync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
    if (bytes.length < 12 || !(mp4 || id3 || sync)) return { ok: false, reason: 'unavailable' }
    return !alternate && choices.length > 1 ? { ok: true, bytes, alternate: true } : { ok: true, bytes }
  }
  return { ok: false, reason: 'missing' }
}

/** One deadline for search, download and both bodies. A slow first provider
 * must leave time for the other one. Nothing is persisted or imported. */
export async function getSamplePreview(artist: string, title: string, provider: Provider, alternate = false): Promise<SamplePreviewResult> {
  if (typeof alternate !== 'boolean' || (provider !== 'apple' && provider !== 'deezer') || typeof artist !== 'string' || typeof title !== 'string'
    || artist.length > 384 || title.length > 384) return { ok: false, reason: 'missing' }
  const key = recordingKey(artist, title)
  if (!key) return { ok: false, reason: 'missing' }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<SamplePreviewResult>(resolve => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 6500)
  })
  try {
    return await Promise.race([timeout, resolvePreview(artist.trim() + ' ' + title.trim(), key, provider, alternate, controller.signal)])
  } catch {
    return { ok: false, reason: 'unavailable' }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}
