// Brief 270: everything this Mac can tell about the iPod that is plugged in. READS ONLY.
//
//   node --experimental-strip-types scripts/ipod-readonly-check.mts
//
// Plug in ONE iPod, wait for it to show in Finder, run this, and send back what it prints.
// It opens nothing for writing, on the iPod or the Mac: it lists folders, reads SysInfo and the
// song list, and asks macOS (diskutil, ioreg, system_profiler) what is connected. Serial
// numbers and ids are shown by their last four characters only.
//
// What it answers, per iPod:
//   1. Does the Mac's USB reader find it, and do its two sources agree?
//   2. What kind does the app take it for, and would it sync it?
//   3. Can the app read the key a signed song list needs, and do the sources agree?
//   4. What is on its disk: format, room, its song list's header, whether that list is signed,
//      and (the proof that matters for an iPod classic) whether a signature already on it
//      checks under the key the app read.
//
// JT_IPOD_MOUNTS (folders, ':' between them) points it at something other than /Volumes, and
// JT_IPOD_CHECK_KEY stands in for the key: both exist for the test that runs this on a
// simulated iPod, not for use on a real one.
import { execFile } from 'node:child_process'
import { readdir, readFile, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { usbFactsFromHostProfile, usbFactsFromIoreg, usbFactsFromProfile } from '../src/main/ipod-onboarding.ts'
import { detectHardware, deviceSerials, hardwareName, ipodModelDecision, parseSysInfo, type IpodUsbFacts } from '../src/common/ipod-onboarding.ts'
import { ipodCapabilities } from '../src/common/ipod-capabilities.ts'
import { firewireGuid16, signingKeyFor } from '../src/common/ipod-signing-key.ts'
import { checkSongListSignature } from '../src/main/ipod-hash58.ts'

const run = promisify(execFile)
const tail = (s: string | null | undefined): string => (s ? `…${s.slice(-4)} (${s.length} characters)` : 'none')
const plistKey = (xml: string, k: string): string | null => new RegExp(`<key>${k}</key>\\s*<string>([^<]*)</string>`).exec(xml)?.[1] ?? null
const gb = (n: number): string => `${(n / 1e9).toFixed(1)} GB`
const line = (label: string, value: string): void => console.log(`  ${(label + ':').padEnd(26)}${value}`)
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false)
const size = (p: string): Promise<number | null> => stat(p).then((s) => s.size, () => null)

const override = process.env.JT_IPOD_MOUNTS
const mounts: string[] = []
if (override) mounts.push(...override.split(':').filter(Boolean))
else {
  for (const name of await readdir('/Volumes').catch(() => [])) {
    const m = join('/Volumes', name)
    if (await stat(join(m, 'iPod_Control')).then((s) => s.isDirectory(), () => false)) mounts.push(m)
  }
}

