/**
 * Refresh File Sizes (Brief 016): measure each track's audio file on
 * disk. Main measures; the renderer applies the differences with
 * UPDATE_TRACKS, so the normal save-library writes them.
 *
 * Two bugs this replaced (2026-10-12):
 *  - stat() followed the offload symlinks to the empty `.jt-streamed`
 *    sentinel and recorded 0 bytes for every streamed track (169 that
 *    day). A streamed track's bytes live on homemini; it keeps the size
 *    it was imported with.
 *  - main wrote library.json itself and stamped the write as its own, so
 *    the renderer never reloaded, and its next save-library put every
 *    old size back. 1,255 local files carried a stale size that day.
 *
 * A tag write (Brief 020, per edit or batch) also changes the bytes
 * `audioFingerprint` hashes (the first 256 KB, where an m4a's moov and
 * an mp3's ID3 sit), so those callers re-measure the fingerprint too.
 * A stale one lets verifyAndHealTracks relink the track to any other
 * file that still has the old bytes.
 */

import { fileVersion } from './audio-file-version.ts'
import { toSongId } from './song-id.ts'

export interface MeasuredFileSize {
  id: number
  fileSize: number
  /** Present only when the caller asked for fingerprints. */
  audioFingerprint?: string
  /** The file's `?v=` (audio-file-version.ts), when the stat had an mtime. */
  fileVersion?: string
}

export interface FileSizeScan {
  /** Every regular file measured, whether or not its size changed. */
  measured: MeasuredFileSize[]
  /** How many measured sizes differ from the list that was scanned. */
  stale: number
  /** Symlinks (offloaded to homemini): not measured, size kept. */
  streamed: number
  /** No file at the path (evicted, or gone): not measured, size kept. */
  missing: number
}

type LstatLike = (path: string) => Promise<{ size: number; mtimeMs?: number; isFile(): boolean; isSymbolicLink(): boolean }>
type FingerprintFn = (absPath: string, durationMs: number) => Promise<string | null>

export interface FileSizeProgress {
  scanned: number
  refreshed: number
  total: number
}

export async function measureLibraryFileSizes(
  tracks: ReadonlyArray<{ id?: unknown; path?: unknown; fileSize?: unknown; duration?: unknown }>,
  toAbsolute: (colonPath: string) => string,
  shouldMeasure: (absPath: string) => boolean,
  lstat: LstatLike,
  onProgress?: (p: FileSizeProgress) => void,
  fingerprint?: FingerprintFn,
): Promise<FileSizeScan> {
  const scan: FileSizeScan = { measured: [], stale: 0, streamed: 0, missing: 0 }
  let scanned = 0
  const report = () => onProgress?.({ scanned, refreshed: scan.stale, total: tracks.length })
  for (const t of tracks) {
    const colonPath = String(t.path || '')
    const id = toSongId(t.id)
    if (!colonPath || id === null) continue
    const abs = toAbsolute(colonPath)
    scanned++
    if (shouldMeasure(abs)) {
      let s: Awaited<ReturnType<LstatLike>> | null = null
      try {
        s = await lstat(abs)
      } catch {
        scan.missing++
      }
      if (s?.isSymbolicLink()) scan.streamed++
      else if (s && !s.isFile()) scan.missing++
      else if (s) {
        const entry: MeasuredFileSize = { id, fileSize: s.size }
        const fp = fingerprint ? await fingerprint(abs, Number(t.duration) || 0) : null
        if (fp) entry.audioFingerprint = fp
        if (typeof s.mtimeMs === 'number' && Number.isFinite(s.mtimeMs)) entry.fileVersion = fileVersion({ mtimeMs: s.mtimeMs, size: s.size })
        scan.measured.push(entry)
        if (Number(t.fileSize) !== s.size) scan.stale++
      }
    }
    if (scanned % 200 === 0) report()
  }
  report()
  return scan
}

/** UPDATE_TRACKS entries for the measured values that differ from the
 *  tracks the renderer holds now (not the disk copy main scanned). */
export function measuredFileUpdates(
  tracks: ReadonlyArray<{ id: number; fileSize?: number; audioFingerprint?: string }>,
  measured: ReadonlyArray<MeasuredFileSize>,
): Array<{ id: number; field: 'fileSize' | 'audioFingerprint'; value: string }> {
  const current = new Map(tracks.map((t) => [t.id, t]))
  const updates: Array<{ id: number; field: 'fileSize' | 'audioFingerprint'; value: string }> = []
  for (const m of measured) {
    const t = current.get(m.id)
    if (!t) continue
    if (t.fileSize !== m.fileSize) updates.push({ id: m.id, field: 'fileSize', value: String(m.fileSize) })
    if (m.audioFingerprint && t.audioFingerprint !== m.audioFingerprint) {
      updates.push({ id: m.id, field: 'audioFingerprint', value: m.audioFingerprint })
    }
  }
  return updates
}
