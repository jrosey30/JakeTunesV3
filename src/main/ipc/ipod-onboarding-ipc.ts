/**
 * iPod set-up IPC (2026-11-13) — the plugged-in iPod, step by step
 * (rules: common/ipod-onboarding.ts; disk work: main/ipod-onboarding.ts).
 *
 * ONE look decides everything (`survey`): it reads the device, asks the rules
 * for the step, and every handler that writes then asks the same gate
 * (common's onboardingActionRefusal) with that step. A handler never acts on
 * a step the strip wouldn't be showing.
 *
 *   'ipod-setup:look' ({ listId, name, typed, recheck }) → the facts, the
 *       lists, the next step. A look NEVER writes to the iPod.
 *   'ipod-setup:test' ({ listId, name }) → the small test file. The strip asks
 *       for it by itself once a list is picked; it is still its own step.
 *   'ipod-setup:card-proof' → read back the first and last songs the first sync
 *       wrote (ipod-card-proof.ts). Only reads the iPod; a pass goes on this Mac's
 *       record, and from then on the iPod isn't read for it again.
 *   'ipod-setup:same-ipod' ({ typed }) → "this is the same iPod with a new card
 *       or body": only when the record and the device disagree, only with the
 *       typed words; the record takes the new serial and size. Never automatic.
 *   'ipod-setup:prepare' ({ listId, name, color, typed, matchCover }) → only
 *       when the step is 'prepare'. Never formats, never deletes a song.
 *   'ipod-setup:covers' ({ family }) → "Which iPod is this?" for album covers, answered during
 *       the checks (2026-11-23). Kept for this drive only, in memory, until 'prepare' saves it
 *       with the iPod (ipod-artwork.ts rememberArtworkFamily). Writes nothing anywhere.
 *   'ipod-setup:listened' ({ sound }) → only at the listen step: how the five test songs
 *       sound (common/ipod-listen-test.ts). 'clean' records the format on the iPod's profile.
 *   'ipod-setup:readopt-original' → only when the look says "this looks like
 *       your Original": its ID file goes back on, unchanged.
 *   'register-ipod-device' → "This is my original iPod" (no Original on this
 *       Mac yet). Any other iPod goes through the steps above.
 *
 * Which drive: the drive's identity comes from the system (volume UUID + size,
 * and the USB serial), never from its path or name. What the checks found is
 * kept only for that identity, dropped when it changes or the iPod is
 * unplugged, and asked for again immediately before every write.
 *
 * Only the MacBook: a Mac that is a replica, or that can't say whether it is,
 * is refused before anything is read or written.
 */
import type { IpcRegistrar } from '../ipc-register.ts'
import { CLASSIC_ON_TRIAL } from '../../common/ipod-capabilities.ts'
import { classicOnTrial } from '../../common/ipod-signing-key.ts'
import { REFUSED_SENDER } from '../ipc-register.ts'
import { createIpodListClient } from '../ipod-list-client.ts'
import { ipodStateDirFor, registerIpod, restoreOriginalMarker, setIpodAdoptionCheck, setIpodSyncHealthGate } from '../ipod-identity.ts'
import { withCompanionInit } from '../hub-companion.ts'
import { flushCardProof, startCardProof, verifyCardProof } from '../ipod-card-proof.ts'
import type { FetchLike } from '../top1000-client.ts'
import type { IpodSetupSystem } from '../ipod-onboarding-system.ts'
import type { IpodDeviceMarker } from '../../common/ipod-identity.ts'
import type { IpodList } from '../../common/ipod-list-doc.ts'
import { checkIpodName } from '../../common/ipod-name.ts'
import { normalizeIpodColor } from '../../common/ipod-covers.ts'
import { artworkFamilies, rememberArtworkFamily, rememberedArtworkFamily } from '../ipod-artwork.ts'
import { carryProfileForMovedCard, profileStorePath, readProfileStore } from '../ipod-audio-profiles.ts'
import { resolveIpodAudioProfile } from '../../common/ipod-audio-format.ts'
import { LISTEN_TEST_SONGS, isTestSync, listenTestState, lossyFormatName } from '../../common/ipod-listen-test.ts'
import { planSync, type SyncPlan } from '../../common/sync-time-left.ts'
import { answerListenTest, readListenTest } from '../ipod-listen-test-store.ts'
import {
  STABLE_READS_NEEDED, UNNAMED_IPOD_LINE, USB_ONLY_COVER_FAMILIES, artworkFamilyFor, confirmationMatches, detectHardware, deviceSerial, coverMismatch, healthBlindRefusal, knownByItsDrive, recordSerials, healthSyncRefusal, ipodHealthCheck, ipodModelDecision, noteUsbIdentity,
  onboardingActionRefusal, onboardingStep, rebindRecord, replacedLabel, sameIpodOffer,
  type IpodDeviceFacts, type OnboardingAction, type OnboardingProgress, type OnboardingStep, type OnboardingTarget,
  deviceSerials,
} from '../../common/ipod-onboarding.ts'
import { IPOD_UNSURE_LINE } from '../ipod-sync-binding.ts'
import {
  adoptExistingIpod, cardProofWanted, currentDriveId, gatherIpodFacts, guard, noteLastSync, prepareIpod, readLastSync, readOnboardingRecords,
  runCardTest, sealOnboarding, stableReads, updateOnboardingRecord, type WriteGuard,
} from '../ipod-onboarding.ts'

