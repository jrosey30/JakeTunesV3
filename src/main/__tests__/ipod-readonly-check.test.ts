/**
 * scripts/ipod-readonly-check.mts on simulated iPods (Brief 270): it runs to the end, says what
 * it should about a signed and an unsigned song list, and changes nothing on the iPod it reads.
 * No real iPod: JT_IPOD_MOUNTS points the script at a temp folder.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot } from './sim-ipod.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SCRIPT = join(ROOT, 'scripts', 'ipod-readonly-check.mts')
const GUID = '00A1B2C3D4E5F607'
const check = (mount: string, env: Record<string, string> = {}): string =>
  execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT], { env: { ...process.env, JT_IPOD_MOUNTS: mount, ...env }, encoding: 'utf-8' })

test('an unsigned song list: read, described, and the iPod untouched', async () => {
  const mount = await makeSimIpod(join(await tempDir('readonly-check-'), 'SIM'), { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' })
  const before = await treeSnapshot(mount)
  const out = check(mount)
  assert.match(out, /the app takes it for:\s+iPod mini/)
  assert.match(out, /song list must be signed:\s+no/)
  assert.match(out, /signed:\s+no/)
  assert.match(out, /Nothing was written\./)
  assert.doesNotMatch(out, /signature check/)
  assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
})

test('a signed song list: the check passes under its key and fails under another; still untouched', async () => {
  const mount = await makeSimIpod(join(await tempDir('readonly-check-'), 'SIM'), { sysInfo: null, fixture: 'punkpod' })
  const list = join(mount, 'iPod_Control', 'iTunes', 'iTunesDB')
  const plain = join(await tempDir('readonly-check-'), 'plain')
  writeFileSync(plain, readFileSync(list))
  execFileSync('python3', ['-B', join(ROOT, 'core', 'ipod_hash58.py'), 'sign', '--guid', GUID, '--in', plain, '--out', list])
  const before = await treeSnapshot(mount)
  assert.match(check(mount, { JT_IPOD_CHECK_KEY: GUID }), /signed:\s+scheme 1, signature present[\s\S]*signature check:\s+PASSES/)
  assert.match(check(mount, { JT_IPOD_CHECK_KEY: 'FEDCBA9876543210' }), /signature check:\s+DOES NOT PASS \(wrong-signature\)/)
  assert.match(check(mount), /signature check:\s+not run: no key was read/)
  assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
})

test('the script opens nothing for writing', () => {
  const src = readFileSync(SCRIPT, 'utf-8')
  assert.doesNotMatch(src, /writeFile|appendFile|createWriteStream|\bmkdir\b|\brename\b|\bunlink\b|\brm\b\(|copyFile|utimes|chmod|truncate/)
})
