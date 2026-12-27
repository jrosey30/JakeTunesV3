/**
 * Classify a library path for iPod copy, and name anything that cannot
 * be copied even after a homemini pull (blank tags, no path).
 *
 * Missing local files and NAS symlinks are NOT a refuse — pass-through
 * eviction is supposed to delete the Mac copy once homemini has it.
 * Sync probes those over HTTP before wipe, then stages one file at
 * copy time (ipod-sync-materialize.ts). The library symlink stays.
 *
 * Identity is path + lstat, never title. Do not stat()-follow — a dead
 * NAS target must not hang on SMB.
 */

import { join } from 'path'
import { toSongId } from '../common/song-id.ts'

export type LocalLibraryFileKind = 'ok' | 'no-path' | 'missing' | 'streamed' | 'not-file'

export type LstatLike = (abs: string) => Promise<{
  isSymbolicLink: () => boolean
  isFile: () => boolean
}>

export function colonPathToAbs(colon: string, localMount: string, pathSep: string): string {
  return join(localMount, colon.replace(/:/g, pathSep))
}

export async function classifyLocalLibraryFile(
  colonPath: string | undefined | null,
  opts: { localMount: string; pathSep: string; lstat: LstatLike },
): Promise<LocalLibraryFileKind> {
  const colon = String(colonPath || '').trim()
  if (!colon) return 'no-path'
  const abs = colonPathToAbs(colon, opts.localMount, opts.pathSep)
  try {
    const st = await opts.lstat(abs)
    if (st.isSymbolicLink()) return 'streamed'
    if (!st.isFile()) return 'not-file'
    return 'ok'
  } catch {
    return 'missing'
  }
}

export function formatNamedList(names: string[], max = 8): string {
  const shown = names.slice(0, max)
  const extra = names.length - shown.length
  if (extra > 0) return `${shown.join('; ')} (+${extra} more)`
  return shown.join('; ')
}

export function formatSyncSetFileRefuse(opts: {
  lead: string
  fileless: string[]
  blanks: string[]
  total: number
  nothingVerb: 'sent' | 'wiped'
}): string {
  const parts: string[] = []
  if (opts.blanks.length) parts.push(`${opts.blanks.length} with blank title/artist`)
  if (opts.fileless.length) parts.push(`${opts.fileless.length} with no playable file on this Mac`)
  const lead = `${opts.lead} — ${parts.join(' and ')} in the ${opts.total}-song set. Nothing was ${opts.nothingVerb}.`
  const names = [...opts.blanks, ...opts.fileless]
  if (names.length === 0) return lead
  return `${lead} They are: ${formatNamedList(names)}`
}

export function formatSyncSetStreamedRefuse(streamed: string[], total: number): string {
  return `Activity sync refused — ${streamed.length} of ${total} songs are streamed off the NAS (not downloaded locally). Pin/download them first. Nothing was wiped. They are: ${formatNamedList(streamed)}`
}

/**
 * A refused sync must still record what it LEARNED (2026-08-25).
 *
 * Jake: "it refused 1000 because of cassius??" Four library rows had no audio
 * anywhere — no local file, no NAS copy, homemini 404 — leftovers from a failed
 * 2026-08-07..09 import. The picker chose one, the pull 404'd, and the whole
 * 1000-song set was refused. The REFUSAL is correct: N means N, and a short
 * catalog is how 500 became 486.
 *
 * The defect was that refusing taught the app nothing. `audioMissing` — the
 * flag filterActivityBoardableTracks already drops on — is otherwise stamped
 * only by the POST-sync verifier, which needs a sync that SUCCEEDS. So a ghost
 * blocked every future sync, forever, and could never be flagged. (It also
 * explains why 500 worked and 1000 did not: four dead rows in 9,785 are ~5%
 * likely to be drawn at 500 and ~10% at 1000.)
 *
 * The pull is the ONLY place that learns a track cannot be sourced, so its
 * refusal now carries the dead ids back as verificationUpdates and the renderer
 * flags them. A dead row may cost one sync; it may not cost every sync.
 */
