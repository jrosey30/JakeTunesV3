/**
 * The Electron half of "iPod songs stay on this Mac" (2026-11-08): the keep set
 * (ipod-keep-local.ts), the background download (ipod-prefetch.ts), and the
 * Device page's ready check (common/ipod-ready-on-mac.ts). Kept out of index.ts,
 * which is ratcheted.
 *
 *   'ipod-local:check' (planIds) → ReadyOnMac for the plugged-in iPod's plan
 *   'ipod-local:kick'            → re-read the lists and run a download pass now
 *   'ipod-local:fetch-for-sync' (ids, ipodName) → a Sync's own fetch of the songs
 *                                  it needs (ipod-sync-fetch.ts, Brief 263)
 *   'ipod-local:fetch-for-sync-stop' → Stop on the Device page ends that fetch
 *
 * When it runs: 3 minutes after launch, then every 30 minutes; each run re-reads
 * the Top 1000 and every iPod list from homemini first, so a list that changed
 * is picked up on the next run (and at once from the Device page's Wait).
 * Only on the Mac Jake syncs from (not a replica): elsewhere it does nothing.
 */
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IpcRegistrar } from './ipc-register.ts'
import { REFUSED_SENDER } from './ipc-register.ts'
import { withCompanionInit } from './hub-companion.ts'
import { createTop1000Client } from './top1000-client.ts'
import { createIpodListClient } from './ipod-list-client.ts'
import { loadIpodRegistry, resolveIpodState } from './ipod-identity.ts'
import { classifyLocalLibraryFile } from './activity-boardable.ts'
import { activityTrackCanBoard, pickReplacementTracks } from './activity-fill.ts'
import { onCardByRecord, readCardState } from './ipod-activity-engine.ts'
import { LAST_SYNC_MANIFEST_FILE, TSA_SEAL_FILE } from './ipod-swap-sync.ts'
import { offloadReplacementsPath, parseReplacementLog, rawAudioUrl } from './offload-audio.ts'
import { createIpodKeepLocal, keepsRel, prefetchFloorFor, type KeepGate } from './ipod-keep-local.ts'
import {
  afterProbe, decidePrefetch, discardPart, probeAlreadyParked, fetchResumable, nextRefused, OWED_FINGERPRINTS_FILE, owedFingerprints, parseOwedFingerprints, parseRefused, planPrefetch, prefetchLogLine, probeFingerprint, REFUSED_FILE, REFUSED_HOLD_MS, runPrefetchPass, splitRefused, verifyFetched,
  type LocalKind, type MeasuredLanding, type OwedLanding, type PrefetchItem, type PrefetchPassResult, type PrefetchVerdict, type RemoteAnswers,
} from './ipod-prefetch.ts'
import { askAudioIdentity } from './audio-identity.ts'
import { parseEvictionJournal } from './library-eviction.ts'
import { colonPathToAbs } from './activity-boardable.ts'
import { toSongId } from '../common/song-id.ts'
import { measureLibraryFileSizes } from '../common/library-file-sizes.ts'
import type { MaterializeFetchResult } from './ipod-sync-materialize.ts'
import { roomLine, type ReadyOnMac } from '../common/ipod-ready-on-mac.ts'
import { ipodListsCachePath, readListsCache } from './ipod-lists-gather.ts'
import {
  applySupersededReceipts, createKeyedLock, fetchForSync, landingRoomRefusal, parseSupersededReceipts, supersedeReceipt, SUPERSEDED_RECEIPTS_FILE, syncFetchLogLine,
  type SyncFetchOne, type SyncFetchResult,
} from './ipod-sync-fetch.ts'
import { isPending, type IdentityEntry } from './audio-identity.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { songIdsFrom } from '../common/song-id.ts'

