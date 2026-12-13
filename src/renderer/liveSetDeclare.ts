// V5 Live Concert Mode — the declare orchestration, shared by
// AlbumDetailView's button and AlbumsView's context menu.
//
// declare = merge (main process) → enqueue the merged file through the
// EXISTING import queue (id minting, dupe guard, ALAC play-cache prewarm,
// imports-panel UI, App.tsx's onTrackImported → ADD_IMPORTED_TRACKS all
// come free) → register the sidecar entry with the minted track id.
//
// Correlation: the declare waits for its OWN queue item (importOwnFile)
// and takes the track that item imported, by identity. Until 2026-12-13 it
// waited for any imported track whose title+album matched the tags it
// expected, so a file the queue skipped or failed was only noticed after a
// 5-minute wait. That track id is the identity anchor every later
// DESTRUCTIVE step gates on, per the project's identity-not-text rule for
// irreversible ops.

import type { Track, LiveSetEntry } from './types'
import { importOwnFile, removeItem } from './importQueue'
import { registerLiveSet, updateConcertMeta } from './liveSets'
import { verifyLiveSetCompleteness } from './utils/liveSetCompleteness'

export interface DeclareAlbumInput {
  albumKey: string
  name: string
  artist: string
  genre?: string
  year?: string | number
  tracks: Track[]   // the album's tracks in play order (sortAlbumTracks order)
}

// One declare at a time — the merge is CPU/disk heavy and the scratch dir
// is single-tenant (each run wipes it). The UI disables the affordance
// while this is set.
let declareInFlight = false
export function isDeclareInFlight(): boolean {
  return declareInFlight
}

const IMPORT_LANDING_TIMEOUT_MS = 5 * 60 * 1000

export async function declareLiveSet(album: DeclareAlbumInput, opts?: { confirmedComplete?: boolean }): Promise<LiveSetEntry> {
  if (declareInFlight) throw new Error('another live set is already being merged')
  // Jake's rule: Live Mode IF AND ONLY IF the library holds the COMPLETE
  // album. This is the hard gate — both UI surfaces route through here,
  // so a future affordance can't skip it. Two tiers:
  //   incomplete            → always refused (gaps/dupes/count mismatch)
  //   complete, unverified  → the files can't prove the TOTAL (no
  //                           trackCount tags, e.g. vinyl-style rips);
  //                           requires Jake's explicit per-album confirm
  //                           (opts.confirmedComplete), collected by the
  //                           UI's ConfirmDialog — he is the canonical
  //                           source when the files aren't.
  const completeness = verifyLiveSetCompleteness(album.tracks)
  if (!completeness.complete) {
    throw new Error(`incomplete album — ${completeness.reason}`)
  }
  if (!completeness.verifiedTotal && !opts?.confirmedComplete) {
    throw new Error('the files cannot confirm the album\'s total track count — confirm completeness on the album page first')
  }
  declareInFlight = true
  try {
    const res = await window.electronAPI.liveSetMerge(
      album.tracks.map(t => ({
        id: t.id,
        title: t.title || '',
        artist: t.artist || '',
        path: String(t.path || ''),
        durationMs: Number(t.duration) || 0,
      })),
      { name: album.name, artist: album.artist, genre: album.genre, year: album.year },
    )
    if (!res.ok || !res.mergedPath || !res.cues) {
      throw new Error(res.error || 'merge failed')
    }
    const mergedPath = res.mergedPath
    const cues = res.cues
    const totalDurationMs = res.totalDurationMs || cues.reduce((s, c) => s + c.durationMs, 0)

    // Expected tag values — must mirror the tags written in
    // src/main/live-set-merge.ts stage 3 (which reads the title back).
    const expectTitle = `${album.name} — Full Set`

    // quiet: the merged file is a concert, not songs — no "rides the next
    // Activity Sync" landing toast for it. Each merge run writes its own
    // file (live-set-merge.ts fullSetFileName), so the queue's
    // once-per-session path guard can't skip a second declare's file.
    const settled = importOwnFile(mergedPath, 'alac', { quiet: true })
    let timer: number | undefined
    const backstop = new Promise<'late'>((resolve) => { timer = window.setTimeout(() => resolve('late'), IMPORT_LANDING_TIMEOUT_MS) })
    const item = await Promise.race([settled, backstop]).finally(() => window.clearTimeout(timer))
    const mergedTrack = item !== 'late' && item?.status === 'done' ? item.track : undefined
    if (!mergedTrack) {
      // An item that ended leaves nothing behind: no Retry row that would
      // import a concert with no show, and no scratch file. One still running
      // after the backstop keeps its file.
      if (item !== 'late') {
        if (item) removeItem(item.uid)
        void window.electronAPI.liveSetCleanup(mergedPath)
      }
      throw new Error(
        item === 'late' ? `"${expectTitle}" didn't finish importing in time.`
        : item === null ? `"${expectTitle}" didn't go into the import queue.`
        : item.status === 'dupe' && item.dupeReason === 'in-library' ? `"${expectTitle}" is already in the library.`
        : item.status === 'dupe' ? `The import skipped "${expectTitle}".`
        : `"${expectTitle}" didn't import: ${(item.error || 'import failed').replace(/^Error:\s*/i, '')}`,
      )
    }

    const entry: LiveSetEntry = {
      mergedTrackId: mergedTrack.id,
      cues,
      totalDurationMs,
      createdAt: new Date().toISOString(),
    }
    await registerLiveSet(album.albumKey, entry)

    // A new show gets its one poster now: built once from its cover and its
    // grounded words (common/concert-poster.ts). Best effort: a failure never
    // fails the declare, and the show draws its cover whole in the frame instead.
    try {
      const made = await window.electronAPI.ensureConcertPoster(album.albumKey, { band: album.artist, show: album.name, year: album.year })
      if (made.ok && made.fields) await updateConcertMeta(album.albumKey, made.fields)
      else if (!made.ok) console.warn('[live-set] no built poster:', made.error)
    } catch (err) {
      console.warn('[live-set] no built poster:', err instanceof Error ? err.message : err)
    }

    // The import queue COPIED the file into the library farm; the scratch
    // original is now redundant. Path-gated main-side (scratch dir only).
    void window.electronAPI.liveSetCleanup(mergedPath)

    return entry
  } finally {
    declareInFlight = false
  }
}
