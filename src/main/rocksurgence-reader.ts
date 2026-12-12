// Rocksurgence Weekly. The private Google Drive folder reaches the NAS by
// Synology Cloud Sync, download-only (2026-12-12), into JakeShared/JakeTunes
// Rocksurgence. A valid Friday is copied from there to this Mac when the NAS
// answers (mirrorRocksurgence), and the shelf reads only the copy here, so the
// NAS is never on its path and the shelf holds away from home. A week is
// immutable; never execute file data or use a renderer-supplied path.
import { constants } from 'node:fs'
import { mkdir, open, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pageKey } from '../common/record-shop-page.ts'

/** Where Cloud Sync puts the folder on the NAS, as every Mac mounts it. */
export const NAS_ROCKSURGENCE_DIR = '/Volumes/JakeShared/JakeTunes Rocksurgence'
const filename = /^rocksurgence-(\d{4}-\d{2}-\d{2})\.json$/
const limit = 32 * 1024
export interface WeeklyPick { artist: string; title: string; year: number; why: string; url: string }
function friday(week: string): boolean {
  const day = new Date(week + 'T12:00:00Z')
  return day.getUTCDay() === 5 && day.toISOString().slice(0, 10) === week
}
function clean(x: unknown, max: number): x is string {
  return typeof x === 'string' && !!x.trim() && x.length <= max && !/[\u0000-\u001f\u007f]/.test(x)
}

export function parseRocksurgenceBatch(raw: string, week: string): WeeklyPick[] {
  const batch = JSON.parse(raw)
  if (!friday(week) || batch?.version !== 1 || batch.week !== week ||
      !Array.isArray(batch.picks) || batch.picks.length !== 5) throw Error('Invalid weekly batch')
  const artists = new Set<string>()
  return batch.picks.map((p: WeeklyPick) => {
    if (!clean(p?.artist, 150) || !clean(p.title, 150) || !clean(p.why, 350) ||
      !Number.isInteger(p.year) || p.year < 2020 || p.year > Number(week.slice(0, 4)) ||
      !clean(p.url, 2048)) throw Error('Invalid song')
    const url = new URL(p.url)
    const key = pageKey({ artist: p.artist.trim(), title: '' })
    if (url.protocol !== 'https:' || url.username || url.password || key === '|' ||
        artists.has(key) || pageKey(p).endsWith('|')) throw Error('Invalid source or duplicate')
    artists.add(key)
    return { artist: p.artist.trim(), title: p.title.trim(), year: p.year, why: p.why.trim(), url: url.href }
  })
}

/** One small regular file, never through a link, or null. */
async function readSmall(path: string): Promise<string | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > limit) return null
    const data = Buffer.alloc(limit + 1)
    const { bytesRead } = await file.read(data, 0, data.length, 0)
    return bytesRead === info.size ? data.toString('utf8', 0, bytesRead) : null
  } finally { await file.close() }
}

/**
 * Copy every valid Friday from the NAS folder that isn't here yet. `source`
 * answers the folder only when the NAS is reachable (the app's breaker: never
 * away from home, never while the mount is slow). A file that doesn't read as a
 * whole valid week (still syncing, broken, a link, too big) is left for the next
 * look. Returns the weeks copied.
 */
export async function mirrorRocksurgence(source: () => Promise<string | undefined>, local: string): Promise<string[]> {
  const root = await source().catch(() => undefined)
  if (!root) return []
  const items = await readdir(root, { withFileTypes: true }).catch(() => [])
  const copied: string[] = []
  for (const item of items) {
    const week = item.isFile() && filename.exec(item.name)?.[1]
    if (!week || !friday(week)) continue
    const target = join(local, item.name)
    if (await stat(target).then(() => true, () => false)) continue
    try {
      const text = await readSmall(join(root, item.name))
      if (text === null) continue
      parseRocksurgenceBatch(text, week)
      await mkdir(local, { recursive: true })
      const tmp = `${target}.${process.pid}.tmp`
      await writeFile(tmp, text)
      await rename(tmp, target)
      copied.push(week)
    } catch {
      console.warn('[rocksurgence] not copied yet:', week)
    }
  }
  return copied
}

export async function readRocksurgence(request: string | undefined, root: string | undefined, now = new Date()) {
  if (!root) return null
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(now)
  const weeks: string[] = []
  for (const item of await readdir(root, { withFileTypes: true })) {
    const week = item.isFile() && filename.exec(item.name)?.[1]
    if (week && friday(week) && week <= today) weeks.push(week)
  }
  weeks.sort().reverse()
  if (request && !weeks.includes(request)) return null
  for (const week of request ? [request] : weeks.slice(0, 4)) {
    try {
      const text = await readSmall(join(root, 'rocksurgence-' + week + '.json'))
      if (text === null) throw Error('Invalid or incomplete file')
      const picks = parseRocksurgenceBatch(text, week)
      return { week, weeks, picks }
    } catch {
      // A partially synced Friday must not blank last week's shelf.
      console.warn('[rocksurgence] Cannot read batch for', week)
    }
  }
  return null
}
