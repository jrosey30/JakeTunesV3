/**
 * Which iPods need a signed song list, and what it is signed with (2026-12-09).
 *
 * An iPod Classic ignores a song list that isn't signed with its own 16-digit
 * id (the USB serial number it reports): no songs at all, with no error. So
 * every sync asks here first, before it touches the iPod, and gets one of
 * three answers: no signing needed, the id to sign with, or a plain reason to
 * stop. There is no fourth: a Classic whose id can't be read is never written
 * unsigned.
 *
 * The id is remembered in the iPod's own state folder the first time, so a
 * failed USB look can't turn into an unsigned list, and a Classic in Disk Mode
 * (which reports a different id) is told to restart instead of being given a
 * list it would ignore.
 */
import { mkdir, open, readFile, rename, writeFile } from 'fs/promises'
import { join } from 'path'
import { rememberedArtworkFamily } from './ipod-artwork.ts'
import { detectHardware, hardwareForUsb, needsSignedList, parseSysInfo, signingGuid, type IpodUsbFacts } from '../common/ipod-onboarding.ts'

export const IPOD_SIGNING_FILE = 'ipod-signing.json'

export const NO_IPOD_ID = 'Couldn’t read this iPod’s ID. Unplug it, plug it back in, and try again.'
export const OTHER_IPOD_ID = 'This iPod is in Disk Mode, or isn’t the one set up here. Restart it, plug it back in, and try again.'

export type SigningAnswer = { ok: true; guid: string | null } | { ok: false; error: string }

/** The id remembered for this iPod, or null. */
export async function rememberedSigningGuid(ipodStateDir: string): Promise<string | null> {
  try {
    const raw = JSON.parse(await readFile(join(ipodStateDir, IPOD_SIGNING_FILE), 'utf-8')) as { guid?: unknown }
    return signingGuid(raw.guid)
  } catch {
    return null
  }
}

/** Remember the id. Set-up calls it for the iPod plugged in now, so setting one up again replaces it. */
export async function rememberSigningGuid(ipodStateDir: string, guid: string): Promise<void> {
  await mkdir(ipodStateDir, { recursive: true })
  const file = join(ipodStateDir, IPOD_SIGNING_FILE)
  const tmp = `${file}.tmp-${process.pid}`
  await writeFile(tmp, JSON.stringify({ guid, at: new Date().toISOString() }))
  await rename(tmp, file)
}

/** Is the song list on this iPod a signed one? Only an iPod that needs it ever gets one. */
export async function songListIsSigned(mount: string): Promise<boolean> {
  const fh = await open(join(mount, 'iPod_Control', 'iTunes', 'iTunesDB'), 'r').catch(() => null)
  if (!fh) return false
  try {
    const head = Buffer.alloc(0x32)
    const { bytesRead } = await fh.read(head, 0, head.length, 0)
    return bytesRead === head.length && head.toString('latin1', 0, 4) === 'mhbd' && head.readUInt16LE(0x30) !== 0
  } catch {
    return false
  } finally {
    await fh.close().catch(() => undefined)
  }
}

/** What this iPod's song list must be signed with. Never throws. */
export async function signingForIpod(
  mount: string,
  ipodStateDir: string,
  usb: (mount: string) => Promise<IpodUsbFacts | null>,
): Promise<SigningAnswer> {
  try {
    const sys = parseSysInfo(await readFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), 'utf-8').catch(() => ''))
    const saved = await rememberedSigningGuid(ipodStateDir)
    const signedBefore = saved !== null || (await songListIsSigned(mount))
      || (await rememberedArtworkFamily(ipodStateDir)) === 'classic'
    const bySysInfo = detectHardware(sys, null)
    // An iPod that names itself something else is never asked twice (the USB look takes seconds).
    if (!signedBefore && bySysInfo !== 'unknown' && !needsSignedList(bySysInfo)) return { ok: true, guid: null }
    const facts = await usb(mount).catch((err) => {
      console.warn(`ipod-signing: no USB answer (${err instanceof Error ? err.message : String(err)})`)
      return null
    })
    const byUsb = hardwareForUsb(facts?.productId)
    // What's plugged in wins over what's on the card (a card can move between iPods).
    const needs = byUsb ? needsSignedList(byUsb) : signedBefore || needsSignedList(bySysInfo)
    if (!needs) return { ok: true, guid: null }
    const now = byUsb ? signingGuid(facts?.serial) : null
    const guid = now ?? saved ?? signingGuid(sys.firewireGuid)
    if (!guid) return { ok: false, error: NO_IPOD_ID }
    if (saved && saved !== guid) return { ok: false, error: OTHER_IPOD_ID }
    if (!saved) await rememberSigningGuid(ipodStateDir, guid)
    return { ok: true, guid }
  } catch (err) {
    console.warn(`ipod-signing: ${err instanceof Error ? err.message : String(err)}`)
    return { ok: false, error: NO_IPOD_ID }
  }
}

/** db_reader's extra arguments for this iPod: none, or its signing id. */
export function signingArgs(guid: string | null | undefined): string[] {
  return guid ? ['--sign-guid', guid] : []
}
