/**
 * The iPod plays this Mac lost, put back once (Brief 283, 2027-01-01).
 *
 * Until now a launch undid the plays an iPod had brought home for every song that had also finished
 * on this Mac (common/play-counters.ts has the why). Each read-back is still in its iPod's ledger
 * (ipod-roundtrip-ledger.jsonl), so the plays that came home AFTER the saved count was written are
 * known exactly: that count can't hold them. A song that finished on the Mac later may or may not
 * have kept them, and is left alone.
 *
 * Absolute numbers, written down before they are sent (RESTORE_FILE, with what stood before), so a
 * quit halfway sends the same numbers again and never adds twice. Written down seconds after launch,
 * before a song can finish here and hide what its iPod brought; a song that finishes after that
 * counts on top. Done once the library holds them. A ledger that won't read is not an empty one.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJsonAtomic } from './atomic-write.ts'
import { isSongId } from '../common/song-id.ts'

export const RESTORE_FILE = 'ipod-plays-restored.json'
const LEDGER = 'ipod-roundtrip-ledger.jsonl'
const DAY_MS = 86_400_000
/** An iPod whose clock was never set stamps its plays in 1970. */
const CLOCK_SET = Date.UTC(2001, 0, 1)

export interface LedgerRun { when: number; plays: Array<{ id: number; delta: number; lastPlayedMs: number }> }
export interface Counts { playCount: number; lastPlayedAt: number }
interface LibrarySong { id: number; playCount?: unknown; lastPlayedAt?: unknown; dateAdded?: unknown }
export interface RestorePlan { targets: Record<string, Counts>; before: Record<string, Counts>; plays: number }
interface RestoreRecord extends RestorePlan { version: 1; at: string; state: 'pending' | 'done' }

export interface RestoreHost {
  stateDir: string
  library: () => Promise<LibrarySong[]>
  overrides: () => Promise<Record<string, unknown>>
  /** Absolute values for the renderer, which applies and saves them. */
  send: (updates: Array<{ id: number; field: string; value: number }>, summary: { plays: number; tracks: number }) => void
  /** Saves are locked, or this run mustn't write listening data. */
  blocked: () => boolean
}

const countsOf = (t: { playCount?: unknown; lastPlayedAt?: unknown }): Counts =>
  ({ playCount: Number(t.playCount) || 0, lastPlayedAt: Number(t.lastPlayedAt) || 0 })

/** What each song should read, from the ledgers, the library and the overrides. Pure. */
export function planRestore(runs: readonly LedgerRun[], library: readonly LibrarySong[], overrides: Record<string, unknown>): RestorePlan {
  const lost = new Map<number, { plays: number; last: number }>()
  const byId = new Map(library.map((t) => [t.id, t]))
  for (const run of runs) {
    for (const p of run.plays) {
      const t = byId.get(p.id)
      const fields = (overrides[String(p.id)] as { fields?: Record<string, string> } | undefined)?.fields
      if (!t || !fields || fields.playCount === undefined) continue
      if (run.when <= (Number(fields.lastPlayedAt) || 0)) continue
      if ((Date.parse(String(t.dateAdded ?? '')) || 0) > run.when + DAY_MS) continue
      const l = lost.get(p.id) ?? { plays: 0, last: 0 }
      lost.set(p.id, { plays: l.plays + p.delta, last: Math.max(l.last, p.lastPlayedMs > CLOCK_SET ? p.lastPlayedMs : 0) })
    }
  }
  const plan: RestorePlan = { targets: {}, before: {}, plays: 0 }
  for (const [id, l] of lost) {
    const now = countsOf(byId.get(id)!)
    const saved = countsOf((overrides[String(id)] as { fields: Record<string, string> }).fields)
    const target = { playCount: Math.max(now.playCount, saved.playCount + l.plays), lastPlayedAt: Math.max(now.lastPlayedAt, l.last) }
    if (target.playCount === now.playCount && target.lastPlayedAt === now.lastPlayedAt) continue
    plan.targets[String(id)] = target
    plan.before[String(id)] = now
    plan.plays += target.playCount - now.playCount
  }
  return plan
}