export interface IpodLocalHost {
  ipc: IpcRegistrar
  userDataDir: string
  stateDir: string
  /** homemini's base URL (no /audio). */
  baseUrl: string
  /** homemini's /audio base. */
  audioBase: string
  /** true on a replica (workmini, homemini's own app); a throw reads as replica. */
  isReplica: () => Promise<boolean>
  libraryTracks: () => Promise<ReadonlyArray<Record<string, unknown>>>
  /** The library root (the parent of iPod_Control). */
  localMount: () => string
  pathSep: string
  isPlaying: () => boolean
  syncInFlight: () => boolean
  freeBytes: () => Promise<number>
  /** Why this Mac may not hold a library file of its own here, or null (offload-audio.ts localAudioDropRefused). */
  libraryRefused: () => Promise<string | null>
  /** The existing restore path (materializeTrackFromHomemini), handed the verified bytes. */
  materialize: (colon: string, id: number, fetchAudio: (url: string) => Promise<MaterializeFetchResult>) => Promise<{ ok: boolean; error?: string }>
  mount: () => string | null
  /** Is this Mac away from home (nas-route.ts)? */
  isAway: () => Promise<boolean>
  /** The library's 256 KB fingerprint of a file (computeAudioFingerprint). */
  fingerprintOf: (abs: string, durationMs: number) => Promise<string | null>
  /** Hand a landed file's size and fingerprint to the library's normal write (the renderer applies and saves it). */
  tellLibrary: (m: MeasuredLanding) => void
  ineligible: () => Promise<Set<number>>
  log: (msg: string) => void
  warn: (msg: string) => void
  /** Persisted to main.log, never rate-limited: why iPod songs aren't being kept or fetched, once per change. */
  note?: (msg: string) => void
  /** Tests only: the waits between a Sync's fetch rounds (SYNC_FETCH_BACKOFF_MS otherwise). */
  syncFetchBackoffMs?: readonly number[]
}

export interface IpodLocal {
  /** What the eviction routes ask (ipod-keep-local.ts). */
  gate(): Promise<KeepGate>
  /** For sweepOnce: true = keep this F##/file. */
  sweepKeep(): Promise<(rel: string) => boolean>
  /** The stream-convert pass: how many queued songs it may move off this Mac now (for the Device page's room line). */
  sawOffloadable(count: number): void
}

/** null = the downloaded file is the one homemini says it serves (size and whole-file sha1). */
export async function notHomeminisFile(partPath: string, remote: { size: number; sha1: string }): Promise<string | null> {
  const sha1 = createHash('sha1')
  let bytes = 0
  for await (const chunk of createReadStream(partPath)) {
    sha1.update(chunk as Buffer)
    bytes += (chunk as Buffer).byteLength
  }
  if (bytes !== remote.size) return `homemini said ${remote.size} bytes and sent ${bytes}`
  return sha1.digest('hex') === String(remote.sha1).toLowerCase() ? null : 'its sha1 isn’t the one homemini gave for it'
}

/** A request for a copy of a song: homemini hears it is a copy, not someone listening, and gets the companion header. */
export function copyFetchInit(init: RequestInit): RequestInit {
  const headers = new Headers(init.headers)
  headers.set('X-JakeTunes-Purpose', 'copy')   // homemini: a copy, not someone listening
  return withCompanionInit({ ...init, headers }) ?? { ...init, headers }
}

const FIRST_RUN_MS = 3 * 60 * 1000
const EVERY_MS = 30 * 60 * 1000

