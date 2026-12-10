/**
 * Which key an iPod Classic's song list is signed with (Brief 270 D, slice 1).
 *
 * The Classic's firmware shows no song unless the song list carries a signature made from the
 * iPod's own FireWire GUID: 16 hex digits (main/ipod-hash58.ts checks one). An iPod states that
 * GUID in two places: the FirewireGuid line of the SysInfo file on its disk, and its serial
 * number over USB. Jake's Classic has an empty SysInfo, so the USB serial is the one it has.
 *
 * A song list signed with the wrong key is an iPod with no music, so nothing here guesses:
 *   - a value counts only when it is exactly 16 hex digits (an "0x" in front and either case
 *     are fine); it is never padded, cut or cleaned up. libgpod's reader takes shorter and
 *     longer strings (it pads with zeros and uses the first 8 bytes); this does not.
 *   - the USB serial counts only from a device whose vendor id is Apple's. A device with
 *     another vendor id, or with none on record, supplies nothing. (ipodUsb in
 *     ipod-onboarding.ts lets a device with no vendor id through, to name a kind of iPod;
 *     a key asks for more.)
 *   - a source that is there and is not 16 hex digits is a refusal, even when the other
 *     source is fine.
 *   - two good sources must be the same 16 digits. They are compared as written, not by the
 *     key they give: different GUIDs can give one key (see hash58Key).
 * SysInfo's serial number (the one printed on the case) is never read here.
 *
 * Nothing in this file touches a disk or signs anything. Pure: node --test loads it.
 */
import { APPLE_USB_VENDOR, detectHardware, type IpodDeviceFacts } from './ipod-onboarding.ts'

export type SigningKey =
  | { ok: true; guid: string }
  | { ok: false; why: 'no-key' | 'bad-key' | 'sources-disagree' }

/**
 * A FireWire GUID as this app accepts one: exactly 16 hex digits, an optional "0x" in front,
 * either case, spaces around it ignored. Returns the 16 digits in upper case, or null.
 */
export function firewireGuid16(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const m = /^(?:0x)?([0-9a-f]{16})$/i.exec(raw.trim())
  return m ? m[1].toUpperCase() : null
}

type Source = { state: 'absent' } | { state: 'malformed' } | { state: 'guid'; guid: string }

function readSource(raw: unknown): Source {
  if (raw == null) return { state: 'absent' }
  if (typeof raw !== 'string') return { state: 'malformed' }
  if (!raw.trim()) return { state: 'absent' }
  const guid = firewireGuid16(raw)
  // Sixteen zeros is what a failed read looks like, not an iPod's GUID.
  return guid && !/^0+$/.test(guid) ? { state: 'guid', guid } : { state: 'malformed' }
}

/**
 * The key for this iPod's song list, from what was read off it: `{ ok: true, guid }` with the
 * 16 digits in upper case, or why there is none.
 *   'no-key': neither SysInfo nor an Apple USB device states one.
 *   'bad-key': a source states something that is not 16 hex digits.
 *   'sources-disagree': SysInfo and USB each state 16 hex digits, and they differ.
 */
export function signingKeyFor(facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>): SigningKey {
  const fromUsb = facts.usb?.vendorId === APPLE_USB_VENDOR ? facts.usb.serial : null
  const sources = [readSource(facts.sysInfo?.firewireGuid), readSource(fromUsb)]
  if (sources.some((s) => s.state === 'malformed')) return { ok: false, why: 'bad-key' }
  const guids = sources.flatMap((s) => (s.state === 'guid' ? [s.guid] : []))
  if (guids.length === 0) return { ok: false, why: 'no-key' }
  if (guids.length === 2 && guids[0] !== guids[1]) return { ok: false, why: 'sources-disagree' }
  return { ok: true, guid: guids[0] }
}

/**
 * Is this the one Classic being tried (Brief 270 F)? Only when the iPod itself says it is a
 * Classic now, its ID number reads cleanly (signingKeyFor), and that number is the one named.
 * `trial` is what main/ipod-classic-trial.ts read from this Mac's file; null = no trial.
 */
export function classicOnTrial(facts: Pick<IpodDeviceFacts, 'sysInfo' | 'usb'>, trial: string | null | undefined): boolean {
  const named = firewireGuid16(trial)
  if (!named || detectHardware(facts.sysInfo, facts.usb) !== 'classic') return false
  const key = signingKeyFor(facts)
  return key.ok && key.guid === named
}
