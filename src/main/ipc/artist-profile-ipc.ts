/**
 * Artist profile IPC (2026-10-20) — the rebuilt artist page's data. The client
 * and its cache live in ../artist-profile-client.ts; the contract in
 * ../../common/artist-profile.ts.
 *
 *   'artist-profile:get'      (name)  → { ok, state }   the cached profile, no network — instant
 *   'artist-profile:refresh'  (name)  → { ok, state }   one GET (ETag, throttled per artist); answers
 *                                                       when the TEXT is saved. Photos not saved yet
 *                                                       are fetched behind the answer.
 *   'artist-profile:all'      ()      → { ok, states, complete }   every cached profile, for the
 *                                                       page's first frame (renderer/artistPageSeed.ts)
 *   push 'artist-profile:updated' (state)               a photo of that profile just landed on disk
 *   'artist-profile:sync'     (names) → { ok }          the page's artist names: main keeps a copy
 *                                                       of EVERY artist's profile (artist-profile-sync.ts;
 *                                                       first run 30 s later, then every 6 h)
 *   push 'artist-profile:synced' (states)               profiles the sync changed, for the page's memory
 *   'artist-profile:prefetch' (names) → { ok, started } the credited header photos of artists a page
 *                                                       links to (its owned related artists), ahead of a click
 *   'artist-profile:set-member-photo' (artist, member, path | null)
 *                                     → { ok, state } | { ok: false, canceled? , error? }
 *       Jake's own photo of a member. path = a dropped file; null = open a
 *       picker. The picture is normalized to JPEG (long side ≤ 1800 px) with
 *       sips, then PUT to homemini (/api/artist/:name/members/:member/photo),
 *       which face-crops it and keeps it as that member's override. A failure comes back as a readable error the page shows
 *       inline — nothing is saved locally on a failure, so the phone and the
 *       Macs never disagree about whose face is on the tile.
 *   'artist-profile:set-artist-photo' (artist, path | null) / 'artist-profile:clear-artist-photo' (artist)
 *                                     → { ok, state } | { ok: false, canceled?, error? }
 *       Jake's own photo of the ARTIST, and the usual picture back (Brief 275): PUT / DELETE
 *       /api/artist/:name/photo. homemini keeps the pick; the page's header takes it from
 *       the re-read profile at once, and this Mac's other pictures of the artist (the Artists
 *       grid) follow at the next picks pull (artist-photo-picks.ts: launch, then every 3 h).
 *   'artist-extras:all' → { ok, extras }      homemini's extras for every artist, from this Mac's
 *                                             copy (artist-extras-client.ts); push 'artist-extras:synced'
 *   'cover-colours:all' / 'cover-colours:learn'   each cover's colour, measured once (cover-colours.ts)
 *
 * Registered by registerReleaseKindsIpc (its sibling on the artist page), so
 * main/index.ts does not grow. Member photos are saved into the artist-image
 * folder and drawn through the existing artist-image:// protocol.
 */
import { app, BrowserWindow, dialog } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { join, extname, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import type { IpcRegistrar } from '../ipc-register.ts'
import { REFUSED_SENDER } from '../ipc-register.ts'
import { quietWarn } from '../flight-recorder'
import { MOBILE_BACKEND_URL } from './recommendations-ipc.ts'
import { createArtistProfileClient } from '../artist-profile-client.ts'
import { createProfileSync } from '../artist-profile-sync.ts'
import { createArtistExtrasClient } from '../artist-extras-client.ts'
import { createCoverColourStore } from '../cover-colours.ts'
import type { ArtistExtras } from '../../common/artist-extras.ts'

const execP = promisify(execFile)

/** What a person would hand us as a photo (the playlist-cover picker's list). */
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'tiff', 'gif', 'bmp']
const MAX_SOURCE_BYTES = 60 * 1024 * 1024
const MAX_UPLOAD_SIDE = 1800

/** ⚠️ Same folder as getArtistImageDir() in main/index.ts — artist-image:// serves it. */
const artistImageDir = (): string => join(app.getPath('userData'), 'artist-images')