export function formatHomeminiPullRefuse(
  failed: string[],
  total: number,
  opts: { lead?: string; nothingVerb?: string } = {},
): string {
  const lead = opts.lead ?? 'Activity sync refused'
  const nothing = opts.nothingVerb ?? 'Nothing was wiped.'
  return `${lead} — ${failed.length} of ${total} songs could not be pulled from homemini. ${nothing} They are: ${formatNamedList(failed)}`
}

export interface ActivityPullNeeded {
  id: number
  path: string
  label: string
}

export async function classifyActivitySyncTracks(
  tracks: Array<Record<string, unknown>>,
  opts: {
    localMount: string
    pathSep: string
    lstat: LstatLike
    /**
     * Full-library sync only. A track already stamped `audioMissing` has no
     * audio on this Mac, on homemini or on the NAS — re-pulling it 404s and
     * the whole sync refuses, forever, over a handful of dead rows (10 of
     * 10,595 on 2026-09-07). With this on they are reported as
     * `unsourceable` and left out of the set instead of blocking it.
     * The activity paths do NOT pass it: an N-song set must stay exactly N,
     * so there a dead track still refuses the run.
     */
    skipKnownMissing?: boolean
  },
): Promise<{
  blanks: string[]
  fileless: string[]
  streamed: string[]
  missing: string[]
  toPull: ActivityPullNeeded[]
  unsourceable: Array<{ id: number; label: string }>
}> {
  const blanks: string[] = []
  const fileless: string[] = []
  const streamed: string[] = []
  const missing: string[] = []
  const toPull: ActivityPullNeeded[] = []
  const unsourceable: Array<{ id: number; label: string }> = []
  for (const t of tracks) {
    const title = String(t.title || '').trim()
    const artist = String(t.artist || '').trim()
    if (!title || !artist) {
      blanks.push(`id ${t.id}: title=${JSON.stringify(title)} artist=${JSON.stringify(artist)}`)
      continue
    }
    const colon = String(t.path || '')
    const kind = await classifyLocalLibraryFile(colon, opts)
    const label = `${title} — ${artist}`
    if (kind === 'ok') continue
    const id = toSongId(t.id)
    if (opts.skipKnownMissing && t.audioMissing === true) {
      // A blank id is never song 0. Leave the broken row unnamed rather than
      // reporting the first song as gone everywhere.
      if (id !== null) unsourceable.push({ id, label })
      continue
    }
    if (kind === 'streamed' || kind === 'missing') {
      if (id === null) {
        fileless.push(`${label} (no local file: ${colon})`)
        continue
      }
      toPull.push({ id, path: colon, label })
      if (kind === 'streamed') streamed.push(label)
      else missing.push(`${label} (no local file: ${colon})`)
      continue
    }
    if (kind === 'no-path') fileless.push(`${label} (no path)`)
    else fileless.push(`${label} (no local file: ${colon})`)
  }
  return { blanks, fileless, streamed, missing, toPull, unsourceable }
}

export interface ActivityBoardableTrack {
  id: number
  title?: string
  artist?: string
  path?: string
  audioMissing?: boolean
}

export type ActivityUnboardableReason = LocalLibraryFileKind | 'audio-missing'

export async function filterActivityBoardableTracks<T extends ActivityBoardableTrack>(
  tracks: T[],
  opts: { localMount: string; pathSep: string; lstat: LstatLike },
): Promise<{
  kept: T[]
  dropped: Array<{ id: number; title: string; artist: string; reason: ActivityUnboardableReason }>
}> {
  const kept: T[] = []
  const dropped: Array<{ id: number; title: string; artist: string; reason: ActivityUnboardableReason }> = []
  for (const t of tracks) {
    const title = String(t.title || '').trim()
    const artist = String(t.artist || '').trim()
    if (t.audioMissing === true) {
      dropped.push({ id: t.id, title, artist, reason: 'audio-missing' })
      continue
    }
    const kind = await classifyLocalLibraryFile(t.path, opts)
    if (kind === 'ok') kept.push(t)
    else dropped.push({ id: t.id, title, artist, reason: kind })
  }
  return { kept, dropped }
}