export function startIpodLocal(host: IpodLocalHost): IpodLocal {
  const top1000 = createTop1000Client({ baseUrl: host.baseUrl, warn: host.warn })
  const lists = createIpodListClient({ baseUrl: host.baseUrl, warn: host.warn })
  const applies = async (): Promise<boolean> => !(await host.isReplica().catch(() => true))
  const keep = createIpodKeepLocal({
    userDataDir: host.userDataDir,
    applies,
    top1000: async () => {
      const r = await top1000.list()
      return r.ok ? [...r.value.list].sort((a, b) => a.rank - b.rank).map((e) => e.id) : null
    },
    lists: async () => (await lists.all())?.map((l) => ({ id: l.id, name: l.name, ids: l.ids })) ?? null,
    registered: async () => new Set((await loadIpodRegistry(host.stateDir)).devices.map((d) => d.id)),
    libraryTracks: host.libraryTracks,
    // homemini's lists as the sidebar last read them: often newer than the keep file (Brief 263).
    cachedListIds: async () => {
      const cached = await readListsCache(ipodListsCachePath(host.stateDir))
      return cached ? cached.flatMap((l) => l.ids) : null
    },
    log: host.log,
    warn: host.note ?? host.warn,
  })
  const note = host.note ?? host.warn
  const syncPartDir = join(host.userDataDir, 'ipod-sync-fetch')
  // A Sync's part files are for that Sync: a quit or crash mid-fetch leaves none behind (review of #466).
  void rm(syncPartDir, { recursive: true, force: true }).catch(() => undefined)
  // One writer per song: the background pass and a Sync's fetch never land the same song at once.
  const songLock = createKeyedLock<number>()
  let offloadable: number | null = null

  const kindOf = async (colon: string): Promise<LocalKind> => {
    const k = await classifyLocalLibraryFile(colon, { localMount: host.localMount(), pathSep: host.pathSep, lstat })
    return k === 'ok' ? 'local' : k === 'streamed' ? 'streamed' : 'missing'
  }

  let running = false
  let lastPass: PrefetchPassResult | null = null
  let lastSkip: string | null = null
  // Said in main.log once per change (2026-11-20: the reason a Sync stalled was never written anywhere).
  let lastNoted: string | null = null

  const reachable = async (): Promise<boolean> => {
    try {
      const res = await fetch(`${host.baseUrl.replace(/\/+$/, '')}/healthz`, withCompanionInit({ signal: AbortSignal.timeout(5000) }))
      return res.ok
    } catch {
      return false
    }
  }

  const fullSha1ByPath = async (): Promise<Map<string, string>> => {
    const out = new Map<string, string>()
    try {
      for (const r of parseReplacementLog(await readFile(offloadReplacementsPath(host.userDataDir), 'utf-8'))) {
        if (r.fullSha1 && /^[0-9a-f]{40}$/i.test(r.fullSha1)) out.set(r.path, r.fullSha1)
      }
    } catch { /* no offload log: fingerprints and sizes carry the check */ }
    return out
  }

  // The file each evicted song was when it left this Mac (evictions.log).
  const evictedByPath = async (): Promise<Map<string, { md5: string; bytes: number }>> => {
    try {
      return parseEvictionJournal(await readFile(join(host.userDataDir, 'evictions.log'), 'utf-8'))
    } catch {
      return new Map()   // nothing was ever evicted here
    }
  }

  // This Mac's receipts, with the ones a Sync superseded by homemini's own file (review of #469).
  const supersededPath = join(host.userDataDir, SUPERSEDED_RECEIPTS_FILE)
  const receipts = async (): Promise<{ fullSha1ByPath: Map<string, string>; evictedByPath: Map<string, { md5: string; bytes: number }> }> =>
    applySupersededReceipts(await fullSha1ByPath(), await evictedByPath(), parseSupersededReceipts(await readFile(supersededPath, 'utf-8').catch(() => null)))
  let supersedeChain: Promise<void> = Promise.resolve()
  const supersede = (item: PrefetchItem, now: { sha1: string; md5: string; bytes: number }): Promise<void> => {
    supersedeChain = supersedeChain.then(async () => {
      const doc = parseSupersededReceipts(await readFile(supersededPath, 'utf-8').catch(() => null))
      const next = supersedeReceipt(doc, item, now, Date.now())
      if (next !== doc) await saveJson(supersededPath, next)
    }).catch((err) => host.warn(`[ipod-local] could not record id ${item.id}’s new file: ${err instanceof Error ? err.message : err}`))
    return supersedeChain
  }

  const owedPath = join(host.userDataDir, OWED_FINGERPRINTS_FILE)
  const saveJson = async (file: string, value: unknown): Promise<void> => {
    await mkdir(host.userDataDir, { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify(value))
    await rename(`${file}.tmp`, file)
  }
  // A landed song's fingerprint goes to the library until the library shows it.
  async function settleOwed(tracks: ReadonlyArray<Record<string, unknown>>, landedNow: readonly OwedLanding[] = []): Promise<void> {
    try {
      const owed = parseOwedFingerprints(await readFile(owedPath, 'utf-8').catch(() => null))
      const before = JSON.stringify(owed)
      for (const m of landedNow) owed[String(m.id)] = m
      // Each owed song's file as it is now: a measurement is re-sent only for the file it was taken from.
      const files = new Map<number, { size: number; mtimeMs: number } | null>()
      for (const raw of Object.keys(owed)) {
        const id = toSongId(raw)
        if (id === null) continue
        const colon = String(tracks.find((t) => toSongId(t.id) === id)?.path || '')
        const st = colon ? await lstat(colonPathToAbs(colon, host.localMount(), host.pathSep)).catch(() => null) : null
        files.set(id, st && st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null)
      }
      const { still, resend } = owedFingerprints(owed, tracks, (id) => files.get(id) ?? null)
      for (const m of resend) host.tellLibrary(m)
      if (JSON.stringify(still) !== before) await saveJson(owedPath, still)
    } catch (err) {
      host.warn(`[ipod-local] could not hand a landed song’s fingerprint to the library: ${err instanceof Error ? err.message : err}`)
    }
  }
  async function measureLanded(item: PrefetchItem, tracks: ReadonlyArray<Record<string, unknown>>): Promise<OwedLanding | null> {
    const track = tracks.find((t) => toSongId(t.id) === item.id)
    if (!track) return null
    const abs = colonPathToAbs(item.colon, host.localMount(), host.pathSep)
    const before = await lstat(abs)
    const { measured } = await measureLibraryFileSizes([track], () => abs, () => true, lstat, undefined, host.fingerprintOf)
    const after = await lstat(abs)
    const m: MeasuredLanding | undefined = measured[0]
    // Measured from a file that held still, or not owed at all.
    if (!m || before.size !== after.size || before.mtimeMs !== after.mtimeMs || m.fileSize !== after.size) return null
    return { ...m, mtimeMs: after.mtimeMs }
  }

  const copyInit = copyFetchInit

  // Jake's Wait while a pass is running: one more pass, right after it, as his request.
  let askedWhileRunning = false
  /** `asked`: Jake asked for THIS pass (the Device page's Wait). It authorises this pass and no other. */
  async function cycle(asked: boolean): Promise<void> {
    if (running) {
      if (asked) askedWhileRunning = true
      return
    }
    running = true
    try {
      if (!(await applies())) return
      const { doc } = await keep.refresh()
      if (!doc) { skip('homemini hasn’t answered with the iPod lists yet'); return }
      const refused = await host.libraryRefused()
      if (refused) { skip(`this Mac keeps no library files of its own here (${refused})`); return }
      if (host.syncInFlight()) { skip('an iPod sync is running'); return }
      const tracks = await host.libraryTracks()
      await settleOwed(tracks)
      const rc = await receipts()
      const plan = await planPrefetch(doc.ids, tracks, kindOf, rc.fullSha1ByPath, rc.evictedByPath)
      lastSkip = null
      const partDir = join(host.userDataDir, 'ipod-prefetch')
      // Songs homemini's copy couldn't prove are asked for once a day, not every pass.
      const refusedPath = join(host.userDataDir, REFUSED_FILE)
      const memory = parseRefused(await readFile(refusedPath, 'utf-8').catch(() => null))
      const refusedNow: PrefetchItem[] = []
      const landed = new Set<number>()
      const landedMeasures: OwedLanding[] = []
      let waitingForHome = 0
      // What homemini holds, asked before anything is downloaded (audio-identity.ts).
      // No such route (404, an older backend): `remote` stays null and the old checks carry it.
      let remote: RemoteAnswers | null = null
      if (plan.items.length > 0) {
        const answer = await askAudioIdentity({ baseUrl: host.baseUrl, ids: plan.items.map((i) => i.id), withInit: withCompanionInit })
        if (answer.kind === 'unreachable') { skip('homemini didn’t say what it holds'); return }
        if (answer.kind === 'answers') remote = answer.byId
      }
      const where = { away: await host.isAway().catch(() => true), userAsked: asked }
      const { fetch: wanted, held } = splitRefused(plan.items, memory, Date.now(), REFUSED_HOLD_MS, remote)
      const verdictOf = (item: PrefetchItem): PrefetchVerdict => decidePrefetch(item, remote ? remote.get(String(item.id)) ?? null : undefined, where)
      // Songs that can't be fetched this pass never reach it: homemini has no file yet or hasn't
      // hashed it, or the file would have to come whole to be checked and this Mac is away from home.
      const notNow: PrefetchItem[] = []
      const toFetch: PrefetchItem[] = []
      const parkedNow: PrefetchItem[] = []
      for (const item of wanted) {
        let v = verdictOf(item)
        // Its 256 KB was already looked at while away and nothing changed since: not looked at again.
        if (v === 'probe-else-home' && probeAlreadyParked(item, memory, Date.now(), remote)) v = 'wait-home'
        if (v === 'wait-home') waitingForHome++
        ;(v === 'wait-home' || v === 'absent' || v === 'later' ? notNow : toFetch).push(item)
      }
      const refuse = async (item: PrefetchItem, part: string, error: string): Promise<{ ok: false; error: string; identity: true }> => {
        await discardPart(part)
        refusedNow.push(item)
        return { ok: false, error, identity: true }
      }
      const pass = await runPrefetchPass({
        items: toFetch,
        reachable,
        isPlaying: () => host.isPlaying() || host.syncInFlight(),
        freeBytes: host.freeBytes,
        floorBytes: prefetchFloorFor(asked),   // a list can hold 5,000 songs: the bring-back stops while Jake's new music still stays (80 GB; his Wait: 60)
        fetchOne: async (item, shouldStop) => {
          const url = rawAudioUrl(host.audioBase, item.id)
          const part = join(partDir, `${item.id}.part`)
          let verdict = verdictOf(item)
          if (verdict === 'probe' || verdict === 'probe-else-home') {
            const asked = verdict
            const probed = await probeFingerprint(item, url, fetch, copyInit)
            verdict = afterProbe(probed, where, asked)
            if (asked === 'probe-else-home' && probed === 'mismatch') parkedNow.push(item)   // remembered: not probed again while away
          }
          if (verdict === 'absent' || verdict === 'later') return { ok: false, error: 'homemini doesn’t have the file ready yet' }
          if (verdict === 'wait-home') { waitingForHome++; return { ok: false, error: 'waiting until this Mac is home' } }
          if (verdict === 'refuse') return refuse(item, part, 'homemini’s copy isn’t the file this Mac has on record')
          const got = await land(item, url, part, shouldStop, tracks)
          if (!got.ok) {
            if (got.bad) return refuse(item, part, got.error)
            return { ok: false, error: got.error, stopped: got.stopped, transport: got.transport }
          }
          landed.add(item.id)
          if (got.measured) landedMeasures.push(got.measured)
          return { ok: true, bytes: got.bytes }
        },
      })
      pass.left += held.length + notNow.length
      for (const h of [...held, ...notNow]) pass.leftBytes += h.bytes
      try {
        await saveJson(refusedPath, nextRefused(memory, plan.items, refusedNow, landed, Date.now(), remote, parkedNow))
      } catch (err) {
        host.warn(`[ipod-local] could not remember the refused songs: ${err instanceof Error ? err.message : err}`)
      }
      if (landedMeasures.length) await settleOwed(tracks, landedMeasures)
      lastPass = pass
      host.log(prefetchLogLine(plan, pass, held.length + refusedNow.length, waitingForHome))
      if (pass.stoppedBecause) skip(pass.stoppedBecause)
      else lastNoted = null   // a clean pass: the next stop is news again
    } catch (err) {
      host.warn(`[ipod-local] pass failed: ${err instanceof Error ? err.message : err}`)
    } finally {
      running = false
      if (askedWhileRunning) {
        askedWhileRunning = false
        void cycle(true)
      }
    }
  }
  function skip(why: string): void {
    if (why !== lastNoted) note(`[ipod-local] not fetching iPod songs: ${why}`)
    lastNoted = why
    lastSkip = why
  }

  const first = setTimeout(() => { void cycle(false) }, FIRST_RUN_MS)
  first.unref?.()
  const every = setInterval(() => { void cycle(false) }, EVERY_MS)
  every.unref?.()

  host.ipc.handle('ipod-local:kick', async () => {
    void cycle(true)   // Jake's Wait: a request, so this pass fetches even away from home
    return { ok: true }
  }, { refuse: REFUSED_SENDER })

  host.ipc.handle('ipod-local:check', async (_e, planIds: unknown): Promise<{ ok: true; ready: ReadyOnMac } | { ok: false; error: string }> => {
    try {
      const ids = songIdsFrom(planIds)
      const tracks = await host.libraryTracks()
      const byId = new Map<number, (typeof tracks)[number]>()
      for (const t of tracks) {
        const id = toSongId(t.id)
        if (id !== null) byId.set(id, t)
      }
      const notLocal: number[] = []
      for (const id of ids) {
        const colon = String(byId.get(id)?.path || '')
        if ((await kindOf(colon)) !== 'local') notLocal.push(id)
      }
      let onCard = new Map<number, unknown>()
      let primary = false
      const mount = host.mount()
      if (mount) {
        const st = await resolveIpodState(mount, host.stateDir)
        primary = !!st.device?.primary
        if (!st.refusal && notLocal.length > 0) {
          const readJson = async (name: string): Promise<unknown> => {
            try { return JSON.parse(await readFile(join(st.stateDir, name), 'utf-8')) } catch { return null }
          }
          onCard = onCardByRecord(notLocal, tracks as Array<Record<string, unknown>>, await readJson(LAST_SYNC_MANIFEST_FILE), await readJson(TSA_SEAL_FILE), await readCardState(mount))
        }
      }
      const missing = notLocal.filter((id) => !onCard.has(id))
      let fill: number[] = []
      if (primary && missing.length > 0) {
        const ineligible = await host.ineligible().catch(() => new Set<number>())
        const candidates = pickReplacementTracks([...tracks] as Array<Record<string, unknown>>, new Set(ids), missing.length + 200, ineligible)
        for (const t of candidates) {
          if (fill.length >= missing.length) break
          if (!activityTrackCanBoard(t)) continue
          const fillId = toSongId(t.id)
          if (fillId !== null && (await kindOf(String(t.path || ''))) === 'local') fill.push(fillId)
        }
      }
      const stoppedBecause = running ? null : (lastSkip ?? lastPass?.stoppedBecause ?? null)
      const gate = await keep.gate().catch(() => null)
      const free = await host.freeBytes().catch(() => Number.NaN)
      const room = roomLine({ hold: gate?.kind === 'hold', freeBytes: free, offloadable })
      return { ok: true, ready: { total: ids.length, missing, onCard: onCard.size, fill, downloading: running || (!stoppedBecause && missing.length > 0), stoppedBecause, room } }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }, { refuse: REFUSED_SENDER })

  /**
   * Download, prove, restore and measure one song: the background pass and a Sync's own
   * fetch go through this one path. `bad`: the bytes came and aren't the song.
   * `remote`: homemini's identity, when it has one, is checked against the whole file too.
   * `acceptHomeminis` (a Sync's fetch, review of #469): a file that IS homemini's (its size
   * and sha1) but isn't this Mac's older record of the song lands, and the record is superseded.
   */
  type Landed =
    | { ok: true; bytes: number; measured: OwedLanding | null }
    /**
     * bad: the bytes came and aren't the song. differs: they ARE homemini's file (its
     * size and sha1), and that file isn't this Mac's record of the song: trying again
     * can't help. noRoom: this Mac can't take it; nothing was downloaded.
     */
    | { ok: false; error: string; bad?: boolean; differs?: boolean; stopped?: boolean; transport?: boolean; noRoom?: boolean }
  function land(item: PrefetchItem, url: string, part: string, shouldStop: () => boolean, tracks: ReadonlyArray<Record<string, unknown>>, remote?: IdentityEntry, acceptHomeminis = false): Promise<Landed> {
    return songLock(item.id, async (): Promise<Landed> => {
      // The other writer may have brought it while this one waited.
      if ((await kindOf(item.colon)) === 'local') return { ok: true, bytes: 0, measured: null }
      // Room first: nothing is downloaded that the restore would refuse (review of #466).
      const noRoom = landingRoomRefusal(await host.freeBytes().catch(() => Number.NaN), item, remote)
      if (noRoom) return { ok: false, error: noRoom, noRoom: true }
      const got = await fetchResumable({ url, partPath: part, fetchImpl: fetch, shouldStop, withInit: copyInit })
      if (!got.ok) return got
      const homeminis = remote && !isPending(remote) ? await notHomeminisFile(part, remote) : null
      if (homeminis) return { ok: false, error: homeminis, bad: true }   // torn or not what homemini serves: asked again
      const bad = await verifyFetched(part, item)
      const proven = !!remote && !isPending(remote)   // the whole file matched homemini's own size and sha1 above
      if (bad && !(acceptHomeminis && proven)) return { ok: false, error: bad, bad: true, differs: proven }
      const bytes = await readFile(part)
      const r = await host.materialize(item.colon, item.id, async () => ({ ok: true, status: 200, buffer: bytes }))
      await discardPart(part)
      if (!r.ok) return { ok: false, error: r.error || 'restore failed', ...(/free disk would drop below/.test(r.error || '') ? { noRoom: true } : {}) }
      if (bad && proven) {
        // homemini's file for this id is the song now (a re-tag there, most often); this Mac's
        // record only said what it had. One line, by id: no title reaches the usage log.
        note(`[ipod-local] id ${item.id}: homemini’s file isn’t this Mac’s older record of it (${bad}); homemini’s own size and sha1 match, so it was used and the record updated`)
        await supersede(item, { sha1: String((remote as { sha1: string }).sha1), md5: createHash('md5').update(bytes).digest('hex'), bytes: bytes.length })
      }
      // The file is here and proven: the library's fingerprint is measured from it.
      const measured = await measureLanded(item, tracks).catch(() => null)
      return { ok: true, bytes: bytes.length, measured }
    })
  }

  // A Sync's own fetch (Brief 263): exactly the songs it needs, now, verified, with retries.
  let syncFetchStop = false
  async function fetchSongsForSync(ids: number[], ipodName: string): Promise<SyncFetchResult> {
    syncFetchStop = false
    const tracks = await host.libraryTracks()
    const rc = await receipts()
    const plan = await planPrefetch(ids, tracks, kindOf, rc.fullSha1ByPath, rc.evictedByPath)
    const partDir = syncPartDir
    const where = { away: false, userAsked: true }   // Jake pressed Sync: whole-file checks are fine away from home
    const measures: OwedLanding[] = []
    const result = await fetchForSync({
      items: plan.items,
      ask: (want) => askAudioIdentity({ baseUrl: host.baseUrl, ids: want, withInit: withCompanionInit }),
      isHere: async (item) => (await kindOf(item.colon)) === 'local',
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      shouldStop: () => syncFetchStop,
      ...(host.syncFetchBackoffMs ? { backoffMs: host.syncFetchBackoffMs } : {}),
      fetchOne: async (item, remote): Promise<SyncFetchOne> => {
        const url = rawAudioUrl(host.audioBase, item.id)
        let verdict = decidePrefetch(item, remote, where)
        if (verdict === 'probe') verdict = afterProbe(await probeFingerprint(item, url, fetch, copyInit), where)
        if (verdict === 'absent') return { ok: false, gone: true, error: 'homemini doesn’t have the file' }
        // Not this Mac's record of the song (review of #469: a re-tag on homemini, most often).
        // homemini's own identity settles it: its file is fetched and proven against that.
        const proven = !!remote && !isPending(remote)
        if (verdict === 'refuse') {
          if (isPending(remote)) return { ok: false, error: 'homemini is still checking its copy' }
          // An older homemini that can't say what its file is: nothing can prove it. Left off.
          if (!proven) return { ok: false, stuck: true, error: 'homemini’s copy isn’t the file this Mac has on record' }
          verdict = 'fetch'
        }
        if (verdict !== 'fetch') return { ok: false, error: 'homemini is still checking its copy' }
        const part = join(partDir, `${item.id}.part`)
        const got = await land(item, url, part, () => syncFetchStop, tracks, remote, true)
        if (got.ok) { if (got.measured) measures.push(got.measured); return { ok: true } }
        if (got.noRoom) return { ok: false, noRoom: true, error: got.error }
        if (got.bad) {
          await discardPart(part)
          return { ok: false, torn: true, error: got.error }   // not homemini's own file: asked again, left off if every try is
        }
        if (/^homemini 404\b/.test(got.error)) return { ok: false, gone: true, error: 'homemini doesn’t have the file' }
        return { ok: false, error: got.error }
      },
    })
    if (measures.length) await settleOwed(tracks, measures)
    // Stopped: its part files go now (a stopped fetch is resumed by nobody).
    if (result.stopped) await rm(syncPartDir, { recursive: true, force: true }).catch(() => undefined)
    if (plan.items.length) note(syncFetchLogLine(ipodName, result))
    return result
  }

  host.ipc.handle('ipod-local:fetch-for-sync', async (_e, planIds: unknown, ipodName: unknown) => {
    try {
      if (!(await applies())) return { ok: false, error: 'this Mac doesn’t sync iPods' }
      const ids = songIdsFrom(planIds)
      const r = await fetchSongsForSync(ids, typeof ipodName === 'string' && ipodName ? ipodName : 'the iPod')
      return { ok: true, landed: r.landed, gone: r.gone.map((g) => g.id), unclean: r.unclean.map((u) => u.id), failed: r.failed.map((f) => f.id), stopped: r.stopped, reason: r.reason }
    } catch (err) {
      note(`[ipod-local] a sync’s fetch failed: ${err instanceof Error ? err.message : err}`)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }, { refuse: REFUSED_SENDER })
  host.ipc.handle('ipod-local:fetch-for-sync-stop', async () => {
    syncFetchStop = true
    return { ok: true }
  }, { refuse: REFUSED_SENDER })

  return {
    gate: () => keep.gate(),
    async sweepKeep() {
      const g = await keep.gate()
      return (rel: string) => keepsRel(g, rel)
    },
    sawOffloadable(count: number) {
      offloadable = Number.isInteger(count) && count >= 0 ? count : null
    },
  }
}