/**
 * A picture file → JPEG bytes (long side ≤ 1800 px), or an error a person can
 * read. sips refusing the file is a refusal here (unlike playlist covers,
 * which keep the raw bytes): only something macOS can open as an image is
 * ever sent to homemini.
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/MemberPhotoPick.swift jpeg(from:)
 * — the phone's copy of these limits (JPEG q88, ≤ 1800 px, 60 MB) and words.
 */
async function normalizeToJpeg(src: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: string }> {
  const ext = extname(src).slice(1).toLowerCase()
  if (!isAbsolute(src) || !IMAGE_EXTS.includes(ext)) return { ok: false, error: 'That is not a picture file (JPEG, PNG, HEIC, WebP…).' }
  const st = await stat(src).catch(() => null)
  if (!st || !st.isFile()) return { ok: false, error: 'That file could not be opened.' }
  if (st.size > MAX_SOURCE_BYTES) return { ok: false, error: 'That picture is too big (over 60 MB).' }
  const dir = await mkdtemp(join(tmpdir(), 'jt-member-photo-'))
  try {
    const out = join(dir, 'photo.jpg')
    let longSide = 0
    try {
      const { stdout } = await execP('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', src], { timeout: 20_000 })
      const dims = [...stdout.matchAll(/pixel(?:Width|Height):\s*(\d+)/g)].map((m) => Number(m[1]))
      longSide = Math.max(0, ...dims)
    } catch (err) {
      quietWarn('artist-profile:sips', '[artist-profile] sips could not read the picture:', err instanceof Error ? err.message : err)
      return { ok: false, error: 'That file could not be read as a picture.' }
    }
    if (longSide <= 0) return { ok: false, error: 'That file could not be read as a picture.' }
    const resize = longSide > MAX_UPLOAD_SIDE ? ['-Z', String(MAX_UPLOAD_SIDE)] : []
    try {
      await execP('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', ...resize, src, '--out', out], { timeout: 30_000 })
    } catch (err) {
      quietWarn('artist-profile:sips', '[artist-profile] sips could not convert the picture:', err instanceof Error ? err.message : err)
      return { ok: false, error: 'That picture could not be converted to JPEG.' }
    }
    const bytes = await readFile(out)
    if (bytes.length === 0) return { ok: false, error: 'That file could not be read as a picture.' }
    return { ok: true, bytes: new Uint8Array(bytes) }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch((err: unknown) =>
      quietWarn('artist-profile:tmp', '[artist-profile] temp cleanup failed:', err instanceof Error ? err.message : err))
  }
}

