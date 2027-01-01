/**
 * A sync writes only to the iPod that passed its checks (Brief 270).
 *
 * The checks at the top of a sync look at one physical iPod. Both sync paths
 * then used to ask "where is the iPod?" again before writing, so an iPod
 * unplugged and another plugged in, even at the same /Volumes path, would
 * have been written to with the first one's answers. `bindIpod` notes who was
 * checked; `boundIpodRefusal` is asked again before anything on the iPod is
 * changed, and says why not when it is no longer that iPod.
 *
 * Who an iPod is: its ID file (id and the time it was written), the size of
 * its disk, its body's serial and FireWire id when its SysInfo names them, and
 * the drive id macOS gives its volume. The path is not part of
 * it: a remount may move the same iPod to another path.
 */
import { stat, statfs } from 'fs/promises'
import { join } from 'path'
import { readDeviceMarker } from './ipod-identity.ts'
import { readCardIdentity } from './ipod-sync-drop.ts'
import { ipodUsb, volumeIdOf, type IpodUsbFacts } from '../common/ipod-onboarding.ts'

export interface BoundIpod {
  /** Where it was when it was checked. */
  mount: string
  markerId: string
  markerCreatedAt: string | null
  totalBytes: number
  /** The body's serial and FireWire id from its SysInfo; null when SysInfo names none. */
  serial: string | null
  firewireGuid: string | null
  /** macOS's id for the volume; null when macOS gives none (a card with a zero serial). */
  driveId: string | null
  /** The body's serial over USB; null when the Mac couldn't read it. */
  usbSerial: string | null
}

export interface BindDeps {
  driveId: (mount: string) => Promise<string | null>
  /** The USB side of the disk; absent or failing = not read. */
  usb?: (mount: string) => Promise<IpodUsbFacts | null>
}

/** Said when the Mac can't tell which physical iPod this is: nothing is written on a guess. */
export const IPOD_UNSURE_LINE = 'Couldn’t confirm which iPod this is. Unplug it, plug it back in, and sync again.'

/** The volume's id alone. The size macOS states beside it read differently once on the same iPod
 *  (2027-01-01), and the size is held to on its own, from the drive itself (`totalBytes`). */
const driveOnce = (mount: string, deps: BindDeps): Promise<string | null> => deps.driveId(mount).then(volumeIdOf, () => null)
/** As with the serial: when one was expected and none came back, asked once more. */
const driveOf = async (mount: string, deps: BindDeps, expected: boolean): Promise<string | null> =>
  (await driveOnce(mount, deps)) ?? (expected ? driveOnce(mount, deps) : null)

const usbSerialOnce = (mount: string, deps: BindDeps): Promise<string | null> =>
  deps.usb ? deps.usb(mount).then((u) => ipodUsb(u)?.serial?.trim().toUpperCase() || null, () => null) : Promise.resolve(null)
/** One more try when a serial was expected and none came back: a failed lookup is not an answer. */
const usbSerialOf = async (mount: string, deps: BindDeps, expected: boolean): Promise<string | null> =>
  (await usbSerialOnce(mount, deps)) ?? (deps.usb && expected ? usbSerialOnce(mount, deps) : null)

export const IPOD_GONE_LINE = 'The iPod isn’t there any more. Plug it in and sync again.'
export const IPOD_SWAPPED_LINE = 'This isn’t the iPod JakeTunes checked. Nothing was changed.'
/** Said when another iPod turns up after the sync has begun writing to the checked one. */
export const IPOD_CHANGED_LINE = 'That isn’t the iPod this sync started on. The sync stopped and wrote nothing to it.'

const totalBytesOf = (mount: string): Promise<number> =>
  statfs(mount).then((s) => Number(s.blocks) * Number(s.bsize), () => 0)

/** Note the iPod at `mount`. A refusal when it can't be told apart from another one. */
export async function bindIpod(mount: string, deps: BindDeps): Promise<{ ok: true; bound: BoundIpod } | { ok: false; refusal: string }> {
  const [marker, totalBytes, driveId, card, usbSerial] = await Promise.all([
    readDeviceMarker(mount), totalBytesOf(mount), driveOf(mount, deps, true), readCardIdentity(mount), usbSerialOf(mount, deps, true),
  ])
  if (!marker) return { ok: false, refusal: IPOD_GONE_LINE }
  // Nothing physical to hold it to: no USB serial, no drive id, no serial in its SysInfo. An ID
  // file and a size can both be copied, so every later "is it still this iPod?" would be a guess.
  if (!usbSerial && !driveId && !card.serial && !card.firewireGuid) {
    console.warn('[ipod-binding] nothing physical to know this iPod by: no USB serial, no drive id, no serial in SysInfo')
    return { ok: false, refusal: IPOD_UNSURE_LINE }
  }
  return { ok: true, bound: { mount, markerId: marker.id, markerCreatedAt: marker.createdAt ?? null, totalBytes, serial: card.serial, firewireGuid: card.firewireGuid, driveId, usbSerial } }
}

/** null = the iPod at `mount` is the one that was checked. Reads only. */
export async function boundIpodRefusal(bound: BoundIpod, mount: string | null, deps: BindDeps, quick = false): Promise<string | null> {
  if (!mount) return IPOD_GONE_LINE
  if (!(await stat(join(mount, 'iPod_Control')).then((s) => s.isDirectory(), () => false))) return IPOD_GONE_LINE
  // `quick` is asked before every song: three small reads of the iPod, and not macOS's drive
  // id, which costs a diskutil run. The full question is asked at every step boundary.
  const [marker, totalBytes, driveId, card, usbSerial] = await Promise.all([
    readDeviceMarker(mount), totalBytesOf(mount), quick ? Promise.resolve(bound.driveId) : driveOf(mount, deps, bound.driveId !== null), readCardIdentity(mount),
    quick ? Promise.resolve(bound.usbSerial) : usbSerialOf(mount, deps, bound.usbSerial !== null),
  ])
  if (!marker) return IPOD_SWAPPED_LINE
  if (card.serial !== bound.serial || card.firewireGuid !== bound.firewireGuid) return IPOD_SWAPPED_LINE
  if (marker.id !== bound.markerId || (marker.createdAt ?? null) !== bound.markerCreatedAt) return IPOD_SWAPPED_LINE
  if (totalBytes !== bound.totalBytes) return IPOD_SWAPPED_LINE
  // A drive id that was there and now differs, or can't be read: not proven the same.
  if (bound.driveId !== null && driveId !== bound.driveId) return IPOD_SWAPPED_LINE
  if (bound.driveId === null && driveId !== null) return IPOD_SWAPPED_LINE
  // Another body: the same card, ID file and size in a different iPod (a cloned card). Only a
  // serial that was read both times and differs says so; the USB lookup failing once mid-sync
  // is not taken for a swap.
  if (bound.usbSerial !== null && usbSerial !== null && usbSerial !== bound.usbSerial) return IPOD_SWAPPED_LINE
  // The body's serial was read at the start and can't be read now (after a second try). With a
  // drive id that still matches, the drive is proven the same. With none, nothing physical says
  // this is still that iPod: stop here.
  if (bound.usbSerial !== null && usbSerial === null && bound.driveId === null) return IPOD_UNSURE_LINE
  return null
}