export interface IpodOnboardingHost {
  stateDir: string
  getMount: () => string | null
  /** The drive was renamed: same iPod at a new path. */
  followMount: (mount: string) => void
  isSyncInFlight: () => boolean
  onDeviceChanged: () => void
  /** The Original was (re)identified: its plays can come home. */
  onOriginalKnown?: (mount: string) => void
  /** homemini's base URL (no /audio). */
  baseUrl: () => string
  libraryTracks: () => Promise<unknown[]>
  isReplica: () => Promise<boolean>
  system: IpodSetupSystem
  fetchImpl?: FetchLike
  sleep?: (ms: number) => Promise<void>
  /** core/ipod_artwork_models.json: the colour iPods "Which iPod is this?" may name. */
  artworkModelsFile?: string
  /** The Python and core/ipod_hash58.py, for an iPod whose blank song list must be signed. */
  songListSigning?: { python: string; signerScript: string }
  /** The ID number of the one Classic being tried (ipod-classic-trial.ts), or null. Absent = no trial. */
  classicTrial?: () => Promise<string | null>
}

const NOT_THE_HUB = 'Sync iPods on the MacBook.'
const NO_CLASSIC_COVERS_LINE = 'An iPod Classic gets its own covers. There is nothing to pick.'
const message = (err: unknown): string => (err instanceof Error ? err.message : 'something went wrong')

interface Survey {
  mount: string
  facts: IpodDeviceFacts
  lists: IpodList[]
  target: OnboardingTarget | null
  step: OnboardingStep
  marker: IpodDeviceMarker | null
  mine: IpodList | null
  last: Awaited<ReturnType<typeof readLastSync>>
}
type LookArg = { listId?: unknown; name?: unknown; typed?: unknown; recheck?: unknown } | undefined