/** Not there is empty. Any other failure is not known, and is thrown. */
const orNone = <T>(none: T) => (err: NodeJS.ErrnoException): T => {
  if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return none
  throw err
}

/** Every iPod's read-backs on this Mac. A torn line is skipped. */
export async function readLedgers(stateDir: string): Promise<LedgerRun[]> {
  const pools = await readdir(join(stateDir, 'ipod-pools')).catch(orNone([] as string[]))
  const files = [join(stateDir, LEDGER), ...pools.map((p) => join(stateDir, 'ipod-pools', p, LEDGER))]
  const runs: LedgerRun[] = []
  for (const file of files) {
    for (const line of (await readFile(file, 'utf-8').catch(orNone(''))).split('\n')) {
      if (!line) continue
      try {
        const r = JSON.parse(line) as { when?: string; plays?: LedgerRun['plays'] }
        const when = Date.parse(r.when ?? '')
        if (!Number.isFinite(when) || !Array.isArray(r.plays)) continue
        runs.push({ when, plays: r.plays.filter((p) => isSongId(p?.id) && Number.isInteger(p.delta) && p.delta > 0 && Number.isFinite(p.lastPlayedMs)) })
      } catch { /* a torn line: the run it was part of is not known */ }
    }
  }
  return runs
}

async function readRecord(path: string): Promise<RestoreRecord | null> {
  let raw: string
  try { raw = await readFile(path, 'utf-8') } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  const r = JSON.parse(raw) as RestoreRecord
  if (r?.version !== 1 || !r.targets) throw new Error('not a restore record')
  return r
}

export type RestoreOutcome = 'already' | 'done' | 'sent' | 'planned' | 'nothing' | 'waiting'

/** `planOnly`: write down what to put back and send nothing (the window may not be up yet). */
export async function restoreIpodPlays(host: RestoreHost, planOnly = false): Promise<RestoreOutcome> {
  if (host.blocked()) return 'waiting'
  const path = join(host.stateDir, RESTORE_FILE)
  let record: RestoreRecord | null
  try { record = await readRecord(path) } catch (err) {
    console.warn('[ipod-plays] the restore record would not read, so nothing is restored:', err instanceof Error ? err.message : err)
    return 'waiting'
  }
  if (record?.state === 'done') return 'already'
  const library = await host.library()
  if (library.length === 0) return 'waiting'
  const at = new Date().toISOString()
  if (!record) {
    const [runs, overrides] = [await readLedgers(host.stateDir), await host.overrides()]
    if (runs.length === 0 || Object.keys(overrides).length === 0) return 'nothing'
    const plan = planRestore(runs, library, overrides)
    const empty = Object.keys(plan.targets).length === 0
    record = { version: 1, at, state: empty ? 'done' : 'pending', ...plan }
    await writeJsonAtomic(path, record)
    if (empty) return 'nothing'
  }
  if (planOnly) return 'planned'
  const byId = new Map(library.map((t) => [String(t.id), countsOf(t)]))
  const updates: Array<{ id: number; field: string; value: number }> = []
  const songs = new Set<string>()
  for (const [id, t] of Object.entries(record.targets)) {
    const now = byId.get(id)
    if (!now) continue
    // Still short of it, so not there yet: whatever it gained since is a play of its own.
    const since = Math.max(0, now.playCount - (record.before[id]?.playCount ?? now.playCount))
    if (now.playCount < t.playCount) { updates.push({ id: Number(id), field: 'playCount', value: t.playCount + since }); songs.add(id) }
    if (now.lastPlayedAt < t.lastPlayedAt) { updates.push({ id: Number(id), field: 'lastPlayedAt', value: t.lastPlayedAt }); songs.add(id) }
  }
  if (updates.length === 0) {
    await writeJsonAtomic(path, { ...record, state: 'done', at })
    return 'done'
  }
  host.send(updates, { plays: record.plays, tracks: songs.size })
  return 'sent'
}
