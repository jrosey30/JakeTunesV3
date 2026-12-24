/**
 * Thumbnail freshness. Electron-free so node --test loads it; used by the
 * artwork:// protocol (index.ts) and the 320px pregeneration pass.
 */
import { createHash } from 'crypto'
import { readFile, rename, stat, unlink, utimes, writeFile } from 'fs/promises'
import { join } from 'path'

function artHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function sidecarPath(thumbPath: string): string {
  return `${thumbPath}.src`
}

// ── Thumbnail freshness (2026-10-19) ──────────────────────────────────────
// Jake on workmini: Nirvana / Paul McCartney / Rush posters "has to be the
// same eye for eye". The poster jpgs were byte-identical to the laptop's, but
// workmini kept serving 320px thumbs generated on Jul 10 from the covers those
// posters replaced on Sep 2: a thumb was used whenever it EXISTED. Replaced
// art only swept thumbs on the machine that replaced it (invalidateArtBytes);
// art that arrived by copy (deploy rsync, the replica poster mirror) never
// did. The laptop had the same bug for Geese "Getting Killed Again" (thumbs
// Oct 8, poster Oct 12). Rule: a thumb is good only if it was written after
// its source art LANDED on this disk. ctime, not just mtime, because a copy
// that preserves the poster's original mtime can't fake its own ctime.
//
// 2026-12-24: timestamps alone are not enough. Some filesystems leave mtime
// and ctime unchanged across an overwrite, so a thumb stamped with the old
// art's landed time still looks fresh. A thumb also records the hash of the
// bytes it was built from; a mismatch is stale even when the clock did not
// move. A thumb with no recorded hash is stale and rebuilt once.
export async function thumbIsFresh(thumbPath: string, fullPath: string): Promise<boolean> {
  try {
    const [t, f] = await Promise.all([stat(thumbPath), stat(fullPath)])
    if (t.mtimeMs < Math.max(f.mtimeMs, f.ctimeMs)) return false
    const recorded = (await readFile(sidecarPath(thumbPath), 'utf8')).trim()
    return recorded === artHash(await readFile(fullPath))
  } catch {
    return false
  }
}

// ── A thumb carries the moment its art landed (2026-11-30) ────────────────
// A thumb used to be stamped with the time its write FINISHED, and the write is
// detached from the request that built it. Art replaced between the build's
// read and that write's rename then looked older than a thumb made from the
// art it replaced, and `>=` above served the old picture for good (the
// album-art test's "poster-v1" for "poster-v2" under load 15). So the builder
// asks when the art landed BEFORE it reads the bytes (`artLandedAt`), and the
// thumb is written with exactly that time as its mtime (`writeThumbAtomic`).
// Art unchanged: equal, fresh. Art replaced at any point after that ask: its
// ctime is later, stale, rebuilt. Read after a replacement that came before
// the ask: built from the new bytes. No timing is involved either way.
// The hash sidecar covers the case where that replacement leaves ctime unmoved.

/** When the art landed on this disk: the time freshness compares a thumb to.
 *  Ask BEFORE reading the art's bytes, never after. */
export async function artLandedAt(fullPath: string): Promise<number> {
  const f = await stat(fullPath)
  return Math.max(f.mtimeMs, f.ctimeMs)
}

/** tmp + rename (a reader racing the write never gets half a JPEG, which a byte
 *  cache would keep serving), with the thumb's mtime set to `landedAt`, the
 *  `artLandedAt` asked before its art was read. `source` is those art bytes:
 *  the sidecar records their hash so a later replace is visible even when the
 *  filesystem does not move mtime or ctime. */
export async function writeThumbAtomic(thumbPath: string, data: Buffer, landedAt: number, source: Buffer): Promise<void> {
  const tmp = `${thumbPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  const srcTmp = `${sidecarPath(thumbPath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await writeFile(tmp, data)
    await stampAtLeast(tmp, landedAt)
    await rename(tmp, thumbPath)
    await writeFile(srcTmp, artHash(source))
    await rename(srcTmp, sidecarPath(thumbPath))
  } catch (err) {
    await unlink(tmp).catch(() => {})
    await unlink(srcTmp).catch(() => {})
    throw err
  }
}

/** utimes takes seconds as a double, which can land a fraction of a
 *  microsecond under the time asked: the thumb would then never be fresh and
 *  be rebuilt on every cold read. Nudge up to the first time that reads back
 *  at or past `ms`: at most a microsecond late, far under any real replace. */
async function stampAtLeast(path: string, ms: number): Promise<void> {
  const now = new Date()
  for (let us = 0; us <= 8; us++) {
    await utimes(path, now, ms / 1000 + us / 1e6)
    if ((await stat(path)).mtimeMs >= ms) return
  }
  throw new Error(`could not stamp ${path} at ${ms}`)
}

/** The cached thumb's bytes, or a throw when it's missing or older than its art
 *  (the caller then regenerates from the full image and overwrites it). */
export async function readFreshThumb(thumbPath: string, fullPath: string): Promise<Buffer> {
  if (!(await thumbIsFresh(thumbPath, fullPath))) throw new Error('thumb missing or older than its art')
  return readFile(thumbPath)
}

/** Art files whose 320px thumb is missing or stale — the pregeneration list. */
export async function thumbsToBuild(artDir: string, thumbDir: string, arts: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const f of arts) {
    if (!/^[^.].*\.jpg$/.test(f)) continue
    if (!(await thumbIsFresh(join(thumbDir, f.replace(/\.jpg$/, '_320.jpg')), join(artDir, f)))) out.push(f)
  }
  return out
}