export function registerIpodOnboardingIpc(ipc: IpcRegistrar, host: IpodOnboardingHost): void {
  const fetchImpl: FetchLike = host.fetchImpl ?? (fetch as unknown as FetchLike)
  const client = () => createIpodListClient({ baseUrl: host.baseUrl(), fetchImpl, warn: (m) => console.warn(m) })
  const sleep = host.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  // What the checks found, for ONE drive (its system identity + USB serial). Never keyed by path.
  // `artworkFamily`: Jake's answer to "Which iPod is this?" for this drive, until set-up saves it.
  let seen: { key: string; stable: IpodDeviceFacts['stable']; writeTest: IpodDeviceFacts['writeTest']; artworkFamily?: string | null } | null = null

  /** A Mac that is a replica, or can't say, is not the MacBook. */
  const isHub = (): Promise<boolean> => host.isReplica().then((r) => r !== true, () => false)

  async function readFacts(mount: string, recheck: boolean): Promise<IpodDeviceFacts> {
    const deps = {
      mountTable: host.system.mountTable,
      fsType: host.system.fsType,
      otherIpods: () => host.system.otherIpods(mount),
      usb: host.system.usb,
      driveId: host.system.driveId,
      stateDir: host.stateDir,
      syncInFlight: host.isSyncInFlight,
      role: 'hub' as const,
    }
    const first = await gatherIpodFacts(mount, deps)
    const key = `${first.driveId ?? ''}|${first.usb?.serial ?? ''}`
    // A different drive (even at the same path, with the same name) starts from nothing.
    if (!first.driveId || !seen || seen.key !== key) seen = first.driveId ? { key, stable: null, writeTest: null } : null
    if (seen && (recheck || !seen.stable)) seen.stable = await stableReads(mount, STABLE_READS_NEEDED, 400, sleep)
    // Which iPod for covers: Jake's answer on this drive, else what this Mac remembers for the
    // list the iPod already carries.
    const remembered = first.marker ? await rememberedArtworkFamily(ipodStateDirFor(host.stateDir, first.marker)) : null
    const onTrial = classicOnTrial(first, (await Promise.resolve().then(() => host.classicTrial?.()).catch(() => null)) ?? null)
    return { ...first, stable: seen?.stable ?? null, writeTest: seen?.writeTest ?? null, artworkFamily: seen?.artworkFamily ?? remembered, ...(onTrial ? { classicOnTrial: true } : {}) }
  }

  /** The families "Which iPod is this?" may name ('none' is always one). */
  const knownFamilies = async (): Promise<string[]> =>
    (host.artworkModelsFile ? await artworkFamilies(host.artworkModelsFile) : []).map((f) => f.family)

  /**
   * What the list takes on the iPod in the iPod's own format (2026-12-04): a 320k MP3 iPod is
   * sized at 320k, not at the originals' size ("Gen 1 needs 17 GB; this iPod holds 10 GB", where
   * its MP3s are ~6.6 GB). The profile is the one a sync of this list would use (stored, else
   * Jake's seed); a profile file that can't be read sizes the originals, the larger answer.
   */
  async function listPlan(list: IpodList): Promise<SyncPlan | null> {
    try {
      const want = new Set(list.ids)
      const read = await readProfileStore(profileStorePath(host.stateDir))
      const profile = read.ok ? resolveIpodAudioProfile(read.store, { deviceId: list.id, listId: list.id }) : null
      const rows: Array<Record<string, unknown>> = []
      for (const t of await host.libraryTracks()) {
        const r = t as Record<string, unknown> | null
        if (r && want.has(Number(r.id))) rows.push(r)
      }
      return planSync(rows, profile)
    } catch (err) {
      console.warn('[ipod-setup] sizing the list:', message(err))
      return null
    }
  }

  async function targetFor(listId: unknown, lists: IpodList[]): Promise<OnboardingTarget | null> {
    if (listId === 'new') return { kind: 'new' }
    const list = typeof listId === 'string' ? lists.find((l) => l.id === listId) : undefined
    if (!list) return null
    // One look at the list: its size on the iPod (the bytes the fit check uses, as before) and what
    // a first sync converts, for the set-up sheet's time (common/sync-time-left.ts).
    const plan = await listPlan(list)
    const bytes = plan && plan.bytes > 0 ? plan.bytes : null
    return { kind: 'list', listId: list.id, listName: list.name, songs: list.ids.length, bytes, convertSec: plan?.convertSec ?? null, codec: plan?.codec, model: list.model ?? null, color: list.color ?? null }
  }

  async function bpmFor(listId: string): Promise<OnboardingProgress['bpm']> {
    try {
      const res = await fetchImpl(`${host.baseUrl().replace(/\/+$/, '')}/api/bpm-key/summary`, withCompanionInit({ method: 'GET', signal: AbortSignal.timeout(6000) }) as Record<string, unknown>)
      if (res.status !== 200) return null
      const body = await res.json() as { lists?: Array<{ id?: unknown; songs?: unknown; verified?: unknown; resolved?: unknown }> }
      const row = body.lists?.find((l) => l.id === listId)
      if (!row) return null
      return { checked: (Number(row.verified) || 0) + (Number(row.resolved) || 0), total: Number(row.songs) || 0 }
    } catch {
      return null
    }
  }

  const guardFor = (f: IpodDeviceFacts, mount: string): WriteGuard => ({
    markerAtChecks: f.marker,
    otherIpods: () => host.system.otherIpods(mount),
    syncInFlight: host.isSyncInFlight,
    // The system is asked again, now: is this still the drive the checks ran on?
    sameDrive: async () => f.driveId !== null && (await currentDriveId(mount, host.system)) === f.driveId,
  })

  /**
   * The one look every handler starts from. null = no iPod, or not the MacBook
   * (the caller says which). Reads only, except: an iPod set up before records
   * were kept gets its record (this Mac's own state dir, hub only).
   */
  async function survey(arg: LookArg): Promise<Survey | { refused: OnboardingStep }> {
    const blank: OnboardingProgress = { firstSync: null, listSongs: null, playlists: 'not-built-yet', bpm: null }
    const none = (facts: IpodDeviceFacts | null) => ({ refused: onboardingStep({ facts, target: null, name: null, typed: null, records: [], progress: blank }) })
    if (!(await isHub())) return none({ role: 'replica' } as IpodDeviceFacts)
    const mount = host.getMount()
    if (!mount) { seen = null; return none(null) }
    const facts = await readFacts(mount, arg?.recheck === true)
    const lists = (await client().all()) ?? []
    const target = await targetFor(arg?.listId, lists)
    const marker = facts.marker
    const mine = marker ? lists.find((l) => l.id === marker.id) ?? null : null
    const last = marker ? await readLastSync(ipodStateDirFor(host.stateDir, marker)) : null
    if (marker) {
      await adoptExistingIpod(host.stateDir, facts, new Date().toISOString(), !!mine || !!last)
        .then(() => noteLastSync(host.stateDir, marker))
        .catch((err) => console.warn('[ipod-setup] record:', message(err)))
      // The body's USB serial goes on its record the first time the Mac can read it: it is how
      // this iPod is known again after a complete wipe. This Mac's file only; nothing on the iPod.
      await updateOnboardingRecord(host.stateDir, marker.id, (cur) => (cur ? noteUsbIdentity(cur, facts) : null))
        .catch((err) => console.warn('[ipod-setup] usb identity:', message(err)))
    }
    const records = await readOnboardingRecords(host.stateDir)
    const listen = marker && !marker.primary ? await listenProgress(marker, records, last) : null
    const progress: OnboardingProgress = {
      // The five-song test is not the first sync: the list still has to go on.
      firstSync: last?.sealed && !listen?.lastIsTest ? { songs: last.songs, at: last.at } : null,
      listSongs: mine?.ids.length ?? null,
      playlists: 'not-built-yet',
      bpm: marker && !marker.primary && !target ? await bpmFor(marker.id) : null,
      listen: listen?.progress ?? null,
    }
    const tail = !target && mine && marker && !marker.primary ? await targetFor(mine.id, lists) : null
    const step = onboardingStep({
      facts, target: target ?? tail,
      name: typeof arg?.name === 'string' && arg.name.trim() ? arg.name : null,
      typed: typeof arg?.typed === 'string' ? arg.typed : null,
      records, progress,
    })
    return { mount, facts, lists, target, step, marker, mine, last }
  }

  /**
   * The five-song test for this iPod (common/ipod-listen-test.ts): where it stands, and whether
   * the last sealed sync was the test. A profile file that can't be read says nothing here; the
   * sync itself refuses on it.
   */
  async function listenProgress(
    marker: IpodDeviceMarker,
    records: Awaited<ReturnType<typeof readOnboardingRecords>>,
    last: Survey['last'],
  ): Promise<{ progress: OnboardingProgress['listen']; lastIsTest: boolean }> {
    const dir = ipodStateDirFor(host.stateDir, marker)
    const test = await readListenTest(dir)
    const lastIsTest = isTestSync(last, test)
    const read = await readProfileStore(profileStorePath(host.stateDir))
    if (!read.ok) return { progress: null, lastIsTest }
    const serial = records.find((r) => r.listId === marker.id && !r.released)?.serial ?? null
    const profile = resolveIpodAudioProfile(read.store, { serial, deviceId: marker.id })
    const state = listenTestState({ profile, primary: !!marker.primary, last, test })
    if (state.kind === 'listen') return { progress: { kind: 'listen', songs: state.songs, format: state.format }, lastIsTest }
    if (state.kind === 'before' || state.kind === 'off') return { progress: { kind: state.kind, songs: LISTEN_TEST_SONGS, format: state.format }, lastIsTest }
    if (lastIsTest && test && test.answer === 'clean') return { progress: { kind: 'clean', songs: last!.songs, format: lossyFormatName(test.codec, test.kbps) }, lastIsTest }
    return { progress: null, lastIsTest }
  }

  /** May `action` go ahead now? The survey, then the same rule for every handler. */
  async function mayAct(action: OnboardingAction, arg: LookArg): Promise<{ ok: true; s: Survey } | { ok: false; error: string; step: OnboardingStep }> {
    const s = await survey(arg)
    if ('refused' in s) return { ok: false, error: s.refused.step === 'refused' ? s.refused.line : NOT_THE_HUB, step: s.refused }
    const refusal = onboardingActionRefusal(action, s.step)
    return refusal ? { ok: false, error: refusal, step: s.step } : { ok: true, s }
  }

  async function runTest(s: Survey) {
    const r = await runCardTest(s.mount, guardFor(s.facts, s.mount), { quick: true })
    if (seen) seen.writeTest = r
    return r
  }

  ipc.handle('ipod-setup:look', async (_e, raw) => {
    try {
      const arg = raw as LookArg
      const s = await survey(arg)
      if ('refused' in s) return { ok: true as const, mounted: host.getMount() !== null, step: s.refused, targets: [], cover: null, health: null, record: null }
      const records = await readOnboardingRecords(host.stateDir)
      const record = s.marker ? records.find((r) => r.listId === s.marker!.id) ?? null : null
      return {
        ok: true as const,
        mounted: true,
        step: s.step,
        targets: s.lists.map((l) => ({ listId: l.id, listName: l.name, songs: l.ids.length, model: l.model ?? null, color: l.color ?? null, hasIpod: records.some((r) => r.listId === l.id && !r.released) })),
        cover: coverMismatch(s.target, s.facts),
        health: s.marker ? ipodHealthCheck({ facts: s.facts, record, list: s.mine ? { name: s.mine.name, songs: s.mine.ids.length } : null, lastSync: s.last }) : null,
        sameIpod: sameIpodOffer(s.facts, record),
        record,
      }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false as const, error: 'Couldn’t read the iPod. Unplug it and plug it back in.' }
    }
  }, { public: true })

  ipc.handle('ipod-setup:test', async (_e, raw) => {
    try {
      const act = await mayAct('test', raw as LookArg)
      if (!act.ok) return act
      return { ok: true, result: await runTest(act.s) }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t test the iPod. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  ipc.handle('ipod-setup:prepare', async (_e, raw) => {
    try {
      const arg = (raw ?? {}) as { listId?: unknown; name?: unknown; color?: unknown; typed?: unknown; matchCover?: unknown }
      const act = await mayAct('prepare', arg)
      if (!act.ok) return act
      const { s } = act
      const { mount, facts: f, target } = s
      if (!target || s.step.step !== 'prepare') return { ok: false, error: 'Pick which iPod this is first.' }
      const checked = checkIpodName(s.step.name)
      if (!checked.ok) return { ok: false, error: checked.error }
      const color = normalizeIpodColor(arg.color) ?? (target.kind === 'list' ? target.color : null)
      const list = target.kind === 'list' ? s.lists.find((l) => l.id === target.listId) ?? null : null
      // Covers: the answer or the USB id, read before the write (the checks above already
      // stopped an iPod with neither).
      // A family only a USB id may name (the Classic) is never taken from an answer or from what
      // is remembered for the list: only from the iPod plugged in.
      const byHardware = artworkFamilyFor(detectHardware(f.sysInfo, f.usb))
      const answered = f.artworkFamily && !USB_ONLY_COVER_FAMILIES.includes(f.artworkFamily) ? f.artworkFamily : null
      const coverFamily = answered ?? byHardware
      const done = await prepareIpod(mount, host.stateDir, guardFor(f, mount), {
        listId: target.kind === 'list' ? target.listId : null,
        name: checked.name, color, purpose: list?.purpose ?? null, facts: f, now: new Date().toISOString(),
        // Only the typed words move an iPod that already carries a list.
        confirmedMove: f.marker !== null && confirmationMatches(replacedLabel(f), arg.typed),
        songListSigning: f.classicOnTrial ? { ...host.songListSigning, capabilities: CLASSIC_ON_TRIAL } : host.songListSigning,
      })
      if (!done.ok) return done
      // A card moved to another list keeps its audio format (Brief 265 Part 2).
      if (f.marker && target.kind === 'list' && f.marker.id !== target.listId) {
        await carryProfileForMovedCard(profileStorePath(host.stateDir),
          { fromId: f.marker.id, toId: target.listId, serial: deviceSerial(f)?.serial ?? null })
      }
      const notes: string[] = []
      // Which iPod this is, for its covers: kept with the iPod before its first sync (2026-11-23).
      if (coverFamily) {
        // What Jake may answer, and what this iPod's own hardware names (the Classic is only ever the second).
        const known = [...new Set([...(await knownFamilies()), ...(byHardware ? [byHardware] : [])])]
        const saved = await rememberArtworkFamily(ipodStateDirFor(host.stateDir, done.device), coverFamily, known).catch((err) => {
          console.warn('[ipod-setup] covers:', message(err))
          return false
        })
        if (!saved) console.warn(`[ipod-setup] covers: ${coverFamily} wasn't kept for ${checked.name}`)
      }
      // The drive's own name. The ID file and the record are already right if this fails.
      if ((f.volumeLabel ?? '').toUpperCase() !== checked.macShows) {
        try {
          const moved = await host.system.renameVolume(mount, checked.name)
          if (moved && moved !== mount) host.followMount(moved)
        } catch (err) {
          console.warn('[ipod-setup] the Mac kept the drive’s old name:', message(err))
        }
      }
      // The list's picture: the real model, and the colour Jake picked.
      const mismatch = coverMismatch(target, f)
      if (target.kind === 'list' && ((color && color !== target.color) || (arg.matchCover === true && mismatch))) {
        const body = { ...(color && color !== target.color ? { color } : {}), ...(arg.matchCover === true && mismatch ? { model: mismatch.model } : {}) }
        const res = await fetchImpl(`${host.baseUrl().replace(/\/+$/, '')}/api/ipod-lists/${encodeURIComponent(target.listId)}`, withCompanionInit({
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
        }) as Record<string, unknown>).catch(() => null)
        if (!res || res.status !== 200) notes.push('The iPod’s picture didn’t save. Set it from its “iPod color…” menu.')
      }
      host.onDeviceChanged()
      return { ok: true, device: done.device, record: done.record, did: done.did, notes }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t set up the iPod. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  ipc.handle('ipod-setup:covers', async (_e, raw) => {
    try {
      const family = (raw as { family?: unknown } | undefined)?.family
      if (!(await isHub())) return { ok: false, error: NOT_THE_HUB }
      const mount = host.getMount()
      if (!mount) { seen = null; return { ok: false, error: 'Plug in the iPod.' } }
      if (typeof family !== 'string' || (family !== 'none' && !(await knownFamilies()).includes(family))) return { ok: false, error: 'Pick one of these.' }
      // The answer belongs to the drive the checks are looking at; a drive with no identity gets none.
      const facts = await readFacts(mount, false)
      if (!seen) return { ok: false, error: 'Unplug the iPod, plug it back in, and check again.' }
      if (detectHardware(facts.sysInfo, facts.usb) === 'classic') return { ok: false, error: NO_CLASSIC_COVERS_LINE }
      seen.artworkFamily = family
      return { ok: true }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t save that. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  // Jake's answer to the five-song test: { sound: 'clean' | 'off' | 'again' }. 'clean' records the
  // format as heard on this iPod (its profile's verifiedFormats) and the rest of the list can go on;
  // 'off' keeps everything else off; 'again' takes back an 'off' to listen once more.
  ipc.handle('ipod-setup:listened', async (_e, raw) => {
    try {
      const sound = (raw as { sound?: unknown } | null)?.sound
      if (sound !== 'clean' && sound !== 'off' && sound !== 'again') return { ok: false, error: 'Say how the test songs sound.' }
      const act = await mayAct('listened', undefined)
      if (!act.ok) return act
      const marker = act.s.marker
      if (!marker) return { ok: false, error: 'Set up this iPod first.' }
      const step = act.s.step
      if (step.step !== 'listen' || (sound === 'again') !== step.off) return { ok: false, error: step.step === 'listen' ? step.line : 'There’s no test on this iPod to answer.' }
      const serial = (await readOnboardingRecords(host.stateDir)).find((r) => r.listId === marker.id && !r.released)?.serial ?? null
      const r = await answerListenTest({
        stateDir: host.stateDir, ipodStateDir: ipodStateDirFor(host.stateDir, marker),
        ref: { serial, deviceId: marker.id }, answer: sound === 'again' ? null : sound, now: new Date().toISOString(),
      })
      if (!r.ok) return r
      console.log(`[ipod-setup] ${marker.name}: the test songs ${sound === 'clean' ? 'sound right; the rest can go on' : sound === 'off' ? 'don’t sound right; nothing more goes on' : 'are being listened to again'}`)
      host.onDeviceChanged()
      return { ok: true }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t save that. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  ipc.handle('ipod-setup:card-proof', async () => {
    try {
      const s = await survey(undefined)
      if ('refused' in s) return { ok: false, error: s.refused.step === 'refused' ? s.refused.line : NOT_THE_HUB }
      if (!s.marker || s.marker.primary) return { ok: false, error: 'This iPod isn’t being set up.' }
      const marker = s.marker
      const checked = (await readOnboardingRecords(host.stateDir)).find((r) => r.listId === marker.id && !r.released)?.sealedAt
      if (checked) return { ok: true, cardProof: { status: 'pass' as const, checked: 0, line: '' } }
      await flushCardProof().catch((err) => console.warn('[ipod-setup] card check:', message(err)))
      const cardProof = await verifyCardProof(s.mount, marker.id)
      // It takes about a minute. A sync that started meanwhile changes the songs being read, and
      // another iPod may be in the port: what was read then proves nothing either way.
      const now = await survey(undefined)
      if ('refused' in now || now.marker?.id !== marker.id || now.last?.at !== s.last?.at) return { ok: true, cardProof: { status: 'waiting' as const, line: '' } }
      if (cardProof.status === 'pass') {
        const r = await sealOnboarding(host.stateDir, marker, new Date().toISOString())
        if (!r.ok) console.warn('[ipod-setup] card check:', r.error)
      }
      return { ok: true, cardProof }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t check the iPod. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  // The same iPod with a new card or body (a bigger card cloned into punkPod). Explicit and
  // typed; the record on this Mac takes the new serial and size. Nothing on the iPod is written.
  ipc.handle('ipod-setup:same-ipod', async (_e, raw) => {
    try {
      const s = await survey(undefined)
      if ('refused' in s) return { ok: false, error: s.refused.step === 'refused' ? s.refused.line : NOT_THE_HUB }
      const marker = s.marker
      const record = marker ? (await readOnboardingRecords(host.stateDir)).find((r) => r.listId === marker.id && !r.released) ?? null : null
      const offer = sameIpodOffer(s.facts, record)
      if (!marker || !record || !offer) return { ok: false, error: 'Nothing to confirm.' }
      const typed = (raw as { typed?: unknown } | undefined)?.typed
      if (typeof typed !== 'string' || typed.replace(/\s+/g, ' ').trim() !== offer.phrase) return { ok: false, error: `Type “${offer.phrase}” to confirm.` }
      const next = await updateOnboardingRecord(host.stateDir, marker.id, (cur) => (cur ? rebindRecord(cur, s.facts, new Date().toISOString()) : null))
      host.onDeviceChanged()
      return { ok: true, record: next }
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t save that. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  // The Original lost its ID file and the look says so: its own ID goes back on. Never offered,
  // and never done, for a drive the rules don't recognise as the Original.
  ipc.handle('ipod-setup:readopt-original', async () => {
    try {
      const s = await survey(undefined)
      if ('refused' in s) return { ok: false, error: s.refused.step === 'refused' ? s.refused.line : NOT_THE_HUB }
      if (s.step.step !== 'refused' || s.step.why !== 'looks-like-the-original') {
        return { ok: false, error: 'This doesn’t look like your Original.' }
      }
      // What ties it to the Original is the evidence above; its model must still be no obstacle.
      const model = ipodModelDecision({ sysInfo: s.facts.sysInfo, usb: s.facts.usb })
      if (model.refusal) return { ok: false, error: model.refusal }
      const refusal = await guard(s.mount, guardFor(s.facts, s.mount))
      if (refusal) return { ok: false, error: refusal }
      const r = await restoreOriginalMarker(s.mount, host.stateDir)
      if (r.ok) { host.onOriginalKnown?.(s.mount); host.onDeviceChanged() }
      return r
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t save that. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  // "This is my original iPod": only that. Any other iPod is set up through the steps above
  // (2026-11-14: this handler used to register any iPod with none of the checks).
  ipc.handle('register-ipod-device', async (_e, input: { asOriginal?: boolean } | undefined) => {
    try {
      if (input?.asOriginal !== true) return { ok: false, error: 'Use “Set up this iPod”.' }
      if (!(await isHub())) return { ok: false, error: NOT_THE_HUB }
      if (host.isSyncInFlight()) return { ok: false, error: 'Wait for the sync to finish.' }
      const mount = host.getMount()
      if (!mount) return { ok: false, error: 'Plug in the iPod.' }
      if (await host.system.otherIpods(mount).catch(() => 1)) return { ok: false, error: 'Two iPods are plugged in. Unplug one.' }
      // The same model decision as set-up and sync (Brief 270): the iPod itself must name a
      // kind JakeTunes syncs. Jake's word alone does not make an unnamed iPod the Original.
      const f = await readFacts(mount, false)
      const model = ipodModelDecision({ sysInfo: f.sysInfo, usb: f.usb })
      if (model.refusal) return { ok: false, error: model.refusal }
      if (model.support !== 'supported') return { ok: false, error: UNNAMED_IPOD_LINE }
      const refusal = await guard(mount, guardFor(f, mount))
      if (refusal) return { ok: false, error: refusal }
      const r = await registerIpod(mount, host.stateDir, { asOriginal: true })
      // Newly identified as the original: its plays can come home now.
      if (r.ok) { host.onOriginalKnown?.(mount); host.onDeviceChanged() }
      return r
    } catch (err) {
      console.warn('[ipod-setup]', message(err))
      return { ok: false, error: 'Couldn’t save that. Try again.' }
    }
  }, { refuse: REFUSED_SENDER })

  // An unmarked iPod whose song list matches the last sync is given the Original's ID file
  // unasked (ipod-identity.ts). That is a write, so it waits for the checks "This is my original
  // iPod" makes above: the hub, one iPod, no sync running, and an iPod that itself names a kind
  // JakeTunes syncs. A lookup that fails is an iPod that names nothing.
  setIpodAdoptionCheck(async (mount) => {
    if (!(await isHub())) return NOT_THE_HUB
    const f = await readFacts(mount, false)
    const model = ipodModelDecision({ sysInfo: f.sysInfo, usb: f.usb })
    if (model.support !== 'supported') return model.refusal ?? UNNAMED_IPOD_LINE
    // One iPod, no sync running, still the same drive: the guard every set-up write passes.
    return await guard(mount, guardFor(f, mount))
  })

  // A health "stop" stops a sync (ipod-identity.ts resolveIpodState, forSync). The check is the
  // plug-in check, on fresh facts. On a Mac that isn't the hub nothing syncs an iPod anyway.
  setIpodSyncHealthGate(async (mount, device) => {
    const ask = () => gatherIpodFacts(mount, {
      mountTable: host.system.mountTable,
      fsType: host.system.fsType,
      otherIpods: () => host.system.otherIpods(mount),
      usb: host.system.usb,
      driveId: host.system.driveId,
      syncInFlight: host.isSyncInFlight,
      role: 'hub',
    })
    let facts = await ask()
    // The Mac not answering a question about the drive is not an answer: everything is asked once
    // more before a sync is refused for it (an old iPod's drive can be slow to wake).
    if (facts.fs === null || facts.totalBytes === null) facts = await ask()
    if (!facts.marker || facts.marker.id !== device.id) return 'The iPod changed. Press Sync again.'
    // The Original has no set-up, so this is where its record is made and its body's USB serial
    // noted (this Mac's file only). Without them a copy of its card in another iPod, which
    // carries its ID file too, could not be told from it. Never over a serial already noted.
    if (facts.marker.primary) {
      await adoptExistingIpod(host.stateDir, facts, new Date().toISOString(), true)
        .then(() => updateOnboardingRecord(host.stateDir, device.id, (cur) => (cur ? noteUsbIdentity(cur, facts) : null)))
        .catch((err) => console.warn('[ipod-health] the Original’s record:', message(err)))
    }
    const record = (await readOnboardingRecords(host.stateDir)).find((r) => r.listId === device.id) ?? null
    const held = record && !record.released && !facts.marker.primary ? recordSerials(record).usb : null
    if (held && !deviceSerials(facts).usb) {
      // Asked once more, and that answer is the one every check below sees: another body's serial
      // counts as much as its own.
      const usb = await host.system.usb(mount).catch(() => null)
      facts = { ...facts, usb: usb ?? facts.usb, driveId: facts.driveId ?? await currentDriveId(mount, host.system) }
    }
    const blind = healthBlindRefusal(facts, record)
    if (blind) return blind
    // This iPod's body serial is on record and the Mac can't read one now (asked twice). The ID
    // file alone can be copied onto another iPod, so a failed lookup is never taken as a yes.
    // Not the Original: it is stopped by a different body the Mac READS, never by a lookup that
    // says nothing, or a silent USB lookup would leave Jake's everyday iPod with no way to sync.
    // Its own drive, size and kind, read now and equal to what was noted with that serial, do say
    // yes (`knownByItsDrive`): macOS can go a whole plug-in without getting the serial.
    if (record && held && !deviceSerials(facts).usb) {
      const known = knownByItsDrive(facts, record)
      console.warn(`[ipod-health] ${device.name}: no USB serial on this plug-in (USB ${facts.usb ? 'answered' : 'silent'}, drive id ${facts.driveId ? 'read' : 'missing'}); ${known ? 'known by its drive, syncing' : 'not confirmed, sync refused'}`)
      if (!known) return IPOD_UNSURE_LINE
    }
    const last = await readLastSync(ipodStateDirFor(host.stateDir, device))
    const report = ipodHealthCheck({ facts, record, list: null, lastSync: last })
    // What the sync is about to repair is said, not hidden.
    for (const c of report.checks) if (c.status === 'warn') console.warn(`[ipod-health] ${device.name}: ${c.line}`)
    const refusal = healthSyncRefusal(report)
    // What the drive is called is noted here too, while the serial vouches for it, not only when
    // the iPod's page is opened: it is how the next plug-in with no serial is known.
    if (!refusal && held) {
      await updateOnboardingRecord(host.stateDir, device.id, (cur) => (cur ? noteUsbIdentity(cur, facts) : null))
        .catch((err) => console.warn('[ipod-health] the drive’s id:', message(err)))
    }
    return refusal
  })

  // The card check samples the copy of any iPod whose set-up isn't sealed yet.
  startCardProof(host.stateDir, (markerId) => cardProofWanted(host.stateDir, markerId))
}