// An iPod can be on USB with no disk the Mac has mounted (an iPod classic mid-restore did this).
const registry = await run('ioreg', ['-r', '-c', 'IOUSBHostDevice', '-l', '-w0'], { maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout, () => '')
let onUsb = 0
{
  // One block per USB device: Apple's vendor id, and a product id in the iPod range.
  let vendor: number | null = null, product: number | null = null
  const close = (): void => { if (vendor === 0x05ac && product !== null && product >= 0x1200 && product <= 0x12ff) onUsb++; vendor = product = null }
  for (const l of registry.split('\n')) {
    if (/\+-o .*<class IOUSBHostDevice\b/.test(l)) close()
    const v = /"idVendor" = (\d+)/.exec(l); if (v && vendor === null) vendor = Number(v[1])
    const p = /"idProduct" = (\d+)/.exec(l); if (p && product === null) product = Number(p[1])
  }
  close()
}
console.log(`Apple iPods on USB: ${onUsb}. iPod disks mounted: ${mounts.length}.`)
if (onUsb > mounts.length) console.log('An iPod is on USB with no mounted disk. Nothing below describes it.')
if (mounts.length === 0) { console.log('No iPod disk is mounted.'); process.exit(0) }
if (mounts.length > 1) console.log('More than one iPod is mounted. Run this with one at a time.')

for (const mount of mounts) {
  console.log(`\n${override ? '(test folder)' : mount}`)

  // ── 1. USB ──
  const info = await run('diskutil', ['info', '-plist', mount]).then((r) => r.stdout, () => '')
  const whole = plistKey(info, 'ParentWholeDisk')
  const tree = plistKey(info, 'DeviceTreePath')
  const byReg = whole ? usbFactsFromIoreg(registry, whole) : null
  line('USB, registry', byReg ? `vendor 0x${(byReg.vendorId ?? 0).toString(16)}, product 0x${(byReg.productId ?? 0).toString(16)}, serial ${tail(byReg.serial)}` : 'nothing for this disk')
  let byProfile: IpodUsbFacts | null = null
  for (const type of ['SPUSBDataType', 'SPUSBHostDataType']) {
    const out = await run('system_profiler', [type, '-json'], { maxBuffer: 16 * 1024 * 1024 }).then((r) => r.stdout, () => '')
    let parsed: unknown = null
    try { parsed = JSON.parse(out) } catch { continue }
    byProfile = (whole ? usbFactsFromProfile(parsed, whole) : null) ?? usbFactsFromHostProfile(parsed, tree)
    if (byProfile) break
  }
  line('USB, system_profiler', byProfile ? `product 0x${(byProfile.productId ?? 0).toString(16)}, serial ${tail(byProfile.serial)}` : 'nothing for this disk')
  if (byReg && byProfile) line('the two agree', byReg.productId === byProfile.productId && byReg.serial?.toUpperCase() === byProfile.serial?.toUpperCase() ? 'yes' : 'NO')
  const usb = byReg ?? byProfile

  // ── 2. Kind ──
  const sysPath = join(mount, 'iPod_Control', 'Device', 'SysInfo')
  const sysBytes = await size(sysPath)
  const sys = await readFile(sysPath, 'utf-8').then(parseSysInfo, () => null)
  line('SysInfo file', sysBytes === null ? 'none' : `${sysBytes} bytes`)
  line('SysInfoExtended file', (await size(join(mount, 'iPod_Control', 'Device', 'SysInfoExtended'))) === null ? 'none' : 'there')
  line('SysInfo names', `${hardwareName(detectHardware(sys, null))}; its id ${tail(sys?.firewireGuid)}; serial ${tail(sys?.serial)}`)
  line('USB names', hardwareName(detectHardware(null, usb)))
  const decision = ipodModelDecision({ sysInfo: sys, usb })
  const caps = ipodCapabilities(decision.hardware)
  line('the app takes it for', `${caps.name} (${caps.support})`)
  line('as a new iPod', decision.refusal ?? (decision.support === 'unidentified' ? 'nothing names it' : 'can be set up'))
  const serials = deviceSerials({ sysInfo: sys, usb })
  line('body serial (USB)', tail(serials.usb))
  line('card serial (SysInfo)', tail(serials.card))

  // ── 3. The key a signed song list needs ──
  const wants = caps.database.songListSignature
  line('song list must be signed', wants === 'none' ? 'no' : wants === 'unknown' ? 'not known for this kind' : `yes (${wants.scheme}); this build ${wants.implemented ? 'writes it' : 'does not write it yet'}`)
  const key = signingKeyFor({ sysInfo: sys, usb })
  const usbIs16 = firewireGuid16(usb?.serial) !== null
  const sysIs16 = firewireGuid16(sys?.firewireGuid) !== null
  line('signing key', key.ok ? `readable, ${tail(key.guid)}` : `NOT readable (${key.why})`)
  line('  from USB serial', usb?.serial ? (usbIs16 ? '16 hex digits' : 'not 16 hex digits') : 'none')
  line('  from SysInfo', sys?.firewireGuid ? (sysIs16 ? '16 hex digits' : 'not 16 hex digits') : 'none')

  // ── 4. The disk and its song list ──
  line('disk format', plistKey(info, 'FilesystemName') ?? plistKey(info, 'FilesystemType') ?? 'unknown')
  const room = await statfs(mount).then((s) => ({ total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) }), () => null)
  line('disk size, free', room ? `${gb(room.total)}, ${gb(room.free)} free` : 'unknown')
  line('ID file from JakeTunes', (await exists(join(mount, 'iPod_Control', 'jaketunes-device.json'))) ? 'yes' : 'no')
  const music = await readdir(join(mount, 'iPod_Control', 'Music')).then((n) => n.filter((x) => /^F\d\d$/.test(x)).length, () => null)
  line('music folders', music === null ? 'no Music folder' : String(music))
  for (const other of ['iTunesCDB', 'iTunesSD', 'Play Counts']) line(other, (await exists(join(mount, 'iPod_Control', 'iTunes', other))) ? 'there' : 'none')
  const art = await size(join(mount, 'iPod_Control', 'Artwork', 'ArtworkDB'))
  line('cover database', art === null ? 'none' : `${art} bytes`)

  const db = await readFile(join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')).catch(() => null)
  if (!db) { line('song list', 'none on the iPod'); continue }
  if (db.length < 0x6c || db.toString('latin1', 0, 4) !== 'mhbd') { line('song list', `${db.length} bytes, not laid out as a song list`); continue }
  const headerLength = db.readUInt32LE(4)
  const scheme = db.readUInt16LE(0x30)
  const hasSignature = db.subarray(0x58, 0x6c).some((b) => b !== 0)
  const mhlt = db.indexOf('mhlt', headerLength, 'latin1')
  const songs = mhlt >= 0 && mhlt + 12 <= db.length ? db.readUInt32LE(mhlt + 8) : null
  line('song list', `${db.length} bytes, ${songs ?? 'unknown number of'} songs`)
  line('  header', `${headerLength} bytes, version 0x${db.readUInt32LE(0x10).toString(16)}, sections ${db.readUInt32LE(0x14)}`)
  line('  signed', scheme === 0 && !hasSignature ? 'no' : `scheme ${scheme}, signature ${hasSignature ? 'present' : 'empty'}`)
  const checkKey = firewireGuid16(process.env.JT_IPOD_CHECK_KEY) ?? (key.ok ? key.guid : null)
  if (scheme !== 0 || hasSignature) {
    if (!checkKey) line('  signature check', 'not run: no key was read')
    else {
      const check = checkSongListSignature(db, checkKey)
      line('  signature check', check.ok ? 'PASSES under the key the app read' : `DOES NOT PASS (${check.why})`)
    }
  }
}
console.log('\nNothing was written.')
