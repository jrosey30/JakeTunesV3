/**
 * The blank song list set-up puts on a new iPod, made to fit that iPod (Brief 270 D, slice 5).
 *
 * Set-up writes a list with no songs so the first sync has something to start from
 * (ipod-blank-catalog.ts). A Classic reads no list that isn't signed with its own key, a blank
 * one included, so for a kind whose row says "signed" the blank list goes through the same
 * finishing step a sync's list does (ipod-song-list-finish.ts): same key rules, same signer,
 * same independent check. Nothing here is a second way to sign.
 *
 * For every kind that sets up today (the row says the list needs nothing) this is
 * buildBlankCatalog and nothing else: no file is made on this Mac, nothing is started, and
 * the bytes are the ones set-up always wrote.
 *
 * The signed list is made in a folder of its own on this Mac and handed back as bytes. Putting
 * it on the iPod stays set-up's job (ipod-onboarding.ts prepareIpod), which is where the iPod
 * is checked again before the write.
 *
 * UNPROVEN ON AN iPOD. The Classic's row says this build does not write the signature, so this
 * refuses for it today, and set-up refuses a Classic before it gets here.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipodCapabilities, type IpodCapabilities } from '../common/ipod-capabilities.ts'
import { detectHardware, type IpodDeviceFacts } from '../common/ipod-onboarding.ts'
import { buildBlankCatalog } from './ipod-blank-catalog.ts'
import { finishSongList, type FinishSongListInput } from './ipod-song-list-finish.ts'

/** How a signed blank list gets its signature: the Python to start and core/ipod_hash58.py as this build ships it. */
export interface BlankSongListSigning {
  python?: string
  signerScript?: string
  /** Tests only: a stand-in for the Python signer. */
  sign?: FinishSongListInput['sign']
  /** A row that says the signature is written: the one Classic being tried (ipod-classic-trial.ts), and tests. */
  capabilities?: IpodCapabilities
}

export type BlankSongListResult =
  /** `signed` is false for every kind that sets up today. */
  | { ok: true; bytes: Buffer; signed: boolean }
  /** `error` is the one line Jake reads. `detail` is for the log. */
  | { ok: false; error: string; detail: string }

/** Set-up's own line for a write that didn't happen (ipod-onboarding.ts prepareIpod). */
const NOT_MADE_LINE = 'Couldn’t set up the iPod. Try again.'

/** The blank song list for the iPod these facts describe, signed when its kind asks for that. */
export async function blankSongListFor(name: string, facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>, signing: BlankSongListSigning = {}): Promise<BlankSongListResult> {
  let kind: ReturnType<typeof detectHardware>
  let caps: IpodCapabilities
  let blank: Buffer
  try {
    kind = detectHardware(facts.sysInfo, facts.usb)
    caps = signing.capabilities ?? ipodCapabilities(kind)
    blank = buildBlankCatalog(name)
  } catch (err) {
    return { ok: false, error: NOT_MADE_LINE, detail: `the blank list could not be built (${err instanceof Error ? err.message : String(err)})` }
  }
  // Every kind that sets up today: the bytes set-up always wrote, and no work beyond them.
  if (typeof caps.database.songListSignature === 'string') return { ok: true, bytes: blank, signed: false }

  let dir: string | null = null
  try {
    dir = await mkdtemp(join(tmpdir(), 'jaketunes-blank-list-'))
    const path = join(dir, 'iTunesDB')
    await writeFile(path, blank)
    const finished = await finishSongList({
      path, kind, facts, songCount: 0, fullSync: false,
      ...(signing.capabilities ? { capabilities: signing.capabilities } : {}),
      python: signing.python, signerScript: signing.signerScript, sign: signing.sign,
    })
    if (!finished.ok) return { ok: false, error: finished.error, detail: `${finished.why}: ${finished.detail}` }
    if (finished.did !== 'signed') return { ok: false, error: NOT_MADE_LINE, detail: 'the finishing step left a list that must be signed as it was' }
    // The finishing step checked the signature under this iPod's key and that nothing but the
    // signature changed; set-up reads the list back off the iPod and compares every byte.
    const bytes = await readFile(path)
    return { ok: true, bytes, signed: true }
  } catch (err) {
    return { ok: false, error: NOT_MADE_LINE, detail: `the blank list could not be made (${err instanceof Error ? err.message : String(err)})` }
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
