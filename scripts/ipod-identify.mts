// Brief 270 B: what does this Mac say about the iPod that is plugged in? READS ONLY.
//
//   node --experimental-strip-types scripts/ipod-identify.mts
//
// For each mounted iPod it prints what the app's own USB reader finds (the registry, then
// system_profiler), the kind that makes it, and whether its SysInfo names it. Serials are shown
// by their last four characters. It writes nothing, on the iPod or the Mac. It exists because
// the USB reader was written against made-up reports: this is how it is checked on a real iPod.
import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { usbFactsFromHostProfile, usbFactsFromIoreg, usbFactsFromProfile } from '../src/main/ipod-onboarding.ts'
import { detectHardware, hardwareName, ipodModelDecision, parseSysInfo } from '../src/common/ipod-onboarding.ts'

const run = promisify(execFile)
const tail = (s: string | null | undefined): string => (s ? `…${s.slice(-4)} (${s.length} characters)` : 'none')
const key = (xml: string, k: string): string | null => new RegExp(`<key>${k}</key>\\s*<string>([^<]*)</string>`).exec(xml)?.[1] ?? null

const mounts: string[] = []
for (const name of await readdir('/Volumes').catch(() => [])) {
  const m = join('/Volumes', name)
  if (await stat(join(m, 'iPod_Control')).then((s) => s.isDirectory(), () => false)) mounts.push(m)
}
if (mounts.length === 0) { console.log('No iPod is plugged in.'); process.exit(0) }

for (const mount of mounts) {
  console.log(`\n${mount}`)
  const info = (await run('diskutil', ['info', '-plist', mount])).stdout
  const whole = key(info, 'ParentWholeDisk')
  const tree = key(info, 'DeviceTreePath')
  console.log(`  disk: ${whole ?? 'unknown'}`)
  const reg = await run('ioreg', ['-r', '-c', 'IOUSBHostDevice', '-l', '-w0'], { maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout, () => '')
  const byReg = whole ? usbFactsFromIoreg(reg, whole) : null
  console.log(`  registry:        ${byReg ? `vendor 0x${(byReg.vendorId ?? 0).toString(16)}, product 0x${(byReg.productId ?? 0).toString(16)}, serial ${tail(byReg.serial)}` : 'nothing for this disk'}`)
  let byProfile = null
  for (const type of ['SPUSBDataType', 'SPUSBHostDataType']) {
    const out = await run('system_profiler', [type, '-json'], { maxBuffer: 16 * 1024 * 1024 }).then((r) => r.stdout, () => '')
    let parsed: unknown = null
    try { parsed = JSON.parse(out) } catch { continue }
    byProfile = (whole ? usbFactsFromProfile(parsed, whole) : null) ?? usbFactsFromHostProfile(parsed, tree)
    if (byProfile) break
  }
  console.log(`  system_profiler: ${byProfile ? `product 0x${(byProfile.productId ?? 0).toString(16)}, serial ${tail(byProfile.serial)}` : 'nothing for this disk'}`)
  if (byReg && byProfile) console.log(`  the two agree:   ${byReg.productId === byProfile.productId && byReg.serial?.toUpperCase() === byProfile.serial?.toUpperCase() ? 'yes' : 'NO'}`)
  const sys = await readFile(join(mount, 'iPod_Control', 'Device', 'SysInfo'), 'utf-8').then(parseSysInfo, () => null)
  const usb = byReg ?? byProfile
  console.log(`  SysInfo names:   ${hardwareName(detectHardware(sys, null))}; its serial ${tail(sys?.firewireGuid || sys?.serial)}`)
  console.log(`  USB names:       ${hardwareName(detectHardware(null, usb))}`)
  const d = ipodModelDecision({ sysInfo: sys, usb })
  console.log(`  as a new iPod:   ${d.refusal ?? (d.support === 'unidentified' ? 'nothing names it' : `${hardwareName(d.hardware)}, can be set up`)}`)
}