export function registerArtistProfileIpc(ipc: IpcRegistrar): void {
  const client = createArtistProfileClient({
    baseUrl: MOBILE_BACKEND_URL.replace(/\/audio$/, ''),
    profileDir: join(app.getPath('userData'), 'artist-profiles'),
    photoDir: artistImageDir(),
    warn: (key: string, m: string) => quietWarn(`artist-profile:${key}`, m),
    onUpdate: (state) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('artist-profile:updated', state)
      }
    },
  })

  // homemini's extras for every artist (Top 1000 count, iPods, records not owned, nearest
  // artists: Brief 275), kept on this Mac the same way and on the same turn as the profiles.
  const extras = createArtistExtrasClient({
    baseUrl: MOBILE_BACKEND_URL.replace(/\/audio$/, ''),
    file: join(app.getPath('userData'), 'artist-extras.json'),
    warn: (key: string, m: string) => quietWarn(`artist-extras:${key}`, m),
  })
  const EXTRAS_PUSH = 500
  const syncExtras = async (names: readonly string[]): Promise<void> => {
    const began = Date.now()
    const r = await extras.syncAll(names)
    const changed = Object.entries(r.changed)
    for (let i = 0; i < changed.length; i += EXTRAS_PUSH) {
      const slice: Record<string, ArtistExtras> = Object.fromEntries(changed.slice(i, i + EXTRAS_PUSH))
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('artist-extras:synced', slice)
      }
    }
    console.log(r.unsupported
      ? '[artist-extras] sync: homemini has no batch route yet'
      : `[artist-extras] sync ${r.ok ? 'done' : 'stopped (homemini unreachable)'}: ${names.length} artists, ${changed.length} changed, ${r.same} same, ${r.unavailable} not readable on homemini (kept), ${r.requests} requests, ${Date.now() - began} ms`)
  }

  const sync = createProfileSync({
    sync: async (names) => {
      const r = await client.syncAll(names)
      await syncExtras(names).catch((err: unknown) => quietWarn('artist-extras:sync', `[artist-extras] sync failed: ${err instanceof Error ? err.message : String(err)}`))
      return r
    },
    onChanged: (states) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('artist-profile:synced', states)
      }
    },
  })
  // Each cover's colour, measured by the renderer once and kept (cover-colours.ts).
  const colours = createCoverColourStore({
    file: join(app.getPath('userData'), 'cover-colours.json'),
    warn: (m: string) => quietWarn('cover-colours:save', m),
  })
  app.on('before-quit', () => { sync.stop(); void colours.flush() })

  const nameOf = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 300) : '')
  const namesOf = (v: unknown, max: number): string[] =>
    Array.isArray(v) ? v.slice(0, max).map(nameOf).filter(Boolean) : []

  ipc.handle('artist-profile:get', async (_e, name: unknown) =>
    ({ ok: true, state: await client.read(nameOf(name)) }), { refuse: REFUSED_SENDER })
  ipc.handle('artist-profile:refresh', async (_e, name: unknown) =>
    ({ ok: true, state: await client.refresh(nameOf(name)) }), { refuse: REFUSED_SENDER })

  ipc.handle('artist-profile:all', async () => ({ ok: true, ...(await client.readAll()) }), { refuse: REFUSED_SENDER })
  ipc.handle('artist-profile:sync', async (_e, names: unknown) => { sync.want(namesOf(names, 20_000)); return { ok: true } }, { refuse: REFUSED_SENDER })
  ipc.handle('artist-profile:prefetch', async (_e, names: unknown) => ({ ok: true, ...(await client.prefetchHeroes(namesOf(names, 20))) }), { refuse: REFUSED_SENDER })

  ipc.handle('artist-extras:all', async () => ({ ok: true, extras: await extras.all() }), { refuse: REFUSED_SENDER })
  ipc.handle('cover-colours:all', async () => ({ ok: true, colours: await colours.all() }), { refuse: REFUSED_SENDER })
  ipc.handle('cover-colours:learn', async (_e, entries: unknown) => ({ ok: true, changed: await colours.learn(entries) }), { refuse: REFUSED_SENDER })

  ipc.handle('artist-profile:set-member-photo', async (event, artist: unknown, member: unknown, path: unknown) => {
    const a = nameOf(artist)
    const m = nameOf(member)
    if (!a || !m) return { ok: false, error: 'No member to set a photo for.' }
    let src = typeof path === 'string' && path ? path : ''
    if (!src) {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options = {
        title: `Choose a photo of ${m}`,
        properties: ['openFile' as const],
        filters: [{ name: 'Images', extensions: IMAGE_EXTS }],
      }
      const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true }
      src = res.filePaths[0]
    }
    const jpeg = await normalizeToJpeg(src)
    if (!jpeg.ok) return { ok: false, error: jpeg.error }
    return client.putMemberPhoto(a, m, jpeg.bytes)
  }, { refuse: REFUSED_SENDER })

  // Brief 275: the artist page's ••• menu. path = a file; null = open a picker.
  ipc.handle('artist-profile:set-artist-photo', async (event, artist: unknown, path: unknown) => {
    const a = nameOf(artist)
    if (!a) return { ok: false, error: 'No artist to set a photo for.' }
    let src = typeof path === 'string' && path ? path : ''
    if (!src) {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options = {
        title: `Choose a photo of ${a}`,
        properties: ['openFile' as const],
        filters: [{ name: 'Images', extensions: IMAGE_EXTS }],
      }
      const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true }
      src = res.filePaths[0]
    }
    const jpeg = await normalizeToJpeg(src)
    if (!jpeg.ok) return { ok: false, error: jpeg.error }
    return client.setArtistPhoto(a, jpeg.bytes)
  }, { refuse: REFUSED_SENDER })
  ipc.handle('artist-profile:clear-artist-photo', async (_e, artist: unknown) => {
    const a = nameOf(artist)
    if (!a) return { ok: false, error: 'No artist to set a photo for.' }
    return client.setArtistPhoto(a, null)
  }, { refuse: REFUSED_SENDER })
}
